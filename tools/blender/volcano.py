"""Builds the volcano from scanned rock: boulders piled into a broken cone with a crater, fused, layered and
pitted, then baked onto a light mesh.

    blender -b --factory-startup --python-exit-code 1 --threads 4 -P tools/blender/volcano.py -- <polyhaven folder>
    tools/pack-assets.sh assets-src/volcano/build/volcano.glb public/assets/volcano.glb

The model is 1 high, stands on the origin and reaches at most `RADIUS` from its axis. The front, toward the
game's +z, is Blender's -y. Its data map holds occlusion (red) and roughness (green); where the lava is and
what it lights is in the vertex attribute `_GLOW`.
"""

import math
import os
import sys

import bpy
import numpy as np
from mathutils import Euler, Matrix, Vector, noise
from mathutils.bvhtree import BVHTree

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common  # noqa: E402
import textures  # noqa: E402

# Reach from the axis over height, as `layoutDecor` has the volcano: 0.21 m by 0.33 m.
RADIUS = 0.21 / 0.33
TRIANGLES = 12500
SIZE = 2048
NORMAL_SIZE = 1024
DATA_SIZE = 512
VOXEL = 0.0052
SEED = 11
# The crater: radius at its mouth and height of its floor, and where its rim is broken, as a direction.
CRATER_RADIUS = 0.15
CRATER_FLOOR = 0.7
# Front, a little to the right: toward the viewer of the tank.
NOTCH_ANGLE = math.radians(-76)
LEAN = 0.08
# Outline of the core, from the foot to the rim: [radius, height] as fractions of `RADIUS` and of 1.
PROFILE = ((0.9, -0.04), (0.74, 0.1), (0.53, 0.3), (0.43, 0.5), (0.32, 0.68), (0.26, 0.85), (0.235, 0.9))


def angle_between(a, b):
    return abs((a - b + math.pi) % (2 * math.pi) - math.pi)


def rim_height(angle):
    """The broken rim's height at `angle`: jagged, higher at the back left, and notched open to the crater's
    floor toward the front.
    """
    jag = 0.075 * noise.noise(Vector((math.cos(angle) * 2.6, math.sin(angle) * 2.6, 3.1)))
    tilt = 0.06 * math.cos(angle - math.radians(160))
    rim = 0.9 + jag + tilt
    notch = min(1.0, 1.6 * max(0.0, 1 - angle_between(angle, NOTCH_ANGLE) / 0.75))
    return rim + (CRATER_FLOOR - 0.01 - rim) * notch


def core():
    """A lumpy, lopsided cone with a crater, as a closed mesh."""
    segments = 72
    outline = [(r * RADIUS, h) for r, h in PROFILE]
    # Over the rim and down into the crater.
    outline += [(CRATER_RADIUS * 1.2, 0.9), (CRATER_RADIUS, 0.8), (CRATER_RADIUS * 0.85, CRATER_FLOOR)]
    vertices, faces = [], []
    for i in range(segments):
        angle = i / segments * 2 * math.pi
        lump = 1 + 0.22 * noise.noise(Vector((math.cos(angle) * 1.4, math.sin(angle) * 1.4, 0.4)))
        lift = rim_height(angle) - 0.9
        for r, h in outline:
            rough = r * lump if r > CRATER_RADIUS * 1.2 else r
            height = h + lift * min(1.0, max(0.0, (h - 0.55) / 0.3))
            if r < CRATER_RADIUS * 0.5:
                height = h
            vertices.append((rough * math.cos(angle), rough * math.sin(angle), height))
    n = len(outline)
    for i in range(segments):
        j = (i + 1) % segments
        for k in range(n - 1):
            faces.append((i * n + k, j * n + k, j * n + k + 1, i * n + k + 1))
    faces.append(tuple(i * n for i in reversed(range(segments))))
    faces.append(tuple(i * n + n - 1 for i in range(segments)))
    mesh = bpy.data.meshes.new("core")
    mesh.from_pydata(vertices, [], faces)
    obj = bpy.data.objects.new("core", mesh)
    bpy.context.scene.collection.objects.link(obj)
    return obj


