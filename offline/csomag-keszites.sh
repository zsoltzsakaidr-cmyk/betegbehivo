#!/bin/sh
# A Windows-os tartalék csomag összeállítása: ./csomag-keszites.sh <node.exe útvonala> <útmutató PDF> <kimeneti zip>
set -e
NODE_EXE="$1"; GUIDE="$2"; OUT="$3"
HERE=$(cd "$(dirname "$0")" && pwd); ROOT=$(dirname "$HERE")
TMP=$(mktemp -d); D="$TMP/Betegbehivo-tartalek"
mkdir -p "$D/program/app/api" "$D/adatok"
cp "$HERE/INDITAS.bat" "$HERE/TUZFAL-ENGEDELYEZES.bat" "$D/"
[ -n "$GUIDE" ] && cp "$GUIDE" "$D/UTMUTATO.pdf"
cp "$HERE/helyi-szerver.mjs" "$HERE/inditas.html" "$D/program/"
cp -r "$HERE/fonts" "$D/program/"
cp "$NODE_EXE" "$D/program/node.exe"
cd "$ROOT"
cp index.html beteg.html qrcode.js package.json *.png *.webmanifest "$D/program/app/"
cp api/*.js "$D/program/app/api/"
rm -f "$OUT"; (cd "$TMP" && zip -qr -9 "$OUT" Betegbehivo-tartalek)
rm -rf "$TMP"; ls -la "$OUT"
