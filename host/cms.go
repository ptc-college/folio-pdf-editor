package main

import (
	"bytes"
	"crypto"
	"crypto/ecdsa"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha1"
	"crypto/sha256"
	"crypto/sha512"
	"crypto/x509"
	"encoding/asn1"
	"errors"
	"fmt"
	"hash"
	"io"
	"math/big"
	"net/http"
	"sort"
	"time"
)

// CMS (PKCS #7) signed data as PDF signatures use it (adbe.pkcs7.detached /
// ETSI.CAdES.detached): detached content, SHA-256, signed attributes with the
// signing certificate (ESS signing-certificate-v2), and optionally an
// RFC 3161 timestamp of the signature.

var (
	oidData               = asn1.ObjectIdentifier{1, 2, 840, 113549, 1, 7, 1}
	oidSignedData         = asn1.ObjectIdentifier{1, 2, 840, 113549, 1, 7, 2}
	oidContentType        = asn1.ObjectIdentifier{1, 2, 840, 113549, 1, 9, 3}
	oidMessageDigest      = asn1.ObjectIdentifier{1, 2, 840, 113549, 1, 9, 4}
	oidSigningTime        = asn1.ObjectIdentifier{1, 2, 840, 113549, 1, 9, 5}
	oidSigningCertV2      = asn1.ObjectIdentifier{1, 2, 840, 113549, 1, 9, 16, 2, 47}
	oidTimeStampToken     = asn1.ObjectIdentifier{1, 2, 840, 113549, 1, 9, 16, 2, 14}
	oidTSTInfo            = asn1.ObjectIdentifier{1, 2, 840, 113549, 1, 9, 16, 1, 4}
	oidSHA1               = asn1.ObjectIdentifier{1, 3, 14, 3, 2, 26}
	oidSHA256             = asn1.ObjectIdentifier{2, 16, 840, 1, 101, 3, 4, 2, 1}
	oidSHA384             = asn1.ObjectIdentifier{2, 16, 840, 1, 101, 3, 4, 2, 2}
	oidSHA512             = asn1.ObjectIdentifier{2, 16, 840, 1, 101, 3, 4, 2, 3}
	oidRSAEncryption      = asn1.ObjectIdentifier{1, 2, 840, 113549, 1, 1, 1}
	oidECDSAWithSHA256    = asn1.ObjectIdentifier{1, 2, 840, 10045, 4, 3, 2}
)

// ------------------------------------------------------------ DER building

func derTLV(tag byte, parts ...[]byte) []byte {
	n := 0
	for _, p := range parts {
		n += len(p)
	}
	out := []byte{tag}
	switch {
	case n < 0x80:
		out = append(out, byte(n))
	case n < 0x100:
		out = append(out, 0x81, byte(n))
	case n < 0x10000:
		out = append(out, 0x82, byte(n>>8), byte(n))
	case n < 0x1000000:
		out = append(out, 0x83, byte(n>>16), byte(n>>8), byte(n))
	default:
		out = append(out, 0x84, byte(n>>24), byte(n>>16), byte(n>>8), byte(n))
	}
	for _, p := range parts {
		out = append(out, p...)
	}
	return out
}

func derSeq(parts ...[]byte) []byte { return derTLV(0x30, parts...) }

// derSet sorts its members, as DER requires for SET OF.
func derSet(parts ...[]byte) []byte {
	sorted := append([][]byte(nil), parts...)
	sort.Slice(sorted, func(i, j int) bool { return bytes.Compare(sorted[i], sorted[j]) < 0 })
	return derTLV(0x31, sorted...)
}

func derOID(oid asn1.ObjectIdentifier) []byte {
	b, _ := asn1.Marshal(oid)
	return b
}

func derInt(n *big.Int) []byte {
	b, _ := asn1.Marshal(n)
	return b
}

func derSmallInt(n int64) []byte { return derInt(big.NewInt(n)) }

func derOctets(b []byte) []byte { return derTLV(0x04, b) }

var derNull = []byte{0x05, 0x00}

func algID(oid asn1.ObjectIdentifier, withNull bool) []byte {
	if withNull {
		return derSeq(derOID(oid), derNull)
	}
	return derSeq(derOID(oid))
}

