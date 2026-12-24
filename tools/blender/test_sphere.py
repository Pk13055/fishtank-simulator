"""Smoke test of the asset route: a bumpy, striped sphere through every step in common.py.

    blender -b --factory-startup --python-exit-code 1 -P tools/blender/test_sphere.py
    tools/pack-assets.sh assets-src/test_sphere/test_sphere.glb public/assets/test_sphere.glb

The sphere is not a game asset: do not commit the packed file.
"""

import math
import os
import sys

import bpy

sys.path.append(os.path.dirname(os.path.abspath(__file__)))
from common import bake_to, decimate_to, duplicate, export_glb, import_clean, triangle_count

OUT_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "../../assets-src/test_sphere")
RADIUS = 0.15
TEXTURE_SIZE = 1024


def striped_image():
    """A checker of orange and white above the equator and green and white below, to show orientation."""
    image = bpy.data.images.new("stripes", TEXTURE_SIZE, TEXTURE_SIZE, alpha=False)
    pixels = []
    for y in range(TEXTURE_SIZE):
        dark = (0.95, 0.4, 0.05) if y >= TEXTURE_SIZE // 2 else (0.05, 0.55, 0.2)
        for x in range(TEXTURE_SIZE):
            light = (x * 16 // TEXTURE_SIZE + y * 8 // TEXTURE_SIZE) % 2
            pixels.extend((0.9, 0.9, 0.9, 1.0) if light else (*dark, 1.0))
    image.pixels = pixels
    image.pack()
    return image


def bumpy_sphere():
    bpy.data.batch_remove(list(bpy.data.objects))
    bpy.ops.mesh.primitive_uv_sphere_add(segments=384, ring_count=192, radius=RADIUS)
    sphere = bpy.context.object
    for vertex in sphere.data.vertices:
        direction = vertex.co.normalized()
        longitude = math.atan2(direction.y, direction.x)
        latitude = math.asin(max(-1.0, min(1.0, direction.z)))
        bump = math.sin(24 * longitude) * math.sin(24 * latitude) * math.cos(latitude)
        vertex.co = direction * RADIUS * (1 + 0.025 * bump)

    material = bpy.data.materials.new("stripes")
    texture = material.node_tree.nodes.new("ShaderNodeTexImage")
    texture.image = striped_image()
    principled = material.node_tree.nodes["Principled BSDF"]
    material.node_tree.links.new(texture.outputs["Color"], principled.inputs["Base Color"])
    sphere.data.materials.append(material)
    return sphere


source = os.path.join(OUT_DIR, "source.glb")
export_glb([bumpy_sphere()], source)
high = import_clean(source)
low = duplicate(high, "test_sphere")
decimate_to(low, 2000)
print(f"triangles: high {triangle_count(high)}, low {triangle_count(low)}")
bake_to(high, low, TEXTURE_SIZE, OUT_DIR)
export_glb([low], os.path.join(OUT_DIR, "test_sphere.glb"))
