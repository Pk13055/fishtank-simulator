"""Rebuilds Marr's Fusilier from its scan (ASSETS.md):

    blender -b --factory-startup --python-exit-code 1 -P tools/blender/fusilier.py -- [path/to/scene.gltf]
    tools/pack-assets.sh assets-src/fusilier/build/fusilier.glb public/assets/fusilier.glb

The scan defaults to `assets-src/fusilier/scene.gltf`. The result is 1 unit long, centred, head toward +x.

The head, mouth and body are the scan's own, with its colours. The fins are built new as single sheets with
clean rims: the median ones and the pelvics, folded against the body, take their colours from the scan's own
fins seen from the side; the frayed pectorals become two clear fans. The clouded eyes are replaced, and the
belly's bruises, the scratches on both flanks and the pectoral scars are painted over. All coordinates below
are in the turned scan's units, measured on this one scan.
"""

import math
import os
import sys

import bpy
import numpy as np

sys.path.append(os.path.dirname(os.path.abspath(__file__)))
from common import bake_to, decimate_to, duplicate, export_glb, import_clean, triangle_count
from fish import (
    add_eyes,
    clean_scan,
    close_holes,
    cut_and_fill,
    ellipse_distance,
    eye_image,
    fin_grain,
    fin_material,
    fin_patch,
    join_sheets,
    light_version,
    mix,
    normalise,
    outside_distance,
    part_object,
    patch_point,
    pectoral_fans,
    positions,
    read_image,
    remove_side_fins,
    scan_pectorals,
    set_masks,
    skin_sampler,
    smooth,
    smoothed_in_side_view,
    smoothstep,
    straighten,
    taper_stalk,
    texel_vertex_weights,
    texture,
    thickness_of,
    to_fish_axes,
    value_noise,
    write_image,
)

REPO = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "../.."))
OUT_DIR = os.path.join(REPO, "assets-src/fusilier/build")
CHART_MATERIAL = "Material.001"
# Triangles while the fins are cut off, and of the finished body before the eye sockets are subdivided.
WORKING_TRIANGLES = 50000
BODY_TRIANGLES = 13100
TEXTURE_SIZE = 2048
SMALL_MAP_SIZE = 1024
NORMAL_STRENGTH = 0.6
MOST_TRIANGLES = 18000
MOST_LIGHT_TRIANGLES = 5000

# Side-view (x, z) eye centres of the two sides (+1 = the fish's left, +y).
EYES = {1: (0.421, -0.003), -1: (0.421, -0.003)}
EYE_RADIUS = 0.0245
EYE_DOME = 0.36
# From the middle (0) to the rim (1): a large black pupil, a thin gold ring, a silver iris that reddens at its edge.
EYE_STOPS = (0.00, 0.54, 0.59, 0.66, 0.80, 0.92, 1.00)
EYE_COLOURS = (
    (0.012, 0.014, 0.022), (0.018, 0.022, 0.032), (0.82, 0.70, 0.44), (0.58, 0.58, 0.60),
    (0.50, 0.40, 0.40), (0.40, 0.17, 0.15), (0.17, 0.11, 0.11),
)

# The body in side view; what lies outside it is fin, and is cut off.
BODY_OUTLINE = [
    (0.492, -0.008), (0.462, 0.023), (0.430, 0.041), (0.320, 0.077), (0.205, 0.090), (0.100, 0.087),
    (0.000, 0.079), (-0.080, 0.065), (-0.160, 0.047), (-0.230, 0.030), (-0.290, 0.022), (-0.325, 0.024),
    (-0.325, -0.022), (-0.290, -0.026), (-0.216, -0.043), (-0.135, -0.076), (-0.054, -0.096), (0.054, -0.105),
    (0.160, -0.104), (0.270, -0.093), (0.380, -0.074), (0.462, -0.047), (0.492, -0.024),
]
TOP_POINTS = 12  # of the outline's points, the first ones run along the back
# The tail stalk thins to an edge between these distances behind the middle, about this height.
TAPER = (0.270, 0.326)
TAPER_HEIGHT = 0.0
# The scan's pectoral fins are the thin parts in this box that stand out sideways.
PECTORAL_X = (0.08, 0.36)
PECTORAL_SEED_Y = 0.105
PECTORAL_MIN_Y = 0.070
PECTORAL_THICKNESS = 0.022
SCAR_CENTRE = (0.262, -0.040)
SCAR_RADII = (0.052, 0.042)
# The new pectorals.
PECTORAL_BASE = ((0.283, -0.018), (0.272, -0.056))
PECTORAL_LENGTH = 0.135
PECTORAL_PROFILE = (0.45, 0.58, 0.72, 0.88, 1.0, 0.86)
PECTORAL_ANGLES = (math.radians(-34), math.radians(8))
PECTORAL_SWEEP = math.radians(20)
PECTORAL_RAYS = 8

