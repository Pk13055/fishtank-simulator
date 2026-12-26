#!/usr/bin/env bash
# Packs a .glb for the game (AGENTS.md section 9): textures at most 2048 px and in KTX2, ETC1S for base
# colour and emissive, UASTC for normals and other data maps; geometry compressed with meshopt.
# --uastc-base-colour is for a hero asset with sharp colour edges, which ETC1S turns into 4 x 4 blocks.
# Needs `ktx` from KTX-Software 4.4 and the dev dependencies.
#
# usage: tools/pack-assets.sh [--uastc-base-colour] <in.glb> <public/assets/name.glb>
set -euo pipefail

fail() {
  echo "pack-assets: $*" >&2
  exit 1
}

base_colour_encoding=etc1s
if [[ ${1-} == --uastc-base-colour ]]; then
  base_colour_encoding=uastc
  shift
fi
[[ $# -eq 2 ]] || fail "usage: tools/pack-assets.sh [--uastc-base-colour] <in.glb> <out.glb>"
input=$1
output=$2
gltf_transform="$(dirname "$0")/../node_modules/.bin/gltf-transform"

command -v node >/dev/null || fail "node is not on PATH"
command -v ktx >/dev/null || fail "ktx is not on PATH; install KTX-Software from https://github.com/KhronosGroup/KTX-Software"
[[ -x $gltf_transform ]] || fail "gltf-transform is not installed; run npm ci"
[[ -f $input ]] || fail "no such file: $input"

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

"$gltf_transform" resize "$input" "$work/resized.glb" --width 2048 --height 2048
# The trailing entry keeps the braces a list when only one real slot is left.
etc1s_slots="{baseColorTexture,emissiveTexture}"
data_slots="normal,occlusion,metallicRoughness,clearcoat,clearcoatRoughness,clearcoatNormal,sheenRoughness,specular,transmission,thickness,iridescence,iridescenceThickness,anisotropy"
if [[ $base_colour_encoding == uastc ]]; then
  etc1s_slots="emissiveTexture"
  data_slots="$data_slots,baseColor"
fi
"$gltf_transform" etc1s "$work/resized.glb" "$work/etc1s.glb" --slots "$etc1s_slots"
# Data maps only: taking "the rest" would turn a base colour that failed above into UASTC and hide the
# failure. A texture in a slot listed in neither step stays unconverted and fails the check below.
"$gltf_transform" uastc "$work/etc1s.glb" "$work/uastc.glb" --slots "{$data_slots}Texture"
"$gltf_transform" meshopt "$work/uastc.glb" "$work/packed.glb"

# gltf-transform only logs a texture it could not convert and still exits 0. Base colour is also checked
# for the encoding itself, read from the KTX2 data format descriptor.
node -e '
  const glb = require("node:fs").readFileSync(process.argv[1]);
  const jsonLength = glb.readUInt32LE(12);
  const { images = [], textures = [], materials = [], bufferViews = [] } = JSON.parse(glb.subarray(20, 20 + jsonLength));
  const left = images.filter((image) => image.mimeType !== "image/ktx2");
  if (left.length > 0) {
    console.error(`pack-assets: not converted to KTX2: ${left.map((image) => image.name ?? image.mimeType).join(", ")}`);
    process.exit(1);
  }
  const [wanted, model] = process.argv[2] === "uastc" ? ["UASTC", 166] : ["ETC1S", 163];
  const binary = glb.subarray(20 + jsonLength + 8);
  for (const material of materials) {
    const slot = material.pbrMetallicRoughness?.baseColorTexture;
    if (!slot) continue;
    const image = images[textures[slot.index].extensions.KHR_texture_basisu.source];
    const ktx2 = binary.subarray(bufferViews[image.bufferView].byteOffset ?? 0);
    if (ktx2[ktx2.readUInt32LE(48) + 12] !== model) {
      console.error(`pack-assets: base colour ${image.name ?? ""} is not ${wanted}`);
      process.exit(1);
    }
  }
' "$work/packed.glb" "$base_colour_encoding"

mkdir -p "$(dirname "$output")"
mv "$work/packed.glb" "$output"
echo "pack-assets: wrote $output ($(wc -c <"$output" | tr -d ' ') bytes)"
