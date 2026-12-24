# The rooms behind the windows of BLISS, baked to one atlas.
#
#   blender -b --factory-startup --python tools/bliss/rooms.py -- [--only meeting,inbox] [--samples 48]
#
# A room is a box 1.4 wide, 1 high and DEPTH deep, open towards the viewer. Each row of the
# atlas is one room: back, left, right, floor, ceiling, then four layers of what stands in it,
# nearest first. Walls are lit by, and shadowed by, things the camera is told not to see.
import math
import os
import random
import subprocess
import sys

import bpy
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "../../src/client/world/bliss/panes/rooms.webp")
TILE = 256
W, H = 1.4, 1.0
LAYERS = (0.22, 0.42, 0.62, 0.82)
ARGS = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
opt = lambda name, default: ARGS[ARGS.index(name) + 1] if name in ARGS else default
SAMPLES = int(opt("--samples", "48"))
WORK = opt("--work", "/tmp/bliss-rooms")
os.makedirs(WORK, exist_ok=True)

scene = bpy.context.scene
walls, things = [], []
mats = {}


def linear(hexed):
    c = [int(hexed[i : i + 2], 16) / 255 for i in (1, 3, 5)]
    return [x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c] + [1]


def mat(color, rough=0.45, glow=0.0, coat=0.0):
    key = (color, rough, glow, coat)
    if key in mats:
        return mats[key]
    m = bpy.data.materials.new(str(key))
    m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = linear(color)
    b.inputs["Roughness"].default_value = rough
    b.inputs["Coat Weight"].default_value = coat
    b.inputs["Emission Color"].default_value = linear(color)
    b.inputs["Emission Strength"].default_value = glow
    mats[key] = m
    return m


def keep(ob, material, wall=False):
    ob.data.materials.clear()
    ob.data.materials.append(material)
    (walls if wall else things).append(ob)
    return ob


def at(x, y, z):
    """Room space (x right, y up, z into the room, 0 to depth) to Blender."""
    return (x, z, y)


def box(x, y, z, w, h, d, material, bevel=0.012, rot=(0, 0, 0), wall=False):
    bpy.ops.mesh.primitive_cube_add(size=1, location=at(x, y, z), rotation=(rot[0], rot[2], rot[1]))
    ob = bpy.context.object
    ob.scale = (w, d, h)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    if bevel:
        mod = ob.modifiers.new("bevel", "BEVEL")
        mod.width, mod.segments = min(bevel, w / 2.2, h / 2.2, d / 2.2), 3
    return keep(ob, material, wall)


def ball(x, y, z, r, material, squash=(1, 1, 1)):
    bpy.ops.mesh.primitive_uv_sphere_add(radius=r, location=at(x, y, z), segments=32, ring_count=18)
    ob = bpy.context.object
    ob.scale = (squash[0], squash[2], squash[1])
    bpy.ops.object.shade_smooth()
    return keep(ob, material)


def rod(x, y, z, r, h, material, top=None, face=False, spin=0):
    bpy.ops.mesh.primitive_cone_add(radius1=r, radius2=r if top is None else top, depth=h, location=at(x, y, z), vertices=48, rotation=(math.pi / 2 if face else 0, spin, 0))
    ob = bpy.context.object
    mod = ob.modifiers.new("bevel", "BEVEL")
    mod.width, mod.segments, mod.limit_method = 0.006, 2, "ANGLE"
    return keep(ob, material)


def words(text, x, y, z, size, material, wall=False, align="CENTER", rot=(0, 0, 0)):
    bpy.ops.object.text_add(location=at(x, y, z), rotation=(math.pi / 2 + rot[0], rot[2], rot[1]))
    ob = bpy.context.object
    ob.data.body, ob.data.size, ob.data.align_x, ob.data.align_y, ob.data.extrude = text, size, align, "CENTER", 0.003
    ob.data.materials.append(material)
    (walls if wall else things).append(ob)
    return ob