# The new fins, each as the four curves of `patch_point`: (base, leading edge, rim, trailing edge).
MEDIAN_FINS = {
    "dorsal": (
        ((0.205, 0.084), (0.100, 0.080), (0.000, 0.072), (-0.090, 0.056), (-0.215, 0.026)),
        ((0.205, 0.084), (0.168, 0.104), (0.128, 0.122)),
        ((0.128, 0.122), (0.098, 0.124), (0.040, 0.110), (-0.012, 0.096), (-0.080, 0.081), (-0.150, 0.063), (-0.225, 0.038)),
        ((-0.215, 0.026), (-0.225, 0.038)),
    ),
    "anal": (
        ((-0.052, -0.088), (-0.135, -0.068), (-0.216, -0.036)),
        ((-0.052, -0.088), (-0.070, -0.106), (-0.088, -0.118)),
        ((-0.088, -0.118), (-0.125, -0.104), (-0.175, -0.074), (-0.226, -0.045)),
        ((-0.216, -0.036), (-0.226, -0.045)),
    ),
    "tail": (
        ((-0.305, 0.022), (-0.305, -0.020)),
        ((-0.305, 0.022), (-0.350, 0.038), (-0.405, 0.070), (-0.455, 0.096), (-0.498, 0.107)),
        ((-0.498, 0.107), (-0.470, 0.077), (-0.428, 0.040), (-0.386, 0.006), (-0.428, -0.030), (-0.468, -0.068),
         (-0.495, -0.096)),
        ((-0.305, -0.020), (-0.350, -0.034), (-0.405, -0.058), (-0.455, -0.085), (-0.495, -0.096)),
    ),
}
PELVIC_FIN = (
    ((0.196, -0.096), (0.152, -0.100)),
    ((0.196, -0.096), (0.150, -0.114), (0.072, -0.123)),
    ((0.072, -0.123), (0.090, -0.112)),
    ((0.152, -0.100), (0.090, -0.112)),
)
# How far each pelvic stands out from the fish's middle plane, at its base and at its tip.
PELVIC_Y = (0.012, 0.030)
# The fin atlas: each fin's tile as (u from, u to, v from, v to).
TILES = {"tail": (0.0, 1.0, 0.0, 0.5), "dorsal": (0.0, 1.0, 0.5, 0.75), "anal": (0.0, 0.5, 0.75, 1.0),
         "pelvic": (0.5, 1.0, 0.75, 1.0)}
ATLAS_SIZE = 512
# Rays across and steps from base to rim of each new fin, in the full model and in the light one.
FIN_SEGMENTS = {"dorsal": (30, 4), "anal": (10, 4), "tail": (36, 9), "pelvic": (5, 4)}
LIGHT_FIN_SEGMENTS = {"dorsal": (8, 2), "anal": (4, 2), "tail": (10, 3), "pelvic": (2, 2)}
PECTORAL_SEGMENTS = (16, 8)
LIGHT_PECTORAL_SEGMENTS = (6, 3)
LIGHT_BODY_TRIANGLES = 3900
LIGHT_EYE_TRIANGLES = 200

