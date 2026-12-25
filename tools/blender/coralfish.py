"""Rebuilds the Pennant Coralfish from its scan (ASSETS.md):

    blender -b --factory-startup --python-exit-code 1 -P tools/blender/coralfish.py -- [path/to/scene.gltf]
    tools/pack-assets.sh --uastc-base-colour assets-src/coralfish/build/coralfish.glb public/assets/coralfish.glb

The scan defaults to `assets-src/pennant/scene.gltf`. From nose to tail tip the result is 1 unit long, centred,
head toward +x; only the pennant (the long dorsal streamer) reaches behind that.

The head, the mouth, the bands and the median fins are the scan's own. The pectorals, the pelvics and the
pennant are cut off and built new, the eyes are new, and the colours are cleaned up after the bake. All
coordinates below are in the turned scan's units (1 = nose to pennant tip), measured on this one scan.
"""

import math
import os
import sys

import bmesh
import bpy
import numpy as np
from mathutils import Vector

sys.path.append(os.path.dirname(os.path.abspath(__file__)))
from common import bake_to, decimate_to, duplicate, export_glb, import_clean, triangle_count
from fish import (
    add_eyes,
    blur,
    clean_scan,
    cut_and_fill,
    eye_image,
    fin_material,
    light_version,
    median5,
    mix,
    new_object,
    normalise,
    outside_distance,
    positions,
    read_image,
    remove_side_fins,
    scan_pectorals,
    separate_fin_sheets,
    set_masks,
    set_positions,
    smooth,
    smoothstep,
    surface_y,
    texel_vertex_weights,
    thickness_of,
    to_fish_axes,
    value_noise,
    vertex_normals,
    write_image,
)

REPO = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "../.."))
OUT_DIR = os.path.join(REPO, "assets-src/coralfish/build")
CHART_MATERIAL = "Material.001"
# Before the fin rims are made finer and the eye sockets subdivided, which add about a third.
BODY_TRIANGLES = 11700
TEXTURE_SIZE = 2048
AO_SIZE = 1024
# The scan's bumps are fine enough to keep at half size, which keeps the download under 5 MB.
NORMAL_SIZE = 1024
# The scan's bumps are partly noise, above all on the black bands.
NORMAL_STRENGTH = 0.45
# The blur that evens out the band edges: its grid in scan units, and its width in grid cells.
SMOOTHING_CELL = 0.002
SMOOTHING = 2.5

# Side-view (x, z) eye centres of the two sides (+1 = the fish's left, +y).
EYES = {1: (0.349, -0.009), -1: (0.349, -0.009)}
EYE_RADIUS = 0.030
EYE_DOME = 0.42
# From the middle (0) to the rim (1): a large black pupil, a thin silvery-gold ring, a dark iris.
EYE_STOPS = (0.00, 0.50, 0.545, 0.62, 0.74, 0.88, 1.00)
EYE_COLOURS = (
    (0.012, 0.014, 0.022), (0.016, 0.018, 0.026), (0.78, 0.70, 0.50), (0.34, 0.28, 0.20),
    (0.16, 0.13, 0.11), (0.08, 0.07, 0.07), (0.05, 0.04, 0.04),
)

# The scan's pectoral fins are the thin parts in this box that stand out sideways.
PECTORAL_X = (-0.02, 0.25)
PECTORAL_SEED_Y = 0.12
PECTORAL_MIN_Y = 0.070
PECTORAL_THICKNESS = 0.022
SCAR_CENTRE = (0.172, -0.108)
SCAR_RADII = (0.070, 0.062)
# The new pectorals: (x, z) of the top and bottom of the base, the longest ray and the sweep out from the flank.
PECTORAL_BASE = ((0.180, -0.086), (0.168, -0.130))
PECTORAL_LENGTH = 0.19
PECTORAL_SWEEP = math.radians(30)
PECTORAL_RAYS = 6
PECTORAL_SEGMENTS = (36, 9)  # across the fan, base to tip
# The light version for mirrors and shadows: see `light_version`. The pelvics and pennant are light already.
LIGHT_BODY_TRIANGLES = 3400
LIGHT_EYE_TRIANGLES = 240
LIGHT_PECTORAL_SEGMENTS = (PECTORAL_RAYS * 2, 4)

