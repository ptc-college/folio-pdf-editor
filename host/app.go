package main

import (
	"context"
	"encoding/base64"
	"errors"
	"io"
	"os"
	"os/user"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"

	"github.com/wailsapp/wails/v2/pkg/options"
	"github.com/wailsapp/wails/v2/pkg/runtime"
)

// App is bound to the frontend as window.go.main.App.
type App struct {
	ctx    context.Context
	store  *Store
	writes *writeTable

	// close handling: once the frontend is listening, the window's close
	// button asks it first (to offer saving); Quit then closes for real
	frontendReady atomic.Bool
	allowClose    atomic.Bool

	// files passed on the command line, handed to the frontend once
	launchMu    sync.Mutex
	launchFiles []string
}

func NewApp() *App {
	return &App{
		store:       NewStore(),
		writes:      newWriteTable(),
		launchFiles: filesFromArgs(os.Args[1:], ""),
	}
}

// ---------------------------------------------------------------- lifecycle

func (a *App) startup(ctx context.Context) {
	a.ctx = ctx
	runtime.OnFileDrop(ctx, func(_, _ int, paths []string) {
		out := make([]string, 0, len(paths))
		for _, p := range paths {
			if p != "" {
				out = append(out, p)
			}
		}
		runtime.EventsEmit(ctx, "folio:dropped", out)
	})
}

// selfTest is set by builds with the selftest tag (see selftest.go)
var selfTest func(a *App)

func (a *App) domReady(ctx context.Context) {
	if selfTest != nil {
		go selfTest(a)
	}
	// a window remembered from a bigger monitor must still fit this one
	screens, err := runtime.ScreenGetAll(ctx)
	if err != nil || runtime.WindowIsMaximised(ctx) {
		return
	}
	for _, s := range screens {
		if !s.IsCurrent || s.Size.Width <= 0 {
			continue
		}
		w, h := runtime.WindowGetSize(ctx)
		maxW, maxH := s.Size.Width-32, s.Size.Height-64
		if w > maxW || h > maxH {
			runtime.WindowSetSize(ctx, min(w, maxW), min(h, maxH))
			runtime.WindowCenter(ctx)
		}
	}
}

func (a *App) beforeClose(ctx context.Context) bool {
	if a.allowClose.Load() || !a.frontendReady.Load() {
		a.rememberWindow(ctx)
		return false
	}
	runtime.EventsEmit(ctx, "folio:close-requested")
	return true
}

func (a *App) shutdown(context.Context) {
	a.writes.abortAll()
}

func (a *App) rememberWindow(ctx context.Context) {
	ws := WindowState{Maximised: runtime.WindowIsMaximised(ctx)}
	if runtime.WindowIsNormal(ctx) {
		ws.Width, ws.Height = runtime.WindowGetSize(ctx)
	} else {
		prev := a.store.loadWindow()
		ws.Width, ws.Height = prev.Width, prev.Height
	}
	a.store.saveWindow(ws)
}

func (a *App) secondInstance(data options.SecondInstanceData) {
	if a.ctx == nil {
		return
	}
	runtime.WindowUnminimise(a.ctx)
	runtime.Show(a.ctx)
	files := filesFromArgs(data.Args, data.WorkingDirectory)
	if len(files) > 0 {
		runtime.EventsEmit(a.ctx, "folio:open-files", files)
	}
	bringToFront()
}

// FrontendReady is called once the frontend handles close requests itself.
func (a *App) FrontendReady() {
	a.frontendReady.Store(true)
}

// Quit closes the app without asking again.
func (a *App) Quit() {
	a.allowClose.Store(true)
	runtime.Quit(a.ctx)
}

// LaunchFiles returns the PDFs Folio was started with (once).
func (a *App) LaunchFiles() []string {
	a.launchMu.Lock()
	defer a.launchMu.Unlock()
	f := a.launchFiles
	a.launchFiles = nil
	if f == nil {
		return []string{}
	}
	return f
}

func filesFromArgs(args []string, wd string) []string {
	out := []string{}
	for _, arg := range args {
		if arg == "" || strings.HasPrefix(arg, "-") {
			continue
		}
		p := arg
		if !filepath.IsAbs(p) && wd != "" {
			p = filepath.Join(wd, p)
		}
		if abs, err := filepath.Abs(p); err == nil {
			p = abs
		}
		if st, err := os.Stat(p); err == nil && st.Mode().IsRegular() {
			out = append(out, p)
		}
	}
	return out
}

// ---------------------------------------------------------------- window

func (a *App) SetTitle(title string) {
	runtime.WindowSetTitle(a.ctx, title)
}

