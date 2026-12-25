"""Builds the ruined staircase from the downloaded model: turned to face the viewer, lightened, its moss
turned to algae and silt laid on its steps.

    blender -b --factory-startup --python-exit-code 1 --threads 4 -P tools/blender/ruin.py -- <scene.gltf>
    tools/pack-assets.sh assets-src/ruin/build/ruin.glb public/assets/ruin.glb

The model is 1 high and stands on the origin; the foot of the stairs and the arch face Blender's -y, the
game's +z.
"""

import math
import os
import sys

import bmesh
import bpy
from mathutils import Matrix

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common  # noqa: E402
import scenery  # noqa: E402

SIZE = 2048
TRIANGLES = 12000
# Turns the side from which the arch is open and the steps climb toward the viewer.
FACING = math.radians(45)
# Loose pieces with fewer triangles than this are crumbs.
CRUMB = 40


def clean(obj):
    """Welds seams, drops crumbs, and reports what is left open."""
    edit = bmesh.new()
    edit.from_mesh(obj.data)
    bmesh.ops.remove_doubles(edit, verts=edit.verts, dist=1e-5)
    seen, crumbs, pieces = set(), [], []
    for face in edit.faces:
        if face in seen:
            continue
        piece, stack = [], [face]
        seen.add(face)
        while stack:
            current = stack.pop()
            piece.append(current)
            for edge in current.edges:
                for other in edge.link_faces:
                    if other not in seen:
                        seen.add(other)
                        stack.append(other)
        pieces.append(len(piece))
        if len(piece) < CRUMB:
            crumbs += piece
    bmesh.ops.delete(edit, geom=crumbs, context="FACES")
    holes = [e for e in edit.edges if e.is_boundary]
    filled = bmesh.ops.holes_fill(edit, edges=holes, sides=0)["faces"] if holes else []
    print("pieces", sorted(pieces, reverse=True)[:8], "of", len(pieces), "crumb faces", len(crumbs))
    print("open edges", len(holes), "faces closing them", len(filled), "still open", sum(e.is_boundary for e in edit.edges))
    edit.to_mesh(obj.data)
    edit.free()


def main():
    path = sys.argv[sys.argv.index("--") + 1]
    high = scenery.join(scenery.import_objects(path))
    clean(high)
    high.data.transform(Matrix.Rotation(FACING, 4, "Z"))
    scenery.check_fits(scenery.stand([high]), height=0.24, radius=0.137)
    high.name = "high"
    low = common.duplicate(high, "ruin")
    common.decimate_to(low, TRIANGLES)
    for slot in high.material_slots:
        scenery.age(slot.material, dark=0.82, algae=0.7, silt=0.8)
    out = "assets-src/ruin/build"
    scenery.bake(high, low, "ruin", out, SIZE, SIZE // 2, SIZE // 4, roughness=0.8)
    common.export_glb([low], f"{out}/ruin.glb", export_image_format="AUTO")
    print("triangles", common.triangle_count(low))


if __name__ == "__main__":
    main()