# The scan's pelvic fins hang below this line of the belly, given as (x, z).
BELLY_LINE = ((-0.02, -0.334), (0.04, -0.310), (0.10, -0.286), (0.16, -0.270), (0.23, -0.242))
PELVIC_X = (-0.02, 0.23)
# The new pelvics: front and back of the base, and the tip of each, in side view.
PELVIC_BASE = ((0.180, -0.240), (0.082, -0.268))
PELVIC_TIP = (0.015, -0.430)
# How far each pelvic stands out from the fish's middle plane, at its base and at its tip.
PELVIC_Y = (0.016, 0.046)

# The scan's pennant is what rises above this line, given as (x, z); it leaves the back at `PENNANT_ROOT_X`.
PENNANT_LINE = ((-0.60, 0.36), (-0.30, 0.372), (-0.15, 0.352), (-0.06, 0.335), (0.0, 0.345), (0.035, 0.362))
PENNANT_ROOT_X = 0.075
# The new pennant: a cubic curve from the root to the tip, and its half width at both ends.
PENNANT_CURVE = ((0.098, 0.255), (0.006, 0.440), (-0.33, 0.515), (-0.665, 0.425))
PENNANT_HALF_WIDTH = (0.058, 0.0032)
# The clean top of the back and of the soft dorsal: whatever of the scan stands above it is pressed onto it.
TOP_LINE = (
    (-0.375, 0.040), (-0.364, 0.101), (-0.328, 0.170), (-0.268, 0.234), (-0.190, 0.266), (-0.096, 0.299),
    (-0.040, 0.316), (0.0, 0.330), (0.045, 0.336), (0.090, 0.340), (0.125, 0.330), (0.160, 0.314), (0.200, 0.292),
)
PENNANT_SEGMENTS = (44, 3)

# The muscular body in side view; what lies outside it is median or pelvic fin.
BODY_OUTLINE = [
    (0.498, -0.062), (0.40, 0.02), (0.31, 0.09), (0.24, 0.175), (0.17, 0.25), (0.085, 0.31), (0.0, 0.29),
    (-0.075, 0.22), (-0.16, 0.12), (-0.23, 0.02), (-0.30, -0.055), (-0.315, -0.10), (-0.295, -0.145),
    (-0.22, -0.205), (-0.12, -0.26), (0.0, -0.295), (0.10, -0.29), (0.20, -0.255), (0.30, -0.19),
    (0.40, -0.125), (0.498, -0.078),
]
# Smooth outlines of the soft dorsal, the tail and the anal fin, in side view.
FIN_OUTLINES = (
    [*TOP_LINE[-6::-1], (-0.373, 0.000), (-0.355, -0.035), (-0.325, -0.058), (-0.290, -0.060)],
    [(-0.300, -0.052), (-0.360, -0.035), (-0.420, -0.004), (-0.464, 0.017), (-0.466, -0.030), (-0.464, -0.085),
     (-0.470, -0.156), (-0.435, -0.166), (-0.370, -0.150), (-0.305, -0.138)],
    [(-0.295, -0.148), (-0.318, -0.200), (-0.347, -0.255), (-0.378, -0.310), (-0.374, -0.325),
     (-0.340, -0.337), (-0.270, -0.339), (-0.180, -0.336), (-0.080, -0.331), (0.000, -0.317), (0.060, -0.300), (0.110, -0.284)],
)


def outline_move(points, outlines):
    """The nearest point on any of the `outlines` for each (x, z), and its distance."""
    distance = np.full(len(points), np.inf)
    closest = points.copy()
    for outline in outlines:
        corners = np.array(outline)
        for a, b in zip(corners[:-1], corners[1:]):
            edge = b - a
            on = a + np.clip((points - a) @ edge / (edge @ edge), 0, 1)[:, None] * edge
            away = np.linalg.norm(points - on, axis=1)
            closer = away < distance
            distance[closer], closest[closer] = away[closer], on[closer]
    return closest, distance


def rim_vertices(obj):
    """Side-view points of `obj`, and which of them lie on the edge of its silhouette: fin rim vertices."""
    normals = vertex_normals(obj)
    return positions(obj)[:, [0, 2]], np.abs(normals[:, 1]) < 0.65


def press_under_top_line(obj):
    """Takes the stumps of the pennant and the dorsal spines' tatters off the back."""
    co = positions(obj)
    x, z = co[:, 0], co[:, 2]
    top = np.interp(x, *zip(*TOP_LINE))
    over = (x > TOP_LINE[0][0]) & (x < TOP_LINE[-1][0]) & (z > top)
    co[:, 2] = np.where(over, top, z)
    set_positions(obj, co)
    near = (np.abs(co[:, 2] - top) < 0.022) & (x > TOP_LINE[0][0]) & (x < TOP_LINE[-1][0])
    smooth(obj, near.astype(float), 24)


