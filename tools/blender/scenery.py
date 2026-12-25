"""Shared steps of the scenery scripts: standing a model on the origin at unit height, ageing its colour as
months under water would, and baking it onto a light mesh with one data map beside colour and normal.
"""

import os

import bpy
import numpy as np
from mathutils import Matrix

import common
import textures

AO_SAMPLES = 32
ALGAE = ((0.012, 0.022, 0.004), (0.075, 0.105, 0.022))
SILT = (0.23, 0.215, 0.17)


def import_objects(path):
    """Empties the scene and imports a .gltf, each mesh with its node transforms applied to its vertices."""
    bpy.data.batch_remove(list(bpy.data.objects))
    bpy.data.orphans_purge(do_recursive=True)
    bpy.ops.import_scene.gltf(filepath=os.path.abspath(path))
    bpy.context.view_layer.update()
    meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    worlds = [o.matrix_world.copy() for o in meshes]
    for obj, world in zip(meshes, worlds):
        obj.data = obj.data.copy()
        obj.data.transform(world)
        obj.parent = None
        obj.matrix_world = Matrix.Identity(4)
    bpy.data.batch_remove([o for o in bpy.context.scene.objects if o.type != "MESH"])
    return meshes


def join(objects):
    bpy.ops.object.select_all(action="DESELECT")
    for obj in objects:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]
    if len(objects) > 1:
        bpy.ops.object.join()
    obj = bpy.context.view_layer.objects.active
    if "custom_normal" in obj.data.attributes:
        obj.data.attributes.remove(obj.data.attributes["custom_normal"])
    return obj


def points_of(obj):
    points = np.empty(len(obj.data.vertices) * 3, np.float32)
    obj.data.vertices.foreach_get("co", points)
    return points.reshape(-1, 3)


def stand(objects):
    """Scales `objects` together to 1 high, standing on the origin with their footprint centred on it.
    Returns how far they reach from the upright axis.
    """
    points = np.concatenate([points_of(o) for o in objects])
    low, high = points.min(axis=0), points.max(axis=0)
    offset = np.array([(low[0] + high[0]) / 2, (low[1] + high[1]) / 2, low[2]], np.float32)
    scale = 1 / (high[2] - low[2])
    for obj in objects:
        obj.data.vertices.foreach_set("co", ((points_of(obj) - offset) * scale).ravel())
        obj.data.update()
    reach = float((np.hypot(*(points - offset)[:, :2].T) * scale).max())
    print("height 1, reach", round(reach, 3))
    return reach


class Nodes:
    """Short forms for the shader nodes the scenery's materials are built of."""

    def __init__(self, tree):
        self.tree = tree

    def new(self, kind):
        return self.tree.nodes.new(kind)

    def link(self, out, into):
        self.tree.links.new(out, into)

    def set(self, socket, value):
        if isinstance(value, bpy.types.NodeSocket):
            self.link(value, socket)
        elif socket.type == "RGBA":
            socket.default_value = (*value, 1)
        else:
            socket.default_value = value

    def math(self, operation, a, b):
        node = self.new("ShaderNodeMath")
        node.operation = operation
        self.set(node.inputs[0], a)
        self.set(node.inputs[1], b)
        return node.outputs[0]

    def mix(self, factor, a, b, blend="MIX"):
        node = self.new("ShaderNodeMix")
        node.data_type = "RGBA"
        node.blend_type = blend
        self.set(node.inputs[0], factor)
        self.set(node.inputs[6], a)
        self.set(node.inputs[7], b)
        return node.outputs[2]

    def ramp(self, value, low, high):
        """0 at `low`, 1 at `high`, smoothly; `high` may be the smaller."""
        node = self.new("ShaderNodeMapRange")
        node.interpolation_type = "SMOOTHSTEP"
        node.inputs["From Min"].default_value = low
        node.inputs["From Max"].default_value = high
        self.link(value, node.inputs["Value"])
        return node.outputs["Result"]

    def position(self):
        return self.new("ShaderNodeNewGeometry").outputs["Position"]

    def noise(self, scale):
        node = self.new("ShaderNodeTexNoise")
        node.inputs["Scale"].default_value = scale
        node.inputs["Detail"].default_value = 6
        node.inputs["Roughness"].default_value = 0.65
        self.link(self.position(), node.inputs["Vector"])
        return node.outputs["Fac"]

    def up(self):
        """How far the surface faces up, -1 to 1."""
        split = self.new("ShaderNodeSeparateXYZ")
        self.link(self.new("ShaderNodeNewGeometry").outputs["Normal"], split.inputs["Vector"])
        return split.outputs["Z"]

    def openness(self, distance):
        """Ambient occlusion: 1 in the open, less in grooves and corners."""
        node = self.new("ShaderNodeAmbientOcclusion")
        node.inputs["Distance"].default_value = distance
        node.samples = 8
        return node.outputs["AO"]


