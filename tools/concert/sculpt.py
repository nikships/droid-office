"""Mesh kit for the concert headliners: lofts, sweeps and capsules built as numpy grids with rigid or
smooth bone weights, a baked occlusion pass, and a skinned GLB with one mesh per material.

Everything is authored in the client's axes (metres, +y up, +z forwards, +x the body's left). Set
`mirror(True)` to build the right-hand twin of whatever is drawn next.
"""
import math
from pathlib import Path

import bmesh
import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

TAU = math.tau


def srgb(value: str):
    c = [int(value[i : i + 2], 16) / 255 for i in (1, 3, 5)]
    return np.array([x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c])


WHITE = srgb("#fdf8f0")
GROOVE = srgb("#b9a596")
GRAPHITE = srgb("#2b2530")


def smooth(x, a, b):
    k = np.clip((np.asarray(x, float) - a) / (b - a), 0, 1)
    return k * k * (3 - 2 * k)


def pchip(xs, ys, x):
    """Monotone cubic through control points, so a profile never bulges past what was drawn."""
    xs, ys = np.asarray(xs, float), np.asarray(ys, float)
    if xs[0] > xs[-1]:
        xs, ys = xs[::-1], ys[::-1]
    h, d = np.diff(xs), np.diff(ys) / np.diff(xs)
    m = np.zeros_like(ys)
    for i in range(1, len(xs) - 1):
        if d[i - 1] * d[i] > 0:
            a, b = 2 * h[i] + h[i - 1], h[i] + 2 * h[i - 1]
            m[i] = (a + b) / (a / d[i - 1] + b / d[i])
    m[0], m[-1] = d[0], d[-1]
    i = np.clip(np.searchsorted(xs, x) - 1, 0, len(h) - 1)
    t = np.clip((x - xs[i]) / h[i], 0, 1)
    return (1 + 2 * t) * (1 - t) ** 2 * ys[i] + t * (1 - t) ** 2 * h[i] * m[i] + t * t * (3 - 2 * t) * ys[i + 1] + t * t * (t - 1) * h[i] * m[i + 1]


def spow(x, e):
    return np.sign(x) * np.abs(x) ** e


class Piece:
    def __init__(self, material, group, verts, faces, color, weights, uvs):
        self.material, self.group = material, group
        self.verts, self.faces, self.color, self.weights, self.uvs = verts, faces, color, weights, uvs


PIECES: list[Piece] = []
MIRROR = False


def mirror(on: bool) -> None:
    global MIRROR
    MIRROR = on


def other(bone: str) -> str:
    return bone[:-1] + "R" if bone.endswith("L") else bone


def grid(material, group, P, weights, color=WHITE, closed=True, uv=None, toward=None, flip=False):
    """A sheet of quads. Closed sheets wrap their columns and face away from each row's middle."""
    P = np.array(P, float)
    rows, cols = P.shape[:2]
    c = np.broadcast_to(np.asarray(color, float), (rows, cols, 3)).copy()
    if isinstance(weights, str):
        weights = {weights: 1.0}
    if MIRROR:
        P[..., 0] *= -1
        weights = {other(b): w for b, w in weights.items()}
        toward = None if toward is None else (-toward[0], toward[1], toward[2])
    i, j = np.meshgrid(np.arange(rows - 1), np.arange(cols if closed else cols - 1), indexing="ij")
    k = (j + 1) % cols
    quads = np.stack([i * cols + j, (i + 1) * cols + j, (i + 1) * cols + k, i * cols + k], -1).reshape(-1, 4)
    flat = P.reshape(-1, 3)
    n = np.cross(flat[quads[:, 2]] - flat[quads[:, 0]], flat[quads[:, 3]] - flat[quads[:, 1]])
    mid = flat[quads].mean(1)
    if toward is not None:
        out = np.einsum("ij,j->", n, np.asarray(toward, float))
    else:
        centre = (P.mean(1)[i.reshape(-1)] + P.mean(1)[i.reshape(-1) + 1]) / 2
        out = np.einsum("ij,ij->", n, mid - centre)
    turn = (out < 0) != flip
    if turn:
        quads = quads[:, ::-1]
    loops = None
    if uv is not None:
        uv = np.asarray(uv, float)
        corner = [uv[i, j], uv[i + 1, j], uv[i + 1, j + 1], uv[i, j + 1]] if uv.shape[1] > cols else [uv[i, j], uv[i + 1, j], uv[i + 1, k], uv[i, k]]
        loops = np.stack([x.reshape(-1, 2) for x in corner], 1)
        if turn:
            loops = loops[:, ::-1]
    w = {b: np.broadcast_to(np.asarray(v, float), (rows, cols)).reshape(-1).copy() for b, v in weights.items()}
    PIECES.append(Piece(material, group, flat, quads, c.reshape(-1, 3), w, loops))


