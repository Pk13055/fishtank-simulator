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
from mathutils.bvhtree import BVHTree

sys.path.append(os.path.dirname(os.path.abspath(__file__)))
from common import bake_to, decimate_to, duplicate, export_glb, import_clean, triangle_count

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
EYE_TEXTURE_SIZE = 256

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
PECTORAL_TEXTURE_SIZE = 256
# Both faces of a fin membrane are kept at least this far from its middle, so they never cross.
FIN_HALF_THICKNESS = 0.0013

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


def scan_pectorals(obj, thickness):
    """The vertices of the scan's pectoral fins."""
    co = positions(obj)
    edges = edges_of(obj)
    result = np.zeros(len(co), dtype=bool)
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
        # Ragged tips fail the thickness test; take them too.
        for _ in range(4):
            grown = fin.copy()
            for a, b in (edges.T, edges.T[::-1]):
                grown[b[fin[a]]] = True
            fin = grown & (co[:, 1] * side > PECTORAL_MIN_Y) & (co[:, 0] < PECTORAL_X[1])
        if fin.sum() < 50:
            raise RuntimeError(f"pectoral fin on side {side} not found")
        result |= fin
    return result


def scar_distance(points):
    """0 at the middle of the pectoral scar, 1 at its edge, in side view."""
    return np.hypot((points[..., 0] - SCAR_CENTRE[0]) / SCAR_RADII[0], (points[..., 2] - SCAR_CENTRE[1]) / SCAR_RADII[1])


def flank_fit(co, thickness, side):
    """The flank under the pectoral fin on `side` as a function of side-view (x, z) giving |y|: a
    quadratic fitted to the thick body round the scar."""
    distance = scar_distance(co)
    ring = (co[:, 1] * side > 0.02) & (distance > 0.9) & (distance < 1.7) & (thickness > 0.05)

    def terms(points):
        x, z = points[:, 0] - SCAR_CENTRE[0], points[:, 2] - SCAR_CENTRE[1]
        return np.c_[np.ones_like(x), x, z, x * x, x * z, z * z]

    rows, values = terms(co[ring]), co[ring, 1] * side
    keep = np.ones(len(values), dtype=bool)
    for _ in range(4):  # drop the fin root and the gill cover's edge
        factors = np.linalg.lstsq(rows[keep], values[keep], rcond=None)[0]
        keep = np.abs(rows @ factors - values) < 0.006
    return lambda points: terms(points) @ factors