def age(material, dark, algae, silt, paint_wear=0.0):
    """Changes the base colour of `material`, on a model 1 high: darker by `dark` as wet wood or stone is,
    algae on top and in grooves, silt on ledges, and with `paint_wear` patches rubbed back to a dull brown.
    """
    nodes = Nodes(material.node_tree)
    principled = common._principled(material)
    base = principled.inputs["Base Color"]
    colour = base.links[0].from_socket
    if paint_wear:
        worn = nodes.math("MULTIPLY", nodes.ramp(nodes.noise(21.0), 0.5, 0.62), paint_wear)
        colour = nodes.mix(worn, colour, (0.085, 0.05, 0.028))
    colour = nodes.mix(1.0, colour, (dark, dark, dark), "MULTIPLY")
    up = nodes.up()
    groove = nodes.ramp(nodes.openness(0.04), 0.9, 0.45)
    # Where light falls (upward) and where it is damp and still (grooves).
    home = nodes.math("MAXIMUM", nodes.ramp(up, 0.2, 0.9), groove)
    patches = nodes.ramp(nodes.noise(9.0), 0.44, 0.62)
    cover = nodes.math("MULTIPLY", nodes.math("MULTIPLY", home, patches), algae)
    colour = nodes.mix(cover, colour, nodes.mix(nodes.ramp(nodes.noise(70.0), 0.35, 0.65), *ALGAE))
    dust = nodes.math("MULTIPLY", nodes.ramp(up, 0.7, 0.97), nodes.ramp(nodes.noise(6.0), 0.38, 0.62))
    colour = nodes.mix(nodes.math("MULTIPLY", dust, silt), colour, SILT)
    nodes.link(colour, base)


def bake_emission(high, low, size, path):
    """Bakes what the materials of `high` show as emission onto the unwrap of `low`, and saves it to `path`.

    To be run after `common.bake_to`, which leaves them showing their base colour that way.
    """
    image = bpy.data.images.new(os.path.basename(path), size, size, alpha=False)
    image.colorspace_settings.name = "Non-Color"
    material = low.data.materials[0]
    node = material.node_tree.nodes.new("ShaderNodeTexImage")
    node.image = image
    material.node_tree.nodes.active = node
    bpy.ops.object.select_all(action="DESELECT")
    high.select_set(True)
    low.select_set(True)
    bpy.context.view_layer.objects.active = low
    for visibility in common.RAY_VISIBILITY:
        setattr(low, visibility, False)
    reach = max(high.dimensions)
    bpy.context.scene.cycles.samples = 4
    bpy.ops.object.bake(
        type="EMIT",
        use_selected_to_active=True,
        cage_extrusion=reach * common.BAKE_EXTRUSION,
        max_ray_distance=reach * common.BAKE_MAX_RAY_DISTANCE,
        margin=size // 64,
    )
    image.filepath_raw = os.path.abspath(path)
    image.file_format = "PNG"
    image.save()


def bake(high, low, name, out_dir, size, normal_size, data_size, roughness=0.75, third=None):
    """Bakes `high` onto `low` and gives `low` the one material the game reads: base colour of `size`
    pixels, a normal map of `normal_size`, and a data map of `data_size` holding occlusion (red),
    roughness (green) and `third` (blue): a number, or an array of `data_size` square.
    `roughness` is a number or such an array too.
    """
    common.AO_SAMPLES = AO_SAMPLES
    common.bake_to(high, low, size, out_dir)
    base = textures.load(os.path.join(out_dir, "basecolor.png"), colour=True)
    normal = textures.renormalise(textures.load(os.path.join(out_dir, "normal.png"), normal_size))
    occlusion = textures.load(os.path.join(out_dir, "ao.png"), data_size)[..., 0]

    def channel(value):
        return np.full_like(occlusion, value) if isinstance(value, (int, float)) else value

    data = np.stack((occlusion, channel(roughness), channel(0.0 if third is None else third)), axis=-1)
    low.data.materials.clear()
    low.data.materials.append(
        textures.material(
            name,
            textures.image(f"{name}_basecolor", base, colour=True),
            textures.image(f"{name}_normal", normal),
            textures.image(f"{name}_data", data),
        )
    )


def check_fits(reach, height, radius):
    """Fails unless a model 1 high that reaches `reach` fits the cylinder `layoutDecor` gives it."""
    if reach * height > radius:
        raise RuntimeError(f"reaches {reach * height:.3f} m, the layout allows {radius} m")
