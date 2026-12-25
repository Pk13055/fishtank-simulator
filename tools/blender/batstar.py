"""Builds the bat star from its scan: underside pressed flat, so that it lies against glass with no gap, the arms
bent afresh by the game.

    blender -b --factory-startup --python-exit-code 1 --threads 4 -P tools/blender/batstar.py -- <batstar/scene.gltf>
    tools/pack-assets.sh assets-src/batstar/build/batstar.glb public/assets/batstar.glb

The model is 1 across from arm tip to arm tip, centred on its disc, +y up (Blender's +z), its underside on y = 0.
The vertex colours are the crawler shader's masks: R = 0 at the centre to 1 at the longest arm's tip,
G = thinness. The node extra `armAngle` is the direction of one arm, about +y from +x, the others following every
fifth of a turn.
"""

import math
import os
import sys

import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import bake_to, decimate_to, duplicate, export_glb, import_clean, triangle_count  # noqa: E402
from fish import blur, clean_scan, halve_data_maps, positions, set_masks, set_positions, smoothstep, thickness_of  # noqa: E402

OUT_DIR = "assets-src/batstar/build"
CHART_MATERIAL = "Material.001"
TRIANGLES, LIGHT_TRIANGLES = 5900, 1450
TEXTURE = 1024
CELLS = 160
VOXEL = 0.007


def centre_and_flatten(obj):
    """Scales the star to 1 across on its centre and takes the scan's underside as flat: each column of the
    star is dropped so that its lowest point is at 0."""
    co = positions(obj)
    centre = np.r_[co[:, :2].mean(0), 0]
    reach = np.linalg.norm(co[:, :2] - centre[:2], axis=1).max()
    set_positions(obj, (co - centre) / (2 * reach))
    obj.data.update()

    tree = BVHTree.FromPolygons([v.co for v in obj.data.vertices], [p.vertices for p in obj.data.polygons])
    grid = np.linspace(-0.51, 0.51, CELLS)
    floor = np.full((CELLS, CELLS), np.nan)
    for row, y in enumerate(grid):
        for column, x in enumerate(grid):
            hit = tree.ray_cast(Vector((x, y, -1.0)), Vector((0, 0, 1)))[0]
            if hit is not None:
                floor[row, column] = hit.z
    # Carry the underside out past the rim, so that the rim's vertices interpolate against it and not against 0.
    while np.isnan(floor).any():
        padded = np.pad(floor, 1, constant_values=np.nan)
        around = np.stack([np.roll(padded, shift, (0, 1))[1:-1, 1:-1] for shift in ((1, 0), (-1, 0), (0, 1), (0, -1))])
        counts = (~np.isnan(around)).sum(0)
        means = np.nansum(around, 0) / np.maximum(counts, 1)
        floor = np.where(np.isnan(floor) & (counts > 0), means, floor)
    floor = blur(floor, 1.5)

    co = positions(obj)
    at = np.clip((co[:, :2] - grid[0]) / (grid[1] - grid[0]), 0, CELLS - 1.001)
    i, j = at[:, 0].astype(int), at[:, 1].astype(int)
    fx, fy = at[:, 0] - i, at[:, 1] - j
    under = (floor[j, i] * (1 - fx) + floor[j, i + 1] * fx) * (1 - fy) + (
        floor[j + 1, i] * (1 - fx) + floor[j + 1, i + 1] * fx) * fy
    co[:, 2] = np.maximum(co[:, 2] - under, 0)
    set_positions(obj, co)


def arm_angle(obj):
    """The direction of one arm, from the five-fold share of how far the outline reaches round the centre."""
    co = positions(obj)
    radius = np.hypot(co[:, 0], co[:, 1])
    angle = np.arctan2(co[:, 1], co[:, 0])
    weight = radius**8
    phase = np.angle((weight * np.exp(5j * angle)).sum()) / 5
    strength = np.abs((weight * np.exp(5j * angle)).sum()) / weight.sum()
    if strength < 0.5:
        raise RuntimeError(f"five arms not found: {strength:.2f}")
    return float(phase)


def main():
    path = sys.argv[sys.argv.index("--") + 1]
    bpy.context.scene.render.threads_mode = "FIXED"
    bpy.context.scene.render.threads = 4
    high = import_clean(path)
    clean_scan(high, CHART_MATERIAL)
    centre_and_flatten(high)
    high.name = "high"
    star = duplicate(high, "batstar_skin")
    # The scan's surface is riddled with tiny tunnels, which no collapse can take out: make it anew first.
    bpy.context.view_layer.objects.active = star
    star.data.remesh_voxel_size = VOXEL
    bpy.ops.object.select_all(action="DESELECT")
    star.select_set(True)
    bpy.ops.object.voxel_remesh()
    decimate_to(star, TRIANGLES)
    star.data.shade_smooth()
    bake_to(high, star, TEXTURE, OUT_DIR)
    bpy.data.batch_remove([high])
    halve_data_maps(star.name)
    star.data.name = star.name
    star.data.materials[0].name = star.name
    star.data.materials[0].use_backface_culling = True

    co = positions(star)
    radial = np.minimum(np.hypot(co[:, 0], co[:, 1]) / 0.5, 1)
    thin = 1 - smoothstep(0.015, 0.09, thickness_of(star))
    set_masks(star, np.c_[radial, thin, np.zeros(len(co)), np.zeros(len(co))])
    # Blender's +y is the game's -z, so an angle about the game's +y from +x is Blender's about its +z.
    star["armAngle"] = arm_angle(star)

    light = duplicate(star, "batstar_skin_far")
    light.data.name = light.name
    decimate_to(light, LIGHT_TRIANGLES)

    if triangle_count(star) > 6000 or triangle_count(light) > 1500:
        raise RuntimeError(f"{triangle_count(star)} triangles and {triangle_count(light)} light, allowed 6000 and 1500")
    out = os.path.join(OUT_DIR, "batstar.glb")
    export_glb([star, light], out, export_vertex_color="ACTIVE", export_extras=True)
    co = positions(star)
    print(f"batstar: {triangle_count(star)} triangles, light {triangle_count(light)}; arm {math.degrees(star['armAngle']):.1f} deg; "
          f"height {co[:, 2].max():.3f} -> {out}")


main()
