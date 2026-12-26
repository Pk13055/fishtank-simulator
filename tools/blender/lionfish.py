"""Rebuilds the Luna Lionfish from its scan (ASSETS.md):

    blender -b --factory-startup --python-exit-code 1 -P tools/blender/lionfish.py -- [path/to/scene.gltf]
    tools/pack-assets.sh assets-src/lionfish/build/lionfish.glb public/assets/lionfish.glb

The scan defaults to `assets-src/lionfish/scene.gltf`. From snout to tail tip the result is 1 unit long, centred,
head toward +x; the pectorals and dorsal spines reach well beyond the body.

The body, head and skin are the scan's own, with the gaping mouth turned to a pout and the preserved colours
brought back. Every fin of the specimen is limp, so all are cut off and built new: the dorsal spines and the fan
rays of the pectorals and pelvics as tapering rods, their membranes and the soft fins as single sheets, painted
with colours measured on the scan's own fins. The eyes and the tentacles over them are new. All coordinates below
are in the turned scan's units, measured on this one scan.

Each vertex carries, besides the fish shader's masks (R = how far out along its fin, B = pectoral fan), the slope
of R over the surface in its second UV (x and y of three.js's axes), by which the shader turns the normal with the
fins' ripple.
"""

import math
import os
import sys

import bpy
import numpy as np
from mathutils import Vector

sys.path.append(os.path.dirname(os.path.abspath(__file__)))
from common import bake_to, decimate_to, duplicate, export_glb, import_clean, triangle_count
from fish import (
    add_eyes,
    clean_scan,
    close_holes,
    curve,
    cut_and_fill,
    eye_image,
    fin_material,
    light_version,
    mix,
    new_object,
    outside_distance,
    positions,
    read_image,
    set_masks,
    set_positions,
    shut_mouth,
    smooth,
    smoothed_in_side_view,
    smoothstep,
    straighten,
    taper_stalk,
    surface_y,
    texel_vertex_weights,
    thickness_of,
    to_fish_axes,
    value_noise,
    vertex_colours_from,
    write_image,
)

REPO = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "../.."))
OUT_DIR = os.path.join(REPO, "assets-src/lionfish/build")
CHART_MATERIAL = "Material.001"
WORKING_TRIANGLES = 60000
BODY_TRIANGLES = 11200
TEXTURE_SIZE = 2048
SMALL_MAP_SIZE = 1024
NORMAL_STRENGTH = 0.5
ATLAS_SIZE = 1024
MOST_TRIANGLES = 26000
MOST_LIGHT_TRIANGLES = 7000
LIGHT_BODY_TRIANGLES = 3300
LIGHT_EYE_TRIANGLES = 200

# The body in side view; what lies outside it is fin, and is cut off.
BODY_OUTLINE = [
    (0.486, 0.011), (0.405, 0.043), (0.385, 0.090), (0.345, 0.100), (0.300, 0.095), (0.259, 0.113), (0.194, 0.125), (0.108, 0.127),
    (0.027, 0.125), (-0.032, 0.108), (-0.081, 0.084), (-0.135, 0.054), (-0.189, 0.030), (-0.285, 0.022),
    (-0.285, -0.056), (-0.189, -0.070), (-0.135, -0.090), (-0.081, -0.128), (0.000, -0.140), (0.108, -0.157),
    (0.189, -0.150), (0.270, -0.135), (0.351, -0.108), (0.432, -0.086), (0.495, -0.056), (0.500, -0.020),
]
# Side view of the skin about the pectorals' roots.
SCAR_CENTRE = (0.222, -0.065)
SCAR_RADII = (0.034, 0.055)
# The body is no wider than this; what stands out farther is pectoral.
BODY_HALF_WIDTH = 0.092

# The tail stalk thins to an edge between these distances behind the middle, about this height.
TAPER = (0.225, 0.292)
TAPER_HEIGHT = -0.017
# The mouth: the lower jaw turns about this hinge, along a gap that rises forward at this slope.
MOUTH_HINGE = (0.402, -0.062)
MOUTH_SLOPE = math.tan(math.radians(29))
MOUTH_SHUT = math.radians(20)

# Side view (x, z) and radius of the tags of torn skin about the lower jaw, as the scan has them, mouth open.
TAGS = ((0.375, -0.060, 0.035), (0.340, -0.078, 0.030), (0.395, -0.095, 0.030))
SLIT = (0.403, -0.058, 0.017)

EYES = {1: (0.343, 0.047), -1: (0.341, 0.046)}
EYE_RADIUS = 0.025
EYE_DOME = 0.5
# From the middle (0) to the rim (1): a black pupil, a gold ring, a red-brown iris.
EYE_STOPS = (0.00, 0.50, 0.55, 0.62, 0.78, 0.90, 1.00)
EYE_COLOURS = (
    (0.010, 0.008, 0.012), (0.014, 0.010, 0.014), (0.92, 0.70, 0.38), (0.66, 0.34, 0.22),
    (0.45, 0.16, 0.12), (0.24, 0.09, 0.07), (0.14, 0.06, 0.05),
)

# The dorsal spines, front to back: side-view root and tip.
SPINES = (
    ((0.246, 0.112), (0.335, 0.240)), ((0.200, 0.118), (0.283, 0.296)), ((0.163, 0.120), (0.224, 0.330)),
    ((0.128, 0.120), (0.166, 0.345)), ((0.098, 0.120), (0.112, 0.350)), ((0.068, 0.122), (0.050, 0.346)),
    ((0.038, 0.122), (-0.014, 0.335)), ((0.010, 0.118), (-0.068, 0.305)), ((-0.018, 0.112), (-0.102, 0.268)),
    ((-0.036, 0.104), (-0.114, 0.224)), ((-0.052, 0.096), (-0.112, 0.160)),
)
SPINE_RADII = (0.0072, 0.0014)
# How far a spine's tip leans back from the straight line to it, as a share of its length.
SPINE_CURVE = 0.07
# The membrane between two neighbouring spines reaches this far up them, dipping by this much midway.
SPINE_WEB = 0.46
SPINE_WEB_DIP = 0.22

