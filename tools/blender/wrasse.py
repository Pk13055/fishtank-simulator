"""Rebuilds the Red Naped Wrasse from its scan (ASSETS.md):

    blender -b --factory-startup --python-exit-code 1 -P tools/blender/wrasse.py -- [path/to/scene.gltf]
    tools/pack-assets.sh assets-src/wrasse/build/wrasse.glb public/assets/wrasse.glb

The scan defaults to `assets-src/wrasse/scene.gltf`. The result is 1 unit long, centred, head toward +x.

The head, lips, teeth, scales and colours are the scan's own; its gaping mouth is closed by turning the jaws
about the mouth's corner before the detail is baked. The back where the dorsal stood is rebuilt as a smooth
crest. All its fins are cut off and built new: the median and
pelvic fins as sheer sheets that take their colours from the scan's own, the pectorals as two open clear fans
(see rowing_fish.py). The clouded eyes are replaced and the pectoral scars painted over. All coordinates below
are in the turned scan's units, measured on this one scan.
"""

import math
import os
import sys

import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

sys.path.append(os.path.dirname(os.path.abspath(__file__)))
from common import decimate_to, duplicate, export_glb, import_clean, triangle_count
from fish import (
    add_eyes,
    clean_scan,
    cut_and_fill,
    ellipse_distance,
    fin_grain,
    light_version,
    mix,
    normalise,
    outside_distance,
    patch_point,
    pectoral_fans,
    positions,
    read_image,
    remove_side_fins,
    scan_pectorals,
    set_masks,
    set_positions,
    skin_sampler,
    smooth,
    smoothstep,
    straighten,
    texel_vertex_weights,
    thickness_of,
    to_fish_axes,
    value_noise,
    write_image,
)
from rowing_fish import (
    bake_skin,
    build_veils,
    cut_tail_and_outside,
    mirror_right_eye,
    pectoral_material,
    rays,
    rim_fade,
    thin_stalk,
    turned_eye_image,
    veil_atlas,
    veil_material,
)

REPO = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "../.."))
OUT_DIR = os.path.join(REPO, "assets-src/wrasse/build")
CHART_MATERIAL = "Material.001"
# Triangles while the fins are cut off, and of the finished body before the eye sockets are subdivided.
WORKING_TRIANGLES = 60000
BODY_TRIANGLES = 12600
TEXTURE_SIZE = 2048
SMALL_MAP_SIZE = 1024
NORMAL_STRENGTH = 0.65
MOST_TRIANGLES = 18000
MOST_LIGHT_TRIANGLES = 5000

# The corner of the mouth, in side view; the jaws turn about it to close. Below `MOUTH_SPLIT_DEGREES`, seen from
# the corner, a point belongs to the lower jaw.
MOUTH_CORNER = (0.447, 0.012)
MOUTH_SPLIT_DEGREES = 13.0
LOWER_JAW_TURN = math.radians(31)
UPPER_JAW_TURN = math.radians(-16)

# Side-view (x, z) eye centres of the two sides (+1 = the fish's left, +y).
EYES = {1: (0.377, 0.064), -1: (0.377, 0.064)}
EYE_RADIUS = 0.0235
EYE_DOME = 0.40
EYE_GAZE = (0.12, 0.0)
# From the middle of the pupil outward: black, a thin gold ring that runs into the red iris, and a dark rim.
EYE_STOPS = (0.00, 0.41, 0.46, 0.54, 0.68, 0.82, 0.92, 1.00)
EYE_COLOURS = (
    (0.006, 0.008, 0.012), (0.012, 0.012, 0.014), (0.72, 0.46, 0.12), (0.52, 0.10, 0.035), (0.44, 0.045, 0.03),
    (0.24, 0.028, 0.022), (0.10, 0.018, 0.016), (0.035, 0.010, 0.010),
)

