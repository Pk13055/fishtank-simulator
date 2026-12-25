"""Steps shared by the fish scripts in this folder: cleaning and turning a scan, repairing its geometry,
working on its baked textures, and adding eyes, fins and shader masks.

A fish is in Blender's z-up axes: head toward +x, +z up, +y its left side. "Side view" means (x, z).
"""

import math

import bmesh
import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

from common import decimate_to, duplicate

# Cells of the side-view grid that outlines are traced on.
# Both origins are whole multiples of 8 cells from the angelfish's first grid, which keeps its build the same.
GRID_X = (-0.5876, 0.5876)
GRID_Z = (-0.47, 0.47)
CELL = 0.0006


# --- arrays -----------------------------------------------------------------------------------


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


# --- the scan ---------------------------------------------------------------------------------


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


def clean_scan(obj, chart_material):
    """Removes the colour chart and the floating crumbs of the scan, and closes its pinholes."""
    chart = [i for i, slot in enumerate(obj.material_slots) if slot.material.name == chart_material]
    if not chart:
        raise RuntimeError(f"no {chart_material} material: is this the right scan?")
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
        if not len(band):
            continue
        z0, z1 = band[:, 2].min(), band[:, 2].max()
        middles = []
        for share in (0.15, 0.3, 0.45, 0.6, 0.75, 0.85):
            row = band[np.abs(band[:, 2] - (z0 + share * (z1 - z0))) < 0.012]
            if len(row):
                middles.append((row[:, 1].max() + row[:, 1].min()) / 2)
        if middles:  # none where only fin tips at different heights share a slice
            xs.append(x + 0.0125)
            mids.append(np.median(middles))
    fine = np.linspace(-0.5, 0.5, 401)
    midline = np.interp(fine, xs, mids)
    kernel = np.exp(-0.5 * (np.arange(-30, 31) / 12) ** 2)
    midline = np.convolve(np.pad(midline, 30, mode="edge"), kernel / kernel.sum(), mode="valid")
    co[:, 1] -= np.interp(co[:, 0], fine, midline)
    set_positions(obj, co)


def normalise(objects, by=None):
    """Scales and centres `objects` together, so that those in `by` (by default all of them) are exactly 1 long
    and centred."""
    all_co = np.concatenate([positions(obj) for obj in (by or objects)])
    lo, hi = all_co.min(0), all_co.max(0)
    for obj in objects:
        set_positions(obj, (positions(obj) - (lo + hi) / 2) / (hi[0] - lo[0]))


def straighten(obj, *followers, cell=0.02):
    """Moves every part of `obj`'s middle plane onto y = 0: takes out the sideways bend and twist that
    `to_fish_axes`, which only follows the middle line along x, leaves. The `followers`, such as the eyes, are
    moved by the same amounts, so that they stay in place on `obj`. Call with no pectoral fins on."""
    co = positions(obj)
    at = (co[:, [0, 2]] - [-0.6, -0.6]) / cell
    cells = at.astype(int)
    size = int(1.2 / cell)
    low, high = np.full((size, size), np.inf), np.full((size, size), -np.inf)
    np.minimum.at(low, tuple(cells.T), co[:, 1])
    np.maximum.at(high, tuple(cells.T), co[:, 1])
    filled = np.isfinite(low)
    middle = np.zeros((size, size))
    middle[filled] = (low[filled] + high[filled]) / 2
    middle = blur(middle, 1.5) / np.maximum(blur(filled.astype(float), 1.5), 1e-9)
    for part in (obj, *followers):
        co = positions(part)
        # Read between the cells, or the surface would step.
        i, j = ((co[:, [0, 2]] - [-0.6, -0.6]) / cell - 0.5).T
        i0, j0 = i.astype(int), j.astype(int)
        fi, fj = i - i0, j - j0
        co[:, 1] -= (middle[i0, j0] * (1 - fi) + middle[i0 + 1, j0] * fi) * (1 - fj) \
            + (middle[i0, j0 + 1] * (1 - fi) + middle[i0 + 1, j0 + 1] * fi) * fj
        set_positions(part, co)


# --- geometry repair --------------------------------------------------------------------------


