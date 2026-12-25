"""Prepares the reef from the Smithsonian coral scans, as `public/assets/reef.glb` once packed.

    blender -b --factory-startup --python-exit-code 1 -P tools/blender/corals.py -- <scans dir> [model ...]
    tools/pack-assets.sh assets-src/reef/reef.glb public/assets/reef.glb

Each model is cut from its museum block, stood on its natural base (the origin, +z up here, +y in the game)
and scaled so that it reaches 1 from its axis. Its textures:

- "paint": not a colour but what `coralMaterial.ts` colours it from: red the scan's own shading (0.5 is its
  middle), green how open a point is to its near surroundings (dark in valleys and pores), blue the same at
  large. The values are stored sRGB encoded, so the shader reads them back unchanged.
- a normal map of the full scan, except on the fan, which is a flat card with alpha.

Vertex colour: red marks growing tips, green how thin and soft a part is, blue the height up the model.
The clam's mantle is modelled here; its vertex colour holds (along, across) over the gape instead.

Without names every model is prepared and combined; with names only those are done, `combine` being one of
them. Blender's baker now and then hangs, so `tools/blender/build-reef.py` runs one name per process under a
watchdog, and is the way to rebuild the reef.
"""

import heapq
import math
import os
import sys

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector, noise
from mathutils.bvhtree import BVHTree
from mathutils.kdtree import KDTree

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common  # noqa: E402

OUT = os.path.abspath("assets-src/reef")

# Per model: the scan, the share of its height that is museum block, the triangles of the low mesh, the size of
# its textures, whether it has growing tips, how many times it is smoothed before it is thinned out, and whether
# its relief is too deep for the usual bake rays. `turn` (degrees about x, y, z) stands a scan up.
MODELS = {
    "bush": dict(scan="seriatopora_hystrix", cut=0.215, triangles=4000, size=512, tips=True, smooth=1),
    "staghorn": dict(scan="acropora_valenciennesi", cut=0.0, triangles=2400, size=512, tips=True, smooth=2),
    "table": dict(scan="madrepora_cytherea", cut=0.175, triangles=5500, size=1024, tips=True, smooth=2),
    "brain": dict(scan="diploria_labyrinthiformis", cut=0.0, triangles=2200, size=1024, tips=False, smooth=30, deep=True),
    "star": dict(scan="goniastrea_favulus", cut=0.0, triangles=1500, size=512, tips=False, smooth=25, deep=True),
    "cauliflower": dict(scan="pocillopora_grandis", cut=0.0, triangles=2400, size=512, tips=True, smooth=8),
    "finger": dict(scan="manopora_digitata", cut=0.29, triangles=1200, size=512, tips=True, smooth=4),
    "leaf": dict(scan="leptoseris_gardineri", cut=0.0, triangles=2000, size=512, tips=True, smooth=2),
    "lobe": dict(scan="porites_lobata", cut=0.0, triangles=1400, size=512, tips=False, smooth=10, deep=True),
    "rubble": dict(scan="porites_lobata", cut=0.0, triangles=60, size=256, tips=False, smooth=20, deep=True),
}
FAN = dict(scan="stylaster_sanguineus", columns=16, rows=26, size=1024)
CLAM = dict(scan="tridacna_squamosa", smooth=3, triangles=1600, size=512, open_degrees=9)

