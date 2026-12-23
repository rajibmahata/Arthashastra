"""Opens an uploaded document in memory (plan M5, CR-063). Shared by statements, CAS and trackers.

The kind comes from the bytes, never from the file name: many banks save a web page or plain
text as ".xls".

The user says whether the file is protected. A password is used here and nowhere else: it is
never stored, logged or put into an error. Nothing is written to disk.
"""

from __future__ import annotations

import io
import zipfile
import zlib
from dataclasses import dataclass

import msoffcrypto  # type: ignore[import-untyped]
import pikepdf

MAX_UNPACKED_BYTES = 100_000_000  # an XLSX is a zip: refuse one that unpacks past this
_PDF, _ZIP, _OLE = b"%PDF-", b"PK\x03\x04", b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"
_PICTURES = (b"\xff\xd8\xff", b"\x89PNG", b"GIF8", b"II*\x00", b"MM\x00*", b"BM", b"RIFF")
_ODS = b"application/vnd.oasis.opendocument.spreadsheet"
_ZIP_MEMBERS = (".pdf", ".csv", ".tsv", ".txt", ".xls", ".xlsx", ".xlsm", ".ods", ".html", ".htm")


@dataclass(frozen=True)
class Document:
    kind: str  # pdf, xlsx, xls, ods, html, xmlss (Excel 2003 XML) or csv (any plain text)
    data: bytes  # decrypted


class FileError(Exception):
    """``code``: password-required, wrong-password, unsupported-file, picture-file or
    file-too-large."""

    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


def _pdf(data: bytes, protected: bool, password: str | None) -> Document:
    try:
        with pikepdf.open(io.BytesIO(data), password=password or "") as pdf:
            if not pdf.is_encrypted:
                return Document("pdf", data)
            out = io.BytesIO()
            pdf.save(out)
            return Document("pdf", out.getvalue())
    except pikepdf.PasswordError:
        code = "wrong-password" if protected and password else "password-required"
        raise FileError(code) from None
    except pikepdf.PdfError:
        raise FileError("unsupported-file") from None


def _ole(data: bytes, password: str | None) -> Document:
    """An old .xls, or any Excel file locked with a password (kept in the same container)."""
    try:
        office = msoffcrypto.OfficeFile(io.BytesIO(data))
        encrypted = office.is_encrypted()
    except Exception:  # any other OLE file, such as an old Word document
        raise FileError("unsupported-file") from None
    if not encrypted:
        return Document("xls", data)  # a Word file has no sheets and is refused when read
    if not password:
        raise FileError("password-required")
    out = io.BytesIO()
    try:
        office.load_key(password=password, verify_password=True)
        office.decrypt(out)
    except Exception:
        raise FileError("wrong-password") from None
    opened = out.getvalue()
    return Document("xls", opened) if opened.startswith(_OLE) else _zip(opened, None, nested=True)


def _zip(data: bytes, password: str | None, *, nested: bool = False) -> Document:
    """An Excel or OpenDocument sheet, or a plain ZIP that holds exactly one statement."""
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            members = archive.infolist()
            if sum(m.file_size for m in members) > MAX_UNPACKED_BYTES:
                raise FileError("file-too-large")
            names = {m.filename for m in members}
            if "xl/workbook.xml" in names:
                return Document("xlsx", data)
            if "content.xml" in names and "mimetype" in names:
                if archive.read("mimetype").strip() != _ODS:
                    raise FileError("unsupported-file")
                return Document("ods", data)
            inside = [m for m in members if m.filename.lower().endswith(_ZIP_MEMBERS)]
            if nested or len(inside) != 1:
                raise FileError("unsupported-file")
            if inside[0].flag_bits & 0x1 and not password:
                raise FileError("password-required")
            try:
                body = archive.read(inside[0], pwd=password.encode() if password else None)
            except RuntimeError:  # how zipfile says that the password is wrong
                raise FileError("wrong-password") from None
    except (zipfile.BadZipFile, zlib.error, NotImplementedError, EOFError, KeyError):
        raise FileError("unsupported-file") from None
    return _open(body, password is not None, password, nested=True)


def _plain(data: bytes) -> Document:
    if data.startswith((b"\xff\xfe", b"\xfe\xff")):  # "Unicode text" from Excel
        try:
            data = data.decode("utf-16").encode()
        except UnicodeDecodeError:
            raise FileError("unsupported-file") from None
    if not data or b"\x00" in data:
        raise FileError("unsupported-file")
    head = data[:4096].lower()
    if b"urn:schemas-microsoft-com:office:spreadsheet" in head and b"<?xml" in head:
        return Document("xmlss", data)
    if b"<html" in head or b"<table" in head or b"<!doctype html" in head:
        return Document("html", data)
    return Document("csv", data)


def _open(data: bytes, protected: bool, password: str | None, *, nested: bool) -> Document:
    if data.startswith(_PDF):
        return _pdf(data, protected, password)
    if data.startswith(_ZIP):
        return _zip(data, password, nested=nested)
    if data.startswith(_OLE):
        return _ole(data, password)
    if data.startswith(_PICTURES):
        raise FileError("picture-file")
    return _plain(data)


def open_document(data: bytes, *, protected: bool, password: str | None) -> Document:
    return _open(data, protected, password if protected else None, nested=False)
