"""Models the close-up props of WHITEPILL's office scenes: sock, laundry basket, flip clock.

/Applications/Blender.app/Contents/MacOS/Blender --background --python tools/whitepill/office-props.py -- [out.glb]

Units are metres and Blender is Z-up; the exporter turns the result Y-up. Every
object is centred on the floor and faces -Y here, +Z in three.js. Colour is baked
into vertex colours so each prop draws in one call.
"""

import math
import os
import sys

import bmesh
import bpy
from mathutils import Vector

ARGS = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
OUT = ARGS[0] if ARGS else os.path.join(os.path.dirname(__file__), "../../src/client/world/whitepill/office/props.glb")

bpy.ops.wm.read_factory_settings(use_empty=True)


def linear(hex_colour):
    channels = [int(hex_colour[i : i + 2], 16) / 255 for i in (1, 3, 5)]
    return [c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in channels] + [1.0]


def paint(obj, colour):
    """colour is a hex string or a function of the vertex position."""
    layer = obj.data.color_attributes.new("Color", "FLOAT_COLOR", "CORNER")
    for loop in obj.data.loops:
        at = obj.data.vertices[loop.vertex_index].co
        layer.data[loop.index].color = linear(colour(at) if callable(colour) else colour)


def link(name, bm, smooth=True):
    data = bpy.data.meshes.new(name)
    bm.to_mesh(data)
    bm.free()
    obj = bpy.data.objects.new(name, data)
    bpy.context.collection.objects.link(obj)
    for face in data.polygons:
        face.use_smooth = smooth
    return obj


def apply(obj, kind, **settings):
    modifier = obj.modifiers.new(kind, kind)
    for key, value in settings.items():
        setattr(modifier, key, value)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.modifier_apply(modifier=modifier.name)


def join(name, parts):
    bpy.ops.object.select_all(action="DESELECT")
    for part in parts:
        part.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    bpy.ops.object.join()
    parts[0].name = parts[0].data.name = name
    return parts[0]


def shade_creases(obj, strength=0.55):
    """Darken concave vertices, a cheap stand-in for baked occlusion."""
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bm.normal_update()
    dark = {}
    for v in bm.verts:
        if not v.link_edges:
            continue
        bend = sum((e.other_vert(v).co - v.co).normalized().dot(v.normal) for e in v.link_edges) / len(v.link_edges)
        dark[v.index] = 1 - max(0.0, min(0.6, bend * strength * 2))
    bm.free()
    layer = obj.data.color_attributes["Color"]
    for loop in obj.data.loops:
        k = dark.get(loop.vertex_index, 1)
        c = layer.data[loop.index].color
        layer.data[loop.index].color = (c[0] * k, c[1] * k, c[2] * k, 1)