# The share of the ripple's reach that the spines and their membranes take, against a pectoral ray of their length.
SPINE_RIPPLE = 0.8
# The pectoral fans. Root: side view (x, z) of the top and bottom ray; the fan stands `PECTORAL_SWEEP` out from
# the flank; per ray from the top one down, its length and how far out its membrane reaches, as shares.
PECTORAL_ROOT = ((0.246, -0.012), (0.212, -0.108))
PECTORAL_SWEEP = math.radians(42)
PECTORAL_ANGLES = (math.radians(27), math.radians(-104))
PECTORAL_RAYS = (
    (0.34, 0.40), (0.43, 0.40), (0.50, 0.42), (0.545, 0.46), (0.54, 0.52), (0.51, 0.58), (0.47, 0.64),
    (0.43, 0.68), (0.39, 0.72), (0.345, 0.74), (0.30, 0.76), (0.255, 0.76), (0.21, 0.76),
)
PECTORAL_RAY_RADII = (0.0070, 0.0016)
PELVIC_ROOT = ((0.245, -0.128), (0.190, -0.142))
PELVIC_SWEEP = math.radians(16)
PELVIC_ANGLES = (math.radians(-38), math.radians(-78))
PELVIC_RAYS = ((0.20, 0.80), (0.235, 0.80), (0.24, 0.80), (0.215, 0.78), (0.17, 0.74))
PELVIC_RAY_RADII = (0.0052, 0.0013)

# The soft fins: side-view (base, rim) lines from the leading to the trailing end, and the rays each has.
SOFT_FINS = {
    "soft_dorsal": (
        ((-0.052, 0.090), (-0.100, 0.068), (-0.160, 0.038), (-0.208, 0.020)),
        ((-0.070, 0.135), (-0.132, 0.178), (-0.205, 0.184), (-0.268, 0.150), (-0.292, 0.104), (-0.262, 0.060),
         (-0.215, 0.028)),
        12,
    ),
    "anal": (
        ((-0.074, -0.118), (-0.120, -0.090), (-0.170, -0.068), (-0.208, -0.060)),
        ((-0.090, -0.168), (-0.150, -0.198), (-0.216, -0.190), (-0.270, -0.152), (-0.282, -0.108), (-0.252, -0.080),
         (-0.214, -0.066)),
        9,
    ),
    "tail": (
        ((-0.236, 0.010), (-0.232, -0.017), (-0.236, -0.044)),
        ((-0.292, 0.040), (-0.375, 0.092), (-0.446, 0.078), (-0.492, 0.026), (-0.500, -0.022), (-0.482, -0.068),
         (-0.432, -0.108), (-0.362, -0.118), (-0.292, -0.070)),
        15,
    ),
}
# The colour the tail stalk ends in and the soft fins start from.
STALK_COLOUR = np.array([0.52, 0.24, 0.18])
# The atlas of the new fins: tiles as (u from, u to, v from, v to). The soft fins' are all above v = 0.5, which is
# how the game's membrane shader tells them from the fans' and the crown's.
TILES = {
    "web": (0.0, 1.0, 0.0, 0.34), "ray": (0.0, 1.0, 0.34, 0.54), "soft_dorsal": (0.0, 0.5, 0.54, 0.77),
    "anal": (0.5, 1.0, 0.54, 0.77), "tail": (0.0, 1.0, 0.77, 1.0),
}

LUMINANCE = np.array([0.2126, 0.7152, 0.0722])


# --- the body -------------------------------------------------------------------------------------


def remove_fins(obj):
    """Cuts off every fin of the scan and closes the body."""
    co = positions(obj)
    cut = outside_distance(co[:, [0, 2]], BODY_OUTLINE) > 0.002
    cut |= np.abs(co[:, 1]) > BODY_HALF_WIDTH
    thickness = thickness_of(obj)
    x, y = co[:, 0], np.abs(co[:, 1])
    # The pectorals' and pelvics' folds lie against the flank.
    cut |= (x > 0.05) & (x < 0.34) & (thickness < 0.016) & ((y > 0.055) | (co[:, 2] < -0.10))
    if cut.sum() < 1000:
        raise RuntimeError(f"found only {cut.sum()} fin vertices")
    cut_and_fill(obj, cut)
    co = positions(obj)
    edge = np.abs(outline_distance(co[:, [0, 2]]))
    # The cuts follow the old triangles; round off their zigzags and the flaps about the pectorals' roots.
    weight = 1 - smoothstep(0.006, 0.018, edge)
    root = 1 - smoothstep(0.8, 1.2, np.hypot((co[:, 0] - 0.225) / 0.06, (co[:, 2] + 0.065) / 0.085))
    smooth(obj, np.maximum(weight, root), 10)


def cut_tags(obj):
    """Cuts off the tags of torn skin about the lower jaw, which stand off it as thin flaps."""
    co = positions(obj)
    near = np.min([np.hypot(co[:, 0] - x, co[:, 2] - z) / radius for x, z, radius in TAGS], axis=0) < 1
    tags = near & (thickness_of(obj) < 0.012)
    # And the slit the largest one hung from, whole.
    x, z, radius = SLIT
    tags |= np.hypot(co[:, 0] - x, co[:, 2] - z) < radius
    cut_and_fill(obj, tags)
    co = positions(obj)
    smooth(obj, 1 - smoothstep(1.2, 2.4, np.hypot(co[:, 0] - x, co[:, 2] - z) / radius), 120)


