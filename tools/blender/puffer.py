"""Rebuilds Valentin's Sharpnose Puffer from its scan (ASSETS.md):

    blender -b --factory-startup --python-exit-code 1 -P tools/blender/puffer.py -- [path/to/scene.gltf]
    tools/pack-assets.sh assets-src/puffer/build/puffer.glb public/assets/puffer.glb

The scan defaults to `assets-src/puffer/scene.gltf`. The result is 1 unit long, centred, head toward +x.

The body, the snout, the beak and the colours are the scan's own. All its fins are cut off and built new: the
folded tail as a spread fan, and the pectorals, dorsal and anal fins, which the fish rows with, as thin clear
fans (see rowing_fish.py). The eyes are new, with the fine lines round them, and the pectoral scars are painted
over. All coordinates below are in the turned scan's units, measured on this one scan.
"""

import math
import os
import sys

import bpy
import numpy as np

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
OUT_DIR = os.path.join(REPO, "assets-src/puffer/build")
CHART_MATERIAL = "Material.001"
# Triangles while the fins are cut off, and of the finished body before the eye sockets are subdivided.
WORKING_TRIANGLES = 50000
BODY_TRIANGLES = 9800
TEXTURE_SIZE = 2048
SMALL_MAP_SIZE = 1024
NORMAL_STRENGTH = 0.55
MOST_TRIANGLES = 14000
MOST_LIGHT_TRIANGLES = 4000

# Side-view (x, z) eye centres of the two sides (+1 = the fish's left, +y).
EYES = {1: (0.283, 0.089), -1: (0.283, 0.089)}
EYE_RADIUS = 0.0265
EYE_DOME = 0.36
# Where the eyes look, in eye radii: a little toward the snout and down.
EYE_GAZE = (0.16, -0.04)
# From the middle of the pupil outward, as on the scan and blended softly: black, a narrow green-gold ring that
# runs into dark green, the orange-brown iris, and a dark rim.
EYE_STOPS = (0.00, 0.38, 0.45, 0.54, 0.66, 0.76, 0.86, 0.94, 1.00)
EYE_COLOURS = (
    (0.006, 0.009, 0.012), (0.010, 0.016, 0.018), (0.36, 0.36, 0.11), (0.09, 0.17, 0.09), (0.40, 0.17, 0.03),
    (0.66, 0.28, 0.035), (0.34, 0.14, 0.025), (0.10, 0.05, 0.02), (0.03, 0.02, 0.012),
)

# The body in side view; what lies outside it is fin, and is cut off.
BODY_OUTLINE = [
    (0.51, -0.010), (0.470, 0.032), (0.440, 0.047), (0.400, 0.074), (0.360, 0.100), (0.320, 0.124),
    (0.280, 0.139), (0.240, 0.148), (0.200, 0.161), (0.140, 0.167), (0.050, 0.166), (-0.020, 0.160),
    (-0.060, 0.143), (-0.110, 0.109), (-0.160, 0.092), (-0.220, 0.072), (-0.270, 0.064),
    (-0.298, 0.046), (-0.310, 0.000), (-0.298, -0.044), (-0.270, -0.063), (-0.220, -0.073), (-0.170, -0.091), (-0.110, -0.130), (-0.060, -0.158), (0.000, -0.186),
    (0.080, -0.208), (0.160, -0.202), (0.240, -0.162), (0.320, -0.124), (0.400, -0.091), (0.470, -0.055),
]
# The scan's tail fin begins here; the body's end thins to an edge between these distances behind the middle.
TAIL_FROM = -0.310
TAPER = (0.228, 0.320)
# The scan's pectoral fins are the thin parts in this box that stand out sideways.
PECTORAL_X = (0.08, 0.26)
PECTORAL_SEED_Y = 0.140
PECTORAL_MIN_Y = 0.085
PECTORAL_THICKNESS = 0.022
SCAR_CENTRE = (0.192, 0.026)
SCAR_RADII = (0.046, 0.085)
# The new pectorals: rounded fans.
PECTORAL_BASE = ((0.206, 0.044), (0.192, -0.028))
PECTORAL_LENGTH = 0.118
PECTORAL_PROFILE = (0.66, 0.86, 0.98, 1.0, 0.90, 0.66)
PECTORAL_ANGLES = (math.radians(-40), math.radians(36))
PECTORAL_SWEEP = math.radians(36)
PECTORAL_RAYS = 11

