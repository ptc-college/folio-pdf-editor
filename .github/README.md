# Folio

Folio is a PDF editor for Windows on Arm computers, such as the Surface Laptop with a Snapdragon processor.

**[Download the latest installer](https://github.com/ptc-college/folio-pdf-editor/releases/latest)**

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

Parts made by other people keep their own licences, which are in [licenses/web](../licenses/web). In particular, the colour profiles may be shared but not altered or sold, as [their terms](../licenses/web/icc-profiles.txt) explain.