func attr(oid asn1.ObjectIdentifier, values ...[]byte) []byte {
	return derSeq(derOID(oid), derSet(values...))
}

// buildSignedData signs digest (SHA-256 of the PDF's byte ranges).
func buildSignedData(digest []byte, key crypto.Signer, cert *x509.Certificate, chain []*x509.Certificate, tsa string) ([]byte, error) {
	if cert == nil {
		return nil, errors.New("no certificate")
	}
	certHash := sha256.Sum256(cert.Raw)
	// ESSCertIDv2 { hash (SHA-256 is the default, so no algorithm),
	// IssuerSerial { GeneralNames { [4] directoryName }, serial } }
	issuerSerial := derSeq(derSeq(derTLV(0xa4, cert.RawIssuer)), derInt(cert.SerialNumber))
	signingCert := derSeq(derSeq(derSeq(derOctets(certHash[:]), issuerSerial)))

	attrs := [][]byte{
		attr(oidContentType, derOID(oidData)),
		attr(oidMessageDigest, derOctets(digest)),
		attr(oidSigningCertV2, signingCert),
	}
	signedAttrs := derSet(attrs...) // what gets signed: tagged as SET
	h := sha256.Sum256(signedAttrs)

	var sigAlg []byte
	var opts crypto.SignerOpts = crypto.SHA256
	switch key.Public().(type) {
	case *rsa.PublicKey:
		sigAlg = algID(oidRSAEncryption, true)
	case *ecdsa.PublicKey:
		sigAlg = algID(oidECDSAWithSHA256, false)
	default:
		return nil, errors.New("unsupported key type")
	}
	signature, err := key.Sign(rand.Reader, h[:], opts)
	if err != nil {
		return nil, err
	}

	var unsigned []byte
	if tsa != "" {
		token, err := fetchTimestamp(tsa, signature)
		if err != nil {
			return nil, err
		}
		unsigned = derTLV(0xa1, attr(oidTimeStampToken, token))
	}

	sid := derSeq(cert.RawIssuer, derInt(cert.SerialNumber)) // IssuerAndSerialNumber
	signerParts := [][]byte{
		derSmallInt(1),
		sid,
		algID(oidSHA256, true),
		append([]byte{0xa0}, signedAttrs[1:]...), // [0] IMPLICIT
		sigAlg,
		derOctets(signature),
	}
	if unsigned != nil {
		signerParts = append(signerParts, unsigned)
	}
	signerInfo := derSeq(signerParts...)

	var certs [][]byte
	certs = append(certs, cert.Raw)
	for _, c := range chain {
		if !bytes.Equal(c.Raw, cert.Raw) {
			certs = append(certs, c.Raw)
		}
	}
	signedData := derSeq(
		derSmallInt(1),
		derSet(algID(oidSHA256, true)),
		derSeq(derOID(oidData)), // detached: no content
		derTLV(0xa0, certs...),
		derSet(signerInfo),
	)
	return derSeq(derOID(oidSignedData), derTLV(0xa0, signedData)), nil
}

// ------------------------------------------------------------ timestamps

var tsaClient = &http.Client{Timeout: 30 * time.Second}

type pkiStatusInfo struct {
	Status       int
	StatusString asn1.RawValue `asn1:"optional"`
	FailInfo     asn1.BitString `asn1:"optional"`
}

type timeStampResp struct {
	Status         pkiStatusInfo
	TimeStampToken asn1.RawValue `asn1:"optional"`
}

type messageImprint struct {
	HashAlgorithm algorithmIdentifier
	HashedMessage []byte
}

type algorithmIdentifier struct {
	Algorithm  asn1.ObjectIdentifier
	Parameters asn1.RawValue `asn1:"optional"`
}

type tstInfo struct {
	Version        int
	Policy         asn1.ObjectIdentifier
	MessageImprint messageImprint
	SerialNumber   *big.Int
	GenTime        time.Time `asn1:"generalized"`
	Rest           asn1.RawValue `asn1:"optional"`
}

