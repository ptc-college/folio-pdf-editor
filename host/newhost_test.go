package main

import (
	"bytes"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"io"
	"math/big"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"software.sslmate.com/src/go-pkcs12"
)

func TestParseFontRegName(t *testing.T) {
	cases := []struct {
		name, path string
		want       []FontEntry
	}{
		{"Arial Bold Italic (TrueType)", `C:\W\Fonts\arialbi.ttf`, []FontEntry{{"Arial", true, true, `C:\W\Fonts\arialbi.ttf`, 0}}},
		{"Times New Roman (TrueType)", "times.ttf", []FontEntry{{"Times New Roman", false, false, "times.ttf", 0}}},
		{"Cambria & Cambria Math (TrueType)", "cambria.ttc", []FontEntry{{"Cambria", false, false, "cambria.ttc", 0}, {"Cambria Math", false, false, "cambria.ttc", 1}}},
		{"Segoe UI Bold Oblique (TrueType)", "x.TTF", []FontEntry{{"Segoe UI", true, true, "x.TTF", 0}}},
		{"Futura PT Book (TrueType)", `C:\Users\J\AppData\Local\Microsoft\Windows\Fonts\FuturaPTBook.otf`, []FontEntry{{"Futura PT Book", false, false, `C:\Users\J\AppData\Local\Microsoft\Windows\Fonts\FuturaPTBook.otf`, 0}}},
		{"Some Font", "font.fon", nil},
	}
	for _, c := range cases {
		got := parseFontRegName(c.name, c.path)
		if !reflect.DeepEqual(got, c.want) {
			t.Errorf("%q: got %+v want %+v", c.name, got, c.want)
		}
	}
}

func TestCleanText(t *testing.T) {
	in := "Chapter\x1eone\r\x13 PAGE \x14 3\x15\tend\a  "
	if got := cleanText(in); got != "Chapter-one PAGE 3 end" {
		t.Fatalf("got %q", got)
	}
}

func TestTempFiles(t *testing.T) {
	p, err := tempPath(".pdf")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(filepath.Base(p), "folio-") || filepath.Ext(p) != ".pdf" {
		t.Fatalf("bad temp name %s", p)
	}
	if err := removeTemp(p); err != nil {
		t.Fatal(err)
	}
	if err := removeTemp(p); err != nil { // already gone is fine
		t.Fatal(err)
	}
	other := filepath.Join(t.TempDir(), "folio-x.pdf")
	os.WriteFile(other, []byte("x"), 0o600)
	if removeTemp(other) == nil {
		t.Fatal("removed a file outside the temp folder")
	}
	mine := filepath.Join(os.TempDir(), "notfolio.pdf")
	if removeTemp(mine) == nil {
		t.Fatal("removed a file that isn't Folio's")
	}
}

// iccProfile builds a minimal ICC header + tag table with a desc tag.
func iccProfile(class, space, tagType, text string) []byte {
	var tag []byte
	if tagType == "desc" {
		tag = append([]byte("desc\x00\x00\x00\x00"), 0, 0, 0, byte(len(text)+1))
		tag = append(tag, text...)
		tag = append(tag, 0)
	} else {
		u := []byte{}
		for _, r := range text {
			u = append(u, byte(r>>8), byte(r))
		}
		tag = []byte("mluc\x00\x00\x00\x00")
		tag = binary.BigEndian.AppendUint32(tag, 1)
		tag = binary.BigEndian.AppendUint32(tag, 12)
		tag = append(tag, "enUS"...)
		tag = binary.BigEndian.AppendUint32(tag, uint32(len(u)))
		tag = binary.BigEndian.AppendUint32(tag, 28)
		tag = append(tag, u...)
	}
	head := make([]byte, 128)
	copy(head[12:], class)
	copy(head[16:], space)
	copy(head[36:], "acsp")
	b := append(head, 0, 0, 0, 1)
	b = append(b, "desc"...)
	b = binary.BigEndian.AppendUint32(b, uint32(128+4+12))
	b = binary.BigEndian.AppendUint32(b, uint32(len(tag)))
	b = append(b, tag...)
	binary.BigEndian.PutUint32(b[0:], uint32(len(b)))
	return b
}

