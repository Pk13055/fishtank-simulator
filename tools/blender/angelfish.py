"""Rebuilds the angelfish from its scan (ASSETS.md):

    blender -b --factory-startup --python-exit-code 1 -P tools/blender/angelfish.py -- [path/to/scene.gltf]
    tools/pack-assets.sh --uastc-base-colour assets-src/angelfish/build/angelfish.glb public/assets/angelfish.glb

The scan defaults to `assets-src/angelfish/scene.gltf`. The result is 1 unit long, centred, head toward
+x in Blender's z-up axes (+x head, +y up, +z the fish's right side once loaded in three.js).

The scan is only turned and straightened before its detail is baked, so its colour and bumps stay as
photographed. The mouth is capped on the low mesh before the bake and painted afterwards; fin outlines,
new pectoral fins, eyes and shader masks change only the low mesh and its textures. All coordinates below
are in the finished fish's units, measured on this one scan.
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
    Outline,
    add_eyes,
    blur,
    clean_scan,
    edges_of,
    ellipse_distance,
    eye_image,
    fin_material,
    keep_largest_island,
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
    side_mask,
    skin_sampler,
    smooth,
    smoothed_mask,
    smoothstep,
    solve_region,
    surface_y,
    texel_vertex_weights,
    thickness_of,
    to_fish_axes,
    value_noise,
    vertex_colours_from,
    vertex_normals,
    write_image,
)

REPO = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "../.."))
OUT_DIR = os.path.join(REPO, "assets-src/angelfish/build")
CHART_MATERIAL = "Material.001"
# Before the mouth and eyes are added, which subdivide locally: the total stays under 30,000.
BODY_TRIANGLES = 17800
TEXTURE_SIZE = 2048
# Ambient occlusion is soft; half size saves over a megabyte with no visible difference.
AO_SIZE = 1024

# Side-view (x, z) eye centres of the two sides (+1 = the fish's left, +y) and the eye radius.
EYES = {1: (0.3875, 0.0757), -1: (0.3930, 0.0772)}
EYE_RADIUS = 0.0245
EYE_DOME = 0.45  # height of the cornea above its rim, as a share of the radius
# The iris from the middle (0) to the rim (1): a large pupil, an amber ring, bronze darkening to the rim.
EYE_STOPS = (0.00, 0.50, 0.535, 0.61, 0.73, 0.86, 1.00)
EYE_COLOURS = (
    (0.015, 0.018, 0.028), (0.018, 0.020, 0.030), (0.86, 0.62, 0.17), (0.55, 0.34, 0.08),
    (0.25, 0.15, 0.06), (0.09, 0.07, 0.05), (0.07, 0.06, 0.05),
)

# The damaged mouth: everything inside this sphere is cut off and replaced by a new snout tip.
MOUTH_CENTRE = (0.482, 0.0, 0.017)
MOUTH_RADIUS = 0.047
# The new snout from the lips inwards: (x, half width, half height) of each elliptical ring.
MOUTH_HEIGHT = 0.014
LIP_RINGS = [(0.4965, 0.0165, 0.0140), (0.5030, 0.0155, 0.0112), (0.5055, 0.0132, 0.0066), (0.5040, 0.0115, 0.0010)]
# Skin is cloned over damage from this far along the fish (dx, dz).
SNOUT_SOURCE = (-0.080, -0.012)
SCAR_CENTRE = (0.246, -0.070)  # side view; where the scan's pectoral fins sat
SCAR_RADII = (0.060, 0.052)

# Pectoral fins are the thin parts in this box that stand out sideways from the body.
PECTORAL_X = (0.0, 0.30)
PECTORAL_SEED_Y = 0.13
PECTORAL_MIN_Y = 0.070
PECTORAL_THICKNESS = 0.020
# The new pectoral fins: (x, z) of the top and bottom of the base, the longest ray and the sweep.
PECTORAL_BASE = ((0.268, -0.057), (0.261, -0.083))
PECTORAL_LENGTH = 0.118
PECTORAL_SWEEP = math.radians(32)  # out from the flank
PECTORAL_RAYS = 14
PECTORAL_SEGMENTS = (3 * PECTORAL_RAYS, 12)  # across the fan, base to tip
# The light version for mirrors and shadows: see `light_version`.
LIGHT_BODY_TRIANGLES = 3800
LIGHT_EYE_TRIANGLES = 240
LIGHT_PECTORAL_SEGMENTS = (PECTORAL_RAYS, 5)
PECTORAL_TEXTURE_SIZE = 256

# Outline of the muscular body in side view; everything outside it is median or pelvic fin.
BODY_OUTLINE = [
    (0.50, 0.03), (0.42, 0.10), (0.34, 0.165), (0.22, 0.215), (0.08, 0.230), (-0.06, 0.215),
    (-0.17, 0.165), (-0.25, 0.085), (-0.295, 0.045), (-0.31, 0.000), (-0.295, -0.040),
    (-0.25, -0.085), (-0.16, -0.155), (-0.03, -0.195), (0.12, -0.205), (0.24, -0.180),
    (0.33, -0.140), (0.42, -0.075), (0.50, 0.000),
]


# --- the scan -------------------------------------------------------------------------------------


# --- geometry repair ------------------------------------------------------------------------------


def boundary_loop(mesh):
    """The vertices of the single open edge loop of `mesh`, in order."""
    open_edges = [e for e in mesh.edges if e.is_boundary]
    edge = open_edges[0]
    loop = [edge.verts[0], edge.verts[1]]
    while True:
        edge = next(e for e in loop[-1].link_edges if e.is_boundary and e is not edge)
        vertex = edge.other_vert(loop[-1])
        if vertex is loop[0]:
            break
        loop.append(vertex)
    if len(loop) != len(open_edges):
        raise RuntimeError(f"the cut mouth has {len(open_edges)} open edges but a loop of {len(loop)}")
    return loop


def rebuild_mouth(obj):
    """Cuts off the gaping mouth and lofts a small snout with thin closed lips onto the cut."""
    mesh = bmesh.new()
    mesh.from_mesh(obj.data)
    centre = Vector(MOUTH_CENTRE)
    bmesh.ops.delete(mesh, geom=[v for v in mesh.verts if (v.co - centre).length < MOUTH_RADIUS], context="VERTS")
    keep_largest_island(mesh)
    for _ in range(2):  # finer round the cut, so the lips have vertices to shape
        bmesh.ops.subdivide_edges(mesh, edges=[e for e in mesh.edges if e.is_boundary], cuts=1)
        bmesh.ops.triangulate(mesh, faces=[f for f in mesh.faces if len(f.verts) > 3])
    loop = boundary_loop(mesh)
    count = len(loop)
    for _ in range(30):  # the cut follows the triangles; even out its zigzag
        even = [(loop[k - 1].co + loop[k].co * 2 + loop[(k + 1) % count].co) / 4 for k in range(count)]
        for vertex, co in zip(loop, even):
            vertex.co = co

    # Wind the faces the way the surrounding surface is wound.
    edge = mesh.edges.get((loop[0], loop[1]))
    flipped = edge.link_loops[0].vert is loop[0]
    # Every ring takes its angles evenly by arc length round the cut, so no vertices bunch into creases.
    lengths = np.cumsum([0.0] + [(loop[(k + 1) % count].co - loop[k].co).length for k in range(count)])
    turn = 1 if sum(
        math.atan2(a.y * b.z - a.z * b.y, a.y * b.y + a.z * b.z)
        for a, b in ((loop[k].co - centre, loop[(k + 1) % count].co - centre) for k in range(count))
    ) > 0 else -1
    offsets = [math.atan2(loop[k].co.z - centre.z, loop[k].co.y) - turn * math.tau * lengths[k] / lengths[-1]
               for k in range(count)]
    start_angle = math.atan2(sum(map(math.sin, offsets)), sum(map(math.cos, offsets)))
    angles = [start_angle + turn * math.tau * lengths[k] / lengths[-1] for k in range(count)]

    def lip_ring(index):
        x, width, height = LIP_RINGS[index]
        return [Vector((x, width * math.cos(a), MOUTH_HEIGHT + height * math.sin(a))) for a in angles]

    base = lip_ring(0)
    rings = []
    for i in range(1, 11):
        t = i / 10
        ring = []
        for vertex, end in zip(loop, base):
            point = vertex.co.lerp(end, t)
            outward = Vector((0, point.y, point.z - centre.z)).normalized()
            ring.append(point + outward * 0.0045 * math.sin(math.pi * t))
        rings.append(ring)
    for index in range(1, len(LIP_RINGS)):
        rings.append(lip_ring(index))

    previous = loop
    for points in rings:
        ring = [mesh.verts.new(point) for point in points]
        for k in range(count):
            corners = [previous[k], previous[(k + 1) % count], ring[(k + 1) % count], ring[k]]
            if flipped:
                corners.reverse()
            mesh.faces.new(corners)
        previous = ring
    mesh.faces.new(previous[::-1] if flipped else previous)
    bmesh.ops.triangulate(mesh, faces=[f for f in mesh.faces if len(f.verts) > 3])
    mesh.to_mesh(obj.data)
    mesh.free()
    obj.data.shade_smooth()

    co = positions(obj)
    near = 1 - smoothstep(MOUTH_RADIUS * 1.1, MOUTH_RADIUS * 1.4, np.linalg.norm(co - MOUTH_CENTRE, axis=1))
    smooth(obj, near * (1 - smoothstep(0.490, 0.4965, co[:, 0])), 30)


def scar_distance(points):
    """0 at the middle of the pectoral scar, 1 at its edge, in side view."""
    return ellipse_distance(points, SCAR_CENTRE, SCAR_RADII)


def remove_pectorals(obj, scan_image):
    """Cuts the scan's pectoral fins off `obj`, closes and smooths the flank and returns their colour
    from base to tip (from the yellow membrane in `scan_image`). Call while `obj` has the scan's UVs."""
    thickness = thickness_of(obj)
    fin = scan_pectorals(obj, thickness, PECTORAL_X, PECTORAL_SEED_Y, PECTORAL_MIN_Y, PECTORAL_THICKNESS)
    co = positions(obj)
    colours = vertex_colours_from(obj, read_image(scan_image))
    reach = np.hypot(co[:, 0] - SCAR_CENTRE[0], co[:, 2] - SCAR_CENTRE[1])
    yellow = fin & (colours[:, 1] > 0.75 * colours[:, 0]) & (colours[:, 0] - colours[:, 2] > 0.2)
    share = reach / reach[fin].max()
    profile = []
    for lo, hi in ((0.0, 0.4), (0.4, 0.65), (0.65, 1.01)):
        band = yellow & (share >= lo) & (share < hi)
        profile.append(np.median(colours[band if band.any() else yellow], axis=0))
    remove_side_fins(obj, thickness, fin, SCAR_CENTRE, SCAR_RADII, PECTORAL_X[1])
    return profile