# The body in side view, after the mouth is closed; what lies outside it is fin, and is cut off.
BODY_OUTLINE = [
    (0.52, 0.020), (0.470, 0.063), (0.430, 0.087), (0.380, 0.108), (0.320, 0.122), (0.250, 0.133),
    (0.205, 0.138), (0.108, 0.131), (0.000, 0.112), (-0.108, 0.086), (-0.216, 0.066), (-0.270, 0.066),
    (-0.305, 0.045), (-0.324, 0.012), (-0.305, -0.022), (-0.270, -0.042), (-0.216, -0.061), (-0.108, -0.099), (0.000, -0.135), (0.054, -0.149), (0.130, -0.149),
    (0.216, -0.138), (0.300, -0.114), (0.380, -0.082), (0.440, -0.052), (0.520, -0.010),
]
TAIL_FROM = -0.330
# Where the back is rebuilt along x, and how high the rounded crest rises above the body's sides.
BACK_STRIP = (-0.285, 0.245)
BACK_CREST = 0.032
# Where the head's profile is run straight into the crest.
NAPE = (0.150, 0.275)
TAPER = (0.245, 0.340)
TAPER_HEIGHT = 0.012
# The scan's pectoral fins are the thin parts in this box that stand out sideways.
PECTORAL_X = (0.05, 0.25)
PECTORAL_SEED_Y = 0.090
PECTORAL_MIN_Y = 0.055
PECTORAL_THICKNESS = 0.022
SCAR_CENTRE = (0.208, -0.038)
SCAR_RADII = (0.040, 0.048)
# The new pectorals, open for rowing.
PECTORAL_BASE = ((0.222, -0.006), (0.205, -0.060))
PECTORAL_LENGTH = 0.135
PECTORAL_PROFILE = (0.55, 0.74, 0.90, 1.0, 0.98, 0.78)
PECTORAL_ANGLES = (math.radians(-30), math.radians(30))
PECTORAL_SWEEP = math.radians(34)
PECTORAL_RAYS = 10
PECTORAL_ARCH = 0.018

# The new fins, each as the four curves of `patch_point`: (base, leading edge, rim, trailing edge).
MEDIAN_FINS = {
    "dorsal": (
        ((0.215, 0.127), (0.108, 0.118), (0.000, 0.100), (-0.108, 0.075), (-0.216, 0.052), (-0.272, 0.047)),
        ((0.215, 0.127), (0.196, 0.152), (0.170, 0.166)),
        ((0.170, 0.166), (0.080, 0.165), (0.000, 0.154), (-0.085, 0.140), (-0.165, 0.119), (-0.235, 0.089),
         (-0.290, 0.063)),
        ((-0.272, 0.047), (-0.290, 0.063)),
    ),
    "anal": (
        ((0.006, -0.128), (-0.108, -0.092), (-0.216, -0.048), (-0.272, -0.030)),
        ((0.006, -0.128), (-0.012, -0.160), (-0.045, -0.176)),
        ((-0.045, -0.176), (-0.120, -0.161), (-0.190, -0.121), (-0.245, -0.076), (-0.290, -0.043)),
        ((-0.272, -0.030), (-0.290, -0.043)),
    ),
    "tail": (
        ((-0.262, 0.062), (-0.262, -0.040)),
        ((-0.262, 0.062), (-0.305, 0.064), (-0.370, 0.085), (-0.430, 0.101), (-0.478, 0.114)),
        ((-0.478, 0.114), (-0.496, 0.084), (-0.500, 0.032), (-0.498, -0.018), (-0.478, -0.052)),
        ((-0.262, -0.040), (-0.305, -0.044), (-0.370, -0.054), (-0.430, -0.055), (-0.478, -0.052)),
    ),
}
PELVIC_FIN = (
    ((0.206, -0.128), (0.162, -0.136)),
    ((0.206, -0.128), (0.162, -0.162), (0.084, -0.182)),
    ((0.084, -0.182), (0.104, -0.166)),
    ((0.162, -0.136), (0.104, -0.166)),
)
# How far each pelvic stands out from the fish's middle plane, at its base and at its tip.
PELVIC_Y = (0.012, 0.034)
# The fin atlas: each fin's tile as (u from, u to, v from, v to), and its number of rays.
TILES = {"tail": (0.0, 0.5, 0.0, 0.5), "pelvic": (0.5, 1.0, 0.0, 0.5), "dorsal": (0.0, 1.0, 0.5, 0.75),
         "anal": (0.0, 1.0, 0.75, 1.0)}
RAYS = {"tail": 16, "dorsal": 26, "anal": 18, "pelvic": 6}
ATLAS_SIZE = 1024
# Rays across and steps from base to rim of each new fin, in the full model and in the light one.
FIN_SEGMENTS = {"dorsal": (44, 5), "anal": (30, 5), "tail": (28, 10), "pelvic": (6, 5)}
LIGHT_FIN_SEGMENTS = {"dorsal": (10, 2), "anal": (7, 2), "tail": (9, 3), "pelvic": (2, 2)}
PECTORAL_SEGMENTS = (20, 9)
LIGHT_PECTORAL_SEGMENTS = (6, 3)
LIGHT_BODY_TRIANGLES = 3900
LIGHT_EYE_TRIANGLES = 220