// fetchTimestamp asks a timestamp server (RFC 3161) to vouch for the time
// the signature value existed; returns the timestamp token.
func fetchTimestamp(url string, signature []byte) ([]byte, error) {
	h := sha256.Sum256(signature)
	nonce, err := rand.Int(rand.Reader, new(big.Int).Lsh(big.NewInt(1), 63))
	if err != nil {
		return nil, err
	}
	req := derSeq(
		derSmallInt(1),
		derSeq(algID(oidSHA256, true), derOctets(h[:])),
		derInt(nonce),
		derTLV(0x01, []byte{0xff}), // certReq TRUE
	)
	resp, err := tsaClient.Post(url, "application/timestamp-query", bytes.NewReader(req))
	if err != nil {
		return nil, fmt.Errorf("the timestamp server could not be reached (%v)", err)
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return nil, fmt.Errorf("the timestamp server could not be reached (%v)", err)
	}
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("the timestamp server answered %s", resp.Status)
	}
	var tr timeStampResp
	if _, err := asn1.Unmarshal(body, &tr); err != nil {
		return nil, fmt.Errorf("the timestamp server's answer could not be read (%v)", err)
	}
	if tr.Status.Status > 1 || len(tr.TimeStampToken.FullBytes) == 0 {
		return nil, fmt.Errorf("the timestamp server refused the request (status %d)", tr.Status.Status)
	}
	info, _, err := parseTimestampToken(tr.TimeStampToken.FullBytes)
	if err != nil {
		return nil, fmt.Errorf("the timestamp server's answer could not be read (%v)", err)
	}
	if !bytes.Equal(info.MessageImprint.HashedMessage, h[:]) {
		return nil, errors.New("the timestamp server returned a timestamp for something else")
	}
	return tr.TimeStampToken.FullBytes, nil
}

func parseTimestampToken(token []byte) (*tstInfo, *x509.Certificate, error) {
	sd, err := parseSignedData(token)
	if err != nil {
		return nil, nil, err
	}
	if !sd.contentType.Equal(oidTSTInfo) || len(sd.content) == 0 {
		return nil, nil, errors.New("not a timestamp token")
	}
	info := &tstInfo{}
	if _, err := asn1.Unmarshal(sd.content, info); err != nil {
		return nil, nil, fmt.Errorf("timestamp: %v", err)
	}
	return info, sd.signerCert(), nil
}

// ------------------------------------------------------------ parsing

type signerInfo struct {
	issuer      []byte
	serial      *big.Int
	digestAlg   asn1.ObjectIdentifier
	signedAttrs []byte // DER of the attributes, tagged as SET (as signed)
	attrs       map[string][]asn1.RawValue
	sigAlg      asn1.ObjectIdentifier
	signature   []byte
	unsigned    map[string][]asn1.RawValue
}

type signedData struct {
	contentType asn1.ObjectIdentifier
	content     []byte
	certs       []*x509.Certificate
	signer      signerInfo
}

func (sd *signedData) signerCert() *x509.Certificate {
	for _, c := range sd.certs {
		if bytes.Equal(c.RawIssuer, sd.signer.issuer) && c.SerialNumber.Cmp(sd.signer.serial) == 0 {
			return c
		}
	}
	return nil
}

type rawAttr struct {
	Type   asn1.ObjectIdentifier
	Values []asn1.RawValue `asn1:"set"`
}

func parseAttrs(der []byte) map[string][]asn1.RawValue {
	out := map[string][]asn1.RawValue{}
	var set asn1.RawValue
	if _, err := asn1.Unmarshal(der, &set); err != nil {
		return out
	}
	rest := set.Bytes
	for len(rest) > 0 {
		var a rawAttr
		var err error
		rest, err = asn1.Unmarshal(rest, &a)
		if err != nil {
			break
		}
		out[a.Type.String()] = append(out[a.Type.String()], a.Values...)
	}
	return out
}

type contentInfo struct {
	ContentType asn1.ObjectIdentifier
	Content     asn1.RawValue `asn1:"explicit,optional,tag:0"`
}

type rawSignedData struct {
	Version          int
	DigestAlgorithms asn1.RawValue
	EncapContentInfo struct {
		EContentType asn1.ObjectIdentifier
		EContent     asn1.RawValue `asn1:"explicit,optional,tag:0"`
	}
	Certificates asn1.RawValue `asn1:"optional,tag:0"`
	CRLs         asn1.RawValue `asn1:"optional,tag:1"`
	SignerInfos  asn1.RawValue
}