func TestColorProfiles(t *testing.T) {
	dir := t.TempDir()
	os.MkdirAll(filepath.Join(dir, "sub"), 0o755)
	os.WriteFile(filepath.Join(dir, "swop.icc"), iccProfile("prtr", "CMYK", "desc", "U.S. Web Coated (SWOP) v2"), 0o644)
	os.WriteFile(filepath.Join(dir, "sub", "fogra.icm"), iccProfile("prtr", "CMYK", "mluc", "Coated FOGRA39"), 0o644)
	os.WriteFile(filepath.Join(dir, "srgb.icc"), iccProfile("mntr", "RGB ", "desc", "sRGB"), 0o644)
	var got []string
	walkProfiles(dir, 0, func(p string, size int64) {
		if d, ok := cmykProfile(p); ok {
			got = append(got, d)
		}
	})
	want := []string{"Coated FOGRA39", "U.S. Web Coated (SWOP) v2"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got %q", got)
	}
}

func testStore(t *testing.T) *Store {
	return &Store{dir: t.TempDir()}
}

// signAndCheck signs data with an ID and checks the signature the way a
// saved PDF is checked.
func signAndCheck(t *testing.T, s *Store, id string, data []byte) ([]byte, SignatureCheck) {
	t.Helper()
	d := sha256.Sum256(data)
	sig, err := s.signDigest(id, d[:], "")
	if err != nil {
		t.Fatal(err)
	}
	res := checkSignature(sig, func(w io.Writer) error { _, err := w.Write(data); return err }, s.isOwn)
	return sig, res
}

func TestDigitalIDRoundTrip(t *testing.T) {
	s := testStore(t)
	if _, err := s.createID("  ", "", ""); err == nil {
		t.Fatal("empty name accepted")
	}
	d, err := s.createID("J Example", "j@example.org", "Example College")
	if err != nil {
		t.Fatal(err)
	}
	if d.Name != "J Example" || d.Email != "j@example.org" || d.Org != "Example College" || !d.SelfSigned || d.KeyType != "RSA" || d.Source != "folio" || !strings.HasPrefix(d.ID, "id") {
		t.Fatalf("bad id %+v", d)
	}
	// the file is in the format earlier versions wrote
	raw, _ := os.ReadFile(filepath.Join(s.dir, "ids", d.ID+".json"))
	var m map[string]any
	json.Unmarshal(raw, &m)
	for _, k := range []string{"id", "created", "certs", "key"} {
		if _, ok := m[k]; !ok {
			t.Fatalf("stored ID lacks %q: %s", k, raw)
		}
	}
	ids, _ := s.ownIDs()
	if len(ids) != 1 || ids[0].ID != d.ID {
		t.Fatalf("list %+v", ids)
	}
	data := []byte("%PDF-1.7 pretend byte ranges")
	sig, res := signAndCheck(t, s, d.ID, data)
	if !res.Intact || !res.Own || !res.SelfSigned || res.Trusted || res.Expired || res.Problem != "" || res.Signer != "J Example" || res.Email != "j@example.org" {
		t.Fatalf("check %+v", res)
	}
	// changed document
	bad := checkSignature(sig, func(w io.Writer) error { _, err := w.Write(append(data, '!')); return err }, s.isOwn)
	if bad.Intact || bad.Problem != "The document has been changed since it was signed." {
		t.Fatalf("tamper not caught: %+v", bad)
	}
	// openssl agrees the CMS is valid
	if _, err := exec.LookPath("openssl"); err == nil {
		dir := t.TempDir()
		os.WriteFile(filepath.Join(dir, "sig.der"), sig, 0o644)
		os.WriteFile(filepath.Join(dir, "data"), data, 0o644)
		out, err := exec.Command("openssl", "cms", "-verify", "-binary", "-inform", "DER", "-in", filepath.Join(dir, "sig.der"), "-content", filepath.Join(dir, "data"), "-noverify", "-out", "/dev/null").CombinedOutput()
		if err != nil {
			t.Fatalf("openssl: %v %s", err, out)
		}
	}
	// export certificate
	pemPath := filepath.Join(t.TempDir(), "me.pem")
	a := &App{store: s}
	if err := a.ExportDigitalIDCertificate(d.ID, pemPath); err != nil {
		t.Fatal(err)
	}
	if b, _ := os.ReadFile(pemPath); !bytes.HasPrefix(b, []byte("-----BEGIN CERTIFICATE-----")) {
		t.Fatal("not PEM")
	}
	if err := s.deleteID(d.ID); err != nil {
		t.Fatal(err)
	}
	if ids, _ := s.ownIDs(); len(ids) != 0 {
		t.Fatal("not deleted")
	}
	if _, err := s.readID("../x"); err == nil {
		t.Fatal("path accepted")
	}
}

