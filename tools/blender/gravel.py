"""Builds the gravel's model: two tileable texture sets, made pale and cool from scanned ground, and a few
rounded stones to scatter over it.

    blender -b --factory-startup --python-exit-code 1 -P tools/blender/gravel.py -- <polyhaven folder>
    tools/pack-assets.sh assets-src/gravel/build/gravel.glb public/assets/gravel.glb

`gravel_pebbles` is rendered from scanned stones laid over the scanned grit's colours, `gravel_rubble` is a
scanned ground made pale. Each texture set sits on a square of its own: base colour, normal, and
one data map of occlusion (red), roughness (green) and height (blue). `gravel_pebble_0` and on and `gravel_stone_0`
and on are rounded stones of the scanned shapes, each centred on the origin and 1 wide every way.
"""

import os
import sys

import bpy
import numpy as np
from mathutils import Euler, Matrix

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common  # noqa: E402
import textures  # noqa: E402

SIZE = 1024
DATA_SIZE = 512
# Blur, in pixels of `SIZE`, that splits the scan's large patches from its grain: the patches would show as
# tiling, so only the grain is kept.
PATCH_BLUR = 40
# Mean linear brightness of both processed base colours, and how much of the scan's own colour they keep.
MEAN_ALBEDO = 0.34
COLOUR_KEPT = 0.2
# A cool cast over the grey.
TINT = np.array([0.94, 1.0, 1.05], np.float32)

# The shapes of the game's pebbles and of its larger loose stones.
PEBBLE_SHAPES = 5
STONE_SHAPES = 3

# The pebble layer: scanned stones laid on a square `PEBBLE_TILE` metres wide that repeats, and seen from
# straight above.
PEBBLE_TILE = 0.25
PEBBLE_CELL = 0.0068
PEBBLE_SIZES = (0.0065, 0.0115)
FINE_CELL = 0.0046
FINE_SIZES = (0.0025, 0.0055)
PEBBLE_SOURCE_TRIANGLES = 700
PEBBLE_SEED = 5
# Linear colours a stone is picked from, with the share of each: pale limestone and shell, and some slate.
PEBBLE_TONES = (
    (0.17, (0.155, 0.19, 0.23)),
    (0.14, (0.33, 0.28, 0.22)),
    (0.27, (0.46, 0.46, 0.44)),
    (0.30, (0.66, 0.65, 0.59)),
    (0.12, (0.86, 0.85, 0.79)),
)
RENDER_SAMPLES = 24
AO_DISTANCE = 0.006


def pale_base_colour(path, contrast):
    linear = textures.to_linear(textures.load(path, SIZE, colour=True))
    luminance = textures.luminance(linear)
    detail = luminance / np.maximum(textures.blur(luminance, PATCH_BLUR), 1e-4)
    detail = np.clip(detail, 0.25, 2.2) ** contrast
    chroma = linear / np.maximum(luminance, 1e-4)[..., None]
    chroma = 1 + (np.clip(chroma, 0.4, 1.8) - 1) * COLOUR_KEPT
    pale = chroma * detail[..., None] * TINT
    pale *= MEAN_ALBEDO / textures.luminance(pale).mean()
    return textures.to_srgb(np.clip(pale, 0, 1))


def data_map(folder, name):
    def channel(suffix):
        return textures.load(os.path.join(folder, f"{name}_{suffix}_2k.jpg"), DATA_SIZE)[..., 0]

    height = channel("disp")
    low, high = np.percentile(height, (1, 99))
    if high - low < 0.02:
        raise RuntimeError(f"{name}: flat height map ({low:.3f} to {high:.3f})")
    return np.stack((channel("ao"), channel("rough"), np.clip((height - low) / (high - low), 0, 1)), axis=-1)


def rubble_layer(source):
    folder = os.path.join(source, "coral_ground_02")
    name = "coral_ground_02"
    base = pale_base_colour(os.path.join(folder, f"{name}_diff_2k.jpg"), 0.7)
    # Only patches of it show, so its maps are half the pebbles' size.
    normal = textures.renormalise(textures.load(os.path.join(folder, f"{name}_nor_gl_2k.jpg"), DATA_SIZE))
    return textures.square(
        "gravel_rubble",
        textures.image("gravel_rubble_basecolor", base, colour=True),
        textures.image("gravel_rubble_normal", normal),
        textures.image("gravel_rubble_data", data_map(folder, name)),
    )