# Skin over the pectoral scars is taken from this far along the fish.
CLONE_SHIFT = -0.062


def close_mouth(obj):
    """Turns the jaws of the gaping scan about the mouth's corner until the lips meet. The mouth's inside folds
    away behind them."""
    co = positions(obj)
    x, z = co[:, 0], co[:, 2]
    from_x, from_z = x - MOUTH_CORNER[0], z - MOUTH_CORNER[1]
    lower = np.degrees(np.arctan2(from_z, np.maximum(from_x, 1e-4))) < MOUTH_SPLIT_DEGREES
    # The turn dies away behind the corner, and under the chin and above the snout.
    low = smoothstep(-0.030, 0.012, from_x) * (1 - smoothstep(0.02, 0.05, -0.025 - from_z))
    high = smoothstep(-0.012, 0.022, from_x) * (1 - smoothstep(0.030, 0.050, from_z))
    turn = np.where(lower, low * LOWER_JAW_TURN, high * UPPER_JAW_TURN)
    co[:, 0] = MOUTH_CORNER[0] + from_x * np.cos(turn) - from_z * np.sin(turn)
    co[:, 2] = MOUTH_CORNER[1] + from_x * np.sin(turn) + from_z * np.cos(turn)
    set_positions(obj, co)


def back_line(x):
    """The clean top of the back under the dorsal fin."""
    return np.interp(x, (-0.320, -0.270, -0.216, -0.108, 0.000, 0.108, 0.180, 0.270),
                     (0.045, 0.060, 0.063, 0.082, 0.107, 0.126, 0.133, 0.126))


def remove_fins(obj):
    """Cuts off every fin of the scan and closes the body."""
    thickness = thickness_of(obj)
    fin = scan_pectorals(obj, thickness, PECTORAL_X, PECTORAL_SEED_Y, PECTORAL_MIN_Y, PECTORAL_THICKNESS)
    remove_side_fins(obj, thickness, fin, SCAR_CENTRE, SCAR_RADII, PECTORAL_X[1])
    co = positions(obj)
    x, z = co[:, 0], co[:, 2]
    cut = cut_tail_and_outside(co, outside_distance(co[:, [0, 2]], BODY_OUTLINE), TAIL_FROM, 0.23)
    # The pelvics lie against the belly, partly inside its side view.
    cut |= (x > 0.06) & (x < 0.23) & (z < -0.122) & (thickness_of(obj) < 0.018)
    if cut.sum() < 1000:
        raise RuntimeError(f"found only {cut.sum()} fin vertices")
    cut_and_fill(obj, cut)
    co = positions(obj)
    x = co[:, 0]
    # The cuts follow the old triangles; round off their zigzags.
    edge = np.abs(outside_distance(co[:, [0, 2]], BODY_OUTLINE))
    weight = (1 - smoothstep(0.005, 0.014, edge)) * (x < 0.23)
    smooth(obj, np.maximum(weight, 1 - smoothstep(-0.29, -0.26, x)), 14)
    round_back(obj)
    level_nape(obj)


def level_nape(obj):
    """Runs the head's profile straight into the crest: the stub of the dorsal's first spine stands up there, with
    a dip behind it."""
    co = positions(obj)
    x, z = co[:, 0], co[:, 2]
    stations = np.arange(NAPE[0] - 0.01, NAPE[1] + 0.02, 0.006)
    top = np.array([z[(np.abs(x - at) < 0.006) & (z > 0)].max() for at in stations])
    line = np.interp(stations, NAPE, np.interp(NAPE, stations, top))
    inside = smoothstep(NAPE[0] - 0.01, NAPE[0] + 0.01, x) * (1 - smoothstep(NAPE[1] - 0.01, NAPE[1] + 0.01, x))
    weight = inside * (1 - smoothstep(0.005, 0.045, np.interp(x, stations, top) - z)) * (z > 0)
    co[:, 2] += np.interp(x, stations, line - top) * weight
    set_positions(obj, co)
    smooth(obj, (weight > 0.2).astype(float), 20)