def level_pennant_root(obj):
    """Brings the ragged notches left where the pennant was cut off up to the top line, so that the back runs
    clean under the new pennant."""
    def along_of(x):
        return smoothstep(-0.13, -0.09, x) * (1 - smoothstep(0.11, 0.15, x))

    co = positions(obj)
    top = np.interp(co[:, 0], *zip(*TOP_LINE))
    near = (along_of(co[:, 0]) > 0) & (co[:, 2] > top - 0.05)
    mesh = bmesh.new()
    mesh.from_mesh(obj.data)
    mesh.verts.ensure_lookup_table()
    edges = [e for e in mesh.edges if near[e.verts[0].index] and near[e.verts[1].index] and e.calc_length() > 0.012]
    bmesh.ops.subdivide_edges(mesh, edges=edges, cuts=1)
    bmesh.ops.triangulate(mesh, faces=[f for f in mesh.faces if len(f.verts) > 3])
    mesh.to_mesh(obj.data)
    mesh.free()

    co = positions(obj)
    x, z = co[:, 0], co[:, 2]
    # The height of the back in each slice along x, and how far it stays under the line there.
    centres = np.arange(-0.14, 0.161, 0.01)
    back = np.array([z[np.abs(x - centre) < 0.007].max() for centre in centres])
    short = np.interp(centres, *zip(*TOP_LINE)) - back
    under_top = np.interp(x, centres, back) - z
    weight = along_of(x) * (1 - smoothstep(0.004, 0.040, under_top))
    co[:, 2] += np.interp(x, centres, short) * weight
    set_positions(obj, co)
    smooth(obj, (weight > 0.3).astype(float), 8)


def even_fin_rims(obj):
    """Gives the soft dorsal, tail and anal fins smooth outlines: their rims are made finer and then moved
    onto `FIN_OUTLINES`, which takes off the specimen's tatters and notches."""
    def near_outline():
        co = positions(obj)
        _, distance = outline_move(co[:, [0, 2]], FIN_OUTLINES)
        return (distance < 0.016) & (outside_distance(co[:, [0, 2]], BODY_OUTLINE) > 0)

    fine = near_outline()
    mesh = bmesh.new()
    mesh.from_mesh(obj.data)
    mesh.verts.ensure_lookup_table()
    edges = [e for e in mesh.edges if fine[e.verts[0].index] and fine[e.verts[1].index] and e.calc_length() > 0.008]
    bmesh.ops.subdivide_edges(mesh, edges=edges, cuts=1)
    bmesh.ops.triangulate(mesh, faces=[f for f in mesh.faces if len(f.verts) > 3])
    mesh.to_mesh(obj.data)
    mesh.free()

    side_view, rim = rim_vertices(obj)
    target, distance = outline_move(side_view, FIN_OUTLINES)
    fin = outside_distance(side_view, BODY_OUTLINE) > 0
    # Rim vertices go onto the outline; those just beside it follow part of the way, so no triangle folds.
    weight = np.where(rim & (distance < 0.028), 1.0, 1 - smoothstep(0.0, 0.012, distance)) * fin
    co = positions(obj)
    co[:, [0, 2]] += (target - side_view) * weight[:, None]
    set_positions(obj, co)


def remove_pectorals(obj):
    thickness = thickness_of(obj)
    fin = scan_pectorals(obj, thickness, PECTORAL_X, PECTORAL_SEED_Y, PECTORAL_MIN_Y, PECTORAL_THICKNESS)
    remove_side_fins(obj, thickness, fin, SCAR_CENTRE, SCAR_RADII, PECTORAL_X[1])


def remove_pelvics_and_pennant(obj):
    co = positions(obj)
    x, y, z = co.T
    belly = np.interp(x, *zip(*BELLY_LINE))
    pelvic = (x > PELVIC_X[0]) & (x < PELVIC_X[1]) & (z < belly)
    pennant = (x < PENNANT_ROOT_X) & (z > np.interp(x, *zip(*PENNANT_LINE)))
    if pelvic.sum() < 100 or pennant.sum() < 100:
        raise RuntimeError(f"found {pelvic.sum()} pelvic and {pennant.sum()} pennant vertices")
    cut_and_fill(obj, pelvic | pennant)
    co = positions(obj)
    x, y, z = co.T
    # The cuts follow the old triangles; round off their zigzags.
    scars = (x > PELVIC_X[0] - 0.02) & (x < PELVIC_X[1] + 0.02) & (z < np.interp(x, *zip(*BELLY_LINE)) + 0.015)
    scars |= (x < PENNANT_ROOT_X + 0.02) & (x > -0.08) & (z > np.interp(x, *zip(*PENNANT_LINE)) - 0.015)
    smooth(obj, scars.astype(float), 14)