def shut_mouth(obj, hinge, slope, angle, reach=0.045):
    """Turns the lower jaw up by `angle` about the side-view `hinge`, to shut a specimen's gaping mouth. The gap
    between the jaws runs forward from the hinge at `slope`; the throat starts to turn `reach` behind the hinge."""
    co = positions(obj)
    x, z = co[:, 0], co[:, 2]
    hinge_x, hinge_z = hinge
    gap = hinge_z + (x - hinge_x) * slope
    weight = smoothstep(hinge_x - reach, hinge_x + 0.012, x) * (1 - smoothstep(-0.004, 0.004, z - gap))
    turn = angle * weight
    dx, dz = x - hinge_x, z - hinge_z
    co[:, 0] = hinge_x + dx * np.cos(turn) - dz * np.sin(turn)
    co[:, 2] = hinge_z + dx * np.sin(turn) + dz * np.cos(turn)
    set_positions(obj, co)


def taper_stalk(obj, start, end, height):
    """Thins the cut end of the tail stalk, `start` to `end` behind the middle, to an edge about `height`, so
    that a new tail fin grows out of it."""
    co = positions(obj)
    amount = smoothstep(start, end, -co[:, 0])
    co[:, 1] *= 1 - 0.96 * amount
    co[:, 2] = height + (co[:, 2] - height) * (1 - 0.3 * amount)
    # The cut follows the old triangles: trim its zigzag to one clean edge, rounded as a fish's tail base is.
    co[:, 0] = np.maximum(co[:, 0], -end + 0.012 + 6 * (co[:, 2] - height) ** 2)
    set_positions(obj, co)
    dissolve_slivers(obj, start)


def dissolve_slivers(obj, start):
    """Removes the slivers that trimming the stalk leaves more than `start` behind the middle, which would show as
    dark flecks."""
    mesh = bmesh.new()
    mesh.from_mesh(obj.data)
    bmesh.ops.dissolve_degenerate(
        mesh, edges=[e for e in mesh.edges if all(-v.co.x > start for v in e.verts)], dist=0.0015)
    bmesh.ops.triangulate(mesh, faces=[f for f in mesh.faces if len(f.verts) > 3])
    mesh.to_mesh(obj.data)
    mesh.free()


def ellipse_distance(points, centre, radii):
    """0 at `centre`, 1 on the ellipse of `radii` about it, in side view."""
    return np.hypot((points[..., 0] - centre[0]) / radii[0], (points[..., 2] - centre[1]) / radii[1])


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


def surface_y(obj, x, z, side):
    """|y| of the outermost surface of `obj` at side-view position (x, z) on `side`."""
    hit, location, _, _ = obj.ray_cast(Vector((x, side * 0.5, z)), Vector((0, -side, 0)))
    if not hit:
        raise RuntimeError(f"no surface at x={x}, z={z}")
    return location.y * side


# --- fins cut from the scan -------------------------------------------------------------------


def scan_pectorals(obj, thickness, box_x, seed_y, min_y, thickest):
    """The vertices of the scan's pectoral fins: the parts thinner than `thickest` between `box_x` along the
    fish that stand out sideways from |y| = `min_y`, and reach beyond `seed_y`."""
    co = positions(obj)
    edges = edges_of(obj)
    result = np.zeros(len(co), dtype=bool)
    for side in (1, -1):
        allowed = (
            (co[:, 0] > box_x[0])
            & (co[:, 0] < box_x[1])
            & (co[:, 1] * side > min_y)
            & (thickness < thickest)
        )
        fin = allowed & (co[:, 1] * side > seed_y)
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
            fin = grown & (co[:, 1] * side > min_y) & (co[:, 0] < box_x[1])
        if fin.sum() < 50:
            raise RuntimeError(f"pectoral fin on side {side} not found")
        result |= fin
    return result


