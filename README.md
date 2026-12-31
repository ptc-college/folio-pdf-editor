# Folio 1.7.8 source

Folio is a PDF editor for Windows (Windows on Arm and ordinary x64 PCs). This folder builds the complete app:
`./build.sh` makes `build/arm64/Folio.exe` and `build/Folio-1.7.8-Arm64-Setup.exe` and `build/Folio-1.7.8-x64-Setup.exe`.

## 1.7.8

- **Save as a Word document** (`web/fix/pdf2word.js`, ⋯ menu › Save as a Word document…). Uses the
  engine's paragraph finder (`textBlocks`, the same one text editing uses: runs with font, size,
  bold, italic, colour; paragraph alignment) and rebuilds flowing Word text:
  running headers, footers and page numbers (repeating text in the top/bottom bands) are left out;
  notes at the foot of a page (smaller text, or text starting with a small raised number, below the
  body) become real Word footnotes, joined across pages, and each raised number in the text links to
  the note with that number on the same page (so a whole RTR issue, where each article numbers its
  notes from 1, links correctly; a note whose number isn't found is linked from the end of its page's
  last paragraph, so no note text is lost); paragraphs broken by a page end or a word set apart (Hebrew)
  are joined; headings come from the bookmarks (level 1-3), else from larger type; pictures are
  rendered from the page at their place; page size and margins follow the first page. Reading order
  is the file's own unless it jumps back up the page (forms), then top to bottom.
  Tables, columns and text boxes come out as paragraphs; scans need Recognise text first.
- Test: `tests/word178.mjs` (footnotes all linked, the .docx parts are well-formed XML).

## 1.7.7