def outline_distance(points):
    distance = np.full(len(points), np.inf)
    corners = np.array(BODY_OUTLINE + BODY_OUTLINE[:1])
    for a, b in zip(corners[:-1], corners[1:]):
        edge = b - a
        on = a + np.clip((points - a) @ edge / (edge @ edge), 0, 1)[:, None] * edge
        distance = np.minimum(distance, np.linalg.norm(points - on, axis=1))
    return distance


def repaint(obj, images):
    """The living fish's colours over the scan's own pattern: deep red-brown bands on a warm, reddish ground."""
    base = read_image(images["basecolor"])
    normal = read_image(images["normal"])
    ao = read_image(images["ao"])
    vertices, weights, covered = texel_vertex_weights(obj, TEXTURE_SIZE)
    co = positions(obj)
    point = (co[vertices] * weights[..., None]).sum(2)
    x, y, z = point[..., 0], point[..., 1], point[..., 2]
    flat = np.array([0.5, 0.5, 1.0])

    scan = base[..., :3].copy()
    light = scan @ LUMINANCE
    # How much of a band each texel is: the scan's bands are nets of dark scales round pale dots, which are closed
    # by judging each place from its neighbourhood. Their edges stay a little ragged.
    closed = smoothed_in_side_view(point, light, covered, sigma=2.6)
    ragged = 0.05 * value_noise(point, 0.008) + 0.03 * value_noise(point, 0.0035)
    band = 1 - smoothstep(0.26, 0.38, closed + ragged)
    # The head's thin stripes are solid on the scan, and closing would wash them out.
    band = band + (1 - smoothstep(0.18, 0.46, light) - band) * smoothstep(0.27, 0.33, x)
    around = smoothed_in_side_view(point, light, covered, sigma=5.0)
    detail = np.clip((light + 0.25) / (around + 0.25), 0.82, 1.15)
    height = np.clip((z + 0.15) / 0.27, 0, 1)
    ground = np.stack([np.interp(height, (0.0, 0.3, 0.65, 1.0), c) for c in (
        (0.93, 0.93, 0.90, 0.84), (0.87, 0.82, 0.74, 0.66), (0.82, 0.76, 0.68, 0.60))], -1)
    head = smoothstep(0.27, 0.37, x)
    ground = mix(ground, ground * np.array([0.96, 0.82, 0.78]), head * smoothstep(-0.07, 0.0, z))
    # Broad rusty-red bars between the pale ones, leaning as the dark bands do: the living fish's reddish ground.
    bar = np.sin((x + 0.12 * z + 0.012 * value_noise(point, 0.05)) * math.tau / 0.118 + 1.3)
    rust = smoothstep(-0.15, 0.45, bar) * smoothstep(0.08, 0.45, height) * (1 - 0.5 * head)
    ground = mix(ground, np.array([0.62, 0.22, 0.14]), 0.62 * rust)
    smooth_ground = ground
    ground = ground * detail[..., None]
    dark = np.array([0.15, 0.040, 0.030]) * (1 + 0.25 * value_noise(point, 0.006) + 0.8 * np.clip(light, 0, 0.2))[..., None]
    normal[..., :3] = mix(normal[..., :3], flat, 0.7 * band)
    # Half-way out of a band the skin is rusty, not the grey that dark and cream would mix to.
    rusty = np.array([0.52, 0.22, 0.15]) * detail[..., None]
    colour = mix(mix(ground, rusty, smoothstep(0.0, 0.5, band)), dark, smoothstep(0.35, 1.0, band))
    # The scan's own orange flecks stay orange.
    warm = smoothstep(0.12, 0.28, scan[..., 0] - scan[..., 2]) * smoothstep(0.3, 0.5, light)
    colour = mix(colour, np.array([0.70, 0.27, 0.12]) * detail[..., None], 0.55 * warm)

    # The stalk ends in the colour of the tail fin's root, so that no square end shows.
    stalk = smoothstep(0.215, 0.275, -x)
    colour = mix(colour, STALK_COLOUR * (1 + 0.12 * value_noise(point, 0.008))[..., None], stalk)
    normal[..., :3] = mix(normal[..., :3], flat, stalk)

    # Where the pectorals were cut off, the bake has stretched and blotched the skin: clean ground there.
    scar = np.hypot((x - SCAR_CENTRE[0]) / SCAR_RADII[0], (z - SCAR_CENTRE[1]) / SCAR_RADII[1])
    scar = (1 - smoothstep(0.75, 1.25, scar)) * (np.abs(y) > 0.02)
    colour = mix(colour, smooth_ground * (1 + 0.05 * value_noise(point, 0.007))[..., None], scar)
    normal[..., :3] = mix(normal[..., :3], flat, scar)
    ao[..., :3] = mix(ao[..., :3], np.maximum(ao[..., :3], 0.8), scar)

    # Eye sockets: a dusky rim under the new eye's edge.
    for side, (ex, ez) in EYES.items():
        from_axis = np.hypot(x - ex, z - ez) / EYE_RADIUS
        near = y * side > 0
        rim = near * (1 - smoothstep(1.08, 1.4, from_axis))
        colour = mix(colour, np.array([0.34, 0.15, 0.11]), 0.7 * rim)
        normal[..., :3] = mix(normal[..., :3], flat, near * (1 - smoothstep(1.0, 1.35, from_axis)))

    # Filled fin roots bake a normal that leans far over, and dark or torn colours.
    edge = outline_distance(point[..., [0, 2]].reshape(-1, 2)).reshape(x.shape)
    root = (1 - smoothstep(0.004, 0.016, edge)) * (x < 0.3)
    leaning = 1 - smoothstep(0.78, 0.92, normal[..., 2] * 2 - 1)
    normal[..., :3] = mix(normal[..., :3], flat, np.maximum(root, leaning))
    ao[..., :3] = np.maximum(ao[..., :3], np.maximum(0.6, root)[..., None])

    base[..., :3] = colour
    write_image(images["basecolor"], np.clip(base, 0, 1))
    write_image(images["normal"], normal)
    write_image(images["ao"], ao)
    for name in ("normal", "ao"):
        images[name].scale(SMALL_MAP_SIZE, SMALL_MAP_SIZE)
        images[name].save()


