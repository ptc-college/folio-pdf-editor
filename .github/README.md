# Folio

Folio is a PDF editor for Windows.

**[Download the latest installer](https://github.com/ptc-college/folio-pdf-editor/releases/latest)**, choosing the one for your kind of computer:

- **Folio-…-Arm64-Setup.exe** for Windows on Arm computers, such as a Surface Laptop with a Snapdragon processor.
- **Folio-…-x64-Setup.exe** for ordinary Windows PCs with an Intel or AMD processor.

Not sure which you have? Open **Settings › System › About** and look at **System type**: "ARM-based processor" means Arm64, and "x64-based processor" means x64. If you pick the wrong one, the installer says so and names the right file.

It installs for your own Windows account, without administrator rights. A newer version updates the older one and keeps your settings.

The installer isn't digitally signed, so Windows may warn that it doesn't recognise the app. If you are happy to go ahead, choose **More info**, then **Run anyway**.

## What it does

- Edits text, finds and replaces, and adds comments and links
- Extracts, splits, inserts and crops pages, and adds headers, footers and watermarks
- Makes PDFs from Word documents (needs Microsoft Word) and embeds the fonts
- Makes PDF/X-1a files and checks PDFs for commercial printing
- Makes booklets with the pages in folding order
- Recognises text in scanned pages
- Signs PDFs with a Digital ID, and protects them with a password

## The code

The [technical notes](../README.md) explain how Folio is put together and how to build it.

## Licence

Folio's own code is under the [MIT licence](../LICENSE): you may use, change and share it, as long as you keep the copyright notice.

Parts made by other people, listed below, keep their own licences.

## Credits

Folio is built on other people's work, with thanks to:

- **[PDFium](https://pdfium.googlesource.com/pdfium/)**, Google's PDF engine, which reads, draws and edits the pages. Folio uses it through the **[EmbedPDF](https://www.embedpdf.com)** runtime by CloudPDF. PDFium itself includes [FreeType](https://freetype.org), Skia, HarfBuzz, OpenJPEG, libjpeg-turbo and others.
- **[qpdf](https://github.com/qpdf/qpdf)**, for password protection
- **[Tesseract](https://github.com/tesseract-ocr/tesseract)**, through [tesseract.js](https://github.com/naptha/tesseract.js), for recognising text in scanned pages
- **[Little CMS](https://www.littlecms.com)**, for converting colours for print, with colour profiles from IDEAlliance, X-Rite, Heidelberg and the European Color Initiative
- **[Wails](https://wails.io)** and **[React](https://react.dev)**, for the app's window and controls, and Microsoft's **[Fluent UI icons](https://github.com/microsoft/fluentui-system-icons)**
- The **DejaVu**, **Caveat**, **Dancing Script**, **Great Vibes** and **Homemade Apple** fonts

Portions of this software are copyright © The FreeType Project (www.freetype.org). All rights reserved. This software is based in part on the work of the Independent JPEG Group.

The [full list](../licenses/web/THIRD-PARTY-NOTICES.txt) and every licence are in [licenses/web](../licenses/web). The Go libraries in the Windows part are named in [host/go.mod](../host/go.mod), and the installer puts their licences in Folio's `licenses` folder with the rest. The colour profiles may be shared but not altered or sold, as [their terms](../licenses/web/icc-profiles.txt) explain.

Folio is an independent project. It is not affiliated with or endorsed by Google or any of the projects above.