def scan(path):
    """The one mesh of a scanned rock, centred on the origin and 1 across at its widest."""
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=os.path.abspath(path))
    bpy.context.view_layer.update()
    obj = next(o for o in set(bpy.data.objects) - before if o.type == "MESH")
    mesh = obj.data
    mesh.transform(obj.matrix_world)
    obj.matrix_world = Matrix.Identity(4)
    points = np.empty(len(mesh.vertices) * 3, np.float32)
    mesh.vertices.foreach_get("co", points)
    points = points.reshape(-1, 3)
    low, high = points.min(axis=0), points.max(axis=0)
    mesh.vertices.foreach_set("co", ((points - (low + high) / 2) / (high - low).max()).ravel())
    mesh.update()
    bpy.data.objects.remove(obj)
    return mesh


def core_radius(height, angle):
    heights = [h for _, h in PROFILE]
    radius = float(np.interp(height, heights, [r for r, _ in PROFILE])) * RADIUS
    return radius * (1 + 0.22 * noise.noise(Vector((math.cos(angle) * 1.4, math.sin(angle) * 1.4, 0.4))))


def pile(rocks, random):
    """Boulders set into the core's flanks in rough courses, ledges over one another, and teeth on the rim."""
    placed = []

    def put(mesh, position, scale, turn):
        obj = bpy.data.objects.new("rock", mesh)
        obj.location = position
        obj.scale = scale
        obj.rotation_euler = turn
        bpy.context.scene.collection.objects.link(obj)
        placed.append(obj)

    def around(height, angle, out, size, squash, tip):
        reach = core_radius(height, angle) * out
        put(
            rocks[random.integers(len(rocks))],
            (reach * math.cos(angle), reach * math.sin(angle), height),
            (size * random.uniform(0.8, 1.25), size * random.uniform(0.8, 1.2), size * squash),
            Euler((random.uniform(-tip, tip), random.uniform(-tip, tip), angle + random.uniform(-0.7, 0.7))),
        )

    for height, count, size in ((0.04, 9, 0.34), (0.2, 7, 0.34), (0.37, 6, 0.3), (0.52, 6, 0.27), (0.64, 5, 0.22), (0.76, 5, 0.16)):
        start = random.uniform(0, 2 * math.pi)
        for i in range(count):
            angle = start + (i + random.uniform(-0.3, 0.3)) / count * 2 * math.pi
            if height > 0.45 and angle_between(angle, NOTCH_ANGLE) < 0.55:
                continue
            around(height + random.uniform(-0.05, 0.05), angle, random.uniform(0.75, 0.98), size, random.uniform(0.55, 0.95), 0.5)
    # A shoulder low on one side, so that the outline is nothing like a cone's.
    around(0.14, math.radians(196), 0.72, 0.4, 0.8, 0.8)
    around(0.32, math.radians(188), 0.8, 0.3, 0.9, 0.4)
    # Teeth of the rim.
    for i in range(11):
        angle = i / 11 * 2 * math.pi + random.uniform(-0.2, 0.2)
        if angle_between(angle, NOTCH_ANGLE) < 0.6:
            continue
        reach = CRATER_RADIUS * 1.55
        height = rim_height(angle) - 0.05
        put(
            rocks[random.integers(len(rocks))],
            (reach * math.cos(angle), reach * math.sin(angle), height),
            (0.13, 0.1, random.uniform(0.14, 0.24)),
            Euler((random.uniform(-0.3, 0.3), random.uniform(-0.3, 0.3), angle)),
        )
    return placed


def fuse(objects):
    """Joins `objects` and remeshes them into one watertight surface."""
    bpy.ops.object.select_all(action="DESELECT")
    for obj in objects:
        obj.data = obj.data.copy()
        obj.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]
    bpy.ops.object.join()
    obj = bpy.context.view_layer.objects.active
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    for name in ("custom_normal",):
        if name in obj.data.attributes:
            obj.data.attributes.remove(obj.data.attributes[name])
    obj.data.remesh_voxel_size = VOXEL
    bpy.ops.object.voxel_remesh()
    return obj


def positions_and_normals(mesh):
    positions = np.empty(len(mesh.vertices) * 3, np.float32)
    mesh.vertices.foreach_get("co", positions)
    normals = np.empty(len(mesh.vertices) * 3, np.float32)
    mesh.vertex_normals.foreach_get("vector", normals)
    return positions.reshape(-1, 3).copy(), normals.reshape(-1, 3).copy()


