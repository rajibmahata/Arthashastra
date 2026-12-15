---
name: cas-statement-import
description: Parse password-protected bank statements, CAS investment statements (CAMS, KFintech, NSDL, CDSL) and the Excel tracker in Arthashastra using Python libraries only.
---
# Import statements, CAS and Excel

## Common rules
- Read the upload into memory (`bytes`); never write it to disk unless the user opted in (then encrypted).
- Passwords come from the request, live only in a local variable, and are never logged, stored or put in exceptions. Test this.
- Size cap 20 MB; verify MIME with python-magic; reject encrypted files with wrong password with a clear error.

## Bank statements
- PDF: `pikepdf.open(BytesIO(data), password=pw)` then save decrypted to a BytesIO and parse tables with `pdfplumber`. One parser per bank layout in `parsers/statements/<bank>.py`, each with a fixture.
- CSV/XLSX: `pandas.read_csv` / `read_excel(engine="openpyxl")`, column detection by header keywords (Date, Narration, Withdrawal, Deposit, Balance).
- Output rows go through the same normaliser and dedup as SMS, then the reconcile agent.

## CAS
- Primary: `casparser.read_cas_pdf(BytesIO(data), password)` for CAMS, KFintech, NSDL, CDSL.
- Fallback: `cas2json.parse_cams_pdf / parse_nsdl_pdf / parse_cdsl_pdf`.
- Map to instruments (ISIN, AMFI code), holdings (units, value, as_of) and investment_txns. Return results to the device; nothing is stored on the server. PAN, if present, is returned to the device only.
- The device portfolio agent then does SIP matching (same amount within 7 days).

## Excel tracker
- First upload: detect columns, return a mapping proposal; save the confirmed mapping in settings.
- Map rows into other_assets and loans; idempotent by (kind, name, as_of).

## Tests
Fixture per format with expected JSON; password-not-persisted test; wrong-password test.
