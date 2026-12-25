"""Shared steps for the asset scripts in this folder, run as
`blender -b --factory-startup --python-exit-code 1 -P tools/blender/<asset>.py`.

Without `--python-exit-code 1`, Blender exits 0 even when the script raises.
"""

import math
import os

import bmesh
import bpy
from mathutils import Matrix

# Lengths below are fractions of the object's largest dimension, so they suit any scan scale.
MERGE_DISTANCE = 1e-5
BAKE_EXTRUSION = 0.01
BAKE_MAX_RAY_DISTANCE = 0.02

COLOUR_SAMPLES = 16
NORMAL_SAMPLES = 16
AO_SAMPLES = 64

# How far over the requested triangle count `decimate_to` may end up.
DECIMATE_TOLERANCE = 0.05

RAY_VISIBILITY = tuple(f"visible_{ray}" for ray in ("camera", "diffuse", "glossy", "transmission", "volume_scatter", "shadow"))


def import_clean(path, only=None):
    """Empties the scene, imports a .gltf or .glb and returns its meshes as one object, or with `only` the
    mesh of that name alone.

    Node transforms are applied to the vertices, coincident vertices are welded and the imported
    custom normals are dropped, because neither survives decimation.
    """
    bpy.data.batch_remove(list(bpy.data.objects))
    bpy.data.orphans_purge(do_recursive=True)
    bpy.ops.import_scene.gltf(filepath=os.path.abspath(path))

    meshes = [obj for obj in bpy.context.scene.objects if obj.type == "MESH" and only in (None, obj.name)]
    bpy.data.batch_remove([obj for obj in bpy.context.scene.objects if obj.type == "MESH" and obj not in meshes])
    if not meshes:
        raise RuntimeError(f"no meshes in {path}")

    bpy.context.view_layer.update()
    worlds = [obj.matrix_world.copy() for obj in meshes]
    for obj, world in zip(meshes, worlds):
        obj.data = obj.data.copy()
        obj.data.transform(world)
        if world.is_negative:
            obj.data.flip_normals()
        obj.parent = None
        obj.matrix_world = Matrix.Identity(4)
    bpy.data.batch_remove([obj for obj in bpy.context.scene.objects if obj.type != "MESH"])

    _select(meshes, active=meshes[0])
    if len(meshes) > 1:
        bpy.ops.object.join()
    obj = bpy.context.view_layer.objects.active

    mesh = obj.data
    edit = bmesh.new()
    edit.from_mesh(mesh)
    bmesh.ops.remove_doubles(edit, verts=edit.verts, dist=max(obj.dimensions) * MERGE_DISTANCE)
    edit.to_mesh(mesh)
    edit.free()
    if "custom_normal" in mesh.attributes:
        mesh.attributes.remove(mesh.attributes["custom_normal"])
    mesh.shade_smooth()
    bpy.data.orphans_purge(do_recursive=True)
    return obj


def duplicate(obj, name):
    """Returns an independent copy of `obj`, for keeping the high-poly original to bake from."""
    copy = obj.copy()
    copy.data = obj.data.copy()
    copy.name = name
    bpy.context.scene.collection.objects.link(copy)
    return copy


def triangle_count(obj):
    obj.data.calc_loop_triangles()
    return len(obj.data.loop_triangles)


def decimate_to(obj, triangles):
    """Collapses edges of `obj`, in place, until it has about `triangles` triangles or fewer.

    Raises if the result is more than `DECIMATE_TOLERANCE` over `triangles`.
    """
    current = triangle_count(obj)
    if current <= triangles:
        return
    _select([obj], active=obj)
    modifier = obj.modifiers.new("decimate", "DECIMATE")
    modifier.ratio = triangles / current
    modifier.use_collapse_triangulate = True
    bpy.ops.object.modifier_apply(modifier=modifier.name)
    result = triangle_count(obj)
    if result > triangles * (1 + DECIMATE_TOLERANCE):
        raise RuntimeError(f"{obj.name}: decimated to {result} triangles, wanted {triangles}")


