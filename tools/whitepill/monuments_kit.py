"""Stone, carving and droid helpers for tools/whitepill/monuments.py.

Blender space is Z up with a monument's front facing -Y, which the glTF exporter
turns into three.js's +Y up and +Z front. Vertex colours carry baked light
occlusion (red), edge wear (green) and a per-piece random (blue).
"""

import math
import os
import random

import bmesh
import bpy
import numpy as np
from mathutils import Euler, Matrix, Vector

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "../.."))
PUBLIC = os.path.join(ROOT, "src/client/public")
FONTS = {
    "copperplate": "/System/Library/Fonts/Supplemental/Copperplate.ttc",
    "caslon": "/System/Library/Fonts/Supplemental/BigCaslon.ttf",
    "din": "/System/Library/Fonts/Supplemental/DIN Condensed Bold.ttf",
    "georgia": "/System/Library/Fonts/Supplemental/Georgia Bold.ttf",
    "futura": "/System/Library/Fonts/Supplemental/Futura.ttc",
    "rounded": "/System/Library/Fonts/Supplemental/Arial Rounded Bold.ttf",
}


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 48
    scene.cycles.device = "CPU"
    scene.world = bpy.data.worlds.new("World")


def material(name, color=(0.8, 0.8, 0.8), rough=0.8, metal=0.0):
    mat = bpy.data.materials.get(name)
    if mat:
        return mat
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = (*color, 1)
    bsdf.inputs["Roughness"].default_value = rough
    bsdf.inputs["Metallic"].default_value = metal
    return mat


def activate(obj):
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    return obj


def apply(obj):
    activate(obj)
    for mod in list(obj.modifiers):
        bpy.ops.object.modifier_apply(modifier=mod.name)
    return obj


def bake_transform(obj):
    activate(obj)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    return obj


def add(mesh, name, mat=None):
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    if mat:
        obj.data.materials.clear()
        obj.data.materials.append(material(mat))
    return obj


def join(objs, name):
    objs = [o for o in objs if o]
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    if len(objs) > 1:
        bpy.ops.object.join()
    objs[0].name = name
    objs[0].data.name = name
    return objs[0]


def verts(obj):
    co = np.empty(len(obj.data.vertices) * 3, np.float32)
    obj.data.vertices.foreach_get("co", co)
    return co.reshape(-1, 3)


def set_verts(obj, co):
    obj.data.vertices.foreach_set("co", co.astype(np.float32).ravel())
    obj.data.update()


def normals(obj):
    n = np.empty(len(obj.data.vertices) * 3, np.float32)
    obj.data.vertices.foreach_get("normal", n)
    return n.reshape(-1, 3)


# --- noise -----------------------------------------------------------------


def _hash(i, j, k, seed):
    h = (i * 374761393 + j * 668265263 + k * 2147483647 + seed * 1274126177) & 0xFFFFFFFF
    h = ((h ^ (h >> 13)) * 1274126177) & 0xFFFFFFFF
    return ((h ^ (h >> 16)) & 0xFFFFFF) / 0xFFFFFF


def noise(p, scale, seed=0):
    """Value noise in -1..1 at points p (n, 3); `scale` is the feature size in metres."""
    q = p / scale
    base = np.floor(q).astype(np.int64)
    f = q - base
    f = f * f * f * (f * (f * 6 - 15) + 10)
    out = np.zeros(len(p))
    for dx in (0, 1):
        for dy in (0, 1):
            for dz in (0, 1):
                w = (f[:, 0] if dx else 1 - f[:, 0]) * (f[:, 1] if dy else 1 - f[:, 1]) * (f[:, 2] if dz else 1 - f[:, 2])
                out += w * _hash(base[:, 0] + dx, base[:, 1] + dy, base[:, 2] + dz, seed)
    return out * 2 - 1


def fbm(p, scale, octaves=4, seed=0):
    out = np.zeros(len(p))
    amp = 0.5
    for o in range(octaves):
        out += amp * noise(p, scale / 2**o, seed + o * 17)
        amp *= 0.5
    return out


# --- stone -----------------------------------------------------------------


def remesh(obj, voxel):
    mod = obj.modifiers.new("remesh", "REMESH")
    mod.mode = "VOXEL"
    mod.voxel_size = voxel
    return apply(obj)


