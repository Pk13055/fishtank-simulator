"""Rebuilds the angelfish from its scan (ASSETS.md):

    blender -b --factory-startup --python-exit-code 1 -P tools/blender/angelfish.py -- [path/to/scene.gltf]
    tools/pack-assets.sh --uastc-base-colour assets-src/angelfish/build/angelfish.glb public/assets/angelfish.glb

The scan defaults to `assets-src/angelfish/scene.gltf`. The result is 1 unit long, centred, head toward
+x in Blender's z-up axes (+x head, +y up, +z the fish's right side once loaded in three.js).

The scan is only turned and straightened before its detail is baked, so its colour and bumps stay as
photographed. The mouth is capped on the low mesh before the bake and painted afterwards; fin outlines,
pectoral pose, eyes and shader masks change only the low mesh and its textures. All coordinates below
are in the finished fish's units, measured on this one scan.
"""

import math
import os
import sys

import bmesh
import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

sys.path.append(os.path.dirname(os.path.abspath(__file__)))
from common import bake_to, decimate_to, duplicate, export_glb, import_clean, triangle_count

REPO = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "../.."))
OUT_DIR = os.path.join(REPO, "assets-src/angelfish/build")
CHART_MATERIAL = "Material.001"
# Before the mouth and eyes are added, which subdivide locally: the total stays under 30,000.
BODY_TRIANGLES = 20000
TEXTURE_SIZE = 2048
# Ambient occlusion is soft; half size saves over a megabyte with no visible difference.
AO_SIZE = 1024

# Side-view (x, z) eye centres of the two sides (+1 = the fish's left, +y) and the eye radius.
EYES = {1: (0.3875, 0.0757), -1: (0.3930, 0.0772)}
EYE_RADIUS = 0.0245
EYE_DOME = 0.45  # height of the cornea above its rim, as a share of the radius
EYE_TEXTURE_SIZE = 256

# The damaged mouth: everything inside this sphere is replaced by a new snout tip with closed lips.
MOUTH_CENTRE = (0.482, 0.0, 0.017)
MOUTH_RADIUS = 0.047
MOUTH_TIP = (0.497, 0.0, 0.017)
MOUTH_HALF_WIDTH = 0.022
# Side-view lip line, from the snout tip back to the corner of the mouth.
LIP_FRONT = (0.497, 0.018)
LIP_CORNER = (0.458, 0.006)

# Pectoral fins are the thin parts in this box that stand out sideways from the body.
PECTORAL_X = (0.0, 0.30)
PECTORAL_SEED_Y = 0.13
PECTORAL_MIN_Y = 0.070
PECTORAL_THICKNESS = 0.020
PECTORAL_SWEEP = math.radians(30)  # the specimen's fins stand out like wings; a live fish holds them back

# Outline of the muscular body in side view; everything outside it is median or pelvic fin.
BODY_OUTLINE = [
    (0.50, 0.03), (0.42, 0.10), (0.34, 0.165), (0.22, 0.215), (0.08, 0.230), (-0.06, 0.215),
    (-0.17, 0.165), (-0.25, 0.085), (-0.295, 0.045), (-0.31, 0.000), (-0.295, -0.040),
    (-0.25, -0.085), (-0.16, -0.155), (-0.03, -0.195), (0.12, -0.205), (0.24, -0.180),
    (0.33, -0.140), (0.42, -0.075), (0.50, 0.000),
]


def smoothstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0.0, 1.0)
    return t * t * (3 - 2 * t)


def positions(obj):
    co = np.empty(len(obj.data.vertices) * 3)
    obj.data.vertices.foreach_get("co", co)
    return co.reshape(-1, 3)


def set_positions(obj, co):
    obj.data.vertices.foreach_set("co", np.ascontiguousarray(co, dtype=np.float32).ravel())
    obj.data.update()


def edges_of(obj):
    edges = np.empty(len(obj.data.edges) * 2, dtype=np.int64)
    obj.data.edges.foreach_get("vertices", edges)
    return edges.reshape(-1, 2)


# --- the scan -------------------------------------------------------------------------------------


def keep_largest_island(mesh):
    unseen = set(mesh.verts)
    islands = []
    while unseen:
        island = [unseen.pop()]
        for vertex in island:
            for edge in vertex.link_edges:
                other = edge.other_vert(vertex)
                if other in unseen:
                    unseen.remove(other)
                    island.append(other)
        islands.append(island)
    islands.sort(key=len)
    bmesh.ops.delete(mesh, geom=[v for island in islands[:-1] for v in island], context="VERTS")


def clean_scan(obj):
    """Removes the colour chart and the floating crumbs of the scan, and closes its pinholes."""
    chart = [i for i, slot in enumerate(obj.material_slots) if slot.material.name == CHART_MATERIAL]
    if not chart:
        raise RuntimeError(f"no {CHART_MATERIAL} material: is this the angelfish scan?")
    mesh = bmesh.new()
    mesh.from_mesh(obj.data)
    bmesh.ops.delete(mesh, geom=[f for f in mesh.faces if f.material_index in chart], context="FACES")

    keep_largest_island(mesh)
    bmesh.ops.holes_fill(mesh, edges=[e for e in mesh.edges if e.is_boundary], sides=0)
    mesh.to_mesh(obj.data)
    mesh.free()