# --- side-view outline ----------------------------------------------------------------------------

def spine_zone(points):
    """1 over the front dorsal spines, which keep the scan's own outline."""
    return smoothstep(0.165, 0.19, points[:, 1]) * smoothstep(-0.02, 0.03, points[:, 0])


def pelvic_zone(points):
    return smoothstep(-0.04, 0.0, points[:, 0]) * (1 - smoothstep(-0.19, -0.16, points[:, 1]))


def round_fin_rims(obj):
    """Gives the median fins smooth outlines: the rim is made finer and its vertices moved onto a
    smoothed copy of the fin's own side-view outline, which also fills tears. Returns that outline."""
    mask = side_mask(obj, np.ones(len(obj.data.vertices), dtype=bool))
    raw = Outline(blur(mask.astype(float), 1.0))
    soft = Outline(smoothed_mask(mask, 0.016, 0.008))
    pelvic_soft = Outline(smoothed_mask(mask, 0.003, 0.006))

    co = positions(obj)
    distance, _ = raw.nearest(co[:, [0, 2]])
    fin = (body_distance(co[:, [0, 2]]) > 0) & (co[:, 0] < 0.38)
    fine = fin & (distance < 0.012) & (spine_zone(co[:, [0, 2]]) < 0.5) & (pelvic_zone(co[:, [0, 2]]) < 0.5)
    mesh = bmesh.new()
    mesh.from_mesh(obj.data)
    mesh.verts.ensure_lookup_table()
    edges = [e for e in mesh.edges if fine[e.verts[0].index] and fine[e.verts[1].index] and e.calc_length() > 0.005]
    bmesh.ops.subdivide_edges(mesh, edges=edges, cuts=1)
    bmesh.ops.triangulate(mesh, faces=[f for f in mesh.faces if len(f.verts) > 3])
    mesh.to_mesh(obj.data)
    mesh.free()

    co = positions(obj)
    side_view = co[:, [0, 2]]
    distance, _ = raw.nearest(side_view)
    target_distance, target = soft.nearest(side_view)
    free = (1 - spine_zone(side_view)) * (1 - pelvic_zone(side_view)) * (body_distance(side_view) > 0)
    free *= 1 - smoothstep(0.34, 0.38, co[:, 0])
    rim = np.abs(vertex_normals(obj)[:, 1]) < 0.6
    # Rim vertices go onto the smooth outline; those just inside follow part of the way.
    onto = free * np.where(rim & (distance < 0.008), 1.0, 0.0)
    near = free * (1 - smoothstep(0.0, 0.02, np.abs(distance))) * (target_distance < 0)
    weight = np.maximum(onto, near)
    move = target - side_view
    move *= np.minimum(1, 0.016 / (np.linalg.norm(move, axis=1) + 1e-12))[:, None]
    co[:, [0, 2]] += move * weight[:, None]
    pelvic = pelvic_zone(side_view) * rim * (distance < 0.004) * (body_distance(side_view) > 0.005)
    _, pelvic_target = pelvic_soft.nearest(side_view)
    move = pelvic_target - side_view
    move *= np.minimum(1, 0.008 / (np.linalg.norm(move, axis=1) + 1e-12))[:, None]
    co[:, [0, 2]] += move * pelvic[:, None]
    set_positions(obj, co)
    return soft