# --- the fins' atlas ------------------------------------------------------------------------------


def banding(u, v, count, share, wobble, across=9):
    """1 in the dark bands that cross a fin's rays, `count` of them from root (v = 0) to tip, each about `share`
    of its period wide, bent by `wobble` from place to place; `across` sets how soon the places differ over u."""
    jitter = wobble * value_noise(np.stack([u * across, v * 5, u * 0], -1), 1.0)
    phase = (v * count + jitter) % 1
    return smoothstep(0.0, 0.12, phase) * (1 - smoothstep(share, share + 0.12, phase))


def fin_atlas(palette):
    """The colours and, in alpha, the density of the new fins' membranes. u runs across a fan's rays, v from the
    root to the tip."""
    # The specimen's colours, brought back to life: the same hues, as bright as a living fish's.
    dark = palette["dark"] * np.array([2.4, 1.0, 0.9])
    red = np.clip(palette["red"] * np.array([1.9, 1.35, 1.1]), 0, 1)
    pale = np.clip(palette["pale"] * np.array([2.3, 2.45, 2.35]), 0, 0.95)
    print(f"lionfish palette from the scan: dark {np.round(palette['dark'], 2)}, red {np.round(palette['red'], 2)}, "
          f"pale {np.round(palette['pale'], 2)}")
    pixels = np.ones((ATLAS_SIZE, ATLAS_SIZE, 4))
    for name, (u0, u1, v0, v1) in TILES.items():
        width, height = int((u1 - u0) * ATLAS_SIZE), int((v1 - v0) * ATLAS_SIZE)
        u, v = np.meshgrid((np.arange(width) + 0.5) / width, (np.arange(height) + 0.5) / height)
        grain = value_noise(np.stack([u * 140, v * 25, u * 0], -1), 1.0)
        dots = smoothstep(0.35, 0.6, value_noise(np.stack([u * 70, v * 30, u * 0], -1), 1.0))
        if name == "web":
            # Red-brown membrane, crossed by irregular dark bands, pale with dark spots near the root.
            colour = mix(np.broadcast_to(red, u.shape + (3,)), pale, 1 - smoothstep(0.08, 0.34, v))
            colour = mix(colour, pale, 0.45 * banding(u, v + 0.09, 5.5, 0.18, 0.55))
            bands = banding(u, v, 5.5, 0.42, 0.55)
            spots = dots * (1 - smoothstep(0.2, 0.4, v))
            colour = mix(colour, dark, np.maximum(bands, spots))
            marked = np.maximum(bands, spots)
            alpha = (0.46 - 0.20 * v + 0.08 * grain) * (1 - marked) + 0.90 * marked
        elif name == "ray":
            # The rays themselves: pale at the root, banded dark and rose out to the tip.
            rose = pale * np.array([0.93, 0.74, 0.70])
            colour = mix(np.broadcast_to(pale * np.array([0.96, 0.90, 0.87]), u.shape + (3,)), rose, smoothstep(0.15, 0.8, v))
            # No two rays alike, in the length or the tone of their bands, or they would look like striped straws.
            own = lambda scale, along, seed: value_noise(np.stack([u * scale + seed, v * along, u * 0], -1), 1.0)
            phase = v * (5.2 + 1.6 * own(23, 0, 0.0)) + 0.7 * own(23, 5, 3.1)
            share = 0.40 + 0.26 * own(23, 4, 7.7)
            bands = smoothstep(0.0, 0.14, phase % 1) * (1 - smoothstep(share, share + 0.14, phase % 1))
            tone = dark * (1 + 0.9 * np.clip(own(31, 6, 1.9), 0, 1))[..., None]
            colour = mix(colour * (1 - 0.16 * np.clip(own(17, 7, 5.3), 0, 1))[..., None], tone, bands * (0.8 + 0.2 * own(23, 3, 9.0)))
            alpha = np.ones(u.shape)
        else:
            # The soft fins: clear rose between dark-spotted rays.
            rays = SOFT_FINS[name][2]
            across = (u * rays) % 1
            ray = np.exp(-((across - 0.5) / 0.13) ** 2)
            # From the stalk's rusty red at the root, through pale, to rose.
            colour = mix(np.broadcast_to(STALK_COLOUR, u.shape + (3,)), pale, smoothstep(0.02, 0.22, v))
            colour = mix(colour, red, smoothstep(0.3, 0.75, v))
            spots = banding(u, v, 4.2 if name == "tail" else 3.4, 0.46, 0.7) * smoothstep(0.08, 0.2, v)
            # Broken into spots along the rays, or the bands would read as printed rings.
            spots *= smoothstep(-0.35, 0.15, value_noise(np.stack([u * rays * 1.3, v * 9, u * 0], -1), 1.0))
            # No two spots alike, and fainter toward the rim.
            strength = np.clip(0.75 + 0.6 * value_noise(np.stack([u * 13, v * 11, u * 0], -1), 1.0), 0.15, 1.0)
            spots *= strength * (1 - 0.55 * smoothstep(0.45, 1.0, v))
            colour = mix(colour, dark, spots * (0.75 + 0.25 * ray))
            colour = mix(colour, pale * np.array([0.95, 0.82, 0.8]), ray * (1 - spots) * 0.6)
            # Each ray is lit on one side and shaded on the other.
            relief = np.exp(-((across - 0.38) / 0.09) ** 2) - np.exp(-((across - 0.66) / 0.09) ** 2)
            colour = colour * (1 + 0.22 * relief * smoothstep(0.05, 0.25, v))[..., None]
            alpha = 0.56 + 0.34 * ray + 0.40 * spots - 0.08 * smoothstep(0.7, 1.0, v)
            alpha = np.maximum(alpha, 1 - smoothstep(0.0, 0.18, v))
        colour = colour * (1 + 0.10 * grain)[..., None]
        row, column = int(v0 * ATLAS_SIZE), int(u0 * ATLAS_SIZE)
        pixels[row : row + height, column : column + width, :3] = colour
        pixels[row : row + height, column : column + width, 3] = alpha
    image = bpy.data.images.new("lionfish_fins", ATLAS_SIZE, ATLAS_SIZE, alpha=True)
    image.pixels.foreach_set(np.clip(pixels, 0, 1).astype(np.float32).ravel())
    image.pack()
    return image


