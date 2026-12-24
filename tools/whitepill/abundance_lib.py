"""Small modelling kit for the WHITEPILL set pieces. Z is up and -Y is the front, which glTF turns into +Z."""

import math
import random

import bmesh
import bpy
from mathutils import Euler, Matrix, Vector
from mathutils.bvhtree import BVHTree

PAINT = {
    "Stone": "#ead8b4",
    "White": "#fff8ea",
    "Cream": "#f0dfbd",
    "Lacquer": "#8fd0b8",
    "Enamel": "#e9dcc0",
    "Gold": "#ffc154",
    "Brass": "#d9a13f",
    "Steel": "#b9c0c8",
    "Black": "#17131a",
    "Graphite": "#3a3a44",
    "Rubber": "#1c191d",
    "Red": "#c4141c",
    "Poppy": "#f0523a",
    "Blue": "#1d4f94",
    "Mint": "#9fd6bd",
    "Velvet": "#a80f1f",
    "Linen": "#fbf1dd",
    "Quilt": "#f6e8cc",
    "Drape": "#c4141c",
    "Wood": "#a8642f",
    "Oak": "#d09a57",
    "Walnut": "#5c3018",
    "Pencil": "#f2b01e",
    "Eraser": "#f08f8f",
    "Ruler": "#f3c94a",
    "Paper": "#fffaf0",
    "Board": "#24453c",
    "Glass": "#cfe8f2",
    "Water": "#6fc0e8",
    "Lamp": "#ffe9b8",
    "Led": "#ffffff",
    "Brake": "#ff3a22",
    "Leaf": "#4f8a4a",
    "Seat": "#e2a94b",
    "Dial": "#fff8ea",
    "Face": "#101318",
}