def over_strip(x):
    """1 along the rebuilt strip of the back and a little past its ends."""
    return smoothstep(BACK_STRIP[0] - 0.04, BACK_STRIP[0], x) * (1 - smoothstep(BACK_STRIP[1], BACK_STRIP[1] + 0.05, x))


def round_back(obj):
    """The cut through the dorsal's foot, and its rear rays lying flat on the stalk, leave a flat, ragged strip
    along the back. It is cut out, closed again and raised into a smooth rounded crest under `back_line`."""
    co = positions(obj)
    x, z = co[:, 0], co[:, 2]
    cut_and_fill(obj, (x > BACK_STRIP[0]) & (x < BACK_STRIP[1]) & (z > back_line(x) - 0.012))
    co = positions(obj)
    x, y, z = co.T
    foot = back_line(x) - BACK_CREST
    # The body's half width where the crest begins, along x.
    stations = np.arange(BACK_STRIP[0] - 0.03, BACK_STRIP[1] + 0.04, 0.012)
    widths = [np.abs(y[(np.abs(x - at) < 0.008) & (np.abs(z - foot) < 0.005)]).max() for at in stations]
    widths = np.interp(x, stations, widths)
    over = (z > foot) & (x > BACK_STRIP[0] - 0.02) & (x < BACK_STRIP[1] + 0.02)
    ends = smoothstep(BACK_STRIP[0] - 0.02, BACK_STRIP[0] + 0.02, x) * (1 - smoothstep(BACK_STRIP[1] - 0.06, BACK_STRIP[1] + 0.02, x))
    angle = np.arctan2((z - foot) / BACK_CREST, np.abs(y) / np.maximum(widths, 1e-4))
    amount = np.where(over, ends, 0.0)
    # A little narrower than the sides at its foot, so that it rises out of them without a shelf.
    y += (np.sign(y) * widths * 0.9 * np.cos(angle) ** 1.3 - y) * amount
    z += (foot + BACK_CREST * np.sin(angle) - z) * amount
    set_positions(obj, np.c_[x, y, z])
    near = 1 - smoothstep(0.035, 0.055, np.abs(positions(obj)[:, 2] - foot))
    smooth(obj, near * np.minimum(ends * 2, 1) * over_strip(x), 45)


# --- textures -------------------------------------------------------------------------------------

LUMINANCE = np.array([0.2126, 0.7152, 0.0722])


def photograph_sampler(high):
    """The colour of the scan seen from the fish's left, at side-view points: the scan's photograph is spread
    over two materials, one image each."""
    # Each material's image that feeds its colour.
    images = {
        index: next(
            link.from_node.image for link in slot.material.node_tree.links
            if link.from_node.type == "TEX_IMAGE" and link.to_socket.name in ("Color", "Base Color")
        )
        for index, slot in enumerate(high.material_slots) if slot.material.name != CHART_MATERIAL
    }
    pixels = {}
    for index, image in images.items():
        image.scale(2048, 2048)
        pixels[index] = read_image(image)
    mesh = high.data
    mesh.calc_loop_triangles()
    triangles = mesh.loop_triangles
    tree = BVHTree.FromPolygons([v.co for v in mesh.vertices], [t.vertices for t in triangles])
    uv = np.empty(len(mesh.loops) * 2)
    mesh.uv_layers.active.data.foreach_get("uv", uv)
    uv = uv.reshape(-1, 2)
    materials = [mesh.polygons[t.polygon_index].material_index for t in triangles]

    def sample(x, z):
        result = np.zeros((len(x), 3))
        for n, (px, pz) in enumerate(zip(x, z)):
            hit, _, index, _ = tree.ray_cast(Vector((px, 0.5, pz)), Vector((0, -1, 0)))
            if hit is None:
                hit, _, index, _ = tree.find_nearest(Vector((px, 0, pz)))
            at = uv[list(triangles[index].loops)].mean(0)
            size = pixels[materials[index]].shape[0]
            column, row = np.clip((at * size).astype(int), 0, size - 1)
            result[n] = pixels[materials[index]][row, column, :3]
        return result

    return sample


def blurred(grid):
    """`grid` of colours with each cell blended with its neighbours, across and along."""
    grid = (np.roll(grid, 1, 0) + grid * 2 + np.roll(grid, -1, 0)) / 4
    return np.concatenate([grid[:, :1], (grid[:, :-2] + grid[:, 1:-1] * 2 + grid[:, 2:]) / 4, grid[:, -1:]], 1)