def person(x, z, shirt, floor=0.0, size=1.0, skin="#caa58a", hair="#3a2c28"):
    """A peg doll: a head, shoulders and a shirt. Nobody in particular."""
    rod(x, floor + 0.13 * size, z, 0.085 * size, 0.26 * size, mat(shirt, 0.7), top=0.055 * size)
    ball(x, floor + 0.25 * size, z, 0.066 * size, mat(shirt, 0.7), (1.15, 0.6, 0.9))
    ball(x, floor + 0.36 * size, z, 0.062 * size, mat(skin, 0.55), (0.92, 1.08, 0.95))
    ball(x, floor + 0.385 * size, z + 0.012, 0.064 * size, mat(hair, 0.8), (0.97, 0.95, 0.95))


def shell(depth, back, side, floor, ceiling):
    t = 0.02
    box(0, H / 2, depth + t / 2, W + 0.1, H + 0.1, t, mat(back, 0.8), 0, wall=True)
    box(-W / 2 - t / 2, H / 2, depth / 2, t, H + 0.1, depth, mat(side, 0.8), 0, wall=True)
    box(W / 2 + t / 2, H / 2, depth / 2, t, H + 0.1, depth, mat(side, 0.8), 0, wall=True)
    box(0, -t / 2, depth / 2, W + 0.1, t, depth, mat(floor, 0.55), 0, wall=True)
    box(0, H + t / 2, depth / 2, W + 0.1, t, depth, mat(ceiling, 0.8), 0, wall=True)


def lamp(x, y, z, size, power, color="#ffffff", tilt=0.0):
    bpy.ops.object.light_add(type="AREA", location=at(x, y, z), rotation=(tilt, 0, 0))
    ob = bpy.context.object
    ob.data.shape, ob.data.size, ob.data.size_y, ob.data.energy, ob.data.color = "RECTANGLE", size[0], size[1], power, linear(color)[:3]


def tubes(depth, color="#f4fbff", glow=7.0, n=3):
    for i in range(n):
        box(0, H - 0.012, depth * (i + 0.5) / n, W * 0.62, 0.02, 0.05, mat(color, 0.4, glow), 0.004, wall=True)


def daylight(power=24.0):
    lamp(0, 0.72, -0.75, (1.6, 1.0), power, "#dcecff", tilt=math.pi / 2)


# ---------------------------------------------------------------- the rooms


def meeting(r, d):
    shell(d, "#c9b79a", "#b89f7e", "#6d4a35", "#efe8da")
    tubes(d, "#fff2d6", 5)
    box(0, 0.62, d - 0.02, 0.62, 0.36, 0.02, mat("#f7f9fc", 0.4, 0.5), 0.01, wall=True)
    for i, h in enumerate((0.08, 0.14, 0.11, 0.2, 0.25)):
        box(-0.2 + i * 0.1, 0.48 + h / 2, d - 0.035, 0.06, h, 0.01, mat(("#2459d6", "#3c9f38", "#ffd23e", "#2459d6", "#e2452a")[i], 0.4, 0.4), 0.004, wall=True)
    rod(0.52, 0.76, d - 0.02, 0.075, 0.02, mat("#f7f9fc"), face=True)
    box(0.52, 0.785, d - 0.04, 0.008, 0.05, 0.004, mat("#111111"), 0)
    box(0.537, 0.76, d - 0.04, 0.036, 0.008, 0.004, mat("#111111"), 0)
    shirts = ("#4e6fa8", "#8b8f98", "#a34a45", "#5d8a62", "#d6cfbf", "#54486f", "#357c8a", "#b39254")
    for i, z in enumerate(LAYERS):
        for s in (-1, 1):
            person(s * 0.43, z * d, shirts[(i * 2 + (s > 0)) % 8], 0.02, 1.55, ("#caa58a", "#8c5f45", "#e2bd9d", "#6b4632")[(i + (s > 0)) % 4], ("#3a2c28", "#1d1a1c", "#8b8580", "#74452a")[(i * 3 + (s > 0)) % 4])
        box(0, 0.27, z * d, 0.6, 0.04, d * 0.16, mat("#8a4f2c", 0.18, coat=1), 0.016)
        box(0, 0.12, z * d, 0.44, 0.24, d * 0.1, mat("#5f3520", 0.35), 0.01)
        rod(-0.17, 0.325, z * d, 0.03, 0.07, mat("#f3f3f3", 0.2))
        box(0.12, 0.345, z * d, 0.17, 0.11, 0.012, mat("#c9d2de", 0.25, coat=1), 0.008)