def angles(cols, seams=(), width=0.0):
    base = np.arange(cols) * TAU / cols
    if not seams:
        return base
    extra = [s + d for s in seams for d in (-width, -width * 0.35, width * 0.35, width)]
    keep = [a for a in base if all(abs((a - s + math.pi) % TAU - math.pi) > width * 1.3 for s in seams)]
    return np.sort(np.array(keep + extra) % TAU)


def loft(material, group, profile, weights, cols=40, rows=36, seams=(), ribs=(), depth=0.0011, power=2.0, color=WHITE, shape=None, tone=None):
    """Round form about a vertical axis from (y, rx, rz, cx, cz) rings. `seams` are heights and `ribs` angles of panel gaps."""
    pr = np.array([(list(p) + [0, 0])[:5] for p in profile], float)
    s = np.concatenate([[0], np.cumsum(np.hypot(np.diff(pr[:, 0]), np.diff(pr[:, 1])) + 1e-6)])
    t = np.linspace(0, s[-1], rows)
    gap = 0.0011
    at = [np.interp(-y, -pr[:, 0], s) for y in seams]
    if at:
        t = np.array([v for v in t if all(abs(v - a) > gap * 1.6 for a in at)] + [a + d for a in at for d in (-gap * 1.4, -gap * 0.5, gap * 0.5, gap * 1.4)])
        t.sort()
    y, rx, rz, cx, cz = (pchip(s, pr[:, k], t) for k in range(5))
    dip = np.zeros(len(t))
    for a in at:
        dip = np.maximum(dip, np.abs(t - a) < gap * 0.9)
    th = angles(cols, ribs, 0.016)
    cut = np.zeros(len(th))
    for r in ribs:
        cut = np.maximum(cut, np.abs((th - r + math.pi) % TAU - math.pi) < 0.009)
    groove = np.maximum(dip[:, None], cut[None, :])
    e = 2 / power
    sx, cc = spow(np.sin(th), e), spow(np.cos(th), e)
    X = cx[:, None] + (rx[:, None] - depth * groove * (rx[:, None] > 0.01)) * sx
    Z = cz[:, None] + (rz[:, None] - depth * groove * (rz[:, None] > 0.01)) * cc
    P = np.stack([X, np.broadcast_to(y[:, None], X.shape), Z], -1)
    if shape:
        P = shape(P, th, y)
    c = np.asarray(color)[None, None] * (1 - groove[..., None]) + GROOVE * np.asarray(color) * groove[..., None]
    if tone:
        c = tone(P, c)
    w = weights(P) if callable(weights) else weights
    grid(material, group, P, w, c)


def frames(points, up=(0, 1, 0)):
    P = np.asarray(points, float)
    T = np.gradient(P, axis=0)
    T /= np.linalg.norm(T, axis=1, keepdims=True) + 1e-12
    n = np.asarray(up, float)
    N = []
    for t in T:
        n = n - t * np.dot(n, t)
        if np.linalg.norm(n) < 1e-6:
            n = np.cross(t, (0.3, 0.5, 0.8))
        n = n / np.linalg.norm(n)
        N.append(n)
    N = np.array(N)
    return P, T, N, np.cross(T, N)