# Lengths below are in the normalised model, which reaches 1 from its axis.
# How far the short-range occlusion looks, which is what tells a valley from a ridge.
CAVITY_REACH = 0.09
# A part whose two sides are this close is thin, and one this far apart is solid.
THIN_NEAR, THIN_FAR = 0.035, 0.16
# A tip is the point farthest from the base (along the surface) within this distance, and colours this far.
TIP_SPACING, TIP_REACH = 0.16, 0.24
# Cycles leaves the rest of the machine to others, and hangs less often.
BAKE_THREADS = 4
# Maps are baked at up to this size and averaged down to their own where that is smaller.
BAKE_SIZE = 1024
# The base rocks: one scanned stone each, roughened into porous live rock before it is baked.
ROCK_SET = "rock_moss_set_01"
ROCKS = {
    "rock_a": dict(stone="rock_moss_set_01_rock03", triangles=1300),
    "rock_b": dict(stone="rock_moss_set_01_rock04", triangles=1000),
    "rock_c": dict(stone="rock_moss_set_01_rock02", triangles=1000),
}
ROCK_TEXTURE_SIZE = 512
# The top this share of a stone's height is pressed down to a third, so that no rock ends in a point.
ROCK_CROWN = 0.25
# Ledges: how many terraces the height is drawn toward, and how far.
ROCK_LEDGES, ROCK_LEDGE_DEPTH = 4, 0.45
# Holes: how many per unit of the normalised stone, the share of the noise that opens one, and how deep.
ROCK_HOLES, ROCK_HOLE_FROM, ROCK_HOLE_DEPTH = 3.5, 0.2, 0.45
# Knobs: (size, depth) of a layer of noise over the whole stone.
ROCK_LUMPS = (0.35, 0.3)
# Loose pieces with less than this share of the triangles are scan noise or slivers of the block.
LOOSE_SHARE = 0.01


def main():
    args = sys.argv[sys.argv.index("--") + 1:]
    scans, names = args[0], args[1:] or [*MODELS, *ROCKS, "fan", "clam", "combine"]
    os.makedirs(OUT, exist_ok=True)
    # The maps are averaged down from twice their size, which smooths out what fewer samples leave.
    common.AO_SAMPLES = 24
    common.COLOUR_SAMPLES = common.NORMAL_SAMPLES = 4
    for name in names:
        print(f"REEF {name}")
        if name == "fan":
            prepare_fan(scans)
        elif name == "clam":
            prepare_clam(scans)
        elif name in ROCKS:
            prepare_rock(scans, name, ROCKS[name])
        elif name == "combine":
            combine()
        else:
            prepare(name, scans, MODELS[name])


def scan_path(scans, config):
    return os.path.join(scans, f"{config['scan']}.glb")


def import_high(scans, config):
    """The cleaned scan, cut from its block, standing on the origin and reaching 1 from its axis."""
    high = common.import_clean(scan_path(scans, config))
    if config.get("cut"):
        cut_base(high, config["cut"])
    drop_loose(high)
    if "turn" in config:
        for axis, degrees in zip("XYZ", config["turn"]):
            high.data.transform(Matrix.Rotation(math.radians(degrees), 4, axis))
    stand(high)
    return high


def cut_base(obj, share):
    """Removes everything in the lowest `share` of the height, which is the museum block."""
    lo = min(v.co.z for v in obj.data.vertices)
    hi = max(v.co.z for v in obj.data.vertices)
    edit = bmesh.new()
    edit.from_mesh(obj.data)
    bmesh.ops.bisect_plane(
        edit,
        geom=[*edit.verts, *edit.edges, *edit.faces],
        plane_co=(0, 0, lo + share * (hi - lo)),
        plane_no=(0, 0, 1),
        clear_inner=True,
    )
    edit.to_mesh(obj.data)
    edit.free()


def drop_loose(obj):
    edit = bmesh.new()
    edit.from_mesh(obj.data)
    edit.faces.ensure_lookup_table()
    seen, islands = set(), []
    for face in edit.faces:
        if face in seen:
            continue
        island, stack = [], [face]
        seen.add(face)
        while stack:
            current = stack.pop()
            island.append(current)
            for edge in current.edges:
                for other in edge.link_faces:
                    if other not in seen:
                        seen.add(other)
                        stack.append(other)
        islands.append(island)
    total = len(edit.faces)
    loose = [face for island in islands if len(island) < total * LOOSE_SHARE for face in island]
    print(f"REEF   {obj.name}: {len(islands)} pieces, dropping {len(loose)} of {total} faces")
    if len(loose) > total * 0.4:
        raise RuntimeError(f"{obj.name}: {len(loose)} of {total} faces are in small pieces")
    bmesh.ops.delete(edit, geom=loose, context="FACES")
    edit.to_mesh(obj.data)
    edit.free()


def positions(mesh):
    co = np.empty(len(mesh.vertices) * 3, np.float32)
    mesh.vertices.foreach_get("co", co)
    return co.reshape(-1, 3)