def stone_sources(source):
    """The scan's stones, decimated, `gravel_pebble_0` and on and `gravel_stone_0`
and on are rounded stones of the scanned shapes, each centred on the origin and 1 wide every way."""
    bpy.data.batch_remove(list(bpy.data.objects))
    path = os.path.join(source, "namaqualand_stones_01", "namaqualand_stones_01_2k.gltf")
    bpy.ops.import_scene.gltf(filepath=os.path.abspath(path))
    bpy.context.view_layer.update()
    result = []
    for stone in sorted((o for o in bpy.context.scene.objects if o.type == "MESH"), key=lambda o: o.name):
        common.decimate_to(stone, PEBBLE_SOURCE_TRIANGLES)
        mesh = stone.data
        points = np.empty(len(mesh.vertices) * 3, np.float32)
        mesh.vertices.foreach_get("co", points)
        points = points.reshape(-1, 3)
        low, high = points.min(axis=0), points.max(axis=0)
        points = (points - (low + high) / 2) / max(high[0] - low[0], high[1] - low[1])
        mesh.vertices.foreach_set("co", points.ravel())
        mesh.update()
        stone.matrix_world = Matrix.Identity(4)
        result.append(stone)
    return result


def lay_pebbles(sources):
    """Links copies of `sources` over the tile, and again beyond its edges so that it repeats."""
    random = np.random.default_rng(PEBBLE_SEED)
    scene = bpy.context.scene
    placed = 0
    for cell, sizes, lift in ((PEBBLE_CELL, PEBBLE_SIZES, 0.0), (FINE_CELL, FINE_SIZES, -0.001)):
        count = round(PEBBLE_TILE / cell)
        step = PEBBLE_TILE / count
        for row in range(count):
            for column in range(count):
                x = (column + random.uniform(0.05, 0.95)) * step - PEBBLE_TILE / 2
                y = (row + random.uniform(0.05, 0.95)) * step - PEBBLE_TILE / 2
                width = random.uniform(*sizes)
                z = lift + random.uniform(-0.0022, 0.0012)
                turn = Euler((random.uniform(-0.5, 0.5), random.uniform(-0.5, 0.5), random.uniform(0, 6.283)))
                mesh = sources[random.integers(len(sources))].data
                for dx in (-PEBBLE_TILE, 0, PEBBLE_TILE):
                    for dy in (-PEBBLE_TILE, 0, PEBBLE_TILE):
                        if max(abs(x + dx), abs(y + dy)) > PEBBLE_TILE / 2 + 0.015:
                            continue
                        copy = bpy.data.objects.new("pebble", mesh)
                        copy.location = (x + dx, y + dy, z)
                        copy.rotation_euler = turn
                        copy.scale = (width, width, width * 1.1)
                        # The tone is the stone's, the same for its copies beyond the edges.
                        copy.color = (placed * 0.61803398875 % 1, placed * 0.7548776662 % 1, 0, 1)
                        scene.collection.objects.link(copy)
                placed += 1


def emission_material(name, build):
    """A material that shows, unlit, the colour that `build(tree)` returns the socket of."""
    result = bpy.data.materials.new(name)
    tree = result.node_tree
    tree.nodes.clear()
    emission = tree.nodes.new("ShaderNodeEmission")
    output = tree.nodes.new("ShaderNodeOutputMaterial")
    tree.links.new(build(tree), emission.inputs["Color"])
    tree.links.new(emission.outputs["Emission"], output.inputs["Surface"])
    return result


def math(tree, operation, a, b):
    node = tree.nodes.new("ShaderNodeMath")
    node.operation = operation
    for socket, value in zip(node.inputs, (a, b)):
        if isinstance(value, (int, float)):
            socket.default_value = value
        else:
            tree.links.new(value, socket)
    return node.outputs[0]


