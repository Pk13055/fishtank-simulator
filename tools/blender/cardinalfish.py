"""Rebuilds the Blackstripe Cardinalfish from its scan (ASSETS.md):

    blender -b --factory-startup --python-exit-code 1 -P tools/blender/cardinalfish.py -- [path/to/scene.gltf]
    tools/pack-assets.sh --uastc-base-colour assets-src/cardinalfish/build/cardinalfish.glb public/assets/cardinalfish.glb

The scan defaults to `assets-src/cardinalfish/scene.gltf`. The result is 1 unit long, centred, head toward +x.

The head and body are the scan's own, with the gaping mouth turned shut. All fins of the scan are torn, so they
are cut off and built new as single sheets with clean rims, and the eyes are new. The preserved specimen has
turned almost black: the colours of the living fish are painted anew, keeping only the scan's fine detail.
Ten of these swim together, hence the small triangle budget. All coordinates below are in the turned scan's
units, measured on this one scan.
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
    cut_and_fill,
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
    pectoral_fans,
    positions,
    read_image,
    remove_side_fins,
    scan_pectorals,
    set_masks,
    set_positions,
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
OUT_DIR = os.path.join(REPO, "assets-src/cardinalfish/build")
CHART_MATERIAL = "Material.001"
# Triangles while the fins are cut off, and of the finished body .
WORKING_TRIANGLES = 30000
BODY_TRIANGLES = 4150
TEXTURE_SIZE = 1024
SMALL_MAP_SIZE = 512
NORMAL_STRENGTH = 0.4
MOST_TRIANGLES = 6000
MOST_LIGHT_TRIANGLES = 1500

# Side-view (x, z) eye centres of the two sides (+1 = the fish's left, +y).
EYES = {1: (0.377, 0.015), -1: (0.377, 0.015)}
EYE_RADIUS = 0.041
EYE_DOME = 0.34
# From the middle (0) to the rim (1): the big black pupil, a thin gold ring, a coppery silver iris.
EYE_STOPS = (0.00, 0.57, 0.62, 0.68, 0.80, 0.90, 1.00)
EYE_COLOURS = (
    (0.010, 0.010, 0.016), (0.014, 0.014, 0.022), (0.90, 0.72, 0.42), (0.74, 0.60, 0.50),
    (0.56, 0.36, 0.28), (0.30, 0.17, 0.12), (0.16, 0.09, 0.07),
)

# The body in side view; what lies outside it is fin, and is cut off.
BODY_OUTLINE = [
    (0.490, 0.000), (0.459, 0.019), (0.324, 0.105), (0.270, 0.122), (0.184, 0.140), (0.162, 0.140),
    (0.054, 0.124), (0.022, 0.116), (-0.092, 0.068), (-0.189, 0.056), (-0.270, 0.061), (-0.319, 0.068),
    (-0.346, 0.054), (-0.352, -0.011), (-0.324, -0.070), (-0.270, -0.073), (-0.189, -0.070), (-0.097, -0.086),
    (0.000, -0.146), (0.054, -0.153), (0.119, -0.154), (0.216, -0.145), (0.297, -0.132), (0.378, -0.108),
    (0.432, -0.081), (0.470, -0.065), (0.505, -0.049), (0.496, -0.022),
]
# The scan's pectoral fins are the thin parts in this box that stand out sideways.
PECTORAL_X = (-0.04, 0.23)
PECTORAL_SEED_Y = 0.12
PECTORAL_MIN_Y = 0.088
PECTORAL_THICKNESS = 0.022
SCAR_CENTRE = (0.178, -0.068)
SCAR_RADII = (0.055, 0.045)
# The new pectorals.
PECTORAL_BASE = ((0.196, -0.046), (0.190, -0.086))
PECTORAL_LENGTH = 0.150
PECTORAL_PROFILE = (0.50, 0.74, 0.91, 1.0, 0.96, 0.86, 0.66)
PECTORAL_ANGLES = (math.radians(-26), math.radians(16))
PECTORAL_SWEEP = math.radians(27)
PECTORAL_RAYS = 6
# How many times the median fin look's count of rays each median fin and each pelvic has.
MEDIAN_FIN_RAY_SHARE = 2.0
PELVIC_RAY_SHARE = 0.7

# The new median fins, each as the four curves of `fin_patch`: (base, leading edge, rim, trailing edge).
MEDIAN_FINS = {
    "spiny_dorsal": (
        ((0.168, 0.125), (0.060, 0.112)),
        ((0.168, 0.125), (0.148, 0.160), (0.112, 0.188), (0.078, 0.197)),
        ((0.078, 0.197), (0.052, 0.192), (0.036, 0.174), (0.035, 0.150), (0.052, 0.130)),
        ((0.060, 0.112), (0.052, 0.130)),
    ),
    "soft_dorsal": (
        ((0.022, 0.104), (-0.082, 0.056)),
        ((0.022, 0.104), (-0.018, 0.155), (-0.056, 0.190), (-0.098, 0.204)),
        ((-0.098, 0.204), (-0.128, 0.198), (-0.146, 0.174), (-0.144, 0.141), (-0.125, 0.104), (-0.096, 0.071)),
        ((-0.082, 0.056), (-0.096, 0.071)),
    ),
    "anal": (
        ((-0.097, -0.070), (0.006, -0.132)),
        ((-0.097, -0.070), (-0.119, -0.124), (-0.138, -0.162), (-0.146, -0.194)),
        ((-0.146, -0.194), (-0.122, -0.212), (-0.084, -0.208), (-0.036, -0.186), (0.000, -0.157)),
        ((0.006, -0.132), (0.000, -0.157)),
    ),
    "tail": (
        ((-0.285, 0.052), (-0.285, -0.058)),
        ((-0.285, 0.052), (-0.325, 0.059), (-0.362, 0.076), (-0.404, 0.104), (-0.446, 0.114), (-0.480, 0.102)),
        ((-0.480, 0.102), (-0.492, 0.078), (-0.470, 0.048), (-0.442, 0.012), (-0.438, -0.008), (-0.446, -0.030),
         (-0.470, -0.064), (-0.490, -0.094), (-0.478, -0.116)),
        ((-0.285, -0.058), (-0.325, -0.066), (-0.362, -0.086), (-0.404, -0.117), (-0.446, -0.128), (-0.478, -0.116)),
    ),
}
PELVIC_FIN = (
    ((0.205, -0.132), (0.162, -0.140)),
    ((0.205, -0.132), (0.160, -0.168), (0.100, -0.182), (0.058, -0.178)),
    ((0.058, -0.178), (0.072, -0.165)),
    ((0.162, -0.140), (0.115, -0.150), (0.072, -0.165)),
)
# How far each pelvic stands out from the fish's middle plane, at its base and at its tip.
PELVIC_Y = (0.018, 0.048)
# Rays across and steps from base to rim of each new fin, in the full model and in the light one.
FIN_SEGMENTS = {"spiny_dorsal": (13, 6), "soft_dorsal": (16, 6), "anal": (16, 6), "tail": (24, 8), "pelvic": (6, 4)}
LIGHT_FIN_SEGMENTS = {"spiny_dorsal": (5, 2), "soft_dorsal": (5, 2), "anal": (5, 2), "tail": (8, 2), "pelvic": (2, 2)}
PECTORAL_SEGMENTS = (14, 6)
LIGHT_PECTORAL_SEGMENTS = (4, 2)
LIGHT_BODY_TRIANGLES = 1120
LIGHT_EYE_TRIANGLES = 100

# The tail stalk thins to an edge between these distances behind the middle, about this height.
TAPER = (0.250, 0.352)
TAPER_HEIGHT = -0.004
# The colour of the stalk's end and of the median fins' base, which the species' median fin look repeats.
STALK_COLOUR = np.array([0.68, 0.44, 0.32])
# The mouth: the lower jaw turns about this side-view hinge until the lips all but meet.
MOUTH_HINGE = (0.422, -0.057)
MOUTH_SHUT = math.radians(21)
# The gap between the jaws runs forward from the hinge at this slope.
MOUTH_SLOPE = math.tan(math.radians(17))

# The living fish's dark stripes, each as side-view (x, z) points from the head to the tail, and their half width.
STRIPES = (
    ((0.47, 0.022), (0.38, 0.078), (0.28, 0.095), (0.15, 0.096), (0.02, 0.080), (-0.10, 0.052), (-0.22, 0.038), (-0.36, 0.040)),
    ((0.50, -0.004), (0.386, 0.020), (0.25, 0.026), (0.10, 0.022), (-0.05, 0.010), (-0.20, -0.004), (-0.36, -0.008)),
    ((0.26, -0.052), (0.12, -0.066), (-0.02, -0.062), (-0.16, -0.052), (-0.36, -0.052)),
)
STRIPE_HALF_WIDTH = (0.0135, 0.0165, 0.0125)
# The stripe along the top of the back lies this far under the outline.
BACK_STRIPE_DEPTH = 0.012


def remove_fins(obj):
    """Cuts off every fin of the scan and closes the body."""
    thickness = thickness_of(obj)
    fin = scan_pectorals(obj, thickness, PECTORAL_X, PECTORAL_SEED_Y, PECTORAL_MIN_Y, PECTORAL_THICKNESS)
    remove_side_fins(obj, thickness, fin, SCAR_CENTRE, SCAR_RADII, PECTORAL_X[1])
    co = positions(obj)
    cut = outside_distance(co[:, [0, 2]], BODY_OUTLINE) > 0.002
    # The pelvics lie beside the belly, partly inside its side view.
    thickness = thickness_of(obj)
    x, z = co[:, 0], co[:, 2]
    cut |= (x > 0.03) & (x < 0.22) & (z < -0.125) & (thickness < 0.018)
    if cut.sum() < 1000:
        raise RuntimeError(f"found only {cut.sum()} fin vertices")
    cut_and_fill(obj, cut)
    co = positions(obj)
    _, distance = outline_edge(co[:, [0, 2]])
    # The cuts follow the old triangles; round off their zigzags.
    smooth(obj, 1 - smoothstep(0.006, 0.018, distance), 10)


def outline_edge(points):
    """The nearest point of the body outline for each (x, z), and its distance."""
    distance = np.full(len(points), np.inf)
    closest = points.copy()
    corners = np.array(BODY_OUTLINE + BODY_OUTLINE[:1])
    for a, b in zip(corners[:-1], corners[1:]):
        edge = b - a
        on = a + np.clip((points - a) @ edge / (edge @ edge), 0, 1)[:, None] * edge
        away = np.linalg.norm(points - on, axis=1)
        closer = away < distance
        distance[closer], closest[closer] = away[closer], on[closer]
    return closest, distance


def shut_mouth(obj):
    co = positions(obj)
    x, z = co[:, 0], co[:, 2]
    hinge_x, hinge_z = MOUTH_HINGE
    gap = hinge_z + (x - hinge_x) * MOUTH_SLOPE
    weight = smoothstep(hinge_x - 0.045, hinge_x + 0.012, x) * (1 - smoothstep(-0.004, 0.004, z - gap))
    angle = MOUTH_SHUT * weight
    dx, dz = x - hinge_x, z - hinge_z
    co[:, 0] = hinge_x + dx * np.cos(angle) - dz * np.sin(angle)
    co[:, 2] = hinge_z + dx * np.sin(angle) + dz * np.cos(angle)
    set_positions(obj, co)


# --- textures -------------------------------------------------------------------------------------

LUMINANCE = np.array([0.2126, 0.7152, 0.0722])


def line_distance(x, z, line):
    """Distance in z from the polyline `line`, which runs from the head (+x) to the tail."""
    xs, zs = zip(*line[::-1])
    return np.abs(z - np.interp(x, xs, zs))


def repaint(obj, images):
    """Paints the living fish's colours over the baked map, keeping the scan's scales and head detail."""
    base = read_image(images["basecolor"])
    normal = read_image(images["normal"])
    ao = read_image(images["ao"])
    vertices, weights, covered = texel_vertex_weights(obj, TEXTURE_SIZE)
    co = positions(obj)
    point = (co[vertices] * weights[..., None]).sum(2)
    x, y, z = point[..., 0], point[..., 1], point[..., 2]

    scan = base[..., :3] @ LUMINANCE
    around = smoothed_in_side_view(point, scan, covered, sigma=3.0)
    detail = np.clip((scan + 0.035) / (around + 0.035), 0.72, 1.35)

    # The outline's top and bottom at each x.
    upper = sorted(BODY_OUTLINE[:13])
    lower = sorted(BODY_OUTLINE[13:])
    top = np.interp(x, *zip(*upper))
    bottom = np.interp(x, *zip(*lower))
    height = np.clip((z - bottom) / np.maximum(top - bottom, 0.02), 0, 1)

    grain = value_noise(point, 0.012) * 0.55 + value_noise(point, 0.004) * 0.45
    # Coppery brown above, pinkish on the flank, silvery pink below.
    stops = (0.0, 0.22, 0.45, 0.72, 1.0)
    colours = np.array([(0.90, 0.71, 0.71), (0.86, 0.65, 0.59), (0.72, 0.49, 0.38), (0.55, 0.35, 0.25), (0.35, 0.21, 0.15)])
    colour = np.stack([np.interp(height, stops, colours[:, c]) for c in range(3)], -1)
    head = smoothstep(0.24, 0.34, x)
    colour = mix(colour, colour * np.array([0.98, 0.91, 0.84]), head)
    # Both jaws are coppery, not the belly's silvery pink.
    colour = mix(colour, np.array([0.55, 0.33, 0.24]), 0.75 * smoothstep(0.40, 0.47, x))
    colour *= (1 + 0.07 * grain)[..., None]

    # The stripes, broken softly along their edges as the scales break them.
    wobble = 0.0022 * value_noise(point, 0.014)
    stripe = np.zeros(x.shape)
    for line, half in zip(STRIPES, STRIPE_HALF_WIDTH):
        narrow = half * (0.75 + 0.25 * smoothstep(-0.36, -0.1, x)) * (0.65 + 0.35 * (1 - smoothstep(0.36, 0.46, x)))
        begun = 1 - smoothstep(line[0][0] - 0.05, line[0][0], x)
        stripe = np.maximum(stripe, begun * (1 - smoothstep(narrow - 0.004, narrow + 0.005, line_distance(x, z, line) + wobble)))
    back = 1 - smoothstep(BACK_STRIPE_DEPTH, BACK_STRIPE_DEPTH + 0.01, top - z + wobble)
    stripe = np.maximum(stripe, back)
    dark = np.array([0.20, 0.085, 0.06]) * (1 + 0.12 * grain)[..., None]
    colour = mix(colour, dark, 0.94 * stripe)

    # The silvery sheen on the gill cover and along the belly, as on the scan.
    sheen = np.exp(-(((x - 0.29) / 0.055) ** 2 + ((z + 0.055) / 0.04) ** 2))
    # The whole underside, so that no darker strip is left along its middle.
    belly = (1 - smoothstep(0.03, 0.055, z - bottom)) * smoothstep(-0.04, 0.04, x) * (1 - smoothstep(0.34, 0.46, x))
    colour = mix(colour, np.array([0.86, 0.82, 0.84]), 0.45 * np.maximum(sheen * (1 - stripe), belly * 0.8))

    # Along the underside's middle the specimen has a dark seam, which the living fish has not.
    seam = (1 - smoothstep(0.012, 0.03, np.abs(y))) * (1 - smoothstep(0.12, 0.3, height))
    colour *= (1 + (detail - 1) * (0.55 + 0.25 * head) * (1 - seam))[..., None]

    # The mouth's line, and the dark tip of the snout.
    hinge_x, hinge_z = MOUTH_HINGE
    lip = hinge_z + (x - hinge_x) * (0.034 / 0.064)
    mouth = np.exp(-(((z - lip) / 0.0035) ** 2)) * smoothstep(hinge_x - 0.02, hinge_x + 0.005, x)
    colour = mix(colour, np.array([0.28, 0.12, 0.09]), 0.8 * mouth)

    # The stripes fade and the stalk ends wholly in the colour of the tail fin's base, so that the fin grows
    # out of it.
    stalk = smoothstep(0.235, 0.325, -x)
    colour = mix(colour, STALK_COLOUR * ((1.12 - 0.3 * height) * (1 + 0.07 * grain))[..., None], stalk)
    normal[..., :3] = mix(normal[..., :3], np.array([0.5, 0.5, 1.0]), stalk)

    # Eye sockets: a dusky rim under the new eye's edge.
    flat = np.array([0.5, 0.5, 1.0])
    for side, (ex, ez) in EYES.items():
        from_axis = np.hypot(x - ex, z - ez) / EYE_RADIUS
        near = y * side > 0
        rim = near * (1 - smoothstep(1.06, 1.3, from_axis))
        colour = mix(colour, np.array([0.30, 0.15, 0.10]), 0.75 * rim)
        normal[..., :3] = mix(normal[..., :3], flat, near * (1 - smoothstep(1.0, 1.25, from_axis)))

    # Filled fin roots and the scars bake a normal that leans far over, which shows as specks.
    _, from_edge = outline_edge(point[..., [0, 2]].reshape(-1, 2))
    from_edge = from_edge.reshape(x.shape)
    scar = np.maximum(
        1 - smoothstep(0.006, 0.022, from_edge),
        1 - smoothstep(0.9, 1.3, np.hypot((x - SCAR_CENTRE[0]) / SCAR_RADII[0], (z - SCAR_CENTRE[1]) / SCAR_RADII[1])),
    )
    leaning = 1 - smoothstep(0.80, 0.92, normal[..., 2] * 2 - 1)
    normal[..., :3] = mix(normal[..., :3], flat, np.maximum(scar, leaning))
    ao[..., :3] = np.maximum(ao[..., :3], np.maximum(np.maximum(0.55, scar), stalk)[..., None])

    base[..., :3] = colour
    write_image(images["basecolor"], np.clip(base, 0, 1))
    write_image(images["normal"], normal)
    write_image(images["ao"], ao)
    for name in ("normal", "ao"):
        images[name].scale(SMALL_MAP_SIZE, SMALL_MAP_SIZE)
        images[name].save()


def band_the_eye(image):
    """The living fish's middle stripe runs through its eye."""
    pixels = read_image(image)
    size = pixels.shape[0]
    y, x = (np.mgrid[0:size, 0:size] + 0.5) / size * 2 - 1
    band = np.exp(-((y / 0.22) ** 2)) * smoothstep(0.62, 0.70, np.hypot(x, y))
    pixels[..., :3] = mix(pixels[..., :3], np.array([0.17, 0.07, 0.05]), 0.8 * band)
    image.pixels.foreach_set(pixels.astype(np.float32).ravel())
    image.pack()
    return image