def stand(obj):
    """Puts the origin at the middle of the base and scales the model to reach 1 from the upright axis."""
    co = positions(obj.data)
    lo, hi = co[:, 2].min(), co[:, 2].max()
    base = co[co[:, 2] < lo + 0.12 * (hi - lo)]
    everywhere = (co.min(axis=0) + co.max(axis=0)) / 2
    # Between the foot and the middle of the whole, so that a leaning coral does not stick far out to one side.
    axis = (base.mean(axis=0) + everywhere) / 2
    radius = np.hypot(co[:, 0] - axis[0], co[:, 1] - axis[1]).max()
    obj.data.transform(Matrix.Scale(1 / radius, 4) @ Matrix.Translation((-float(axis[0]), -float(axis[1]), -float(lo))))


def low_copy(high, name, config):
    """A copy of `high` with few triangles. Its fine relief is smoothed away first: thinned out as it is, the
    surface crumples into facets that no normal map hides. The relief comes back from the bake."""
    low = common.duplicate(high, name)
    low.data.name = name
    common._select([low], active=low)
    modifier = low.modifiers.new("smooth", "SMOOTH")
    modifier.factor, modifier.iterations = 0.6, config["smooth"]
    bpy.ops.object.modifier_apply(modifier=modifier.name)
    common.decimate_to(low, config["triangles"])
    low.data.shade_smooth()
    return low