def envelope(x, y, z, s, rot, seal=True):
    box(x, y, z, 0.2 * s, 0.13 * s, 0.014, mat("#f6efe0", 0.7), 0.004, rot)
    if seal:
        c, sn = math.cos(rot[1]), math.sin(rot[1])
        for k in (-1, 1):
            box(x + k * 0.047 * s * math.cos(rot[2]), y + 0.028 * s, z - 0.011, 0.113 * s, 0.004, 0.003, mat("#b9ab8d"), 0, (rot[0], rot[1], rot[2] - k * 0.57))
        rod(x, y, z - 0.012, 0.017 * s, 0.008, mat("#c9352b", 0.25, coat=1), face=True)


def inbox(r, d):
    shell(d, "#3f7fd0", "#2f68bd", "#d9ccb0", "#8fbdf0")
    lamp(0, 0.97, d * 0.5, (1.2, d * 0.8), 7)
    for i, z in enumerate(LAYERS):
        top = 0.16 + 0.2 * i
        for k in range(26 + i * 16):
            x = r.uniform(-0.57, 0.57)
            lean = 0.18 * math.cos(x * 4 + i * 1.7)
            y = r.random() ** 1.25 * max(0.05, top + lean)
            envelope(x, y, z * d + r.uniform(-0.05, 0.05), r.uniform(0.85, 1.35), (r.uniform(-0.4, 0.4), r.uniform(-0.3, 0.3), r.uniform(-0.8, 0.8)))
        for k in range(4):
            envelope(r.uniform(-0.55, 0.55), r.uniform(top + 0.15, 0.95), z * d, r.uniform(0.8, 1.2), (0.2, 0.2, r.uniform(-1.4, 1.4)))


def charts(r, d):
    shell(d, "#f3f6fb", "#dfe7f3", "#e9eef6", "#ffffff")
    tubes(d, "#ffffff", 5)
    for y in np.linspace(0.12, 0.92, 9):
        box(0, y, d - 0.005, W, 0.004, 0.006, mat("#b9c8df"), 0, wall=True)
    for i in range(6):
        for s in (-1, 1):
            box(s * (W / 2 - 0.004), 0.1 + i * 0.16, d / 2, 0.006, 0.004, d, mat("#c2cfe4"), 0, wall=True)
    colors = ("#2459d6", "#3c9f38", "#ffd23e", "#7a4fd0", "#25a8c9", "#e2452a")
    for i, z in enumerate(LAYERS):
        for k in range(6):
            h = 0.1 + (0.12 + 0.17 * i) * (0.45 + 0.55 * abs(math.sin(k * 1.9 + i * 2.3)))
            box(-0.55 + k * 0.22, h / 2, z * d, 0.13, h, 0.12, mat(colors[(k + i) % 6], 0.12, 0.05, 1), 0.016)
    pts = [(-0.62, 0.42), (-0.4, 0.55), (-0.2, 0.48), (0.02, 0.66), (0.24, 0.6), (0.46, 0.8), (0.6, 0.93)]
    for (x0, y0), (x1, y1) in zip(pts, pts[1:]):
        rod((x0 + x1) / 2, (y0 + y1) / 2, d * 0.62, 0.012, math.hypot(x1 - x0, y1 - y0), mat("#e2452a", 0.2, 0.3), spin=math.atan2(x1 - x0, y1 - y0))
    for x, y in pts:
        ball(x, y, d * 0.62, 0.022, mat("#e2452a", 0.2, 0.3))


