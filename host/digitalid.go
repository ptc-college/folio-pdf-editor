package main

import (
	"bytes"
	"crypto"
	"crypto/ecdsa"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha1"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/asn1"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"os"
	"sort"
	"strings"
	"time"

	"software.sslmate.com/src/go-pkcs12"
)

// A Digital ID is a certificate with its private key, used for certificate
// signatures. Folio's own IDs live in %APPDATA%\Folio\ids\<id>.json with the
// key encrypted to the Windows account (DPAPI); IDs in the Windows
// certificate store ("win:<thumbprint>") stay there and sign through Windows.

type DigitalID struct {
	ID         string `json:"id"`
	Name       string `json:"name"`
	Email      string `json:"email"`
	Org        string `json:"org"`
	Issuer     string `json:"issuer"`
	Source     string `json:"source"` // "folio" or "windows"
	SelfSigned bool   `json:"selfSigned"`
	NotAfter   string `json:"notAfter"`
	Thumbprint string `json:"thumbprint"`
	KeyType    string `json:"keyType"`
}

// storedID is the file format of Folio's own IDs; it must not change, or
// IDs made by earlier versions stop working.
type storedID struct {
	ID      string   `json:"id"`
	Created string   `json:"created"`
	Certs   [][]byte `json:"certs"` // signer first, then its issuers
	Key     []byte   `json:"key"`   // PKCS#8, protected to the Windows account
}

var oidEmailAddress = asn1.ObjectIdentifier{1, 2, 840, 113549, 1, 9, 1}

func describeCert(c *x509.Certificate, id, source string) DigitalID {
	d := DigitalID{
		ID:         id,
		Source:     source,
		Name:       c.Subject.CommonName,
		Issuer:     c.Issuer.CommonName,
		SelfSigned: bytes.Equal(c.RawIssuer, c.RawSubject),
		NotAfter:   c.NotAfter.Format(time.RFC3339),
		Thumbprint: thumbprint(c),
	}
	if len(c.Subject.Organization) > 0 {
		d.Org = c.Subject.Organization[0]
	}
	if len(c.EmailAddresses) > 0 {
		d.Email = c.EmailAddresses[0]
	} else {
		for _, n := range c.Subject.Names {
			if n.Type.Equal(oidEmailAddress) {
				if s, ok := n.Value.(string); ok {
					d.Email = s
					break
				}
			}
		}
	}
	if d.Name == "" {
		d.Name = c.Subject.String()
	}
	if d.Issuer == "" {
		d.Issuer = c.Issuer.String()
	}
	switch c.PublicKey.(type) {
	case *rsa.PublicKey:
		d.KeyType = "RSA"
	case *ecdsa.PublicKey:
		d.KeyType = "ECDSA"
	}
	return d
}

// thumbprint is the certificate's SHA-1 hash in hex, as Windows shows it.
func thumbprint(c *x509.Certificate) string {
	h := sha1.Sum(c.Raw)
	return strings.ToUpper(hex.EncodeToString(h[:]))
}

func (s *Store) idDir() string { return s.path("ids") }

func (s *Store) readID(id string) (*storedID, error) {
	if !sigID.MatchString(id) {
		return nil, errors.New("bad Digital ID")
	}
	b, err := os.ReadFile(s.path("ids", id+".json"))
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil, errors.New("that Digital ID no longer exists")
		}
		return nil, err
	}
	st := &storedID{}
	if err := json.Unmarshal(b, st); err != nil || len(st.Certs) == 0 {
		return nil, errors.New("that Digital ID is damaged")
	}
	return st, nil
}

// ownIDs lists Folio's own IDs; the map gives each one's signing certificate.
func (s *Store) ownIDs() ([]DigitalID, map[string][]byte) {
	out := []DigitalID{}
	certs := map[string][]byte{}
	entries, err := os.ReadDir(s.idDir())
	if err != nil {
		return out, certs
	}
	for _, e := range entries {
		name := e.Name()
		if e.IsDir() || !strings.HasSuffix(name, ".json") {
			continue
		}
		id := strings.TrimSuffix(name, ".json")
		st, err := s.readID(id)
		if err != nil {
			continue
		}
		c, err := x509.ParseCertificate(st.Certs[0])
		if err != nil {
			continue
		}
		out = append(out, describeCert(c, id, "folio"))
		certs[id] = st.Certs[0]
	}
	sort.Slice(out, func(i, j int) bool { return strings.ToLower(out[i].Name) < strings.ToLower(out[j].Name) })
	return out, certs
}

