package main

import (
	"encoding/base64"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"os"
	"testing"
)

// TestSignServer is not a check on its own: with FOLIO_SIGN_SERVER set to a
// file name it serves this package's signing code over HTTP (address
// written to that file) so the browser tests can sign and check PDFs with
// the real host code. It stops at /quit.
func TestSignServer(t *testing.T) {
	out := os.Getenv("FOLIO_SIGN_SERVER")
	if out == "" {
		t.Skip("only for the browser tests")
	}
	s := &Store{dir: t.TempDir()}
	a := &App{store: s}
	tsa := os.Getenv("FOLIO_TEST_TSA")
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	os.WriteFile(out, []byte(ln.Addr().String()), 0o644)
	quit := make(chan bool)
	mux := http.NewServeMux()
	reply := func(w http.ResponseWriter, v any, err error) {
		if err != nil {
			http.Error(w, err.Error(), 500)
			return
		}
		json.NewEncoder(w).Encode(v)
	}
	mux.HandleFunc("/list", func(w http.ResponseWriter, r *http.Request) {
		s, err := a.ListDigitalIDs()
		reply(w, json.RawMessage(s), err)
	})
	mux.HandleFunc("/create", func(w http.ResponseWriter, r *http.Request) {
		var q struct{ Name, Email, Org string }
		json.NewDecoder(r.Body).Decode(&q)
		s, err := a.CreateDigitalID(q.Name, q.Email, q.Org)
		reply(w, json.RawMessage(s), err)
	})
	mux.HandleFunc("/sign", func(w http.ResponseWriter, r *http.Request) {
		var q struct {
			ID, Digest string
			Timestamp  bool
		}
		json.NewDecoder(r.Body).Decode(&q)
		d, _ := base64.StdEncoding.DecodeString(q.Digest)
		url := ""
		if q.Timestamp {
			url = tsa
		}
		sig, err := s.signDigest(q.ID, d, url)
		reply(w, base64.StdEncoding.EncodeToString(sig), err)
	})
	mux.HandleFunc("/check", func(w http.ResponseWriter, r *http.Request) {
		var q struct {
			File      string
			ByteRange []int64
			Contents  string
		}
		json.NewDecoder(r.Body).Decode(&q)
		f, _ := os.CreateTemp("", "chk-*.pdf")
		b, _ := base64.StdEncoding.DecodeString(q.File)
		f.Write(b)
		f.Close()
		defer os.Remove(f.Name())
		s, err := a.CheckPDFSignature(f.Name(), q.ByteRange, q.Contents)
		reply(w, json.RawMessage(s), err)
	})
	mux.HandleFunc("/quit", func(w http.ResponseWriter, r *http.Request) { io.WriteString(w, "bye"); close(quit) })
	go http.Serve(ln, mux)
	<-quit
}
