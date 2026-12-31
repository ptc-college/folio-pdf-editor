package main

import (
	"encoding/json"
	"path/filepath"
	"sort"
	"strings"
)

// FontEntry is one installed font face, as the frontend's font lists use it.
type FontEntry struct {
	Family string `json:"family"`
	Bold   bool   `json:"bold"`
	Italic bool   `json:"italic"`
	Path   string `json:"path"`
	Face   int    `json:"face"` // index inside a .ttc collection
}

// ListFonts returns the installed fonts (for everyone and for this user) as
// JSON, sorted by family name.
func (a *App) ListFonts() string {
	fonts := listFonts()
	if fonts == nil {
		fonts = []FontEntry{} // "[]", never "null"
	}
	sort.SliceStable(fonts, func(i, j int) bool {
		return strings.ToLower(fonts[i].Family) < strings.ToLower(fonts[j].Family)
	})
	b, _ := json.Marshal(fonts)
	return string(b)
}

// fontFileKinds are the font files the frontend can embed in a PDF.
// OpenType (.otf) fonts are listed too since 1.7.5: Folio stores their PostScript outlines
// in PDFs the standard way (see web/fix/otfcid.js).
var fontFileKinds = map[string]bool{".ttf": true, ".ttc": true, ".otf": true}

// parseFontRegName turns one registry entry of the Fonts key, such as
// "Arial Bold Italic (TrueType)" or "Cambria & Cambria Math (TrueType)",
// into font faces.
func parseFontRegName(name, path string) []FontEntry {
	if !fontFileKinds[strings.ToLower(filepath.Ext(path))] {
		return nil
	}
	if i := strings.LastIndex(name, " ("); i > 0 && strings.HasSuffix(name, ")") {
		name = name[:i]
	}
	var out []FontEntry
	for face, part := range strings.Split(name, " & ") {
		part = strings.TrimSpace(part)
		if part == "" {
			continue
		}
		e := FontEntry{Path: path, Face: face}
		lower := strings.ToLower(part)
		for _, s := range []struct {
			suffix       string
			bold, italic bool
		}{
			{" bold italic", true, true},
			{" bold oblique", true, true},
			{" bold", true, false},
			{" italic", false, true},
			{" oblique", false, true},
		} {
			if strings.HasSuffix(lower, s.suffix) {
				e.Bold, e.Italic = s.bold, s.italic
				part = part[:len(part)-len(s.suffix)]
				break
			}
		}
		e.Family = strings.TrimSpace(part)
		if e.Family != "" {
			out = append(out, e)
		}
	}
	return out
}
