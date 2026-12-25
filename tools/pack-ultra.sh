#!/usr/bin/env bash
# Packs the PNGs that tools/blender/ultra.py baked into Ultra's KTX2 textures, one file each, named for the
# model, material and slot it replaces. Base colour is ETC1S, as the models' own; normal maps are UASTC, with
# rate-distortion optimisation so that the download stays small, the volcano's 4096 px one harder. Needs `ktx` from KTX-Software 4.4.
#
# usage: tools/pack-ultra.sh <name>...      such as reef.table.normal; the lines of ULTRA_TEXTURES
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p public/assets/ultra
for name in "$@"; do
  png=assets-src/ultra/$name.png
  [[ -f $png ]] || { echo "pack-ultra: no such file: $png" >&2; exit 1; }
  if [[ $name == *.base ]]; then
    options=(--format R8G8B8A8_SRGB --assign-tf srgb --encode basis-lz)
  else
    lambda=1.5
    [[ $name != volcano.volcano.normal ]] || lambda=3
    options=(--format R8G8B8A8_UNORM --assign-tf linear --encode uastc --uastc-rdo --uastc-rdo-l "$lambda" --zstd 18)
  fi
  ktx create "${options[@]}" --generate-mipmap "$png" "public/assets/ultra/$name.ktx2"
  echo "$name $(wc -c <"public/assets/ultra/$name.ktx2" | tr -d ' ')"
done