# The new fins, each as the four curves of `patch_point`: (base, leading edge, rim, trailing edge).
DORSAL = (
    ((-0.048, 0.136), (-0.082, 0.114), (-0.120, 0.092)),
    ((-0.048, 0.136), (-0.062, 0.180), (-0.088, 0.206)),
    ((-0.088, 0.206), (-0.132, 0.220), (-0.170, 0.202), (-0.184, 0.164)),
    ((-0.120, 0.092), (-0.158, 0.116), (-0.184, 0.164)),
)
ANAL = (
    ((-0.098, -0.124), (-0.134, -0.098), (-0.176, -0.078)),
    ((-0.098, -0.124), (-0.116, -0.165), (-0.146, -0.188)),
    ((-0.146, -0.188), (-0.190, -0.194), (-0.224, -0.174), (-0.232, -0.138)),
    ((-0.176, -0.078), (-0.212, -0.100), (-0.232, -0.138)),
)
TAIL = (
    ((-0.248, 0.050), (-0.248, -0.048)),
    ((-0.248, 0.050), (-0.300, 0.053), (-0.360, 0.070), (-0.425, 0.090), (-0.466, 0.087)),
    ((-0.466, 0.087), (-0.496, 0.056), (-0.506, 0.004), (-0.496, -0.050), (-0.464, -0.081)),
    ((-0.248, -0.048), (-0.300, -0.051), (-0.360, -0.067), (-0.425, -0.084), (-0.464, -0.081)),
)
# The fin atlas: each fin's tile as (u from, u to, v from, v to), and its number of rays.
TILES = {"tail": (0.0, 1.0, 0.0, 0.5), "dorsal": (0.0, 0.5, 0.5, 1.0), "anal": (0.5, 1.0, 0.5, 1.0)}
RAYS = {"tail": 12, "dorsal": 11, "anal": 10}
ATLAS_SIZE = 512
# Rays across and steps from base to rim of each new fin, in the full model and in the light one.
FIN_SEGMENTS = {"dorsal": (16, 8), "anal": (16, 8), "tail": (28, 10)}
LIGHT_FIN_SEGMENTS = {"dorsal": (5, 3), "anal": (5, 3), "tail": (8, 4)}
PECTORAL_SEGMENTS = (22, 9)
LIGHT_PECTORAL_SEGMENTS = (6, 3)
LIGHT_BODY_TRIANGLES = 3200
LIGHT_EYE_TRIANGLES = 220

# Damage painted over with clean skin from nearby, as (side or 0 for both, centre, radii, shift to the clean skin).
BLEMISHES = (
    (0, (0.195, 0.012), (0.040, 0.066), (-0.068, 0.0)),  # the pectorals' stumps and shadows
    (1, (0.280, -0.043), (0.040, 0.040), (0.062, 0.0)),  # pale flakes on the cheek
    (-1, (0.232, -0.004), (0.028, 0.028), (0.060, -0.012)),
    (0, (0.112, 0.091), (0.020, 0.018), (-0.014, 0.030)),  # where the pectorals' tips touched the back
)


def remove_fins(obj):
    """Cuts off every fin of the scan and closes the body."""
    thickness = thickness_of(obj)
    fin = scan_pectorals(obj, thickness, PECTORAL_X, PECTORAL_SEED_Y, PECTORAL_MIN_Y, PECTORAL_THICKNESS)
    # The fins' far tips, which the region grown from their middles can miss.
    co = positions(obj)
    x, y, z = co.T
    fin |= (thickness < 0.02) & (np.abs(y) > 0.05) & (x > 0.05) & (x < 0.26) & (z > -0.08) & (z < 0.14)
    remove_side_fins(obj, thickness, fin, SCAR_CENTRE, SCAR_RADII, PECTORAL_X[1])
    co = positions(obj)
    cut = cut_tail_and_outside(co, outside_distance(co[:, [0, 2]], BODY_OUTLINE), TAIL_FROM, -0.04)
    if cut.sum() < 1000:
        raise RuntimeError(f"found only {cut.sum()} fin vertices")
    cut_and_fill(obj, cut)
    co = positions(obj)
    x, z = co[:, 0], co[:, 2]
    # The cuts follow the old triangles; round off their zigzags.
    edge = np.abs(outside_distance(co[:, [0, 2]], BODY_OUTLINE))
    inner = np.abs(z) > 0.05
    smooth(obj, np.maximum((edge < 0.008) * inner * (x < -0.04), smoothstep(0.25, 0.28, -x)).astype(float), 10)
    # A spur of the dorsal stands up at its foot: press it under the outline of the back.
    co = positions(obj)
    x, z = co[:, 0], co[:, 2]
    top = np.interp(x, *zip(*sorted(point for point in BODY_OUTLINE if point[1] > 0.03 and -0.23 < point[0] < 0.06)))
    foot = (x > -0.2) & (x < -0.02) & (z > top - 0.004)
    co[:, 2] = np.where(foot, np.minimum(z, top - 0.002), z)
    set_positions(obj, co)
    smooth(obj, ((x > -0.21) & (x < -0.01) & (z > top - 0.02)).astype(float), 24)