func (s *Store) saveID(certs [][]byte, key crypto.Signer) (DigitalID, error) {
	der, err := x509.MarshalPKCS8PrivateKey(key)
	if err != nil {
		return DigitalID{}, err
	}
	sealed, err := protect(der)
	if err != nil {
		return DigitalID{}, err
	}
	st := storedID{
		ID:      fmt.Sprintf("id%d", time.Now().UnixNano()),
		Created: time.Now().Format(time.RFC3339),
		Certs:   append([][]byte(nil), certs...),
		Key:     sealed,
	}
	b, err := json.Marshal(st)
	if err != nil {
		return DigitalID{}, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := os.MkdirAll(s.idDir(), 0o700); err != nil {
		return DigitalID{}, err
	}
	if err := atomicWrite(s.path("ids", st.ID+".json"), b); err != nil {
		return DigitalID{}, err
	}
	c, err := x509.ParseCertificate(certs[0])
	if err != nil {
		return DigitalID{}, err
	}
	return describeCert(c, st.ID, "folio"), nil
}

// oidDocumentSigning is Microsoft's "Document Signing" purpose.
var oidDocumentSigning = asn1.ObjectIdentifier{1, 3, 6, 1, 4, 1, 311, 10, 3, 12}

// createID makes a self-signed Digital ID valid for five years.
func (s *Store) createID(name, email, org string) (DigitalID, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		return DigitalID{}, errors.New("a name is needed")
	}
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		return DigitalID{}, err
	}
	serial, err := rand.Int(rand.Reader, new(big.Int).Lsh(big.NewInt(1), 127))
	if err != nil {
		return DigitalID{}, err
	}
	subject := pkix.Name{CommonName: name}
	var emails []string
	if email = strings.TrimSpace(email); email != "" {
		emails = []string{email}
		subject.ExtraNames = []pkix.AttributeTypeAndValue{{Type: oidEmailAddress, Value: email}}
	}
	if org = strings.TrimSpace(org); org != "" {
		subject.Organization = []string{org}
	}
	now := time.Now()
	tmpl := &x509.Certificate{
		SerialNumber:          serial,
		Subject:               subject,
		NotBefore:             now.Add(-time.Hour),
		NotAfter:              now.AddDate(5, 0, 0),
		KeyUsage:              x509.KeyUsageDigitalSignature | x509.KeyUsageContentCommitment,
		ExtKeyUsage:           []x509.ExtKeyUsage{x509.ExtKeyUsageEmailProtection},
		UnknownExtKeyUsage:    []asn1.ObjectIdentifier{oidDocumentSigning},
		BasicConstraintsValid: true,
		EmailAddresses:        emails,
	}
	der, err := x509.CreateCertificate(rand.Reader, tmpl, tmpl, &key.PublicKey, key)
	if err != nil {
		return DigitalID{}, err
	}
	if _, err := x509.ParseCertificate(der); err != nil {
		return DigitalID{}, err
	}
	return s.saveID([][]byte{der}, key)
}

// importID adds a Digital ID from a .pfx/.p12 file.
func (s *Store) importID(data []byte, password string) (DigitalID, error) {
	key, leaf, chain, err := pkcs12.DecodeChain(data, password)
	if err != nil {
		if errors.Is(err, pkcs12.ErrIncorrectPassword) {
			return DigitalID{}, errors.New("the password for that file is not correct")
		}
		return DigitalID{}, fmt.Errorf("that file could not be read as a Digital ID (%v)", err)
	}
	signer, ok := key.(crypto.Signer)
	if !ok {
		return DigitalID{}, errors.New("that Digital ID's key can't be used for signing")
	}
	switch signer.Public().(type) {
	case *rsa.PublicKey, *ecdsa.PublicKey:
	default:
		return DigitalID{}, errors.New("that Digital ID's key can't be used for signing")
	}
	certs := [][]byte{leaf.Raw}
	for _, c := range chain {
		certs = append(certs, c.Raw)
	}
	return s.saveID(certs, signer)
}

func (s *Store) deleteID(id string) error {
	if !sigID.MatchString(id) {
		return errors.New("bad Digital ID")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	err := os.Remove(s.path("ids", id+".json"))
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	return err
}

// ownSigner unlocks one of Folio's own IDs: signer, its certificate, and
// the issuers' certificates.
func (s *Store) ownSigner(id string) (crypto.Signer, *x509.Certificate, []*x509.Certificate, error) {
	st, err := s.readID(id)
	if err != nil {
		return nil, nil, nil, err
	}
	var certs []*x509.Certificate
	for _, der := range st.Certs {
		c, err := x509.ParseCertificate(der)
		if err != nil {
			return nil, nil, nil, errors.New("that Digital ID is damaged")
		}
		certs = append(certs, c)
	}
	der, err := unprotect(st.Key)
	if err != nil {
		return nil, nil, nil, errors.New("that Digital ID's key could not be unlocked on this Windows account")
	}
	key, err := x509.ParsePKCS8PrivateKey(der)
	if err != nil {
		return nil, nil, nil, errors.New("that Digital ID's key is damaged")
	}
	signer, ok := key.(crypto.Signer)
	if !ok {
		return nil, nil, nil, errors.New("that Digital ID's key can't sign")
	}
	return signer, certs[0], certs[1:], nil
}

// idCertificate returns the signing certificate of any ID.
func (s *Store) idCertificate(id string) (*x509.Certificate, error) {
	if strings.HasPrefix(id, "win:") {
		_, cert, _, err := windowsSigner(id[4:], false)
		return cert, err
	}
	st, err := s.readID(id)
	if err != nil {
		return nil, err
	}
	return x509.ParseCertificate(st.Certs[0])
}

// allIDs lists Folio's own IDs, then usable ones from the Windows store.
func (s *Store) allIDs() []DigitalID {
	own, _ := s.ownIDs()
	return append(own, windowsIDs()...)
}

// signDigest makes the CMS signature (PKCS#7, as PDF signatures hold) for
// the SHA-256 digest of the signed byte ranges. tsa, when set, is the
// timestamp server to ask.
func (s *Store) signDigest(id string, digest []byte, tsa string) ([]byte, error) {
	if len(digest) != 32 {
		return nil, errors.New("bad digest")
	}
	if strings.HasPrefix(id, "win:") {
		signer, cert, chain, err := windowsSigner(id[4:], true)
		if err != nil {
			return nil, err
		}
		if cl, ok := signer.(interface{ Close() }); ok {
			defer cl.Close()
		}
		return buildSignedData(digest, signer, cert, chain, tsa)
	}
	signer, cert, chain, err := s.ownSigner(id)
	if err != nil {
		return nil, err
	}
	return buildSignedData(digest, signer, cert, chain, tsa)
}

// isOwn reports whether a signing certificate belongs to one of this
// account's own Digital IDs.
func (s *Store) isOwn(raw []byte) bool {
	_, certs := s.ownIDs()
	for _, c := range certs {
		if bytes.Equal(c, raw) {
			return true
		}
	}
	return false
}
