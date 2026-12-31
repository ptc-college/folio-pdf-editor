# Folio 1.7.6 source

Folio is a PDF editor for Windows (Windows on Arm and ordinary x64 PCs). This folder builds the complete app:
`./build.sh` makes `build/arm64/Folio.exe` and `build/Folio-1.7.6-Arm64-Setup.exe` and `build/Folio-1.7.6-x64-Setup.exe`.

## Layout

| Folder | What |
|---|---|
| `host/` | Go source of the Windows app. `go test .` runs the checks that work on Linux (fonts, colour profiles, Word text cleaning, temp files, Digital IDs, CMS signing and checking against OpenSSL, timestamps from a local OpenSSL timestamp server, signature byte ranges, file stamps). |
| `web/` | The user interface: `index-1.6.9.js` is the 1.6.9 bundle (its readable add-ons and the patches that made it are in the 1.6.9 source zip), `patch170.py` + `fix/diskcheck.js` make 1.7.0's, `base-dist/` is everything else the app embeds (engine, OCR data, fonts, profiles). |
| `installer/` | NSIS script (`folio.nsi`), Arm64 only. |
| `tools/` | `mkres` (icons, manifest, version info), `licenses.py` (licence folder from the Go modules really compiled in). |
| `tests/` | Browser tests: `sign.mjs` signs a PDF in the app with the Go signing code behind it (start it with `FOLIO_SIGN_SERVER=/tmp/addr go test -run TestSignServer` in `host/`), `disk.mjs` the changed-on-disk warning. The 1.5.5–1.6.9 suites are in the 1.6.9 source zip. |
| `re/` | The tools used to read the old Folio.exe: `funcs.go` (function list with source lines, Arm64 disassembly with calls and strings), `gotypes.py` (structs and method types), `compact.py`/`cv.sh` (compact per-line views). |

## Not checked here (needs Windows)

Word conversion (Word automation), the Windows certificate store and smart-card
signing (CNG), font and profile lists from the real registry/folders, file dialogs,
drag and drop, single instance and the installer itself run only on Windows.
They are written to do what 1.6.9 does, step by step, but have only been compiled
and reviewed, not run.