def scan_fin_colours(sample):
    """For each new fin, a coarse grid of the scan's own colours where the fin lies, blurred smooth."""
    grids = {}
    for fin in TILES:
        curves = PELVIC_FIN if fin == "pelvic" else MEDIAN_FINS[fin]
        width, height = 48, 24
        points = np.array([patch_point(*curves, (i + 0.5) / width, min((j + 0.5) / height, 0.82))
                           for j in range(height) for i in range(width)])
        grids[fin] = blurred(blurred(sample(points[:, 0], points[:, 1]).reshape(height, width, 3)))
    return grids


def stretched(grid, u, v):
    """`grid` read smoothly at the (u, v) of a whole tile."""
    height, width = grid.shape[:2]
    i, j = np.clip(u * width - 0.5, 0, width - 1.001), np.clip(v * height - 0.5, 0, height - 1.001)
    i0, j0 = i.astype(int), j.astype(int)
    fi, fj = (i - i0)[..., None], (j - j0)[..., None]
    return (grid[j0, i0] * (1 - fi) + grid[j0, i0 + 1] * fi) * (1 - fj) \
        + (grid[j0 + 1, i0] * (1 - fi) + grid[j0 + 1, i0 + 1] * fi) * fj


def tail_root_colours(sample):
    """The scan's scales where the tail fin grows out of the stalk, for every texel of the root of its tile."""
    width, height = int((TILES["tail"][1] - TILES["tail"][0]) * ATLAS_SIZE), int(0.4 * ATLAS_SIZE * 0.5)
    points = np.array([patch_point(*MEDIAN_FINS["tail"], (i + 0.5) / width, (j + 0.5) / height * 0.4)
                       for j in range(height) for i in range(width)])
    # From just ahead of the fin, where the scan is still the body.
    x = np.clip(points[:, 0] + 0.05, -0.30, -0.22)
    colours = sample(x, points[:, 1] * 0.8).reshape(height, width, 3)
    # Blurred, or the scan's torn flecks show as a patch.
    for _ in range(3):
        colours = blurred(colours)
    return colours


def fin_painter(scan_colours, root_colours):
    def band(v, at, width):
        return np.exp(-((v - at) / width) ** 2)

    def paint(fin, u, v):
        count = RAYS[fin]
        ray = rays(u, v, count, 0.14)
        streak = fin_grain(u, v, count * 5)
        colour = stretched(scan_colours[fin], u, v)

        def toward(target, amount):
            return mix(colour, np.array(target), np.broadcast_to(amount, u.shape))

        if fin == "dorsal":
            # Red at the foot, flame orange through the middle, a red rim with a fine violet edge; bright rays.
            colour = toward((0.82, 0.07, 0.02), 0.85)
            colour = toward((0.98, 0.36, 0.02), 0.85 * band(v + 0.06 * streak, 0.52, 0.2))
            colour = toward((1.0, 0.50, 0.06), 0.7 * ray * (1 - smoothstep(0.75, 0.95, v)))
            colour = toward((0.50, 0.08, 0.34), 0.75 * band(v, 0.93, 0.035))
            alpha = 0.93 - 0.2 * smoothstep(0.15, 0.85, v)
        elif fin == "anal":
            # Orange with two yellow stripes and a violet edge.
            colour = toward((0.86, 0.28, 0.02), 0.5)
            colour = toward((0.98, 0.66, 0.04), 0.8 * np.maximum(band(v, 0.42, 0.09), band(v, 0.72, 0.08)))
            colour = toward((0.45, 0.10, 0.34), 0.7 * band(v, 0.93, 0.04))
            alpha = 0.93 - 0.18 * smoothstep(0.15, 0.85, v)
        elif fin == "tail":
            # Orange at the root, crimson going to violet at the rim, with gold along the rays.
            colour = toward((0.74, 0.17, 0.015), 0.7 * (1 - smoothstep(0.1, 0.45, v)))
            colour = toward((0.66, 0.035, 0.11), 0.7 * band(v, 0.6, 0.24))
            colour = toward((0.42, 0.07, 0.34), 0.75 * smoothstep(0.68, 0.92, v))
            colour = toward((0.92, 0.46, 0.04), 0.55 * ray * (1 - smoothstep(0.7, 0.95, v)))
            alpha = 0.97 - 0.12 * smoothstep(0.3, 0.95, v)
        else:
            colour = toward((0.90, 0.48, 0.03), 0.75)
            alpha = 0.66 - 0.36 * smoothstep(0.2, 0.9, v)
        patchy = value_noise(np.stack([u * count * 1.7, v * 5, u * 0], -1), 1.0)
        colour = colour * (1 - 0.15 * ray * (fin not in ("tail", "dorsal")) + 0.09 * streak + 0.14 * patchy)[..., None]
        alpha = alpha + (1 - alpha) * 0.55 * ray
        alpha = alpha + (1 - alpha) * (1 - smoothstep(0.03, 0.18, v))
        if fin == "tail":
            # It grows out of the stalk: at its root the skin's own dark orange runs in and thins away.
            root = 1 - smoothstep(0.08, 0.36, v + 0.07 * patchy + 0.03 * ray)
            scales = stretched(root_colours, u, np.minimum(v / 0.4, 1)) * np.array([1.05, 1.0, 0.9])
            colour = mix(colour, scales, root)
            alpha = (alpha + (1 - alpha) * root) * smoothstep(0.0, 0.06, v)
        # The dorsal's spiny front has a ragged rim; the soft fins end evenly.
        scallop = 0.07 * (1 - smoothstep(0.1, 0.45, u)) + 0.02 if fin == "dorsal" else 0.025
        pixels = np.ones(u.shape + (4,))
        pixels[..., :3] = colour
        # No hard edge along the front and back rays either.
        sides = smoothstep(0.0, 0.05, u) * smoothstep(0.0, 0.05, 1 - u) if fin != "tail" else \
            smoothstep(0.0, 0.035, np.minimum(u, 1 - u) + 0.01)
        pixels[..., 3] = alpha * rim_fade(u, v, count, scallop) * (sides + (1 - sides) * (1 - smoothstep(0.0, 0.3, v)) * 0.5)
        return pixels

    return paint