def sock():
    """A knitted tube swept down the leg, round the heel and out to the toe."""
    path = [
        # y (toe is -y), z, radius across, radius front to back
        (0.030, 0.300, 0.052, 0.050),
        (0.030, 0.292, 0.057, 0.054),
        (0.030, 0.252, 0.057, 0.054),
        (0.030, 0.246, 0.049, 0.047),
        (0.030, 0.200, 0.048, 0.047),
        (0.030, 0.150, 0.048, 0.049),
        (0.028, 0.110, 0.050, 0.056),
        (0.014, 0.072, 0.053, 0.064),
        (-0.016, 0.054, 0.054, 0.058),
        (-0.056, 0.048, 0.053, 0.048),
        (-0.098, 0.046, 0.054, 0.046),
        (-0.134, 0.044, 0.050, 0.042),
        (-0.160, 0.041, 0.038, 0.032),
        (-0.173, 0.039, 0.017, 0.015),
    ]
    bm = bmesh.new()
    around = 20
    rings = []
    for i, (y, z, wide, deep) in enumerate(path):
        a = Vector((0, path[max(0, i - 1)][0], path[max(0, i - 1)][1]))
        b = Vector((0, path[min(len(path) - 1, i + 1)][0], path[min(len(path) - 1, i + 1)][1]))
        along = (b - a).normalized()
        across = Vector((1, 0, 0))
        front = along.cross(across).normalized()
        ring = []
        for n in range(around):
            t = 2 * math.pi * n / around
            rib = 1.0 + (0.045 * math.cos(t * 10) if i in (1, 2) else 0)
            ring.append(bm.verts.new(Vector((0, y, z)) + (across * math.cos(t) * wide + front * math.sin(t) * deep) * rib))
        rings.append(ring)
    for low, high in zip(rings, rings[1:]):
        for n in range(around):
            bm.faces.new((low[n], low[(n + 1) % around], high[(n + 1) % around], high[n]))
    bm.faces.new(rings[-1])
    # The mouth turns inward, so the sock reads as cloth with an inside.
    lip = [bm.verts.new(Vector((v.co.x * 0.8, 0.03 + (v.co.y - 0.03) * 0.8, 0.262))) for v in rings[0]]
    for n in range(around):
        bm.faces.new((rings[0][(n + 1) % around], rings[0][n], lip[n], lip[(n + 1) % around]))
    bm.faces.new(list(reversed(lip)))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    obj = link("Sock", bm)
    apply(obj, "SUBSURF", levels=1)

    def knit(at):
        # White marks the yarn that takes the pair's own colour.
        if at.y < -0.118 or (at.z < 0.075 and at.y > 0.022):
            return "#ffffff"
        if at.z > 0.248:
            return "#ffffff"
        if at.z > 0.14 and int((at.z - 0.14) / 0.0265) % 2 == 0:
            return "#ffffff"
        return "#f7ead2" if at.z > 0 else "#ffffff"

    paint(obj, knit)
    # Alpha is unused by the exporter's consumers, so the yarn mask rides in a second layer.
    mask = obj.data.color_attributes.new("Yarn", "FLOAT_COLOR", "CORNER")
    for loop in obj.data.loops:
        tinted = knit(obj.data.vertices[loop.vertex_index].co) == "#ffffff"
        mask.data[loop.index].color = (1, 1, 1, 1) if tinted else (0, 0, 0, 1)
    shade_creases(obj)
    return obj


def basket():
    parts = []
    height, low, high = 0.36, (0.235, 0.165), (0.305, 0.225)
    around = 28

    def rim(t, k, grow=0.0):
        rx = low[0] + (high[0] - low[0]) * k + grow
        ry = low[1] + (high[1] - low[1]) * k + grow
        c, s = math.cos(t), math.sin(t)
        # A superellipse: rounded rectangle, as moulded baskets are.
        return Vector((math.copysign(abs(c) ** 0.55, c) * rx, math.copysign(abs(s) ** 0.55, s) * ry, k * height))

    def hoop(k, radius, colour, grow=0.0):
        bm = bmesh.new()
        rings = []
        steps = 48
        for n in range(steps):
            at = rim(2 * math.pi * n / steps, k, grow)
            ahead = rim(2 * math.pi * (n + 1) / steps, k, grow)
            behind = rim(2 * math.pi * (n - 1) / steps, k, grow)
            out = (ahead - behind).normalized().cross(Vector((0, 0, 1)))
            rings.append([bm.verts.new(at + out * math.cos(a) * radius + Vector((0, 0, 1)) * math.sin(a) * radius) for a in [2 * math.pi * j / 8 for j in range(8)]])
        for n in range(steps):
            for j in range(8):
                bm.faces.new((rings[n][j], rings[(n + 1) % steps][j], rings[(n + 1) % steps][(j + 1) % 8], rings[n][(j + 1) % 8]))
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        obj = link("hoop", bm)
        paint(obj, colour)
        parts.append(obj)

    hoop(1.0, 0.017, "#ffffff", 0.004)
    hoop(0.72, 0.008, "#f1f4f8")
    hoop(0.46, 0.008, "#f1f4f8")
    hoop(0.2, 0.008, "#f1f4f8")
    hoop(0.0, 0.013, "#ffffff")
    for n in range(around):
        t = 2 * math.pi * (n + 0.5) / around
        a, b = rim(t, 0.0), rim(t, 1.0)
        bm = bmesh.new()
        bmesh.ops.create_cube(bm, size=1)
        obj = link("slat", bm, smooth=False)
        obj.scale = (0.024, 0.008, (b - a).length)
        obj.location = (a + b) / 2
        obj.rotation_mode = "QUATERNION"
        lean = (b - a).normalized()
        outward = Vector((a.x, a.y, 0)).normalized()
        side = lean.cross(outward).normalized()
        from mathutils import Matrix

        obj.rotation_quaternion = Matrix((side, side.cross(lean) * -1, lean)).transposed().to_quaternion()
        bpy.context.view_layer.update()
        bpy.ops.object.select_all(action="DESELECT")
        obj.select_set(True)
        bpy.context.view_layer.objects.active = obj
        bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
        paint(obj, "#e8edf3")
        parts.append(obj)
    bm = bmesh.new()
    floor = [bm.verts.new(rim(2 * math.pi * n / 32, 0.0)) for n in range(32)]
    bm.faces.new(floor)
    obj = link("base", bm)
    paint(obj, "#cfd6df")
    parts.append(obj)
    return join("Basket", parts)