def mine(r, d):
    """A spreadsheet dug like a mine: every wall is cells, and it does not stop."""
    shell(d, "#0a2a22", "#eef4ee", "#f4f8f2", "#dfeae0")
    lamp(0, 0.5, 0.05, (1.2, 0.8), 6, "#ffffff", tilt=math.pi / 2)
    lamp(0, 0.97, d * 0.55, (0.8, 0.5), 4, "#fff6d8")
    line = mat("#7da58c")
    ink = mat("#22352c")
    for i in range(9):
        y = i / 8
        for s in (-1, 1):
            box(s * W / 2, y, d / 2, 0.008, 0.005, d, line, 0, wall=True)
    for i in range(8):
        x = -W / 2 + W * i / 7
        for y in (0, 1):
            box(x, y, d / 2, 0.006, 0.008, d, line, 0, wall=True)
    for j in range(9):
        z = d * j / 8
        for s in (-1, 1):
            box(s * W / 2, 0.5, z, 0.008, 1, 0.005, line, 0, wall=True)
            box(0, 0.5 + s / 2, z, W, 0.008, 0.005, line, 0, wall=True)
    tint = [mat(c, 0.6) for c in ("#cfe8c8", "#ffe98f", "#f4b8a8", "#bfe0f2")]
    for i in range(8):
        for j in range(8):
            for s in (-1, 1):
                y, z = (i + 0.5) / 8, d * (j + 0.5) / 8
                if r.random() < 0.24:
                    box(s * (W / 2 - 0.002), y, z, 0.004, 0.116, d / 8 - 0.008, r.choice(tint), 0, wall=True)
                if r.random() < 0.86:
                    words(r.choice(("0.00", "1,204", "#REF!", "88%", "-312", "TOTAL", "47,019", "n/a", "Q3", "=SUM")), s * (W / 2 - 0.006), y, z, 0.05, ink, True, rot=(0, -s * math.pi / 2, 0))
    for i in range(7):
        for j in range(8):
            x, z = -W / 2 + W * (i + 0.5) / 7, d * (j + 0.5) / 8
            for y, tilt in ((0.004, -math.pi / 2), (0.996, math.pi / 2)):
                if r.random() < 0.2:
                    box(x, y, z, W / 7 - 0.01, 0.004, d / 8 - 0.008, r.choice(tint), 0, wall=True)
                if r.random() < 0.8:
                    words(str(r.randrange(10, 99999)), x, y + (0.004 if y < 0.5 else -0.004), z, 0.05, ink, True, rot=(tilt, 0, 0))
    wood = mat("#8a5f36", 0.8)
    for z in LAYERS:
        for s in (-1, 1):
            box(s * 0.62, 0.45, z * d, 0.055, 0.9, 0.05, wood, 0.008)
        box(0, 0.905, z * d, 1.33, 0.06, 0.055, wood, 0.008)
        ball(0, 0.82, z * d, 0.03, mat("#ffe9b0", 0.3, 9))