def to_fish_axes(obj):
    """Turns the head to +x, takes the sideways bend out of the body and makes the length 1."""
    co = positions(obj) * np.array([-1.0, -1.0, 1.0])  # half a turn about z
    lo, hi = co.min(0), co.max(0)
    co = (co - (lo + hi) / 2) / (hi[0] - lo[0])

    # The midline: in each slice along x, the median over heights of the middle between the two flanks.
    xs, mids = [], []
    for x in np.arange(-0.5, 0.5, 0.025):
        band = co[(co[:, 0] >= x) & (co[:, 0] < x + 0.025)]
        z0, z1 = band[:, 2].min(), band[:, 2].max()
        middles = []
        for share in (0.15, 0.3, 0.45, 0.6, 0.75, 0.85):
            row = band[np.abs(band[:, 2] - (z0 + share * (z1 - z0))) < 0.012]
            if len(row):
                middles.append((row[:, 1].max() + row[:, 1].min()) / 2)
        xs.append(x + 0.0125)
        mids.append(np.median(middles))
    fine = np.linspace(-0.5, 0.5, 401)
    midline = np.interp(fine, xs, mids)
    kernel = np.exp(-0.5 * (np.arange(-30, 31) / 12) ** 2)
    midline = np.convolve(np.pad(midline, 30, mode="edge"), kernel / kernel.sum(), mode="valid")
    co[:, 1] -= np.interp(co[:, 0], fine, midline)
    set_positions(obj, co)


def normalise(objects):
    """Scales and centres `objects` together so they are exactly 1 long."""
    all_co = np.concatenate([positions(obj) for obj in objects])
    lo, hi = all_co.min(0), all_co.max(0)
    for obj in objects:
        set_positions(obj, (positions(obj) - (lo + hi) / 2) / (hi[0] - lo[0]))


# --- geometry repair ------------------------------------------------------------------------------


def subdivide_near(obj, centre, radius, cuts):
    mesh = bmesh.new()
    mesh.from_mesh(obj.data)
    centre = Vector(centre)
    edges = [e for e in mesh.edges if ((e.verts[0].co + e.verts[1].co) / 2 - centre).length < radius]
    bmesh.ops.subdivide_edges(mesh, edges=edges, cuts=cuts, use_grid_fill=True)
    bmesh.ops.triangulate(mesh, faces=[f for f in mesh.faces if len(f.verts) > 3])
    mesh.to_mesh(obj.data)
    mesh.free()


def solve_region(edges, values, free, order):
    """Replaces `values` at the `free` vertices by the smooth continuation of the others.

    `order` 1 solves Laplace's equation (a plain blend), 2 the biharmonic one, which also carries the
    slope of the surrounding surface into the region.
    """
    count = len(values)
    neighbours = [[] for _ in range(count)]
    for a, b in edges:
        neighbours[a].append(b)
        neighbours[b].append(a)
    free_list = np.flatnonzero(free)
    rows = set(free_list.tolist())
    for _ in range(order - 1):
        rows |= {n for v in rows for n in neighbours[v]}
    used = set(rows)
    for _ in range(order):
        used |= {n for v in used for n in neighbours[v]}
    used = sorted(used)
    index = {v: i for i, v in enumerate(used)}
    laplacian = np.zeros((len(used), len(used)))
    for v in used:
        i = index[v]
        laplacian[i, i] = 1
        inside = [index[n] for n in neighbours[v] if n in index]
        laplacian[i, inside] = -1 / len(inside)
    system = laplacian if order == 1 else laplacian @ laplacian
    free_columns = [index[v] for v in free_list]
    fixed_columns = [index[v] for v in used if not free[v]]
    fixed_values = values[[v for v in used if not free[v]]]
    row_indices = [index[v] for v in sorted(rows)]
    a = system[np.ix_(row_indices, free_columns)]
    b = -system[np.ix_(row_indices, fixed_columns)] @ fixed_values
    result = values.copy()
    result[free_list] = np.linalg.lstsq(a, b, rcond=None)[0]
    return result


def lip_coordinates(points):
    """Signed side-view distance from the lip line (positive above) and how far along it, 0 to 1."""
    start, end = np.array(LIP_FRONT), np.array(LIP_CORNER)
    direction = (end - start) / np.linalg.norm(end - start)
    offset = points[:, [0, 2]] - start
    along = offset @ direction / np.linalg.norm(end - start)
    above = offset @ np.array([direction[1], -direction[0]])
    return above, along