def clear_crater(positions):
    """Pushes whatever the boulders left in the crater's throat back out to its walls, levels its floor, and
    cuts the notch through the front of the rim down to it.
    """
    height = positions[:, 2]
    reach = np.hypot(positions[:, 0], positions[:, 1])
    angle = np.arctan2(positions[:, 1], positions[:, 0])
    off = np.abs((angle - NOTCH_ANGLE + math.pi) % (2 * math.pi) - math.pi)
    throat = CRATER_RADIUS * (0.85 + 0.25 * np.clip((height - CRATER_FLOOR) / (0.9 - CRATER_FLOOR), 0, 1))
    inside = (height > CRATER_FLOOR + 0.015) & (reach < throat) & (reach > 1e-4)
    positions[inside, :2] *= (throat[inside] / reach[inside])[:, None]
    floor = (np.abs(height - CRATER_FLOOR) <= 0.025) & (reach < CRATER_RADIUS)
    positions[floor, 2] = CRATER_FLOOR
    # The notch narrows downward, so that its sides are lit from below and seen.
    channel = (off < 0.3 + 1.6 * (height - CRATER_FLOOR)) & (height > CRATER_FLOOR) & (reach < 0.36)
    positions[channel, 2] = CRATER_FLOOR - 0.012 * np.clip((reach[channel] - CRATER_RADIUS) / 0.1, 0, 1)


def erode(obj):
    """Layers the rock into ledges that overhang, and pits it as lava rock is pitted."""
    positions, normals = positions_and_normals(obj.data)
    moved = positions.copy()
    for i, (position, normal) in enumerate(zip(positions, normals)):
        p = Vector(position.tolist())
        warp = noise.fractal(p * 3.1, 1.0, 2.0, 4)
        # Strata: each layer juts out and is undercut by the next below, which is cut back.
        layer = ((p.z + 0.07 * warp + 0.03 * p.x) / 0.085) % 1.0
        ledge = 0.032 * (layer**2 - 0.35) * (0.5 + noise.noise(p * 2.2 + Vector((5, 0, 0))))
        # Crevices: the thin valleys of a ridged noise.
        ridge = abs(noise.fractal(Vector((p.x * 7.0, p.y * 7.0, p.z * 3.0)), 0.8, 2.0, 3))
        crevice = -0.03 * max(0.0, 1 - ridge / 0.16) ** 2
        lumps = 0.015 * noise.fractal(p * 9.0, 0.9, 2.0, 4)
        distances = noise.voronoi(p * 34.0)[0]
        pit = -0.011 * max(0.0, 1 - distances[0] / 0.55) * max(0.0, noise.noise(p * 8.0) + 0.45)
        flat = Vector((normal[0], normal[1], 0))
        moved[i] += np.array(flat * ledge + Vector(normal.tolist()) * (crevice + lumps + pit), np.float32)
    clear_crater(moved)
    # The whole leans, as a heap built by one-sided flows does.
    moved[:, 0] -= LEAN * np.clip(moved[:, 2], 0, 1) ** 1.6
    obj.data.vertices.foreach_set("co", moved.ravel())
    obj.data.update()


def fit(obj):
    """Cuts the foot off flat and scales the whole to 1 high and within `RADIUS`."""
    positions, _ = positions_and_normals(obj.data)
    top = positions[:, 2].max()
    positions[:, 2] = np.maximum(positions[:, 2], 0) / top
    reach = np.hypot(positions[:, 0], positions[:, 1])
    limit = RADIUS * 0.99
    # Only what comes near the limit is drawn in, smoothly.
    knee = limit * 0.85
    over = reach > knee
    squeezed = knee + (limit - knee) * np.tanh((reach[over] - knee) / (limit - knee))
    positions[over, :2] *= (squeezed / reach[over])[:, None]
    obj.data.vertices.foreach_set("co", positions.ravel())
    obj.data.update()