- **Tags for screen readers are kept when saving PDFs made by Word.** Word writes "hybrid" PDFs
  (an old-style cross-reference table plus a compressed one for the objects packed into object
  streams, which in Word's files are the whole tag tree). The engine read them but left the packed
  objects out when writing, so the saved file pointed at a tag tree that wasn't there. Every file
  Folio reads now goes through `web/fix/unhybrid.js`, which rewrites such a file as one plain PDF
  with the same objects under the same numbers (encrypted and signed files are left alone).
  Edited paragraphs keep the tag marks (marked-content id, language) of the text they replace
  (`copyMarks` in the engine code), so screen readers still find them.
- **Two-page view** (`web/fix/spread.js`): zoom menu › One page at a time / Two pages side by side /
  Two pages, first page on its own (like a book). Remembered between sessions; Fit width fits both.
- **Page numbers that match print** (`web/fix/labels.js`): ⋯ › Pages › Page numbers… sets PDF page
  labels (1 2 3, i ii iii, I II III, a b c, A B C or none, with optional text before and a start
  number, in parts). The page box shows the label and the position, "233 (1 of 12)", and accepts a
  label typed in. Off unless set; "Remove page numbering" takes them out of the file. Labels already
  in a file are read by the engine (`info.pageLabels`) and follow their pages.
- **Split and Extract**: bookmarks for pages left out are removed level by level, so the parts of
  an RTR issue no longer carry the other articles' headings that lead nowhere.
- About Folio credits the libraries inside PDFium and Tesseract and says where the licences are;
  `licenses/web` has the notices for them, EmbedPDF, Emscripten, fflate and NSIS.
- Tests: `tests/basics.mjs` (unchanged, all pass), `tests/view177.mjs` (two-page view and page numbers),
  `tests/tags.mjs` (tags survive an edit and a save of a Word-made PDF).

## 1.7.6
- Also built for ordinary (Intel/AMD, x64) Windows PCs: build.sh makes build/x64/Folio.exe and
  folio.nsi takes -DARCH=x64; installers are Folio-VER-Arm64-Setup.exe and Folio-VER-x64-Setup.exe, and
  each refuses the other kind of computer with a message naming the right file.
- Touchpad pinch zoom works again: host/main.go had DisablePinchZoom: true (the 1.0.0 value) since the
  1.7.0 rebuild; 1.2.0-1.6.9 had it false, so WebView2 passes the pinch to the page as Ctrl+wheel.
- The ... menu is grouped (patch176.py, fix/menu.js draws fold-outs): Open recent, Pages (Extract,
  Split, Insert, Header & footer, Watermark, Booklet, Crop marks), Text and comments, Printing checks.
- Split at bookmarks can also make one file per part of a section (e.g. each book review); the Split
  window's columns are wider.
- PDF settings, Automatic compression: grey photographs now get JPEG (the old test counted distinct
  colours, which a grey picture never has enough of).
- Installer: "Create PDF with Folio" on right-clicking .docx/.docm/.doc/.rtf/.odt in File Explorer, and
  Folio in their Open with list (in 1.5.0, missing from the 1.7 installer).
- tests/basics.mjs re-checks the everyday things asked for since 1.0.

## 1.7.5
- OpenType (.otf) fonts such as Futura PT and Arno Pro (Adobe Fonts) are offered in Header & footer,
  Edit mode and the contents page. host/fonts.go lists .otf files; the engine worker accepts fonts with
  CFF outlines (patch175.py); fix/otfcid.js rewrites what PDFium writes (a CFF font labelled as
  TrueType) into the standard form (CIDFontType0C in FontFile3) after every build, so printers and
  PDF/X-1a accept it. Test: tests/otf.mjs.
- Printing draws pages at 300 dpi (200 dpi above 150 pages) instead of 150.
- word-button/: the Word button's macro now starts Folio through WScript.Shell, so documents with
  Greek, Hebrew or other non-Western letters in their names open.

## 1.7.4
- Make a booklet (main menu): `web/fix/booklet.js` makes a copy with each page placed as a
  form XObject, two to a side in saddle-stitch order (sections, right-to-left binding, keep
  back cover, creep, fold marks, sheet sizes). Comments/fields not carried over.
  `web/patch174.py`. Tests: `tests/booklet.mjs` + `tests/booklet_check.py` (pdftotext).

## 1.7.3
- Find and replace (main menu, Ctrl+H, "Replace…" in the Find box): `web/fix/replace.js`
  searches Edit mode's text blocks (with existing edits), lists each place with before/after
  pictures of the paragraph (engine render with edits), and applies ticked places as Edit-mode
  "replace" edits in one undoable commit. Options: match capitals, whole words, curly/straight
  quotes alike, keep capitals. `web/patch173.py` (also exposes Vt for protected files).
  Test: `tests/replace.mjs`.

## 1.7.2
- Export comments (main menu "Export comments…", or "Export…" in the Comments panel):
  `web/fix/comments.js` reads every annotation straight from the PDF with `web/fix/pdflite.js`
  (so Acrobat's Insert/Replace text carets are included), takes the marked text from the
  engine, and writes a landscape Word table (own small .docx/zip writer) or UTF-8 text.
  Page labels used where the PDF has them. Host: `OpenDocument` opens .docx/.txt/.rtf/.csv
  in their usual program (anything else refused). `web/patch172.py` adds the menu items.
  Test: `tests/comments.mjs` (needs a proof PDF; `tests/proof/mk.py` makes one).

## 1.7.1
- Fixes "t.comments is not iterable" in Create PDF from Word for documents with no
  comments (or no notes/headings): 1.7.0's host sent a missing list (`null`) instead of an
  empty one. `host/word.go` now always sends `[]` (test `TestNoNullLists`), and
  `patch170.py` guards the same loops in the web code. Browser test: `tests/word-empty.mjs`.

## What changed from 1.6.9

- **The Windows half is rebuilt from source.** Folio's source was lost after 1.0, so
  1.1–1.6.9 were made by patching the finished Folio.exe. In 1.7.0 the host (window,
  files, settings, fonts, colour profiles, Word conversion, Digital IDs, signing and
  signature checks) is real Go source again, written from the 1.0.0 source plus a
  careful reading of what the 1.6.8/1.6.9 Folio.exe does (see `re/`). It is built
  with Go 1.27.5 (supported, with security fixes) instead of Go 1.24.7 (no longer
  supported), Wails 2.17.6 instead of 2.10.2, and current Go libraries.
- **Save warns when the file changed on disk** since Folio opened it (another
  program, OneDrive, another Folio window): Replace it / Save a copy instead / Cancel.
- **Full installer again**: works on a computer that never had Folio, updates any
  earlier version in place, waits for Folio to be closed, tidies away the
  `Folio-previous.old` file the 1.6.x updates left, and the version Windows shows
  is now right (1.6.x still said 1.5.0).
- Nothing about stored data changed: settings, window size, saved signatures
  (`%APPDATA%\Folio`), Digital IDs (`%APPDATA%\Folio\ids\<id>.json`, key encrypted
  to the Windows account) and the WebView2 data (recent files, crash-recovery
  copies, in `%LOCALAPPDATA%\Folio\WebView2`) are read exactly as before.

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