def sweep(material, group, points, wide, thick, weights, color, sides=8, closed=False, up=(0, 1, 0), caps=True):
    """Tube or ribbon along a path: `thick` along the frame's up, `wide` across it."""
    if closed:
        points = np.concatenate([points[-3:], points, points[:3]])
    P, _, N, B = frames(points, up)
    if closed:
        P, N, B = P[3:-3], N[3:-3], B[3:-3]
        P, N, B = (np.concatenate([a, a[:1]]) for a in (P, N, B))
    n = len(P)
    wide = np.broadcast_to(np.asarray(wide, float), (n,)).copy()
    thick = np.broadcast_to(np.asarray(thick, float), (n,)).copy()
    a = np.arange(sides) * TAU / sides
    ring = P[:, None] + B[:, None] * (np.cos(a)[None, :, None] * wide[:, None, None]) + N[:, None] * (np.sin(a)[None, :, None] * thick[:, None, None])
    if caps and not closed:
        ring = np.concatenate([np.repeat(P[:1, None], sides, 1), ring, np.repeat(P[-1:, None], sides, 1)])
    w = weights(ring) if callable(weights) else weights
    grid(material, group, ring, w, color)


def ball(material, group, centre, radius, weights, color=GRAPHITE, cols=20, rows=10, squash=(1, 1, 1)):
    a = np.linspace(0, math.pi, rows)
    th = np.arange(cols) * TAU / cols
    P = np.stack([np.sin(a)[:, None] * np.sin(th) * squash[0], np.cos(a)[:, None] * np.ones(cols) * squash[1], np.sin(a)[:, None] * np.cos(th) * squash[2]], -1)
    grid(material, group, np.asarray(centre) + radius * P, weights, color)


def hoop(material, group, centre, rx, rz, r, weights, color=WHITE, cols=32, sides=6, tilt=0.0):
    th = np.arange(cols) * TAU / cols
    P = np.stack([centre[0] + rx * np.sin(th), centre[1] + tilt * np.cos(th), centre[2] + rz * np.cos(th)], -1)
    sweep(material, group, P, r, r, weights, color, sides, closed=True)


def capsule(material, group, a, b, ra, rb, weights, color=WHITE, cols=11, flat=1.0):
    """Finger bone from a to b with closed, rounded ends."""
    a, b = np.asarray(a, float), np.asarray(b, float)
    axis = b - a
    length = np.linalg.norm(axis)
    axis /= length
    ts, rs = [], []
    for k in np.linspace(0, math.pi / 2, 4):
        ts.append(ra * 0.75 * (1 - math.cos(k)))
        rs.append(ra * math.sin(k))
    for k in np.linspace(math.pi / 2, 0, 7):
        ts.append(length - rb * 0.95 * (1 - math.cos(k)))
        rs.append(rb * math.sin(k))
    side = np.cross(axis, (1, 0, 0))
    side /= np.linalg.norm(side)
    across = np.cross(side, axis)
    th = np.arange(cols) * TAU / cols
    P = a + np.array(ts)[:, None, None] * axis + np.array(rs)[:, None, None] * (np.cos(th)[None, :, None] * side + np.sin(th)[None, :, None] * across * flat)
    grid(material, group, P, weights, color)


def ring(centre, r, tube, weights, color, material="joint", group="torso", cols=48, sides=8):
    """A hoop facing forwards."""
    a = np.arange(cols) * TAU / cols
    P = np.stack([centre[0] + r * np.sin(a), centre[1] + r * np.cos(a), np.full(cols, centre[2])], -1)
    sweep(material, group, P, tube, tube, weights, color, sides, closed=True, up=(0, 0, 1))


def along(material, group, x, sections, weights, color, cols=40, rows=40, flat=0.55, power=2.3):
    """Loft along z from (z, half width, bottom, top) sections with a flattened underside."""
    s = np.array(sections, float)
    # Rings crowd together where the outline turns fastest, at the heel and the toe.
    fine = np.linspace(s[0, 0], s[-1, 0], 900)
    run = np.concatenate([[0], np.cumsum(np.sqrt(sum(np.diff(pchip(s[:, 0], s[:, k], fine)) ** 2 for k in (1, 2, 3)) + np.diff(fine) ** 2))])
    z = np.interp(np.linspace(0, run[-1], rows), run, fine)
    w, lo, hi = (pchip(s[:, 0], s[:, k], z) for k in (1, 2, 3))
    th = np.arange(cols) * TAU / cols
    c, n = spow(np.cos(th), 2 / power), spow(np.sin(th), 2 / power)
    n = np.where(n < 0, spow(n, flat), n)
    mid, h = (lo + hi) / 2, (hi - lo) / 2
    P = np.stack([x + w[:, None] * c, mid[:, None] + h[:, None] * n, np.broadcast_to(z[:, None], (rows, cols))], -1)
    # Close the heel and the toe.
    P = np.concatenate([np.repeat(P[:1].mean(1, keepdims=True), cols, 1), P, np.repeat(P[-1:].mean(1, keepdims=True), cols, 1)])
    grid(material, group, P, weights(P) if callable(weights) else weights, color)


