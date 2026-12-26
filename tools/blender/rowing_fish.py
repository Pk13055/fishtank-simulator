"""Steps shared by puffer.py and wrasse.py: the two fish that row with their fins.

Their fins are all built new. The pectorals (`_fin`) scull; the median and pelvic fins are single sheer sheets
(`_veil`) whose rays, colours and clearness are painted in one texture, a tile for each fin.
"""

import bpy
import numpy as np

from common import bake_to
from fish import dissolve_slivers, fin_grain, fin_material, fin_patch, join_sheets, mix, part_object, positions, set_positions, smoothstep, texture


def cut_tail_and_outside(co, outline_distance, tail_from, outside_behind):
    """Which vertices at `co` are fin: more than a hair outside the body's side view and behind `outside_behind`
    along x, or behind `tail_from`."""
    return ((outline_distance > 0.0015) & (co[:, 0] < outside_behind)) | (co[:, 0] < tail_from)


def thin_stalk(obj, start, end, height):
    """Thins the end of the tail stalk, `start` to `end` behind the middle, to an edge about `height`, inside
    which the new tail fin begins. Unlike `taper_stalk` it leaves the rounded end of the body's outline as it is."""
    co = positions(obj)
    amount = smoothstep(start, end, -co[:, 0])
    co[:, 1] *= 1 - 0.96 * amount
    co[:, 2] = height + (co[:, 2] - height) * (1 - 0.3 * amount)
    co[:, 0] = np.maximum(co[:, 0], -end + 0.012)
    set_positions(obj, co)
    dissolve_slivers(obj, start)


def bake_skin(high, body, prefix, out_dir, texture_size, normal_strength, roughness):
    """Bakes `high` onto `body`, names its material `<prefix>_skin` and returns the three baked images."""
    # A fixed thread count: with other bakes running, Cycles has deadlocked on this Mac.
    bpy.context.scene.render.threads_mode = "FIXED"
    bpy.context.scene.render.threads = 4
    bake_to(high, body, texture_size, out_dir)
    body.data.name = body.name
    skin = body.data.materials[0]
    skin.name = f"{prefix}_skin"
    skin.use_backface_culling = False
    skin.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = roughness
    next(n for n in skin.node_tree.nodes if n.type == "NORMAL_MAP").inputs["Strength"].default_value = normal_strength
    return {name: bpy.data.images[f"{body.name}_{name}"] for name in ("basecolor", "normal", "ao")}


def rays(u, v, count, width):
    """Where the fine rays of a fin run, 0 to 1: `count` of them across u, each about `width` of its spacing
    wide, wavering a little and splitting in two toward the rim."""
    waver = 0.12 * fin_grain(u, v, count)
    single = np.exp(-((((u * count + waver) % 1) - 0.5) / width) ** 2)
    double = np.exp(-((((u * count * 2 + waver) % 1) - 0.5) / (width * 1.3)) ** 2)
    return single + (double - single) * smoothstep(0.55, 0.8, v)


def rim_fade(u, v, count, scallop=0.03, soft=0.07):
    """The clearness toward the rim: it ends softly, a little further out at each ray's tip than between them."""
    between = (1 - np.cos((u * count) * 2 * np.pi)) / 2
    end = 1.0 - scallop * (1 - between)
    return 1 - smoothstep(end - soft, end, v)


def veil_atlas(name, size, tiles, paint):
    """One texture for all the sheer fins: `tiles` maps each fin to (u from, u to, v from, v to) in it, and
    `paint(fin, u, v)` returns that fin's (height, width, 4) pixels."""
    pixels = np.zeros((size, size, 4))
    for fin, (u0, u1, v0, v1) in tiles.items():
        width, height = int((u1 - u0) * size), int((v1 - v0) * size)
        u, v = np.meshgrid((np.arange(width) + 0.5) / width, (np.arange(height) + 0.5) / height)
        row, column = int(v0 * size), int(u0 * size)
        pixels[row : row + height, column : column + width] = paint(fin, u, v)
    image = bpy.data.images.new(name, size, size, alpha=True)
    image.pixels.foreach_set(np.clip(pixels, 0, 1).astype(np.float32).ravel())
    image.pack()
    return image