def body_distance(points):
    """How far outside `BODY_OUTLINE` each (x, z) lies; 0 inside it."""
    return outside_distance(points, BODY_OUTLINE)


# --- textures -------------------------------------------------------------------------------------


def repaint(obj, images, outline, thickness):
    """Cleans the baked maps where the specimen was damaged: fin rims, mouth and eye sockets."""
    base = read_image(images["basecolor"])
    normal = read_image(images["normal"])
    ao = read_image(images["ao"])
    vertices, weights, covered = texel_vertex_weights(obj, TEXTURE_SIZE)
    co = positions(obj)

    def per_texel(values):
        return (values[vertices] * weights.reshape(weights.shape + (1,) * (values.ndim - 1))).sum(2)

    point = per_texel(co)
    edge_distance, _ = outline.nearest(co[:, [0, 2]])
    fin = smoothstep(0.0, 0.02, body_distance(co[:, [0, 2]]))
    rim = (1 - smoothstep(0.006, 0.016, edge_distance)) * fin

    # Flecks of dried mucus and grit on the fins.
    base = median5(base, covered & (per_texel(fin) > 0.5))

    # Dark tatters on the rims: replace what is much darker or lighter than the fin just inside.
    free = rim > 0.05
    inner = solve_region(edges_of(obj), vertex_colours_from(obj, base), free, order=1)
    inner_texel = per_texel(inner)
    luminance = np.array([0.2126, 0.7152, 0.0722])
    ratio = (base[..., :3] @ luminance + 0.02) / (inner_texel @ luminance + 0.02)
    outlier = np.maximum(1 - smoothstep(0.6, 0.85, ratio), smoothstep(1.25, 1.6, ratio))
    base[..., :3] = mix(base[..., :3], inner_texel, per_texel(rim) * np.maximum(outlier, 0.25))
    ao[..., :3] = np.maximum(ao[..., :3], (0.9 * per_texel(fin))[..., None])

    # Damage is covered with real skin cloned from further back: the snout and the pectoral scars.
    sample = skin_sampler(obj, base.copy())
    flat = np.array([0.5, 0.5, 1.0])
    facing = np.abs(per_texel(vertex_normals(obj))[..., 0])

    def clone(amount, dx, dz):
        where = covered & (amount > 0.002)
        p = point[where]
        side = np.where(p[:, 1] >= 0, 1.0, -1.0)
        return where, p, sample(p[:, 0] + dx, p[:, 2] + dz, side)

    def paste(where, colour, amount):
        base[where, :3] += (colour - base[where, :3]) * amount[where][:, None]
        normal[where, :3] += (flat - normal[where, :3]) * amount[where][:, None]
        ao[where, :3] += (1 - ao[where, :3]) * amount[where][:, None]

    scar = (1 - smoothstep(0.82, 1.12, scar_distance(point))) * (np.abs(point[..., 1]) > 0.02)
    # The shift that best continues the stripes: compare the ring round each scar with its source.
    ring = covered & (np.abs(scar_distance(point) - 1.12) < 0.08) & (np.abs(point[..., 1]) > 0.02)
    ring_points = point[ring][::7]
    ring_colours = base[ring][::7, :3]
    ring_sides = np.sign(ring_points[:, 1])
    shifts = [(dx, dz) for dx in (-0.11, -0.125, -0.14) for dz in np.arange(-0.012, 0.045, 0.004)]
    dx, dz = min(shifts, key=lambda d: np.abs(
        sample(ring_points[:, 0] + d[0], ring_points[:, 2] + d[1], ring_sides) - ring_colours).mean())
    print(f"scar cloned from dx {dx:.3f} dz {dz:.3f}")
    where, _, colour = clone(scar, dx, dz)
    paste(where, colour, scar)

    from_mouth = np.linalg.norm(point - MOUTH_CENTRE, axis=-1)
    snout = 1 - smoothstep(MOUTH_RADIUS * 1.15, MOUTH_RADIUS * 1.6, from_mouth)
    where, p, colour = clone(snout, *SNOUT_SOURCE)
    # Seen from the front a side projection streaks; there, lay the flank on across the snout instead.
    front = sample(0.385 + p[:, 1], p[:, 2] + SNOUT_SOURCE[1], np.ones(len(p)))
    colour += (front - colour) * smoothstep(0.55, 0.85, facing[where])[:, None]
    # No stripe runs into the mouth: the tip takes the skin's own orange.
    orange = np.median(colour[colour[:, 0] - colour[:, 2] > 0.3], axis=0)
    tip = smoothstep(0.482, 0.494, p[:, 0])
    colour += (orange * (1 + 0.07 * value_noise(p, 0.0018) + 0.05 * value_noise(p, 0.0007))[:, None] - colour) * tip[:, None]
    paste(where, colour, snout)

    # Thin lips, a little paler than the skin, and the line where they meet.
    lips = smoothstep(0.4955, 0.5005, point[..., 0]) * (from_mouth < MOUTH_RADIUS)
    base[..., :3] = mix(base[..., :3], np.array([0.78, 0.60, 0.36]) * (1 + 0.1 * value_noise(point, 0.0015))[..., None], 0.55 * lips)
    above = point[..., 2] - MOUTH_HEIGHT
    line = lips * np.exp(-((above / 0.0017) ** 2))
    base[..., :3] = mix(base[..., :3], np.array([0.25, 0.12, 0.07]), 0.9 * line)

    # Eye sockets: the new eye covers the old lens; its pale ring becomes a dusky orbit.
    for side, (x, z) in EYES.items():
        from_axis = np.hypot(point[..., 0] - x, point[..., 2] - z) / EYE_RADIUS
        near = (point[..., 1] * side > 0) & (from_axis < 1.8)
        around = near & (from_axis > 1.45) & covered
        surround = np.median(base[around][:, :3], axis=0)
        orbit = surround * (0.62 + 0.08 * value_noise(point, 0.002))[..., None]
        ring = near * (1 - smoothstep(1.12, 1.4, from_axis))
        base[..., :3] = mix(base[..., :3], orbit, ring)
        normal[..., :3] = mix(normal[..., :3], flat, near * (1 - smoothstep(0.95, 1.1, from_axis)))
        ao[..., :3] = np.maximum(ao[..., :3], (0.9 * ring)[..., None])

    write_image(images["basecolor"], np.clip(base, 0, 1))
    write_image(images["normal"], normal)
    ao_image = images["ao"]
    write_image(ao_image, ao)
    ao_image.scale(AO_SIZE, AO_SIZE)
    ao_image.save()