# --- textures -------------------------------------------------------------------------------------

LUMINANCE = np.array([0.2126, 0.7152, 0.0722])


def eye_lines(point, grain):
    """How much of each texel is one of the fine broken lines that run back from the living fish's eyes."""
    amount = np.zeros(point.shape[:-1])
    for side, (ex, ez) in EYES.items():
        dx, dz = point[..., 0] - ex, point[..., 2] - ez
        distance = np.hypot(dx, dz) / EYE_RADIUS
        angle = np.arctan2(dz, dx)
        line = np.cos(angle * 19 + 2.6 * grain + 1.3 * distance)
        reach = smoothstep(1.15, 1.35, distance) * (1 - smoothstep(1.7, 2.4, distance + 0.5 * grain))
        # Behind and below the eye; the snout and crown have next to none.
        where = np.clip(0.55 - 0.65 * np.cos(angle), 0, 1) * (1 - 0.8 * smoothstep(0.35, 0.8, np.sin(angle)))
        amount = np.maximum(amount, smoothstep(0.72, 0.95, line) * reach * where * (point[..., 1] * side > 0))
    return amount


def repaint(obj, images):
    """Cleans the baked maps and gives the colours the life of the living fish."""
    base = read_image(images["basecolor"])
    normal = read_image(images["normal"])
    ao = read_image(images["ao"])
    vertices, weights, covered = texel_vertex_weights(obj, TEXTURE_SIZE)
    co = positions(obj)
    point = (co[vertices] * weights[..., None]).sum(2)
    x, y, z = point[..., 0], point[..., 1], point[..., 2]
    flat = np.array([0.5, 0.5, 1.0])

    sample = skin_sampler(obj, base.copy())
    damage = np.zeros(x.shape)
    for side, centre, radii, shift in BLEMISHES:
        amount = (1 - smoothstep(0.75, 1.2, ellipse_distance(point, centre, radii))) * (np.abs(y) > 0.03)
        if side:
            amount = amount * (y * side > 0)
        where = covered & (amount > 0.002)
        p = point[where]
        clean = sample(p[:, 0] + shift[0], p[:, 2] + shift[1], np.where(p[:, 1] >= 0, 1.0, -1.0))
        base[where, :3] += (clean - base[where, :3]) * amount[where][:, None]
        normal[where, :3] += (flat - normal[where, :3]) * 0.7 * amount[where][:, None]
        damage = np.maximum(damage, amount)

    colour = base[..., :3].copy()
    luminance = colour @ LUMINANCE
    # The orange spots and the yellow between the saddles a little richer; the pale belly stays.
    warmth = smoothstep(0.08, 0.3, colour[..., 0] - colour[..., 2])
    grey = (colour @ LUMINANCE)[..., None]
    colour = mix(colour, grey + (colour - grey) * np.array([1.18, 1.2, 1.2]), warmth)
    # The belly and throat, which the specimen's mucus dulls: cleaner cream.
    pale = smoothstep(0.42, 0.62, luminance) * (1 - warmth) * (z < 0.0)
    colour = mix(colour, np.minimum(colour * np.array([1.07, 1.08, 1.06]), 1), pale)

    # At true size the saddles and the ground between them blur together: the saddles darker, the ground lighter.
    saddle = 1 - smoothstep(0.06, 0.2, colour @ LUMINANCE)
    ground = smoothstep(0.2, 0.42, colour @ LUMINANCE) * smoothstep(-0.02, 0.05, z)
    colour = colour * (1 - 0.4 * saddle)[..., None]
    colour = mix(colour, 1 - (1 - colour) * np.array([0.82, 0.82, 0.86]), ground * smoothstep(0.05, 0.2, colour[..., 0] - colour[..., 2]))

    # The fine lines round the eyes.
    grain = value_noise(point, 0.012)
    lines = eye_lines(point, grain)
    colour = mix(colour, mix(np.array([0.10, 0.34, 0.34]), np.array([0.52, 0.54, 0.16]), np.clip(0.5 + grain, 0, 1)), 0.8 * lines)

    # Eye sockets: a narrow dark rim under the new eye's edge.
    for side, (ex, ez) in EYES.items():
        from_axis = np.hypot(x - ex, z - ez) / EYE_RADIUS
        near = y * side > 0
        rim = near * (1 - smoothstep(1.06, 1.24, from_axis))
        brow = smoothstep(-0.3, 0.8, (z - ez) / EYE_RADIUS)
        colour = mix(colour, mix(np.array([0.30, 0.15, 0.03]), np.array([0.07, 0.04, 0.02]), brow), 0.85 * rim)
        normal[..., :3] = mix(normal[..., :3], flat, near * (1 - smoothstep(1.0, 1.3, from_axis)))

    # Filled fin roots bake a normal that leans far over, which shows as specks.
    root = (1 - smoothstep(0.002, 0.012, np.abs(outside_distance_texels(point)))) * (x < -0.04)
    leaning = 1 - smoothstep(0.75, 0.90, normal[..., 2] * 2 - 1)
    normal[..., :3] = mix(normal[..., :3], flat, np.maximum(np.maximum(root, leaning), smoothstep(0.26, 0.28, -x)))
    ao[..., :3] = np.maximum(ao[..., :3], np.maximum(0.62, np.maximum(root, damage))[..., None])

    base[..., :3] = colour
    write_image(images["basecolor"], np.clip(base, 0, 1))
    write_image(images["normal"], normal)
    write_image(images["ao"], ao)
    for name in ("normal", "ao"):
        images[name].scale(SMALL_MAP_SIZE, SMALL_MAP_SIZE)
        images[name].save()


