package main

import (
	"encoding/json"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"github.com/wailsapp/wails/v2/pkg/runtime"
)

// Create PDF from Word: Microsoft Word (through COM automation) lays out the
// document and writes the PDF; Folio marks headings, notes and comments with
// bookmarks first so the frontend can turn them into PDF bookmarks, links and
// comments afterwards.

// WordStyleChoice is a paragraph style whose paragraphs become bookmarks.
// Builtin 1–9 means Word's own "Heading 1"–"Heading 9" in any language;
// otherwise Name is the style's name.
type WordStyleChoice struct {
	Builtin int    `json:"builtin"`
	Name    string `json:"name"`
	Level   int    `json:"level"`
}

type WordOptions struct {
	Styles        []WordStyleChoice `json:"styles"`
	Notes         bool              `json:"notes"`
	Comments      bool              `json:"comments"`
	WordBookmarks bool              `json:"wordBookmarks"`
	Tagged        bool              `json:"tagged"`
	DocProps      bool              `json:"docProps"`
	Markup        bool              `json:"markup"`
	PDFA          bool              `json:"pdfa"`
	Screen        bool              `json:"screen"`
	From          int               `json:"from"`
	To            int               `json:"to"`
}

// WordHeading is a paragraph Folio bookmarked as FolioH<level>_<n>.
type WordHeading struct {
	Name  string `json:"name"`
	Level int    `json:"level"`
	Text  string `json:"text"`
	Style string `json:"style"`
}

// WordNote is a footnote or endnote: Ref is the bookmark on the reference
// mark in the text, Note the bookmark at the start of the note itself.
type WordNote struct {
	Kind  string `json:"kind"` // "foot" or "end"
	Index int    `json:"index"`
	Mark  string `json:"mark"`
	Ref   string `json:"ref"`
	Note  string `json:"note"`
}

// WordComment is a Word comment; Start and End are bookmarks around the
// text it is attached to.
type WordComment struct {
	ID       int    `json:"id"`
	Parent   int    `json:"parent"`
	Start    string `json:"start"`
	End      string `json:"end"`
	Scope    string `json:"scope"`
	Author   string `json:"author"`
	Initials string `json:"initials"`
	Date     string `json:"date"`
	Text     string `json:"text"`
	Done     bool   `json:"done"`
}

type WordResult struct {
	PDF           string        `json:"pdf"`
	Version       string        `json:"version"`
	Headings      []WordHeading `json:"headings"`
	Notes         []WordNote    `json:"notes"`
	Comments      []WordComment `json:"comments"`
	WordBookmarks []string      `json:"wordBookmarks"`
	Warnings      []string      `json:"warnings"`
}

// newWordResult starts every list empty, not missing: the frontend loops
// over them, and Go would send a missing list as null.
func newWordResult(version string) *WordResult {
	return &WordResult{
		Version:       version,
		Headings:      []WordHeading{},
		Notes:         []WordNote{},
		Comments:      []WordComment{},
		WordBookmarks: []string{},
		Warnings:      []string{},
	}
}

// one conversion at a time: Word is shared with the user's own windows
var wordMu sync.Mutex

// errUnsaved tells the frontend the document is open in Word with changes
// that are not saved yet (it looks for the word "unsaved").
var errUnsaved = errors.New("unsaved")

// ConvertWord makes a PDF of a Word document in a temporary file and returns
// a WordResult as JSON. Progress messages arrive as "word:progress" events.
func (a *App) ConvertWord(path, optionsJSON string) (string, error) {
	opt := &WordOptions{}
	if err := json.Unmarshal([]byte(optionsJSON), opt); err != nil {
		return "", err
	}
	wordMu.Lock()
	defer wordMu.Unlock()
	res, err := convertWord(path, *opt, func(msg string) {
		if a.ctx != nil {
			runtime.EventsEmit(a.ctx, "word:progress", msg)
		}
	})
	if err != nil {
		return "", err
	}
	b, err := json.Marshal(res.withEmptyLists())
	return string(b), err
}

// withEmptyLists turns any missing list into an empty one before it is sent.
func (r *WordResult) withEmptyLists() *WordResult {
	if r.Headings == nil {
		r.Headings = []WordHeading{}
	}
	if r.Notes == nil {
		r.Notes = []WordNote{}
	}
	if r.Comments == nil {
		r.Comments = []WordComment{}
	}
	if r.WordBookmarks == nil {
		r.WordBookmarks = []string{}
	}
	if r.Warnings == nil {
		r.Warnings = []string{}
	}
	return r
}

// WordAvailable reports whether Microsoft Word is installed.
func (a *App) WordAvailable() bool {
	return wordInstalled()
}

// RemoveTempFile deletes a temporary PDF that ConvertWord made.
func (a *App) RemoveTempFile(path string) error {
	return removeTemp(path)
}

const tempPrefix = "folio-"

// tempPath makes an empty temporary file with the given extension.
func tempPath(ext string) (string, error) {
	f, err := os.CreateTemp("", tempPrefix+"*"+ext)
	if err != nil {
		return "", err
	}
	f.Close()
	return f.Name(), nil
}

func removeTemp(path string) error {
	clean := filepath.Clean(path)
	if !strings.HasPrefix(strings.ToLower(filepath.Base(clean)), tempPrefix) ||
		!strings.EqualFold(filepath.Dir(clean), filepath.Clean(os.TempDir())) {
		return errors.New("only Folio's own temporary files can be removed")
	}
	if err := os.Remove(clean); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	return nil
}

// cleanText turns Word's range text into one plain line: paragraph and line
// breaks, tabs and cell marks become spaces, a non-breaking hyphen becomes
// "-", other control characters go, and runs of spaces become one.
func cleanText(s string) string {
	var b strings.Builder
	for _, r := range s {
		switch {
		case r == 0x1e:
			b.WriteRune('-')
		case r == '\r' || r == '\n' || r == '\v' || r == '\t' || r == 0x07 || r == '\f':
			b.WriteRune(' ')
		case r < 0x20:
			// field marks and the like
		default:
			b.WriteRune(r)
		}
	}
	return strings.Join(strings.Fields(b.String()), " ")
}
