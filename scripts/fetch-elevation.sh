#!/usr/bin/env bash
#
# Downloads the four SRTM height tiles around Sydney (v192) from the public "Terrain Tiles" set on AWS into data/elevation/.
# Tiles already on disk are skipped. SRTM data courtesy of NASA; tiles by Mapzen.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p data/elevation
for t in S34E150 S34E151 S35E150 S35E151; do
  f="data/elevation/$t.hgt.gz"
  [ -s "$f" ] && continue
  echo "Downloading $t..."
  curl -fL --retry 3 -o "$f.tmp" "https://elevation-tiles-prod.s3.amazonaws.com/skadi/${t:0:3}/$t.hgt.gz"
  mv "$f.tmp" "$f"
done
du -sh data/elevation
