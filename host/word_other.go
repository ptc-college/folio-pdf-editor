//go:build !windows

package main

import "errors"

func wordInstalled() bool { return false }

func convertWord(path string, opt WordOptions, progress func(string)) (*WordResult, error) {
	return nil, errors.New("Microsoft Word isn’t installed on this computer (Folio uses it to lay out the document)")
}