def repaint(obj, images):
    """Cleans the baked maps: no scars, and the fiery red and orange of the living fish."""
    base = read_image(images["basecolor"])
    normal = read_image(images["normal"])
    ao = read_image(images["ao"])
    vertices, weights, covered = texel_vertex_weights(obj, TEXTURE_SIZE)
    co = positions(obj)
    point = (co[vertices] * weights[..., None]).sum(2)
    x, y, z = point[..., 0], point[..., 1], point[..., 2]
    flat = np.array([0.5, 0.5, 1.0])

    # The pectorals' stumps and shadows are covered with skin from further back.
    sample = skin_sampler(obj, base.copy())
    damage = (1 - smoothstep(0.85, 1.2, ellipse_distance(point, SCAR_CENTRE, SCAR_RADII))) * (np.abs(y) > 0.02)
    where = covered & (damage > 0.002)
    p = point[where]
    clean = sample(p[:, 0] + CLONE_SHIFT, p[:, 2], np.where(p[:, 1] >= 0, 1.0, -1.0))
    base[where, :3] += (clean - base[where, :3]) * damage[where][:, None]
    normal[where, :3] += (flat - normal[where, :3]) * 0.6 * damage[where][:, None]

    # The fin's torn foot along the top of the back gives way to the scales just below it.
    ridge = (1 - smoothstep(0.009, 0.022, back_line(x) - z)) * smoothstep(-0.32, -0.29, x) * (1 - smoothstep(0.20, 0.24, x))
    where = covered & (ridge > 0.002)
    p = point[where]
    clean = sample(p[:, 0] + 0.012, p[:, 2] - 0.026, np.where(p[:, 1] >= 0, 1.0, -1.0))
    base[where, :3] += (clean - base[where, :3]) * ridge[where][:, None]
    normal[where, :3] += (flat - normal[where, :3]) * ridge[where][:, None]
    damage = np.maximum(damage, ridge)

    colour = base[..., :3].copy()
    grey = (colour @ LUMINANCE)[..., None]
    colour = np.clip(grey + (colour - grey) * 1.06, 0, 1)
    # The nape and shoulder burn red; the flank behind turns to orange.
    nape = smoothstep(0.0, 0.2, x) * smoothstep(-0.02, 0.08, z)
    colour = mix(colour, colour * np.array([1.10, 0.92, 0.85]), nape)
    rear = (1 - smoothstep(-0.05, 0.15, x))
    colour = mix(colour, colour * np.array([1.10, 1.08, 0.9]), rear)

    # The chin and throat, where the specimen's mucus lies grey: the pale pink of the living fish.
    brightest, darkest = colour.max(-1), colour.min(-1)
    faded = 1 - smoothstep(0.45, 0.75, (brightest - darkest) / np.maximum(brightest, 1e-3))
    throat = smoothstep(0.24, 0.34, x) * (1 - smoothstep(-0.008, 0.022, z)) * faded
    colour = mix(colour, np.array([0.80, 0.44, 0.34]) * (0.75 + 0.45 * (colour @ LUMINANCE))[..., None], 0.75 * throat)

    # The pectoral's black axil, at its root.
    # A soft smudge leaning with the fin's root, broader above than below.
    lean = x - 0.222 - 0.35 * (z + 0.030)
    wide = 0.0055 + 0.22 * np.clip(z + 0.040, 0, 0.02)
    # Wide and soft at its edge, or the texture's blocks show as squares round it.
    axil_edge = np.hypot(lean / wide, (z + 0.030) / 0.017) + 0.12 * value_noise(point, 0.014)
    axil = 1 - smoothstep(0.05, 1.9, axil_edge)
    colour = mix(colour, np.array([0.06, 0.028, 0.028]), 0.94 * axil * (np.abs(y) > 0.02))

    # Eye sockets: a narrow dark red rim under the new eye's edge.
    for side, (ex, ez) in EYES.items():
        from_axis = np.hypot(x - ex, z - ez) / EYE_RADIUS
        near = y * side > 0
        rim = near * (1 - smoothstep(1.10, 1.34, from_axis))
        colour = mix(colour, np.array([0.34, 0.05, 0.03]), 0.85 * rim)
        normal[..., :3] = mix(normal[..., :3], flat, near * (1 - smoothstep(1.0, 1.3, from_axis)))

    # Filled fin roots bake a normal that leans far over, which shows as specks.
    root = (1 - smoothstep(0.004, 0.014, np.abs(outside_distance_texels(point)))) * (x < 0.23)
    leaning = 1 - smoothstep(0.75, 0.90, normal[..., 2] * 2 - 1)
    stalk = 1 - smoothstep(-0.28, -0.26, x)
    normal[..., :3] = mix(normal[..., :3], flat, np.maximum(np.maximum(root, leaning * (x < 0.40)), stalk))
    ao[..., :3] = np.maximum(ao[..., :3], np.maximum(0.6 * (x < 0.40), np.maximum(root, damage))[..., None])

    base[..., :3] = colour
    write_image(images["basecolor"], np.clip(base, 0, 1))
    write_image(images["normal"], normal)
    write_image(images["ao"], ao)
    for name in ("normal", "ao"):
        images[name].scale(SMALL_MAP_SIZE, SMALL_MAP_SIZE)
        images[name].save()