# --- eyes -----------------------------------------------------------------------------------------


# --- new pectoral fins -------------------------------------------------------------------------


def pectoral_image(profile):
    """The fin seen flat: u across the fan, v from the base to the tip. Alpha thins toward the edge."""
    size = PECTORAL_TEXTURE_SIZE
    v, u = (np.mgrid[0:size, 0:size] + 0.5) / size
    pixels = np.ones((size, size, 4))
    for channel in range(3):
        pixels[..., channel] = np.interp(v, (0.2, 0.55, 0.85), [c[channel] for c in profile])
    # The preserved membrane has faded; bring back the live fish's yellow.
    pixels[..., :3] = mix(pixels[..., :3], np.array([0.82, 0.56, 0.02]), np.full(u.shape, 0.75))
    ray = np.exp(-((((u * PECTORAL_RAYS) % 1) - 0.5) / 0.11) ** 2) * smoothstep(0.1, 0.35, v)
    grain = value_noise(np.stack([u * 90, v * 30, u * 0], -1), 1.0)
    # Olive membrane between lighter yellow rays.
    pixels[..., :3] *= (0.94 + 0.06 * grain)[..., None]
    pixels[..., :3] = mix(pixels[..., :3], np.array([0.98, 0.80, 0.16]), 0.65 * ray)
    pixels[..., 3] = 0.98 - 0.24 * smoothstep(0.3, 1.0, v) * (1 - 0.7 * ray)
    # The fleshy root is the flank's own orange, so the fin grows out of the skin.
    root = 1 - smoothstep(0.04, 0.24, v)
    pixels[..., :3] = mix(pixels[..., :3], np.array([0.80, 0.52, 0.18]) * (1 + 0.1 * grain)[..., None], root)
    pixels[..., 3] = np.maximum(pixels[..., 3], root)
    image = bpy.data.images.new("angelfish_pectoral", size, size, alpha=True)
    image.pixels.foreach_set(np.clip(pixels, 0, 1).astype(np.float32).ravel())
    image.pack()
    return image


