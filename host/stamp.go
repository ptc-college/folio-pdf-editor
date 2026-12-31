package main

import (
	"fmt"
	"os"
)

// FileStamp identifies the current version of a file on disk (size and
// modification time), or "" if it doesn't exist. The frontend compares
// stamps to notice that another program changed a file before Save
// replaces it.
func (a *App) FileStamp(path string) string {
	st, err := os.Stat(path)
	if err != nil || !st.Mode().IsRegular() {
		return ""
	}
	return fmt.Sprintf("%d:%d", st.Size(), st.ModTime().UnixNano())
}