# --- textures -------------------------------------------------------------------------------------

LUMINANCE = np.array([0.2126, 0.7152, 0.0722])


def smoothed_in_side_view(point, values, covered):
    """`values` of the texels blurred over the fish's surface as seen from the side, each flank by itself. A blur
    over the texture instead would run from one of its islands into the next."""
    size = (int(1.2 / SMOOTHING_CELL), int(1.2 / SMOOTHING_CELL))
    column = (point[..., 0] + 0.6) / SMOOTHING_CELL
    row = (point[..., 2] + 0.6) / SMOOTHING_CELL
    result = values.copy()
    for side in (point[..., 1] >= 0, point[..., 1] < 0):
        where = covered & side
        at = (row[where].astype(int), column[where].astype(int))
        total, count = np.zeros(size), np.zeros(size)
        np.add.at(total, at, values[where])
        np.add.at(count, at, 1)
        mean = blur(total, SMOOTHING) / np.maximum(blur(count, SMOOTHING), 1e-9)
        # Read between the cells, or the edges would step.
        i, j = column[where] - 0.5, row[where] - 0.5
        i0, j0 = i.astype(int), j.astype(int)
        fi, fj = i - i0, j - j0
        result[where] = (mean[j0, i0] * (1 - fi) + mean[j0, i0 + 1] * fi) * (1 - fj) \
            + (mean[j0 + 1, i0] * (1 - fi) + mean[j0 + 1, i0 + 1] * fi) * fj
    return result


