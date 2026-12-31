package main

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"io/fs"
	"net/http"
	"os"
	"path/filepath"
	"sync"
	"time"
)

// fileHandler serves GET /__folio/file?path=… so the frontend can read a
// whole PDF as binary instead of in base64 chunks over IPC.
func (a *App) fileHandler() http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/__folio/file" {
			http.NotFound(w, r)
			return
		}
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		p := r.URL.Query().Get("path")
		if p == "" || !filepath.IsAbs(p) {
			http.Error(w, "absolute path required", http.StatusBadRequest)
			return
		}
		f, err := os.Open(p)
		if err != nil {
			status := http.StatusInternalServerError
			if errors.Is(err, fs.ErrNotExist) {
				status = http.StatusNotFound
			} else if errors.Is(err, fs.ErrPermission) {
				status = http.StatusForbidden
			}
			http.Error(w, friendly(err, p).Error(), status)
			return
		}
		defer f.Close()
		st, err := f.Stat()
		if err != nil || !st.Mode().IsRegular() {
			http.Error(w, "not a file", http.StatusBadRequest)
			return
		}
		h := w.Header()
		h.Set("Content-Type", "application/octet-stream")
		h.Set("Cache-Control", "no-store")
		h.Set("X-Content-Type-Options", "nosniff")
		// no Last-Modified: a file saved twice within a second must not 304
		http.ServeContent(w, r, "", time.Time{}, f)
	})
}

// ---------------------------------------------------------------- safe writes

// A write goes to a temporary file next to the target, is flushed to disk,
// and only then replaces the target, so a failure part-way never leaves a
// damaged PDF behind.
type pendingWrite struct {
	target string
	tmp    string
	f      *os.File
	n      int64
}

type writeTable struct {
	mu sync.Mutex
	m  map[string]*pendingWrite
}

func newWriteTable() *writeTable {
	return &writeTable{m: map[string]*pendingWrite{}}
}

func newToken() string {
	b := make([]byte, 12)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

func (t *writeTable) begin(target string) (string, error) {
	if target == "" || !filepath.IsAbs(target) {
		return "", errors.New("an absolute file path is required")
	}
	dir := filepath.Dir(target)
	if st, err := os.Stat(dir); err != nil || !st.IsDir() {
		return "", fmt.Errorf("the folder %s does not exist", dir)
	}
	if st, err := os.Stat(target); err == nil {
		if st.IsDir() {
			return "", fmt.Errorf("%s is a folder", target)
		}
		if st.Mode().Perm()&0o200 == 0 {
			return "", fmt.Errorf("%s is read-only. Save a copy under another name, or clear the read-only setting in the file's properties", filepath.Base(target))
		}
	}
	f, err := os.CreateTemp(dir, "~"+filepath.Base(target)+".*.folio-tmp")
	if err != nil {
		return "", fmt.Errorf("Folio can't write to %s: %w", dir, unwrapPath(err))
	}
	hideFile(f.Name())
	tok := newToken()
	t.mu.Lock()
	t.m[tok] = &pendingWrite{target: target, tmp: f.Name(), f: f}
	t.mu.Unlock()
	return tok, nil
}

func (t *writeTable) get(tok string) (*pendingWrite, error) {
	t.mu.Lock()
	defer t.mu.Unlock()
	w := t.m[tok]
	if w == nil {
		return nil, errors.New("the save was interrupted; please try again")
	}
	return w, nil
}

func (t *writeTable) chunk(tok string, data []byte) error {
	w, err := t.get(tok)
	if err != nil {
		return err
	}
	n, err := w.f.Write(data)
	w.n += int64(n)
	if err != nil {
		t.abort(tok)
		return fmt.Errorf("writing %s failed: %w", filepath.Base(w.target), unwrapPath(err))
	}
	return nil
}

func (t *writeTable) commit(tok string) error {
	w, err := t.get(tok)
	if err != nil {
		return err
	}
	t.mu.Lock()
	delete(t.m, tok)
	t.mu.Unlock()
	fail := func(err error) error {
		w.f.Close()
		os.Remove(w.tmp)
		return err
	}
	if err := w.f.Sync(); err != nil {
		return fail(fmt.Errorf("writing %s failed: %w", filepath.Base(w.target), unwrapPath(err)))
	}
	if err := w.f.Close(); err != nil {
		return fail(fmt.Errorf("writing %s failed: %w", filepath.Base(w.target), unwrapPath(err)))
	}
	unhideFile(w.tmp)
	// antivirus scanners and sync clients hold files briefly; retry for a moment
	var rerr error
	for i := 0; i < 20; i++ {
		if rerr = replaceFile(w.tmp, w.target); rerr == nil {
			return nil
		}
		time.Sleep(time.Duration(50+i*25) * time.Millisecond)
	}
	os.Remove(w.tmp)
	return fmt.Errorf("%s couldn't be replaced. It may be open in another program (close it there, then save again), or you may not have permission to change it. Details: %v", filepath.Base(w.target), unwrapPath(rerr))
}

func (t *writeTable) abort(tok string) {
	t.mu.Lock()
	w := t.m[tok]
	delete(t.m, tok)
	t.mu.Unlock()
	if w != nil {
		w.f.Close()
		os.Remove(w.tmp)
	}
}

func (t *writeTable) abortAll() {
	t.mu.Lock()
	toks := make([]string, 0, len(t.m))
	for k := range t.m {
		toks = append(toks, k)
	}
	t.mu.Unlock()
	for _, k := range toks {
		t.abort(k)
	}
}

// ---------------------------------------------------------------- errors

func unwrapPath(err error) error {
	var pe *fs.PathError
	if errors.As(err, &pe) {
		return pe.Err
	}
	var le *os.LinkError
	if errors.As(err, &le) {
		return le.Err
	}
	return err
}

func friendly(err error, path string) error {
	name := filepath.Base(path)
	switch {
	case errors.Is(err, fs.ErrNotExist):
		return fmt.Errorf("%s can't be found. It may have been moved, renamed or deleted", name)
	case errors.Is(err, fs.ErrPermission):
		return fmt.Errorf("Folio doesn't have permission to open %s", name)
	}
	return fmt.Errorf("%s: %v", name, unwrapPath(err))
}

// atomicWrite replaces a small file (settings, signature metadata) safely.
func atomicWrite(path string, data []byte) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	f, err := os.CreateTemp(filepath.Dir(path), "~"+filepath.Base(path)+".*.tmp")
	if err != nil {
		return err
	}
	if _, err := f.Write(data); err != nil {
		f.Close()
		os.Remove(f.Name())
		return err
	}
	if err := f.Sync(); err != nil {
		f.Close()
		os.Remove(f.Name())
		return err
	}
	f.Close()
	var rerr error
	for i := 0; i < 10; i++ {
		if rerr = replaceFile(f.Name(), path); rerr == nil {
			return nil
		}
		time.Sleep(50 * time.Millisecond)
	}
	os.Remove(f.Name())
	return rerr
}
