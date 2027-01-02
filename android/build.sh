#!/usr/bin/env bash
# JDK 17, Android SDK Platform 35 and Build Tools 35.0.0, zip.
# bash android/build.sh https://your-game.example /absolute/path/outside/repo
# First use: create signing/release.p12 (alias tavern) and signing/password in the output
# directory. Keep both private and reuse this key for every upgrade.
set -euo pipefail
umask 077
origin=${1%/}
if ! [[ "$origin" =~ ^https://[a-z0-9.-]+(:[1-9][0-9]{0,4})?$ ]]; then
    echo "Use an HTTPS origin without a path, query or login." >&2
    exit 1
fi
src=$(cd "$(dirname "$0")" && pwd -P)
out=$(cd "$2" && pwd -P)
case "$out/" in
    "$(dirname "$src")/"*) echo "Use a private output directory outside the repository." >&2; exit 1 ;;
esac
sdk=${ANDROID_HOME:?Set ANDROID_HOME to your Android SDK}
tools="$sdk/build-tools/35.0.0"
platform="$sdk/platforms/android-35/android.jar"
key="$out/signing/release.p12"
password="$out/signing/password"
test -f "$key" && test -s "$password" || { echo "Missing signing credentials." >&2; exit 1; }

work=$(mktemp -d "$out/build.XXXXXXXX")
trap 'rm -rf "$work"' EXIT
cd "$work"
mkdir -p res/drawable classes
cp "$src/crest.xml" res/drawable/
"$tools/aapt2" compile --dir res -o res.zip
"$tools/aapt2" link -I "$platform" --manifest "$src/AndroidManifest.xml" -o unsigned.apk res.zip
printf 'package io.github.maxduan1101.avalontavern; final class Server { static final String ORIGIN = "%s"; }\n' "$origin" > Server.java
javac -encoding UTF-8 --release 8 -classpath "$platform" -d classes "$src/TavernActivity.java" Server.java
"$tools/d8" --release --min-api 26 --lib "$platform" --output . classes/io/github/maxduan1101/avalontavern/*.class
zip -q unsigned.apk classes.dex
"$tools/zipalign" -f 4 unsigned.apk aligned.apk
"$tools/apksigner" sign --ks "$key" --ks-key-alias tavern --ks-pass "file:$password" \
    --v4-signing-enabled false --out Avalon-Tavern.apk aligned.apk
"$tools/apksigner" verify --verbose --print-certs Avalon-Tavern.apk
"$tools/zipalign" -c 4 Avalon-Tavern.apk
mv Avalon-Tavern.apk "$out/"
echo "$out/Avalon-Tavern.apk"