def atlas_uv(tile, u, v):
    u0, u1, v0, v1 = TILES[tile]
    inset = 2.0 / ATLAS_SIZE  # or a neighbouring tile would bleed in
    return (u0 + inset + min(max(u, 0), 1) * (u1 - u0 - 2 * inset), v0 + inset + min(max(v, 0), 1) * (v1 - v0 - 2 * inset))


# --- the new fins ---------------------------------------------------------------------------------


class Mesh:
    """The vertices of a new part: where each is, its UV, its masks and the slope of its R mask."""

    def __init__(self):
        self.co, self.uvs, self.masks, self.slopes, self.faces = [], [], [], [], []

    def add(self, co, uv, masks, slope):
        self.co.append(co)
        self.uvs.append(uv)
        self.masks.append(masks)
        self.slopes.append(slope)
        return len(self.co) - 1

    def grid(self, rows):
        for a, b in zip(rows[:-1], rows[1:]):
            for i in range(len(a) - 1):
                self.faces += [(a[i], a[i + 1], b[i + 1]), (a[i], b[i + 1], b[i])]

    def sheet(self, across, along, point, reach, tile_uv, masks, share=1.0):
        """A single sheet of triangles over `point(a, t)`, whose R mask is `share` of `reach(a, t)`; `masks` gives
        the other masks too, after the unshared R."""
        rows = []
        for j in range(along + 1):
            row = []
            for i in range(across + 1):
                a, t = i / across, j / along
                r = reach(a, t)
                red, *others = masks(a, t, r)
                slope = slope_of(point, reach, a, t) * share
                row.append(self.add(point(a, t), tile_uv(a, t), (red * share, *others), slope))
            rows.append(row)
        self.grid(rows)

    def rod(self, path, radii, segments, sides, tile_uv, masks, share=1.0):
        """A tapering rod along `path(v)`, v from 0 at the root to 1 at the tip, `radii` at those two ends. Its R
        mask is `share` of the R that `masks` gives, which is v."""
        rows = []
        for j in range(segments + 1):
            v = j / segments
            tangent = (path(v + 1e-4) - path(v - 1e-4)) / 2e-4
            side = tangent.orthogonal().normalized()
            other = tangent.normalized().cross(side)
            radius = radii[1] + (radii[0] - radii[1]) * (1 - v) ** 1.3
            row = []
            for i in range(sides + 1):
                angle = math.tau * (i % sides) / sides
                offset = (side * math.cos(angle) + other * math.sin(angle)) * radius
                red, *others = masks(v)
                slope = tangent * (share / tangent.length_squared)
                row.append(self.add(path(v) + offset, tile_uv(v), (red * share, *others), slope))
            rows.append(row)
        self.grid(rows)

    def build(self, name, material):
        obj = new_object(name, self.co, self.faces, self.uvs, material)
        set_masks(obj, self.masks)
        return obj, np.array(self.slopes)


def slope_of(point, reach, a, t, step=1e-3):
    """The gradient of `reach(a, t)` over the surface `point(a, t)`."""
    a0, a1 = max(a - step, 0), min(a + step, 1)
    t0, t1 = max(t - step, 0), min(t + step, 1)
    pa = (point(a1, t) - point(a0, t)) / (a1 - a0)
    pt = (point(a, t1) - point(a, t0)) / (t1 - t0)
    ra = (reach(a1, t) - reach(a0, t)) / (a1 - a0)
    rt = (reach(a, t1) - reach(a, t0)) / (t1 - t0)
    aa, at, tt = pa.dot(pa), pa.dot(pt), pt.dot(pt)
    determinant = aa * tt - at * at
    if determinant < 1e-12:  # the rays meet at a fan's root
        return Vector()
    return pa * ((tt * ra - at * rt) / determinant) + pt * ((aa * rt - at * ra) / determinant)


def fan_rays(body, side, root, sweep, angles, rays, droop):
    """The paths of a fan's rays on `side`: each a function of v from the root (0) to the tip (1)."""
    (top_x, top_z), (bottom_x, bottom_z) = root
    top = Vector((top_x, side * (surface_y(body, top_x, top_z, side) - 0.004), top_z))
    bottom = Vector((bottom_x, side * (surface_y(body, bottom_x, bottom_z, side) - 0.004), bottom_z))
    backward = Vector((-math.cos(sweep), side * math.sin(sweep), 0))
    up = Vector((0, 0, 1))
    outward = Vector((math.sin(sweep), side * math.cos(sweep), 0))
    paths = []
    for i, (length, web) in enumerate(rays):
        u = i / (len(rays) - 1)
        angle = angles[0] + (angles[1] - angles[0]) * u
        start = top.lerp(bottom, u)
        direction = backward * math.cos(angle) + up * math.sin(angle)

        def path(v, start=start, direction=direction, length=length, u=u):
            # The rays stand out from the flank in a shallow dish, and their tips curl back and down.
            dish = outward * (0.16 * length * math.sin(math.pi * 0.8 * v) * (1 - 0.3 * u))
            curl = (backward * 0.05 - up * droop) * (length * v * v * v)
            return start + direction * (length * v) + dish + curl

        paths.append((path, u, web))
    return paths