def flank_fit(co, thickness, side, centre, radii):
    """The flank under the pectoral fin on `side` as a function of side-view (x, z) giving |y|: a
    quadratic fitted to the thick body round the scar, an ellipse of `radii` about `centre` in side view."""
    distance = ellipse_distance(co, centre, radii)
    ring = (co[:, 1] * side > 0.02) & (distance > 0.9) & (distance < 1.7) & (thickness > 0.05)

    def terms(points):
        x, z = points[:, 0] - centre[0], points[:, 2] - centre[1]
        return np.c_[np.ones_like(x), x, z, x * x, x * z, z * z]

    rows, values = terms(co[ring]), co[ring, 1] * side
    keep = np.ones(len(values), dtype=bool)
    for _ in range(4):  # drop the fin root and the gill cover's edge
        factors = np.linalg.lstsq(rows[keep], values[keep], rcond=None)[0]
        keep = np.abs(rows @ factors - values) < 0.006
    return lambda points: terms(points) @ factors


def close_holes(obj):
    """Closes the pinholes that decimation can leave, which show as dark flecks."""
    mesh = bmesh.new()
    mesh.from_mesh(obj.data)
    filled = bmesh.ops.holes_fill(mesh, edges=[e for e in mesh.edges if e.is_boundary], sides=0)["faces"]
    bmesh.ops.triangulate(mesh, faces=filled)
    mesh.to_mesh(obj.data)
    mesh.free()


def cut_and_fill(obj, cut):
    """Removes the vertices of `obj` in the mask `cut`, such as a damaged fin, and closes the holes left."""
    mesh = bmesh.new()
    mesh.from_mesh(obj.data)
    mesh.verts.ensure_lookup_table()
    bmesh.ops.delete(mesh, geom=[mesh.verts[i] for i in np.flatnonzero(cut)], context="VERTS")
    keep_largest_island(mesh)
    before = set(mesh.faces)
    for _ in range(10):
        bmesh.ops.delete(mesh, geom=[e for e in mesh.edges if not e.link_faces], context="EDGES")
        bmesh.ops.holes_fill(mesh, edges=[e for e in mesh.edges if e.is_boundary], sides=0)
        # Dictionaries, not sets: a set's order follows memory addresses, and so would the built file's.
        open_vertices = dict.fromkeys(v for e in mesh.edges if e.is_boundary for v in e.verts)
        if not open_vertices:
            break
        # Holes that touch at a vertex cannot be filled; widen them into one.
        bmesh.ops.delete(mesh, geom=list(open_vertices), context="VERTS")
        keep_largest_island(mesh)
    else:
        raise RuntimeError("the body did not close after cutting a fin off it")
    filled = bmesh.ops.triangulate(mesh, faces=[f for f in mesh.faces if f not in before])["faces"]
    for _ in range(3):
        inner = list(dict.fromkeys(e for f in filled if f.is_valid for e in f.edges if e.calc_length() > 0.008))
        cut_up = bmesh.ops.subdivide_edges(mesh, edges=inner, cuts=1)
        faces = list(dict.fromkeys(f for g in cut_up["geom"] if isinstance(g, bmesh.types.BMVert) for f in g.link_faces))
        filled = bmesh.ops.triangulate(mesh, faces=faces)["faces"]
        bmesh.ops.beautify_fill(mesh, faces=filled, edges=list(dict.fromkeys(e for f in filled for e in f.edges)))
    mesh.to_mesh(obj.data)
    mesh.free()
    obj.data.shade_smooth()


def remove_side_fins(obj, thickness, fin, centre, radii, front):
    """Cuts the vertices in the mask `fin` off both flanks of `obj`, with whatever stub is left of them behind
    `front` along x, and closes and smooths the flank over the scar: the ellipse of `radii` about `centre`."""
    co = positions(obj)
    flanks = {side: flank_fit(co, thickness, side, centre, radii) for side in (1, -1)}
    co = positions(obj)
    # Whatever still stands off the flank is a stub or tatter of the fin.
    for side, flank in flanks.items():
        height = co[:, 1] * side - flank(co)
        near = (co[:, 1] * side > 0.02) & (ellipse_distance(co, centre, radii) < 1.35) & (co[:, 0] < front)
        fin |= near & ((height > 0.012) | ((height > 0.004) & (thickness < 0.02)))

    cut_and_fill(obj, fin)

    co = positions(obj)
    for side, flank in flanks.items():
        onto = 1 - smoothstep(0.75, 1.15, ellipse_distance(co, centre, radii))
        onto *= (co[:, 1] * side > 0.02) & (co[:, 1] * side > flank(co) - 0.02)
        co[:, 1] += side * (flank(co) - co[:, 1] * side) * onto
    set_positions(obj, co)
    smooth(obj, 1 - smoothstep(0.8, 1.2, ellipse_distance(co, centre, radii)), 12)


