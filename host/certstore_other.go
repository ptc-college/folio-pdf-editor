//go:build !windows

package main

import (
	"crypto"
	"crypto/x509"
	"errors"
)

func windowsIDs() []DigitalID { return nil }

func windowsSigner(thumb string, forSigning bool) (crypto.Signer, *x509.Certificate, []*x509.Certificate, error) {
	return nil, nil, nil, errors.New("the Windows certificate store is only on Windows")
}