func TestImportPFX(t *testing.T) {
	s := testStore(t)
	key, _ := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	caKey, _ := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	ca := &x509.Certificate{SerialNumber: big.NewInt(1), Subject: pkix.Name{CommonName: "Test CA"}, NotBefore: time.Now().Add(-time.Hour), NotAfter: time.Now().Add(time.Hour * 24), IsCA: true, BasicConstraintsValid: true, KeyUsage: x509.KeyUsageCertSign}
	caDER, _ := x509.CreateCertificate(rand.Reader, ca, ca, &caKey.PublicKey, caKey)
	caCert, _ := x509.ParseCertificate(caDER)
	leaf := &x509.Certificate{SerialNumber: big.NewInt(2), Subject: pkix.Name{CommonName: "Signer"}, EmailAddresses: []string{"s@example.org"}, NotBefore: time.Now().Add(-time.Hour), NotAfter: time.Now().Add(time.Hour * 24), KeyUsage: x509.KeyUsageDigitalSignature}
	leafDER, _ := x509.CreateCertificate(rand.Reader, leaf, caCert, &key.PublicKey, caKey)
	leafCert, _ := x509.ParseCertificate(leafDER)
	pfx, err := pkcs12.Modern.Encode(key, leafCert, []*x509.Certificate{caCert}, "secret")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.importID(pfx, "wrong"); err == nil || !strings.Contains(err.Error(), "password") {
		t.Fatalf("wrong password: %v", err)
	}
	d, err := s.importID(pfx, "secret")
	if err != nil {
		t.Fatal(err)
	}
	if d.KeyType != "ECDSA" || d.SelfSigned || d.Issuer != "Test CA" || d.Email != "s@example.org" {
		t.Fatalf("%+v", d)
	}
	sig, res := signAndCheck(t, s, d.ID, []byte("data"))
	if !res.Intact || res.Problem != "" || res.Issuer != "Test CA" {
		t.Fatalf("%+v", res)
	}
	sd, _ := parseSignedData(sig)
	if len(sd.certs) != 2 {
		t.Fatalf("chain not included: %d certs", len(sd.certs))
	}
}

// A signature made by another program (openssl) must check too.
func TestCheckForeignSignature(t *testing.T) {
	if _, err := exec.LookPath("openssl"); err != nil {
		t.Skip("no openssl")
	}
	dir := t.TempDir()
	run := func(args ...string) {
		if out, err := exec.Command("openssl", args...).CombinedOutput(); err != nil {
			t.Fatalf("openssl %v: %v %s", args, err, out)
		}
	}
	run("req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", filepath.Join(dir, "k.pem"), "-out", filepath.Join(dir, "c.pem"), "-subj", "/CN=Other Program", "-days", "2")
	data := []byte("some signed bytes")
	os.WriteFile(filepath.Join(dir, "data"), data, 0o644)
	run("cms", "-sign", "-binary", "-md", "sha256", "-signer", filepath.Join(dir, "c.pem"), "-inkey", filepath.Join(dir, "k.pem"), "-in", filepath.Join(dir, "data"), "-outform", "DER", "-out", filepath.Join(dir, "s.der"))
	sig, _ := os.ReadFile(filepath.Join(dir, "s.der"))
	padded := append(append([]byte(nil), sig...), make([]byte, 500)...) // as in /Contents
	res := checkSignature(trimContents(padded), func(w io.Writer) error { _, err := w.Write(data); return err }, nil)
	if !res.Intact || res.Signer != "Other Program" || res.Problem != "" || res.Time == "" {
		t.Fatalf("%+v", res)
	}
}

