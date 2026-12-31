package main

import (
	"crypto/sha256"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
)

// A local RFC 3161 server made with "openssl ts", to test timestamped
// signatures without the internet.
func TestTimestampedSignature(t *testing.T) {
	if _, err := exec.LookPath("openssl"); err != nil {
		t.Skip("no openssl")
	}
	dir := t.TempDir()
	run := func(args ...string) {
		t.Helper()
		if out, err := exec.Command("openssl", args...).CombinedOutput(); err != nil {
			t.Fatalf("openssl %v: %v %s", args, err, out)
		}
	}
	ext := filepath.Join(dir, "ext.cnf")
	os.WriteFile(ext, []byte("[v3]\nextendedKeyUsage=critical,timeStamping\nbasicConstraints=CA:FALSE\n"), 0o644)
	run("req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", filepath.Join(dir, "tsa.key"), "-out", filepath.Join(dir, "tsa.pem"), "-subj", "/CN=Test Timestamps", "-days", "2", "-extensions", "v3", "-config", ext)
	cnf := filepath.Join(dir, "ts.cnf")
	os.WriteFile(cnf, []byte(`[ tsa ]
default_tsa = tsa1
[ tsa1 ]
dir = `+dir+`
serial = $dir/serial
signer_cert = $dir/tsa.pem
signer_key = $dir/tsa.key
signer_digest = sha256
default_policy = 1.2.3.4.1
digests = sha256
ess_cert_id_alg = sha256
accuracy = secs:1
ordering = no
tsa_name = no
ess_cert_id_chain = no
`), 0o644)
	os.WriteFile(filepath.Join(dir, "serial"), []byte("01\n"), 0o644)
	calls := 0
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls++
		if r.Header.Get("Content-Type") != "application/timestamp-query" {
			http.Error(w, "bad type", 400)
			return
		}
		q, _ := io.ReadAll(r.Body)
		qf := filepath.Join(dir, "q.tsq")
		os.WriteFile(qf, q, 0o644)
		rf := filepath.Join(dir, "r.tsr")
		if out, err := exec.Command("openssl", "ts", "-reply", "-config", cnf, "-queryfile", qf, "-out", rf).CombinedOutput(); err != nil {
			t.Errorf("ts -reply: %v %s", err, out)
		}
		b, _ := os.ReadFile(rf)
		w.Header().Set("Content-Type", "application/timestamp-reply")
		w.Write(b)
	}))
	defer srv.Close()

	s := testStore(t)
	d, err := s.createID("Stamped", "", "")
	if err != nil {
		t.Fatal(err)
	}
	data := []byte("timestamped bytes")
	h := sha256.Sum256(data)
	sig, err := s.signDigest(d.ID, h[:], srv.URL)
	if err != nil {
		t.Fatal(err)
	}
	if calls != 1 {
		t.Fatalf("server called %d times", calls)
	}
	res := checkSignature(sig, func(w io.Writer) error { _, err := w.Write(data); return err }, s.isOwn)
	if !res.Intact || !res.Timestamped || res.TSA != "Test Timestamps" || res.Time == "" {
		t.Fatalf("%+v", res)
	}
	// a server that answers with an error page
	bad := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { http.Error(w, "no", 503) }))
	defer bad.Close()
	if _, err := s.signDigest(d.ID, h[:], bad.URL); err == nil {
		t.Fatal("bad server accepted")
	} else {
		t.Log(err)
	}
}
