"""Builds the aquarium snail: the body of a scanned land snail, its shell taken off and its feelers slimmed, under
the scanned shell of a nerite, recoloured pale and translucent with fine dark speckles.

    blender -b --factory-startup --python-exit-code 1 --threads 4 -P tools/blender/snail.py -- \
        <snail/scene.gltf> <nerite/scene.gltf>
    tools/pack-assets.sh assets-src/snail/build/snail.glb public/assets/snail.glb

The model is 1 long from the shell's back to the feelers' tips, head toward +x, +y up (Blender's +z) and the
foot's sole on y = 0. The vertex colours are the crawler shader's masks: R = the sole's share of the foot wave,
G = thinness, B = feeler (0 at its root to 1 at its tip), A = the soft body, which draws into the shell. The
node extras carry what the shader needs of the shape: `feelerRoot` (x, y, |z|), `tuckAnchor` (x, y, z) inside the
shell, and `shellRim`, the height of the shell's rim over the sole.
"""

import math
import os
import sys

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import bake_to, decimate_to, duplicate, export_glb, import_clean, triangle_count  # noqa: E402
from fish import (  # noqa: E402
    clean_scan, halve_data_maps, keep_largest_island, positions, read_image, set_masks, set_positions, smooth, smoothstep,
    texel_vertex_weights, thickness_of, value_noise, write_image,
)

OUT_DIR = "assets-src/snail/build"
CHART_MATERIAL = "Material.001"
BODY_TRIANGLES, SHELL_TRIANGLES = 4600, 3200
LIGHT_BODY_TRIANGLES, LIGHT_SHELL_TRIANGLES = 1300, 600
BODY_TEXTURE, SHELL_TEXTURE = 512, 512

# In the land snail's own units (2 long, head toward +x, sole at z = 0).
# Its shell is cut off above the foot: everything higher than this behind the neck.
CUT_HEIGHT, CUT_HEIGHT_NECK, NECK_X = 0.17, 0.46, 0.18
# The feelers, root to tip on the left side; the right is its mirror image.
FEELER_ROOT, FEELER_TIP = (0.78, 0.10, 0.27), (1.00, 0.26, 0.67)
FEELER_REACH = 0.09
FEELER_SLIM = 0.95
# The nerite shell over the body: its length, the x of its middle and the height of its lowest rim.
SHELL_LENGTH, SHELL_X, SHELL_RIM = 1.3, -0.14, 0.11
# How the scan is turned: aperture down, apex to the back.
# The pitch brings the aperture level with the sole.
SHELL_TURN = Matrix.Rotation(math.radians(28), 4, "Y") @ Matrix.Rotation(math.radians(-90), 4, "Z") @ Matrix.Rotation(math.radians(90), 4, "X")

SKIN = np.array([0.60, 0.53, 0.45])
SOLE = np.array([0.72, 0.66, 0.56])
SPECKLE = np.array([0.13, 0.10, 0.08])


def stand_body(path):
    """The land snail without its shell, head toward +x, sole at z = 0."""
    obj = import_clean(path)
    obj.data.transform(Matrix.Rotation(math.radians(90), 4, "Z"))
    co = positions(obj)
    co[:, 2] -= co[:, 2].min()
    set_positions(obj, co)
    ceiling = np.where(co[:, 0] < NECK_X, CUT_HEIGHT, CUT_HEIGHT_NECK)
    ceiling = CUT_HEIGHT + (CUT_HEIGHT_NECK - CUT_HEIGHT) * smoothstep(NECK_X - 0.12, NECK_X + 0.12, co[:, 0])
    cut = (co[:, 2] > ceiling) & (co[:, 0] < NECK_X + 0.12)
    mesh = bmesh.new()
    mesh.from_mesh(obj.data)
    mesh.verts.ensure_lookup_table()
    bmesh.ops.delete(mesh, geom=[mesh.verts[i] for i in np.flatnonzero(cut)], context="VERTS")
    keep_largest_island(mesh)
    filled = bmesh.ops.holes_fill(mesh, edges=[e for e in mesh.edges if e.is_boundary], sides=0)["faces"]
    bmesh.ops.triangulate(mesh, faces=filled)
    mesh.to_mesh(obj.data)
    mesh.free()
    return obj