def lip_fade(along):
    return 1 - smoothstep(0.8, 1.15, along)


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
    """Cuts off the gaping mouth and caps the snout with a rounded tip and two closed lips.
    The new vertices are 1 in the `mouth` attribute, for `repaint`."""
    mesh = bmesh.new()
    mesh.from_mesh(obj.data)
    centre = Vector(MOUTH_CENTRE)
    bmesh.ops.delete(mesh, geom=[v for v in mesh.verts if (v.co - centre).length < MOUTH_RADIUS], context="VERTS")
    keep_largest_island(mesh)
    for _ in range(2):  # finer round the cut, so the lips have vertices to shape
        bmesh.ops.subdivide_edges(mesh, edges=[e for e in mesh.edges if e.is_boundary], cuts=1)
        bmesh.ops.triangulate(mesh, faces=[f for f in mesh.faces if len(f.verts) > 3])
    mouth = mesh.verts.layers.float.new("mouth")  # before `loop`: a new layer invalidates vertices
    loop = boundary_loop(mesh)
    for vertex in loop:
        vertex[mouth] = 1
    for _ in range(20):  # the cut follows the triangles; even out its zigzag or the cap folds over it
        even = [(loop[k - 1].co + loop[k].co * 2 + loop[(k + 1) % len(loop)].co) / 4 for k in range(len(loop))]
        for vertex, co in zip(loop, even):
            vertex.co = co
    middle = sum((v.co for v in loop), Vector()) / len(loop)
    half_width = max(abs(v.co.y - middle.y) for v in loop)
    # Which way each boundary vertex's surface is heading, so the cap carries on from it smoothly.
    headings = []
    for vertex in loop:
        behind = [e.other_vert(vertex) for e in vertex.link_edges if not e.other_vert(vertex)[mouth]]
        # A corner of the cut may touch no vertex behind it; its neighbours' headings cover it.
        heading = vertex.co - sum((v.co for v in behind), Vector()) / len(behind) if behind else Vector()
        headings.append(heading.normalized())
    headings = [
        sum((headings[(k + j) % len(loop)] for j in range(-4, 5)), Vector()).normalized() for k in range(len(loop))
    ]
    # Wind the faces the way the surrounding surface is wound.
    edge = mesh.edges.get((loop[0], loop[1]))
    flipped = edge.link_loops[0].vert is loop[0]
    previous = loop
    rings = 14
    for i in range(1, rings + 1):
        t = i / rings
        ring = []
        for vertex, heading in zip(loop, headings):
            start = vertex.co
            # The cap closes on a slit, the mouth, not on a point.
            height = (start - middle).z / MOUTH_RADIUS
            end = Vector((
                MOUTH_TIP[0],
                MOUTH_TIP[1] + (start.y - middle.y) / half_width * MOUTH_HALF_WIDTH,
                MOUTH_TIP[2] + 0.0015 * height,
            ))
            reach = (end - start).length
            into = Vector((0, end.y - start.y, end.z - start.z)).normalized()
            point = (
                start * (2 * t**3 - 3 * t**2 + 1)
                + heading * reach * (t**3 - 2 * t**2 + t)
                + end * (-2 * t**3 + 3 * t**2)
                + into * reach * 1.7 * (t**3 - t**2)
            )
            ring.append(mesh.verts.new(point))
        for vertex in ring:
            vertex[mouth] = 1
        for k in range(len(loop)):
            corners = [previous[k], previous[(k + 1) % len(loop)], ring[(k + 1) % len(loop)], ring[k]]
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
    cap = attribute_values(obj, "mouth")
    around = np.linalg.norm(co - MOUTH_CENTRE, axis=1) < MOUTH_RADIUS * 1.5
    smooth(obj, around.astype(float), 40)
    co = positions(obj)
    normals = np.array([v.normal for v in obj.data.vertices])
    above, along = lip_coordinates(co)
    near = np.maximum(cap, 1 - smoothstep(1.0, 1.3, np.linalg.norm(co - MOUTH_CENTRE, axis=1) / MOUTH_RADIUS))
    shape = (
        0.0040 * np.exp(-(((above - 0.0085) / 0.0055) ** 2))
        + 0.0030 * np.exp(-(((above + 0.0080) / 0.005) ** 2))
        - 0.0050 * np.exp(-((above / 0.0028) ** 2))
    )
    set_positions(obj, co + normals * (shape * near * lip_fade(along))[:, None])
    smooth(obj, cap, 12)


def smooth(obj, weights, iterations):
    """Takes jags off the surface where `weights` is above 0, without shrinking it (Taubin's method)."""
    edges = edges_of(obj)
    count = np.bincount(edges.ravel(), minlength=len(obj.data.vertices))
    co = positions(obj)
    for _ in range(iterations):
        for factor in (0.5, -0.53):
            total = np.zeros_like(co)
            np.add.at(total, edges[:, 0], co[edges[:, 1]])
            np.add.at(total, edges[:, 1], co[edges[:, 0]])
            co += (total / count[:, None] - co) * (factor * weights)[:, None]
    set_positions(obj, co)


def attribute_values(obj, name):
    values = np.empty(len(obj.data.vertices), dtype=np.float32)
    obj.data.attributes[name].data.foreach_get("value", values)
    return values.astype(float)


def thickness_of(obj):
    """How far the opposite surface is behind each vertex: small on fins, large on the body."""
    mesh = obj.data
    tree = BVHTree.FromPolygons([v.co for v in mesh.vertices], [p.vertices for p in mesh.polygons])
    result = np.full(len(mesh.vertices), np.inf)
    for i, vertex in enumerate(mesh.vertices):
        inward = -vertex.normal
        side = inward.orthogonal().normalized()
        other = inward.cross(side)
        # A cone of rays, because straight back from a fin's rim runs along the fin.
        directions = [inward] + [
            inward * 0.5 + (side * math.cos(a) + other * math.sin(a)) * 0.866
            for a in (k * math.pi / 4 for k in range(8))
        ]
        for direction in directions:
            hit = tree.ray_cast(vertex.co + inward * 2e-4, direction)
            if hit[0] is not None:
                result[i] = min(result[i], hit[3] + 2e-4)
    # No ray hits anything only at the very edge of a membrane.
    return np.where(np.isinf(result), 0.0, result)


def pectoral_weights(obj, thickness):
    """Returns for each vertex 0 off the pectoral fins, rising to 1 a short way out from each base,
    and the base of each fin."""
    co = positions(obj)
    edges = edges_of(obj)
    weights = np.zeros(len(co))
    bases = {}
    for side in (1, -1):
        allowed = (
            (co[:, 0] > PECTORAL_X[0])
            & (co[:, 0] < PECTORAL_X[1])
            & (co[:, 1] * side > PECTORAL_MIN_Y)
            & (thickness < PECTORAL_THICKNESS)
        )
        fin = allowed & (co[:, 1] * side > PECTORAL_SEED_Y)
        while True:
            grown = fin.copy()
            for a, b in (edges.T, edges.T[::-1]):
                grown[b[fin[a]]] = True
            grown &= allowed
            if grown.sum() == fin.sum():
                break
            fin = grown
        # Ragged tips fail the thickness test; leaving them behind would stretch them into spikes.
        for _ in range(4):
            grown = fin.copy()
            for a, b in (edges.T, edges.T[::-1]):
                grown[b[fin[a]]] = True
            fin = grown & (co[:, 1] * side > PECTORAL_MIN_Y) & (co[:, 0] < PECTORAL_X[1])
        if fin.sum() < 50:
            raise RuntimeError(f"pectoral fin on side {side} not found")
        reach = co[fin, 1] * side
        base = co[fin][reach < reach.min() + 0.008].mean(0)
        bases[side] = base
        weights[fin] = smoothstep(0.0, 0.035, np.linalg.norm(co[fin] - base, axis=1))
    return weights, bases