def linear(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def material(name):
    found = bpy.data.materials.get(name)
    if found:
        return found
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    h = PAINT[name].lstrip("#")
    rgb = [linear(int(h[i : i + 2], 16) / 255) for i in (0, 2, 4)]
    m.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (*rgb, 1)
    return m


class Kit:
    """Collects parts into named nodes, bakes occlusion into vertex colours and writes one GLB."""

    # Share of triangles kept. Below 1 the file is written as `<name>-lite.glb`, for crowded scenes.
    keep = 1.0

    def __init__(self):
        bpy.ops.wm.read_factory_settings(use_empty=True)
        self.nodes = {}
        self.pivots = {}
        self.parents = {}
        self.apart = set()
        self.current = None

    def node(self, name, pivot=(0, 0, 0), parent=None, apart=False):
        """`apart` keeps a part out of its neighbours' occlusion: it moves, or is instanced on its own."""
        self.current = name
        self.nodes.setdefault(name, [])
        self.pivots[name] = Vector(pivot)
        self.parents[name] = parent
        if apart:
            self.apart.add(name)

    def take(self, mesh, mat, matrix=None, mods=(), sharp=35, weighted=False):
        obj = bpy.data.objects.new("part", mesh)
        bpy.context.scene.collection.objects.link(obj)
        for kind, props in mods:
            mod = obj.modifiers.new(kind, kind)
            for k, v in props.items():
                setattr(mod, k, v)
        if weighted:
            mod = obj.modifiers.new("WEIGHTED_NORMAL", "WEIGHTED_NORMAL")
            mod.keep_sharp = True
        mesh.materials.clear()
        mesh.materials.append(material(mat))
        for p in mesh.polygons:
            p.use_smooth = True
        if sharp and not weighted:
            mesh.set_sharp_from_angle(angle=math.radians(sharp))
        dg = bpy.context.evaluated_depsgraph_get()
        done = bpy.data.meshes.new_from_object(obj.evaluated_get(dg), depsgraph=dg)
        if matrix is not None:
            done.transform(matrix)
            if matrix.determinant() < 0:
                done.flip_normals()
        old = obj.data
        obj.modifiers.clear()
        obj.data = done
        bpy.data.meshes.remove(old)
        self.nodes[self.current].append(obj)
        return obj

    @staticmethod
    def at(loc=(0, 0, 0), rot=(0, 0, 0), scale=(1, 1, 1)):
        if isinstance(scale, (int, float)):
            scale = (scale,) * 3
        return Matrix.LocRotScale(Vector(loc), Euler([math.radians(a) for a in rot]), Vector(scale))

    def raw(self, verts, faces, mat, loc=(0, 0, 0), rot=(0, 0, 0), scale=(1, 1, 1), mods=(), sharp=35, uv=None):
        mesh = bpy.data.meshes.new("raw")
        mesh.from_pydata([tuple(v) for v in verts], [], faces)
        if uv:
            layer = mesh.uv_layers.new(name="UVMap")
            for loop in mesh.loops:
                layer.data[loop.index].uv = uv[loop.vertex_index]
        mesh.validate()
        return self.take(mesh, mat, self.at(loc, rot, scale), mods, sharp)

    def box(self, size, loc, mat, bevel=0.02, seg=2, rot=(0, 0, 0), jitter=0.0, seed=0, taper=1.0):
        w, d, h = size
        bm = bmesh.new()
        bmesh.ops.create_cube(bm, size=1)
        rng = random.Random(seed)
        for v in bm.verts:
            top = taper if v.co.z > 0 else 1
            v.co = Vector((v.co.x * w * top, v.co.y * d * top, v.co.z * h)) + Vector([rng.uniform(-jitter, jitter) for _ in range(3)])
        mesh = bpy.data.meshes.new("box")
        bm.to_mesh(mesh)
        bm.free()
        b = min(bevel, min(size) * 0.48)
        return self.take(mesh, mat, self.at(loc, rot), [("BEVEL", {"width": b, "segments": seg, "limit_method": "NONE"})] if b > 0 else [], weighted=b > 0)

    def lathe(self, profile, loc, mat, segs=24, rot=(0, 0, 0), scale=(1, 1, 1), sharp=35, flute=0.0, flutes=0):
        verts, faces = [], []
        for r, z in profile:
            for i in range(segs):
                a = 2 * math.pi * i / segs
                k = r * (1 + flute * math.cos(flutes * a)) if flute else r
                verts.append((k * math.cos(a), k * math.sin(a), z))
        for j in range(len(profile) - 1):
            for i in range(segs):
                n = (i + 1) % segs
                faces.append((j * segs + i, j * segs + n, (j + 1) * segs + n, (j + 1) * segs + i))
        if profile[0][0] > 1e-4:
            faces.append(tuple(reversed(range(segs))))
        if profile[-1][0] > 1e-4:
            faces.append(tuple(range((len(profile) - 1) * segs, len(profile) * segs)))
        return self.raw(verts, faces, mat, loc, rot, scale, sharp=sharp)

    def cyl(self, r, h, loc, mat, segs=24, rot=(0, 0, 0), bevel=0.01, r2=None, scale=(1, 1, 1)):
        top = r if r2 is None else r2
        b = min(bevel, r * 0.4, h * 0.4)
        c = b * 0.3
        profile = [(max(r - b, 0.0005), 0), (r - c, c), (r, b), (top, h - b), (max(top - c, 0.0004), h - c), (max(top - b, 0.0003), h)]
        return self.lathe(profile, loc, mat, segs, rot, scale, sharp=50)

    def ball(self, r, loc, mat, segs=20, scale=(1, 1, 1), rot=(0, 0, 0)):
        rings = max(6, segs // 2)
        profile = [(max(math.sin(math.pi * i / rings), 1e-4) * r, -math.cos(math.pi * i / rings) * r) for i in range(rings + 1)]
        profile[0] = (1e-4, -r)
        profile[-1] = (1e-4, r)
        return self.lathe(profile, loc, mat, segs, rot, scale, sharp=0)

    def capsule(self, a, b, r, mat, segs=12, r2=None):
        a, b = Vector(a), Vector(b)
        r2 = r if r2 is None else r2
        n = 4
        length = (b - a).length
        profile = [(max(1e-4, r * math.sin(i / n * math.pi / 2)), -r * math.cos(i / n * math.pi / 2)) for i in range(n + 1)]
        profile += [(max(1e-4, r2 * math.cos(i / n * math.pi / 2)), length + r2 * math.sin(i / n * math.pi / 2)) for i in range(n + 1)]
        obj = self.lathe(profile, (0, 0, 0), mat, segs, sharp=0)
        q = (b - a).to_track_quat("Z", "Y")
        obj.data.transform(Matrix.Translation(a) @ q.to_matrix().to_4x4())
        return obj

    def tube(self, points, r, mat, segs=10, closed=False, smooth=True, taper=None):
        pts = [Vector(p) for p in points]
        if smooth and len(pts) > 2:
            fine = []
            n = len(pts)
            spans = n if closed else n - 1
            for i in range(spans):
                p0 = pts[(i - 1) % n] if closed or i > 0 else pts[0]
                p1, p2 = pts[i], pts[(i + 1) % n]
                p3 = pts[(i + 2) % n] if closed or i + 2 < n else pts[-1]
                for s in range(6):
                    t = s / 6
                    fine.append(0.5 * ((2 * p1) + (p2 - p0) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (3 * p1 - p0 - 3 * p2 + p3) * t**3))
            if not closed:
                fine.append(pts[-1])
            pts = fine
        verts, faces = [], []
        count = len(pts)
        normal = None
        for i, p in enumerate(pts):
            ahead = pts[(i + 1) % count] if closed or i + 1 < count else p
            behind = pts[i - 1] if closed or i > 0 else p
            t = (ahead - behind).normalized()
            if normal is None:
                normal = t.orthogonal().normalized()
            normal = (normal - t * normal.dot(t)).normalized()
            side = t.cross(normal)
            rr = r * (taper(i / max(1, count - 1)) if taper else 1)
            for j in range(segs):
                a = 2 * math.pi * j / segs
                verts.append(p + (normal * math.cos(a) + side * math.sin(a)) * rr)
        for i in range(count if closed else count - 1):
            for j in range(segs):
                k = (j + 1) % segs
                n = (i + 1) % count
                faces.append((i * segs + j, i * segs + k, n * segs + k, n * segs + j))
        if not closed:
            faces.append(tuple(reversed(range(segs))))
            faces.append(tuple(range((count - 1) * segs, count * segs)))
        return self.raw(verts, faces, mat, sharp=50)

    def sheet(self, f, nu, nv, mat, thick=0.0, closed_u=False):
        """A surface from f(u, v) with u, v in 0..1, optionally given a thickness."""
        verts = [f(i / (nu if closed_u else nu - 1), j / (nv - 1)) for j in range(nv) for i in range(nu)]
        uv = [(i / (nu - 1), j / (nv - 1)) for j in range(nv) for i in range(nu)]
        faces = []
        for j in range(nv - 1):
            for i in range(nu if closed_u else nu - 1):
                n = (i + 1) % nu
                faces.append((j * nu + i, j * nu + n, (j + 1) * nu + n, (j + 1) * nu + i))
        mods = [("SOLIDIFY", {"thickness": thick, "offset": 0})] if thick else []
        return self.raw(verts, faces, mat, mods=mods, sharp=0 if not thick else 60, uv=uv)

    def prism(self, outline, depth, loc, mat, bevel=0.01, seg=2, rot=(0, 0, 0)):
        """Extrude an outline given in (x, z) along y, centred."""
        n = len(outline)
        verts = [(x, -depth / 2, z) for x, z in outline] + [(x, depth / 2, z) for x, z in outline]
        faces = [tuple(range(n)), tuple(reversed(range(n, 2 * n)))] + [(i, i + n, (i + 1) % n + n, (i + 1) % n) for i in range(n)]
        mesh = bpy.data.meshes.new("prism")
        mesh.from_pydata(verts, [], faces)
        bm = bmesh.new()
        bm.from_mesh(mesh)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bm.to_mesh(mesh)
        bm.free()
        mods = [("BEVEL", {"width": bevel, "segments": seg, "limit_method": "ANGLE", "angle_limit": math.radians(30)})] if bevel else []
        return self.take(mesh, mat, self.at(loc, rot), mods, weighted=bool(bevel))

    def cut(self, obj, tools):
        for tool in tools:
            mod = obj.modifiers.new("BOOLEAN", "BOOLEAN")
            mod.operation = "DIFFERENCE"
            mod.solver = "EXACT"
            mod.object = tool
        dg = bpy.context.evaluated_depsgraph_get()
        done = bpy.data.meshes.new_from_object(obj.evaluated_get(dg), depsgraph=dg)
        obj.modifiers.clear()
        obj.data = done
        for tool in tools:
            for parts in self.nodes.values():
                if tool in parts:
                    parts.remove(tool)
            bpy.data.objects.remove(tool)
        done.set_sharp_from_angle(angle=math.radians(35))
        return obj

    def occlude(self, reach=0.8, rays=40, floor=True):
        rng = random.Random(7)
        dome = []
        while len(dome) < rays:
            v = Vector([rng.gauss(0, 1) for _ in range(3)]).normalized()
            dome.append(v)
        shared_v, shared_f = [], []

        def gather(objs):
            verts, faces = [], []
            for o in objs:
                base = len(verts)
                verts += [v.co.copy() for v in o.data.vertices]
                faces += [tuple(base + i for i in p.vertices) for p in o.data.polygons]
            return verts, faces

        solid = lambda o: o.data.materials[0].name not in ("Glass", "Water")
        fixed = [o for n, parts in self.nodes.items() if n not in self.apart for o in parts if solid(o)]
        shared_v, shared_f = gather(fixed)
        if floor:
            base = len(shared_v)
            shared_v += [Vector((-50, -50, 0)), Vector((50, -50, 0)), Vector((50, 50, 0)), Vector((-50, 50, 0))]
            shared_f.append((base, base + 1, base + 2, base + 3))
        shared = BVHTree.FromPolygons(shared_v, shared_f) if shared_f else None
        for name, parts in self.nodes.items():
            tree = shared
            if name in self.apart:
                v, f = gather([o for o in parts if solid(o)])
                tree = BVHTree.FromPolygons(v, f) if f else None
            for o in parts:
                mesh = o.data
                attr = mesh.color_attributes.new("Color", "BYTE_COLOR", "CORNER")
                if tree is None:
                    for item in attr.data:
                        item.color = (1, 1, 1, 1)
                    continue
                normals = mesh.corner_normals
                known = {}
                for p in mesh.polygons:
                    for li in p.loop_indices:
                        n = normals[li].vector
                        vi = mesh.loops[li].vertex_index
                        key = (vi, round(n.x, 1), round(n.y, 1), round(n.z, 1))
                        shade = known.get(key)
                        if shade is None:
                            origin = mesh.vertices[vi].co.lerp(p.center, 0.12) + p.normal * 0.004
                            hit, total = 0.0, 0.0
                            for d in dome:
                                c = d.dot(n)
                                if c < 0:
                                    d, c = -d, -c
                                total += c
                                got = tree.ray_cast(origin, d, reach)
                                if got[0] is not None:
                                    hit += c * (1 - (got[3] / reach) ** 2)
                            shade = max(0.0, 1 - hit / total)
                            known[key] = shade
                        attr.data[li].color = (shade, shade, shade, 1)

    def write(self, path, reach=0.8, floor=True):
        self.occlude(reach, floor=floor)
        made = {}
        for name, parts in self.nodes.items():
            if not parts:
                o = bpy.data.objects.new(name, None)
                bpy.context.scene.collection.objects.link(o)
            else:
                bpy.ops.object.select_all(action="DESELECT")
                for p in parts:
                    p.select_set(True)
                bpy.context.view_layer.objects.active = parts[0]
                if len(parts) > 1:
                    bpy.ops.object.join()
                o = parts[0]
                o.data.transform(Matrix.Translation(-self.pivots[name]))
            if o.data and self.keep < 1:
                mod = o.modifiers.new("DECIMATE", "DECIMATE")
                mod.ratio = self.keep
                dg = bpy.context.evaluated_depsgraph_get()
                light = bpy.data.meshes.new_from_object(o.evaluated_get(dg), depsgraph=dg)
                o.modifiers.clear()
                o.data = light
            o.name = name
            if o.data:
                o.data.name = name
            made[name] = o
        for name, o in made.items():
            parent = self.parents[name]
            o.location = self.pivots[name] - (self.pivots[parent] if parent else Vector())
            if parent:
                o.parent = made[parent]
        if self.keep < 1:
            path = path.replace(".glb", "-lite.glb")
        bpy.ops.export_scene.gltf(
            filepath=path,
            export_format="GLB",
            export_yup=True,
            export_apply=False,
            export_animations=False,
            export_vertex_color="ACTIVE",
            export_all_vertex_colors=False,
            export_draco_mesh_compression_enable=True,
            export_draco_mesh_compression_level=7,
            export_draco_position_quantization=14,
            export_draco_normal_quantization=10,
            export_draco_color_quantization=8,
        )
        total = sum(len(p.vertices) - 2 for o in made.values() if o.data for p in o.data.polygons)
        print(f"WROTE {path}: {len(made)} nodes, {total} triangles")
