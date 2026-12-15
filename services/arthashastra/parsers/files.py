"""Opens an uploaded document in memory (plan M5). Shared by statements, CAS and Excel.

The user says whether the file is protected. A password is used here and nowhere else: it is
never stored, logged or put into an error. Nothing is written to disk.
"""

from __future__ import annotations

import io
import zipfile
from dataclasses import dataclass

import msoffcrypto  # type: ignore[import-untyped]
import pikepdf

MAX_UNPACKED_BYTES = 100_000_000  # an XLSX is a zip: refuse one that unpacks past this
_PDF, _ZIP, _OLE = b"%PDF-", b"PK\x03\x04", b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"


@dataclass(frozen=True)
class Document:
    kind: str  # pdf, xlsx or csv
    data: bytes  # decrypted


class FileError(Exception):
    """``code``: password-required, wrong-password, unsupported-file or file-too-large."""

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


def _locked_xlsx(data: bytes, password: str | None) -> Document:
    try:
        office = msoffcrypto.OfficeFile(io.BytesIO(data))
        encrypted = office.is_encrypted()
    except Exception:  # any other OLE file, the old .xls included
        raise FileError("unsupported-file") from None
    if not encrypted:
        raise FileError("unsupported-file")
    if not password:
        raise FileError("password-required")
    out = io.BytesIO()
    try:
        office.load_key(password=password, verify_password=True)
        office.decrypt(out)
    except Exception:
        raise FileError("wrong-password") from None
    return _xlsx(out.getvalue())


def _xlsx(data: bytes) -> Document:
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            members = archive.infolist()
    except zipfile.BadZipFile:
        raise FileError("unsupported-file") from None
    if sum(m.file_size for m in members) > MAX_UNPACKED_BYTES:
        raise FileError("file-too-large")
    if not any(m.filename == "xl/workbook.xml" for m in members):
        raise FileError("unsupported-file")
    return Document("xlsx", data)


def open_document(data: bytes, *, protected: bool, password: str | None) -> Document:
    password = password if protected else None
    if data.startswith(_PDF):
        return _pdf(data, protected, password)
    if data.startswith(_ZIP):
        return _xlsx(data)
    if data.startswith(_OLE):
        return _locked_xlsx(data, password)
    if not data or b"\x00" in data:
        raise FileError("unsupported-file")
    return Document("csv", data)