def round_pectorals(obj, weights, bases):
    """Trims broken ray tips and fills the tears between them: each fin's reach from its base, as a
    function of direction in the fin's own plane, is replaced by a smoothed one."""
    co = positions(obj)
    for side, base in bases.items():
        fin = (weights > 0) & (co[:, 1] * side > 0)
        offset = co[fin] - base
        _, _, axes = np.linalg.svd(offset - offset.mean(0), full_matrices=False)
        flat = offset @ axes[:2].T
        middle = flat.mean(0)
        angle = np.arctan2(flat[:, 1], flat[:, 0]) - np.arctan2(middle[1], middle[0])
        angle = (angle + math.pi) % math.tau - math.pi
        radius = np.linalg.norm(flat, axis=1)
        bins = np.linspace(angle.min(), angle.max() + 1e-6, 33)
        at = np.digitize(angle, bins) - 1
        reach = np.array([radius[at == i].max() if (at == i).any() else np.nan for i in range(32)])
        reach = np.interp(np.arange(32), np.flatnonzero(~np.isnan(reach)), reach[~np.isnan(reach)])
        padded = np.pad(reach, 2, mode="edge")
        median = np.array([np.median(padded[i : i + 5]) for i in range(32)])
        kernel = np.exp(-0.5 * (np.arange(-4, 5) / 1.2) ** 2)
        soft = np.convolve(np.pad(median, 4, mode="edge"), kernel / kernel.sum(), mode="valid")
        centres = (bins[:-1] + bins[1:]) / 2
        full = np.interp(angle, centres, reach)
        scale = np.interp(angle, centres, soft) / np.maximum(full, 1e-9)
        outer = smoothstep(0.4, 0.9, radius / np.maximum(full, 1e-9))
        in_plane = flat @ axes[:2]
        co[fin] += in_plane * ((np.clip(scale, 0.85, 1.25) - 1) * outer)[:, None]
    set_positions(obj, co)


def pectoral_reach(co, weights, bases):
    """0 at the base of a pectoral fin to 1 at its tip; 0 off the fins."""
    reach = np.zeros(len(co))
    for side, base in bases.items():
        fin = (weights > 0) & (co[:, 1] * side > 0)
        length = np.linalg.norm(co[fin] - base, axis=1)
        reach[fin] = length / length.max()
    return reach


def sweep_pectorals(obj, weights, bases):
    co = positions(obj)
    for side, base in bases.items():
        fin = (weights > 0) & (co[:, 1] * side > 0)
        angle = side * PECTORAL_SWEEP * weights[fin]
        dx, dy = co[fin, 0] - base[0], co[fin, 1] - base[1]
        co[fin, 0] = base[0] + dx * np.cos(angle) - dy * np.sin(angle)
        co[fin, 1] = base[1] + dx * np.sin(angle) + dy * np.cos(angle)
    set_positions(obj, co)


# --- side-view outline ----------------------------------------------------------------------------

GRID_X = (-0.53, 0.53)
GRID_Z = (-0.35, 0.35)
CELL = 0.0006


def to_grid(points):
    return (points - np.array([GRID_X[0], GRID_Z[0]])) / CELL


def fill_triangles(width, height, triangles):
    """Yields (triangle index, rows, columns, barycentric weights) for the cells each triangle covers."""
    for index, (a, b, c) in enumerate(triangles):
        x0, y0 = np.floor(np.minimum(np.minimum(a, b), c)).astype(int)
        x1, y1 = np.ceil(np.maximum(np.maximum(a, b), c)).astype(int)
        x0, y0 = max(x0, 0), max(y0, 0)
        x1, y1 = min(x1, width - 1), min(y1, height - 1)
        area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
        if x1 < x0 or y1 < y0 or abs(area) < 1e-12:
            continue
        xs, ys = np.meshgrid(np.arange(x0, x1 + 1) + 0.5, np.arange(y0, y1 + 1) + 0.5)
        v = ((xs - a[0]) * (c[1] - a[1]) - (ys - a[1]) * (c[0] - a[0])) / area
        w = ((b[0] - a[0]) * (ys - a[1]) - (b[1] - a[1]) * (xs - a[0])) / area
        inside = (v >= -0.02) & (w >= -0.02) & (v + w <= 1.02)
        if inside.any():
            weights = np.stack([1 - v - w, v, w], axis=-1)[inside]
            yield index, (ys[inside] - 0.5).astype(int), (xs[inside] - 0.5).astype(int), weights


def triangles_of(obj):
    obj.data.calc_loop_triangles()
    return np.array([t.vertices for t in obj.data.loop_triangles])


def side_mask(obj, keep):
    """The fish's silhouette seen from the side, over the vertices in `keep`."""
    co = to_grid(positions(obj)[:, [0, 2]])
    width = int((GRID_X[1] - GRID_X[0]) / CELL)
    height = int((GRID_Z[1] - GRID_Z[0]) / CELL)
    mask = np.zeros((height, width), dtype=bool)
    triangles = triangles_of(obj)
    triangles = triangles[keep[triangles].all(1)]
    for _, rows, columns, _ in fill_triangles(width, height, co[triangles]):
        mask[rows, columns] = True
    return mask


