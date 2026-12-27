#!/usr/bin/env bash
#
# Downloads the nightly timetable (timetable.bin and timetable.shapes.json) from the rolling GitHub release
# "timetable-latest" into data/, so the web app can be run or built without compiling GTFS on your own machine.
#
#   npm run fetch-timetable                       # repository is read from the git remote "origin"
#   TIMETABLE_REPO=owner/name npm run fetch-timetable
#   GITHUB_TOKEN=... npm run fetch-timetable      # needed only when the repository is private
#
# Typical use on Vercel: set the build command to "npm run fetch-timetable && npm run build-web".
# (A browser cannot fetch release assets directly because GitHub does not send CORS headers for them,
#  which is why the file is copied into the build instead of being downloaded by the page.)
#
# Safety: files are downloaded to a temporary name, checked, then moved into place. If anything fails the files
# already in data/ are left alone and the script exits with an error.
#
# Overrides (mainly for testing): BASE_URL replaces the release download address, OUT_DIR replaces data/,
# MIN_BIN_BYTES is the smallest believable timetable.bin (default 1000000).
set -uo pipefail
cd "$(dirname "$0")/.."

TAG="${RELEASE_TAG:-timetable-latest}"
OUT="${OUT_DIR:-data}"
MIN_BIN_BYTES="${MIN_BIN_BYTES:-1000000}"
mkdir -p "$OUT"

# Work out "owner/name" from the environment or from the git remote (https or ssh style).
REPO="${TIMETABLE_REPO:-}"
if [ -z "$REPO" ] && [ -z "${BASE_URL:-}" ]; then
  remote="$(git remote get-url origin 2>/dev/null || true)"
  REPO="$(printf '%s' "$remote" | sed -E 's#^(git@github\.com:|https://github\.com/)##; s#\.git$##')"
  case "$REPO" in
    */*) ;;
    *) echo "Could not work out the GitHub repository. Set TIMETABLE_REPO=owner/name and run again." >&2; exit 1 ;;
  esac
fi

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

# Downloads one asset to $2. Public repositories use the plain download address; a token switches to the API,
# which also works for private repositories.
download() {
  local name="$1" dest="$2"
  if [ -n "${BASE_URL:-}" ]; then
    curl -fsSL --retry 3 --max-time 600 "$BASE_URL/$name" -o "$dest"
  elif [ -n "${GITHUB_TOKEN:-}" ]; then
    local api="https://api.github.com/repos/$REPO/releases/tags/$TAG"
    local id
    id="$(curl -fsSL --retry 3 -H "Authorization: Bearer $GITHUB_TOKEN" -H "Accept: application/vnd.github+json" "$api" \
      | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const a=(JSON.parse(s).assets||[]).find(x=>x.name===process.argv[1]);if(a)console.log(a.id)})' "$name")"
    [ -n "$id" ] || return 1
    curl -fsSL --retry 3 --max-time 600 -H "Authorization: Bearer $GITHUB_TOKEN" -H "Accept: application/octet-stream" \
      "https://api.github.com/repos/$REPO/releases/assets/$id" -o "$dest"
  else
    curl -fsSL --retry 3 --max-time 600 "https://github.com/$REPO/releases/download/$TAG/$name" -o "$dest"
  fi
}

# The binary timetable is required: without it there is nothing to plan with.
echo "Downloading timetable.bin ..."
if ! download timetable.bin "$TMP/timetable.bin"; then
  echo "FAILED to download timetable.bin from release '$TAG'." >&2
  if [ -z "${GITHUB_TOKEN:-}" ] && [ -z "${BASE_URL:-}" ]; then
    echo "If the repository is private, GitHub answers 404 without a token: run  GITHUB_TOKEN=\"\$(gh auth token)\" npm run fetch-timetable" >&2
  fi
  echo "Otherwise check that the Nightly timetable workflow has run (Actions tab)." >&2
  exit 1
fi
size="$(wc -c < "$TMP/timetable.bin" | tr -d ' ')"
if [ "$size" -lt "$MIN_BIN_BYTES" ]; then
  echo "FAILED: timetable.bin is only $size bytes (expected at least $MIN_BIN_BYTES). It may be an error page, not a timetable." >&2
  exit 1
fi

# Route shapes are optional: without them route lines on the map are straight between stops.
have_shapes=0
echo "Downloading timetable.shapes.json ..."
if download timetable.shapes.json "$TMP/timetable.shapes.json" && head -c 1 "$TMP/timetable.shapes.json" | grep -q '[{[]'; then
  have_shapes=1
else
  echo "No route shapes available (continuing without them)." >&2
fi

# The build date is informational only.
download BUILT.txt "$TMP/BUILT.txt" 2>/dev/null || true

# Move into place only now that everything needed has arrived.
mv "$TMP/timetable.bin" "$OUT/timetable.bin"
[ "$have_shapes" = 1 ] && mv "$TMP/timetable.shapes.json" "$OUT/timetable.shapes.json"
[ -s "$TMP/BUILT.txt" ] && mv "$TMP/BUILT.txt" "$OUT/BUILT.txt"

echo "Done: $OUT/timetable.bin ($size bytes)$([ "$have_shapes" = 1 ] && echo ", $OUT/timetable.shapes.json")$([ -s "$OUT/BUILT.txt" ] && echo ". $(cat "$OUT/BUILT.txt")")"
