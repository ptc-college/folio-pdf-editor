//go:build !windows

package main

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
)

func systemPrefersDark() bool { return false }

func showFatal(msg string) { fmt.Fprintln(os.Stderr, msg) }

func showInFolder(path string) error {
	return exec.Command("xdg-open", filepath.Dir(path)).Start()
}

func displayName() string { return "" }

func hideFile(string)   {}
func unhideFile(string) {}

func replaceFile(src, dst string) error { return os.Rename(src, dst) }

func bringToFront() {}

// Without an OS key store the signature files are kept as plain PNGs.
func protect(data []byte) ([]byte, error)   { return data, nil }
func unprotect(data []byte) ([]byte, error) { return data, nil }

const protectedExt = ".png"

func listFonts() []FontEntry { return nil }

func openDocument(path string) error { return fmt.Errorf("opening %s needs Windows", filepath.Base(path)) }