def blur(image, sigma):
    radius = int(3 * sigma) + 1
    kernel = np.exp(-0.5 * (np.arange(-radius, radius + 1) / sigma) ** 2)
    kernel /= kernel.sum()
    for axis in (0, 1):
        padded = np.pad(image, [(radius, radius) if a == axis else (0, 0) for a in (0, 1)], mode="edge")
        image = sum(k * np.take(padded, range(i, i + image.shape[axis]), axis=axis) for i, k in enumerate(kernel))
    return image


def smoothed_mask(mask, close, soften):
    """`mask` with notches narrower than about `close` filled and points rounded off over `soften`."""
    steps = int(close / CELL)
    grown = mask.copy()
    for step in range(steps * 2):
        if step == steps:
            grown = ~grown
        near = grown.copy()
        near[1:] |= grown[:-1]
        near[:-1] |= grown[1:]
        near[:, 1:] |= grown[:, :-1]
        near[:, :-1] |= grown[:, 1:]
        if step % 2:  # alternate with diagonals, so the grown shape is round and not a diamond
            near[1:, 1:] |= grown[:-1, :-1]
            near[:-1, :-1] |= grown[1:, 1:]
            near[1:, :-1] |= grown[:-1, 1:]
            near[:-1, 1:] |= grown[1:, :-1]
        grown = near
    return blur((~grown).astype(float), soften / CELL)


class Outline:
    """Signed distance to the edge of a side-view shape: positive inside, in fish units."""

    def __init__(self, field):
        inside = field > 0.5
        core = inside.copy()
        core[1:] &= inside[:-1]
        core[:-1] &= inside[1:]
        core[:, 1:] &= inside[:, :-1]
        core[:, :-1] &= inside[:, 1:]
        rows, columns = np.nonzero(inside & ~core)
        self.points = np.c_[columns + 0.5, rows + 0.5] * CELL + [GRID_X[0], GRID_Z[0]]
        self.field = field
        self.inside = inside

    def nearest(self, points):
        """Signed distance and the closest edge point for each (x, z) in `points`."""
        distance = np.empty(len(points))
        closest = np.empty((len(points), 2))
        for start in range(0, len(points), 512):
            chunk = points[start : start + 512]
            squared = ((chunk[:, None, :] - self.points[None, :, :]) ** 2).sum(-1)
            best = squared.argmin(1)
            distance[start : start + 512] = np.sqrt(squared[np.arange(len(chunk)), best])
            closest[start : start + 512] = self.points[best]
        columns, rows = np.clip(to_grid(points).astype(int), 0, np.array(self.field.shape[::-1]) - 1).T
        return np.where(self.inside[rows, columns], distance, -distance), closest


def trim_fin_edges(obj, pectorals):
    """Moves the rim of the median and pelvic fins onto a smoothed copy of its own outline, which
    fills tears and blunts broken points. The dorsal spines are anatomy and are smoothed less."""
    mask = side_mask(obj, pectorals == 0)
    raw = Outline(blur(mask.astype(float), 1.0))
    soft = smoothed_mask(mask, 0.016, 0.009)
    gentle = smoothed_mask(mask, 0.006, 0.0028)

    co = positions(obj)
    side_view = co[:, [0, 2]]
    raw_distance, edge_point = raw.nearest(side_view)
    dorsal = smoothstep(0.17, 0.21, co[:, 2]) * smoothstep(-0.08, 0.0, co[:, 0])
    moved = np.zeros((len(co), 2))
    for field, share in ((soft, 1 - dorsal), (gentle, dorsal)):
        target = Outline(field)
        # For each rim point, how far outward (negative: inward) the smoothed outline lies.
        offset, _ = target.nearest(edge_point)
        dz, dx = np.gradient(blur(field, 5.0))
        columns, rows = np.clip(to_grid(edge_point).astype(int), 0, np.array(field.shape[::-1]) - 1).T
        outward = -np.c_[dx[rows, columns], dz[rows, columns]]
        outward /= np.linalg.norm(outward, axis=1, keepdims=True) + 1e-12
        moved += outward * (np.clip(offset, -0.014, 0.014) * share)[:, None]
    weight = 1 - smoothstep(0.004, 0.035, np.abs(raw_distance))
    weight *= (pectorals == 0) * (1 - smoothstep(0.38, 0.43, co[:, 0]))  # leave the face alone
    # Closing the gap between the pelvic fins and the belly would stretch a web across it.
    pelvic = smoothstep(-0.04, 0.0, co[:, 0]) * (1 - smoothstep(-0.19, -0.16, co[:, 2]))
    weight *= 1 - pelvic
    co[:, [0, 2]] += moved * weight[:, None]
    set_positions(obj, co)
    return Outline(soft)


def body_distance(points):
    """How far outside `BODY_OUTLINE` each (x, z) lies; 0 inside it."""
    outline = np.array(BODY_OUTLINE)
    inside = np.zeros(len(points), dtype=bool)
    distance = np.full(len(points), np.inf)
    for a, b in zip(outline, np.roll(outline, -1, axis=0)):
        edge = b - a
        along = np.clip((points - a) @ edge / (edge @ edge), 0, 1)
        distance = np.minimum(distance, np.linalg.norm(points - a - along[:, None] * edge, axis=1))
        if a[1] != b[1]:
            crosses = (a[1] > points[:, 1]) != (b[1] > points[:, 1])
            at = a[0] + (points[:, 1] - a[1]) / (b[1] - a[1]) * edge[0]
            inside ^= crosses & (points[:, 0] < at)
    return np.where(inside, 0.0, distance)