def outside_distance_texels(point):
    """How far each texel is from the roots of the dorsal and anal fins."""
    result = np.full(point.shape[:-1], 1.0)
    for fin in ("dorsal", "anal"):
        base = np.array(MEDIAN_FINS[fin][0])
        for a, b in zip(base[:-1], base[1:]):
            edge = b - a
            offset = point[..., [0, 2]] - a
            along = np.clip(offset @ edge / (edge @ edge), 0, 1)
            result = np.minimum(result, np.linalg.norm(offset - along[..., None] * edge, axis=-1))
    return result


# --- new fins --------------------------------------------------------------------------------------


def build_fins(material, segments, name):
    """The dorsal, anal and tail fins and the two pelvics. R = how much the fin ripples, at most at its rim."""
    fins = [
        (fin, curves, segments[fin], lambda u, v, share=share: (share * v, 0.3 + 0.6 * v, 0.0, 1.0), lambda u, v: 0.0)
        for fin, curves, share in (("dorsal", MEDIAN_FINS["dorsal"], 0.55), ("anal", MEDIAN_FINS["anal"], 0.55),
                                   ("tail", MEDIAN_FINS["tail"], 0.3))
    ]
    for side in (1, -1):
        fins.append(("pelvic", PELVIC_FIN, segments["pelvic"], lambda u, v: (0.2 * v, 0.4 + 0.5 * v, 0.0, 1.0),
                     lambda u, v, side=side: side * (PELVIC_Y[0] + (PELVIC_Y[1] - PELVIC_Y[0]) * v)))
    return build_veils(material, name, ATLAS_SIZE, TILES, fins)