# --- side-view outline ------------------------------------------------------------------------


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


def vertex_normals(obj):
    return np.array([v.normal for v in obj.data.vertices])


# Both faces of a fin membrane are kept at least this far from its middle, so they never cross.
FIN_HALF_THICKNESS = 0.0013


def separate_fin_sheets(obj, thickness, membrane):
    """Keeps the two faces of every fin membrane apart, so none crosses the other and shows through.

    `membrane` masks the vertices of the fins in the fish's middle plane."""
    co = positions(obj)
    normals = vertex_normals(obj)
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


def outside_distance(points, polygon):
    """How far outside `polygon`, a list of side-view corners, each (x, z) lies; 0 inside it."""
    outline = np.array(polygon)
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


# --- light versions ---------------------------------------------------------------------------


def light_version(obj, triangles):
    """A copy of the part `obj` with about `triangles` triangles, sharing its material, which the game draws in
    its place in mirrors and shadows. The game knows it by its name's ending, `_far`. It keeps the UVs and masks,
    so the same swim moves it. Leave it out of `normalise`'s `by`, so that the full parts stay as they are."""
    copy = duplicate(obj, f"{obj.name}_far")
    copy.data.name = copy.name
    decimate_to(copy, triangles)
    return copy


# --- sheets ---------------------------------------------------------------------------------------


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


def curve(points, t):
    """The point a share `t` of the way along the smooth (Catmull-Rom) curve through the side-view `points`."""
    p = np.array(points, dtype=float)
    if len(p) == 2:
        return p[0] + (p[1] - p[0]) * t
    p = np.concatenate([[2 * p[0] - p[1]], p, [2 * p[-1] - p[-2]]])
    lengths = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(p[1:-1], axis=0), axis=1))])
    at = t * lengths[-1]
    i = min(int(np.searchsorted(lengths, at, side="right")), len(lengths) - 1) - 1
    u = (at - lengths[i]) / (lengths[i + 1] - lengths[i])
    a, b, c, d = p[i : i + 4]
    return b + 0.5 * u * (c - a + u * (2 * a - 5 * b + 4 * c - d + u * (3 * b - a - 3 * c + d)))


def patch_point(base, lead, outer, trail, u, v):
    """The side-view (x, z) at (u, v) of the surface that fills four curves. `base` and `outer` run from u = 0
    to 1, `lead` (at u = 0) and `trail` (at u = 1) from v = 0 to 1. The corners of neighbouring curves must
    coincide."""
    return (
        (1 - v) * curve(base, u) + v * curve(outer, u) + (1 - u) * curve(lead, v) + u * curve(trail, v)
        - ((1 - u) * (1 - v) * np.array(base[0]) + u * (1 - v) * np.array(base[-1])
           + (1 - u) * v * np.array(outer[0]) + u * v * np.array(outer[-1]))
    )


def fin_patch(curves, segments, masks_at, y=lambda u, v: 0.0):
    """A clean new fin: a single sheet filling the four side-view `curves` of `patch_point`: (base, leading
    edge, rim, trailing edge), the base hidden in the body. u runs across the rays, v from the base to the rim."""

    def point(u, v):
        x, z = patch_point(*curves, u, v)
        return Vector((x, y(u, v), z))

    return sheet(*segments, point, masks_at)


