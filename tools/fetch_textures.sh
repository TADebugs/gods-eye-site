#!/bin/sh
# Downloads the per-theme PBR textures from Poly Haven (all CC0) and puts
# them in public/assets/textures/<theme>/{floor,wall}_{diff,nor,rough}.jpg.
#
#   sh tools/fetch_textures.sh
#
# Files land in a fresh, empty temp folder first; each must be a real JPEG
# (`file`) before it is re-encoded with sips (macOS built-in) and copied into
# place. Nothing downloaded is ever executed. Budget: each theme <= 3 MB, so
# diffuse and normal stay 1024 px at JPEG quality 72 and roughness drops to
# 512 px (it is smooth and only modulates the highlights).
#
# Assets (Poly Haven ids), as in the plan, with substitutions noted:
#   crypt    floor monastery_stone_floor   wall castle_wall_slates
#   flooded  floor mossy_cobblestone       wall mossy_brick
#   void     floor (generated checker in render.js, no download)
#            wall  white_plaster_02        (plan: white_plaster, which 404s on
#                                           Poly Haven; white_plaster_02 is the
#                                           nearest CC0 match: smooth, flat, white)
#   foundry  floor metal_plate             wall rusty_metal_02
#            (plan: floor rusty_metal_02, wall metal_plate; swapped because
#             metal_plate is a diamond tread plate, which reads as a floor,
#             and the pale rusted sheet tints well into dark iron walls)
set -eu

ROOT=$(cd "$(dirname "$0")/.." && pwd)
OUT="$ROOT/public/assets/textures"
TMP=$(mktemp -d "${TMPDIR:-/tmp}/polyhaven.XXXXXX")
trap 'rm -rf "$TMP"' EXIT
CDN="https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k"

# fetch <theme> <surface> <polyhaven id>
fetch() {
  theme=$1; surface=$2; id=$3
  mkdir -p "$OUT/$theme"
  for map in diff nor_gl rough; do
    src="$TMP/${id}_${map}_1k.jpg"
    curl -fsSL -A "gods-eye-texture-fetch/1.0" -o "$src" "$CDN/$id/${id}_${map}_1k.jpg"
    if ! file -b "$src" | grep -q '^JPEG image data'; then
      echo "not a JPEG: $id $map ($(file -b "$src"))" >&2
      exit 1
    fi
    short=$map; [ "$map" = nor_gl ] && short=nor
    size=1024; [ "$map" = rough ] && size=512
    sips -s format jpeg -s formatOptions 72 -Z "$size" "$src" --out "$OUT/$theme/${surface}_${short}.jpg" >/dev/null
  done
  echo "$theme/$surface <- $id"
}

fetch crypt floor monastery_stone_floor
fetch crypt wall castle_wall_slates
fetch flooded floor mossy_cobblestone
fetch flooded wall mossy_brick
fetch void wall white_plaster_02
fetch foundry floor metal_plate
fetch foundry wall rusty_metal_02

du -sh "$OUT"/*
