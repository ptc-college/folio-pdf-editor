package main

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"io"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestSafeWriteReplacesAndCleansUp(t *testing.T) {
	dir := t.TempDir()
	target := filepath.Join(dir, "doc.pdf")
	os.WriteFile(target, []byte("old"), 0o644)
	a := NewApp()
	tok, err := a.WriteBegin(target)
	if err != nil {
		t.Fatal(err)
	}
	big := bytes.Repeat([]byte("%PDF-1.7 data "), 500000)
	for off := 0; off < len(big); off += 1 << 20 {
		end := min(off+(1<<20), len(big))
		if err := a.WriteChunk(tok, base64.StdEncoding.EncodeToString(big[off:end])); err != nil {
			t.Fatal(err)
		}
	}
	// the original is untouched until commit
	if b, _ := os.ReadFile(target); string(b) != "old" {
		t.Fatal("target changed before commit")
	}
	if err := a.WriteCommit(tok); err != nil {
		t.Fatal(err)
	}
	b, _ := os.ReadFile(target)
	if !bytes.Equal(b, big) {
		t.Fatal("content mismatch")
	}
	entries, _ := os.ReadDir(dir)
	if len(entries) != 1 {
		t.Fatalf("temporary files left behind: %v", entries)
	}
}

func TestAbortLeavesOriginal(t *testing.T) {
	dir := t.TempDir()
	target := filepath.Join(dir, "doc.pdf")
	os.WriteFile(target, []byte("old"), 0o644)
	a := NewApp()
	tok, _ := a.WriteBegin(target)
	a.WriteChunk(tok, base64.StdEncoding.EncodeToString([]byte("partial")))
	a.WriteAbort(tok)
	if b, _ := os.ReadFile(target); string(b) != "old" {
		t.Fatal("abort damaged the original")
	}
	if entries, _ := os.ReadDir(dir); len(entries) != 1 {
		t.Fatal("temporary file left behind")
	}
	if err := a.WriteCommit(tok); err == nil {
		t.Fatal("commit after abort should fail")
	}
}

func TestWriteRejectsBadTargets(t *testing.T) {
	a := NewApp()
	if _, err := a.WriteBegin("relative.pdf"); err == nil {
		t.Fatal("relative path accepted")
	}
	if _, err := a.WriteBegin(filepath.Join(t.TempDir(), "missing", "x.pdf")); err == nil {
		t.Fatal("missing folder accepted")
	}
	dir := t.TempDir()
	ro := filepath.Join(dir, "ro.pdf")
	os.WriteFile(ro, []byte("x"), 0o444)
	if _, err := a.WriteBegin(ro); err == nil || !strings.Contains(err.Error(), "read-only") {
		t.Fatalf("read-only file: %v", err)
	}
}

func TestFileHandler(t *testing.T) {
	dir := t.TempDir()
	p := filepath.Join(dir, "a b ü.pdf")
	data := bytes.Repeat([]byte{0, 1, 2, 255}, 100000)
	os.WriteFile(p, data, 0o644)
	h := NewApp().fileHandler()

	get := func(path string) *httptest.ResponseRecorder {
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, httptest.NewRequest("GET", "/__folio/file?path="+url.QueryEscape(path), nil))
		return rec
	}
	rec := get(p)
	if rec.Code != 200 || !bytes.Equal(rec.Body.Bytes(), data) {
		t.Fatalf("read failed: %d", rec.Code)
	}
	if rec.Header().Get("Cache-Control") != "no-store" {
		t.Fatal("response may be cached")
	}
	if get(filepath.Join(dir, "nope.pdf")).Code != 404 {
		t.Fatal("missing file should 404")
	}
	if get("relative.pdf").Code != 400 {
		t.Fatal("relative path should be refused")
	}
	if get(dir).Code != 400 {
		t.Fatal("folders should be refused")
	}
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest("GET", "/elsewhere", nil))
	if rec.Code != 404 {
		t.Fatal("other paths should 404")
	}
}

func TestReadChunk(t *testing.T) {
	p := filepath.Join(t.TempDir(), "x.pdf")
	os.WriteFile(p, []byte("0123456789"), 0o644)
	a := NewApp()
	n, _ := a.FileSize(p)
	if n != 10 {
		t.Fatal("size")
	}
	s, err := a.ReadChunk(p, 7, 10)
	if err != nil {
		t.Fatal(err)
	}
	b, _ := base64.StdEncoding.DecodeString(s)
	if string(b) != "789" {
		t.Fatalf("got %q", b)
	}
	if _, err := a.FileSize(p + ".missing"); err == nil || !strings.Contains(err.Error(), "can't be found") {
		t.Fatalf("friendly error expected, got %v", err)
	}
}

func TestStore(t *testing.T) {
	s := &Store{dir: t.TempDir()}
	if s.loadSettings() != "" {
		t.Fatal("fresh settings should be empty")
	}
	if err := s.saveSettings(`{"author":"J H"}`); err != nil {
		t.Fatal(err)
	}
	if s.loadSettings() != `{"author":"J H"}` {
		t.Fatal("settings round trip")
	}
	if s.saveSettings("{bad") == nil {
		t.Fatal("invalid JSON accepted")
	}

	ws := s.loadWindow()
	if ws.Width != 1280 || ws.Height != 860 {
		t.Fatal("default window size")
	}
	s.saveWindow(WindowState{Width: 99999, Height: 10, Maximised: true})
	ws = s.loadWindow()
	if ws.Width != 7680 || ws.Height != 520 || !ws.Maximised {
		t.Fatalf("window state clamped: %+v", ws)
	}

	png := append([]byte("\x89PNG\r\n\x1a\n"), bytes.Repeat([]byte{7}, 100)...)
	for i, id := range []string{"sig-b", "sig-a"} {
		meta := `{"id":"` + id + `","kind":"signature","label":"L","width":10,"height":5,"created":"2026-10-1` + string(rune('0'+i)) + `"}`
		if err := s.saveSignature(meta, png); err != nil {
			t.Fatal(err)
		}
	}
	list, _ := s.listSignatures()
	var metas []map[string]any
	json.Unmarshal([]byte(list), &metas)
	if len(metas) != 2 || metas[0]["id"] != "sig-b" {
		t.Fatalf("list order: %s", list)
	}
	got, err := s.readSignature("sig-a")
	if err != nil || !bytes.Equal(got, png) {
		t.Fatal("signature round trip")
	}
	if s.saveSignature(`{"id":"../evil"}`, png) == nil {
		t.Fatal("path traversal accepted")
	}
	if s.saveSignature(`{"id":"x"}`, []byte("not a png")) == nil {
		t.Fatal("non-PNG accepted")
	}
	if _, err := s.readSignature("..\\x"); err == nil {
		t.Fatal("bad id read")
	}
	s.deleteSignature("sig-a")
	list, _ = s.listSignatures()
	if strings.Contains(list, "sig-a") {
		t.Fatal("delete")
	}
}

func TestFilesFromArgs(t *testing.T) {
	dir := t.TempDir()
	os.WriteFile(filepath.Join(dir, "a.pdf"), []byte("x"), 0o644)
	got := filesFromArgs([]string{"--flag", "a.pdf", "missing.pdf", dir}, dir)
	if len(got) != 1 || got[0] != filepath.Join(dir, "a.pdf") {
		t.Fatalf("got %v", got)
	}
}

var _ = io.EOF