def decimate(obj, triangles):
    obj.data.calc_loop_triangles()
    count = len(obj.data.loop_triangles)
    if count > triangles:
        mod = obj.modifiers.new("decimate", "DECIMATE")
        mod.ratio = triangles / count
        apply(obj)
    return obj


def weather(obj, voxel, chip=0.35, rough=0.05, seed=0, triangles=None):
    """Turn a clean solid into quarried stone: rounded and chipped arrises, dressed faces."""
    remesh(obj, voxel)
    p = verts(obj)
    # Neighbour averaging finds the arrises: a vertex on a corner sits outside the mean of those around it.
    edges = np.empty(len(obj.data.edges) * 2, np.int32)
    obj.data.edges.foreach_get("vertices", edges)
    edges = edges.reshape(-1, 2)
    n = normals(obj)
    degree = np.bincount(edges.ravel(), minlength=len(p))[:, None]

    def average(values):
        total = np.zeros_like(values)
        np.add.at(total, edges[:, 0], values[edges[:, 1]])
        np.add.at(total, edges[:, 1], values[edges[:, 0]])
        return total / np.maximum(degree, 1)

    soft = p.copy()
    for _ in range(6):
        soft = average(soft)
    sharp = np.clip(np.einsum("ij,ij->i", p - soft, n) / voxel, 0, 1.5)
    bite = np.clip(fbm(p, chip * 5, 3, seed) * 2.2 - 0.25, 0, 1)
    nick = np.clip(fbm(p, chip * 1.3, 2, seed + 5) * 2.4 - 0.35, 0, 1)
    depth = sharp * (0.16 + 1.5 * bite + 0.55 * nick) * chip
    face = fbm(p, chip * 9, 3, seed + 9) * rough * 1.4 + fbm(p, chip * 1.6, 3, seed + 21) * rough * 0.7
    set_verts(obj, p + (soft - p) * np.clip(sharp, 0, 1)[:, None] * 0.75 - n * depth[:, None] + n * face[:, None])
    if triangles:
        decimate(obj, triangles)
    return obj


