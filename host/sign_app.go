package main

import (
	"encoding/base64"
	"encoding/json"
	"encoding/pem"
	"errors"
	"io"
	"os"
	"strings"
)

// ListDigitalIDs returns all Digital IDs that can sign, as JSON.
func (a *App) ListDigitalIDs() (string, error) {
	ids := a.store.allIDs()
	if ids == nil {
		ids = []DigitalID{}
	}
	b, err := json.Marshal(ids)
	return string(b), err
}

func (a *App) CreateDigitalID(name, email, org string) (string, error) {
	d, err := a.store.createID(name, email, org)
	if err != nil {
		return "", err
	}
	b, err := json.Marshal(d)
	return string(b), err
}

func (a *App) ImportDigitalID(path, password string) (string, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return "", friendly(err, path)
	}
	d, err := a.store.importID(data, password)
	if err != nil {
		return "", err
	}
	b, err := json.Marshal(d)
	return string(b), err
}

func (a *App) DeleteDigitalID(id string) error {
	if strings.HasPrefix(id, "win:") {
		return errors.New("certificates in the Windows store are managed in Windows (certmgr.msc)")
	}
	return a.store.deleteID(id)
}

// ExportDigitalIDCertificate saves an ID's certificate (never its key), as
// PEM text if the name ends in .pem, otherwise as DER (.cer).
func (a *App) ExportDigitalIDCertificate(id, path string) error {
	c, err := a.store.idCertificate(id)
	if err != nil {
		return err
	}
	data := c.Raw
	if strings.HasSuffix(strings.ToLower(path), ".pem") {
		data = pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: c.Raw})
	}
	return atomicWrite(path, data)
}

const defaultTSA = "http://timestamp.digicert.com"

// SignPDFDigest signs the SHA-256 digest (base64) of a PDF's signed byte
// ranges and returns the CMS signature (base64) for its /Contents.
func (a *App) SignPDFDigest(id, digestB64 string, timestamp bool) (string, error) {
	digest, err := base64.StdEncoding.DecodeString(digestB64)
	if err != nil {
		return "", err
	}
	tsa := ""
	if timestamp {
		tsa = os.Getenv("FOLIO_TSA")
		if tsa == "" {
			tsa = defaultTSA
		}
	}
	sig, err := a.store.signDigest(id, digest, tsa)
	if err != nil {
		return "", err
	}
	return base64.StdEncoding.EncodeToString(sig), nil
}

// CheckPDFSignature checks one certificate signature of a saved PDF: the
// signature (base64 of /Contents) against the file's bytes in byteRange
// (offset, length pairs). Returns a SignatureCheck as JSON.
func (a *App) CheckPDFSignature(path string, byteRange []int64, contentsB64 string) (string, error) {
	sig, err := base64.StdEncoding.DecodeString(contentsB64)
	if err != nil {
		return "", err
	}
	sig = trimContents(sig)
	if len(byteRange) == 0 || len(byteRange)%2 != 0 {
		return "", errors.New("the signature's byte range is damaged")
	}
	f, err := os.Open(path)
	if err != nil {
		return "", friendly(err, path)
	}
	defer f.Close()
	feed := func(w io.Writer) error {
		for i := 0; i+1 < len(byteRange); i += 2 {
			off, n := byteRange[i], byteRange[i+1]
			if off < 0 || n < 0 {
				return errors.New("the signature's byte range is damaged")
			}
			if _, err := f.Seek(off, io.SeekStart); err != nil {
				return err
			}
			if _, err := io.CopyN(w, f, n); err != nil {
				if errors.Is(err, io.EOF) {
					return errors.New("the signature covers bytes the file doesn't have")
				}
				return err
			}
		}
		return nil
	}
	res := checkSignature(sig, feed, a.store.isOwn)
	b, err := json.Marshal(res)
	return string(b), err
}

// trimContents drops the zero padding after the DER signature in /Contents.
func trimContents(sig []byte) []byte {
	if len(sig) >= 2 && sig[0] == 0x30 {
		n := 0
		if sig[1] < 0x80 {
			n = 2 + int(sig[1])
		} else if k := int(sig[1] & 0x7f); k >= 1 && k <= 4 && len(sig) >= 2+k {
			l := 0
			for _, b := range sig[2 : 2+k] {
				l = l<<8 | int(b)
			}
			n = 2 + k + l
		}
		if n > 0 && n <= len(sig) {
			return sig[:n]
		}
	}
	for len(sig) > 0 && sig[len(sig)-1] == 0 {
		sig = sig[:len(sig)-1]
	}
	return sig
}