type rawSignerInfo struct {
	Version            int
	SID                asn1.RawValue
	DigestAlgorithm    algorithmIdentifier
	SignedAttrs        asn1.RawValue `asn1:"optional,tag:0"`
	SignatureAlgorithm algorithmIdentifier
	Signature          []byte
	UnsignedAttrs      asn1.RawValue `asn1:"optional,tag:1"`
}

type issuerAndSerial struct {
	Issuer asn1.RawValue
	Serial *big.Int
}

func parseSignedData(der []byte) (*signedData, error) {
	var ci contentInfo
	if _, err := asn1.Unmarshal(der, &ci); err != nil {
		return nil, fmt.Errorf("not a CMS signature (%v)", err)
	}
	if !ci.ContentType.Equal(oidSignedData) {
		return nil, errors.New("not CMS signed data")
	}
	var rsd rawSignedData
	if _, err := asn1.Unmarshal(ci.Content.Bytes, &rsd); err != nil {
		return nil, fmt.Errorf("CMS: %v", err)
	}
	sd := &signedData{contentType: rsd.EncapContentInfo.EContentType}
	if len(rsd.EncapContentInfo.EContent.Bytes) > 0 {
		var oct []byte
		if _, err := asn1.Unmarshal(rsd.EncapContentInfo.EContent.Bytes, &oct); err == nil {
			sd.content = oct
		}
	}
	rest := rsd.Certificates.Bytes
	for len(rest) > 0 {
		var raw asn1.RawValue
		var err error
		rest, err = asn1.Unmarshal(rest, &raw)
		if err != nil {
			break
		}
		if raw.Tag != asn1.TagSequence || raw.Class != asn1.ClassUniversal {
			continue // attribute certificates and the like
		}
		if c, err := x509.ParseCertificate(raw.FullBytes); err == nil {
			sd.certs = append(sd.certs, c)
		}
	}
	var first asn1.RawValue
	if len(rsd.SignerInfos.Bytes) == 0 {
		return nil, errors.New("CMS: no signer")
	}
	if _, err := asn1.Unmarshal(rsd.SignerInfos.Bytes, &first); err != nil {
		return nil, fmt.Errorf("CMS signer: %v", err)
	}
	var rsi rawSignerInfo
	if _, err := asn1.Unmarshal(first.FullBytes, &rsi); err != nil {
		return nil, fmt.Errorf("CMS signer: %v", err)
	}
	if rsi.SID.Class != asn1.ClassUniversal {
		return nil, errors.New("CMS: the signer is identified by key, which Folio can't check")
	}
	var ias issuerAndSerial
	if _, err := asn1.Unmarshal(rsi.SID.FullBytes, &ias); err != nil {
		return nil, fmt.Errorf("CMS signer: %v", err)
	}
	si := signerInfo{
		issuer:    ias.Issuer.FullBytes,
		serial:    ias.Serial,
		digestAlg: rsi.DigestAlgorithm.Algorithm,
		sigAlg:    rsi.SignatureAlgorithm.Algorithm,
		signature: rsi.Signature,
	}
	if len(rsi.SignedAttrs.FullBytes) > 0 {
		si.signedAttrs = append([]byte{0x31}, rsi.SignedAttrs.FullBytes[1:]...)
		si.attrs = parseAttrs(si.signedAttrs)
	}
	if len(rsi.UnsignedAttrs.FullBytes) > 0 {
		si.unsigned = parseAttrs(append([]byte{0x31}, rsi.UnsignedAttrs.FullBytes[1:]...))
	}
	sd.signer = si
	return sd, nil
}

func hashFor(oid asn1.ObjectIdentifier) (hash.Hash, crypto.Hash) {
	switch {
	case oid.Equal(oidSHA1):
		return sha1.New(), crypto.SHA1
	case oid.Equal(oidSHA384):
		return sha512.New384(), crypto.SHA384
	case oid.Equal(oidSHA512):
		return sha512.New(), crypto.SHA512
	default:
		return sha256.New(), crypto.SHA256
	}
}

