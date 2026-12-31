#!/usr/bin/env bash
# Builds Folio for Windows on Arm (Arm64) and for ordinary x64 Windows PCs, from this folder on Linux:
# web code, Windows resources, Folio.exe, licence folder and the installer.
# Needs: Go (go1.27.5 or later; GOTOOLCHAIN=go1.27.5 fetches it), python3,
# makensis (apt install nsis), and npx esbuild for the syntax check.
set -euo pipefail
cd "$(dirname "$0")"
ROOT=$PWD
VERSION=${VERSION:-1.7.8}
OUT=$ROOT/build
export GOTOOLCHAIN=${GOTOOLCHAIN:-go1.27.5} CGO_ENABLED=0

echo "== web code (1.6.9 bundle + web/patch170.py, patch172.py, patch173.py, patch174.py, patch175.py, patch176.py, patch177.py, patch178.py)"
rm -rf host/dist
cp -r web/base-dist host/dist
W=$(mktemp -d)
python3 web/patch170.py web/index-1.6.9.js web/fix/diskcheck.js "$W/1.7.1.js"
npx --yes esbuild web/fix/comments.js --bundle --format=iife --minify --target=chrome110 --log-level=warning --outfile="$W/comments.min.js"
python3 web/patch172.py "$W/1.7.1.js" "$W/comments.min.js" "$W/1.7.2.js"
npx --yes esbuild web/fix/replace.js --bundle --format=iife --minify --target=chrome110 --log-level=warning --outfile="$W/replace.min.js"
python3 web/patch173.py "$W/1.7.2.js" "$W/replace.min.js" "$W/1.7.3.js"
npx --yes esbuild web/fix/booklet.js --bundle --format=iife --minify --target=chrome110 --log-level=warning --outfile="$W/booklet.min.js"
python3 web/patch174.py "$W/1.7.3.js" "$W/booklet.min.js" "$W/1.7.4.js"
npx --yes esbuild web/fix/otfcid.js --bundle --format=iife --minify --target=chrome110 --log-level=warning --outfile="$W/otfcid.min.js"
python3 web/patch175.py "$W/1.7.4.js" "$W/otfcid.min.js" "$W/1.7.5.js"
npx --yes esbuild web/fix/menu.js --bundle --format=iife --minify --target=chrome110 --log-level=warning --outfile="$W/menu.min.js"
python3 web/patch176.py "$W/1.7.5.js" "$W/menu.min.js" "$W/1.7.6.js"
npx --yes esbuild web/fix/unhybrid.js --bundle --format=iife --minify --target=chrome110 --log-level=warning --outfile="$W/unhybrid.min.js"
for f in spread labels; do npx --yes esbuild web/fix/$f.js --bundle --format=iife --minify --target=chrome110 --log-level=warning --outfile="$W/$f.min.js"; done
python3 web/patch177.py "$W/1.7.6.js" "$W/1.7.7.js" "$W/unhybrid.min.js" "$W/spread.min.js" "$W/labels.min.js"
npx --yes esbuild web/fix/pdf2word.js --bundle --format=iife --minify --target=chrome110 --log-level=warning --outfile="$W/pdf2word.min.js"
python3 web/patch178.py "$W/1.7.7.js" host/dist/assets/index-CY209ggu.js "$W/pdf2word.min.js"
npx --yes esbuild host/dist/assets/index-CY209ggu.js --format=esm --log-level=error --outfile=/tmp/folio-syntax-check.js
sha256sum -c web/engine.sha256

echo "== resources"
(cd tools/mkres && go run . -icofrom ../../assets/icon -out ../../host -version "$VERSION")

echo "== tests"
(cd host && go vet . && go test -count=1 .)

echo "== Folio.exe"
rm -rf "$OUT"; mkdir -p "$OUT/arm64"
(cd host && GOOS=windows GOARCH=arm64 go vet -tags desktop,production . && \
  GOOS=windows GOARCH=arm64 go build -trimpath -tags desktop,production \
    -ldflags "-s -w -H windowsgui -X main.Version=$VERSION" -o "$OUT/arm64/Folio.exe" .)
echo "== Folio.exe for ordinary (Intel/AMD, x64) Windows PCs"
mkdir -p "$OUT/x64"
(cd host && GOOS=windows GOARCH=amd64 go vet -tags desktop,production . && \
  GOOS=windows GOARCH=amd64 go build -trimpath -tags desktop,production \
    -ldflags "-s -w -H windowsgui -X main.Version=$VERSION" -o "$OUT/x64/Folio.exe" .)

echo "== licences"
python3 tools/licenses.py "$OUT/arm64/Folio.exe" "$OUT/licenses"

echo "== installer"
(cd installer && makensis -V2 -DVERSION="$VERSION" -DSRC="$OUT" -DARCH=arm64 folio.nsi)
(cd installer && makensis -V2 -DVERSION="$VERSION" -DSRC="$OUT" -DARCH=x64 folio.nsi)
ls -la "$OUT"/*.exe "$OUT"/arm64/Folio.exe "$OUT"/x64/Folio.exe