def build_pectorals(body, material, segments, name):
    """One closed, thin, rounded fan of rays on each side, rooted just inside the flank, with the shader
    masks: R = 0 at the base to 1 at the edge, G = thinness, B = 1."""
    across, along = segments
    co_list, faces, uvs, masks = [], [], [], []
    (top_x, top_z), (bottom_x, bottom_z) = PECTORAL_BASE
    for side in (1, -1):
        top = Vector((top_x, side * (surface_y(body, top_x, top_z, side) - 0.006), top_z))
        bottom = Vector((bottom_x, side * (surface_y(body, bottom_x, bottom_z, side) - 0.006), bottom_z))
        backward = Vector((-math.cos(PECTORAL_SWEEP), side * math.sin(PECTORAL_SWEEP), 0))
        up = Vector((0, 0, 1))
        normal = backward.cross(up).normalized()
        if normal.y * side < 0:
            normal.negate()
        start = len(co_list)
        for face in (1, -1):
            for j in range(along + 1):
                v = j / along
                for i in range(across + 1):
                    u = i / across  # 0 the bottom ray, 1 the top one
                    spread = 2 * u - 1
                    angle = math.radians(-6 + 36 * spread)
                    length = PECTORAL_LENGTH * math.sqrt(1 - (0.72 * (spread - 0.15) / 1.15) ** 2)
                    length *= 1 - 0.003 * (1 + math.cos(math.tau * u * PECTORAL_RAYS))
                    root = bottom.lerp(top, u)
                    tip = (top + bottom) / 2 + (backward * math.cos(angle) + up * math.sin(angle)) * length
                    ridge = 0.00025 * math.cos(math.tau * (u * PECTORAL_RAYS - 0.5)) * min(1, 4 * v)
                    cup = 0.006 * math.sin(math.pi * v) * (1 - 0.5 * spread**2)
                    half = 0.0045 * (1 - v) ** 5 + 0.0022 * (1 - v) ** 2 + 0.00035
                    co_list.append(root.lerp(tip, v) + normal * (cup + ridge + face * half))
                    uvs.append((u, v))
                    masks.append((v, 0.55 + 0.45 * v, 1.0, 1.0))
        row = across + 1
        grid = lambda layer, i, j: start + layer * row * (along + 1) + j * row + i
        quads = []
        for j in range(along):
            for i in range(across):
                for layer in (0, 1):
                    quad = [grid(layer, i, j), grid(layer, i + 1, j), grid(layer, i + 1, j + 1), grid(layer, i, j + 1)]
                    quads.append(quad if layer == 0 else quad[::-1])
        rim = [(i, 0) for i in range(across)] + [(across, j) for j in range(along)]
        rim += [(i, along) for i in range(across, 0, -1)] + [(0, j) for j in range(along, 0, -1)]
        for k, (i, j) in enumerate(rim):
            ni, nj = rim[(k + 1) % len(rim)]
            quads.append([grid(0, ni, nj), grid(0, i, j), grid(1, i, j), grid(1, ni, nj)])
        # Make the first layer face along `normal`, whichever way round this side came out.
        a, b, c = (co_list[index] for index in quads[0][:3])
        if (b - a).cross(c - a).dot(normal) < 0:
            quads = [quad[::-1] for quad in quads]
        faces.extend(quads)

    fins = new_object(name, co_list, faces, uvs, material)
    set_masks(fins, masks)
    return fins


