// Folio: a PDF editor for Windows. The user interface and the PDF engine
// (PDFium compiled to WebAssembly) run inside WebView2; this host provides
// the window, native dialogs, file access and per-user storage.
package main

import (
	"embed"
	"fmt"
	"os"
	"path/filepath"

	"github.com/wailsapp/wails/v2"
	"github.com/wailsapp/wails/v2/pkg/options"
	"github.com/wailsapp/wails/v2/pkg/options/assetserver"
	"github.com/wailsapp/wails/v2/pkg/options/linux"
	"github.com/wailsapp/wails/v2/pkg/options/windows"
)

//go:embed all:dist
var assets embed.FS

// Version is set at build time with -ldflags "-X main.Version=…".
var Version = "1.0.0"

const appID = "com.folio.pdf-editor.c6d1"

func main() {
	app := NewApp()
	ws := app.store.loadWindow()
	dark := systemPrefersDark()
	bg := &options.RGBA{R: 0xdd, G: 0xe1, B: 0xe6, A: 0xff}
	if dark {
		bg = &options.RGBA{R: 0x1d, G: 0x20, B: 0x25, A: 0xff}
	}
	start := options.Normal
	if ws.Maximised {
		start = options.Maximised
	}

	err := wails.Run(&options.App{
		Title:            "Folio",
		Width:            ws.Width,
		Height:           ws.Height,
		MinWidth:         760,
		MinHeight:        520,
		WindowStartState: start,
		BackgroundColour: bg,
		AssetServer: &assetserver.Options{
			Assets:  assets,
			Handler: app.fileHandler(),
		},
		OnStartup:     app.startup,
		OnDomReady:    app.domReady,
		OnBeforeClose: app.beforeClose,
		OnShutdown:    app.shutdown,
		Bind:          []interface{}{app},
		SingleInstanceLock: &options.SingleInstanceLock{
			UniqueId:               appID,
			OnSecondInstanceLaunch: app.secondInstance,
		},
		DragAndDrop: &options.DragAndDrop{
			EnableFileDrop:     true,
			DisableWebViewDrop: false,
		},
		EnableDefaultContextMenu: false,
		Windows: &windows.Options{
			Theme:                windows.SystemDefault,
			IsZoomControlEnabled: false,
			ZoomFactor:           1.0,
			DisablePinchZoom:     false, // touchpad pinch must reach the page as Ctrl+wheel (as in 1.2.0-1.6.9)
			WebviewUserDataPath:  webviewDataDir(),
		},
		Linux: &linux.Options{ProgramName: "Folio"},
	})
	if err != nil {
		fatal(err)
	}
}

func webviewDataDir() string {
	base, err := os.UserCacheDir() // %LOCALAPPDATA% on Windows
	if err != nil {
		return ""
	}
	return filepath.Join(base, "Folio", "WebView2")
}

func fatal(err error) {
	msg := fmt.Sprintf("Folio could not start.\n\n%v", err)
	showFatal(msg)
	os.Exit(1)
}