def bake_maps(name, high, low, size):
    """Bakes the normal and the paint map of `high` onto `low`, averaged down from a larger bake if small."""
    render = bpy.context.scene.render
    render.threads_mode, render.threads = "FIXED", BAKE_THREADS
    work = os.path.join(OUT, name)
    over = max(1, BAKE_SIZE // size)
    common.bake_to(high, low, size * over, work)
    bake_cavity(high, low, size * over, work)
    colour = read_image(os.path.join(work, "basecolor.png"))
    cavity = read_image(os.path.join(work, "cavity.png"))[..., 0]
    occlusion = read_image(os.path.join(work, "ao.png"))[..., 0]
    normal = read_image(os.path.join(work, "normal.png"))

    lum = colour[..., :3] @ np.array([0.2126, 0.7152, 0.0722], np.float32)
    middle = np.median(lum[lum > 0.02])
    paint = np.ones((*lum.shape, 4), np.float32)
    paint[..., 0] = np.clip(lum / (2 * middle), 0, 1)
    paint[..., 1] = cavity
    paint[..., 2] = occlusion
    if over > 1:
        paint, normal = shrink(paint, over), shrink(normal, over)
    paint[..., :3] = to_srgb(paint[..., :3])
    paint_image = write_image(os.path.join(work, "paint.png"), paint, "sRGB", f"{name}_paint")
    normal_image = write_image(os.path.join(work, "normal_small.png"), normal, "Non-Color", f"{name}_normal")
    return paint_image, normal_image


def bake_cavity(high, low, size, out_dir):
    """Short-range ambient occlusion of `high`, by an occlusion shader baked as emission."""
    material = bpy.data.materials.new("cavity")
    tree = material.node_tree
    occlusion = tree.nodes.new("ShaderNodeAmbientOcclusion")
    occlusion.inputs["Distance"].default_value = CAVITY_REACH
    occlusion.only_local = True
    emission = tree.nodes.new("ShaderNodeEmission")
    tree.links.new(occlusion.outputs["AO"], emission.inputs["Color"])
    output = next(n for n in tree.nodes if n.type == "OUTPUT_MATERIAL")
    tree.links.new(emission.outputs["Emission"], output.inputs["Surface"])
    high.data.materials.clear()
    high.data.materials.append(material)

    target = low.data.materials[0]
    node = target.node_tree.nodes.new("ShaderNodeTexImage")
    image = bpy.data.images.new("cavity", size, size, alpha=False)
    image.colorspace_settings.name = "Non-Color"
    node.image = image
    target.node_tree.nodes.active = node
    for visibility in common.RAY_VISIBILITY:
        setattr(low, visibility, False)
    bpy.context.scene.cycles.samples = 32
    common._select([high, low], active=low)
    reach = max(high.dimensions)
    bpy.ops.object.bake(
        type="EMIT",
        use_selected_to_active=True,
        cage_extrusion=reach * common.BAKE_EXTRUSION,
        max_ray_distance=reach * common.BAKE_MAX_RAY_DISTANCE,
        margin=size // 64,
    )
    for visibility in common.RAY_VISIBILITY:
        setattr(low, visibility, True)
    image.filepath_raw = os.path.join(out_dir, "cavity.png")
    image.file_format = "PNG"
    image.save()


def read_image(path):
    image = bpy.data.images.load(path, check_existing=False)
    image.colorspace_settings.name = "Non-Color"
    width, height = image.size
    pixels = np.empty(width * height * 4, np.float32)
    image.pixels.foreach_get(pixels)
    bpy.data.images.remove(image)
    return pixels.reshape(height, width, 4)


def write_image(path, pixels, colour_space, name):
    height, width = pixels.shape[:2]
    image = bpy.data.images.new(name, width, height, alpha=True)
    image.colorspace_settings.name = colour_space
    image.pixels.foreach_set(np.ascontiguousarray(pixels, np.float32).ravel())
    image.filepath_raw = path
    image.file_format = "PNG"
    image.save()
    return image


def shrink(pixels, by):
    height, width = pixels.shape[:2]
    return pixels.reshape(height // by, by, width // by, by, 4).mean(axis=(1, 3))


def to_srgb(value):
    return np.where(value <= 0.0031308, value * 12.92, 1.055 * np.power(np.maximum(value, 0), 1 / 2.4) - 0.055)


def tip_mask(obj):
    """1 at the growing ends, falling to 0 within `TIP_REACH` of them."""
    mesh = obj.data
    co = positions(mesh)
    edges = [[] for _ in range(len(co))]
    for edge in mesh.edges:
        a, b = edge.vertices
        length = float(np.linalg.norm(co[a] - co[b]))
        edges[a].append((b, length))
        edges[b].append((a, length))
    distance = np.full(len(co), np.inf)
    floor = co[:, 2].min() + 0.08 * np.ptp(co[:, 2])
    queue = [(0.0, i) for i in np.nonzero(co[:, 2] <= floor)[0]]
    for _, i in queue:
        distance[i] = 0
    heapq.heapify(queue)
    while queue:
        d, i = heapq.heappop(queue)
        if d > distance[i]:
            continue
        for j, length in edges[i]:
            if d + length < distance[j]:
                distance[j] = d + length
                heapq.heappush(queue, (d + length, j))
    # Pieces that do not touch the base are measured by their height instead.
    distance = np.where(np.isfinite(distance), distance, co[:, 2])

    tree = KDTree(len(co))
    for i, point in enumerate(co):
        tree.insert(point, i)
    tree.balance()
    far = np.quantile(distance, 0.35)
    ends = [
        i
        for i, point in enumerate(co)
        if distance[i] > far and all(distance[j] <= distance[i] for _, j, _ in tree.find_range(point, TIP_SPACING))
    ]
    mask = np.zeros(len(co))
    for i in ends:
        for _, j, away in tree.find_range(co[i], TIP_REACH):
            mask[j] = max(mask[j], 1 - away / TIP_REACH)
    print(f"REEF   {obj.name}: {len(ends)} tips")
    return mask


def thinness(obj, tree):
    """How thin the scan is under each vertex: a ray goes in and looks for the other side."""
    result = np.zeros(len(obj.data.vertices))
    normals = [n.vector.copy() for n in obj.data.vertex_normals]
    for i, vertex in enumerate(obj.data.vertices):
        inward = -normals[i]
        hit = tree.ray_cast(vertex.co + inward * 0.012, inward, THIN_FAR)
        away = hit[3] + 0.012 if hit[0] is not None else THIN_FAR
        result[i] = np.clip((THIN_FAR - away) / (THIN_FAR - THIN_NEAR), 0, 1)
    return result


def set_vertex_colour(obj, red, green, blue):
    mesh = obj.data
    while mesh.color_attributes:
        mesh.color_attributes.remove(mesh.color_attributes[0])
    layer = mesh.color_attributes.new("Col", "FLOAT_COLOR", "POINT")
    values = np.ones((len(mesh.vertices), 4), np.float32)
    values[:, 0], values[:, 1], values[:, 2] = red, green, blue
    layer.data.foreach_set("color", values.ravel())
    mesh.color_attributes.active_color = layer


def material_for(obj, name, paint, normal=None, cut_out=False):
    material = bpy.data.materials.new(name)
    tree = material.node_tree
    principled = common._principled(material)
    texture = tree.nodes.new("ShaderNodeTexImage")
    texture.image = paint
    tree.links.new(texture.outputs["Color"], principled.inputs["Base Color"])
    if cut_out:
        # The exporter and the packer drop a texture's alpha unless the material cuts it out, which the exporter
        # reads from this pair of nodes.
        cut = tree.nodes.new("ShaderNodeMath")
        cut.operation = "GREATER_THAN"
        cut.inputs[1].default_value = 0.3
        tree.links.new(texture.outputs["Alpha"], cut.inputs[0])
        tree.links.new(cut.outputs["Value"], principled.inputs["Alpha"])
    if normal:
        source = tree.nodes.new("ShaderNodeTexImage")
        source.image = normal
        normal_map = tree.nodes.new("ShaderNodeNormalMap")
        tree.links.new(source.outputs["Color"], normal_map.inputs["Color"])
        tree.links.new(normal_map.outputs["Normal"], principled.inputs["Normal"])
    obj.data.materials.clear()
    obj.data.materials.append(material)


def export_model(name, objects):
    common.export_glb(
        objects,
        os.path.join(OUT, f"{name}.glb"),
        export_vertex_color="ACTIVE",
        export_all_vertex_colors=False,
        export_active_vertex_color_when_no_material=True,
    )


def height_share(obj):
    co = positions(obj.data)
    return np.clip(co[:, 2] / co[:, 2].max(), 0, 1)


def prepare(name, scans, config):
    high = import_high(scans, config)
    low = low_copy(high, name, config)
    if config.get("deep"):
        common.BAKE_EXTRUSION, common.BAKE_MAX_RAY_DISTANCE = 0.035, 0.07
    paint, normal = bake_maps(name, high, low, config["size"])
    tree = BVHTree.FromObject(high, bpy.context.evaluated_depsgraph_get())
    tips = tip_mask(low) if config["tips"] else 0
    set_vertex_colour(low, tips, thinness(low, tree), height_share(low))
    material_for(low, name, paint, normal)
    export_model(name, [low])
    size = np.ptp(positions(low.data), axis=0)
    print(f"REEF   {name}: {common.triangle_count(low)} triangles, size {size.round(3)}, height {height_share(low).max()}")


def prepare_rock(scans, name, config):
    """A scanned stone with lumps and pits pushed into it, which its own scan is too smooth to have."""
    # The stones are Poly Haven's, which lie beside the coral scans.
    path = os.path.join(scans, "..", "polyhaven", ROCK_SET, f"{ROCK_SET}_2k.gltf")
    high = common.import_clean(path, only=config["stone"])
    stand(high)
    common._select([high], active=high)
    subdivide = high.modifiers.new("subdivide", "SUBSURF")
    subdivide.subdivision_type = "SIMPLE"
    subdivide.levels = 3
    bpy.ops.object.modifier_apply(modifier=subdivide.name)
    texture = bpy.data.textures.new("lumps", "CLOUDS")
    texture.noise_scale = ROCK_LUMPS[0]
    displace = high.modifiers.new("lumps", "DISPLACE")
    displace.texture = texture
    displace.strength, displace.mid_level = ROCK_LUMPS[1], 0.5
    bpy.ops.object.modifier_apply(modifier=displace.name)
    weather_rock(high)
    stand(high)
    low = low_copy(high, name, dict(smooth=2, triangles=config["triangles"]))
    common.BAKE_EXTRUSION, common.BAKE_MAX_RAY_DISTANCE = 0.035, 0.07
    paint, normal = bake_maps(name, high, low, ROCK_TEXTURE_SIZE)
    set_vertex_colour(low, 0.0, 0.0, height_share(low))
    material_for(low, name, paint, normal)
    export_model(name, [low])
    print(f"REEF   {name}: {common.triangle_count(low)} triangles, height {positions(low.data)[:, 2].max():.3f}")


def weather_rock(obj):
    """Presses the crown of a stone flat, draws it into ledges and eats holes into it, as reef rock is."""
    mesh = obj.data
    normals = [n.vector.copy() for n in mesh.vertex_normals]
    top = max(v.co.z for v in mesh.vertices)
    crown = top * (1 - ROCK_CROWN)
    for vertex, normal in zip(mesh.vertices, normals):
        hole = noise.noise(vertex.co * ROCK_HOLES)
        if hole > ROCK_HOLE_FROM:
            vertex.co -= normal * min(1, (hole - ROCK_HOLE_FROM) / 0.3) * ROCK_HOLE_DEPTH * 0.6
        z = min(vertex.co.z, crown) + max(vertex.co.z - crown, 0) / 2
        step = top / ROCK_LEDGES
        # The terraces wander, so that they do not ring the stone like contour lines.
        wander = noise.noise(vertex.co * 1.7) * step
        terrace = math.floor((z + wander) / step + 0.5) * step - wander
        vertex.co.z = z + (terrace - z) * ROCK_LEDGE_DEPTH


def prepare_fan(scans):
    """The red fan is nearly flat lace, far too fine to decimate: a bent card with the fan cut out of it."""
    high = common.import_clean(scan_path(scans, FAN))
    stand(high)
    co = positions(high.data)
    x0, x1 = co[:, 0].min(), co[:, 0].max()
    height = co[:, 2].max()
    size = FAN["size"]
    width_px = int(size * (x1 - x0) / height) // 4 * 4
    picture = render_front(high, x0, x1, height, width_px * 2, size * 2)
    alpha = picture[..., 3]
    lum = picture[..., :3] @ np.array([0.2126, 0.7152, 0.0722], np.float32)
    covered = alpha > 0.5
    middle = np.median(lum[covered])
    # Colour spread into the gaps, so that mipmaps at the edge of the lace do not take on a dark rim.
    shade = np.where(covered, np.clip(lum / (2 * middle), 0, 1), 0.5)
    paint = np.ones((size * 2, width_px * 2, 4), np.float32)
    paint[..., 0] = shade
    paint[..., 3] = alpha
    paint = shrink(paint, 2)
    paint[..., :3] = to_srgb(paint[..., :3])
    paint_image = write_image(os.path.join(OUT, "fan_paint.png"), paint, "sRGB", "fan_paint")

    columns, rows = FAN["columns"], FAN["rows"]
    # How far back the fan lies at each corner of the grid: the mean of the scan near it, then smoothed.
    depth = np.full((rows + 1, columns + 1), np.nan)
    cell_x, cell_z = (x1 - x0) / columns, height / rows
    for r in range(rows + 1):
        for c in range(columns + 1):
            near = (np.abs(co[:, 0] - x0 - c * cell_x) < cell_x) & (np.abs(co[:, 2] - r * cell_z) < cell_z)
            if near.any():
                depth[r, c] = co[near, 1].mean()
    for _ in range(40):
        padded = np.pad(depth, 1, mode="edge")
        around = np.stack([padded[:-2, 1:-1], padded[2:, 1:-1], padded[1:-1, :-2], padded[1:-1, 2:]])
        known = ~np.isnan(around)
        mean = np.where(known.any(axis=0), np.nansum(around, axis=0) / np.maximum(known.sum(axis=0), 1), np.nan)
        depth = np.where(np.isnan(depth), mean, (depth + mean) / 2)

    cover = halve_alpha(alpha)
    vertices, faces, uvs = [], [], []
    index = {}

    def vertex(r, c):
        if (r, c) not in index:
            index[r, c] = len(vertices)
            vertices.append((x0 + c * cell_x, float(depth[r, c]), r * cell_z))
        return index[r, c]

    px_w, px_h = cover.shape[1] / columns, cover.shape[0] / rows
    for r in range(rows):
        for c in range(columns):
            cell = cover[int(r * px_h) : int((r + 1) * px_h), int(c * px_w) : int((c + 1) * px_w)]
            if cell.max() < 0.3:
                continue
            corners = [(r, c), (r, c + 1), (r + 1, c + 1), (r + 1, c)]
            faces.append([vertex(*corner) for corner in corners])
            uvs.extend((cc / columns, rr / rows) for rr, cc in corners)

    mesh = bpy.data.meshes.new("fan")
    mesh.from_pydata(vertices, [], faces)
    layer = mesh.uv_layers.new(name="UVMap")
    layer.data.foreach_set("uv", np.array(uvs, np.float32).ravel())
    mesh.shade_smooth()
    fan = bpy.data.objects.new("fan", mesh)
    bpy.context.scene.collection.objects.link(fan)
    bpy.data.objects.remove(high)
    up = height_share(fan)
    set_vertex_colour(fan, np.clip((up - 0.55) / 0.45, 0, 1), 1.0, up)
    material_for(fan, "fan", paint_image, cut_out=True)
    export_model("fan", [fan])
    print(f"REEF   fan: {len(faces) * 2} triangles, {width_px} x {size}, height {height / 1:.3f}")


def halve_alpha(alpha):
    height, width = alpha.shape
    return alpha.reshape(height // 2, 2, width // 2, 2).mean(axis=(1, 3))


def render_front(obj, x0, x1, height, width_px, height_px):
    """An unlit, straight-on picture of `obj` from -y in its own colours, with alpha where it is not."""
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_WORKBENCH"
    scene.display.shading.light = "FLAT"
    scene.display.shading.color_type = "TEXTURE"
    scene.display.render_aa = "16"
    scene.render.film_transparent = True
    scene.view_settings.view_transform = "Standard"
    scene.render.resolution_x, scene.render.resolution_y = width_px, height_px
    camera = bpy.data.cameras.new("front")
    camera.type = "ORTHO"
    camera.ortho_scale = max(x1 - x0, height)
    camera.sensor_fit = "VERTICAL" if height_px >= width_px else "HORIZONTAL"
    holder = bpy.data.objects.new("front", camera)
    scene.collection.objects.link(holder)
    holder.location = ((x0 + x1) / 2, -10, height / 2)
    holder.rotation_euler = (math.pi / 2, 0, 0)
    scene.camera = holder
    scene.render.filepath = os.path.join(OUT, "fan_front.png")
    bpy.ops.render.render(write_still=True)
    # Saved as straight alpha; read back without a colour transform, then taken to linear.
    picture = read_image(scene.render.filepath)
    picture[..., :3] = np.where(
        picture[..., :3] <= 0.04045, picture[..., :3] / 12.92, ((picture[..., :3] + 0.055) / 1.055) ** 2.4
    )
    bpy.data.objects.remove(holder)
    return picture


def prepare_clam(scans):
    """One scanned valve twice, mirrored and hinged at the bottom, with a soft mantle modelled over the gape."""
    valve = common.import_clean(scan_path(scans, CLAM))
    # The scan lies ribs up with the hinge toward -y: stand it on the hinge, ribs toward the viewer (-y).
    valve.data.transform(Matrix.Rotation(math.radians(90), 4, "X"))
    co = positions(valve.data)
    lo = co[:, 2].min()
    hinge = co[co[:, 2] < lo + 0.04 * np.ptp(co[:, 2])].mean(axis=0)
    valve.data.transform(Matrix.Translation((-float(hinge[0]), -float(hinge[1]), -float(lo))))
    co = positions(valve.data)
    # The rim runs from corner to corner; lean the valve until its rim is over the hinge, then open it.
    top = co[co[:, 2] > co[:, 2].max() * 0.75]
    lean = math.atan2(float(top[:, 1].mean()), float(top[:, 2].mean()))
    valve.data.transform(Matrix.Rotation(lean + math.radians(CLAM["open_degrees"]), 4, "X"))
    co = positions(valve.data)
    scale = 1 / np.hypot(co[:, 0], co[:, 1]).max()
    valve.data.transform(Matrix.Scale(float(scale), 4))

    low = low_copy(valve, "clam_valve", CLAM)
    paint, normal = bake_maps("clam", valve, low, CLAM["size"])
    rim = rim_curve(positions(valve.data))
    tree = BVHTree.FromObject(valve, bpy.context.evaluated_depsgraph_get())
    set_vertex_colour(low, 0.0, thinness(low, tree), height_share(low))
    material_for(low, "clam", paint, normal)

    mirrored = common.duplicate(low, "clam_back")
    mirrored.data.transform(Matrix.Scale(-1, 4, (0, 1, 0)))
    mirrored.data.flip_normals()
    common._select([low, mirrored], active=low)
    bpy.ops.object.join()
    low.name = low.data.name = "clam"

    mantle = create_mantle(rim)
    material_for(mantle, "clam_mantle", paint)
    export_model("clam", [low, mantle])
    print(f"REEF   clam: {common.triangle_count(low)} + {common.triangle_count(mantle)} triangles")


def rim_curve(co, samples=40):
    """The free edge of the front valve (its ribs toward -y): the highest point in each slice across it."""
    x0, x1 = np.quantile(co[:, 0], [0.06, 0.94])
    xs = np.linspace(x0, x1, samples)
    step = (x1 - x0) / samples
    points = []
    for x in xs:
        near = co[np.abs(co[:, 0] - x) < step]
        points.append(near[near[:, 2].argmax()])
    points = np.array(points)
    kernel = np.array([1, 2, 3, 2, 1], np.float64) / 9
    for axis in (1, 2):
        points[:, axis] = np.convolve(np.pad(points[:, axis], 2, mode="edge"), kernel, mode="valid")
    points[:, 0] = xs
    return points


def create_mantle(rim, across=12):
    """A soft, frilled sheet of flesh from the front valve's rim over to the back one's, bulging up between."""
    along = len(rim) - 1
    vertices, faces, uvs, colours = [], [], [], []
    for i, (x, y, z) in enumerate(rim):
        u = i / along
        # Narrowing into the corners of the shell.
        ends = math.sin(math.pi * min(max(u, 0.015), 0.985)) ** 0.45
        front = Vector((x, min(y, -0.02), z - 0.035))
        back = Vector((x, -front.y, front.z))
        for j in range(across + 1):
            v = j / across
            point = front.lerp(back, v)
            edge = abs(2 * v - 1)
            # A thick roll of flesh spilling over each lip, waving along the shell, and a low middle.
            lip = math.exp(-((edge - 0.74) / 0.2) ** 2)
            frill = math.sin(u * math.pi * 13 + (0 if v < 0.5 else 1.7))
            point.z += ends * (0.035 * math.sin(math.pi * v) + 0.028 * lip * (1 + 0.45 * frill)) - 0.012 * edge**8
            point.y += (1 if v > 0.5 else -1) * ends * lip * (0.008 + 0.012 * frill)
            vertices.append(point)
            colours.append((u, v))
    for i in range(along):
        for j in range(across):
            a = i * (across + 1) + j
            b = a + across + 1
            faces.append((a, b, b + 1, a + 1))
    mesh = bpy.data.meshes.new("clam_mantle")
    mesh.from_pydata(vertices, [], faces)
    mesh.shade_smooth()
    layer = mesh.uv_layers.new(name="UVMap")
    for loop in mesh.loops:
        layer.data[loop.index].uv = colours[loop.vertex_index]
    obj = bpy.data.objects.new("clam_mantle", mesh)
    bpy.context.scene.collection.objects.link(obj)
    colours = np.array(colours)
    set_vertex_colour(obj, colours[:, 0], colours[:, 1], 1.0)
    return obj


def combine():
    """All the prepared models in one file, one object and material each."""
    bpy.data.batch_remove(list(bpy.data.objects))
    bpy.data.orphans_purge(do_recursive=True)
    for name in [*MODELS, *ROCKS, "fan", "clam"]:
        bpy.ops.import_scene.gltf(filepath=os.path.join(OUT, f"{name}.glb"))
    meshes = [obj for obj in bpy.context.scene.objects if obj.type == "MESH"]
    common.export_glb(
        meshes,
        os.path.join(OUT, "reef.glb"),
        export_vertex_color="ACTIVE",
        export_all_vertex_colors=False,
        export_active_vertex_color_when_no_material=True,
    )
    for obj in meshes:
        print(f"REEF {obj.name}: {common.triangle_count(obj)} triangles, attributes {list(obj.data.attributes.keys())}")


if __name__ == "__main__":
    main()