# --- masks ----------------------------------------------------------------------------------------


def paint_masks(obj, outline, thickness):
    """Vertex colours for the fish shader: R = fin, 0 on the body to 1 at a fin's edge;
    G = thinness, for light shining through; B = pectoral fin, which on the body is none."""
    co = positions(obj)
    side_view = co[:, [0, 2]]
    outside_body = body_distance(side_view)
    from_edge = np.maximum(outline.nearest(side_view)[0], 0)
    median_fin = outside_body / (outside_body + np.maximum(from_edge - 0.004, 0) + 1e-9)
    median_fin *= (outside_body > 0) * (1 - smoothstep(0.38, 0.43, co[:, 0]))

    green = (1 - smoothstep(0.008, 0.045, thickness)) * smoothstep(0.0, 0.03, outside_body)
    colours = np.c_[median_fin, green, np.zeros(len(co)), np.ones(len(co))]

    set_masks(obj, colours)


def main():
    arguments = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    scan = arguments[0] if arguments else os.path.join(REPO, "assets-src/angelfish/scene.gltf")

    high = import_clean(scan)
    clean_scan(high, CHART_MATERIAL)
    to_fish_axes(high)
    body = duplicate(high, "angelfish_body")
    decimate_to(body, BODY_TRIANGLES)
    skin_texture = next(n.image for n in high.active_material.node_tree.nodes if n.type == "TEX_IMAGE")
    pectoral_colours = remove_pectorals(body, skin_texture)
    rebuild_mouth(body)
    bake_to(high, body, TEXTURE_SIZE, OUT_DIR)
    bpy.data.batch_remove([high])

    body.data.name = body.name
    skin = body.data.materials[0]
    skin.name = "angelfish_skin"
    # Double-sided: the thinnest fin rims and the lip line have triangles that would show through.
    skin.use_backface_culling = False
    skin.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.45
    images = {name: bpy.data.images[f"angelfish_body_{name}"] for name in ("basecolor", "normal", "ao")}

    outline = round_fin_rims(body)
    thickness = thickness_of(body)
    # Jags off the median fins, except the spines.
    co = positions(body)
    fins_only = (body_distance(co[:, [0, 2]]) > 0) * (co[:, 0] < 0.36) * (1 - spine_zone(co[:, [0, 2]]))
    smooth(body, (1 - smoothstep(0.010, 0.022, thickness)) * fins_only * (1 - pelvic_zone(co[:, [0, 2]])), 6)
    co = positions(body)
    membrane = (thickness < 0.02) & (body_distance(co[:, [0, 2]]) > 0) & (co[:, 0] < 0.36)
    # The paired fins are not in the middle plane.
    membrane &= pelvic_zone(co[:, [0, 2]]) < 0.01
    separate_fin_sheets(body, thickness, membrane)
    iris = eye_image("angelfish_eye", EYE_STOPS, EYE_COLOURS)
    eyes = add_eyes(body, "angelfish_eyes", EYES, EYE_RADIUS, EYE_DOME, iris)

    # Adding the eyes subdivided the sockets, so measure again.
    thickness = thickness_of(body)
    repaint(body, images, outline, thickness)
    paint_masks(body, outline, thickness)
    fin_skin = fin_material("angelfish_fin", pectoral_image(pectoral_colours))
    fins = build_pectorals(body, fin_skin, PECTORAL_SEGMENTS, "angelfish_pectorals")
    light = [
        light_version(body, LIGHT_BODY_TRIANGLES),
        light_version(eyes, LIGHT_EYE_TRIANGLES),
        build_pectorals(body, fin_skin, LIGHT_PECTORAL_SEGMENTS, "angelfish_pectorals_far"),
    ]
    normalise([body, eyes, fins, *light], by=[body, eyes, fins])

    total = sum(triangle_count(obj) for obj in (body, eyes, fins))
    if not 20000 <= total <= 34000:
        raise RuntimeError(f"{total} triangles, wanted 20,000 to 34,000")
    out = os.path.join(OUT_DIR, "angelfish.glb")
    export_glb([body, eyes, fins, *light], out, export_vertex_color="ACTIVE")
    print(f"angelfish: {triangle_count(body)} + {triangle_count(eyes)} + {triangle_count(fins)} triangles, "
          f"light {' + '.join(str(triangle_count(obj)) for obj in light)} -> {out}")


main()