# --- new fins --------------------------------------------------------------------------------------


def median_fin_image():
    """A thin brownish-red fin, paler toward the rim: u across it, v from the base to the rim. The tank's shader
    draws the rays and sets how clear it is; the fine rays and the alpha here are for other views of the model."""

    def paint(u, v):
        pixels = np.ones(u.shape + (4,))
        streak = fin_grain(u, v, 44)
        # The stalk's colour out to where the fin leaves it.
        colour = np.stack([np.interp(v, (0.0, 0.3, 0.62, 1.0), (base, base, *outer)) for base, outer in zip(
            STALK_COLOUR, ((0.60, 0.80), (0.22, 0.50), (0.15, 0.41)))], -1)
        ray = np.exp(-((((u * 16) % 1) - 0.5) / 0.10) ** 2)
        pixels[..., :3] = colour * (1 - 0.22 * ray + 0.08 * streak)[..., None]
        pixels[..., 3] = 0.85 - 0.4 * smoothstep(0.1, 1.0, v) + 0.15 * ray
        return pixels

    return texture("cardinalfish_fins", 256, 256, paint)


def median_fin_material():
    material = fin_material("cardinalfish_median_fin", median_fin_image())
    material.use_backface_culling = False
    return material


def build_median_fins(material, segments, name):
    """Both dorsals, the anal fin, the tail and the two pelvics. R = 0 at the base to 1 at the rim, which
    ripples; A = the distance to the nearer side edge in u, by which the shader softens that edge."""

    def masks(u, v):
        return (v, 0.35 + 0.65 * v, 0.0, min(u, 1 - u))

    def rays_along_u(part, share):
        # The shader draws the look's count of rays for each unit of u.
        co, faces, uvs, part_masks = part
        return co, faces, [(u * share, v) for u, v in uvs], part_masks

    sheets = [rays_along_u(fin_patch(curves, segments[fin], masks), MEDIAN_FIN_RAY_SHARE)
              for fin, curves in MEDIAN_FINS.items()]
    for side in (1, -1):
        # Its base is under the belly, so it starts as clear as a fin is some way out, and shows its rays.
        part = fin_patch(PELVIC_FIN, segments["pelvic"], lambda u, v: masks(u, 0.4 + 0.6 * v),
                         y=lambda u, v: side * (PELVIC_Y[0] + (PELVIC_Y[1] - PELVIC_Y[0]) * v))
        # A small fin with few rays, or they would close up and fade away.
        sheets.append(rays_along_u(part, PELVIC_RAY_SHARE))
    return part_object(name, join_sheets(sheets), material)