def repaint(obj, images):
    """Cleans the baked maps: white whiter, black blacker, the yellow of a live fish, no fin scars."""
    base = read_image(images["basecolor"])
    normal = read_image(images["normal"])
    ao = read_image(images["ao"])
    vertices, weights, covered = texel_vertex_weights(obj, TEXTURE_SIZE)
    co = positions(obj)

    def per_texel(values):
        return (values[vertices] * weights.reshape(weights.shape + (1,) * (values.ndim - 1))).sum(2)

    point = per_texel(co)
    x, z = point[..., 0], point[..., 2]
    fin = smoothstep(0.0, 0.02, per_texel(outside_distance(co[:, [0, 2]], BODY_OUTLINE)))
    flat = np.array([0.5, 0.5, 1.0])

    # Flecks of mucus and grit, and ragged band edges.
    colour = median5(median5(median5(base, covered), covered), covered)[..., :3]
    brightest, darkest = colour.max(-1), colour.min(-1)
    saturation = (brightest - darkest) / np.maximum(brightest, 1e-3)
    luminance = colour @ LUMINANCE
    # The soft dorsal and the tail are yellow out to their rims, where the specimen has dried dark.
    outside = per_texel(outside_distance(co[:, [0, 2]], BODY_OUTLINE))
    behind = smoothstep(0.004, 0.022, outside) * (1 - smoothstep(-0.08, -0.03, x)) \
        * np.maximum(smoothstep(-0.16, -0.14, z), 1 - smoothstep(-0.41, -0.39, x))
    warm = smoothstep(0.30, 0.55, saturation) * smoothstep(0.02, 0.07, colour[..., 1] - colour[..., 2]) \
        * (x < 0.0) \
        * np.where(outside > 0.004, smoothstep(0.06, 0.16, luminance), smoothstep(0.16, 0.28, luminance))
    # Only the roots of these fins are white; further out the pale flecks are damage.
    white = smoothstep(0.5, 0.7, luminance) * (1 - smoothstep(0.15, 0.3, saturation)) * smoothstep(-0.39, -0.35, x)
    yellow = np.maximum(warm, behind * (1 - white))
    # Black and white: push the two apart, from a smoothed brightness so that the band edges run clean. The
    # head keeps its grey freckles.
    contrast = smoothstep(0.14, 0.68, smoothed_in_side_view(point, luminance, covered))
    target = 0.026 + 0.855 * contrast
    head = smoothstep(0.24, 0.32, x)
    target = target * (1 - head) + (0.02 + 0.86 * smoothstep(0.08, 0.60, luminance)) * head
    neutral = colour * (target / np.maximum(luminance, 1e-3))[..., None]
    # The preserved white is pinkish; keep only a little of its colour, and none of it in the black.
    grey = (neutral @ LUMINANCE)[..., None]
    neutral = grey + (neutral - grey) * (0.45 * smoothstep(0.1, 0.5, grey[..., 0]))[..., None]
    lemon = np.array([0.99, 0.80, 0.02]) * np.clip(0.88 + 0.6 * (luminance - 0.3), 0.74, 1.08)[..., None]
    colour = mix(neutral, lemon, yellow)
    # The black is smooth skin; the scan's bumps there only catch the light and grey it.
    black_skin = (1 - smoothstep(0.08, 0.3, colour @ LUMINANCE)) * (1 - head)
    normal[..., :3] = mix(normal[..., :3], flat, 0.85 * black_skin)
    # The scan's tail and dorsal have small holes, whose patches bake a normal that leans far over and shows as
    # a speck. The membranes are flattened, and wholly wherever it leans that far.
    leaning = 1 - smoothstep(0.80, 0.92, normal[..., 2] * 2 - 1)
    normal[..., :3] = mix(normal[..., :3], flat, behind * np.maximum(leaning, 0.5))

    # The pectoral and pelvic scars: the skin's own black or white, carried down the band.
    scar = 1 - smoothstep(0.85, 1.15, np.hypot((x - SCAR_CENTRE[0]) / SCAR_RADII[0], (z - SCAR_CENTRE[1]) / SCAR_RADII[1]))
    scar *= np.abs(point[..., 1]) > 0.02
    belly = np.interp(x, *zip(*BELLY_LINE))
    scar_below = (1 - smoothstep(0.004, 0.022, z - belly)) * (x > PELVIC_X[0]) * (x < PELVIC_X[1])
    amount = np.maximum(scar, scar_below)
    # The front band runs from (0.09, 0.27) down to (0.11, -0.30); its edges as x over z.
    front_edge = np.interp(z, (-0.33, -0.29, -0.21, -0.10, 0.05), (0.180, 0.205, 0.228, 0.250, 0.262))
    back_edge = np.interp(z, (-0.33, -0.29, -0.21, -0.10, 0.05), (-0.015, 0.030, 0.073, 0.106, 0.126))
    black = smoothstep(-0.008, 0.008, front_edge - x) * smoothstep(-0.008, 0.008, x - back_edge)
    grain = value_noise(point, 0.006) * 0.6 + value_noise(point, 0.0022) * 0.4
    skin = mix(np.array([0.83, 0.815, 0.80]) * (1 + 0.035 * grain)[..., None],
               np.array([0.028, 0.022, 0.022]) * (1 + 0.45 * grain)[..., None], black)
    colour = mix(colour, skin, amount)
    base[..., :3] = colour
    normal[..., :3] = mix(normal[..., :3], flat, amount)
    ao[..., :3] = mix(ao[..., :3], np.ones(3), amount)

    # Fins: brighter AO, since the bake darkens thin parts.
    ao[..., :3] = np.maximum(ao[..., :3], (0.9 * fin)[..., None])

    # Eye sockets: a narrow dark rim under the new eye's edge.
    for side, (ex, ez) in EYES.items():
        from_axis = np.hypot(x - ex, z - ez) / EYE_RADIUS
        near = point[..., 1] * side > 0
        rim = near * (1 - smoothstep(1.08, 1.24, from_axis))
        base[..., :3] = mix(base[..., :3], np.array([0.055, 0.05, 0.05]) * (1 + 0.3 * grain)[..., None], rim)
        normal[..., :3] = mix(normal[..., :3], flat, near * (1 - smoothstep(1.0, 1.2, from_axis)))

    write_image(images["basecolor"], np.clip(base, 0, 1))
    write_image(images["normal"], normal)
    write_image(images["ao"], ao)
    images["ao"].scale(AO_SIZE, AO_SIZE)
    images["ao"].save()
    images["normal"].scale(NORMAL_SIZE, NORMAL_SIZE)
    images["normal"].save()


def paint_masks(obj, thickness):
    """R = median fin, 0 on the body to 1 at a fin's edge; G = thinness."""
    co = positions(obj)
    side_view = co[:, [0, 2]]
    outside = outside_distance(side_view, BODY_OUTLINE)
    _, from_edge = outline_move(side_view, FIN_OUTLINES)
    median_fin = outside / (outside + np.maximum(from_edge - 0.004, 0) + 1e-9)
    median_fin *= (outside > 0) * (1 - smoothstep(0.02, 0.10, co[:, 0]))
    thin = (1 - smoothstep(0.008, 0.040, thickness)) * smoothstep(0.0, 0.03, outside)
    set_masks(obj, np.c_[median_fin, thin, np.zeros(len(co)), np.ones(len(co))])