def feelers(co):
    """Per vertex: how far along a feeler it is (0 off them and at the root, 1 at the tip), and the point of
    its feeler's axis nearest it."""
    along = np.zeros(len(co))
    axis = co.copy()
    for side in (1, -1):
        root = np.array(FEELER_ROOT) * [1, side, 1]
        run = np.array(FEELER_TIP) * [1, side, 1] - root
        t = np.clip((co - root) @ run / (run @ run), 0, 1.15)
        nearest = root + t[:, None] * run
        on = (np.linalg.norm(co - nearest, axis=1) < FEELER_REACH) & (t > 0) & (co[:, 1] * side > 0.02)
        along[on] = np.minimum(t[on], 1)
        axis[on] = nearest[on]
    return along, axis


def slim_feelers(obj):
    co = positions(obj)
    along, axis = feelers(co)
    if not 40 < (along > 0.3).sum():
        raise RuntimeError("the feelers were not found where FEELER_ROOT and FEELER_TIP say")
    slim = 1 - (1 - FEELER_SLIM) * smoothstep(0.0, 0.4, along)
    set_positions(obj, axis + (co - axis) * slim[:, None])


def stand_shell(path):
    """The nerite's shell, aperture down and apex to the back, over where the body's own shell sat."""
    obj = import_clean(path)
    clean_scan(obj, CHART_MATERIAL)
    obj.data.transform(SHELL_TURN)
    co = positions(obj)
    lo, hi = co.min(0), co.max(0)
    co = (co - (lo + hi) / 2) * (SHELL_LENGTH / (hi[0] - lo[0]))
    co[:, 0] += SHELL_X
    co[:, 2] += SHELL_RIM - co[:, 2].min()
    set_positions(obj, co)
    return obj


def recolour(obj, size):
    """Turns the land snail's baked brown into a pale, translucent grey-brown with fine dark speckles."""
    image = bpy.data.images[f"{obj.name}_basecolor"]
    pixels = read_image(image)
    vertices, weights, covered = texel_vertex_weights(obj, size)
    at = (positions(obj)[vertices] * weights[..., None]).sum(2)
    normal_z = (np.array([v.normal for v in obj.data.vertices])[vertices] * weights[..., None]).sum(2)[..., 2]
    lum = pixels[..., :3] @ np.array([0.2126, 0.7152, 0.0722])
    shade = np.clip(lum / np.median(lum[covered]), 0.45, 1.6) ** 0.45
    sole = smoothstep(-0.4, -0.8, normal_z)
    colour = SKIN + (SOLE - SKIN) * sole[..., None]
    colour = colour * shade[..., None]
    # Darker along the back of the neck, as in living snails.
    back = smoothstep(0.5, 0.95, normal_z) * (1 - smoothstep(0.02, 0.12, np.abs(at[..., 1])))
    colour *= (1 - 0.3 * back)[..., None]
    # Two grains turned against each other, so that neither shows its cells.
    turned = at @ np.array([[0.8, 0.36, -0.48], [-0.6, 0.48, -0.64], [0.0, 0.8, 0.6]])
    fine = smoothstep(0.12, 0.5, value_noise(turned, 0.011) + 0.5 * value_noise(at + 3.1, 0.019))
    cloud = smoothstep(0.0, 0.7, value_noise(at + 7.3, 0.13) + 0.5 * value_noise(turned, 0.05))
    speckle = np.clip(fine * (0.45 + 0.5 * cloud) + 0.2 * cloud, 0, 1) * (1 - 0.8 * sole)
    colour += (SPECKLE - colour) * speckle[..., None]
    pixels[..., :3] = np.clip(colour, 0, 1)
    write_image(image, pixels)


def deepen(obj):
    """More contrast in the shell's checks, which the water and the distance would otherwise wash out."""
    image = bpy.data.images[f"{obj.name}_basecolor"]
    pixels = read_image(image)
    colour = np.clip(pixels[..., :3] ** 1.5 * 1.35, 0, 1)
    # The worn, pale spire would glow beside the rest: its highlights are held down.
    light = colour @ np.array([0.2126, 0.7152, 0.0722])
    held = np.where(light > 0.45, 0.45 + (light - 0.45) * 0.3, light) / np.maximum(light, 1e-4)
    colour = colour * held[..., None]
    # And their green toward bone.
    pale = smoothstep(0.3, 0.55, light)[..., None]
    pixels[..., :3] = colour + (colour * np.array([1.05, 0.93, 0.86]) - colour) * pale
    write_image(image, pixels)