def paint_glow(obj):
    """A vertex attribute `_GLOW`: the heat of the lava itself, on the crater's floor and fading up its walls (x),
    and the light the lava throws on the rock that faces it (y). The mesh's front is the notch's.
    """
    positions, normals = positions_and_normals(obj.data)
    height = positions[:, 2]
    # From the leaning axis.
    centred = positions[:, 0] + LEAN * np.clip(height, 0, 1) ** 1.6
    reach = np.hypot(centred, positions[:, 1])
    angle = np.arctan2(positions[:, 1], centred)
    in_crater = (reach < CRATER_RADIUS * 1.15) & (height > CRATER_FLOOR - 0.06)
    heat = np.where(in_crater, np.clip(1 - (height - CRATER_FLOOR - 0.005) / 0.13, 0, 1), 0)
    # The lip of the notch, where the pool spills a little.
    off = np.abs((angle - NOTCH_ANGLE + math.pi) % (2 * math.pi) - math.pi)
    spill = (off < 0.3) & (np.abs(height - CRATER_FLOOR + 0.006) < 0.03) & (reach < 0.3)
    heat = np.maximum(heat, np.where(spill, np.clip(1 - (reach - CRATER_RADIUS) / 0.15, 0, 1), 0))

    tree = BVHTree.FromObject(obj, bpy.context.evaluated_depsgraph_get())
    lean = LEAN * CRATER_FLOOR**1.6
    pool = [Vector((-lean, 0, CRATER_FLOOR + 0.04))]
    pool += [Vector((-lean + 0.08 * math.cos(a), 0.08 * math.sin(a), CRATER_FLOOR + 0.03)) for a in (0.4, 2.5, 4.6)]
    bounce = np.zeros(len(positions), np.float32)
    for i, (position, normal) in enumerate(zip(positions, normals)):
        p, n = Vector(position.tolist()), Vector(normal.tolist())
        for source in pool:
            toward = source - p
            distance = toward.length
            facing = n.dot(toward.normalized())
            if facing <= 0 or distance > 0.4:
                continue
            if tree.ray_cast(p + n * 0.006, toward.normalized(), max(distance - 0.012, 0.001))[0] is None:
                bounce[i] += facing / (1 + (distance / 0.09) ** 2) / len(pool)
    if heat.max() < 0.9 or bounce.max() < 0.1:
        raise RuntimeError(f"no lava in the crater: heat {heat.max():.2f}, bounce {bounce.max():.2f}")
    values = np.zeros((len(positions), 3), np.float32)
    values[:, 0] = heat
    values[:, 1] = np.clip(bounce * 1.6, 0, 1)
    obj.data.attributes.new("_GLOW", "FLOAT_VECTOR", "POINT").data.foreach_set("vector", values.ravel())


def rock_material(folder):
    """Dark lava rock, coloured and grained by the scanned cracked boulder, rusted in layers, pale on its
    edges and green in its damp hollows.
    """
    material = bpy.data.materials.new("lava_rock")
    tree = material.node_tree
    nodes, link = tree.nodes, tree.links.new
    principled = next(n for n in nodes if n.type == "BSDF_PRINCIPLED")
    coords = nodes.new("ShaderNodeNewGeometry").outputs["Position"]

    def mapped(scale):
        mapping = nodes.new("ShaderNodeMapping")
        mapping.inputs["Scale"].default_value = (scale,) * 3
        link(coords, mapping.inputs["Vector"])
        return mapping.outputs["Vector"]

    def box(name, scale, colour_space):
        node = nodes.new("ShaderNodeTexImage")
        node.image = bpy.data.images.load(os.path.join(folder, f"rock_boulder_cracked_{name}_2k.jpg"))
        node.image.colorspace_settings.name = colour_space
        node.projection = "BOX"
        node.projection_blend = 0.35
        link(mapped(scale), node.inputs["Vector"])
        return node.outputs["Color"]

    def noise_of(scale):
        node = nodes.new("ShaderNodeTexNoise")
        node.inputs["Scale"].default_value = scale
        node.inputs["Detail"].default_value = 6
        node.inputs["Roughness"].default_value = 0.65
        link(coords, node.inputs["Vector"])
        return node.outputs["Fac"]

    def ramp(value, low, high):
        node = nodes.new("ShaderNodeMapRange")
        node.interpolation_type = "SMOOTHSTEP"
        node.inputs["From Min"].default_value = low
        node.inputs["From Max"].default_value = high
        link(value, node.inputs["Value"])
        return node.outputs["Result"]

    def mix(factor, a, b, kind="MIX"):
        node = nodes.new("ShaderNodeMix")
        node.data_type = "RGBA"
        node.blend_type = kind
        for socket, value in ((node.inputs[0], factor), (node.inputs[6], a), (node.inputs[7], b)):
            if isinstance(value, bpy.types.NodeSocket):
                link(value, socket)
            elif socket.type == "RGBA":
                socket.default_value = (*value, 1)
            else:
                socket.default_value = value
        return node.outputs[2]

    def times(a, b):
        node = nodes.new("ShaderNodeMath")
        node.operation = "MULTIPLY"
        link(a, node.inputs[0])
        if isinstance(b, (int, float)):
            node.inputs[1].default_value = b
        else:
            link(b, node.inputs[1])
        return node.outputs[0]

    grain = nodes.new("ShaderNodeRGBToBW")
    link(box("diff", 2.3, "sRGB"), grain.inputs["Color"])
    # The boulder's linear brightness runs from about 0.1 in its cracks to 0.45.
    tone = ramp(grain.outputs["Val"], 0.08, 0.5)
    colour = mix(tone, (0.02, 0.018, 0.018), (0.25, 0.2, 0.17))
    colour = mix(times(ramp(noise_of(4.5), 0.48, 0.66), 0.85), colour, mix(tone, (0.075, 0.03, 0.018), (0.33, 0.15, 0.078)))
    colour = mix(times(ramp(noise_of(7.5), 0.55, 0.72), 0.7), colour, mix(tone, (0.075, 0.078, 0.084), (0.29, 0.29, 0.28)))

    occlusion = nodes.new("ShaderNodeAmbientOcclusion")
    occlusion.inputs["Distance"].default_value = 0.05
    occlusion.samples = 16
    # Algae in the damp hollows and here and there on the lower ledges.
    damp = times(ramp(occlusion.outputs["AO"], 0.95, 0.6), ramp(noise_of(6.0), 0.46, 0.62))
    colour = mix(damp, colour, mix(noise_of(60.0), (0.018, 0.03, 0.006), (0.09, 0.12, 0.025)))
    link(colour, principled.inputs["Base Color"])

    bump = nodes.new("ShaderNodeBump")
    bump.inputs["Distance"].default_value = 0.02
    bump.inputs["Strength"].default_value = 0.8
    link(box("disp", 2.3, "Non-Color"), bump.inputs["Height"])
    fine = nodes.new("ShaderNodeBump")
    fine.inputs["Distance"].default_value = 0.006
    link(noise_of(75.0), fine.inputs["Height"])
    link(bump.outputs["Normal"], fine.inputs["Normal"])
    link(fine.outputs["Normal"], principled.inputs["Normal"])
    return material