def build_fan(webs, rods, paths, radii, fan, light):
    """One fan: the membrane between neighbouring rays, scalloped at its rim, each ray as a rod that runs on
    free beyond it, and on the pectorals a small flag of membrane at each free tip."""
    segments, sides = (5, 3) if light else (16, 4)
    for path, u, web in paths:
        rods.rod(path, radii, segments, sides, lambda v, u=u: atlas_uv("ray", u, v),
                 lambda v: (v, 0.45 + 0.3 * v, float(fan), 1.0))
    for (near, u0, web0), (far, u1, web1) in zip(paths[:-1], paths[1:]):
        def reach(a, t, web0=web0, web1=web1):
            rim = web0 + (web1 - web0) * a - 0.13 * math.sin(math.pi * a)
            # Slightly ragged.
            return t * (rim + 0.018 * math.sin(a * 19 + web0 * 40) * t * t * math.sin(math.pi * a))

        def point(a, t, near=near, far=far, reach=reach):
            v = reach(a, t)
            return near(v).lerp(far(v), a)

        webs.sheet(2 if light else 4, 4 if light else 11, point, reach,
                   lambda a, t, u0=u0, u1=u1, reach=reach: atlas_uv("web", u0 + (u1 - u0) * a, reach(a, t)),
                   lambda a, t, r: (r, 0.8, float(fan), 1.0 - t))
    if not fan:
        return
    for path, u, web in paths:
        if web > 0.6:
            continue
        # A narrow feather of membrane along each free tip, widest short of the end.
        def width(v):
            return 0.017 * max(0.0, math.sin(math.pi * (v - 0.6) / 0.4)) ** 0.7

        def reach(a, t):
            return 0.6 + 0.4 * t

        def point(a, t, path=path, reach=reach):
            v = reach(a, t)
            below = path(min(v + 0.01, 1)) - path(v - 0.01)
            across = Vector((below.z, 0, -below.x)).normalized()
            return path(v) + across * ((2 * a - 1) * width(v))

        webs.sheet(2, 3 if light else 8, point, reach,
                   lambda a, t, u=u: atlas_uv("web", u + 0.03 * a, 0.6 + 0.4 * t),
                   lambda a, t, r: (r, 0.8, 1.0, min(a, 1 - a) * 0.6))


def spine_path(root, tip):
    start = Vector((root[0], 0, root[1]))
    along = Vector((tip[0], 0, tip[1])) - start
    back = Vector((-along.z, 0, along.x)).normalized()
    if back.x > 0:
        back.negate()
    return lambda v: start + along * v + back * (SPINE_CURVE * along.length * v * v)


def build_spines(webs, rods, light):
    """The crown of the back: tall, separate, banded spines, each leaning a little to one side of the middle, with
    ragged membrane at their feet and a narrow flap behind each."""
    paths = []
    for i, (root, tip) in enumerate(SPINES):
        straight = spine_path(root, tip)
        lean = (0.026 if i % 2 else -0.026) * (0.6 + 0.4 * math.sin(i * 2.3))
        paths.append(lambda v, straight=straight, lean=lean: straight(v) + Vector((0, lean * v * v, 0)))
    for i, path in enumerate(paths):
        u = i / len(paths)
        rods.rod(path, SPINE_RADII, 4 if light else 14, 3 if light else 4,
                 lambda v, u=u: atlas_uv("ray", u, v), lambda v: (v, 0.3 * v, 0.0, 1.0), share=SPINE_RIPPLE)

        # The flap along the back of the spine: ragged, gone before the tip.
        def width(t, i=i):
            ragged = 0.72 + 0.28 * math.sin(t * 23 + i * 1.7) * math.sin(t * 11 + i)
            return 0.021 * (1 - t) ** 0.6 * ragged

        def reach(a, t):
            return 0.82 * t

        def point(a, t, path=path, width=width, reach=reach):
            v = reach(a, t)
            tangent = path(v + 0.01) - path(v - 0.01)
            back = Vector((-tangent.z, 0, tangent.x)).normalized()
            if back.x > 0:
                back.negate()
            return path(v) + back * (a * width(t))

        webs.sheet(2, 5 if light else 18, point, reach,
                   lambda a, t, u=u: atlas_uv("web", u + 0.05 * a, 0.15 + 0.7 * t),
                   lambda a, t, r: (r, 0.8, 0.0, (1 - a) * 0.3), share=SPINE_RIPPLE)
    for i, (near, far) in enumerate(zip(paths[:-1], paths[1:])):
        u = i / len(paths)

        def reach(a, t):
            return t * (SPINE_WEB - SPINE_WEB_DIP * math.sin(math.pi * a) ** 0.7)

        def point(a, t, near=near, far=far, reach=reach):
            v = reach(a, t)
            # The membrane runs down into the back.
            return near(v).lerp(far(v), a) + Vector((0, 0, -0.012 * (1 - t) ** 2))

        webs.sheet(3 if light else 5, 2 if light else 6, point, reach,
                   lambda a, t, u=u, reach=reach: atlas_uv("web", u + a / len(SPINES), 0.1 + reach(a, t)),
                   lambda a, t, r: (r, 0.8, 0.0, 1.0 - t), share=SPINE_RIPPLE)


def build_soft_fins(webs, light):
    """The soft dorsal, the anal fin and the rounded tail: single sheets from their base lines to their rims."""
    for name, (base, rim, rays) in SOFT_FINS.items():
        ripple = 0.45 if name == "tail" else 0.6

        def point(a, t, base=base, rim=rim, rays=rays):
            x0, z0 = curve(base, a)
            x1, z1 = curve(rim, a)
            # The rim is notched a little between the rays.
            s = t * (1 - 0.035 * (1 - math.cos(math.tau * a * rays)) / 2)
            # Each ray stands a little proud of the membrane, and the whole fin lies in slow folds.
            y = t * (0.0045 * math.cos(math.tau * a * rays) + 0.012 * math.sin(math.pi * 2.6 * a + 2.0 * t) * t)
            return Vector((x0 + (x1 - x0) * s, y, z0 + (z1 - z0) * s))

        webs.sheet(rays if light else rays * 4, 3 if light else 8, point, lambda a, t: t,
                   lambda a, t, name=name: atlas_uv(name, a, t),
                   lambda a, t, r: (r, 0.7, 0.0, min(min(a, 1 - a) * 4, 1 - t)), share=ripple)