# --- textures -------------------------------------------------------------------------------------


def read_image(image):
    width, height = image.size
    pixels = np.empty(width * height * 4, dtype=np.float32)
    image.pixels.foreach_get(pixels)
    return pixels.reshape(height, width, 4)


def write_image(image, pixels):
    image.pixels.foreach_set(pixels.astype(np.float32).ravel())
    image.update()
    image.save()


def uv_of(obj):
    uv = np.empty(len(obj.data.loops) * 2)
    obj.data.uv_layers.active.data.foreach_get("uv", uv)
    return uv.reshape(-1, 2)


def texel_vertex_weights(obj, size):
    """For every texel of a `size` map: the three vertices of `obj` it shows and their weights, with
    the empty gutters around the UV islands filled from the nearest island so mipmaps stay clean."""
    obj.data.calc_loop_triangles()
    loops = np.array([t.loops for t in obj.data.loop_triangles])
    triangles = triangles_of(obj)
    vertices = np.zeros((size, size, 3), dtype=np.int64)
    weights = np.zeros((size, size, 3))
    covered = np.zeros((size, size), dtype=bool)
    for index, rows, columns, barycentric in fill_triangles(size, size, (uv_of(obj) * size)[loops]):
        vertices[rows, columns] = triangles[index]
        weights[rows, columns] = barycentric
        covered[rows, columns] = True
    for _ in range(12):
        for shift in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            take = ~covered & np.roll(covered, shift, (0, 1))
            vertices[take] = np.roll(vertices, shift, (0, 1))[take]
            weights[take] = np.roll(weights, shift, (0, 1))[take]
            covered |= take
    return vertices, weights, covered


def vertex_colours_from(obj, pixels):
    """The average texture colour around each vertex."""
    size = pixels.shape[0]
    loop_vertex = np.array([loop.vertex_index for loop in obj.data.loops])
    at = np.clip((uv_of(obj) * size).astype(int), 0, size - 1)
    total = np.zeros((len(obj.data.vertices), 3))
    np.add.at(total, loop_vertex, pixels[at[:, 1], at[:, 0], :3])
    return total / np.bincount(loop_vertex, minlength=len(total))[:, None]


def median5(pixels, where):
    """A 5 x 5 median of the texels in `where`: removes flecks and keeps stripes."""
    rows, columns = np.nonzero(where)
    size = pixels.shape[0]
    result = pixels.copy()
    for start in range(0, len(rows), 100000):
        r, c = rows[start : start + 100000], columns[start : start + 100000]
        window = np.stack(
            [pixels[(r + dy) % size, (c + dx) % size, :3] for dy in range(-2, 3) for dx in range(-2, 3)]
        )
        result[r, c, :3] = np.median(window, axis=0)
    return result


def value_noise(points, scale):
    """Repeatable grain in -1..1 that sticks to the surface, about `scale` across."""
    cell = np.floor(points / scale)
    fraction = points / scale - cell
    fraction = fraction * fraction * (3 - 2 * fraction)
    total = 0
    for corner in np.ndindex(2, 2, 2):
        hashed = np.modf(np.abs(np.sin((cell + corner) @ [12.9898, 78.233, 37.719]) * 43758.5453))[0]
        weight = np.prod(np.where(corner, fraction, 1 - fraction), axis=-1)
        total = total + weight * (hashed * 2 - 1)
    return total


def mix(a, b, amount):
    return a + (b - a) * amount[..., None]


def repaint(obj, images, outline, thickness, pectorals, bases, mouth):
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
    rim = np.maximum(rim, smoothstep(0.75, 0.9, pectoral_reach(co, pectorals, bases)))

    # Flecks of dried mucus and grit on the fins.
    membrane = np.maximum(fin, pectorals)
    base = median5(base, covered & (per_texel(membrane) > 0.5))

    # Dark tatters on the rims: replace what is much darker or lighter than the fin just inside.
    free = rim > 0.05
    inner = solve_region(edges_of(obj), vertex_colours_from(obj, base), free, order=1)
    inner_texel = per_texel(inner)
    luminance = np.array([0.2126, 0.7152, 0.0722])
    ratio = (base[..., :3] @ luminance + 0.02) / (inner_texel @ luminance + 0.02)
    outlier = np.maximum(1 - smoothstep(0.6, 0.85, ratio), smoothstep(1.25, 1.6, ratio))
    base[..., :3] = mix(base[..., :3], inner_texel, per_texel(rim) * np.maximum(outlier, 0.25))
    ao[..., :3] = np.maximum(ao[..., :3], (0.9 * per_texel(np.clip(fin + pectorals, 0, 1)))[..., None])

    # The mouth: skin colour carried in from around it, fresh grain, pale lips and a dark lip line.
    for _ in range(3):  # reach past the cap, to skin the scan did not damage
        grown = mouth.copy()
        for a, b in (edges_of(obj).T, edges_of(obj).T[::-1]):
            np.maximum.at(grown, b, mouth[a] - 0.25)
        mouth = grown
    colours = vertex_colours_from(obj, base)
    filled = solve_region(edges_of(obj), colours, mouth > 0, order=1)
    # The cut runs close to the damage, so lean on the clean yellow skin a little further back.
    distance = np.linalg.norm(co - MOUTH_CENTRE, axis=1)
    yellow = colours[:, 0] - colours[:, 2] > 0.3  # not a blue stripe
    clean = np.median(colours[yellow & (distance > MOUTH_RADIUS * 1.4) & (distance < MOUTH_RADIUS * 2.4)], axis=0)
    filled[mouth > 0] += (clean - filled[mouth > 0]) * (0.7 * mouth[mouth > 0])[:, None]
    above, along = lip_coordinates(point.reshape(-1, 3))
    above, along = above.reshape(covered.shape), along.reshape(covered.shape)
    patch = np.clip(per_texel(mouth) * 1.3, 0, 1)
    skin = per_texel(filled) * (1 + 0.09 * value_noise(point, 0.0035) + 0.05 * value_noise(point, 0.0013))[..., None]
    lips = np.exp(-(((np.abs(above) - 0.0075) / 0.006) ** 2)) * lip_fade(along)
    skin = mix(skin, np.array([0.86, 0.70, 0.43]) * (1 + 0.08 * value_noise(point, 0.002))[..., None], 0.45 * lips)
    line = np.exp(-((above / 0.0024) ** 2)) * lip_fade(along)
    skin = mix(skin, np.array([0.30, 0.15, 0.08]), 0.85 * line)
    base[..., :3] = mix(base[..., :3], skin, patch)
    flat = np.array([0.5, 0.5, 1.0])
    normal[..., :3] = mix(normal[..., :3], flat, patch)
    ao[..., :3] = mix(ao[..., :3], np.ones(3), patch)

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