def slab(size, at, colour, bevel=0.004, segments=3, name="slab"):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1)
    bmesh.ops.scale(bm, vec=Vector(size), verts=bm.verts)
    obj = link(name, bm)
    apply(obj, "BEVEL", width=bevel, segments=segments)
    apply(obj, "WEIGHTED_NORMAL", keep_sharp=True)
    for v in obj.data.vertices:
        v.co += Vector(at)
    paint(obj, colour)
    return obj


def turned(radius, depth, at, colour, axis="X", bevel=0.002, vertices=32):
    bpy.ops.mesh.primitive_cylinder_add(vertices=vertices, radius=radius, depth=depth)
    obj = bpy.context.object
    if axis == "X":
        obj.rotation_euler = (0, math.pi / 2, 0)
    elif axis == "Y":
        obj.rotation_euler = (math.pi / 2, 0, 0)
    bpy.ops.object.transform_apply(rotation=True)
    apply(obj, "BEVEL", width=bevel, segments=2, limit_method="ANGLE")
    for face in obj.data.polygons:
        face.use_smooth = True
    apply(obj, "WEIGHTED_NORMAL", keep_sharp=True)
    for v in obj.data.vertices:
        v.co += Vector(at)
    paint(obj, colour)
    return obj


def clock():
    """The case only. The four leaves turn, so they are built in three.js inside the window."""
    shell, trim, dark = "#e4552e", "#f6d9a8", "#17131a"
    w, d, h, wall = 0.46, 0.17, 0.235, 0.026
    parts = [
        slab((w, d, wall), (0, 0, h - wall / 2 + 0.012), shell, 0.011, 4),
        slab((w, d, wall), (0, 0, wall / 2 + 0.012), shell, 0.011, 4),
        slab((wall, d, h), (-w / 2 + wall / 2, 0, h / 2 + 0.012), shell, 0.011, 4),
        slab((wall, d, h), (w / 2 - wall / 2, 0, h / 2 + 0.012), shell, 0.011, 4),
        slab((w - 0.03, 0.02, h - 0.03), (0, d / 2 - 0.03, h / 2 + 0.012), dark, 0.002),
        slab((w - 0.05, 0.05, 0.012), (0, -0.01, wall + 0.018), dark, 0.002),
        slab((w - 0.05, 0.05, 0.012), (0, -0.01, h - wall + 0.006), dark, 0.002),
        slab((w - 0.046, 0.008, 0.007), (0, -d / 2 + 0.012, wall + 0.016), trim, 0.002),
        slab((w - 0.046, 0.008, 0.007), (0, -d / 2 + 0.012, h - wall + 0.008), trim, 0.002),
        turned(0.027, 0.02, (w / 2 + 0.009, 0.02, h * 0.62), trim),
        turned(0.016, 0.016, (w / 2 + 0.007, 0.02, h * 0.3), trim),
        slab((0.13, 0.05, 0.014), (0, 0, h + 0.017), trim, 0.006, 4),
    ]
    for x in (-0.17, 0.17):
        for y in (-0.055, 0.055):
            parts.append(turned(0.015, 0.014, (x, y, 0.007), dark, "Z"))
    # The colon between hours and minutes.
    for z in (0.098, 0.152):
        parts.append(turned(0.0085, 0.012, (0, -0.052, z + 0.004), trim, "Y"))
    return join("Clock", parts)


for build in (sock, basket, clock):
    build()

material = bpy.data.materials.new("Paint")
for obj in bpy.context.collection.objects:
    obj.data.materials.clear()
    obj.data.materials.append(material)
    obj.data.calc_loop_triangles()
    print(f"{obj.name}: {len(obj.data.loop_triangles)} triangles, {tuple(round(v, 3) for v in obj.dimensions)}")

bpy.ops.export_scene.gltf(filepath=os.path.abspath(OUT), export_format="GLB", export_yup=True, export_vertex_color="ACTIVE", export_all_vertex_colors=True, export_materials="NONE", export_animations=False)
