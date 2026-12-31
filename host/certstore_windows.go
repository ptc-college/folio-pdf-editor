//go:build windows

package main

import (
	"crypto"
	"crypto/ecdsa"
	"crypto/rsa"
	"crypto/x509"
	"encoding/asn1"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"math/big"
	"os"
	"syscall"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

// Digital IDs in the Windows certificate store ("Personal"), such as ones
// on a smart card or issued by an organisation. Their keys never leave
// Windows: signing goes through CNG, which may ask for a PIN.

var (
	crypt32                    = windows.NewLazySystemDLL("crypt32.dll")
	procCertGetContextProperty = crypt32.NewProc("CertGetCertificateContextProperty")
	ncrypt                     = windows.NewLazySystemDLL("ncrypt.dll")
	procNCryptSignHash         = ncrypt.NewProc("NCryptSignHash")
	procNCryptFreeObject       = ncrypt.NewProc("NCryptFreeObject")
	procNCryptSetProperty      = ncrypt.NewProc("NCryptSetProperty")
)

const (
	certKeyProvInfoPropID    = 2
	encodingX509PKCS7        = windows.X509_ASN_ENCODING | windows.PKCS_7_ASN_ENCODING
	certFindSHA1Hash         = 0x10000
	cryptAcquireCacheFlag    = 0x1
	cryptAcquireOnlyNCrypt   = 0x40000
	certNCryptKeySpec        = 0xFFFFFFFF
	bcryptPadPKCS1           = 0x2
	scardWCancelledByUser    = 0x8010006E
	errorCancelledHRESULT    = 0x800704C7
)

func hasPrivateKey(ctx *windows.CertContext) bool {
	var size uint32
	r, _, _ := procCertGetContextProperty.Call(uintptr(unsafe.Pointer(ctx)), certKeyProvInfoPropID, 0, uintptr(unsafe.Pointer(&size)))
	return r != 0
}

// usableForSigning: in date, meant for signatures, not a CA, RSA or ECDSA.
func usableForSigning(c *x509.Certificate) bool {
	now := time.Now()
	if now.After(c.NotAfter) || now.Before(c.NotBefore) {
		return false
	}
	if c.KeyUsage != 0 && c.KeyUsage&(x509.KeyUsageDigitalSignature|x509.KeyUsageContentCommitment) == 0 {
		return false
	}
	if c.IsCA {
		return false
	}
	switch c.PublicKey.(type) {
	case *rsa.PublicKey, *ecdsa.PublicKey:
		return true
	}
	return false
}

func openMyStore() (windows.Handle, error) {
	name, err := windows.UTF16PtrFromString("MY")
	if err != nil {
		return 0, err
	}
	return windows.CertOpenSystemStore(0, name)
}

func certFromContext(ctx *windows.CertContext) (*x509.Certificate, error) {
	der := unsafe.Slice(ctx.EncodedCert, ctx.Length)
	return x509.ParseCertificate(append([]byte(nil), der...))
}

func windowsIDs() []DigitalID {
	var out []DigitalID
	store, err := openMyStore()
	if err != nil {
		return out
	}
	defer windows.CertCloseStore(store, 0)
	var ctx *windows.CertContext
	for {
		ctx, err = windows.CertEnumCertificatesInStore(store, ctx)
		if err != nil || ctx == nil {
			break
		}
		c, err := certFromContext(ctx)
		if err != nil || !usableForSigning(c) || !hasPrivateKey(ctx) {
			continue
		}
		out = append(out, describeCert(c, "win:"+thumbprint(c), "windows"))
	}
	return out
}

// windowsSigner finds a store certificate by thumbprint. With forSigning
// set it also opens its key (which must be a CNG key).
func windowsSigner(thumb string, forSigning bool) (crypto.Signer, *x509.Certificate, []*x509.Certificate, error) {
	hash, err := hex.DecodeString(thumb)
	if err != nil || len(hash) != 20 {
		return nil, nil, nil, errors.New("bad certificate")
	}
	store, err := openMyStore()
	if err != nil {
		return nil, nil, nil, err
	}
	blob := windows.CryptHashBlob{Size: uint32(len(hash)), Data: &hash[0]}
	ctx, err := windows.CertFindCertificateInStore(store, encodingX509PKCS7, 0, certFindSHA1Hash, unsafe.Pointer(&blob), nil)
	if err != nil || ctx == nil {
		windows.CertCloseStore(store, 0)
		return nil, nil, nil, errors.New("that certificate is no longer in your Windows certificate store")
	}
	cleanup := func() {
		windows.CertFreeCertificateContext(ctx)
		windows.CertCloseStore(store, 0)
	}
	cert, err := certFromContext(ctx)
	if err != nil {
		cleanup()
		return nil, nil, nil, err
	}
	chain := chainOf(ctx, cert)
	if !forSigning {
		cleanup()
		return nil, cert, chain, nil
	}
	var key windows.Handle
	var spec uint32
	var mustFree bool
	if err := windows.CryptAcquireCertificatePrivateKey(ctx, cryptAcquireCacheFlag|cryptAcquireOnlyNCrypt, nil, &key, &spec, &mustFree); err != nil {
		cleanup()
		return nil, nil, nil, fmt.Errorf("Windows could not open the key for that certificate (%v)", err)
	}
	if spec != certNCryptKeySpec {
		if mustFree {
			windows.CryptReleaseContext(windows.Handle(key), 0)
		}
		cleanup()
		return nil, nil, nil, errors.New("that certificate's key is held by an older kind of provider that Folio can't use")
	}
	// a PIN prompt should belong to Folio's window, not pop up behind it
	if hwnd := ownWindow(); hwnd != 0 {
		prop, _ := windows.UTF16PtrFromString("HWND Handle")
		procNCryptSetProperty.Call(uintptr(key), uintptr(unsafe.Pointer(prop)), uintptr(unsafe.Pointer(&hwnd)), unsafe.Sizeof(hwnd), 0)
	}
	s := &cngSigner{key: key, pub: cert.PublicKey, done: func() {
		if mustFree {
			procNCryptFreeObject.Call(uintptr(key))
		}
		cleanup()
	}}
	return s, cert, chain, nil
}

// chainOf asks Windows for the issuers of a certificate.
func chainOf(ctx *windows.CertContext, leaf *x509.Certificate) []*x509.Certificate {
	var para windows.CertChainPara
	para.Size = uint32(unsafe.Sizeof(para))
	var chain *windows.CertChainContext
	if err := windows.CertGetCertificateChain(0, ctx, nil, ctx.Store, &para, 0, 0, &chain); err != nil || chain == nil {
		return nil
	}
	defer windows.CertFreeCertificateChain(chain)
	if chain.ChainCount == 0 {
		return nil
	}
	simple := unsafe.Slice(chain.Chains, chain.ChainCount)[0]
	var out []*x509.Certificate
	for _, el := range unsafe.Slice(simple.Elements, simple.NumElements) {
		c, err := certFromContext(el.CertContext)
		if err != nil || c.Equal(leaf) {
			continue
		}
		out = append(out, c)
	}
	return out
}

type cngSigner struct {
	key  windows.Handle
	pub  crypto.PublicKey
	done func()
}

func (s *cngSigner) Public() crypto.PublicKey { return s.pub }

func (s *cngSigner) Close() {
	if s.done != nil {
		s.done()
		s.done = nil
	}
}

type pkcs1Info struct {
	alg *uint16
}

func (s *cngSigner) Sign(_ io.Reader, digest []byte, opts crypto.SignerOpts) ([]byte, error) {
	if opts.HashFunc() != crypto.SHA256 {
		return nil, errors.New("only SHA-256 signatures are supported")
	}
	var padding uintptr
	var flags uintptr
	var info pkcs1Info
	if _, ok := s.pub.(*rsa.PublicKey); ok {
		info.alg, _ = windows.UTF16PtrFromString("SHA256")
		padding = uintptr(unsafe.Pointer(&info))
		flags = bcryptPadPKCS1
	}
	var size uint32
	r, _, _ := procNCryptSignHash.Call(uintptr(s.key), padding, uintptr(unsafe.Pointer(&digest[0])), uintptr(len(digest)), 0, 0, uintptr(unsafe.Pointer(&size)), flags)
	if r != 0 {
		return nil, signError(r)
	}
	sig := make([]byte, size)
	r, _, _ = procNCryptSignHash.Call(uintptr(s.key), padding, uintptr(unsafe.Pointer(&digest[0])), uintptr(len(digest)), uintptr(unsafe.Pointer(&sig[0])), uintptr(size), uintptr(unsafe.Pointer(&size)), flags)
	if r != 0 {
		return nil, signError(r)
	}
	sig = sig[:size]
	if _, ok := s.pub.(*ecdsa.PublicKey); ok {
		// CNG gives r||s; CMS wants the DER sequence
		half := len(sig) / 2
		return asn1.Marshal(struct{ R, S *big.Int }{new(big.Int).SetBytes(sig[:half]), new(big.Int).SetBytes(sig[half:])})
	}
	return sig, nil
}

func signError(r uintptr) error {
	switch uint32(r) {
	case scardWCancelledByUser, errorCancelledHRESULT:
		return errors.New("signing was cancelled")
	}
	return fmt.Errorf("Windows could not sign (0x%x)", uint32(r))
}

var (
	ownHWND        uintptr
	findOwnWindow = syscall.NewCallback(func(h uintptr, _ uintptr) uintptr {
		var pid uint32
		_, _ = windows.GetWindowThreadProcessId(windows.HWND(h), &pid)
		if pid != uint32(os.Getpid()) {
			return 1
		}
		if v, _, _ := procIsVisible.Call(h); v == 0 {
			return 1
		}
		ownHWND = h
		return 0
	})
)

// ownWindow finds Folio's visible top-level window.
func ownWindow() uintptr {
	ownHWND = 0
	_ = windows.EnumWindows(findOwnWindow, unsafe.Pointer(nil))
	return ownHWND
}