# --- new fins --------------------------------------------------------------------------------------


def sheet(across, along, point, masks_at):
    """A single sheet of triangles: `point(u, v)` with `across` steps of u and `along` steps of v. Returns the
    points, faces, (u, v) of each point and its masks."""
    co, uvs, masks, faces = [], [], [], []
    for j in range(along + 1):
        for i in range(across + 1):
            u, v = i / across, j / along
            co.append(point(u, v))
            uvs.append((u, v))
            masks.append(masks_at(u, v))
    row = across + 1
    for j in range(along):
        for i in range(across):
            a = j * row + i
            faces.append((a, a + 1, a + row + 1, a + row))
    return co, faces, uvs, masks


def join_sheets(sheets):
    co, faces, uvs, masks = [], [], [], []
    for sheet_co, sheet_faces, sheet_uvs, sheet_masks in sheets:
        faces.extend(tuple(index + len(co) for index in face) for face in sheet_faces)
        co.extend(sheet_co)
        uvs.extend(sheet_uvs)
        masks.extend(sheet_masks)
    return co, faces, uvs, masks


def facing(part, side):
    """`part` with its faces wound so that they look toward `side` along y."""
    co, faces, uvs, masks = part
    normal = sum(((co[f[1]] - co[f[0]]).cross(co[f[3]] - co[f[0]]) for f in faces), Vector())
    if normal.y * side < 0:
        faces = [face[::-1] for face in faces]
    return co, faces, uvs, masks


def part_object(name, part, material):
    co, faces, uvs, masks = part
    obj = new_object(name, co, faces, uvs, material)
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.triangulate(bm, faces=bm.faces)
    bm.to_mesh(obj.data)
    bm.free()
    set_masks(obj, masks)
    return obj


def texture(name, width, height, paint):
    """A packed image painted by `paint(u, v)`, which returns (height, width, 4) values."""
    v, u = (np.mgrid[0:height, 0:width] + 0.5) / np.array([height, width])[:, None, None]
    image = bpy.data.images.new(name, width, height, alpha=True)
    image.pixels.foreach_set(np.clip(paint(u, v), 0, 1).astype(np.float32).ravel())
    image.pack()
    return image


def fin_grain(u, v, rays):
    """Fine streaks running along a fin's rays, in -1..1."""
    return value_noise(np.stack([u * rays, v * 3, u * 0], -1), 1.0)


def opaque_fin_material(name, image, roughness):
    material = fin_material(name, image)
    material.surface_render_method = "DITHERED"
    material.use_backface_culling = False
    tree = material.node_tree
    principled = tree.nodes["Principled BSDF"]
    for link in list(principled.inputs["Alpha"].links):
        tree.links.remove(link)
    principled.inputs["Roughness"].default_value = roughness
    return material


def build_pectorals(body, material, segments, name):
    """One thin, clear, pointed fan on each side, rooted in the flank; B = 1 marks it for the sculling."""
    (top_x, top_z), (bottom_x, bottom_z) = PECTORAL_BASE
    sheets = []
    for side in (1, -1):
        top = Vector((top_x, side * (surface_y(body, top_x, top_z, side) - 0.003), top_z))
        bottom = Vector((bottom_x, side * (surface_y(body, bottom_x, bottom_z, side) - 0.003), bottom_z))
        backward = Vector((-math.cos(PECTORAL_SWEEP), side * math.sin(PECTORAL_SWEEP), 0))
        up = Vector((0, 0, 1))
        out = backward.cross(up).normalized()
        if out.y * side < 0:
            out.negate()

        def point(u, v):  # u 0 the bottom ray, 1 the top one
            angle = math.radians(-24 + 46 * u)
            # Longest a little below the top ray, so the fin comes to a soft point.
            length = PECTORAL_LENGTH * np.interp(u, (0, 0.2, 0.4, 0.6, 0.8, 0.9, 1), (0.45, 0.62, 0.78, 0.93, 1, 0.96, 0.84))
            # The membrane sags a little between the ray tips.
            length *= 1 - 0.035 * (1 - math.cos(math.tau * u * PECTORAL_RAYS)) / 2
            root = bottom.lerp(top, u)
            tip = root + (backward * math.cos(angle) + up * math.sin(angle)) * length
            # The rays meet in a rounded root rather than along a straight cut.
            root = root - backward * (0.022 * (2 * u - 1) ** 2) * (1 - v)
            return root.lerp(tip, v) + out * (0.008 * math.sin(math.pi * v) * (1 - (2 * u - 1) ** 2))

        sheets.append(facing(sheet(*segments, point, lambda u, v: (v, 0.6 + 0.4 * v, 1.0, 1.0)), side))

    return part_object(name, join_sheets(sheets), material)


