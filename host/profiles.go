package main

import (
	"encoding/binary"
	"encoding/json"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"unicode/utf16"
)

// ColorProfile is an installed CMYK printer profile (for PDF/X output).
type ColorProfile struct {
	Path        string `json:"path"`
	Description string `json:"description"`
	Size        int64  `json:"size"`
}

// profileDirs are the places Windows and Adobe keep ICC profiles.
func profileDirs() []string {
	var dirs []string
	if root := os.Getenv("SystemRoot"); root != "" {
		dirs = append(dirs, filepath.Join(root, "System32", "spool", "drivers", "color"))
	}
	for _, env := range []string{"CommonProgramFiles", "CommonProgramFiles(x86)", "CommonProgramW6432"} {
		if v := os.Getenv(env); v != "" {
			dirs = append(dirs, filepath.Join(v, "Adobe", "Color", "Profiles"))
		}
	}
	if v := os.Getenv("APPDATA"); v != "" {
		dirs = append(dirs, filepath.Join(v, "Adobe", "Color", "Profiles"))
	}
	return dirs
}

// ListColorProfiles returns the CMYK output profiles found, as JSON.
func (a *App) ListColorProfiles() string {
	out := []ColorProfile{}
	seen := map[string]bool{}
	for _, d := range profileDirs() {
		walkProfiles(d, 0, func(path string, size int64) {
			key := strings.ToLower(path)
			if seen[key] {
				return
			}
			seen[key] = true
			if desc, ok := cmykProfile(path); ok {
				out = append(out, ColorProfile{Path: path, Description: desc, Size: size})
			}
		})
	}
	sort.SliceStable(out, func(i, j int) bool {
		return strings.ToLower(out[i].Description) < strings.ToLower(out[j].Description)
	})
	b, _ := json.Marshal(out)
	return string(b)
}

func walkProfiles(dir string, depth int, fn func(path string, size int64)) {
	if depth > 3 {
		return
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return
	}
	for _, e := range entries {
		p := filepath.Join(dir, e.Name())
		if e.IsDir() {
			walkProfiles(p, depth+1, fn)
			continue
		}
		ext := strings.ToLower(filepath.Ext(e.Name()))
		if ext != ".icc" && ext != ".icm" {
			continue
		}
		info, err := e.Info()
		if err != nil || info.Size() < 132 || info.Size() > 64<<20 {
			continue
		}
		fn(p, info.Size())
	}
}

// cmykProfile reports whether path is an ICC output (printer) profile for
// CMYK, and its description (falling back to the file name).
func cmykProfile(path string) (string, bool) {
	f, err := os.Open(path)
	if err != nil {
		return "", false
	}
	defer f.Close()
	head := make([]byte, 132)
	if _, err := io.ReadFull(f, head); err != nil {
		return "", false
	}
	if string(head[36:40]) != "acsp" || string(head[12:16]) != "prtr" || string(head[16:20]) != "CMYK" {
		return "", false
	}
	desc := ""
	count := binary.BigEndian.Uint32(head[128:132])
	if count <= 200 {
		table := make([]byte, 12*count)
		if _, err := io.ReadFull(f, table); err == nil {
			for i := 0; i+12 <= len(table); i += 12 {
				if string(table[i:i+4]) != "desc" {
					continue
				}
				off := binary.BigEndian.Uint32(table[i+4 : i+8])
				size := binary.BigEndian.Uint32(table[i+8 : i+12])
				if size < 12 || size > 1<<20-12 {
					break
				}
				buf := make([]byte, size)
				if _, err := f.ReadAt(buf, int64(off)); err == nil {
					desc = profileText(buf)
				}
				break
			}
		}
	}
	if desc == "" {
		base := filepath.Base(path)
		desc = strings.TrimSuffix(base, filepath.Ext(base))
	}
	return desc, true
}

// profileText reads a 'desc' (ICC v2) or 'mluc' (ICC v4) text tag.
func profileText(b []byte) string {
	if len(b) < 12 {
		return ""
	}
	switch string(b[0:4]) {
	case "desc":
		n := int(binary.BigEndian.Uint32(b[8:12]))
		if n <= 0 || 12+n > len(b) {
			return ""
		}
		return strings.TrimSpace(strings.TrimRight(string(b[12:12+n]), "\x00"))
	case "mluc":
		if len(b) < 28 || binary.BigEndian.Uint32(b[8:12]) == 0 {
			return ""
		}
		length := int(binary.BigEndian.Uint32(b[20:24]))
		off := int(binary.BigEndian.Uint32(b[24:28]))
		if off < 0 || length < 0 || off+length > len(b) {
			return ""
		}
		u := make([]uint16, length/2)
		for i := range u {
			u[i] = binary.BigEndian.Uint16(b[off+2*i:])
		}
		return strings.TrimSpace(strings.TrimRight(string(utf16.Decode(u)), "\x00"))
	}
	return ""
}