def bake_to(high, low, size, out_dir):
    """Bakes `high` onto `low` as normal.png, basecolor.png and ao.png of `size` pixels in `out_dir`.

    Replaces the UVs of `low` with a new unwrap and its materials with one that uses the three maps,
    ready for `export_glb`. The materials of `high` are rewired for baking and not restored.
    """
    os.makedirs(out_dir, exist_ok=True)
    _unwrap(low)

    material = bpy.data.materials.new(f"{low.name}_baked")
    nodes = material.node_tree.nodes
    low.data.materials.clear()
    low.data.materials.append(material)
    low.data.polygons.foreach_set("material_index", [0] * len(low.data.polygons))

    images = {}
    for map_name, colour_space in (("normal", "Non-Color"), ("ao", "Non-Color"), ("basecolor", "sRGB")):
        image = bpy.data.images.new(f"{low.name}_{map_name}", size, size, alpha=False)
        image.colorspace_settings.name = colour_space
        node = nodes.new("ShaderNodeTexImage")
        node.image = image
        images[map_name] = node

    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    if scene.world is None:
        scene.world = bpy.data.worlds.new("bake")
    reach = max(high.dimensions)
    scene.world.light_settings.distance = reach

    # The low mesh lies on the high one and must not shade it in the AO bake.
    for visibility in RAY_VISIBILITY:
        setattr(low, visibility, False)

    high_materials = [slot.material for slot in high.material_slots if slot.material]
    # Unlit materials are see-through to every ray but the camera's, which would leave the AO white.
    for source in high_materials:
        if not _principled(source):
            _emit_base_colour(source)

    def bake(map_name, bake_type, samples):
        scene.cycles.samples = samples
        nodes.active = images[map_name]
        _select([high, low], active=low)
        bpy.ops.object.bake(
            type=bake_type,
            use_selected_to_active=True,
            cage_extrusion=reach * BAKE_EXTRUSION,
            max_ray_distance=reach * BAKE_MAX_RAY_DISTANCE,
            margin=size // 64,
        )
        image = images[map_name].image
        image.filepath_raw = os.path.join(os.path.abspath(out_dir), f"{map_name}.png")
        image.file_format = "PNG"
        image.save()

    bake("normal", "NORMAL", NORMAL_SAMPLES)
    bake("ao", "AO", AO_SAMPLES)
    for source in high_materials:
        _emit_base_colour(source)
    bake("basecolor", "EMIT", COLOUR_SAMPLES)

    for visibility in RAY_VISIBILITY:
        setattr(low, visibility, True)
    _wire_baked_material(material, images)


def export_glb(objects, out, **options):
    """Writes `objects` alone to the .glb file `out`, uncompressed; `tools/pack-assets.sh` compresses it.

    `options` are passed on to `bpy.ops.export_scene.gltf`.
    """
    os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True)
    _select(objects, active=objects[0])
    bpy.ops.export_scene.gltf(
        filepath=os.path.abspath(out),
        export_format="GLB",
        use_selection=True,
        export_apply=True,
        export_draco_mesh_compression_enable=False,
        **options,
    )


def _select(objects, active):
    bpy.ops.object.select_all(action="DESELECT")
    for obj in objects:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = active


def _unwrap(obj):
    while obj.data.uv_layers:
        obj.data.uv_layers.remove(obj.data.uv_layers[0])
    obj.data.uv_layers.new(name="UVMap")
    _select([obj], active=obj)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(66), island_margin=0.005)
    bpy.ops.object.mode_set(mode="OBJECT")


def _principled(material):
    return next((n for n in material.node_tree.nodes if n.type == "BSDF_PRINCIPLED"), None)


def _emit_base_colour(material):
    """Makes `material` show only its base colour, as opaque emission, for an EMIT bake."""
    tree = material.node_tree
    emission = tree.nodes.new("ShaderNodeEmission")
    principled = _principled(material)
    if principled:
        base = principled.inputs["Base Color"]
        if base.is_linked:
            tree.links.new(base.links[0].from_socket, emission.inputs["Color"])
        else:
            emission.inputs["Color"].default_value = base.default_value
    else:
        texture = next((n for n in tree.nodes if n.type == "TEX_IMAGE"), None)
        if texture is None:
            raise RuntimeError(f"material {material.name} has no Principled BSDF and no image texture")
        tree.links.new(texture.outputs["Color"], emission.inputs["Color"])
    output = next(n for n in tree.nodes if n.type == "OUTPUT_MATERIAL" and n.is_active_output)
    tree.links.new(emission.outputs["Emission"], output.inputs["Surface"])


def _wire_baked_material(material, images):
    tree = material.node_tree
    principled = _principled(material)
    tree.links.new(images["basecolor"].outputs["Color"], principled.inputs["Base Color"])
    normal_map = tree.nodes.new("ShaderNodeNormalMap")
    tree.links.new(images["normal"].outputs["Color"], normal_map.inputs["Color"])
    tree.links.new(normal_map.outputs["Normal"], principled.inputs["Normal"])

    # Blender has no occlusion input; the glTF exporter reads it from a node group with this name.
    group = bpy.data.node_groups.get("glTF Material Output")
    if group is None:
        group = bpy.data.node_groups.new("glTF Material Output", "ShaderNodeTree")
        group.interface.new_socket("Occlusion", in_out="INPUT", socket_type="NodeSocketFloat")
    occlusion = tree.nodes.new("ShaderNodeGroup")
    occlusion.node_tree = group
    tree.links.new(images["ao"].outputs["Color"], occlusion.inputs["Occlusion"])
