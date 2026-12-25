"""Builds the tiki from the downloaded scan: paint a little worn, the wood dark and wet, algae on top and
in the carved grooves.

    blender -b --factory-startup --python-exit-code 1 --threads 4 -P tools/blender/tiki.py -- <scene.gltf>
    tools/pack-assets.sh assets-src/tiki/build/tiki.glb public/assets/tiki.glb

The model is 1 high and stands on the origin; its face looks along Blender's -y, the game's +z.
"""

import os
import sys

import bpy

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common  # noqa: E402
import scenery  # noqa: E402

SIZE = 1024
TRIANGLES = 8500


def main():
    path = sys.argv[sys.argv.index("--") + 1]
    high = scenery.join(scenery.import_objects(path))
    scenery.check_fits(scenery.stand([high]), height=0.19, radius=0.065)
    high.name = "high"
    low = common.duplicate(high, "tiki")
    common.decimate_to(low, TRIANGLES)
    for slot in high.material_slots:
        scenery.age(slot.material, dark=0.72, algae=0.85, silt=0.6, paint_wear=0.75)
    out = "assets-src/tiki/build"
    scenery.bake(high, low, "tiki", out, SIZE, SIZE // 2, SIZE // 2, roughness=0.6)
    common.export_glb([low], f"{out}/tiki.glb", export_image_format="AUTO")
    print("triangles", common.triangle_count(low))


main()
