"""Bakes Ultra's sharper textures onto the models as they ship, so that their UV layouts stay exactly as they are.

    for m in volcano reef ruin chest; do node tools/unpack-glb.mjs public/assets/$m.glb assets-src/ultra/shipped; done
    blender -b --factory-startup --python-exit-code 1 --threads 4 -P tools/blender/ultra.py -- <assets-src> <name>
    tools/pack-ultra.sh

`<name>` is `volcano`, `ruin`, `chest`, a coral of the reef or one of its rocks; one per run. The PNGs
go to `assets-src/ultra/<model>.<material>.<slot>.png`.

The full-detail model is built exactly as its own script builds it, with that script's steps; only the light mesh
is the shipped one instead of a new one, and its unwrap is kept.
"""

import os
import shutil
import sys

import bmesh
import bpy
import numpy as np
from mathutils import Matrix

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common  # noqa: E402
import corals  # noqa: E402
import scenery  # noqa: E402
import textures  # noqa: E402

OUT = os.path.abspath("assets-src/ultra")

# The size of each texture baked, twice the shipped one; the volcano's normal map, the most stretched of all, four
# times it.
SCENERY_NORMAL = {"ruin": 2048, "chest": 1024}
REEF_SIZE = {"bush": 1024, "table": 2048, "rock_a": 1024, "rock_b": 1024}
VOLCANO_SIZE = 4096


class Baked(Exception):
    """Ends a model's own script once the textures wanted here are baked, before it would export the model."""


def shipped(model, name):
    """The shipped mesh of material `name` in `model`, welded and smooth as it was when its maps were baked."""
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=os.path.join(OUT, "shipped", f"{model}.glb"))
    bpy.context.view_layer.update()
    new = [o for o in bpy.data.objects if o not in before]
    obj = next(o for o in new if o.type == "MESH" and o.data.materials[0].name.split(".")[0] == name)
    obj.data.transform(obj.matrix_world)
    obj.parent = None
    obj.matrix_world = Matrix.Identity(4)
    bpy.data.batch_remove([o for o in new if o is not obj])
    mesh = bmesh.new()
    mesh.from_mesh(obj.data)
    bmesh.ops.remove_doubles(mesh, verts=mesh.verts, dist=max(obj.dimensions) * common.MERGE_DISTANCE)
    mesh.to_mesh(obj.data)
    mesh.free()
    if "custom_normal" in obj.data.attributes:
        obj.data.attributes.remove(obj.data.attributes["custom_normal"])
    obj.data.shade_smooth()
    obj.name = name
    return obj


def save(rgb, file, colour=False):
    textures.image(file, rgb, colour=colour, out_dir=OUT)


def save_normal(path, size, file):
    save(textures.renormalise(textures.load(path, size)), file)


def fill_missed(rgb, missed):
    """Gives the texels in `missed`, whose ray did not find the detailed rock, what is round them."""
    rgb, missed = rgb.copy(), missed.copy()
    for _ in range(8):
        total, count = np.zeros_like(rgb), np.zeros(missed.shape)
        for shift in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            known = ~np.roll(missed, shift, (0, 1))
            total += np.roll(rgb, shift, (0, 1)) * known[..., None]
            count += known
        grown = missed & (count > 0)
        rgb[grown] = total[grown] / count[grown][:, None]
        missed &= ~grown
    return rgb


def volcano(sources):
    import volcano as script

    folder = os.path.join(sources, "polyhaven")
    high = script.sculpt(folder)
    low = shipped("volcano", "volcano")
    high.data.materials.clear()
    high.data.materials.append(script.rock_material(os.path.join(folder, "rock_boulder_cracked")))
    common.AO_SAMPLES, common.COLOUR_SAMPLES, common.NORMAL_SAMPLES = 1, 4, 4
    work = os.path.join(OUT, "volcano")
    common.bake_to(high, low, VOLCANO_SIZE, work)
    colour = textures.load(os.path.join(work, "basecolor.png"), colour=True)
    # A ray that missed leaves the colour black, which no rock is, and the normal meaningless.
    missed = colour.max(axis=-1) < 0.02
    save(fill_missed(colour, missed), "volcano.volcano.base", colour=True)
    normal = fill_missed(textures.load(os.path.join(work, "normal.png")), missed)
    save(textures.renormalise(normal), "volcano.volcano.normal")


def scenery_normal(sources, name):
    """The normal map of the ruin or the chest, baked at twice its size and averaged down."""
    size = SCENERY_NORMAL[name]
    duplicate = common.duplicate

    def bake(high, low, *_args, **_kwargs):
        common.AO_SAMPLES, common.COLOUR_SAMPLES = 1, 1
        work = os.path.join(OUT, name)
        common.bake_to(high, low, size * 2, work)
        save_normal(os.path.join(work, "normal.png"), size, f"{name}.{name}.normal")
        raise Baked

    common.duplicate = lambda obj, new: shipped(name, new) if new == name else duplicate(obj, new)
    common.decimate_to = lambda obj, triangles: None
    scenery.bake = bake
    script = __import__(name)
    source = {"ruin": "staircase/scene.gltf", "chest": "polyhaven"}[name]
    sys.argv = [*sys.argv[: sys.argv.index("--") + 1], os.path.join(sources, source)]
    try:
        script.main()
    except Baked:
        pass


def reef(sources, name):
    """A coral's or rock's colour-mask ("paint") and normal map, by the reef script's own steps."""
    size = REEF_SIZE[name]
    corals.OUT = os.path.join(OUT, "reef")
    corals.BAKE_SIZE = size * 2
    os.makedirs(corals.OUT, exist_ok=True)
    common.AO_SAMPLES, common.COLOUR_SAMPLES, common.NORMAL_SAMPLES = 24, 4, 4
    corals.low_copy = lambda high, new, config: shipped("reef", new)
    corals.tip_mask = corals.thinness = lambda *args: 0
    corals.set_vertex_colour = corals.material_for = corals.export_model = lambda *args, **kwargs: None
    scans = os.path.join(sources, "corals")
    if name in corals.ROCKS:
        corals.ROCK_TEXTURE_SIZE = size
        corals.prepare_rock(scans, name, corals.ROCKS[name])
    else:
        corals.prepare(name, scans, {**corals.MODELS[name], "size": size})
    work = os.path.join(corals.OUT, name)
    shutil.copy(os.path.join(work, "paint.png"), os.path.join(OUT, f"reef.{name}.base.png"))
    shutil.copy(os.path.join(work, "normal_small.png"), os.path.join(OUT, f"reef.{name}.normal.png"))


def main():
    sources, name = sys.argv[sys.argv.index("--") + 1 :]
    sources = os.path.abspath(sources)
    # A baked mesh keeps its own unwrap.
    common._unwrap = lambda obj: None
    if name == "volcano":
        volcano(sources)
    elif name in SCENERY_NORMAL:
        scenery_normal(sources, name)
    else:
        reef(sources, name)
    print(f"ULTRA baked {name}")


main()
