"""Image work on tileable textures for the scenery scripts, on numpy arrays of shape (rows, columns, 3)
with the first row at the bottom, as Blender keeps them.
"""

import os

import bpy
import numpy as np

LUMINANCE = np.array([0.2126, 0.7152, 0.0722], np.float32)


def load(path, size=None, colour=False):
    """The image at `path` as stored (sRGB values for colour), box-filtered down to `size` pixels a side."""
    image = bpy.data.images.load(os.path.abspath(path), check_existing=False)
    image.colorspace_settings.name = "sRGB" if colour else "Non-Color"
    width, height = image.size
    pixels = np.empty(width * height * 4, np.float32)
    image.pixels.foreach_get(pixels)
    bpy.data.images.remove(image)
    rgb = pixels.reshape(height, width, 4)[..., :3]
    return rgb if size is None else shrink(rgb, size)


def shrink(array, size):
    height, width = array.shape[:2]
    if (height, width) == (size, size):
        return array
    if height % size or width % size:
        raise RuntimeError(f"cannot box-filter {width}x{height} down to {size}")
    fy, fx = height // size, width // size
    return array.reshape(size, fy, size, fx, -1).mean(axis=(1, 3))


def to_linear(srgb):
    return np.where(srgb <= 0.04045, srgb / 12.92, ((np.maximum(srgb, 0.04045) + 0.055) / 1.055) ** 2.4)


def to_srgb(linear):
    return np.where(linear <= 0.0031308, linear * 12.92, 1.055 * np.maximum(linear, 0.0031308) ** (1 / 2.4) - 0.055)


def luminance(linear):
    return linear @ LUMINANCE


def blur(values, sigma):
    """Gaussian blur of a square 2D array that wraps at its edges, so that a tileable texture stays one."""
    rows = np.fft.fftfreq(values.shape[0])[:, None]
    columns = np.fft.fftfreq(values.shape[1])[None, :]
    gaussian = np.exp(-2 * (np.pi * sigma) ** 2 * (rows**2 + columns**2))
    return np.real(np.fft.ifft2(np.fft.fft2(values) * gaussian)).astype(np.float32)


def renormalise(normal_map):
    vectors = normal_map * 2 - 1
    vectors /= np.maximum(np.linalg.norm(vectors, axis=-1, keepdims=True), 1e-5)
    return vectors * 0.5 + 0.5


def image(name, rgb, colour=False, out_dir="assets-src/textures"):
    """A Blender image of `rgb`, saved as a PNG for the glTF exporter to take."""
    height, width = rgb.shape[:2]
    result = bpy.data.images.new(name, width, height, alpha=False)
    result.colorspace_settings.name = "sRGB" if colour else "Non-Color"
    pixels = np.ones((height, width, 4), np.float32)
    pixels[..., :3] = np.clip(rgb, 0, 1)
    result.pixels.foreach_set(pixels.ravel())
    os.makedirs(out_dir, exist_ok=True)
    result.filepath_raw = os.path.abspath(os.path.join(out_dir, f"{name}.png"))
    result.file_format = "PNG"
    result.save()
    return result


def material(name, base, normal, data):
    """A material with `base` colour, a `normal` map and one `data` map of occlusion, roughness and,
    in the metalness channel, whatever the game reads there.
    """
    result = bpy.data.materials.new(name)
    tree = result.node_tree
    principled = next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED")

    def node(picture):
        texture = tree.nodes.new("ShaderNodeTexImage")
        texture.image = picture
        return texture

    tree.links.new(node(base).outputs["Color"], principled.inputs["Base Color"])
    normal_map = tree.nodes.new("ShaderNodeNormalMap")
    tree.links.new(node(normal).outputs["Color"], normal_map.inputs["Color"])
    tree.links.new(normal_map.outputs["Normal"], principled.inputs["Normal"])
    split = tree.nodes.new("ShaderNodeSeparateColor")
    tree.links.new(node(data).outputs["Color"], split.inputs["Color"])
    tree.links.new(split.outputs["Green"], principled.inputs["Roughness"])
    tree.links.new(split.outputs["Blue"], principled.inputs["Metallic"])

    # Blender has no occlusion input; the glTF exporter reads it from a node group with this name.
    group = bpy.data.node_groups.get("glTF Material Output")
    if group is None:
        group = bpy.data.node_groups.new("glTF Material Output", "ShaderNodeTree")
        group.interface.new_socket("Occlusion", in_out="INPUT", socket_type="NodeSocketFloat")
    occlusion = tree.nodes.new("ShaderNodeGroup")
    occlusion.node_tree = group
    tree.links.new(split.outputs["Red"], occlusion.inputs["Occlusion"])
    return result


def square(name, base, normal, data):
    """A small square that carries a tileable texture set into the .glb, under `name`."""
    bpy.ops.mesh.primitive_plane_add(size=0.1)
    obj = bpy.context.object
    obj.name = name
    obj.data.materials.append(material(name, base, normal, data))
    return obj
