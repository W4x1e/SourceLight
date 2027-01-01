#!/usr/bin/env bash
#
# Fetches the real raw files the decode tests need.
#
#   ./scripts/fetch-raw-fixtures.sh [dest]
#
# Then point the tests at them:
#
#   SOURCELIGHT_TEST_RAW=<dest> cargo test --manifest-path src-tauri/Cargo.toml
#
# Idempotent: a file already present with the right digest is left alone, so
# this is cheap to run on every build and safe to point at a warm cache.
#
# Every download is verified against the digest in the manifest before it is
# accepted, for the same reason the app verifies the AI models it downloads —
# an unverified fetch over the network is a supply chain, whether or not anyone
# calls it one. A file that fails is deleted rather than left to be picked up
# by the next run.
#
# Exits 0 with every file in place, 1 when one is not what the manifest says
# (or anything else is wrong), and 3 when files are only missing because they
# could not be downloaded: CI then runs every other test before it fails.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
manifest="$here/src-tauri/tests/fixtures/raw-samples.tsv"
dest="${1:-$here/src-tauri/tests/fixtures/raws}"

[ -f "$manifest" ] || { echo "no manifest at $manifest" >&2; exit 1; }

# Trailing whitespace is stripped from every line before parsing, because git's
# autocrlf hands this file back with CRLF endings on a Windows checkout and the
# carriage return then lands inside the URL — where curl rejects it as
# "malformed input to a URL function", a message that says nothing whatsoever
# about line endings. .gitattributes pins the manifest to LF as well; this is
# the belt to that pair of braces, and it is the one that survives someone
# cloning with different settings.
mkdir -p "$dest"

# `shasum -a 256` on macOS, `sha256sum` elsewhere; both ship on GitHub runners.
digest() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | cut -d' ' -f1
  else shasum -a 256 "$1" | cut -d' ' -f1
  fi
}

# Whether curl's failure, given its exit code and the HTTP status, means the
# site itself is not answering, so the other files would fail the same way: no
# such host, no connection, a stall, a TLS or network error, or a server error.
site_down() {
  case "$1" in
    5|6|7|16|28|35|52|55|56|92) return 0 ;;
    22) case "$2" in 429|5??) return 0 ;; esac ;;
  esac
  return 1
}

have=0 got=0 missing=0 mismatched=0 down=""
while IFS=$'\t' read -r name size sha url; do
  # Skip comments and blank lines.
  case "${name:-}" in ''|\#*) continue ;; esac
  out="$dest/$name"

  if [ -f "$out" ] && [ "$(digest "$out")" = "$sha" ]; then
    have=$((have + 1))
    continue
  fi

  # Every sample is on one site. Once it has failed to answer three times,
  # trying it again for each of the others only makes the outage take longer.
  if [ -n "$down" ]; then
    echo "skipping $name: the site is not answering"
    missing=$((missing + 1))
    continue
  fi

  printf 'fetching %s (%s MB)... ' "$name" "$((size / 1048576))"
  # Ten seconds to connect, and no more than thirty at under 10 KB/s: a dead
  # site is given up on in under two minutes, and a slow one is not.
  code=0
  http=$(curl -fsSL --retry 2 --retry-delay 2 --retry-max-time 90 --connect-timeout 10 \
    --speed-limit 10240 --speed-time 30 -w '%{http_code}' -o "$out.part" "$url") || code=$?
  if [ "$code" -ne 0 ]; then
    echo "download failed (curl $code, HTTP $http)"
    rm -f "$out.part"
    missing=$((missing + 1))
    if site_down "$code" "$http"; then down=1; fi
    continue
  fi

  actual="$(digest "$out.part")"
  if [ "$actual" != "$sha" ]; then
    echo "DIGEST MISMATCH"
    echo "  expected $sha" >&2
    echo "  actual   $actual" >&2
    echo "  The upstream file changed, or the download was tampered with." >&2
    echo "  Verify the source before updating the manifest." >&2
    rm -f "$out.part"
    mismatched=$((mismatched + 1))
    continue
  fi

  # Only named once it is known-good, so an interrupted run cannot leave a
  # partial file that looks complete to the next one.
  mv "$out.part" "$out"
  echo "ok"
  got=$((got + 1))
done < <(sed "s/[[:space:]]*$//" "$manifest")

echo "raw fixtures: $have cached, $got fetched, $missing not downloaded, $mismatched with the wrong digest -> $dest"
[ "$mismatched" -eq 0 ] || exit 1
[ "$missing" -eq 0 ] || exit 3