func TestCheckPDFSignatureRanges(t *testing.T) {
	s := testStore(t)
	d, err := s.createID("Ranges", "", "")
	if err != nil {
		t.Fatal(err)
	}
	file := []byte("AAAA<placeholder>BBBB")
	signed := append(append([]byte(nil), file[:4]...), file[17:]...)
	h := sha256.Sum256(signed)
	sig, err := s.signDigest(d.ID, h[:], "")
	if err != nil {
		t.Fatal(err)
	}
	p := filepath.Join(t.TempDir(), "f.pdf")
	os.WriteFile(p, file, 0o644)
	a := &App{store: s}
	out, err := a.CheckPDFSignature(p, []int64{0, 4, 17, 4}, base64.StdEncoding.EncodeToString(append(sig, 0, 0, 0)))
	if err != nil {
		t.Fatal(err)
	}
	var res SignatureCheck
	json.Unmarshal([]byte(out), &res)
	if !res.Intact || !res.Own {
		t.Fatalf("%s", out)
	}
	out, _ = a.CheckPDFSignature(p, []int64{0, 4, 17, 400}, base64.StdEncoding.EncodeToString(sig))
	if !strings.Contains(out, "doesn't have") {
		t.Fatalf("%s", out)
	}
}

func TestFileStamp(t *testing.T) {
	a := &App{}
	p := filepath.Join(t.TempDir(), "a.pdf")
	if a.FileStamp(p) != "" {
		t.Fatal("stamp for a missing file")
	}
	os.WriteFile(p, []byte("one"), 0o644)
	s1 := a.FileStamp(p)
	time.Sleep(20 * time.Millisecond)
	os.WriteFile(p, []byte("two!"), 0o644)
	if s2 := a.FileStamp(p); s1 == "" || s2 == s1 {
		t.Fatalf("%q %q", s1, s2)
	}
}

// Lists must reach the frontend as [] when empty: it loops over them, and
// null broke "Create PDF from Word" for documents without comments in 1.7.0.
func TestNoNullLists(t *testing.T) {
	for _, r := range []*WordResult{newWordResult("16.0"), (&WordResult{}).withEmptyLists()} {
		b, _ := json.Marshal(r)
		if strings.Contains(string(b), "null") {
			t.Fatalf("word result: %s", b)
		}
	}
	a := &App{store: testStore(t)}
	for name, s := range map[string]string{"fonts": a.ListFonts(), "profiles": a.ListColorProfiles()} {
		if s != "[]" {
			t.Fatalf("%s: %s", name, s)
		}
	}
	if s, _ := a.ListDigitalIDs(); s != "[]" {
		t.Fatalf("ids: %s", s)
	}
	if s, _ := a.ListSignatures(); s != "[]" {
		t.Fatalf("signatures: %s", s)
	}
}

func TestOpenDocumentRefusesPrograms(t *testing.T) {
	a := &App{}
	dir := t.TempDir()
	for _, n := range []string{"x.exe", "x.bat", "x.cmd", "x.ps1", "x.lnk", "x.docm", "x"} {
		p := filepath.Join(dir, n)
		os.WriteFile(p, []byte("x"), 0o600)
		if err := a.OpenDocument(p); err == nil || !strings.Contains(err.Error(), "only opens") {
			t.Fatalf("%s: %v", n, err)
		}
	}
	if err := a.OpenDocument(filepath.Join(dir, "missing.docx")); err == nil {
		t.Fatal("missing file opened")
	}
}