def cuboid(w, d, h, name="block", mat="Stone", at=(0, 0, 0), taper=1.0):
    """Box standing on z = at.z, centred in x and y. `taper` scales its top."""
    x, y = w / 2, d / 2
    t = taper
    pts = [(-x, -y, 0), (x, -y, 0), (x, y, 0), (-x, y, 0), (-x * t, -y * t, h), (x * t, -y * t, h), (x * t, y * t, h), (-x * t, y * t, h)]
    faces = [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata([(a + at[0], b + at[1], c + at[2]) for a, b, c in pts], [], faces)
    return add(mesh, name, mat)


def bevelled(obj, width, segments=3):
    mod = obj.modifiers.new("bevel", "BEVEL")
    mod.width = width
    mod.segments = segments
    mod.limit_method = "ANGLE"
    mod.harden_normals = False
    return apply(obj)


def plate(outline, depth, name="plate", mat="Stone", at=(0, 0, 0)):
    """Extrude an (x, z) outline into an upright slab whose front is at y = at.y - depth / 2."""
    bm = bmesh.new()
    front = [bm.verts.new((x + at[0], at[1] - depth / 2, z + at[2])) for x, z in outline]
    back = [bm.verts.new((x + at[0], at[1] + depth / 2, z + at[2])) for x, z in outline]
    bm.faces.new(front)
    bm.faces.new(back[::-1])
    for i in range(len(outline)):
        j = (i + 1) % len(outline)
        bm.faces.new((front[j], front[i], back[i], back[j]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    return add(mesh, name, mat)


def sphere(radius, at=(0, 0, 0), name="sphere", mat="Stone", squash=(1, 1, 1), detail=3):
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=detail, radius=radius)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = add(mesh, name, mat)
    set_verts(obj, verts(obj) * np.array(squash) + np.array(at))
    return obj


def cylinder(radius, height, at=(0, 0, 0), axis="Z", name="cylinder", mat="Stone", segments=32, top=None):
    obj = lathe([(0, 0), (radius, 0), (radius if top is None else top, height), (0, height)], segments, name, mat)
    if axis != "Z":
        turn(obj, math.pi / 2, "Y" if axis == "X" else "X")
    return move(obj, *at)


def ellipse(rx, rz, count=64, power=2.0):
    """A superellipse outline in (x, z)."""
    out = []
    for i in range(count):
        a = 2 * math.pi * i / count
        c, s = math.cos(a), math.sin(a)
        out.append((rx * math.copysign(abs(c) ** (2 / power), c), rz * math.copysign(abs(s) ** (2 / power), s)))
    return out


def rounded(w, h, r, steps=6):
    out = []
    for cx, cz, start in ((w / 2 - r, h / 2 - r, 0), (-w / 2 + r, h / 2 - r, 90), (-w / 2 + r, -h / 2 + r, 180), (w / 2 - r, -h / 2 + r, 270)):
        for i in range(steps + 1):
            a = math.radians(start + 90 * i / steps)
            out.append((cx + r * math.cos(a), cz + r * math.sin(a)))
    return out


def lathe(profile, segments=48, name="lathe", mat="Stone"):
    """Revolve (radius, z) points about the vertical axis."""
    bm = bmesh.new()
    rings = []
    for r, z in profile:
        if r <= 1e-5:
            rings.append([bm.verts.new((0, 0, z))])
        else:
            rings.append([bm.verts.new((r * math.cos(a), r * math.sin(a), z)) for a in (2 * math.pi * i / segments for i in range(segments))])
    for a, b in zip(rings, rings[1:]):
        for i in range(segments):
            j = (i + 1) % segments
            face = [a[i % len(a)], a[j % len(a)], b[j % len(b)], b[i % len(b)]]
            unique = list(dict.fromkeys(face))
            if len(unique) > 2:
                bm.faces.new(unique)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    return add(mesh, name, mat)


def tube(points, radius, name="tube", mat="Stone", closed=False, resolution=4, flat=1.0):
    curve = bpy.data.curves.new(name, "CURVE")
    curve.dimensions = "3D"
    curve.bevel_depth = radius
    curve.bevel_resolution = resolution
    curve.resolution_u = 6
    spline = curve.splines.new("NURBS" if len(points) > 3 else "POLY")
    spline.points.add(len(points) - 1)
    for point, co in zip(spline.points, points):
        point.co = (*co, 1)
    if len(points) > 3:
        spline.order_u = 4
        spline.use_endpoint_u = not closed
    spline.use_cyclic_u = closed
    obj = add(curve, name)
    activate(obj)
    bpy.ops.object.convert(target="MESH")
    obj = bpy.context.object
    obj.data.materials.append(material(mat))
    if flat != 1.0:
        obj.scale.y = flat
        bake_transform(obj)
    return obj


# --- letters ---------------------------------------------------------------


def letters(text, size, depth, font="copperplate", name="letters", mat="Inlay", width=None, spacing=1.0, bevel=0.0, align="CENTER", line=1.0):
    """Upright text facing -Y, centred on the origin, `depth` thick. Cap height is about `size`."""
    curve = bpy.data.curves.new(name, "FONT")
    curve.body = text
    curve.font = bpy.data.fonts.load(FONTS[font], check_existing=True)
    curve.align_x = align
    curve.align_y = "CENTER"
    curve.space_character = spacing
    curve.space_line = line
    curve.extrude = depth / 2
    curve.bevel_depth = bevel
    curve.bevel_resolution = 1
    curve.resolution_u = 5
    obj = add(curve, name)
    activate(obj)
    bpy.ops.object.convert(target="MESH")
    obj = bpy.context.object
    obj.data.materials.clear()
    obj.data.materials.append(material(mat))
    p = verts(obj)
    low, high = p.min(0), p.max(0)
    scale = size / max(1e-6, (high[1] - low[1]) if "\n" not in text else 0.7 * 1.0)
    if width and (high[0] - low[0]) * scale > width:
        scale = width / (high[0] - low[0])
    p[:, 0] = (p[:, 0] - ((low[0] + high[0]) / 2 if align == "CENTER" else 0)) * scale
    p[:, 1] = (p[:, 1] - (low[1] + high[1]) / 2) * scale
    # Stand it up: the text's own y becomes z and its depth runs along y.
    set_verts(obj, np.stack([p[:, 0], -p[:, 2], p[:, 1]], 1))
    activate(obj)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.mesh.remove_doubles(threshold=1e-4)
    bpy.ops.mesh.normals_make_consistent(inside=False)
    bpy.ops.object.mode_set(mode="OBJECT")
    return obj


def move(obj, x=0, y=0, z=0):
    p = verts(obj)
    set_verts(obj, p + np.array([x, y, z]))
    return obj


def turn(obj, angle, axis="Z", about=(0, 0, 0)):
    m = np.array(Matrix.Rotation(angle, 3, axis))
    p = verts(obj) - np.array(about)
    set_verts(obj, p @ m.T + np.array(about))
    return obj


def boolean(obj, cutter, operation="DIFFERENCE", solver="EXACT"):
    mod = obj.modifiers.new("cut", "BOOLEAN")
    mod.operation = operation
    mod.solver = solver
    mod.object = cutter
    if solver == "EXACT":
        mod.material_mode = "TRANSFER"
    apply(obj)
    bpy.data.objects.remove(cutter)
    return obj


# --- droids ----------------------------------------------------------------

# WORKER_PIVOTS from src/client/world/character/worker-model.ts, in three.js space.
PIVOTS = {
    "neck": (0, 0.98, 0.005),
    "armL": (-0.232, 0.912, 0.005),
    "armR": (0.232, 0.912, 0.005),
    "forearmL": (-0.24, 0.708, 0.005),
    "forearmR": (0.24, 0.708, 0.005),
    "thighL": (-0.118, 0.678, 0.032),
    "thighR": (0.118, 0.678, 0.032),
    "shinL": (-0.118, 0.378, 0.024),
    "shinR": (0.118, 0.378, 0.024),
    "footL": (-0.118, 0.165, 0.015),
    "footR": (0.118, 0.165, 0.015),
}
CHAIN = {"forearmL": "armL", "forearmR": "armR", "shinL": "thighL", "shinR": "thighR", "footL": "shinL", "footR": "shinR"}
JOINT_OF = {
    "DroidHead": "neck",
    "EyeL": "neck",
    "EyeR": "neck",
    "PupilL": "neck",
    "PupilR": "neck",
    "BrowL": "neck",
    "BrowR": "neck",
    "Mouth": "neck",
    "Bulb": "neck",
    "DroidArmL": "armL",
    "DroidArmR": "armR",
    "DroidForearmL": "forearmL",
    "DroidForearmR": "forearmR",
    "DroidThighL": "thighL",
    "DroidThighR": "thighR",
    "DroidShinL": "shinL",
    "DroidShinR": "shinR",
    "DroidFootL": "footL",
    "DroidFootR": "footR",
}
_droid = {}


def _joint(pose, key):
    if not key:
        return Matrix.Identity(4)
    pivot = Vector(PIVOTS[key])
    local = Matrix.Translation(pivot) @ Euler(pose.get(key, (0, 0, 0)), "XYZ").to_matrix().to_4x4() @ Matrix.Translation(-pivot)
    return _joint(pose, CHAIN.get(key)) @ local


def fist(pose, side, scale=1.0):
    """Where a posed droid's hand is, in Blender space."""
    x, y, z = _joint(pose, f"forearm{side}") @ Vector((0.245 if side == "R" else -0.245, 0.49, 0.03))
    return Vector((x, -z, y)) * scale


def droid(pose=None, name="droid", mat="Stone", scale=1.0, skip=()):
    """An office droid as one mesh, front -Y. `pose` maps joints to XYZ radians in three.js axes."""
    pose = pose or {}
    if not _droid:
        before = set(bpy.data.objects)
        bpy.ops.import_scene.gltf(filepath=os.path.join(PUBLIC, "props/droid-worker.glb"))
        for obj in set(bpy.data.objects) - before:
            if obj.type != "MESH":
                continue
            activate(obj)
            bpy.ops.object.parent_clear(type="CLEAR_KEEP_TRANSFORM")
            bake_transform(obj)
            _droid[obj.name.split(".")[0]] = obj.data.copy()
            bpy.data.objects.remove(obj)
    to_blender = Matrix.Rotation(math.pi / 2, 4, "X")
    from_blender = to_blender.inverted()

    parts = []
    for part, mesh in _droid.items():
        if skip and part in skip:
            continue
        obj = add(mesh.copy(), part)
        obj.data.transform(Matrix.Scale(scale, 4) @ to_blender @ _joint(pose, JOINT_OF.get(part)) @ from_blender)
        parts.append(obj)
    out = join(parts, name)
    if mat:
        out.data.materials.clear()
        out.data.materials.append(material(mat))
        out.data.polygons.foreach_set("material_index", [0] * len(out.data.polygons))
    return out


# --- finishing -------------------------------------------------------------


def smooth(obj, angle=38):
    activate(obj)
    bpy.ops.object.shade_smooth_by_angle(angle=math.radians(angle))
    return obj


def group(name, *objs):
    """A named node the client can move. Children keep their place."""
    empty = bpy.data.objects.new(name, None)
    bpy.context.collection.objects.link(empty)
    for o in objs:
        o.parent = empty
    return empty


def ground(size=200):
    return cuboid(size, size, 0.2, "ground", "Ground", (0, 0, -0.2))


def occlusion(objs, distance=6.0, floor=True):
    """Bake light occlusion into the red channel and edge wear into green."""
    scene = bpy.context.scene
    scene.world.light_settings.distance = distance
    plane = ground() if floor else None
    for obj in objs:
        mesh = obj.data
        for attribute in list(mesh.color_attributes):
            mesh.color_attributes.remove(attribute)
        layer = mesh.color_attributes.new("Bake", "FLOAT_COLOR", "CORNER")
        mesh.color_attributes.active_color = layer
        mesh.attributes.default_color_name = "Bake"
        activate(obj)
        bpy.ops.object.bake(type="AO", target="VERTEX_COLORS")
        layer = mesh.color_attributes["Bake"]
        data = np.empty(len(mesh.loops) * 4, np.float32)
        layer.data.foreach_get("color", data)
        data = data.reshape(-1, 4)
        index = np.empty(len(mesh.loops), np.int32)
        mesh.loops.foreach_get("vertex_index", index)
        edges = np.empty(len(mesh.edges) * 2, np.int32)
        mesh.edges.foreach_get("vertices", edges)
        edges = edges.reshape(-1, 2)
        p, n = verts(obj), normals(obj)
        gap = p[edges[:, 1]] - p[edges[:, 0]]
        length = np.maximum(np.linalg.norm(gap, axis=1), 1e-6)
        bend = np.einsum("ij,ij->i", n[edges[:, 1]] - n[edges[:, 0]], gap) / length
        wear = np.zeros(len(p))
        np.add.at(wear, edges[:, 0], bend)
        np.add.at(wear, edges[:, 1], bend)
        wear /= np.maximum(np.bincount(edges.ravel(), minlength=len(p)), 1)
        data[:, 0] = np.clip(data[:, 0], 0, 1)
        data[:, 1] = np.clip(wear * 1.6, 0, 1)[index]
        data[:, 2] = random.random()
        data[:, 3] = 1
        layer.data.foreach_set("color", data.ravel())
        print(f"baked {obj.name}: {len(mesh.polygons)} faces", flush=True)
    if plane:
        bpy.data.objects.remove(plane)


def export(name, uv=False):
    path = os.path.join(PUBLIC, "whitepill", f"monuments-{name}.glb")
    os.makedirs(os.path.dirname(path), exist_ok=True)
    total = 0
    for obj in bpy.data.objects:
        if obj.type == "MESH":
            obj.data.calc_loop_triangles()
            total += len(obj.data.loop_triangles)
    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format="GLB",
        export_apply=True,
        export_texcoords=uv,
        export_animations=False,
        export_vertex_color="ACTIVE",
        export_draco_mesh_compression_enable=True,
        export_draco_mesh_compression_level=7,
        export_draco_position_quantization=14,
        export_draco_normal_quantization=10,
        export_draco_color_quantization=8,
    )
    print(f"{name}: {total} triangles, {os.path.getsize(path) / 1024:.0f} KB", flush=True)