# Damage on the flanks, as (side, x, z, radius along x, radius along z), and how far back clean skin is taken from.
SCRATCHES = ((1, 0.172, -0.012, 0.022, 0.048), (-1, 0.082, 0.008, 0.030, 0.052), (1, 0.010, 0.000, 0.022, 0.040), (1, 0.020, -0.018, 0.014, 0.014))
CLONE_SHIFT = -0.062
# Side view of a pit in the scan's right flank.
PIT_CENTRE = (-0.111, -0.052)
PIT_RADII = (0.014, 0.012)

# The living fish's lines, each as side-view (x, z) points from the head to the tail, its half width and its
# colour: electric blue above and below the yellow line from the eye to the tail, and a thin yellow one over them.
BANDS = (
    (((0.36, 0.047), (0.30, 0.052), (0.19, 0.059), (0.08, 0.055), (0.00, 0.050), (-0.08, 0.041), (-0.16, 0.030),
      (-0.25, 0.017), (-0.32, 0.013)), 0.017, (0.03, 0.32, 0.82)),
    (((0.36, 0.006), (0.30, 0.009), (0.19, 0.006), (0.08, 0.001), (-0.03, -0.002), (-0.14, -0.003),
      (-0.25, -0.004), (-0.32, -0.002)), 0.018, (0.08, 0.50, 0.94)),
    (((0.39, 0.028), (0.30, 0.034), (0.19, 0.032), (0.08, 0.028), (-0.03, 0.023), (-0.14, 0.017), (-0.24, 0.011),
      (-0.32, 0.008)), 0.010, (0.93, 0.77, 0.08)),
    (((0.36, 0.064), (0.30, 0.070), (0.19, 0.081), (0.08, 0.077), (0.00, 0.072), (-0.08, 0.060), (-0.16, 0.044),
      (-0.25, 0.025), (-0.32, 0.018)), 0.0075, (0.80, 0.66, 0.10)),
)
# Above this line the back is a deep, dusky blue.
BACK_LINE = ((0.36, 0.070), (0.19, 0.088), (0.00, 0.078), (-0.16, 0.050), (-0.32, 0.022))
BACK_COLOUR = np.array([0.08, 0.22, 0.42])


def remove_fins(obj):
    """Cuts off every fin of the scan and closes the body."""
    thickness = thickness_of(obj)
    fin = scan_pectorals(obj, thickness, PECTORAL_X, PECTORAL_SEED_Y, PECTORAL_MIN_Y, PECTORAL_THICKNESS)
    remove_side_fins(obj, thickness, fin, SCAR_CENTRE, SCAR_RADII, PECTORAL_X[1])
    co = positions(obj)
    x, z = co[:, 0], co[:, 2]
    cut = (outside_distance(co[:, [0, 2]], BODY_OUTLINE) > 0.0015) & (x < 0.3)
    cut |= x < -0.322
    # The pelvics lie against the belly, partly inside its side view.
    cut |= (x > 0.04) & (x < 0.21) & (z < -0.092) & (thickness_of(obj) < 0.016)
    # A deep pit low on the right flank goes with them.
    cut |= (ellipse_distance(co, PIT_CENTRE, PIT_RADII) < 1) & (co[:, 1] < 0)
    if cut.sum() < 1000:
        raise RuntimeError(f"found only {cut.sum()} fin vertices")
    cut_and_fill(obj, cut)
    co = positions(obj)
    top, bottom = back_and_belly(co[:, 0])
    # The cuts follow the old triangles; round off their zigzags.
    edge = np.minimum(np.abs(co[:, 2] - top), np.abs(co[:, 2] - bottom))
    weight = (1 - smoothstep(0.004, 0.012, edge)) * (co[:, 0] < 0.3)
    smooth(obj, np.maximum(weight, 1 - smoothstep(-0.30, -0.27, co[:, 0])), 10)


def back_and_belly(x):
    """The heights of the body outline's back and belly at `x`."""
    return (np.interp(x, *zip(*sorted(BODY_OUTLINE[:TOP_POINTS]))),
            np.interp(x, *zip(*sorted(BODY_OUTLINE[TOP_POINTS:]))))


# --- textures -------------------------------------------------------------------------------------

LUMINANCE = np.array([0.2126, 0.7152, 0.0722])