def build_pectorals(body, material, segments, name):
    fans = pectoral_fans(body, name, material, segments, PECTORAL_BASE, PECTORAL_LENGTH, PECTORAL_PROFILE,
                         PECTORAL_ANGLES, PECTORAL_SWEEP, PECTORAL_RAYS, cup=0.008)
    # The rays arch upward on their way out, which leaves no straight line along the leading edge.
    masks = fans.data.color_attributes["finMasks"].data
    co = positions(fans)
    out = np.array([masks[i].color[0] for i in range(len(co))])
    co[:, 2] += PECTORAL_ARCH * np.sin(math.pi * out * 0.85)
    set_positions(fans, co)
    return fans


def main():
    arguments = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    scan = arguments[0] if arguments else os.path.join(REPO, "assets-src/wrasse/scene.gltf")

    high = import_clean(scan)
    clean_scan(high, CHART_MATERIAL)
    to_fish_axes(high)
    close_mouth(high)
    # Read before the bake, which rewires the scan's materials.
    sample = photograph_sampler(high)
    scan_colours, root_colours = scan_fin_colours(sample), tail_root_colours(sample)
    body = duplicate(high, "wrasse_body")
    decimate_to(body, WORKING_TRIANGLES)
    remove_fins(body)
    decimate_to(body, BODY_TRIANGLES)
    images = bake_skin(high, body, "wrasse", OUT_DIR, TEXTURE_SIZE, NORMAL_STRENGTH, 0.4)
    # Weaker than plastic's, so that the lamp's streak along the flank does not veil the scales.
    body.data.materials[0].node_tree.nodes["Principled BSDF"].inputs["Specular IOR Level"].default_value = 0.2
    bpy.data.batch_remove([high])

    # Before the eyes are set, so that they sit in the body as it ends up.
    straighten(body)
    iris = turned_eye_image("wrasse_eye", EYE_STOPS, EYE_COLOURS, EYE_GAZE)
    eyes = add_eyes(body, "wrasse_eyes", EYES, EYE_RADIUS, EYE_DOME, iris, rings=8, segments=40, socket_cuts=1)
    mirror_right_eye(eyes)
    repaint(body, images)
    thin_stalk(body, *TAPER, TAPER_HEIGHT)

    co = positions(body)
    # The back under the dorsal is not thin, whatever the fold there measures: it would glow along its length.
    thin = (1 - smoothstep(0.006, 0.030, thickness_of(body))) * smoothstep(0.012, 0.028, back_line(co[:, 0]) - co[:, 2] + 0.0)
    thin = np.where(co[:, 0] < -0.3, 1 - smoothstep(0.006, 0.030, thickness_of(body)), thin)
    set_masks(body, np.c_[np.zeros(len(co)), thin, np.zeros(len(co)), np.ones(len(co))])

    fin_skin = veil_material("wrasse_fins_veil", veil_atlas("wrasse_fins", ATLAS_SIZE, TILES, fin_painter(scan_colours, root_colours)))
    pectoral_skin = pectoral_material("wrasse", (0.76, 0.34, 0.16), (0.60, 0.11, 0.02), PECTORAL_RAYS)
    fins = build_fins(fin_skin, FIN_SEGMENTS, "wrasse_fins")
    pectorals = build_pectorals(body, pectoral_skin, PECTORAL_SEGMENTS, "wrasse_pectorals")
    parts = [body, eyes, pectorals, fins]
    light = [
        light_version(body, LIGHT_BODY_TRIANGLES),
        light_version(eyes, LIGHT_EYE_TRIANGLES),
        build_pectorals(body, pectoral_skin, LIGHT_PECTORAL_SEGMENTS, "wrasse_pectorals_far"),
        build_fins(fin_skin, LIGHT_FIN_SEGMENTS, "wrasse_fins_far"),
    ]
    normalise(parts + light, by=parts)

    total = sum(triangle_count(obj) for obj in parts)
    light_total = sum(triangle_count(obj) for obj in light)
    print(f"wrasse: {' + '.join(str(triangle_count(obj)) for obj in parts)} = {total} triangles, "
          f"light {' + '.join(str(triangle_count(obj)) for obj in light)} = {light_total}")
    if total > MOST_TRIANGLES or light_total > MOST_LIGHT_TRIANGLES:
        raise RuntimeError(f"{total} and {light_total} triangles, wanted at most {MOST_TRIANGLES} and {MOST_LIGHT_TRIANGLES}")
    export_glb(parts + light, os.path.join(OUT_DIR, "wrasse.glb"), export_vertex_color="ACTIVE")


main()