def body_masks(obj):
    co = positions(obj)
    along, _ = feelers(co)
    sole = 1 - smoothstep(0.02, 0.16, co[:, 2])
    thin = np.maximum(1 - smoothstep(0.03, 0.22, thickness_of(obj)), 0.25)
    return np.c_[sole, thin, along, np.ones(len(co))]


def bake(high, name, triangles, size):
    low = duplicate(high, name)
    decimate_to(low, triangles)
    low.data.shade_smooth()
    bake_to(high, low, size, os.path.join(OUT_DIR, name))
    bpy.data.batch_remove([high])
    halve_data_maps(name)
    low.data.name = name
    low.data.materials[0].name = name
    return low


def main():
    body_path, shell_path = sys.argv[sys.argv.index("--") + 1 :][:2]
    bpy.context.scene.render.threads_mode = "FIXED"
    bpy.context.scene.render.threads = 4

    high = stand_body(body_path)
    slim_feelers(high)
    high.name = "high_body"
    body = bake(high, "snail_body", BODY_TRIANGLES, BODY_TEXTURE)
    recolour(body, BODY_TEXTURE)
    set_masks(body, body_masks(body))

    # The body's high mesh is gone, so importing the shell must not clear the scene: keep a copy of the body.
    kept = os.path.join(os.path.abspath(OUT_DIR), "body.blend")
    bpy.data.libraries.write(kept, {body}, fake_user=True)
    high = stand_shell(shell_path)
    high.name = "high_shell"
    shell = bake(high, "snail_shell", SHELL_TRIANGLES, SHELL_TEXTURE)
    deepen(shell)
    set_masks(shell, np.zeros((len(shell.data.vertices), 4)))
    with bpy.data.libraries.load(kept) as (source, target):
        target.objects = ["snail_body"]
    body = target.objects[0]
    bpy.context.scene.collection.objects.link(body)
    os.remove(kept)

    parts = [body, shell]
    for part in parts:
        part.data.materials[0].use_backface_culling = True
    light = []
    for part, triangles in zip(parts, (LIGHT_BODY_TRIANGLES, LIGHT_SHELL_TRIANGLES)):
        copy = duplicate(part, f"{part.name}_far")
        copy.data.name = copy.name
        decimate_to(copy, triangles)
        light.append(copy)

    # 1 long, centred along and across, the sole at 0.
    co = np.concatenate([positions(part) for part in parts])
    lo, hi = co.min(0), co.max(0)
    scale = 1 / (hi[0] - lo[0])
    offset = np.array([(lo[0] + hi[0]) / 2, 0.0, 0.0])
    for part in parts + light:
        set_positions(part, (positions(part) - offset) * scale)

    def game(point):
        """A Blender point of the land snail's units as (x, y, z) of the built model."""
        x, y, z = (np.array(point) - offset) * scale
        return [float(x), float(z), float(-y)]

    for part in (body, light[0]):
        part["feelerRoot"] = [game(FEELER_ROOT)[0], game(FEELER_ROOT)[1], abs(game(FEELER_ROOT)[2])]
        part["tuckAnchor"] = game((SHELL_X + 0.08, 0.0, SHELL_RIM + 0.2))
        part["shellRim"] = float(SHELL_RIM * scale)

    total = sum(triangle_count(part) for part in parts)
    far = sum(triangle_count(part) for part in light)
    if total > 8000 or far > 2000:
        raise RuntimeError(f"{total} triangles and {far} light, allowed 8000 and 2000")
    out = os.path.join(OUT_DIR, "snail.glb")
    export_glb(parts + light, out, export_vertex_color="ACTIVE", export_extras=True)
    print(f"snail: {[triangle_count(p) for p in parts]} = {total} triangles, light {far}; "
          f"extent {((hi - lo) * scale).round(3)} -> {out}")


main()