def remove_pectorals(obj, scan_image):
    """Cuts the scan's pectoral fins off `obj`, closes and smooths the flank and returns their colour
    from base to tip (from the yellow membrane in `scan_image`). Call while `obj` has the scan's UVs."""
    thickness = thickness_of(obj)
    fin = scan_pectorals(obj, thickness)
    co = positions(obj)
    colours = vertex_colours_from(obj, read_image(scan_image))
    reach = np.hypot(co[:, 0] - SCAR_CENTRE[0], co[:, 2] - SCAR_CENTRE[1])
    yellow = fin & (colours[:, 1] > 0.75 * colours[:, 0]) & (colours[:, 0] - colours[:, 2] > 0.2)
    share = reach / reach[fin].max()
    profile = []
    for lo, hi in ((0.0, 0.4), (0.4, 0.65), (0.65, 1.01)):
        band = yellow & (share >= lo) & (share < hi)
        profile.append(np.median(colours[band if band.any() else yellow], axis=0))
    flanks = {side: flank_fit(co, thickness, side) for side in (1, -1)}
    # Whatever still stands off the flank is a stub or tatter of the fin.
    for side, flank in flanks.items():
        height = co[:, 1] * side - flank(co)
        near = (co[:, 1] * side > 0.02) & (scar_distance(co) < 1.35) & (co[:, 0] < PECTORAL_X[1])
        fin |= near & ((height > 0.012) | ((height > 0.004) & (thickness < 0.02)))

    mesh = bmesh.new()
    mesh.from_mesh(obj.data)
    mesh.verts.ensure_lookup_table()
    bmesh.ops.delete(mesh, geom=[mesh.verts[i] for i in np.flatnonzero(fin)], context="VERTS")
    keep_largest_island(mesh)
    before = set(mesh.faces)
    for _ in range(10):
        bmesh.ops.delete(mesh, geom=[e for e in mesh.edges if not e.link_faces], context="EDGES")
        bmesh.ops.holes_fill(mesh, edges=[e for e in mesh.edges if e.is_boundary], sides=0)
        open_vertices = {v for e in mesh.edges if e.is_boundary for v in e.verts}
        if not open_vertices:
            break
        # Holes that touch at a vertex cannot be filled; widen them into one.
        bmesh.ops.delete(mesh, geom=list(open_vertices), context="VERTS")
        keep_largest_island(mesh)
    else:
        raise RuntimeError("the flank did not close after cutting the pectoral fins")
    filled = bmesh.ops.triangulate(mesh, faces=[f for f in mesh.faces if f not in before])["faces"]
    for _ in range(3):
        inner = list({e for f in filled if f.is_valid for e in f.edges if e.calc_length() > 0.008})
        cut_up = bmesh.ops.subdivide_edges(mesh, edges=inner, cuts=1)
        faces = list({f for g in cut_up["geom"] if isinstance(g, bmesh.types.BMVert) for f in g.link_faces})
        filled = bmesh.ops.triangulate(mesh, faces=faces)["faces"]
        bmesh.ops.beautify_fill(mesh, faces=filled, edges=list({e for f in filled for e in f.edges}))
    mesh.to_mesh(obj.data)
    mesh.free()
    obj.data.shade_smooth()

    co = positions(obj)
    for side, flank in flanks.items():
        onto = 1 - smoothstep(0.75, 1.15, scar_distance(co))
        onto *= (co[:, 1] * side > 0.02) & (co[:, 1] * side > flank(co) - 0.02)
        co[:, 1] += side * (flank(co) - co[:, 1] * side) * onto
    set_positions(obj, co)
    smooth(obj, 1 - smoothstep(0.8, 1.2, scar_distance(co)), 12)
    return profile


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


def spine_zone(points):
    """1 over the front dorsal spines, which keep the scan's own outline."""
    return smoothstep(0.165, 0.19, points[:, 1]) * smoothstep(-0.02, 0.03, points[:, 0])


def pelvic_zone(points):
    return smoothstep(-0.04, 0.0, points[:, 0]) * (1 - smoothstep(-0.19, -0.16, points[:, 1]))


def vertex_normals(obj):
    return np.array([v.normal for v in obj.data.vertices])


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


def separate_fin_sheets(obj, thickness):
    """Keeps the two faces of every fin membrane apart, so none crosses the other and shows through."""
    co = positions(obj)
    normals = vertex_normals(obj)
    membrane = (thickness < 0.02) & (body_distance(co[:, [0, 2]]) > 0) & (co[:, 0] < 0.36)
    membrane &= pelvic_zone(co[:, [0, 2]]) < 0.01  # the paired fins are not in the middle plane
    cells = to_grid(co[:, [0, 2]]).astype(int) // 8
    shape = cells.max(0) + 1
    total, count = np.zeros(shape), np.zeros(shape)
    near = thickness < 0.03
    np.add.at(total, tuple(cells[near].T), co[near, 1])
    np.add.at(count, tuple(cells[near].T), 1)
    middle = (blur(total, 2.0) / np.maximum(blur(count, 2.0), 1e-9))[tuple(cells.T)]
    side = np.where(normals[:, 1] > 0.3, 1.0, np.where(normals[:, 1] < -0.3, -1.0, 0.0))
    offset = co[:, 1] - middle
    apart = np.where(side != 0, side * np.maximum(side * offset, FIN_HALF_THICKNESS), 0.0)
    co[:, 1] = np.where(membrane, middle + apart, co[:, 1])
    set_positions(obj, co)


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
    return total / np.maximum(np.bincount(loop_vertex, minlength=len(total)), 1)[:, None]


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