def bake_occlusion(rays=28, reach=0.075, strength=0.62, skip=()):
    """Darken creases by what surrounds them in the same limb, which holds in every pose."""
    rng = np.random.default_rng(7)
    u, v = rng.random(rays), rng.random(rays)
    r, phi = np.sqrt(u), TAU * v
    local = np.stack([r * np.cos(phi), r * np.sin(phi), np.sqrt(1 - u)], -1)
    for group in sorted({p.group for p in PIECES}):
        pieces = [p for p in PIECES if p.group == group]
        verts, faces, base = [], [], 0
        for p in pieces:
            verts.append(p.verts)
            faces.append(p.faces + base)
            base += len(p.verts)
        tree = BVHTree.FromPolygons(np.concatenate(verts).tolist(), np.concatenate(faces).tolist())
        for p in pieces:
            q = p.verts[p.faces]
            fn = np.cross(q[:, 2] - q[:, 0], q[:, 3] - q[:, 1])
            n = np.zeros_like(p.verts)
            for c in range(4):
                np.add.at(n, p.faces[:, c], fn)
            n /= np.linalg.norm(n, axis=1, keepdims=True) + 1e-12
            if p.material in skip:
                continue
            helper = np.where(np.abs(n[:, :1]) > 0.8, [[0.0, 1.0, 0.0]], [[1.0, 0.0, 0.0]])
            t = np.cross(helper, n)
            t /= np.linalg.norm(t, axis=1, keepdims=True) + 1e-12
            b = np.cross(n, t)
            near = np.zeros(len(n))
            starts = p.verts + n * 0.0018
            dirs = local[None, :, :1] * t[:, None] + local[None, :, 1:2] * b[:, None] + local[None, :, 2:] * n[:, None]
            for i in range(len(n)):
                o = Vector(starts[i])
                hit = 0.0
                for d in dirs[i]:
                    distance = tree.ray_cast(o, Vector(d), reach)[3]
                    if distance is not None:
                        hit += 1 - distance / reach * 0.7
                near[i] = hit / rays
            shade = 1 - strength * np.clip(near, 0, 1)
            # Light that leaks into a crease of white glaze comes back warm.
            warm = np.stack([shade**0.8, shade, shade**1.12], -1)
            p.color = p.color * warm


def blender(p):
    return (p[0], -p[2], p[1])


def mesh_of(name, pieces, size=1.0):
    """One Blender mesh out of several pieces, painted and with their texture coordinates."""
    offsets = np.cumsum([0] + [len(p.verts) for p in pieces])
    verts = np.concatenate([p.verts for p in pieces]) * size
    faces = np.concatenate([p.faces + o for p, o in zip(pieces, offsets)])
    # Poles repeat one point along a whole row; weld them so shading stays smooth there.
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata([blender(v) for v in verts], [], faces.tolist())
    color = mesh.color_attributes.new("Color", "FLOAT_COLOR", "POINT")
    rgba = np.ones((len(verts), 4), np.float32)
    rgba[:, :3] = np.clip(np.concatenate([p.color for p in pieces]), 0, 1)
    color.data.foreach_set("color", rgba.reshape(-1))
    mesh.color_attributes.active_color = color
    if any(p.uvs is not None for p in pieces):
        layer = mesh.uv_layers.new(name="UVMap")
        uv = np.concatenate([p.uvs if p.uvs is not None else np.full((len(p.faces), 4, 2), 0.5) for p in pieces]).astype(np.float32)
        # glTF stores v from the top; undo the exporter's flip so the client reads metres.
        uv[..., 1] = 1 - uv[..., 1]
        layer.data.foreach_set("uv", uv.reshape(-1))
    return mesh, offsets