def pectoral_material():
    def paint(u, v):
        pixels = np.ones(u.shape + (4,))
        streak = fin_grain(u, v, 60)
        pixels[..., :3] = np.array([0.86, 0.72, 0.12]) * (1 + 0.10 * streak)[..., None]
        pixels[..., :3] = mix(pixels[..., :3], np.array([0.72, 0.70, 0.50]), smoothstep(0.55, 0.95, v))
        # The band's black runs out along the base of the fin, further on its upper rays, as on the scan.
        root = 1 - smoothstep(0.20, 0.55, v - 0.10 * u + 0.03 * streak)
        pixels[..., :3] = mix(pixels[..., :3], np.array([0.028, 0.022, 0.022]), root)
        return pixels

    image = texture("coralfish_pectoral", 256, 256, paint)
    material = fin_material("coralfish_fin", image)
    material.use_backface_culling = False
    return material


def build_pelvics():
    """The two black pelvic fins: a firm leading spine that curves back to a point, and the membrane behind it."""
    (front_x, front_z), (back_x, back_z) = PELVIC_BASE
    tip_x, tip_z = PELVIC_TIP
    sheets = []
    for side in (1, -1):
        def point(u, v):  # u 0 the leading edge, 1 the trailing one; v 0 the base, 1 the tip
            front = np.array([front_x, front_z])
            back = np.array([back_x, back_z])
            tip = np.array([tip_x, tip_z])
            lead_bulge = front + (tip - front) * 0.45 + np.array([0.028, -0.012])
            trail_bulge = back + (tip - back) * 0.5 + np.array([-0.085, -0.020])
            lead = (1 - v) ** 2 * front + 2 * v * (1 - v) * lead_bulge + v * v * tip
            trail = (1 - v) ** 2 * back + 2 * v * (1 - v) * trail_bulge + v * v * tip
            x, z = lead + (trail - lead) * u
            y = PELVIC_Y[0] + (PELVIC_Y[1] - PELVIC_Y[0]) * v + 0.006 * math.sin(math.pi * u) * v
            return Vector((x, side * y, z))

        sheets.append(facing(sheet(8, 14, point, lambda u, v: (v, 0.25 * v, 0.0, 1.0)), side))

    def paint(u, v):
        pixels = np.ones(u.shape + (4,))
        ray = np.exp(-((((u * 7) % 1) - 0.5) / 0.14) ** 2) * smoothstep(0.1, 0.4, v)
        streak = fin_grain(u, v, 40)
        pixels[..., :3] = np.array([0.022, 0.019, 0.020]) * (1 + 0.4 * streak)[..., None] + 0.060 * ray[..., None]
        # The pale front of the leading spine.
        pixels[..., :3] = mix(pixels[..., :3], np.array([0.45, 0.43, 0.42]),
                              0.6 * (1 - smoothstep(0.01, 0.06, u)) * (1 - smoothstep(0.2, 0.6, v)))
        return pixels

    material = opaque_fin_material("coralfish_pelvic", texture("coralfish_pelvic", 128, 256, paint), 0.65)
    return part_object("coralfish_pelvics", join_sheets(sheets), material)