def sculpt(source):
    """The volcano in full detail."""
    random = np.random.default_rng(SEED)
    bpy.data.batch_remove(list(bpy.data.objects))
    boulder = scan(os.path.join(source, "namaqualand_boulder_03", "namaqualand_boulder_03_4k.gltf"))
    moon = scan(os.path.join(source, "moon_rock_05", "moon_rock_05_2k.gltf"))
    high = fuse([core()] + pile([boulder, moon, moon], random))
    erode(high)
    # Once more, to take up the folds that erosion leaves.
    high.data.remesh_voxel_size = VOXEL
    bpy.ops.object.voxel_remesh()
    fit(high)
    high.data.shade_smooth()
    high.name = "high"
    print("high triangles", common.triangle_count(high))
    return high


def main():
    source = sys.argv[sys.argv.index("--") + 1]
    high = sculpt(source)

    low = common.duplicate(high, "volcano")
    common.decimate_to(low, TRIANGLES)
    high.data.materials.clear()
    high.data.materials.append(rock_material(os.path.join(source, "rock_boulder_cracked")))
    out = "assets-src/volcano/build"
    common.bake_to(high, low, SIZE, out)

    base = textures.load(os.path.join(out, "basecolor.png"), colour=True)
    normal = textures.renormalise(textures.load(os.path.join(out, "normal.png"), NORMAL_SIZE))
    occlusion = textures.load(os.path.join(out, "ao.png"), DATA_SIZE)[..., 0]
    roughness = np.full_like(occlusion, 0.75)
    images = (
        textures.image("volcano_basecolor", base, colour=True),
        textures.image("volcano_normal", normal),
        textures.image("volcano_data", np.stack((occlusion, roughness, np.zeros_like(occlusion)), axis=-1)),
    )
    low.data.materials.clear()
    low.data.materials.append(textures.material("volcano", *images))
    paint_glow(low)
    common.export_glb([low], f"{out}/volcano.glb", export_image_format="AUTO", export_attributes=True)
    positions, _ = positions_and_normals(low.data)
    print(
        "low triangles", common.triangle_count(low),
        "height", positions[:, 2].max(), "reach", np.hypot(positions[:, 0], positions[:, 1]).max() / RADIUS,
    )


if __name__ == "__main__":
    main()