def skin_sampler(obj, pixels):
    """Returns a function giving the colour of `obj`'s skin at side-view (x, z) points on a side."""
    obj.data.calc_loop_triangles()
    triangles = obj.data.loop_triangles
    tree = BVHTree.FromPolygons([v.co for v in obj.data.vertices], [t.vertices for t in triangles])
    uv = uv_of(obj)
    corners = [[Vector(obj.data.vertices[i].co) for i in t.vertices] for t in triangles]
    corner_uvs = [uv[list(t.loops)] for t in triangles]
    size = pixels.shape[0]

    def sample(x, z, side):
        result = np.zeros((len(x), 3))
        for n, (px, pz, s) in enumerate(zip(x, z, side)):
            hit, _, index, _ = tree.ray_cast(Vector((px, s * 0.5, pz)), Vector((0, -s, 0)))
            if hit is None:
                hit, _, index, _ = tree.find_nearest(Vector((px, 0, pz)))
            a, b, c = corners[index]
            e0, e1, e2 = b - a, c - a, hit - a
            d00, d01, d11, d20, d21 = e0.dot(e0), e0.dot(e1), e1.dot(e1), e2.dot(e0), e2.dot(e1)
            denominator = d00 * d11 - d01 * d01 or 1e-20
            v = (d11 * d20 - d01 * d21) / denominator
            w = (d00 * d21 - d01 * d20) / denominator
            at = (1 - v - w) * corner_uvs[index][0] + v * corner_uvs[index][1] + w * corner_uvs[index][2]
            column, line = np.clip(at * size - 0.5, 0, size - 1.001)
            i, j = int(column), int(line)
            fx, fy = column - i, line - j
            block = pixels[j : j + 2, i : i + 2, :3]
            result[n] = (block[0, 0] * (1 - fx) + block[0, 1] * fx) * (1 - fy) + (
                block[1, 0] * (1 - fx) + block[1, 1] * fx) * fy
        return result

    return sample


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


def fin_material(image):
    material = bpy.data.materials.new("angelfish_fin")
    tree = material.node_tree
    principled = tree.nodes["Principled BSDF"]
    texture = tree.nodes.new("ShaderNodeTexImage")
    texture.image = image
    tree.links.new(texture.outputs["Color"], principled.inputs["Base Color"])
    tree.links.new(texture.outputs["Alpha"], principled.inputs["Alpha"])
    principled.inputs["Roughness"].default_value = 0.45
    material.surface_render_method = "BLENDED"
    material.use_backface_culling = True
    return material


def build_pectorals(body, profile):
    """One closed, thin, rounded fan of rays on each side, rooted just inside the flank, with the shader
    masks: R = 0 at the base to 1 at the edge, G = thinness, B = 1."""
    across, along = PECTORAL_SEGMENTS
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

    mesh = bpy.data.meshes.new("angelfish_pectorals")
    mesh.from_pydata(co_list, [], faces)
    layer = mesh.uv_layers.new(name="UVMap")
    layer.data.foreach_set("uv", [c for loop in mesh.loops for c in uvs[loop.vertex_index]])
    mesh.shade_smooth()
    mesh.materials.append(fin_material(pectoral_image(profile)))
    attribute = mesh.color_attributes.new("finMasks", "FLOAT_COLOR", "POINT")
    attribute.data.foreach_set("color", [c for mask in masks for c in mask])
    mesh.color_attributes.active_color = attribute
    mesh.color_attributes.render_color_index = 0
    fins = bpy.data.objects.new("angelfish_pectorals", mesh)
    bpy.context.scene.collection.objects.link(fins)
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
    separate_fin_sheets(body, thickness)
    eyes = add_eyes(body)

    # Adding the eyes subdivided the sockets, so measure again.
    thickness = thickness_of(body)
    repaint(body, images, outline, thickness)
    paint_masks(body, outline, thickness)
    fins = build_pectorals(body, pectoral_colours)
    normalise([body, eyes, fins])

    total = sum(triangle_count(obj) for obj in (body, eyes, fins))
    if not 20000 <= total <= 34000:
        raise RuntimeError(f"{total} triangles, wanted 20,000 to 34,000")
    out = os.path.join(OUT_DIR, "angelfish.glb")
    export_glb([body, eyes, fins], out, export_vertex_color="ACTIVE")
    print(f"angelfish: {triangle_count(body)} + {triangle_count(eyes)} + {triangle_count(fins)} triangles -> {out}")


main()