def outside_distance_texels(point):
    """How near each texel is to the body outline's edge where a fin was cut: 0 inside, away from it."""
    result = np.full(point.shape[:-1], 1.0)
    for curves in (DORSAL, ANAL):
        base = np.array(curves[0])
        for a, b in zip(base[:-1], base[1:]):
            edge = b - a
            offset = point[..., [0, 2]] - a
            along = np.clip(offset @ edge / (edge @ edge), 0, 1)
            result = np.minimum(result, np.linalg.norm(offset - along[..., None] * edge, axis=-1))
    return result


# --- new fins --------------------------------------------------------------------------------------


def paint_fin(fin, u, v):
    pixels = np.ones(u.shape + (4,))
    count = RAYS[fin]
    ray = rays(u, v, count, 0.13)
    streak = fin_grain(u, v, count * 5)
    if fin == "tail":
        # Yellow going to orange at the rim, between the dark edges that carry the saddles' colour along it.
        colour = mix(np.array([0.72, 0.55, 0.10]), np.array([0.93, 0.56, 0.05]), smoothstep(0.35, 0.9, v))
        colour = mix(colour, np.array([0.50, 0.30, 0.04]), 0.75 * ray)
        alpha = 0.74 - 0.36 * smoothstep(0.2, 0.85, v) + 0.26 * ray
        # The dark edges are ragged, run into the rays and fade before the rim.
        patchy = value_noise(np.stack([u * 9, v * 9, u * 0], -1), 1.0)
        edge = np.minimum(u, 1 - u) + 0.045 * patchy + 0.02 * streak - 0.035 * ray
        margin = (1 - smoothstep(0.02, 0.17, edge)) * (1 - 0.6 * smoothstep(0.6, 1.0, v))
        colour = mix(colour, np.array([0.13, 0.075, 0.03]), margin)
        alpha = alpha + (0.9 - alpha) * margin
        # It grows out of the body: the spotted cream skin of the stalk runs into it and thins away.
        root = 1 - smoothstep(0.08, 0.34, v + 0.05 * streak)
        colour = mix(colour, np.array([0.74, 0.55, 0.22]), root * (1 - margin))
        alpha = (alpha + (1 - alpha) * root) * smoothstep(0.0, 0.06, v)
    else:
        # An orange foot, then a clear membrane on fine grey-brown rays.
        colour = mix(np.broadcast_to([0.66, 0.66, 0.56], u.shape + (3,)), np.array([0.34, 0.30, 0.20]), ray)
        foot = 1 - smoothstep(0.08, 0.40, v + 0.05 * streak - 0.03 * ray)
        colour = mix(colour, np.array([0.72, 0.38, 0.06]), foot)
        alpha = 0.46 - 0.24 * smoothstep(0.2, 0.8, v) + 0.44 * ray
        alpha = alpha + (0.96 - alpha) * foot
    pixels[..., :3] = colour * (1 + 0.09 * streak)[..., None]
    pixels[..., 3] = alpha * rim_fade(u, v, count)
    return pixels


