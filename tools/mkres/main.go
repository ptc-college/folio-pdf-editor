// mkres writes the Windows resources (icons, manifest, version information)
// for Folio.exe as .syso objects that `go build` links in automatically.
//
//	go run . -png ../../assets/icon/png -out ../../host -version 1.0.0
package main

import (
	"flag"
	"fmt"
	"image"
	"image/png"
	"os"
	"path/filepath"

	"github.com/tc-hib/winres"
	"github.com/tc-hib/winres/version"
)

var sizes = []int{16, 20, 24, 32, 40, 48, 64, 96, 128, 256}

func loadIcon(dir, kind string) (*winres.Icon, error) {
	var imgs []image.Image
	for _, n := range sizes {
		f, err := os.Open(filepath.Join(dir, fmt.Sprintf("%s-%d.png", kind, n)))
		if err != nil {
			return nil, err
		}
		img, err := png.Decode(f)
		f.Close()
		if err != nil {
			return nil, err
		}
		imgs = append(imgs, img)
	}
	return winres.NewIconFromImages(imgs)
}

func main() {
	pngDir := flag.String("png", "", "folder with app-N.png and doc-N.png")
	outDir := flag.String("out", ".", "folder for the .syso files")
	ver := flag.String("version", "1.0.0", "product version")
	icoOut := flag.String("ico", "", "also write app.ico and doc.ico to this folder")
	flag.String("icofrom", "", "without -png: read app.ico and doc.ico from this folder")
	flag.Parse()

	icoIn := flag.Lookup("icofrom").Value.String()
	var app, doc *winres.Icon
	var err error
	if *pngDir != "" {
		app, err = loadIcon(*pngDir, "app")
		check(err)
		doc, err = loadIcon(*pngDir, "doc")
		check(err)
	} else {
		app, err = loadICO(filepath.Join(icoIn, "app.ico"))
		check(err)
		doc, err = loadICO(filepath.Join(icoIn, "doc.ico"))
		check(err)
	}

	rs := winres.ResourceSet{}
	// Wails loads the window icon from icon group 3
	check(rs.SetIcon(winres.ID(3), app))
	// document icon for PDFs opened with Folio (referenced as Folio.exe,-4)
	check(rs.SetIcon(winres.ID(4), doc))

	rs.SetManifest(winres.AppManifest{
		Description:         "Folio PDF editor",
		Compatibility:       winres.Win10AndAbove,
		ExecutionLevel:      winres.AsInvoker,
		DPIAwareness:        winres.DPIPerMonitorV2,
		LongPathAware:       true,
		UseCommonControlsV6: true,
	})

	var vi version.Info
	vi.SetFileVersion(*ver + ".0")
	vi.SetProductVersion(*ver)
	for k, v := range map[string]string{
		version.ProductName:      "Folio",
		version.FileDescription:  "Folio PDF editor",
		version.InternalName:     "Folio",
		version.OriginalFilename: "Folio.exe",
		version.LegalCopyright:   "Folio. PDF engine: PDFium (BSD-3-Clause) via EmbedPDF (Apache-2.0). See the licenses folder.",
	} {
		check(vi.Set(version.LangDefault, k, v))
	}
	rs.SetVersionInfo(vi)

	for arch, a := range map[string]winres.Arch{"arm64": winres.ArchARM64, "amd64": winres.ArchAMD64} {
		f, err := os.Create(filepath.Join(*outDir, "rsrc_windows_"+arch+".syso"))
		check(err)
		check(rs.WriteObject(f, a))
		check(f.Close())
	}

	if *icoOut != "" {
		for name, ic := range map[string]*winres.Icon{"app.ico": app, "doc.ico": doc} {
			f, err := os.Create(filepath.Join(*icoOut, name))
			check(err)
			check(ic.SaveICO(f))
			check(f.Close())
		}
	}
}

func loadICO(path string) (*winres.Icon, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	return winres.LoadICO(f)
}

func check(err error) {
	if err != nil {
		fmt.Fprintln(os.Stderr, "mkres:", err)
		os.Exit(1)
	}
}
