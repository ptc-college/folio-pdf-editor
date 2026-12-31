package main

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
)

// openableTypes are the kinds of file Folio may hand to their usual program
// (Word for .docx, Notepad for .txt). Anything else, programs above all, is
// refused, so a web page can never start a program through this.
var openableTypes = map[string]bool{".docx": true, ".txt": true, ".rtf": true, ".csv": true}

// OpenDocument opens a file Folio has just saved in the program Windows uses
// for it, for example an exported list of comments in Word.
func (a *App) OpenDocument(path string) error {
	path = filepath.Clean(path)
	if !openableTypes[strings.ToLower(filepath.Ext(path))] {
		return errors.New("Folio only opens documents and text files this way")
	}
	if st, err := os.Stat(path); err != nil {
		return friendly(err, path)
	} else if st.IsDir() {
		return errors.New("that is a folder")
	}
	return openDocument(path)
}