def fin_atlas(sample_scan):
    """The colours of the new median and pelvic fins, taken from the scan's fins seen from the side."""
    pixels = np.ones((ATLAS_SIZE, ATLAS_SIZE, 4))
    for name, (u0, u1, v0, v1) in TILES.items():
        curves = PELVIC_FIN if name == "pelvic" else MEDIAN_FINS[name]
        width, height = int((u1 - u0) * ATLAS_SIZE), int((v1 - v0) * ATLAS_SIZE)
        points = np.array([patch_point(*curves, (i + 0.5) / width, (j + 0.5) / height)
                           for j in range(height) for i in range(width)])
        x, z = points.T
        if name == "dorsal":
            # The new fin is folded lower than the scan's, whose colours reach higher above the back.
            top, _ = back_and_belly(x)
            z = top + (z - top) * 1.25
        colour = sample_scan(x, z, np.ones(len(x))).reshape(height, width, 3)
        u, v = np.meshgrid((np.arange(width) + 0.5) / width, (np.arange(height) + 0.5) / height)
        rays = {"tail": 34, "dorsal": 22, "anal": 12, "pelvic": 6}[name]
        ray = np.exp(-((((u * rays) % 1) - 0.5) / 0.16) ** 2)
        streak = fin_grain(u, v, rays * 4)
        if name == "tail":
            # Rose between grey rays, and the living fish's black tips.
            rose = np.array([0.70, 0.30, 0.24])
            grey = np.array([0.50, 0.42, 0.42])
            body = mix(np.broadcast_to(rose, u.shape + (3,)), grey, (1 - smoothstep(0.05, 0.45, v)) * 0.8)
            colour = mix(colour, body, np.full(u.shape, 0.35))
            tip = 1 - smoothstep(0.055, 0.085, points[:, 0].reshape(height, width) + 0.5)
            tip *= smoothstep(0.040, 0.055, np.abs(points[:, 1].reshape(height, width) - 0.005))
            colour = mix(colour, np.array([0.07, 0.04, 0.04]), 0.92 * tip)
        elif name == "dorsal":
            colour = mix(colour, np.array([0.60, 0.56, 0.48]), np.full(u.shape, 0.75))
        else:
            colour = mix(colour, np.array([0.66, 0.50, 0.46]), np.full(u.shape, 0.7))
        colour *= (1 - 0.16 * ray + 0.06 * streak)[..., None]
        row, column = int(v0 * ATLAS_SIZE), int(u0 * ATLAS_SIZE)
        pixels[row : row + height, column : column + width, :3] = colour
    image = bpy.data.images.new("fusilier_fins", ATLAS_SIZE, ATLAS_SIZE, alpha=True)
    image.pixels.foreach_set(np.clip(pixels, 0, 1).astype(np.float32).ravel())
    image.pack()
    return image


def paint_bands(colour, point, detail):
    """The living fish's bright lines along both flanks, wide and unbroken enough to show at its size in the
    tank, over the scan's scales (`detail`)."""
    x, z = point[..., 0], point[..., 2]
    # Narrowing into the tail stalk, and beginning behind the eye.
    taper = 0.55 + 0.45 * smoothstep(-0.31, -0.14, x)
    begun = 1 - smoothstep(0.34, 0.39, x)
    wobble = 0.0025 * value_noise(point, 0.012)

    xs, zs = zip(*BACK_LINE[::-1])
    back = smoothstep(-0.004, 0.006, z - np.interp(x, xs, zs) + wobble) * begun
    colour = mix(colour, BACK_COLOUR * detail[..., None], 0.7 * back)
    for line, half, paint in BANDS:
        xs, zs = zip(*line[::-1])
        distance = np.abs(z - np.interp(x, xs, zs) + wobble)
        amount = begun * (1 - smoothstep(half * taper - 0.006, half * taper + 0.005, distance))
        colour = mix(colour, np.array(paint) * detail[..., None], 0.88 * amount)
    return colour