def pectoral_material():
    def paint(u, v):
        pixels = np.ones(u.shape + (4,))
        streak = fin_grain(u, v, 50)
        pixels[..., :3] = np.array([0.76, 0.42, 0.31]) * (1 + 0.10 * streak)[..., None]
        root = 1 - smoothstep(0.05, 0.35, v)
        pixels[..., :3] = mix(pixels[..., :3], np.array([0.70, 0.46, 0.34]), root)
        # Soft where it leaves the flank and along its outer rays there; the tank's shader does the same.
        soft = smoothstep(0.0, 0.35, v) * smoothstep(0.0, 0.3, np.minimum(u, 1 - u) + v)
        pixels[..., 3] = (0.6 - 0.3 * smoothstep(0.3, 1.0, v)) * soft
        return pixels

    material = fin_material("cardinalfish_fin", texture("cardinalfish_pectoral", 128, 128, paint))
    material.use_backface_culling = False
    return material


def build_pectorals(body, material, segments, name):
    return pectoral_fans(body, name, material, segments, PECTORAL_BASE, PECTORAL_LENGTH, PECTORAL_PROFILE,
                         PECTORAL_ANGLES, PECTORAL_SWEEP, PECTORAL_RAYS)


def main():
    arguments = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    scan = arguments[0] if arguments else os.path.join(REPO, "assets-src/cardinalfish/scene.gltf")

    high = import_clean(scan)
    clean_scan(high, CHART_MATERIAL)
    to_fish_axes(high)
    body = duplicate(high, "cardinalfish_body")
    decimate_to(body, WORKING_TRIANGLES)
    remove_fins(body)
    decimate_to(body, BODY_TRIANGLES)
    # The scan's skin is lumpy, which shows along the belly at this size; the scales come back in the normal map.
    smooth(body, np.ones(len(body.data.vertices)), 8)
    # A fixed thread count: with other bakes running, Cycles has deadlocked on this Mac.
    bpy.context.scene.render.threads_mode = "FIXED"
    bpy.context.scene.render.threads = 4
    bake_to(high, body, TEXTURE_SIZE, OUT_DIR)
    bpy.data.batch_remove([high])

    body.data.name = body.name
    skin = body.data.materials[0]
    skin.name = "cardinalfish_skin"
    skin.use_backface_culling = False
    skin.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.42
    next(n for n in skin.node_tree.nodes if n.type == "NORMAL_MAP").inputs["Strength"].default_value = NORMAL_STRENGTH
    images = {name: bpy.data.images[f"cardinalfish_body_{name}"] for name in ("basecolor", "normal", "ao")}

    iris = band_the_eye(eye_image("cardinalfish_eye", EYE_STOPS, EYE_COLOURS, size=128))
    eyes = add_eyes(body, "cardinalfish_eyes", EYES, EYE_RADIUS, EYE_DOME, iris, rings=5, segments=20, socket_cuts=0)
    repaint(body, images)
    # Shut after painting: the paint goes with the surface.
    shut_mouth(body)
    straighten(body, eyes)
    taper_stalk(body, *TAPER, TAPER_HEIGHT)

    co = positions(body)
    # The pinched stalk end is thin only to the eye: light through it, or along its edge, would outline it.
    thin = (1 - smoothstep(0.008, 0.040, thickness_of(body))) * (1 - smoothstep(0.22, 0.30, -co[:, 0]))
    set_masks(body, np.c_[np.zeros(len(co)), thin, np.zeros(len(co)), np.ones(len(co))])

    fin_skin, pectoral_skin = median_fin_material(), pectoral_material()
    fins = build_median_fins(fin_skin, FIN_SEGMENTS, "cardinalfish_fins")
    pectorals = build_pectorals(body, pectoral_skin, PECTORAL_SEGMENTS, "cardinalfish_pectorals")
    parts = [body, eyes, pectorals, fins]
    light = [
        light_version(body, LIGHT_BODY_TRIANGLES),
        light_version(eyes, LIGHT_EYE_TRIANGLES),
        build_pectorals(body, pectoral_skin, LIGHT_PECTORAL_SEGMENTS, "cardinalfish_pectorals_far"),
        build_median_fins(fin_skin, LIGHT_FIN_SEGMENTS, "cardinalfish_fins_far"),
    ]
    normalise(parts + light, by=parts)

    total = sum(triangle_count(obj) for obj in parts)
    light_total = sum(triangle_count(obj) for obj in light)
    print(f"cardinalfish: {' + '.join(str(triangle_count(obj)) for obj in parts)} = {total} triangles, "
          f"light {' + '.join(str(triangle_count(obj)) for obj in light)} = {light_total}")
    if total > MOST_TRIANGLES or light_total > MOST_LIGHT_TRIANGLES:
        raise RuntimeError(f"{total} and {light_total} triangles, wanted at most {MOST_TRIANGLES} and {MOST_LIGHT_TRIANGLES}")
    out = os.path.join(OUT_DIR, "cardinalfish.glb")
    export_glb(parts + light, out, export_vertex_color="ACTIVE")


main()