func (a *App) SetTheme(theme string) {
	switch theme {
	case "light":
		runtime.WindowSetLightTheme(a.ctx)
	case "dark":
		runtime.WindowSetDarkTheme(a.ctx)
	default:
		runtime.WindowSetSystemDefaultTheme(a.ctx)
	}
}

// ---------------------------------------------------------------- dialogs

func filters(name, pattern string) []runtime.FileFilter {
	if pattern == "" {
		return nil
	}
	if name == "" {
		name = pattern
	}
	return []runtime.FileFilter{{DisplayName: name, Pattern: pattern}}
}

func (a *App) OpenFileDialog(title string, multiple bool, filterName, filterPattern string) ([]string, error) {
	opts := runtime.OpenDialogOptions{Title: title, Filters: filters(filterName, filterPattern)}
	if multiple {
		files, err := runtime.OpenMultipleFilesDialog(a.ctx, opts)
		if files == nil {
			files = []string{}
		}
		return files, err
	}
	f, err := runtime.OpenFileDialog(a.ctx, opts)
	if err != nil || f == "" {
		return []string{}, err
	}
	return []string{f}, nil
}

func (a *App) SaveFileDialog(title, defaultName, defaultDir, filterName, filterPattern string) (string, error) {
	if defaultDir != "" {
		if st, err := os.Stat(defaultDir); err != nil || !st.IsDir() {
			defaultDir = ""
		}
	}
	p, err := runtime.SaveFileDialog(a.ctx, runtime.SaveDialogOptions{
		Title:            title,
		DefaultFilename:  defaultName,
		DefaultDirectory: defaultDir,
		Filters:          filters(filterName, filterPattern),
	})
	if err != nil || p == "" {
		return "", err
	}
	if strings.Contains(strings.ToLower(filterPattern), "*.pdf") && !strings.EqualFold(filepath.Ext(p), ".pdf") {
		p += ".pdf"
	}
	return p, nil
}

func (a *App) PickFolder(title string) (string, error) {
	return runtime.OpenDirectoryDialog(a.ctx, runtime.OpenDialogOptions{Title: title})
}

// ---------------------------------------------------------------- files

func (a *App) FileExists(path string) bool {
	st, err := os.Stat(path)
	return err == nil && st.Mode().IsRegular()
}

func (a *App) FileSize(path string) (int64, error) {
	st, err := os.Stat(path)
	if err != nil {
		return 0, friendly(err, path)
	}
	if !st.Mode().IsRegular() {
		return 0, errors.New("not a file: " + path)
	}
	return st.Size(), nil
}

func (a *App) ReadChunk(path string, offset, length int64) (string, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", friendly(err, path)
	}
	defer f.Close()
	if length < 0 || length > 64<<20 {
		return "", errors.New("chunk too large")
	}
	buf := make([]byte, length)
	n, err := f.ReadAt(buf, offset)
	if err != nil && !errors.Is(err, io.EOF) {
		return "", friendly(err, path)
	}
	return base64.StdEncoding.EncodeToString(buf[:n]), nil
}

func (a *App) WriteBegin(path string) (string, error) {
	return a.writes.begin(path)
}

func (a *App) WriteChunk(token, b64 string) error {
	data, err := base64.StdEncoding.DecodeString(b64)
	if err != nil {
		return err
	}
	return a.writes.chunk(token, data)
}

func (a *App) WriteCommit(token string) error {
	return a.writes.commit(token)
}

func (a *App) WriteAbort(token string) {
	a.writes.abort(token)
}

func (a *App) ShowInFolder(path string) error {
	return showInFolder(path)
}

// ---------------------------------------------------------------- storage

func (a *App) LoadSettings() string {
	return a.store.loadSettings()
}

func (a *App) SaveSettings(json string) error {
	return a.store.saveSettings(json)
}

func (a *App) ListSignatures() (string, error) {
	return a.store.listSignatures()
}

func (a *App) ReadSignature(id string) (string, error) {
	b, err := a.store.readSignature(id)
	if err != nil {
		return "", err
	}
	return base64.StdEncoding.EncodeToString(b), nil
}

func (a *App) SaveSignature(metaJSON, b64 string) error {
	png, err := base64.StdEncoding.DecodeString(b64)
	if err != nil {
		return err
	}
	return a.store.saveSignature(metaJSON, png)
}

func (a *App) DeleteSignature(id string) error {
	return a.store.deleteSignature(id)
}

// UserName is the default author name for comments.
func (a *App) UserName() string {
	if n := displayName(); n != "" {
		return n
	}
	u, err := user.Current()
	if err != nil {
		return ""
	}
	if u.Name != "" {
		return u.Name
	}
	name := u.Username
	if i := strings.LastIndexAny(name, `\/`); i >= 0 {
		name = name[i+1:]
	}
	return name
}

// Version reports the app version for the About box.
func (a *App) Version() string {
	return Version
}