// ------------------------------------------------------------ checking

type SignatureCheck struct {
	Signer      string `json:"signer"`
	Email       string `json:"email"`
	Issuer      string `json:"issuer"`
	Intact      bool   `json:"intact"`
	Trusted     bool   `json:"trusted"`
	Own         bool   `json:"own"`
	SelfSigned  bool   `json:"selfSigned"`
	Expired     bool   `json:"expired"`
	Timestamped bool   `json:"timestamped"`
	Time        string `json:"time"`
	TSA         string `json:"tsa"`
	Problem     string `json:"problem"`
}

// checkSignature checks a CMS signature over the bytes feed writes.
func checkSignature(der []byte, feed func(io.Writer) error, isOwn func([]byte) bool) SignatureCheck {
	var res SignatureCheck
	sd, err := parseSignedData(der)
	if err != nil {
		res.Problem = err.Error()
		return res
	}
	cert := sd.signerCert()
	if cert == nil {
		res.Problem = "The signer's certificate is not included in the signature."
		return res
	}
	d := describeCert(cert, "", "")
	res.Signer, res.Email, res.Issuer, res.SelfSigned = d.Name, d.Email, d.Issuer, d.SelfSigned
	if isOwn != nil {
		res.Own = isOwn(cert.Raw)
	}

	h, ch := hashFor(sd.signer.digestAlg)
	if err := feed(h); err != nil {
		res.Problem = err.Error()
		return res
	}
	sum := h.Sum(nil)

	signed := sum
	if sd.signer.signedAttrs != nil {
		md := sd.signer.attrs[oidMessageDigest.String()]
		if len(md) == 0 {
			res.Problem = "The signature has no document digest."
			return res
		}
		var got []byte
		if _, err := asn1.Unmarshal(md[0].FullBytes, &got); err != nil || !bytes.Equal(got, sum) {
			res.Problem = "The document has been changed since it was signed."
			return res
		}
		ah := ch.New()
		ah.Write(sd.signer.signedAttrs)
		signed = ah.Sum(nil)
	}
	switch pub := cert.PublicKey.(type) {
	case *rsa.PublicKey:
		if rsa.VerifyPKCS1v15(pub, ch, signed, sd.signer.signature) != nil {
			res.Problem = "The signature does not match the document."
			return res
		}
	case *ecdsa.PublicKey:
		if !ecdsa.VerifyASN1(pub, signed, sd.signer.signature) {
			res.Problem = "The signature does not match the document."
			return res
		}
	default:
		res.Problem = "The signature uses a kind of key Folio can't check."
		return res
	}
	res.Intact = true

	when := time.Now()
	if tok := sd.signer.unsigned[oidTimeStampToken.String()]; len(tok) > 0 {
		if info, tsaCert, err := parseTimestampToken(tok[0].FullBytes); err == nil {
			sh := sha256.Sum256(sd.signer.signature)
			if bytes.Equal(info.MessageImprint.HashedMessage, sh[:]) {
				res.Timestamped = true
				when = info.GenTime
				res.Time = info.GenTime.Format(time.RFC3339)
				if tsaCert != nil {
					res.TSA = describeCert(tsaCert, "", "").Name
				}
			}
		}
	}
	if !res.Timestamped {
		if st := sd.signer.attrs[oidSigningTime.String()]; len(st) > 0 {
			var t time.Time
			if _, err := asn1.Unmarshal(st[0].FullBytes, &t); err == nil {
				res.Time = t.Format(time.RFC3339)
			}
		}
	}
	res.Expired = when.After(cert.NotAfter) || when.Before(cert.NotBefore)

	inter := x509.NewCertPool()
	for _, c := range sd.certs {
		inter.AddCert(c)
	}
	opts := x509.VerifyOptions{Intermediates: inter, KeyUsages: []x509.ExtKeyUsage{x509.ExtKeyUsageAny}, CurrentTime: when}
	if roots, err := x509.SystemCertPool(); err == nil {
		opts.Roots = roots
	}
	if _, err := cert.Verify(opts); err == nil {
		res.Trusted = true
	}
	return res
}
