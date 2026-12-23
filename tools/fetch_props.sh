#!/bin/sh
# Downloads the set-dressing models from Poly Haven (all CC0) as 1k glTF and
# puts them in public/assets/props/<id>/ (<id>.gltf, <id>.bin, textures/*.jpg).
#
#   sh tools/fetch_props.sh
#
# The file list comes from Poly Haven's API (https://api.polyhaven.com/files/<id>);
# everything lands in a fresh, empty temp folder first and is checked by type
# against the API's md5 and with `file` (the .gltf must be JSON text, the
# .bin binary rather than text or HTML, the maps JPEG) before it is copied
# into place. Nothing downloaded is ever executed; node
# only parses the API's JSON. The 1k maps are re-encoded with sips (macOS
# built-in) to 512 px at JPEG quality 70: props are small on screen, and this
# keeps each theme's set near 1 MB (budget: <= 1.5 MB a theme, <= 5 MB in all).
#
# Models (Poly Haven ids) and where they go (src/play/themes.js `props`):
#   crypt    marble_bust_01 (tinted to pale stone, on a drawn plinth),
#            antique_ceramic_vase_01 (tinted down to a funerary urn)
#            + candle clusters drawn in code
#   flooded  wine_barrel_01, wooden_crate_02, wooden_bucket_01
#   void     marble_bust_01 (rarely: one white bust on a white plinth)
#   foundry  barrel_03 (tinted warm; drums and coal braziers), wooden_crate_02
#            + an anvil drawn in code
set -eu

ROOT=$(cd "$(dirname "$0")/.." && pwd)
OUT="$ROOT/public/assets/props"
TMP=$(mktemp -d "${TMPDIR:-/tmp}/polyhaven-props.XXXXXX")
trap 'rm -rf "$TMP"' EXIT
UA="gods-eye-prop-fetch/1.0"

check() { # check <file> <pattern for `file -b`>
  if ! file -b "$1" | grep -Eq "$2"; then
    echo "unexpected file type: $1 ($(file -b "$1"))" >&2
    exit 1
  fi
}

fetch() {
  id=$1
  dir="$TMP/$id"
  mkdir -p "$dir/textures"
  curl -fsSL -A "$UA" -o "$dir/files.json" "https://api.polyhaven.com/files/$id"
  check "$dir/files.json" 'JSON|text'
  # One line per file: <relative path> <url> <md5>, the .gltf itself first.
  node -e '
    const j = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
    const g = j.gltf["1k"].gltf;
    const id = process.argv[2];
    console.log(`${id}.gltf ${g.url} ${g.md5}`);
    for (const [p, v] of Object.entries(g.include)) {
      if (!/^[\w./-]+$/.test(p) || p.includes("..")) throw new Error(`odd path ${p}`);
      console.log(`${p} ${v.url} ${v.md5}`);
    }' "$dir/files.json" "$id" > "$dir/list.txt"
  while read -r rel url sum; do
    case "$url" in https://dl.polyhaven.org/*) ;; *) echo "unexpected host: $url" >&2; exit 1 ;; esac
    curl -fsSL -A "$UA" -o "$dir/$rel" "$url"
    if [ "$(md5 -q "$dir/$rel")" != "$sum" ]; then echo "md5 mismatch: $rel" >&2; exit 1; fi
    case "$rel" in
      *.gltf) check "$dir/$rel" 'JSON|text' ;;
      *.bin) if file -b "$dir/$rel" | grep -Eiq 'text|html|json|xml'; then echo "not binary: $rel" >&2; exit 1; fi ;;
      *.jpg) check "$dir/$rel" '^JPEG image data'
             sips -s format jpeg -s formatOptions 70 -Z 512 "$dir/$rel" --out "$dir/$rel" >/dev/null ;;
      *) echo "unexpected file: $rel" >&2; exit 1 ;;
    esac
  done < "$dir/list.txt"
  # The glTF names its buffer and maps; they must be exactly what was fetched.
  mkdir -p "$OUT/$id/textures"
  cp "$dir/$id.gltf" "$OUT/$id/$id.gltf"
  while read -r rel url sum; do [ "$rel" = "$id.gltf" ] || cp "$dir/$rel" "$OUT/$id/$rel"; done < "$dir/list.txt"
  echo "$id <- $(du -sk "$OUT/$id" | cut -f1) KB"
}

fetch marble_bust_01
fetch antique_ceramic_vase_01
fetch wine_barrel_01
fetch wooden_crate_02
fetch wooden_bucket_01
fetch barrel_03

du -sh "$OUT"