def build_tentacles(body, part, light):
    """The leafy, banded tentacle over each eye, and two small ones at the lips."""
    flaps = []
    for side, (ex, ez) in EYES.items():
        root = Vector((ex + 0.004, side * (surface_y(body, ex, ez + EYE_RADIUS * 1.25, side) - 0.008), ez + EYE_RADIUS * 1.2))
        flaps.append((root, Vector((-0.020, side * 0.034, 0.074)), 0.010))
        x, z = 0.455, -0.006
        lip = Vector((x, side * (surface_y(body, x, z, side) - 0.003), z))
        flaps.append((lip, Vector((0.004, side * 0.016, -0.024)), 0.004))
    for index, (root, along, half) in enumerate(flaps):
        across = along.cross(Vector((0, 1, 0))).normalized()

        def point(a, t, root=root, along=along, across=across, half=half, index=index):
            leaf = half * math.sin(math.pi * min(t * 0.8 + 0.12, 1)) * (0.6 + 0.4 * math.sin(t * 29 + index * 2 + a * 3))
            # Twisted along its length, so that it shows from every side.
            twist = across * math.cos(2.2 * t) + Vector((0, 1, 0)) * math.sin(2.2 * t)
            return root + along * t + twist * ((2 * a - 1) * leaf) + Vector((-0.016 * t * t, 0, 0))

        part.sheet(1 if light else 2, 4 if light else 10, point, lambda a, t: 0.6 * t, lambda a, t, index=index: atlas_uv("ray", index / 7, t * 0.8),
                   lambda a, t, r: (r, 0.4, 0.0, 1.0))


def build_fins(body, materials, light):
    """The new fins as (object, slopes) pairs: the opaque rods and the clear membranes."""
    rods, webs = Mesh(), Mesh()
    # Membranes are drawn in the order they are built: the soft fins behind and the crown first, then the fans,
    # which are nearest to whoever looks.
    build_soft_fins(webs, light)
    build_spines(webs, rods, light)
    for side in (1, -1):
        build_fan(webs, rods, fan_rays(body, side, PECTORAL_ROOT, PECTORAL_SWEEP, PECTORAL_ANGLES, PECTORAL_RAYS, 0.10),
                  PECTORAL_RAY_RADII, True, light)
        build_fan(webs, rods, fan_rays(body, side, PELVIC_ROOT, PELVIC_SWEEP, PELVIC_ANGLES, PELVIC_RAYS, 0.0),
                  PELVIC_RAY_RADII, False, light)
    build_tentacles(body, rods, light)
    suffix = "_far" if light else ""
    return [rods.build(f"lionfish_rays{suffix}", materials["ray"]), webs.build(f"lionfish_webs{suffix}", materials["web"])]


def ray_material(name, image):
    material = fin_material(name, image)
    material.surface_render_method = "DITHERED"
    material.use_backface_culling = False
    tree = material.node_tree
    principled = tree.nodes["Principled BSDF"]
    for link in list(principled.inputs["Alpha"].links):
        tree.links.remove(link)
    principled.inputs["Roughness"].default_value = 0.5
    return material


def set_slopes(obj, slopes):
    """Writes the slope of the R mask (in Blender's axes, x and z) as the second UV; the exporter flips v."""
    mesh = obj.data
    layer = mesh.uv_layers.new(name="slope", do_init=False)
    values = np.zeros((len(mesh.vertices), 2))
    if slopes is not None:
        values = slopes[:, [0, 2]]
    loops = np.array([loop.vertex_index for loop in mesh.loops])
    data = values[loops]
    data[:, 1] = 1 - data[:, 1]
    layer.data.foreach_set("uv", data.astype(np.float32).ravel())
    mesh.uv_layers.active_index = 0