def repaint(obj, images):
    """Cleans the baked maps: bruises and scratches gone, the belly silvery pink, the flank bluer."""
    base = read_image(images["basecolor"])
    normal = read_image(images["normal"])
    ao = read_image(images["ao"])
    vertices, weights, covered = texel_vertex_weights(obj, TEXTURE_SIZE)
    co = positions(obj)
    point = (co[vertices] * weights[..., None]).sum(2)
    x, y, z = point[..., 0], point[..., 1], point[..., 2]
    flat = np.array([0.5, 0.5, 1.0])

    # Damage is covered with clean scales from further back.
    sample = skin_sampler(obj, base.copy())
    damage = np.zeros(x.shape)
    sides = [(1, *SCAR_CENTRE, *SCAR_RADII), (-1, *SCAR_CENTRE, *SCAR_RADII), *SCRATCHES]
    for side, sx, sz, rx, rz in sides:
        amount = (1 - smoothstep(0.8, 1.15, ellipse_distance(point, (sx, sz), (rx, rz)))) * (y * side > 0.01)
        damage = np.maximum(damage, amount)
    where = covered & (damage > 0.002)
    p = point[where]
    clean = sample(p[:, 0] + CLONE_SHIFT, p[:, 2], np.where(p[:, 1] >= 0, 1.0, -1.0))
    base[where, :3] += (clean - base[where, :3]) * damage[where][:, None]
    normal[where, :3] += (flat - normal[where, :3]) * 0.6 * damage[where][:, None]

    top, bottom = back_and_belly(x)
    height = np.clip((z - bottom) / np.maximum(top - bottom, 0.02), 0, 1)
    colour = base[..., :3].copy()
    luminance = colour @ LUMINANCE

    # The belly: the dead fish's orange and red blotches give way to silver with a pink blush.
    smoothed = smoothed_in_side_view(point, luminance, covered, sigma=4.0)
    detail = np.clip((luminance + 0.1) / (smoothed + 0.1), 0.9, 1.1)
    belly = (1 - smoothstep(0.30, 0.52, height)) * (1 - smoothstep(0.30, 0.40, x))
    grain = value_noise(point, 0.02)
    silver = mix(np.array([0.97, 0.95, 0.94]), np.array([0.93, 0.77, 0.76]),
                 smoothstep(0.02, 0.30, height) * 0.4 + 0.12 * grain)
    silver *= (np.clip(smoothed / 0.84, 0.82, 1.04) * detail)[..., None]
    colour = mix(colour, silver, 0.85 * belly)
    # The gill cover and throat keep their pink, less orange.
    head = smoothstep(0.28, 0.36, x) * (1 - smoothstep(0.45, 0.62, height))
    grey = (colour @ LUMINANCE)[..., None]
    colour = mix(colour, mix(grey * np.array([1.08, 0.95, 0.97]), colour, np.full(x.shape, 0.55)), head)

    scales = smoothed_in_side_view(point, luminance, covered, sigma=3.0)
    detail = np.clip((luminance + 0.04) / (scales + 0.04), 0.55, 1.45) * (1 + 0.14 * value_noise(point, 0.006))
    colour = paint_bands(colour, point, detail)
    # Where the anal fin was cut off, the filled belly is ragged and dark.
    seam = (1 - smoothstep(0.006, 0.02, np.abs(z - bottom))) * smoothstep(-0.25, -0.22, x) * (1 - smoothstep(-0.05, -0.02, x))
    colour = mix(colour, np.array([0.80, 0.74, 0.73]) * (1 + 0.06 * grain)[..., None], 0.85 * seam)
    normal[..., :3] = mix(normal[..., :3], flat, seam)

    # The pectoral's black axil, at the top of its root.
    axil = 1 - smoothstep(0.3, 1.3, ellipse_distance(point, (0.271, -0.019), (0.007, 0.011)))
    colour = mix(colour, np.array([0.14, 0.10, 0.11]), 0.55 * axil * (np.abs(y) > 0.02))

    # Eye sockets: a narrow dusky rim under the new eye's edge.
    for side, (ex, ez) in EYES.items():
        from_axis = np.hypot(x - ex, z - ez) / EYE_RADIUS
        near = y * side > 0
        rim = near * (1 - smoothstep(1.08, 1.32, from_axis))
        colour = mix(colour, np.array([0.40, 0.28, 0.28]), 0.8 * rim)
        normal[..., :3] = mix(normal[..., :3], flat, near * (1 - smoothstep(1.0, 1.3, from_axis)))

    # Filled fin roots bake a normal that leans far over, which shows as specks.
    root = (1 - smoothstep(0.004, 0.012, np.minimum(np.abs(z - top), np.abs(z - bottom)))) * (x < 0.3)
    leaning = 1 - smoothstep(0.80, 0.92, normal[..., 2] * 2 - 1)
    normal[..., :3] = mix(normal[..., :3], flat, np.maximum(root, leaning))
    ao[..., :3] = np.maximum(ao[..., :3], np.maximum(0.6, np.maximum(root, damage))[..., None])

    base[..., :3] = colour
    write_image(images["basecolor"], np.clip(base, 0, 1))
    write_image(images["normal"], normal)
    write_image(images["ao"], ao)
    for name in ("normal", "ao"):
        images[name].scale(SMALL_MAP_SIZE, SMALL_MAP_SIZE)
        images[name].save()