def pebble_colour(grain_image):
    """Each stone's own tone, mottled by the grain of the pale grit."""

    def build(tree):
        info = tree.nodes.new("ShaderNodeObjectInfo")
        split = tree.nodes.new("ShaderNodeSeparateColor")
        tree.links.new(info.outputs["Color"], split.inputs["Color"])
        ramp = tree.nodes.new("ShaderNodeValToRGB")
        ramp.color_ramp.interpolation = "CONSTANT"
        stops = ramp.color_ramp.elements
        start = 0.0
        for i, (share, colour) in enumerate(PEBBLE_TONES):
            stop = stops[i] if i < len(stops) else stops.new(start)
            stop.position = start
            stop.color = (*colour, 1)
            start += share
        tree.links.new(split.outputs["Red"], ramp.inputs["Fac"])
        position = tree.nodes.new("ShaderNodeNewGeometry").outputs["Position"]
        mapping = tree.nodes.new("ShaderNodeMapping")
        mapping.inputs["Scale"].default_value = (11, 11, 11)
        tree.links.new(position, mapping.inputs["Vector"])
        grain = tree.nodes.new("ShaderNodeTexImage")
        grain.image = grain_image
        tree.links.new(mapping.outputs["Vector"], grain.inputs["Vector"])
        # The grit's mean is `MEAN_ALBEDO`, so this factor's is about 1.
        factor = math(tree, "ADD", math(tree, "MULTIPLY", grain.outputs["Color"], 1.3), 0.55)
        brightness = math(tree, "ADD", math(tree, "MULTIPLY", split.outputs["Green"], 0.3), 0.85)
        scaled = tree.nodes.new("ShaderNodeVectorMath")
        scaled.operation = "SCALE"
        tree.links.new(ramp.outputs["Color"], scaled.inputs[0])
        tree.links.new(math(tree, "MULTIPLY", factor, brightness), scaled.inputs["Scale"])
        return scaled.outputs["Vector"]

    return build


def pebble_normal(tree):
    normal = tree.nodes.new("ShaderNodeNewGeometry").outputs["True Normal"]
    half = tree.nodes.new("ShaderNodeVectorMath")
    half.operation = "MULTIPLY_ADD"
    half.inputs[1].default_value = (0.5, 0.5, 0.5)
    half.inputs[2].default_value = (0.5, 0.5, 0.5)
    tree.links.new(normal, half.inputs[0])
    return half.outputs["Vector"]


def pebble_height(tree):
    split = tree.nodes.new("ShaderNodeSeparateXYZ")
    tree.links.new(tree.nodes.new("ShaderNodeNewGeometry").outputs["Position"], split.inputs["Vector"])
    # From the ground under the stones, 0, to the top of the highest, 1.
    return math(tree, "MULTIPLY", math(tree, "ADD", split.outputs["Z"], 0.004), 1 / 0.012)


def pebble_occlusion(tree):
    node = tree.nodes.new("ShaderNodeAmbientOcclusion")
    node.inputs["Distance"].default_value = AO_DISTANCE
    node.samples = 16
    return node.outputs["AO"]


def render_tile(name, material, transform):
    """The tile seen from straight above with every object in `material`, as an array."""
    scene = bpy.context.scene
    for obj in scene.objects:
        if obj.type == "MESH":
            obj.material_slots[0].link = "OBJECT"
            obj.material_slots[0].material = material
    scene.view_settings.view_transform = transform
    path = os.path.abspath(f"assets-src/textures/render_{name}.png")
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)
    return textures.load(path, colour=transform == "Standard")