def video(r, d):
    """A call with everyone in it, each in a cell of their own."""
    shell(d, "#3a5590", "#2f4a86", "#26396a", "#4b6bb0")
    lamp(0, 0.6, 0.02, (1.3, 0.8), 3.4, "#dfeaff", tilt=math.pi / 2)
    grounds = ("#6fa8dc", "#e9c46a", "#8bc48a", "#c58bd0", "#5fb8b0", "#d9848c", "#90a4c8", "#e4d6b8")
    for layer, z in enumerate(LAYERS[1:4]):
        n, rows = 4, 3
        for i in range(n):
            for j in range(rows):
                if (i + j) % 3 != layer:
                    continue
                x, y = -0.51 + i * 0.34, 0.19 + j * 0.31
                k = i * 7 + j * 3
                front = z * d
                box(x, y, front + 0.05, 0.31, 0.275, 0.05, mat("#0b1120", 0.3), 0.02)
                box(x, y, front + 0.018, 0.285, 0.25, 0.02, mat(grounds[k % 8], 0.6, 0.45), 0.014)
                skin, hair = ("#caa58a", "#8c5f45", "#e2bd9d", "#6b4632")[k % 4], ("#3a2c28", "#1d1a1c", "#8b8580", "#74452a")[(k // 2) % 4]
                ball(x, y - 0.12, front - 0.01, 0.1, mat(("#4e6fa8", "#8b8f98", "#a34a45", "#5d8a62")[k % 4], 0.7), (1, 0.7, 0.35))
                ball(x, y + 0.012, front - 0.02, 0.06, mat(skin, 0.5), (0.9, 1.08, 0.7))
                ball(x, y + 0.036, front - 0.008, 0.063, mat(hair, 0.8), (0.97, 0.95, 0.7))
    box(0, 0.045, LAYERS[0] * d, 0.44, 0.07, 0.03, mat("#28344e", 0.3), 0.03)
    for i, c in enumerate(("#d9e0ea", "#d9e0ea", "#d9e0ea", "#e2452a")):
        ball(-0.135 + i * 0.09, 0.045, LAYERS[0] * d - 0.02, 0.022, mat(c, 0.3, 0.6), (1, 1, 0.5))


def calendar(r, d):
    shell(d, "#efe9dc", "#e3dac8", "#a8794e", "#fbf8f0")
    lamp(0, 0.97, d * 0.5, (1.1, d * 0.8), 6.5, "#fff3dc")
    for i, z in enumerate(LAYERS):
        for k in range(3 + i):
            n = 3 + i
            x = (k - (n - 1) / 2) * (1.25 / n) + 0.05 * math.sin(i * 3 + k)
            y = 0.17 + 0.2 * i + 0.04 * math.sin(k * 2.3 + i)
            rot = (0, 0, 0.12 * math.sin(k * 5 + i))
            s = 0.92
            box(x, y, z * d, 0.25 * s, 0.28 * s, 0.03, mat("#fdfdf8", 0.7), 0.006, rot)
            box(x - 0.1 * s * math.sin(rot[2]), y + 0.11 * s, z * d - 0.012, 0.25 * s, 0.065 * s, 0.03, mat("#d33a2f", 0.3, coat=1), 0.006, rot)
            words(str(r.randrange(1, 31)), x, y - 0.035, z * d - 0.022, 0.18 * s, mat("#20242c"), rot=rot)


def chat(r, d):
    shell(d, "#a9dcef", "#8ccbe6", "#7fbfdf", "#d5f1fa")
    lamp(0, 0.97, d * 0.5, (1.2, d * 0.8), 7.5)
    colors = ("#ffffff", "#ffd23e", "#7ed957", "#4d8df0", "#ffffff", "#c9a6f2")
    for i, z in enumerate(LAYERS):
        n = 3 if i == 0 else 7
        for k in range(n):
            x = -0.52 + (k % 4) * 0.35 + r.uniform(-0.06, 0.06)
            y = (0.12 if i == 0 else 0.16 + 0.42 * (k // 4)) + 0.13 * (i % 2) + r.uniform(-0.05, 0.05)
            w, h = r.uniform(0.24, 0.36), r.uniform(0.13, 0.18)
            c = mat(colors[(k + i * 2) % 6], 0.12, 0.08, 1)
            box(x, y, z * d, w, h, 0.09, c, 0.055)
            rod(x + r.choice((-1, 1)) * w * 0.28, y - h * 0.55, z * d, 0.0, 0.07, c, top=0.035)
            for q in range(3):
                ball(x - 0.05 + q * 0.05, y, z * d - 0.047, 0.013, mat("#26344e", 0.4), (1, 1, 0.5))


def files(r, d):
    shell(d, "#8f9a86", "#7f8a78", "#57584a", "#c9cdbd")
    tubes(d, "#f3ffe9", 4.5)
    for i, z in enumerate(LAYERS):
        for s in (-1, 1):
            for k in range(4):
                y = 0.12 + k * 0.22
                box(s * 0.52, y, z * d, 0.3, 0.205, 0.14, mat("#a9b3a0", 0.35), 0.01)
                box(s * 0.52, y + 0.03, z * d - 0.075, 0.12, 0.05, 0.01, mat("#f5f1df"), 0.002)
                box(s * 0.52, y - 0.045, z * d - 0.082, 0.1, 0.018, 0.02, mat("#dfe4ea", 0.2), 0.005)
        for k in range(5 + i * 3):
            box(0.02 + 0.03 * math.sin(k * 2.1 + i), 0.02 + k * 0.034, z * d, 0.38, 0.026, 0.13, mat(("#e8c987", "#dcb768", "#f0d9a4")[k % 3], 0.7), 0.004, (0, 0.2 * math.sin(k * 1.7), 0.03 * math.sin(k * 3.1)))


def nested(r, d):
    """Windows, in a window."""
    shell(d, "#2b63d8", "#1e4fbe", "#1b46ac", "#3d7bea")
    lamp(0, 0.6, 0.02, (1.3, 0.8), 6, "#ffffff", tilt=math.pi / 2)
    for i, z in enumerate(LAYERS):
        for k in range((2, 3, 4, 5)[i]):
            n = (2, 3, 4, 5)[i]
            x = (k - (n - 1) / 2) * (1.3 / n)
            y = (0.2, 0.42, 0.6, 0.78)[i] + 0.07 * math.sin(k * 2.7 + i)
            w, h = 1.1 / n, 0.7 / (n * 0.72)
            h = min(h, 0.4)
            box(x, y, z * d, w, h, 0.035, mat("#d9e6fb", 0.2, coat=1), 0.012)
            box(x, y + h / 2 - 0.03, z * d - 0.012, w, 0.055, 0.04, mat("#1f56d8", 0.12, 0.1, 1), 0.012)
            box(x + w / 2 - 0.03, y + h / 2 - 0.03, z * d - 0.03, 0.036, 0.036, 0.02, mat("#e2452a", 0.15, 0.3, 1), 0.008)
            box(x, y - 0.025, z * d - 0.018, w - 0.03, h - 0.085, 0.01, mat(("#ffffff", "#fff6cf", "#d8f2d0", "#ffffff", "#f7d9d3")[(k + i) % 5], 0.5, 0.25), 0.004)
            for q in range(3):
                box(x - w * 0.06, y + h * 0.16 - q * h * 0.17, z * d - 0.025, w * (0.62 - 0.1 * q), 0.014, 0.004, mat("#8fa3c4"), 0)


def cubicles(r, d):
    shell(d, "#9fb3a8", "#93a79c", "#4f6a78", "#e9f3ea")
    tubes(d, "#eafff2", 6, 4)
    for i, z in enumerate(LAYERS):
        for s in (-1, 1):
            x = s * 0.4
            box(s * 0.66, 0.2, z * d, 0.03, 0.4, 0.17, mat("#7f94a6", 0.9), 0.006)
            box(x, 0.24, z * d + 0.07, 0.5, 0.42, 0.018, mat("#8fa5b8", 0.95), 0.008)
            box(x, 0.17, z * d, 0.48, 0.022, 0.13, mat("#d8cfbb", 0.5), 0.006)
            box(x - s * 0.04, 0.29, z * d + 0.01, 0.17, 0.14, 0.09, mat("#cfc7b2", 0.4), 0.018)
            box(x - s * 0.04, 0.293, z * d - 0.038, 0.13, 0.1, 0.008, mat("#8fd0ff", 0.2, 1.6), 0.006)
            box(x + s * 0.13, 0.32, z * d + 0.055, 0.07, 0.07, 0.004, mat("#ffe36b", 0.8, 0.1), 0, (0, 0, 0.12 * s))
        person((-1 if i % 2 else 1) * 0.36, z * d - 0.02, ("#8b8f98", "#4e6fa8", "#b39254", "#5d8a62")[i], 0.04, 0.72)


def hourglass(r, d):
    shell(d, "#6e63b8", "#5b51a4", "#3d3678", "#9d94dd")
    lamp(0.3, 0.97, d * 0.3, (0.9, 0.6), 8, "#fff0d0")
    for i, (z, x, s) in enumerate(((LAYERS[0], -0.5, 0.36), (LAYERS[1], 0.02, 0.84), (LAYERS[2], 0.46, 0.6), (LAYERS[3], -0.42, 0.78))):
        gold, sand = mat("#d9b45a", 0.2, coat=1), mat("#ffe3a0", 0.8, 0.15)
        for y in (0.03, 0.97):
            rod(x, y * s, z * d, 0.27 * s, 0.06 * s, gold)
        for k in (-1, 1):
            rod(x + k * 0.235 * s, 0.5 * s, z * d, 0.018 * s, 0.92 * s, gold)
        glass = mat("#cfe6ff", 0.08, 0.1, 1)
        rod(x, 0.27 * s, z * d, 0.2 * s, 0.42 * s, glass, top=0.03 * s)
        rod(x, 0.73 * s, z * d, 0.03 * s, 0.42 * s, glass, top=0.2 * s)
        rod(x, 0.13 * s, z * d - 0.03 * s, 0.185 * s, 0.17 * s, sand, top=0.04 * s)
        rod(x, 0.67 * s, z * d - 0.03 * s, 0.03 * s, 0.26 * s, sand, top=0.15 * s)


def updates(r, d):
    """Parcels that must be installed before anything else can happen."""
    shell(d, "#cfd9e8", "#b7c4d8", "#6b7687", "#eef3fa")
    tubes(d, "#ffffff", 5)
    for i, z in enumerate(LAYERS):
        y = 0
        for level in range(1 + i):
            for k in range(4 - (level + i) % 2):
                n = 4 - (level + i) % 2
                s = 0.2
                x = (k - (n - 1) / 2) * 0.32 + 0.03 * math.sin(k * 4 + level)
                turn = 0.18 * math.sin(k * 3 + level * 2 + i)
                box(x, y + s / 2, z * d, 0.27, s, 0.15, mat(("#c79a62", "#d8ad75", "#b98a52")[(k + level) % 3], 0.85), 0.006, (0, turn, 0))
                box(x, y + s / 2, z * d - 0.004, 0.04, s + 0.004, 0.155, mat("#3f86e8", 0.3), 0.004, (0, turn, 0))
            y += 0.2
        box(0, y + 0.06, z * d, 0.8, 0.07, 0.05, mat("#f6f8fb", 0.2, coat=1), 0.03)
        for q in range(2 + i):
            box(-0.34 + q * 0.085, y + 0.06, z * d - 0.03, 0.062, 0.042, 0.02, mat("#43c23a", 0.15, 0.5, 1), 0.008)


# The order is the one in rooms.ts.
ROOMS = [(meeting, 1.6), (inbox, 1.0), (charts, 1.2), (mine, 1.4), (video, 0.8), (calendar, 1.0), (chat, 1.2), (files, 1.8), (nested, 1.3), (cubicles, 2.2), (hourglass, 2.2), (updates, 1.4)]


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    global scene
    scene = bpy.context.scene
    walls.clear()
    things.clear()
    mats.clear()
    scene.render.engine = "CYCLES"
    prefs = bpy.context.preferences.addons["cycles"].preferences
    prefs.compute_device_type = "METAL"
    prefs.get_devices()
    for device in prefs.devices:
        device.use = device.type != "CPU"
    c = scene.cycles
    c.device, c.samples, c.use_denoising, c.max_bounces, c.film_exposure = "GPU", SAMPLES, True, 6, 1.0
    scene.render.resolution_x = scene.render.resolution_y = TILE
    scene.render.film_transparent = True
    scene.view_settings.view_transform = "Standard"
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    world = bpy.data.worlds.new("w")
    world.use_nodes = True
    world.node_tree.nodes["Background"].inputs[0].default_value = (0.55, 0.7, 1.0, 1)
    world.node_tree.nodes["Background"].inputs[1].default_value = 0.35
    scene.world = world


def shot(name, place, rotation, width, height, near, far):
    data = bpy.data.cameras.new(name)
    data.type, data.clip_start, data.clip_end = "ORTHO", near, far
    # A tile is square; the picture is stretched to it and unstretched where it is drawn.
    data.ortho_scale = max(width, height)
    scene.render.pixel_aspect_x, scene.render.pixel_aspect_y = (1, 1)
    long = max(width, height)
    scene.render.resolution_x, scene.render.resolution_y = max(8, round(TILE * width / long)), max(8, round(TILE * height / long))
    ob = bpy.data.objects.new(name, data)
    ob.location, ob.rotation_euler = place, rotation
    scene.collection.objects.link(ob)
    scene.camera = ob
    path = f"{WORK}/{name}.png"
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)
    return path


def bake(index, build, depth):
    reset()
    build(random.Random(index * 97 + 5), depth)
    daylight()
    up, half = math.pi / 2, math.pi / 2
    name = build.__name__
    paths = []
    for ob in things:
        ob.visible_camera = False
    paths.append(shot(f"{name}-back", at(0, H / 2, depth - 0.3), (up, 0, 0), W, H, 0.01, 1))
    paths.append(shot(f"{name}-left", at(-W / 2 + 0.3, H / 2, depth / 2), (up, 0, half), depth, H, 0.01, 1))
    paths.append(shot(f"{name}-right", at(W / 2 - 0.3, H / 2, depth / 2), (up, 0, -half), depth, H, 0.01, 1))
    paths.append(shot(f"{name}-floor", at(0, 0.3, depth / 2), (0, 0, 0), W, depth, 0.01, 1))
    paths.append(shot(f"{name}-ceiling", at(0, H - 0.3, depth / 2), (math.pi, 0, 0), W, depth, 0.01, 1))
    for ob in things:
        ob.visible_camera = True
    for ob in walls:
        ob.visible_camera = False
    edges = [-0.1, *[(a + b) / 2 * depth for a, b in zip(LAYERS, LAYERS[1:])], depth]
    for i in range(4):
        paths.append(shot(f"{name}-layer{i}", at(0, H / 2, -2), (up, 0, 0), W, H, 2 + edges[i], 2 + edges[i + 1]))
    return paths


def pixels(path):
    image = bpy.data.images.load(path)
    image.colorspace_settings.name = "Non-Color"
    w, h = image.size
    data = np.empty(w * h * 4, np.float32)
    image.pixels.foreach_get(data)
    bpy.data.images.remove(image)
    data = data.reshape(h, w, 4)
    # Bilinear to a square tile.
    ys, xs = (np.arange(TILE) + 0.5) * h / TILE - 0.5, (np.arange(TILE) + 0.5) * w / TILE - 0.5
    y0, x0 = np.clip(np.floor(ys).astype(int), 0, h - 1), np.clip(np.floor(xs).astype(int), 0, w - 1)
    y1, x1 = np.minimum(y0 + 1, h - 1), np.minimum(x0 + 1, w - 1)
    fy, fx = np.clip(ys - y0, 0, 1)[:, None, None], np.clip(xs - x0, 0, 1)[None, :, None]
    return (data[y0][:, x0] * (1 - fx) + data[y0][:, x1] * fx) * (1 - fy) + (data[y1][:, x0] * (1 - fx) + data[y1][:, x1] * fx) * fy


def main():
    only = opt("--only", "")
    chosen = [n for n in only.split(",") if n]
    for index, (build, depth) in enumerate(ROOMS):
        if not chosen or build.__name__ in chosen:
            bake(index, build, depth)
    atlas = np.zeros((TILE * len(ROOMS), TILE * 9, 4), np.float32)
    for index, (build, _) in enumerate(ROOMS):
        for i, part in enumerate(("back", "left", "right", "floor", "ceiling", "layer0", "layer1", "layer2", "layer3")):
            path = f"{WORK}/{build.__name__}-{part}.png"
            if os.path.exists(path):
                # Images are bottom row first; the atlas runs from the top.
                row = len(ROOMS) - 1 - index
                atlas[row * TILE : (row + 1) * TILE, i * TILE : (i + 1) * TILE] = pixels(path)
    image = bpy.data.images.new("atlas", TILE * 9, TILE * len(ROOMS), alpha=True)
    image.colorspace_settings.name = "Non-Color"
    image.alpha_mode = "STRAIGHT"
    image.pixels.foreach_set(atlas.ravel())
    image.filepath_raw, image.file_format = f"{WORK}/atlas.png", "PNG"
    image.save()
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    subprocess.run(["cwebp", "-quiet", "-q", "80", "-alpha_q", "80", "-m", "6", "-sharp_yuv", f"{WORK}/atlas.png", "-o", OUT], check=True)
    print("atlas", os.path.getsize(OUT))


main()