def finish(mesh, name, look, angle):
    """Welds, smooths and dresses a mesh once its vertex groups are in place."""
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-6)
    bmesh.ops.dissolve_degenerate(bm, edges=bm.edges, dist=1e-7)
    bmesh.ops.triangulate(bm, faces=bm.faces, quad_method="SHORT_EDGE")
    bm.to_mesh(mesh)
    bm.free()
    mesh.shade_smooth()
    mesh.set_sharp_from_angle(angle=math.radians(angle))
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    mat.use_backface_culling = True
    shader = mat.node_tree.nodes["Principled BSDF"]
    shader.inputs["Roughness"].default_value = look.get("roughness", 0.5)
    shader.inputs["Metallic"].default_value = look.get("metallic", 0.0)
    shader.inputs["Coat Weight"].default_value = look.get("coat", 0.0)
    paint = mat.node_tree.nodes.new("ShaderNodeVertexColor")
    paint.layer_name = "Color"
    if "emit" in look:
        shader.inputs["Base Color"].default_value = (*look["emit"], 1)
        shader.inputs["Emission Color"].default_value = (*look["emit"], 1)
        shader.inputs["Emission Strength"].default_value = 1.2
    else:
        mat.node_tree.links.new(paint.outputs["Color"], shader.inputs["Base Color"])
    mesh.materials.append(mat)


def export(out: Path, skins: bool):
    out.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=str(out),
        export_format="GLB",
        export_yup=True,
        export_animations=False,
        export_skins=skins,
        export_vertex_color="ACTIVE",
        export_draco_mesh_compression_enable=True,
        export_draco_mesh_compression_level=7,
        export_draco_position_quantization=16,
        export_draco_normal_quantization=12,
        export_draco_texcoord_quantization=14,
        export_draco_color_quantization=10,
    )
    print(f"  {out} {out.stat().st_size // 1024} KB")


def build_props(out: Path, materials, angles=None):
    """A GLB without a skeleton: one mesh for every group and material in it, named `group.material`."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    for group in sorted({p.group for p in PIECES}):
        for name, look in materials.items():
            pieces = [p for p in PIECES if p.material == name and p.group == group]
            if not pieces:
                continue
            mesh, _ = mesh_of(f"{group}.{name}", pieces)
            bpy.context.scene.collection.objects.link(bpy.data.objects.new(f"{group}.{name}", mesh))
            finish(mesh, name, look, (angles or {}).get(name, 40))
            print(f"  {group + '.' + name:20} {len(mesh.polygons):7} triangles")
    export(out, False)


def build(out: Path, joints, materials, size=1.0, smooth_angles=None):
    """`materials` maps a name to its look; `emit` is a colour that glows instead of the painted one."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    data = bpy.data.armatures.new("rig")
    rig = bpy.data.objects.new("rig", data)
    scene.collection.objects.link(rig)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode="EDIT")
    for name, (parent, at) in joints.items():
        bone = data.edit_bones.new(name)
        bone.head = Vector(blender(at)) * size
        bone.tail = bone.head + Vector((0, 0, 0.02))
        if parent:
            bone.parent = data.edit_bones[parent]
    bpy.ops.object.mode_set(mode="OBJECT")
    total = 0
    for name, look in materials.items():
        pieces = [p for p in PIECES if p.material == name]
        if not pieces:
            continue
        mesh, offsets = mesh_of(name, pieces, size)
        obj = bpy.data.objects.new(name, mesh)
        scene.collection.objects.link(obj)
        weights: dict[str, list] = {}
        for p, o in zip(pieces, offsets):
            for bone, w in p.weights.items():
                keep = np.nonzero(w > 0.004)[0]
                weights.setdefault(bone, []).append((keep + o, w[keep]))
        for bone, runs in weights.items():
            group = obj.vertex_groups.new(name=bone)
            for index, value in runs:
                for i, w in zip(index.tolist(), value.tolist()):
                    group.add([i], w, "REPLACE")
        finish(mesh, name, look, (smooth_angles or {}).get(name, 48))
        obj.parent = rig
        obj.modifiers.new("rig", "ARMATURE").object = rig
        total += len(mesh.polygons)
        print(f"  {name:10} {len(mesh.vertices):7} vertices {len(mesh.polygons):7} triangles")
    print(f"  total {total} triangles, {len(joints)} bones")
    export(out, True)