def pebble_layer(sources):
    grit = pale_base_colour(os.path.join(sys.argv[-1], "coral_gravel", "coral_gravel_diff_2k.jpg"), 1.0)
    grit_image = textures.image("gravel_grit_colour", grit, colour=True)
    for stone in sources:
        stone.hide_render = True
        if not stone.data.materials:
            stone.data.materials.append(None)
    lay_pebbles(sources)
    # The ground between the stones.
    bpy.ops.mesh.primitive_plane_add(size=PEBBLE_TILE * 1.5, location=(0, 0, -0.0035))

    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples = RENDER_SAMPLES
    scene.cycles.use_denoising = False
    scene.cycles.filter_width = 1.2
    scene.render.resolution_x = scene.render.resolution_y = SIZE
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGB"
    scene.render.dither_intensity = 0
    camera = bpy.data.objects.new("top", bpy.data.cameras.new("top"))
    camera.data.type = "ORTHO"
    camera.data.ortho_scale = PEBBLE_TILE
    camera.location = (0, 0, 1)
    scene.collection.objects.link(camera)
    scene.camera = camera
    ground = bpy.context.object
    ground.data.materials.append(None)
    ground.color = (0.9, 0.4, 0, 1)

    colour = render_tile("colour", emission_material("colour", pebble_colour(grit_image)), "Standard")
    normal = textures.renormalise(render_tile("normal", emission_material("normal", pebble_normal), "Raw"))
    height = render_tile("height", emission_material("height", pebble_height), "Raw")[..., 0]
    occlusion = render_tile("ao", emission_material("ao", pebble_occlusion), "Raw")[..., 0]
    roughness = textures.load(os.path.join(sys.argv[-1], "coral_gravel", "coral_gravel_rough_2k.jpg"), DATA_SIZE)[..., 0]
    data = np.stack(
        (textures.shrink(occlusion[..., None], DATA_SIZE)[..., 0], roughness,
         np.clip(textures.shrink(height[..., None], DATA_SIZE)[..., 0], 0, 1)),
        axis=-1,
    )
    print("pebble height percentiles", np.percentile(height, (1, 50, 99)), "occlusion", occlusion.mean())

    bpy.data.batch_remove(list(bpy.data.objects))
    return textures.square(
        "gravel_pebbles",
        textures.image("gravel_pebbles_basecolor", colour, colour=True),
        textures.image("gravel_pebbles_normal", normal),
        textures.image("gravel_pebbles_data", data),
    )


def smoothed_shape(source, name, subdivisions):
    """A rounded stone with the proportions of `source` and very few triangles, 1 wide every way: an
    icosphere whose every vertex lies as far out as the scan does, on average, about that direction. Too few
    triangles of the scan itself would leave it a crystal.
    """
    points = np.empty(len(source.data.vertices) * 3, np.float32)
    source.data.vertices.foreach_get("co", points)
    points = points.reshape(-1, 3)
    reaches = np.linalg.norm(points, axis=1)
    directions = points / reaches[:, None]
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=subdivisions, radius=1)
    stone = bpy.context.object
    shape = np.array([v.co[:] for v in stone.data.vertices], np.float32)
    shape /= np.linalg.norm(shape, axis=1)[:, None]
    for i, way in enumerate(shape):
        near = directions @ way > 0.8
        if not near.any():
            raise RuntimeError(f"{name}: the scan has nothing toward {way}")
        shape[i] = way * np.average(reaches[near], weights=(directions[near] @ way - 0.8))
    low, high = shape.min(axis=0), shape.max(axis=0)
    shape = (shape - (low + high) / 2) / (high - low)
    stone.data.vertices.foreach_set("co", shape.ravel())
    stone.data.update()
    stone.data.shade_smooth()
    while stone.data.uv_layers:
        stone.data.uv_layers.remove(stone.data.uv_layers[0])
    stone.name = name
    return stone


def main():
    source = sys.argv[sys.argv.index("--") + 1]
    sources = stone_sources(source)
    shaped = []
    for kind, count, subdivisions in (("pebble", PEBBLE_SHAPES, 1), ("stone", STONE_SHAPES, 2)):
        for i in range(count):
            stone = smoothed_shape(sources[(i * 2 + (kind == "stone")) % len(sources)], f"gravel_{kind}_{i}", subdivisions)
            for collection in list(stone.users_collection):
                collection.objects.unlink(stone)
            shaped.append((stone.name, stone.data))
    pebbles = pebble_layer(sources)
    loose = []
    for name, mesh in shaped:
        stone = bpy.data.objects.new(name, mesh)
        bpy.context.scene.collection.objects.link(stone)
        loose.append(stone)
    common.export_glb(loose + [pebbles, rubble_layer(source)], "assets-src/gravel/build/gravel.glb", export_image_format="AUTO")
    print("stone triangles", [common.triangle_count(o) for o in loose])


main()