# --- new fins --------------------------------------------------------------------------------------


def base_colour_image(material):
    """The scan's photograph on `material`, followed from its output: baking has rewired it to show only its base
    colour, as emission."""
    output = next(n for n in material.node_tree.nodes if n.type == "OUTPUT_MATERIAL" and n.is_active_output)
    emission = output.inputs["Surface"].links[0].from_node
    return emission.inputs["Color"].links[0].from_node.image


def median_fin_material(image):
    material = fin_material("fusilier_fins_skin", image)
    material.use_backface_culling = False
    material.surface_render_method = "DITHERED"
    tree = material.node_tree
    principled = tree.nodes["Principled BSDF"]
    for link in list(principled.inputs["Alpha"].links):
        tree.links.remove(link)
    principled.inputs["Roughness"].default_value = 0.45
    return material


def in_tile(part, name):
    co, faces, uvs, masks = part
    u0, u1, v0, v1 = TILES[name]
    # Half a texel in from the tile's edges, so that no neighbour bleeds in.
    inset = 1.5 / ATLAS_SIZE
    uvs = [(u0 + inset + u * (u1 - u0 - 2 * inset), v0 + inset + v * (v1 - v0 - 2 * inset)) for u, v in uvs]
    return co, faces, uvs, masks


def build_median_fins(material, segments, name):
    """The dorsal, anal and tail fins and the two pelvics. R = how much the fin ripples, 1 at a rim that does."""
    ripple = {"dorsal": 0.5, "anal": 0.5, "tail": 0.3}
    sheets = [
        in_tile(fin_patch(curves, segments[fin], lambda u, v, share=ripple[fin]: (share * v, 0.3 + 0.6 * v, 0.0, 1.0)), fin)
        for fin, curves in MEDIAN_FINS.items()
    ]
    for side in (1, -1):
        part = fin_patch(PELVIC_FIN, segments["pelvic"], lambda u, v: (0.2 * v, 0.4 + 0.5 * v, 0.0, 1.0),
                         y=lambda u, v: side * (PELVIC_Y[0] + (PELVIC_Y[1] - PELVIC_Y[0]) * v))
        sheets.append(in_tile(part, "pelvic"))
    return part_object(name, join_sheets(sheets), material)


def pectoral_material():
    def paint(u, v):
        pixels = np.ones(u.shape + (4,))
        streak = fin_grain(u, v, 60)
        pixels[..., :3] = np.array([0.72, 0.58, 0.50]) * (1 + 0.12 * streak)[..., None]
        root = 1 - smoothstep(0.03, 0.25, v)
        pixels[..., :3] = mix(pixels[..., :3], np.array([0.86, 0.68, 0.62]), root)
        # The tank's shader sets how clear the fin is; this is for other views of the model.
        # Soft where it leaves the flank and along its outer rays there.
        soft = smoothstep(0.0, 0.35, v) * smoothstep(0.0, 0.3, np.minimum(u, 1 - u) + v)
        pixels[..., 3] = (0.6 - 0.3 * smoothstep(0.3, 1.0, v)) * soft
        return pixels

    material = fin_material("fusilier_fin", texture("fusilier_pectoral", 128, 128, paint))
    material.use_backface_culling = False
    return material


