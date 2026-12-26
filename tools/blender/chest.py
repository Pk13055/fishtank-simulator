"""Builds the chest from the scanned treasure chest: lid open, aged by water, a little gold inside.

    blender -b --factory-startup --python-exit-code 1 --threads 4 -P tools/blender/chest.py -- <polyhaven folder>
    tools/pack-assets.sh assets-src/chest/build/chest.glb public/assets/chest.glb

The model is 1 high with its lid open and stands on the origin; its lock faces Blender's -y, the game's +z.
`chest` carries the textures (data map: occlusion, roughness, metalness); `chest_gold` is the heap of
coins inside, without textures.
"""

import math
import os
import sys

import bmesh
import bpy
import numpy as np
from mathutils import Euler, Matrix

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common  # noqa: E402
import scenery  # noqa: E402
import textures  # noqa: E402

SIZE = 1024
TRIANGLES = 5200
LID_OPEN = math.radians(-105)
SEED = 5
COINS = 100
# Coins spilled over the front onto the gravel, in the scan's metres.
SPILLED = ((-0.34, -0.4), (-0.21, -0.47), (-0.24, -0.38), (0.12, -0.44), (0.21, -0.39), (-0.11, -0.37), (0.38, -0.37))


def open_chest(source):
    path = os.path.join(source, "treasure_chest", "treasure_chest_2k.gltf")
    bpy.data.batch_remove(list(bpy.data.objects))
    bpy.ops.import_scene.gltf(filepath=os.path.abspath(path))
    lid = bpy.data.objects["treasure_chest_lid"]
    lock = bpy.data.objects["treasure_chest_lock"]
    bpy.context.view_layer.update()
    # The lid's origin is its hinge; the lock's plate hangs from the lid.
    hinge = Matrix.Translation(lid.matrix_world.translation)
    swing = hinge @ Matrix.Rotation(LID_OPEN, 4, "X") @ hinge.inverted()
    worlds = {o: (swing @ o.matrix_world if o in (lid, lock) else o.matrix_world.copy()) for o in bpy.context.scene.objects if o.type == "MESH"}
    for obj, world in worlds.items():
        obj.data = obj.data.copy()
        obj.data.transform(world)
        obj.parent = None
        obj.matrix_world = Matrix.Identity(4)
    return scenery.join(list(worlds))


def arm_image(source):
    return bpy.data.images.load(os.path.join(source, "treasure_chest", "textures", "treasure_chest_arm_2k.jpg"))


def gold_heap(random):
    """A low mound against the back of the inside, covered in coins, in the scan's metres."""
    parts = []
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=2, radius=1)
    mound = bpy.context.object
    mound.data.transform(Matrix.LocRotScale((0, 0.0, 0.3), None, (0.42, 0.22, 0.16)))
    parts.append(mound)
    for i in range(COINS):
        x = random.uniform(-0.39, 0.39)
        y = random.uniform(-0.19, 0.19)
        lift = max(0.0, 1 - (x / 0.4) ** 2 - (y / 0.22) ** 2)
        z = 0.3 + 0.16 * math.sqrt(lift) + random.uniform(-0.005, 0.02)
        bpy.ops.mesh.primitive_cylinder_add(vertices=8, radius=random.uniform(0.032, 0.042), depth=0.009)
        coin = bpy.context.object
        tilt = Euler((random.uniform(-0.6, 0.6), random.uniform(-0.6, 0.6), random.uniform(0, 6.3)))
        coin.data.transform(Matrix.LocRotScale((x, y, z), tilt, None))
        parts.append(coin)
    for x, y in SPILLED:
        bpy.ops.mesh.primitive_cylinder_add(vertices=8, radius=random.uniform(0.034, 0.042), depth=0.011)
        coin = bpy.context.object
        tilt = Euler((random.uniform(-0.25, 0.25), random.uniform(-0.25, 0.25), random.uniform(0, 6.3)))
        # On the pebbles about the chest's foot, not under them.
        coin.data.transform(Matrix.LocRotScale((x, y, random.uniform(0.115, 0.13)), tilt, None))
        parts.append(coin)
    gold = scenery.join(parts)
    gold.name = "chest_gold"
    gold.data.shade_flat()
    while gold.data.uv_layers:
        gold.data.uv_layers.remove(gold.data.uv_layers[0])
    return gold


def main():
    source = sys.argv[sys.argv.index("--") + 1]
    random = np.random.default_rng(SEED)
    high = open_chest(source)
    gold = gold_heap(random)
    scenery.check_fits(scenery.stand([high, gold]), height=0.085, radius=0.065)
    high.name = "high"
    low = common.duplicate(high, "chest")
    common.decimate_to(low, TRIANGLES)

    materials = [slot.material for slot in high.material_slots]
    for material in materials:
        scenery.age(material, dark=0.95, algae=0.45, silt=0.35)
    out = "assets-src/chest/build"
    gold.hide_render = True
    common.AO_SAMPLES = scenery.AO_SAMPLES
    scenery.bake(high, low, "chest", out, SIZE, SIZE // 2, SIZE // 2)

    # Once more for the scan's roughness (green) and metalness (blue), now that colour is baked.
    arm = arm_image(source)
    arm.colorspace_settings.name = "Non-Color"
    for material in materials:
        tree = material.node_tree
        node = tree.nodes.new("ShaderNodeTexImage")
        node.image = arm
        emission = next(n for n in tree.nodes if n.type == "EMISSION")
        tree.links.new(node.outputs["Color"], emission.inputs["Color"])
    scanned = low.data.materials[0]
    scenery.bake_emission(high, low, SIZE, f"{out}/arm.png")
    arm_map = textures.load(f"{out}/arm.png", SIZE // 2)
    occlusion = textures.load(f"{out}/ao.png", SIZE // 2)[..., 0]
    data = np.stack((occlusion, arm_map[..., 1], arm_map[..., 2]), axis=-1)
    if arm_map[..., 2].max() < 0.5:
        raise RuntimeError("no metal found on the chest")
    picture = textures.image("chest_data_arm", data)
    for node in scanned.node_tree.nodes:
        if node.type == "TEX_IMAGE" and node.image.name.startswith("chest_data"):
            node.image = picture
        elif node.type == "TEX_IMAGE" and node.image.name.endswith("arm.png"):
            scanned.node_tree.nodes.remove(node)

    common.export_glb([low, gold], f"{out}/chest.glb", export_image_format="AUTO")
    print("triangles", common.triangle_count(low), "gold", common.triangle_count(gold))


if __name__ == "__main__":
    main()