def eye_image():
    """A dark fish eye, flat on: large round pupil, amber ring, bronze iris darkening to the rim."""
    size = EYE_TEXTURE_SIZE
    y, x = (np.mgrid[0:size, 0:size] + 0.5) / size * 2 - 1
    radius = np.hypot(x, y)
    angle = np.arctan2(y, x)
    streaks = value_noise(np.stack([angle * 6, radius * 3, radius * 0], -1), 0.6)
    grain = value_noise(np.stack([x, y, x * 0], -1), 0.045)

    stops = [0.00, 0.50, 0.535, 0.61, 0.73, 0.86, 1.00]
    colours = np.array([
        (0.015, 0.018, 0.028), (0.018, 0.020, 0.030), (0.86, 0.62, 0.17), (0.55, 0.34, 0.08),
        (0.25, 0.15, 0.06), (0.09, 0.07, 0.05), (0.07, 0.06, 0.05),
    ])
    pixels = np.ones((size, size, 4))
    for channel in range(3):
        pixels[..., channel] = np.interp(radius, stops, colours[:, channel])
    iris = smoothstep(0.51, 0.56, radius) * (1 - smoothstep(0.8, 0.95, radius))
    pixels[..., :3] *= (1 + (0.45 * streaks + 0.25 * grain) * iris)[..., None]
    image = bpy.data.images.new("angelfish_eye", size, size, alpha=False)
    image.pixels.foreach_set(np.clip(pixels, 0, 1).astype(np.float32).ravel())
    image.pack()
    return image


def eye_material():
    material = bpy.data.materials.new("angelfish_eye")
    tree = material.node_tree
    principled = tree.nodes["Principled BSDF"]
    texture = tree.nodes.new("ShaderNodeTexImage")
    texture.image = eye_image()
    tree.links.new(texture.outputs["Color"], principled.inputs["Base Color"])
    principled.inputs["Roughness"].default_value = 0.3
    # The cornea (the coat) does the reflecting; a second, rougher reflection would grey the pupil.
    principled.inputs["Specular IOR Level"].default_value = 0.0
    principled.inputs["Coat Weight"].default_value = 1.0
    principled.inputs["Coat Roughness"].default_value = 0.04
    material.use_backface_culling = True
    return material


def add_eyes(body):
    """Sinks the clouded lenses into the head and sets a domed, clear-coated eye in each socket."""
    for side, (x, z) in EYES.items():
        subdivide_near(body, (x, side * surface_y(body, x, z, side), z), EYE_RADIUS * 1.5, 2)

    co_list, faces, uvs = [], [], []
    for side, (x, z) in EYES.items():
        ring = [
            Vector((x + 1.15 * EYE_RADIUS * math.cos(a), 0, z + 1.15 * EYE_RADIUS * math.sin(a)))
            for a in (k * math.tau / 16 for k in range(16))
        ]
        for point in ring:
            point.y = side * surface_y(body, point.x, point.z, side)
        centre = sum(ring, Vector()) / len(ring)
        normal = sum(
            ((ring[k] - centre).cross(ring[(k + 1) % 16] - centre) for k in range(16)), Vector()
        ).normalized()
        if normal.y * side < 0:
            normal.negate()
        right = Vector((0, 0, 1)).cross(normal).normalized()  # horizontal across the eye
        up = normal.cross(right)

        co = positions(body)
        relative = co - np.array(centre)
        height = relative @ np.array(normal)
        from_axis = np.linalg.norm(relative - height[:, None] * np.array(normal), axis=1)
        sunk = (np.abs(height) < 0.03) & (from_axis < EYE_RADIUS * 1.02)
        floor = -0.005
        co[sunk] -= np.array(normal) * np.maximum(height[sunk] - floor, 0)[:, None]
        # Lumps of the old socket just outside would poke over the rim and give it a jagged outline.
        lumps = (np.abs(height) < 0.03) & ~sunk & (from_axis < EYE_RADIUS * 1.25)
        co[lumps] -= np.array(normal) * np.maximum(height[lumps], 0)[:, None]
        set_positions(body, co)

        rings, segments = 9, 48
        start = len(co_list)
        dome = EYE_DOME * EYE_RADIUS
        # (distance from the axis as a share of the radius, height over the rim plane, texture radius)
        profile = [(i / (rings - 1), 0.0012 + dome * (1 - (i / (rings - 1)) ** 2), i / (rings - 1)) for i in range(rings)]
        # The skirt down into the socket tapers inward: the eye is tilted to the side view, and an upright
        # wall would show, ending in a jagged line where the skin cuts it.
        profile.append((0.8, -0.006, 1.0))
        for i, (share, lift, texture) in enumerate(profile):
            for k in range(segments if i else 1):
                a = k * math.tau / segments
                point = centre + normal * lift + (right * math.cos(a) + up * math.sin(a)) * share * EYE_RADIUS
                co_list.append(point)
                uvs.append((0.5 + 0.5 * texture * math.cos(a), 0.5 + 0.5 * texture * math.sin(a)))
        first = lambda i: start + 1 + (i - 1) * segments
        for k in range(segments):
            faces.append((start, first(1) + k, first(1) + (k + 1) % segments))
        for i in range(1, rings):
            for k in range(segments):
                a, b = first(i) + k, first(i) + (k + 1) % segments
                c, d = first(i + 1) + k, first(i + 1) + (k + 1) % segments
                faces.extend([(a, c, d), (a, d, b)])

    mesh = bpy.data.meshes.new("angelfish_eyes")
    mesh.from_pydata(co_list, [], faces)
    layer = mesh.uv_layers.new(name="UVMap")
    layer.data.foreach_set("uv", [c for loop in mesh.loops for c in uvs[loop.vertex_index]])
    mesh.shade_smooth()
    mesh.materials.append(eye_material())
    eyes = bpy.data.objects.new("angelfish_eyes", mesh)
    bpy.context.scene.collection.objects.link(eyes)
    return eyes