def pectoral_fans(body, name, material, segments, base, length, profile, angles, sweep, rays, cup=0.006, round_root=0.014):
    """One thin, clear fan on each side, rooted just inside the flank, with the shader masks: R = 0 at the base
    to 1 at the rim, G = thinness, B = 1. `base` is the (x, z) of the top and bottom of the root, `length` the
    longest ray and `profile` the ray lengths as shares of it from the bottom ray to the top one, `angles` those
    two rays' angles up from backward, and `sweep` how far the fan stands out from the flank. The outer rays
    start `round_root` further back than the middle ones, so that the root is no straight line."""
    (top_x, top_z), (bottom_x, bottom_z) = base
    sheets = []
    for side in (1, -1):
        top = Vector((top_x, side * (surface_y(body, top_x, top_z, side) - 0.004), top_z))
        bottom = Vector((bottom_x, side * (surface_y(body, bottom_x, bottom_z, side) - 0.004), bottom_z))
        backward = Vector((-math.cos(sweep), side * math.sin(sweep), 0))
        up = Vector((0, 0, 1))
        out = backward.cross(up).normalized()
        if out.y * side < 0:
            out.negate()

        def point(u, v):
            angle = angles[0] + (angles[1] - angles[0]) * u
            reach = length * np.interp(u, np.linspace(0, 1, len(profile)), profile)
            # The membrane sags a little between the ray tips.
            reach *= 1 - 0.02 * (1 - math.cos(math.tau * u * rays))
            root = bottom.lerp(top, u) + backward * (round_root * (2 * u - 1) ** 2)
            tip = root + (backward * math.cos(angle) + up * math.sin(angle)) * reach
            return root.lerp(tip, v) + out * (cup * math.sin(math.pi * v) * (1 - (2 * u - 1) ** 2))

        sheets.append(facing(sheet(*segments, point, lambda u, v: (v, 0.6 + 0.4 * v, 1.0, 1.0)), side))

    return part_object(name, join_sheets(sheets), material)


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


def smoothed_in_side_view(point, values, covered, cell=0.002, sigma=2.5):
    """`values` of the texels blurred over the fish's surface as seen from the side, each flank by itself. A blur
    over the texture instead would run from one of its islands into the next. The blur is `sigma` cells of `cell`
    wide."""
    size = (int(1.2 / cell), int(1.2 / cell))
    column = (point[..., 0] + 0.6) / cell
    row = (point[..., 2] + 0.6) / cell
    result = values.copy()
    for side in (point[..., 1] >= 0, point[..., 1] < 0):
        where = covered & side
        at = (row[where].astype(int), column[where].astype(int))
        total, count = np.zeros(size), np.zeros(size)
        np.add.at(total, at, values[where])
        np.add.at(count, at, 1)
        mean = blur(total, sigma) / np.maximum(blur(count, sigma), 1e-9)
        # Read between the cells, or the edges would step.
        i, j = column[where] - 0.5, row[where] - 0.5
        i0, j0 = i.astype(int), j.astype(int)
        fi, fj = i - i0, j - j0
        result[where] = (mean[j0, i0] * (1 - fi) + mean[j0, i0 + 1] * fi) * (1 - fj) \
            + (mean[j0 + 1, i0] * (1 - fi) + mean[j0 + 1, i0 + 1] * fi) * fj
    return result


# --- textures ---------------------------------------------------------------------------------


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