def build_pennant():
    """The long white dorsal streamer: a smooth, tapering ribbon in the middle plane. u runs from the root to
    the tip, which the shader bends it by."""
    p0, p1, p2, p3 = (np.array(p) for p in PENNANT_CURVE)
    along, across = PENNANT_SEGMENTS

    def point(t, s):  # s 0 the upper, leading edge, 1 the lower one
        r = 1 - t
        centre = r**3 * p0 + 3 * r * r * t * p1 + 3 * r * t * t * p2 + t**3 * p3
        tangent = 3 * r * r * (p1 - p0) + 6 * r * t * (p2 - p1) + 3 * t * t * (p3 - p2)
        tangent /= np.linalg.norm(tangent)
        normal = np.array([tangent[1], -tangent[0]])  # up, for a curve running backward
        if normal[1] < 0:
            normal = -normal
        wide, narrow = PENNANT_HALF_WIDTH
        half = narrow + (wide - narrow) * r**2.6
        x, z = centre + normal * half * (1 - 2 * s)
        return Vector((x, 0.0022 * math.sin(math.pi * s) * r, z))

    part = sheet(along, across, point, lambda t, s: (0.35 * t, 0.55 + 0.45 * t, 0.0, 1.0))

    def paint(u, v):
        pixels = np.ones(u.shape + (4,))
        streak = value_noise(np.stack([u * 12, v * 14, u * 0], -1), 1.0)
        white = np.array([0.90, 0.89, 0.87])
        membrane = np.array([0.42, 0.36, 0.33])
        # A white spine along the leading edge; the membrane behind it is brownish near the root.
        under = smoothstep(0.30, 0.62, v) * smoothstep(0.03, 0.16, u) * (1 - smoothstep(0.34, 0.72, u))
        pixels[..., :3] = mix(np.broadcast_to(white, u.shape + (3,)), membrane, under) * (1 + 0.05 * streak)[..., None]
        return pixels

    material = opaque_fin_material("coralfish_streamer", texture("coralfish_streamer", 512, 64, paint), 0.5)
    return part_object("coralfish_streamer", part, material)


def main():
    arguments = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    scan = arguments[0] if arguments else os.path.join(REPO, "assets-src/pennant/scene.gltf")

    high = import_clean(scan)
    clean_scan(high, CHART_MATERIAL)
    to_fish_axes(high)
    body = duplicate(high, "coralfish_body")
    decimate_to(body, BODY_TRIANGLES)
    remove_pectorals(body)
    remove_pelvics_and_pennant(body)
    # A fixed thread count: with other bakes running, Cycles has deadlocked on this Mac.
    bpy.context.scene.render.threads_mode = "FIXED"
    bpy.context.scene.render.threads = 4
    bake_to(high, body, TEXTURE_SIZE, OUT_DIR)
    bpy.data.batch_remove([high])

    body.data.name = body.name
    skin = body.data.materials[0]
    skin.name = "coralfish_skin"
    skin.use_backface_culling = False
    skin.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.45
    next(n for n in skin.node_tree.nodes if n.type == "NORMAL_MAP").inputs["Strength"].default_value = NORMAL_STRENGTH
    images = {name: bpy.data.images[f"coralfish_body_{name}"] for name in ("basecolor", "normal", "ao")}

    press_under_top_line(body)
    even_fin_rims(body)
    level_pennant_root(body)
    thickness = thickness_of(body)
    co = positions(body)
    outside = outside_distance(co[:, [0, 2]], BODY_OUTLINE)
    fins = (outside > 0) & (co[:, 0] < 0.05)
    smooth(body, (1 - smoothstep(0.010, 0.022, thickness)) * fins, 4)
    separate_fin_sheets(body, thickness, fins & (thickness < 0.02))
    iris = eye_image("coralfish_eye", EYE_STOPS, EYE_COLOURS)
    eyes = add_eyes(body, "coralfish_eyes", EYES, EYE_RADIUS, EYE_DOME, iris)

    # Adding the eyes subdivided the sockets, so measure again.
    thickness = thickness_of(body)
    repaint(body, images)
    paint_masks(body, thickness)
    fin_skin = pectoral_material()
    pectorals = build_pectorals(body, fin_skin, PECTORAL_SEGMENTS, "coralfish_pectorals")
    parts = [body, eyes, pectorals, build_pelvics(), build_pennant()]
    light = [
        light_version(body, LIGHT_BODY_TRIANGLES),
        light_version(eyes, LIGHT_EYE_TRIANGLES),
        build_pectorals(body, fin_skin, LIGHT_PECTORAL_SEGMENTS, "coralfish_pectorals_far"),
    ]

    # The pennant trails behind the fish and is left out of its length.
    normalise(parts + light, by=[body, parts[3]])

    total = sum(triangle_count(obj) for obj in parts)
    print(f"coralfish parts: {[triangle_count(obj) for obj in parts]}")
    if not 10000 <= total <= 20000:
        raise RuntimeError(f"{total} triangles, wanted 10,000 to 20,000")
    out = os.path.join(OUT_DIR, "coralfish.glb")
    export_glb(parts + light, out, export_vertex_color="ACTIVE")
    print(f"coralfish: {' + '.join(str(triangle_count(obj)) for obj in parts)} = {total} triangles, "
          f"light {' + '.join(str(triangle_count(obj)) for obj in light)} -> {out}")
    all_co = np.concatenate([positions(obj) for obj in parts[:4]])
    print(f"size without the pennant: {np.round(all_co.max(0) - all_co.min(0), 3)}")


main()