def build_pectorals(body, material, segments, name):
    return pectoral_fans(body, name, material, segments, PECTORAL_BASE, PECTORAL_LENGTH, PECTORAL_PROFILE,
                         PECTORAL_ANGLES, PECTORAL_SWEEP, PECTORAL_RAYS)


def main():
    arguments = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    scan = arguments[0] if arguments else os.path.join(REPO, "assets-src/fusilier/scene.gltf")

    high = import_clean(scan)
    clean_scan(high, CHART_MATERIAL)
    to_fish_axes(high)
    body = duplicate(high, "fusilier_body")
    decimate_to(body, WORKING_TRIANGLES)
    remove_fins(body)
    decimate_to(body, BODY_TRIANGLES)
    close_holes(body)
    # A fixed thread count: with other bakes running, Cycles has deadlocked on this Mac.
    bpy.context.scene.render.threads_mode = "FIXED"
    bpy.context.scene.render.threads = 4
    bake_to(high, body, TEXTURE_SIZE, OUT_DIR)
    photograph = base_colour_image(next(s.material for s in high.material_slots if s.material.name != CHART_MATERIAL))
    photograph.scale(4096, 4096)
    atlas = fin_atlas(skin_sampler(high, read_image(photograph)))
    bpy.data.batch_remove([high])

    body.data.name = body.name
    skin = body.data.materials[0]
    skin.name = "fusilier_skin"
    skin.use_backface_culling = False
    skin.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.36
    next(n for n in skin.node_tree.nodes if n.type == "NORMAL_MAP").inputs["Strength"].default_value = NORMAL_STRENGTH
    images = {name: bpy.data.images[f"fusilier_body_{name}"] for name in ("basecolor", "normal", "ao")}

    iris = eye_image("fusilier_eye", EYE_STOPS, EYE_COLOURS, size=128)
    eyes = add_eyes(body, "fusilier_eyes", EYES, EYE_RADIUS, EYE_DOME, iris, rings=7, segments=32, socket_cuts=1)
    repaint(body, images)
    straighten(body, eyes)
    taper_stalk(body, *TAPER, TAPER_HEIGHT)

    co = positions(body)
    thin = 1 - smoothstep(0.006, 0.030, thickness_of(body))
    set_masks(body, np.c_[np.zeros(len(co)), thin, np.zeros(len(co)), np.ones(len(co))])

    fin_skin, pectoral_skin = median_fin_material(atlas), pectoral_material()
    fins = build_median_fins(fin_skin, FIN_SEGMENTS, "fusilier_fins")
    pectorals = build_pectorals(body, pectoral_skin, PECTORAL_SEGMENTS, "fusilier_pectorals")
    parts = [body, eyes, pectorals, fins]
    light = [
        light_version(body, LIGHT_BODY_TRIANGLES),
        light_version(eyes, LIGHT_EYE_TRIANGLES),
        build_pectorals(body, pectoral_skin, LIGHT_PECTORAL_SEGMENTS, "fusilier_pectorals_far"),
        build_median_fins(fin_skin, LIGHT_FIN_SEGMENTS, "fusilier_fins_far"),
    ]
    normalise(parts + light, by=parts)

    total = sum(triangle_count(obj) for obj in parts)
    light_total = sum(triangle_count(obj) for obj in light)
    print(f"fusilier: {' + '.join(str(triangle_count(obj)) for obj in parts)} = {total} triangles, "
          f"light {' + '.join(str(triangle_count(obj)) for obj in light)} = {light_total}")
    if total > MOST_TRIANGLES or light_total > MOST_LIGHT_TRIANGLES:
        raise RuntimeError(f"{total} and {light_total} triangles, wanted at most {MOST_TRIANGLES} and {MOST_LIGHT_TRIANGLES}")
    out = os.path.join(OUT_DIR, "fusilier.glb")
    export_glb(parts + light, out, export_vertex_color="ACTIVE")


main()