def halve_data_maps(name):
    """For an animal small on screen: keeps the relief and occlusion `common.bake_to` made for the object `name`
    at half the colour's size."""
    for map_name in ("normal", "ao"):
        image = bpy.data.images[f"{name}_{map_name}"]
        image.scale(image.size[0] // 2, image.size[1] // 2)
        image.save()


# --- new parts --------------------------------------------------------------------------------


def new_object(name, co, faces, uvs, material):
    """A smooth-shaded object of `faces` over the points `co`, with a (u, v) for each point."""
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(co, [], faces)
    layer = mesh.uv_layers.new(name="UVMap")
    layer.data.foreach_set("uv", [c for loop in mesh.loops for c in uvs[loop.vertex_index]])
    mesh.shade_smooth()
    mesh.materials.append(material)
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    return obj


def set_masks(obj, colours):
    """Gives `obj` the fish shader's masks as its vertex colours, one (R, G, B, A) for each vertex:
    R = fin, 0 on the body to 1 at a fin's edge; G = thinness, for light shining through; B = pectoral fin."""
    attribute = obj.data.color_attributes.new("finMasks", "FLOAT_COLOR", "POINT")
    attribute.data.foreach_set("color", np.ascontiguousarray(colours, dtype=np.float32).ravel())
    obj.data.color_attributes.active_color = attribute
    obj.data.color_attributes.render_color_index = 0


def eye_image(name, stops, colours, size=256):
    """A dark fish eye, flat on: a round pupil and a streaked iris, given as the `colours` at the `stops`
    from the middle (0) to the rim (1)."""
    y, x = (np.mgrid[0:size, 0:size] + 0.5) / size * 2 - 1
    radius = np.hypot(x, y)
    angle = np.arctan2(y, x)
    streaks = value_noise(np.stack([angle * 6, radius * 3, radius * 0], -1), 0.6)
    grain = value_noise(np.stack([x, y, x * 0], -1), 0.045)

    colours = np.array(colours)
    pixels = np.ones((size, size, 4))
    for channel in range(3):
        pixels[..., channel] = np.interp(radius, stops, colours[:, channel])
    iris = smoothstep(0.51, 0.56, radius) * (1 - smoothstep(0.8, 0.95, radius))
    pixels[..., :3] *= (1 + (0.45 * streaks + 0.25 * grain) * iris)[..., None]
    image = bpy.data.images.new(name, size, size, alpha=False)
    image.pixels.foreach_set(np.clip(pixels, 0, 1).astype(np.float32).ravel())
    image.pack()
    return image


def eye_material(image):
    material = bpy.data.materials.new(image.name)
    tree = material.node_tree
    principled = tree.nodes["Principled BSDF"]
    texture = tree.nodes.new("ShaderNodeTexImage")
    texture.image = image
    tree.links.new(texture.outputs["Color"], principled.inputs["Base Color"])
    principled.inputs["Roughness"].default_value = 0.3
    # The cornea (the coat) does the reflecting; a second, rougher reflection would grey the pupil.
    principled.inputs["Specular IOR Level"].default_value = 0.0
    principled.inputs["Coat Weight"].default_value = 1.0
    principled.inputs["Coat Roughness"].default_value = 0.04
    material.use_backface_culling = True
    return material


def add_eyes(body, name, eyes, radius, dome_share, image, rings=9, segments=48, socket_cuts=2):
    """Sinks the clouded lenses into the head and sets a domed, clear-coated eye showing `image` in each socket.

    `eyes` maps a side (+1 = the fish's left, +y) to the eye's side-view (x, z) centre; `dome_share` is the
    height of the cornea above its rim as a share of `radius`. A small fish takes fewer `rings`, `segments`
    and `socket_cuts` (how finely the skin round the socket is subdivided)."""
    for side, (x, z) in eyes.items():
        if socket_cuts:
            subdivide_near(body, (x, side * surface_y(body, x, z, side), z), radius * 1.5, socket_cuts)

    co_list, faces, uvs = [], [], []
    for side, (x, z) in eyes.items():
        ring = [
            Vector((x + 1.15 * radius * math.cos(a), 0, z + 1.15 * radius * math.sin(a)))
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
        sunk = (np.abs(height) < 0.03) & (from_axis < radius * 1.02)
        floor = -0.005
        co[sunk] -= np.array(normal) * np.maximum(height[sunk] - floor, 0)[:, None]
        # Lumps of the old socket just outside would poke over the rim and give it a jagged outline.
        lumps = (np.abs(height) < 0.03) & ~sunk & (from_axis < radius * 1.25)
        co[lumps] -= np.array(normal) * np.maximum(height[lumps], 0)[:, None]
        set_positions(body, co)

        start = len(co_list)
        dome = dome_share * radius
        # (distance from the axis as a share of the radius, height over the rim plane, texture radius)
        profile = [(i / (rings - 1), 0.0012 + dome * (1 - (i / (rings - 1)) ** 2), i / (rings - 1)) for i in range(rings)]
        # The skirt down into the socket tapers inward: the eye is tilted to the side view, and an upright
        # wall would show, ending in a jagged line where the skin cuts it.
        profile.append((0.8, -0.006, 1.0))
        for i, (share, lift, texture) in enumerate(profile):
            for k in range(segments if i else 1):
                a = k * math.tau / segments
                point = centre + normal * lift + (right * math.cos(a) + up * math.sin(a)) * share * radius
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

    return new_object(name, co_list, faces, uvs, eye_material(image))


def fin_material(name, image):
    material = bpy.data.materials.new(name)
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