def build_fins(material, segments, name):
    """The dorsal, anal and tail fins. R = how much the fin ripples: the dorsal and anal row, the tail hardly."""
    fins = [
        (fin, curves, segments[fin], lambda u, v, share=share: (share * v, 0.4 + 0.6 * v, 0.0, 1.0), lambda u, v: 0.0)
        for fin, curves, share in (("dorsal", DORSAL, 1.0), ("anal", ANAL, 1.0), ("tail", TAIL, 0.2))
    ]
    return build_veils(material, name, ATLAS_SIZE, TILES, fins)


def build_pectorals(body, material, segments, name):
    return pectoral_fans(body, name, material, segments, PECTORAL_BASE, PECTORAL_LENGTH, PECTORAL_PROFILE,
                         PECTORAL_ANGLES, PECTORAL_SWEEP, PECTORAL_RAYS, cup=0.008, round_root=0.016)


def main():
    arguments = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    scan = arguments[0] if arguments else os.path.join(REPO, "assets-src/puffer/scene.gltf")

    high = import_clean(scan)
    clean_scan(high, CHART_MATERIAL)
    to_fish_axes(high)
    body = duplicate(high, "puffer_body")
    decimate_to(body, WORKING_TRIANGLES)
    remove_fins(body)
    decimate_to(body, BODY_TRIANGLES)
    images = bake_skin(high, body, "puffer", OUT_DIR, TEXTURE_SIZE, NORMAL_STRENGTH, 0.42)
    bpy.data.batch_remove([high])

    # Before the eyes are set, so that they sit in the body as it ends up.
    straighten(body)
    iris = turned_eye_image("puffer_eye", EYE_STOPS, EYE_COLOURS, EYE_GAZE)
    eyes = add_eyes(body, "puffer_eyes", EYES, EYE_RADIUS, EYE_DOME, iris, rings=8, segments=40, socket_cuts=1)
    mirror_right_eye(eyes)
    repaint(body, images)
    thin_stalk(body, *TAPER, 0.0)

    co = positions(body)
    thin = 1 - smoothstep(0.006, 0.030, thickness_of(body))
    set_masks(body, np.c_[np.zeros(len(co)), thin, np.zeros(len(co)), np.ones(len(co))])

    fin_skin = veil_material("puffer_fins_veil", veil_atlas("puffer_fins", ATLAS_SIZE, TILES, paint_fin))
    pectoral_skin = pectoral_material("puffer", (0.62, 0.60, 0.46), (0.62, 0.38, 0.04), PECTORAL_RAYS)
    fins = build_fins(fin_skin, FIN_SEGMENTS, "puffer_fins")
    pectorals = build_pectorals(body, pectoral_skin, PECTORAL_SEGMENTS, "puffer_pectorals")
    parts = [body, eyes, pectorals, fins]
    light = [
        light_version(body, LIGHT_BODY_TRIANGLES),
        light_version(eyes, LIGHT_EYE_TRIANGLES),
        build_pectorals(body, pectoral_skin, LIGHT_PECTORAL_SEGMENTS, "puffer_pectorals_far"),
        build_fins(fin_skin, LIGHT_FIN_SEGMENTS, "puffer_fins_far"),
    ]
    normalise(parts + light, by=parts)

    total = sum(triangle_count(obj) for obj in parts)
    light_total = sum(triangle_count(obj) for obj in light)
    print(f"puffer: {' + '.join(str(triangle_count(obj)) for obj in parts)} = {total} triangles, "
          f"light {' + '.join(str(triangle_count(obj)) for obj in light)} = {light_total}")
    if total > MOST_TRIANGLES or light_total > MOST_LIGHT_TRIANGLES:
        raise RuntimeError(f"{total} and {light_total} triangles, wanted at most {MOST_TRIANGLES} and {MOST_LIGHT_TRIANGLES}")
    export_glb(parts + light, os.path.join(OUT_DIR, "puffer.glb"), export_vertex_color="ACTIVE")


main()
