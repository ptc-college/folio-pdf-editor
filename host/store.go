package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
)

// Store keeps Folio's own data in %APPDATA%\Folio:
//
//	settings.json      preferences and recent files
//	window.json        last window size
//	signatures\        saved signatures and initials (image + metadata)
type Store struct {
	mu  sync.Mutex
	dir string
}

type WindowState struct {
	Width     int  `json:"width"`
	Height    int  `json:"height"`
	Maximised bool `json:"maximised"`
}

func NewStore() *Store {
	base, err := os.UserConfigDir()
	if err != nil || base == "" {
		base = os.TempDir()
	}
	return &Store{dir: filepath.Join(base, "Folio")}
}

func (s *Store) path(name ...string) string {
	return filepath.Join(append([]string{s.dir}, name...)...)
}

// ---------------------------------------------------------------- settings

func (s *Store) loadSettings() string {
	b, err := os.ReadFile(s.path("settings.json"))
	if err != nil || !json.Valid(b) {
		return ""
	}
	return string(b)
}

func (s *Store) saveSettings(data string) error {
	if !json.Valid([]byte(data)) {
		return errors.New("settings are not valid JSON")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	return atomicWrite(s.path("settings.json"), []byte(data))
}

func (s *Store) loadWindow() WindowState {
	ws := WindowState{Width: 1280, Height: 860}
	b, err := os.ReadFile(s.path("window.json"))
	if err == nil {
		_ = json.Unmarshal(b, &ws)
	}
	ws.Width = clamp(ws.Width, 760, 7680)
	ws.Height = clamp(ws.Height, 520, 4320)
	return ws
}

func (s *Store) saveWindow(ws WindowState) {
	if ws.Width <= 0 || ws.Height <= 0 {
		return
	}
	b, _ := json.Marshal(ws)
	s.mu.Lock()
	defer s.mu.Unlock()
	_ = atomicWrite(s.path("window.json"), b)
}

func clamp(v, lo, hi int) int {
	if v < lo {
		return lo
	}
	if v > hi {
		return hi
	}
	return v
}

// ---------------------------------------------------------------- signatures

var sigID = regexp.MustCompile(`^[A-Za-z0-9_-]{1,64}$`)

func (s *Store) sigDir() string { return s.path("signatures") }

func checkID(id string) error {
	if !sigID.MatchString(id) {
		return fmt.Errorf("invalid signature id %q", id)
	}
	return nil
}

func (s *Store) listSignatures() (string, error) {
	entries, err := os.ReadDir(s.sigDir())
	if errors.Is(err, os.ErrNotExist) {
		return "[]", nil
	}
	if err != nil {
		return "", err
	}
	type item struct {
		meta    map[string]any
		created string
	}
	var items []item
	for _, e := range entries {
		name := e.Name()
		if e.IsDir() || !strings.HasSuffix(name, ".json") {
			continue
		}
		id := strings.TrimSuffix(name, ".json")
		if checkID(id) != nil {
			continue
		}
		if _, err := os.Stat(filepath.Join(s.sigDir(), id+protectedExt)); err != nil {
			continue
		}
		b, err := os.ReadFile(filepath.Join(s.sigDir(), name))
		if err != nil {
			continue
		}
		var m map[string]any
		if json.Unmarshal(b, &m) != nil {
			continue
		}
		m["id"] = id
		c, _ := m["created"].(string)
		items = append(items, item{m, c})
	}
	sort.SliceStable(items, func(i, j int) bool { return items[i].created < items[j].created })
	out := make([]map[string]any, len(items))
	for i, it := range items {
		out[i] = it.meta
	}
	b, err := json.Marshal(out)
	return string(b), err
}

func (s *Store) readSignature(id string) ([]byte, error) {
	if err := checkID(id); err != nil {
		return nil, err
	}
	b, err := os.ReadFile(filepath.Join(s.sigDir(), id+protectedExt))
	if err != nil {
		return nil, errors.New("this signature can't be found; it may have been deleted")
	}
	png, err := unprotect(b)
	if err != nil {
		return nil, errors.New("this signature was saved under another Windows account or on another computer and can't be used here; please add it again")
	}
	return png, nil
}

func (s *Store) saveSignature(metaJSON string, png []byte) error {
	var meta map[string]any
	if err := json.Unmarshal([]byte(metaJSON), &meta); err != nil {
		return err
	}
	id, _ := meta["id"].(string)
	if err := checkID(id); err != nil {
		return err
	}
	if len(png) < 8 || string(png[1:4]) != "PNG" {
		return errors.New("the signature image is not a PNG")
	}
	enc, err := protect(png)
	if err != nil {
		return fmt.Errorf("the signature couldn't be stored securely: %w", err)
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := os.MkdirAll(s.sigDir(), 0o700); err != nil {
		return err
	}
	if err := atomicWrite(filepath.Join(s.sigDir(), id+protectedExt), enc); err != nil {
		return err
	}
	mb, _ := json.MarshalIndent(meta, "", "  ")
	return atomicWrite(filepath.Join(s.sigDir(), id+".json"), mb)
}

func (s *Store) deleteSignature(id string) error {
	if err := checkID(id); err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	err1 := os.Remove(filepath.Join(s.sigDir(), id+protectedExt))
	err2 := os.Remove(filepath.Join(s.sigDir(), id+".json"))
	for _, err := range []error{err1, err2} {
		if err != nil && !errors.Is(err, os.ErrNotExist) {
			return err
		}
	}
	return nil
}