def main():
    arguments = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    scan = arguments[0] if arguments else os.path.join(REPO, "assets-src/lionfish/scene.gltf")

    high = import_clean(scan)
    clean_scan(high, CHART_MATERIAL)
    to_fish_axes(high)
    body = duplicate(high, "lionfish_body")
    decimate_to(body, WORKING_TRIANGLES)
    images_on_high = [
        node.image for slot in high.material_slots if slot.material.name != CHART_MATERIAL
        for node in slot.material.node_tree.nodes if node.type == "TEX_IMAGE"
    ]
    palette = palette_of(high, images_on_high)
    remove_fins(body)
    cut_tags(body)
    decimate_to(body, BODY_TRIANGLES)
    close_holes(body)
    # A fixed thread count: with other bakes running, Cycles has deadlocked on this Mac.
    bpy.context.scene.render.threads_mode = "FIXED"
    bpy.context.scene.render.threads = 4
    bake_to(high, body, TEXTURE_SIZE, OUT_DIR)
    bpy.data.batch_remove([high])

    body.data.name = body.name
    skin = body.data.materials[0]
    skin.name = "lionfish_skin"
    skin.use_backface_culling = False
    skin.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.45
    next(n for n in skin.node_tree.nodes if n.type == "NORMAL_MAP").inputs["Strength"].default_value = NORMAL_STRENGTH
    images = {name: bpy.data.images[f"lionfish_body_{name}"] for name in ("basecolor", "normal", "ao")}

    iris = band_the_eye(eye_image("lionfish_eye", EYE_STOPS, EYE_COLOURS, size=256))
    eyes = add_eyes(body, "lionfish_eyes", EYES, EYE_RADIUS, EYE_DOME, iris, rings=7, segments=32, socket_cuts=1)
    repaint(body, images)
    # Shut after painting: the paint goes with the surface.
    shut_mouth(body, MOUTH_HINGE, MOUTH_SLOPE, MOUTH_SHUT, reach=0.07)
    straighten(body, eyes)
    taper_stalk(body, *TAPER, TAPER_HEIGHT)

    co = positions(body)
    thin = (1 - smoothstep(0.008, 0.040, thickness_of(body))) * smoothstep(-0.2, -0.26, co[:, 0])
    set_masks(body, np.c_[np.zeros(len(co)), thin, np.zeros(len(co)), np.ones(len(co))])

    atlas = fin_atlas(palette)
    web = fin_material("lionfish_web", atlas)
    web.use_backface_culling = False
    materials = {"ray": ray_material("lionfish_ray", atlas), "web": web}
    fins = build_fins(body, materials, False)
    far_fins = build_fins(body, materials, True)

    parts = [body, eyes, *(obj for obj, _ in fins)]
    light = [light_version(body, LIGHT_BODY_TRIANGLES), light_version(eyes, LIGHT_EYE_TRIANGLES),
             *(obj for obj, _ in far_fins)]
    # The length is the body's with its tail: the other fins reach beyond it.
    lo, hi = positions(body)[:, 0].min(), positions(body)[:, 0].max()
    tail_end = min(point[0] for point in SOFT_FINS["tail"][1])
    scale = hi - min(lo, tail_end)
    centre_z = (positions(body)[:, 2].max() + positions(body)[:, 2].min()) / 2
    centre = np.array([(hi + min(lo, tail_end)) / 2, 0, centre_z])
    for obj in parts + light:
        set_positions(obj, (positions(obj) - centre) / scale)

    slopes = {obj.name: values for obj, values in [*fins, *far_fins]}
    for obj in parts + light:
        set_slopes(obj, slopes[obj.name] * scale if obj.name in slopes else None)

    total = sum(triangle_count(obj) for obj in parts)
    light_total = sum(triangle_count(obj) for obj in light)
    print(f"lionfish: {' + '.join(str(triangle_count(obj)) for obj in parts)} = {total} triangles, "
          f"light {' + '.join(str(triangle_count(obj)) for obj in light)} = {light_total}")
    all_co = np.concatenate([positions(obj) for obj in parts])
    print(f"lionfish bounds {np.round(all_co.min(0), 3)} {np.round(all_co.max(0), 3)}, farthest in plan "
          f"{np.hypot(all_co[:, 0], all_co[:, 1]).max():.3f}, pectoral sweep {math.degrees(PECTORAL_SWEEP):.0f}")
    if total > MOST_TRIANGLES or light_total > MOST_LIGHT_TRIANGLES:
        raise RuntimeError(f"{total} and {light_total} triangles, wanted at most {MOST_TRIANGLES} and {MOST_LIGHT_TRIANGLES}")
    out = os.path.join(OUT_DIR, "lionfish.glb")
    export_glb(parts + light, out, export_vertex_color="ACTIVE")


def palette_of(high, scan_images):
    """The dark, the red and the pale of the specimen's own pectorals, measured on the parts that stand out, from
    the scan's two photographs, each on its own faces."""
    loop_vertex = np.array([loop.vertex_index for loop in high.data.loops])
    uv = np.empty(len(high.data.loops) * 2)
    high.data.uv_layers.active.data.foreach_get("uv", uv)
    uv = uv.reshape(-1, 2) % 1
    material = np.empty(len(high.data.polygons), dtype=np.int64)
    high.data.polygons.foreach_get("material_index", material)
    loop_material = np.repeat(material, [p.loop_total for p in high.data.polygons])
    colour = np.zeros((len(high.data.vertices), 3))
    slots = [i for i, slot in enumerate(high.material_slots) if slot.material.name != CHART_MATERIAL]
    for slot, image in zip(slots, scan_images):
        pixels = read_image(image)
        here = loop_material == slot
        at = np.clip((uv[here] * [pixels.shape[1], pixels.shape[0]]).astype(int), 0, [pixels.shape[1] - 1, pixels.shape[0] - 1])
        colour[loop_vertex[here]] = pixels[at[:, 1], at[:, 0], :3]
    co = positions(high)
    colours = colour[np.abs(co[:, 1]) > 0.16]
    if len(colours) < 500:
        raise RuntimeError(f"found only {len(colours)} pectoral vertices to take colours from")
    light = colours @ LUMINANCE
    order = np.argsort(light)
    share = lambda low, high: np.median(colours[order[int(low * len(order)) : int(high * len(order))]], axis=0)
    redness = colours[:, 0] - (colours[:, 1] + colours[:, 2]) / 2
    return {
        "dark": share(0.05, 0.25),
        "red": np.median(colours[redness > np.quantile(redness, 0.8)], axis=0),
        "pale": share(0.75, 0.95),
    }


def band_the_eye(image):
    """A lionfish's eye is masked: the dark bands of the head run on across the iris."""
    pixels = read_image(image)
    size = pixels.shape[0]
    y, x = (np.mgrid[0:size, 0:size] + 0.5) / size * 2 - 1
    bands = np.zeros(x.shape)
    for angle, width in ((math.radians(78), 0.20), (math.radians(-20), 0.12), (math.radians(200), 0.11)):
        across = np.abs(x * math.sin(angle) - y * math.cos(angle))
        ahead = x * math.cos(angle) + y * math.sin(angle)
        bands = np.maximum(bands, np.exp(-((across / width) ** 2)) * (ahead > 0))
    bands *= smoothstep(0.55, 0.66, np.hypot(x, y))
    pixels[..., :3] = mix(pixels[..., :3], np.array([0.09, 0.03, 0.025]), 0.85 * bands)
    image.pixels.foreach_set(pixels.astype(np.float32).ravel())
    image.pack()
    return image


main()