def veil_material(name, image):
    material = fin_material(name, image)
    material.use_backface_culling = False
    material.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.4
    return material


def build_veils(material, name, atlas_size, tiles, fins):
    """The sheer fins as one object. `fins` is a list of (tile, curves, segments, masks_at, y): see `fin_patch`."""
    sheets = []
    for tile, curves, segments, masks_at, y in fins:
        co, faces, uvs, masks = fin_patch(curves, segments, masks_at, y)
        u0, u1, v0, v1 = tiles[tile]
        # A texel and a half in from the tile's edges, so that no neighbour bleeds in.
        inset = 1.5 / atlas_size
        uvs = [(u0 + inset + u * (u1 - u0 - 2 * inset), v0 + inset + v * (v1 - v0 - 2 * inset)) for u, v in uvs]
        sheets.append((co, faces, uvs, masks))
    return part_object(name, join_sheets(sheets), material)


def pectoral_material(name, colour, root_colour, rays_across):
    """The material of the clear pectoral fans. The tank's shader sets how clear they are; the alpha here is
    for other views of the model."""

    def paint(u, v):
        pixels = np.ones(u.shape + (4,))
        streak = fin_grain(u, v, 60)
        pixels[..., :3] = np.array(colour) * (1 + 0.12 * streak)[..., None]
        root = 1 - smoothstep(0.03, 0.3, v)
        pixels[..., :3] = mix(pixels[..., :3], np.array(root_colour), root)
        ray = rays(u, v, rays_across, 0.16)
        soft = smoothstep(0.0, 0.2, v) * smoothstep(0.0, 0.25, np.minimum(u, 1 - u) + v)
        pixels[..., 3] = (0.3 + 0.45 * ray) * soft * rim_fade(u, v, rays_across)
        return pixels

    material = fin_material(f"{name}_fin", texture(f"{name}_pectoral", 128, 128, paint))
    material.use_backface_culling = False
    return material


def turned_eye_image(name, stops, colours, gaze, size=256):
    """A fish eye as a ball turned a little: the `colours` at the `stops` from the middle of the pupil outward,
    the pupil and inner iris shifted by `gaze` = (toward the head, up), in eye radii. Both eyes show it: see
    `mirror_right_eye`."""
    y, x = (np.mgrid[0:size, 0:size] + 0.5) / size * 2 - 1
    forward, up = gaze
    # u runs toward the tail on the left eye, so a gaze toward the head is toward smaller x.
    rim = np.hypot(x, y)
    # The shift dies away toward the rim, which stays round in its socket.
    hold = 1 - rim**2
    gx, gy = x + forward * np.clip(hold, 0, 1), y - up * np.clip(hold, 0, 1)
    radius = np.maximum(np.hypot(gx, gy), smoothstep(0.85, 1.0, rim) * rim)
    angle = np.arctan2(gy, gx)
    streaks = np.sin(angle * 37 + 4 * np.sin(angle * 11)) * 0.5 + np.sin(angle * 23 + radius * 9) * 0.5
    colours = np.array(colours)
    pixels = np.ones((size, size, 4))
    for channel in range(3):
        pixels[..., channel] = np.interp(radius, stops, colours[:, channel])
    iris = smoothstep(0.48, 0.56, radius) * (1 - smoothstep(0.8, 0.95, radius))
    pixels[..., :3] *= (1 + 0.3 * streaks * iris)[..., None]
    image = bpy.data.images.new(name, size, size, alpha=False)
    image.pixels.foreach_set(np.clip(pixels, 0, 1).astype(np.float32).ravel())
    image.pack()
    return image


def mirror_right_eye(eyes):
    """Flips the right eye's texture across, so that both eyes of a `turned_eye_image` look to the head."""
    mesh = eyes.data
    layer = mesh.uv_layers.active.data
    for polygon in mesh.polygons:
        if polygon.center.y < 0:
            for loop in polygon.loop_indices:
                layer[loop].uv.x = 1 - layer[loop].uv.x