def surface_y(obj, x, z, side):
    """|y| of the outermost surface of `obj` at side-view position (x, z) on `side`."""
    hit, location, _, _ = obj.ray_cast(Vector((x, side * 0.5, z)), Vector((0, -side, 0)))
    if not hit:
        raise RuntimeError(f"no surface at x={x}, z={z}")
    return location.y * side


# --- masks ----------------------------------------------------------------------------------------


def paint_masks(obj, outline, thickness, pectorals, bases):
    """Vertex colours for the fish shader: R = fin, 0 on the body to 1 at a fin's edge;
    G = thinness, for light shining through; B = pectoral fin."""
    co = positions(obj)
    side_view = co[:, [0, 2]]
    outside_body = body_distance(side_view)
    from_edge = np.maximum(outline.nearest(side_view)[0], 0)
    median_fin = outside_body / (outside_body + np.maximum(from_edge - 0.004, 0) + 1e-9)
    median_fin *= (outside_body > 0) * (1 - smoothstep(0.38, 0.43, co[:, 0]))

    # On the pectorals the same ramp runs from the base of each fin to its tip.
    red = np.where(pectorals > 0, pectoral_reach(co, pectorals, bases), median_fin)
    green = (1 - smoothstep(0.008, 0.045, thickness)) * np.maximum(smoothstep(0.0, 0.03, outside_body), pectorals)
    colours = np.c_[red, green, pectorals, np.ones(len(co))]

    attribute = obj.data.color_attributes.new("finMasks", "FLOAT_COLOR", "POINT")
    attribute.data.foreach_set("color", colours.astype(np.float32).ravel())
    obj.data.color_attributes.active_color = attribute
    obj.data.color_attributes.render_color_index = 0


def main():
    arguments = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    scan = arguments[0] if arguments else os.path.join(REPO, "assets-src/angelfish/scene.gltf")

    high = import_clean(scan)
    clean_scan(high)
    to_fish_axes(high)
    body = duplicate(high, "angelfish_body")
    decimate_to(body, BODY_TRIANGLES)
    rebuild_mouth(body)
    bake_to(high, body, TEXTURE_SIZE, OUT_DIR)
    bpy.data.batch_remove([high])

    body.data.name = body.name
    skin = body.data.materials[0]
    skin.name = "angelfish_skin"
    skin.use_backface_culling = True
    skin.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.45
    images = {name: bpy.data.images[f"angelfish_body_{name}"] for name in ("basecolor", "normal", "ao")}

    thickness = thickness_of(body)
    pectorals, bases = pectoral_weights(body, thickness)
    outline = trim_fin_edges(body, pectorals)
    round_pectorals(body, pectorals, bases)
    smooth(body, 1 - smoothstep(0.010, 0.022, thickness), 40)
    sweep_pectorals(body, pectorals, bases)
    body.data.attributes.new("pectoral", "FLOAT", "POINT").data.foreach_set("value", pectorals.astype(np.float32))
    eyes = add_eyes(body)

    # Adding the eyes subdivided the sockets, so measure again; the attribute was interpolated.
    thickness = thickness_of(body)
    pectorals = attribute_values(body, "pectoral")
    body.data.attributes.remove(body.data.attributes["pectoral"])
    mouth = attribute_values(body, "mouth")
    body.data.attributes.remove(body.data.attributes["mouth"])
    repaint(body, images, outline, thickness, pectorals, bases, mouth)
    paint_masks(body, outline, thickness, pectorals, bases)
    normalise([body, eyes])

    total = triangle_count(body) + triangle_count(eyes)
    if not 20000 <= total <= 30000:
        raise RuntimeError(f"{total} triangles, wanted 20,000 to 30,000")
    out = os.path.join(OUT_DIR, "angelfish.glb")
    export_glb([body, eyes], out, export_vertex_color="ACTIVE")
    print(f"angelfish: {triangle_count(body)} + {triangle_count(eyes)} triangles -> {out}")


main()
