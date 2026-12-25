"""Models the WHITEPILL verse 2 set pieces.

/Applications/Blender.app/Contents/MacOS/Blender --background --python tools/whitepill/abundance.py [-- [--lite] castle car school bed rack letters]

The bed and school appear only in the flight, so they always use the lite meshes.
Use the app's own binary: Homebrew's `blender` symlink can't find the bundled Python.
"""

import math
import os
import random
import sys

sys.path.insert(0, os.path.dirname(__file__))
from abundance_lib import Kit  # noqa: E402
from mathutils import Vector  # noqa: E402

OUT = os.path.join(os.path.dirname(__file__), "../../src/client/public/whitepill")
sin, cos, pi = math.sin, math.cos, math.pi


def clamp(x, a=0.0, b=1.0):
    return max(a, min(b, x))


def smooth(x, a, b):
    t = clamp((x - a) / (b - a))
    return t * t * (3 - 2 * t)


def glove(k, mat="White", grip=0.0):
    """A cartoon glove at the origin: wrist at 0, fingers toward -Y, thumb up. `grip` curls the fingers."""
    k.lathe([(0.052, 0), (0.066, 0.004), (0.07, 0.018), (0.066, 0.032), (0.05, 0.036)], (0, 0.005, 0), mat, 20, rot=(90, 0, 0))
    k.ball(0.075, (0, -0.095, 0), mat, 20, scale=(0.62, 1.05, 0.95))
    for i in range(3):
        z = 0.042 - i * 0.042
        a = Vector((0, -0.14, z))
        b = a + Vector((-0.02 * grip, -0.062, 0))
        c = b + Vector((-0.055 * grip, -0.05 * (1 - grip), 0))
        k.capsule(a, b, 0.026, mat, 12)
        k.capsule(b, c, 0.025, mat, 12, r2=0.022)
    k.capsule((0, -0.075, 0.05), (-0.02, -0.115, 0.108), 0.024, mat, 12)
    k.capsule((-0.02, -0.115, 0.108), (-0.03, -0.15, 0.12), 0.022, mat, 12)
    for i in range(3):
        k.capsule((0.045, -0.07, 0.028 - i * 0.028), (0.044, -0.11, 0.03 - i * 0.03), 0.0045, "Graphite", 6)


def castle():
    k = Kit()
    rng = random.Random(3)
    for n in range(3):
        k.node(f"Stone{n}", apart=True)
        k.box((0.97, 0.6, 0.47), (0, 0, 0), "Stone", 0.05, 1, jitter=0.022, seed=n + 1)
    # One filing-cabinet drawer unit, front at -Y, sides finished so it can be stacked into a tower.
    k.node("Drawer", apart=True)
    k.box((1.08, 1.08, 0.7), (0, 0.06, 0), "Enamel", 0.022, 1)
    k.box((1.0, 0.07, 0.6), (0, -0.5, 0), "Enamel", 0.022, 1)
    k.box((0.36, 0.02, 0.15), (0, -0.545, 0.13), "Brass", 0.008, 1)
    k.box((0.3, 0.02, 0.1), (0, -0.553, 0.13), "Paper", 0)
    k.tube([(-0.16, -0.53, -0.08), (-0.16, -0.6, -0.09), (-0.1, -0.615, -0.1), (0.1, -0.615, -0.1), (0.16, -0.6, -0.09), (0.16, -0.53, -0.08)], 0.023, "Brass", 5, smooth=False)
    # An open drawer full of folders.
    k.node("Open", apart=True)
    k.box((0.94, 0.62, 0.05), (0, -0.78, -0.25), "Steel", 0.01, 1)
    for x in (-0.46, 0.46):
        k.box((0.03, 0.62, 0.36), (x, -0.78, -0.08), "Steel", 0.008, 1)
    k.box((1.0, 0.07, 0.6), (0, -1.1, 0), "Enamel", 0.03, 3)
    k.box((0.36, 0.02, 0.15), (0, -1.145, 0.13), "Brass", 0.012, 2)
    k.tube([(-0.16, -1.13, -0.08), (-0.16, -1.2, -0.09), (0.16, -1.2, -0.09), (0.16, -1.13, -0.08)], 0.021, "Brass", 8)
    for i in range(7):
        c = ("Paper", "Seat", "Poppy", "Mint")[i % 4]
        k.box((0.84, 0.018, 0.5), (rng.uniform(-0.02, 0.02), -1.0 + i * 0.07, 0.03 + rng.uniform(-0.02, 0.07)), c, 0.005, 1, rot=(rng.uniform(-8, 8), 0, 0))
    # Battlements are rack servers.
    k.node("Rack", apart=True)
    k.box((0.96, 0.56, 1.0), (0, 0, 0), "Graphite", 0.03, 1)
    for u in range(4):
        z = -0.36 + u * 0.24
        k.box((0.88, 0.05, 0.205), (0, -0.28, z), "Black", 0.014, 1)
        for i in range(6):
            k.box((0.034, 0.02, 0.13), (-0.36 + i * 0.07, -0.305, z), "Graphite", 0)
        for x in (-0.43, 0.43):
            k.box((0.03, 0.05, 0.13), (x, -0.31, z), "Steel", 0)
    k.node("RackLeds", apart=True)
    for u in range(4):
        z = -0.36 + u * 0.24
        for i in range(6):
            k.box((0.03, 0.02, 0.03), (0.12 + i * 0.052, -0.306, z + 0.04), "Led", 0)
        k.box((0.27, 0.014, 0.022), (0.25, -0.306, z - 0.035), "Led", 0)
    # Roof tiles are index tabs.
    k.node("Tab", apart=True)
    outline = [(-0.29, 0.34), (-0.29, -0.2), (-0.2, -0.3), (0, -0.345), (0.2, -0.3), (0.29, -0.2), (0.29, 0.34)]
    k.prism(outline, 0.05, (0, 0, 0), "White", 0.012, 1)
    k.node("Pin", apart=True)
    k.lathe([(0.012, -0.5), (0.03, -0.2), (0.03, 0.02)], (0, 0, 0), "Steel", 10)
    k.lathe([(0.03, 0), (0.24, 0.02), (0.27, 0.06), (0.24, 0.1), (0.13, 0.15), (0.11, 0.3), (0.12, 0.42), (0.2, 0.5), (0.23, 0.55), (0.2, 0.6), (0.06, 0.63), (0.001, 0.632)], (0, 0, 0), "Gold", 24)
    k.node("Pencil", apart=True)
    k.lathe([(0.075, 0.0), (0.075, 5.0)], (0, 0, 0), "Pencil", 6, sharp=20)
    k.lathe([(0.079, -0.22), (0.086, -0.2), (0.079, -0.18), (0.086, -0.14), (0.079, -0.1), (0.086, -0.06), (0.079, -0.03), (0.08, 0.02)], (0, 0, 0), "Brass", 14)
    k.lathe([(0.04, -0.4), (0.066, -0.38), (0.072, -0.34), (0.072, -0.2)], (0, 0, 0), "Eraser", 14)
    k.lathe([(0.0752, 5.0), (0.03, 5.22)], (0, 0, 0), "Oak", 12)
    k.lathe([(0.03, 5.22), (0.003, 5.33)], (0, 0, 0), "Black", 12)
    k.node("Ruler", apart=True)
    k.box((3.0, 0.5, 0.06), (0, 0, 0), "Ruler", 0.012, 2)
    k.box((3.0, 0.035, 0.068), (0, -0.245, 0), "Brass", 0.006, 1)
    k.node("RulerTicks", apart=True)
    for i in range(49):
        h = 0.2 if i % 16 == 0 else 0.13 if i % 8 == 0 else 0.09 if i % 4 == 0 else 0.055
        k.box((0.012, h, 0.004), (-1.44 + i * 0.06, -0.225 + h / 2, 0.032), "Black", 0)
        k.box((0.012, 0.004, 0.022), (-1.44 + i * 0.06, -0.264, 0.012), "Black", 0)
    k.node("Crown", apart=True)
    segs = 48
    pts = 6

    def rim(u, v):
        a = 2 * pi * u
        spike = abs(((u * pts) % 1) - 0.5) * 2
        top = 0.13 + 0.14 * (1 - spike) ** 1.2
        r = 0.2 + 0.035 * v
        return (r * cos(a), r * sin(a), v * top)

    k.sheet(rim, segs, 3, "Gold", 0.018, closed_u=True)
    k.tube([(0.205 * cos(2 * pi * i / 24), 0.205 * sin(2 * pi * i / 24), 0.012) for i in range(24)], 0.02, "Gold", 6, closed=True, smooth=False)
    k.tube([(0.212 * cos(2 * pi * i / 24), 0.212 * sin(2 * pi * i / 24), 0.062) for i in range(24)], 0.011, "Gold", 4, closed=True, smooth=False)
    for i in range(pts):
        a = 2 * pi * (i + 0.5) / pts
        k.ball(0.027, (0.238 * cos(a), 0.238 * sin(a), 0.285), "White", 8)
        a = 2 * pi * i / pts
        k.ball(0.021, (0.215 * cos(a), 0.215 * sin(a), 0.036), "Red" if i % 2 else "Blue", 6)
    k.ball(0.185, (0, 0, 0.055), "Velvet", 16, scale=(1, 1, 0.6))
    # The gate: a Swingline-red stapler whose lower jaw is the bridge. Hinge at the wall.
    k.node("StaplerBase", (0, 0.2, 0.2), apart=True)
    k.box((2.3, 5.4, 0.24), (0, -2.4, 0.14), "Red", 0.1, 4)
    k.box((1.7, 5.0, 0.05), (0, -2.35, 0.28), "Black", 0.02, 2)
    for i in range(16):
        k.box((1.6, 0.035, 0.02), (0, -4.6 + i * 0.29, 0.31), "Rubber", 0.006, 1)
    k.box((1.0, 0.55, 0.07), (0, -4.72, 0.3), "Steel", 0.03, 3)
    for x in (-0.18, 0.18):
        k.box((0.24, 0.1, 0.02), (x, -4.72, 0.335), "Graphite", 0.008, 1)
    for y in (-0.2, -4.9):
        k.box((2.2, 0.5, 0.1), (0, y, 0.0), "Rubber", 0.04, 2)
    k.node("StaplerArm", (0, 0.2, 3.9), apart=True)
    outline = [(0.5, 3.6), (0.5, 4.2), (0.1, 4.55), (-0.8, 4.66), (-3.4, 4.46), (-4.75, 4.2), (-5.05, 4.0), (-5.05, 3.82), (-4.9, 3.78), (0, 3.66)]
    arm = k.prism([(x, z) for x, z in outline], 1.36, (0, 0, 0), "Red", 0.12, 4)
    arm.data.transform(k.at(rot=(0, 0, 90)))
    for x in (-0.6, 0.6):
        k.box((0.13, 5.0, 0.46), (x, -2.45, 3.62), "Red", 0.05, 2)
    for x in (-0.4, 0.4):
        k.box((0.05, 4.75, 0.5), (x, -2.4, 3.5), "Steel", 0.015, 1)
    k.box((0.86, 0.1, 0.62), (0, -4.8, 3.52), "Steel", 0.03, 2)
    for i in range(30):
        y = -4.62 + i * 0.105
        k.box((0.68, 0.085, 0.06), (0, y, 3.5), "Brass", 0.012, 1)
        for x in (-0.31, 0.31):
            k.box((0.06, 0.085, 0.3), (x, y, 3.36), "Brass", 0)
    k.box((0.66, 0.4, 0.34), (0, -1.2, 3.46), "Steel", 0.04, 2)
    k.lathe([(0.1 + 0.03 * (i % 2), i * 0.055) for i in range(16)], (0, -1.05, 3.46), "Steel", 10, rot=(-90, 0, 0))
    k.cyl(0.24, 1.7, (-0.85, 0.12, 3.95), "Steel", 24, rot=(0, 90, 0), bevel=0.05)
    for x in (-0.87, 0.87):
        k.cyl(0.15, 0.05, (x - 0.025, 0.12, 3.95), "Brass", 16, rot=(0, 90, 0), bevel=0.02)
    # Arch in voussoirs with a paperclip portcullis behind it.
    k.node("Arch")
    n = 11
    for i in range(n):
        a = pi * (i + 0.5) / n
        big = 1.18 if i == n // 2 else 1.0
        k.box((0.62 * big, 1.0 * big, 0.47), (1.62 * cos(a), 0.0, 2.35 + 1.62 * sin(a)), "Stone", 0.05, 2, rot=(0, -math.degrees(a), 0), jitter=0.015, seed=i)
    for z in range(5):
        for x in (-1.62, 1.62):
            k.box((0.62 + 0.1 * (z % 2), 1.0, 0.45), (x, 0, 0.24 + z * 0.47), "Stone", 0.05, 2, jitter=0.015, seed=z + int(x * 10))
    k.node("Portcullis", (0, 0.2, 0), apart=True)
    for i in range(6):
        for j in range(4):
            x, z = -1.1 + i * 0.44, 0.45 + j * 0.86
            w, h = 0.13, 0.42
            clip = [(x - w, 0.2, z + h * 0.5), (x - w, 0.2, z - h), (x, 0.2, z - h - 0.11), (x + w, 0.2, z - h), (x + w, 0.2, z + h), (x + 0.02, 0.2, z + h + 0.1), (x - w * 0.55, 0.23, z + h), (x - w * 0.55, 0.23, z - h * 0.6), (x + 0.02, 0.23, z - h * 0.75), (x + w * 0.5, 0.23, z - h * 0.6), (x + w * 0.5, 0.23, z + h * 0.45)]
            k.tube(clip, 0.024, "Steel", 5, smooth=False)
    k.node("Window")
    for i in range(7):
        a = pi * (i + 0.5) / 7
        k.box((0.24, 0.34, 0.24), (0.46 * cos(a), 0, 0.62 + 0.46 * sin(a)), "Stone", 0.03, 1, rot=(0, -math.degrees(a), 0))
    for z in range(3):
        for x in (-0.46, 0.46):
            k.box((0.24, 0.34, 0.29), (x, 0, -0.14 + z * 0.3), "Stone", 0.03, 1)
    k.box((1.3, 0.44, 0.16), (0, -0.03, -0.38), "Stone", 0.03, 2)
    k.node("Pane")
    k.prism([(-0.36, -0.3), (0.36, -0.3)] + [(0.36 * cos(pi * i / 12), 0.62 + 0.36 * sin(pi * i / 12)) for i in range(13)], 0.04, (0, 0.08, 0), "Lamp", 0)
    k.box((0.05, 0.05, 1.3), (0, 0.03, 0.34), "Walnut", 0.01, 1)
    k.box((0.72, 0.05, 0.05), (0, 0.03, 0.45), "Walnut", 0.01, 1)
    # Water-cooler bottle, upside down, for the two inner turrets.
    k.node("Cooler", apart=True)
    k.lathe([(0.2, -0.55), (0.24, -0.5), (0.26, -0.3), (0.5, -0.12), (0.93, 0.1), (1.0, 0.25), (1.0, 0.7), (0.94, 0.76), (0.94, 0.84), (1.0, 0.9), (1.0, 1.4), (0.94, 1.46), (0.94, 1.54), (1.0, 1.6), (1.0, 2.05), (0.9, 2.22), (0.6, 2.3), (0.001, 2.27)], (0, 0, 0), "Water", 32, sharp=0)
    k.node("CoolerTap", apart=True)
    k.cyl(1.12, 0.3, (0, 0, -0.42), "White", 32, bevel=0.06)
    k.box((0.24, 0.3, 0.2), (-0.34, -1.12, -0.32), "Blue", 0.05, 3)
    k.box((0.24, 0.3, 0.2), (0.34, -1.12, -0.32), "Red", 0.05, 3)
    # Mop-bucket scale details: mug planters and a binder clip that holds each flag.
    k.node("Clip", apart=True)
    k.prism([(-0.3, 0), (0.3, 0), (0.07, 0.36), (-0.07, 0.36)], 0.5, (0, 0, 0), "Black", 0.03, 2)
    for y in (-0.12, 0.12):
        k.tube([(-0.16, y * 0.3, 0.3), (-0.17, y, 0.62), (0, y * 1.2, 0.74), (0.17, y, 0.62), (0.16, y * 0.3, 0.3)], 0.022, "Steel", 6)
    k.node("Mug", apart=True)
    k.lathe([(0.3, 0), (0.36, 0.02), (0.38, 0.1), (0.38, 0.78), (0.35, 0.8), (0.33, 0.78), (0.33, 0.6), (0.001, 0.6)], (0, 0, 0), "White", 28)
    k.tube([(0.36, 0, 0.62), (0.56, 0, 0.6), (0.6, 0, 0.4), (0.52, 0, 0.22), (0.36, 0, 0.18)], 0.045, "White", 10)
    for i in range(26):
        a, r = rng.uniform(0, 2 * pi), rng.uniform(0, 0.3)
        k.ball(rng.uniform(0.1, 0.17), (r * cos(a), r * sin(a), 0.72 + rng.uniform(0, 0.28)), "Leaf", 8)
    for i in range(7):
        a, r = rng.uniform(0, 2 * pi), rng.uniform(0.12, 0.34)
        k.ball(0.07, (r * cos(a), r * sin(a), 1.0 + rng.uniform(0, 0.12)), "Poppy", 8, scale=(1, 1, 0.7))
    k.write(os.path.join(OUT, "abundance-castle.glb"), reach=0.5, floor=False)


# --- car ---------------------------------------------------------------


def shell(length, width, low, belt, top, power, taper_front=0.0, n_u=72, n_v=40, high_only=False):
    """A rounded pod: superellipse sections along Y."""

    def f(u, v):
        t = -1 + 2 * u
        t = sin(t * pi / 2)
        e = max(1e-3, 1 - abs(t) ** 3.4) ** (1 / 2.6)
        a = 2 * pi * v if not high_only else pi * v
        c, s = cos(a), sin(a)
        p = 2 / power
        x = math.copysign(abs(c) ** p, c) * width * e * (1 - taper_front * max(0, -t) * 0.5)
        mid = belt
        if s >= 0:
            z = mid + abs(s) ** p * (top - mid) * e
        else:
            z = mid - abs(s) ** p * (mid - low) * (0.35 + 0.65 * e)
        return (x, t * length, z)

    return f


def wheel(k, r=0.3, w=0.2):
    k.lathe([(r * 0.62, -w * 0.5), (r * 0.94, -w * 0.5), (r, -w * 0.36), (r, w * 0.36), (r * 0.94, w * 0.5), (r * 0.62, w * 0.5)], (0, 0, 0), "Rubber", 36, rot=(0, 90, 0), sharp=30)
    for side in (-1, 1):
        k.lathe([(0.001, 0.09), (0.045, 0.09), (0.05, 0.075), (0.07, 0.07), (r * 0.52, 0.045), (r * 0.6, 0.075), (r * 0.66, 0.08), (r * 0.67, 0.04)], (side * w * 0.17, 0, 0), "White", 36, rot=(0, 90 * side, 0), sharp=30)
        for i in range(5):
            a = 2 * pi * i / 5
            k.cyl(0.034, 0.012, (side * (w * 0.17 + 0.058), 0.115 * cos(a), 0.115 * sin(a)), "Gold", 12, rot=(0, 90 * side, 0), bevel=0.004)


def car():
    k = Kit()
    length, width = 1.62, 0.84
    k.node("Body")
    body = k.sheet(shell(length, width, 0.2, 0.72, 0.98, 4.2, 0.12), 80, 48, "Lacquer")
    k.node("Tools")
    cabin = k.sheet(shell(1.22, 0.7, 0.38, 0.8, 1.7, 4.5), 48, 32, "Cream")
    cabin.data.transform(k.at(loc=(0, 0.1, 0)))
    tools = [cabin]
    axles = (-0.98, 1.0)
    for y in axles:
        tools.append(k.cyl(0.375, 2.4, (-1.2, y, 0.3), "Black", 40, rot=(0, 90, 0), bevel=0))
    # Close the lofted ends before cutting so the solver sees a solid.
    import bmesh

    for o in (body, cabin):
        bm = bmesh.new()
        bm.from_mesh(o.data)
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.004)
        edge = [e for e in bm.edges if e.is_boundary]
        if edge:
            bmesh.ops.holes_fill(bm, edges=edge)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bm.to_mesh(o.data)
        bm.free()
    k.cut(body, tools)
    del k.nodes["Tools"], k.pivots["Tools"], k.parents["Tools"]
    k.current = "Body"
    for y in axles:
        for side in (-1, 1):
            arc = [(side * 0.705, y + 0.385 * cos(a), 0.3 + 0.385 * sin(a)) for a in [pi * i / 14 for i in range(-1, 16)]]
            k.tube(arc, 0.026, "Graphite", 8, smooth=False)
    k.box((1.34, 2.5, 0.08), (0, 0.08, 0.3), "Graphite", 0.03, 2)
    # Belt trim, a gold line that catches the sun.
    belt = shell(length + 0.012, width + 0.012, 0.2, 0.72, 0.98, 4.2, 0.12)
    k.tube([belt(i / 40, 0.0) for i in range(9, 37)], 0.011, "Gold", 6, smooth=False)
    k.tube([belt(i / 40, 0.5) for i in range(9, 37)], 0.011, "Gold", 6, smooth=False)
    # Face: round eyes and a mouth-shaped light bar.
    for side in (-1, 1):
        k.lathe([(0.001, 0.0), (0.12, 0.0), (0.15, 0.02), (0.155, 0.06), (0.14, 0.085), (0.125, 0.07)], (side * 0.44, -1.47, 0.7), "Steel", 28, rot=(82, 0, side * 20))
        k.lathe([(0.122, 0.05), (0.1, 0.085), (0.05, 0.102), (0.001, 0.106)], (side * 0.44, -1.47, 0.7), "Lamp", 28, rot=(82, 0, side * 20), sharp=0)
        k.box((0.2, 0.05, 0.09), (side * 0.5, 1.53, 0.72), "Brake", 0.03, 3, rot=(0, 0, side * 24))
    smile = [(0.3 * s, -1.625 + 0.05 * s * s, 0.5 + 0.055 * s * s) for s in [i / 6 - 1 for i in range(13)]]
    k.tube(smile, 0.02, "Graphite", 8, smooth=False)
    k.box((0.36, 0.02, 0.11), (0, 1.625, 0.55), "Paper", 0.01, 2)
    # Cabin: one long cream bench, a dash, a wheel nobody holds.
    k.node("Cabin")
    k.box((1.24, 0.62, 0.2), (0, 0.5, 0.47), "Seat", 0.08, 4)
    for i in range(6):
        k.box((0.2, 0.17, 0.62), (-0.52 + i * 0.208, 0.9, 0.82), "Seat", 0.07, 4, rot=(-16, 0, 0))
    for i in range(6):
        k.box((0.2, 0.56, 0.1), (-0.52 + i * 0.208, 0.48, 0.58), "Seat", 0.045, 3)
    for side in (-1, 1):
        k.box((0.36, 0.13, 0.2), (side * 0.32, 1.02, 1.22), "Cream", 0.06, 4, rot=(-16, 0, 0))
        for x in (-0.07, 0.07):
            k.cyl(0.012, 0.12, (side * 0.32 + x, 1.0, 1.06), "Steel", 8, bevel=0.002)
    dash = [(-0.7, 0.62), (-0.92, 0.62), (-1.05, 0.82), (-1.0, 0.95), (-0.86, 0.97), (-0.74, 0.9)]
    d = k.prism(dash, 1.3, (0, 0, 0), "Cream", 0.045, 4)
    d.data.transform(k.at(rot=(0, 0, 90)))
    k.box((1.16, 0.03, 0.035), (0, -0.728, 0.73), "Oak", 0.012, 2)
    k.cyl(0.07, 0.05, (0.33, -0.78, 0.95), "Steel", 24, bevel=0.012, rot=(24, 0, 0))
    # A little potted poppy on the dash.
    k.cyl(0.045, 0.075, (0.0, -0.87, 0.965), "Poppy", 16, bevel=0.01, r2=0.055)
    for i in range(5):
        a = i * 1.26
        k.ball(0.028, (0.03 * cos(a), -0.87 + 0.03 * sin(a), 1.06), "Leaf", 8)
    k.ball(0.03, (0, -0.87, 1.11), "Red", 10)
    k.node("Steering", (0.33, -0.62, 0.95), apart=True)
    ring = [(0.33 + 0.2 * cos(a), -0.62 - 0.2 * sin(a) * sin(0.42), 0.95 + 0.2 * sin(a) * cos(0.42)) for a in [2 * pi * i / 40 for i in range(40)]]
    k.tube(ring, 0.022, "Black", 10, closed=True, smooth=False)
    k.ball(0.055, (0.33, -0.625, 0.95), "White", 16, scale=(1, 0.5, 1))
    for a in (0.0, 2.2, 4.08):
        a -= pi / 2
        k.capsule((0.33, -0.62, 0.95), (0.33 + 0.19 * cos(a), -0.62 - 0.19 * sin(a) * sin(0.42), 0.95 + 0.19 * sin(a) * cos(0.42)), 0.014, "Steel", 8)
    k.node("Glovebox", (-0.33, -0.715, 0.68), apart=True)
    k.box((0.5, 0.035, 0.17), (-0.33, -0.722, 0.77), "Lacquer", 0.025, 3, rot=(0, 0, 0))
    k.box((0.12, 0.03, 0.025), (-0.33, -0.7, 0.83), "Gold", 0.01, 2)
    # Hand that lives in the glove compartment. Reaches along +Y (back, toward the passenger).
    k.node("Glove", (-0.33, -0.82, 0.78), apart=True)
    before = set(k.nodes["Glove"])
    glove(k)
    for o in set(k.nodes["Glove"]) - before:
        o.data.transform(k.at(loc=(-0.33, -0.82, 0.78), rot=(0, 0, 180), scale=1.3))
    k.node("GloveArm", (-0.33, -0.82, 0.78), apart=True)
    k.lathe([(0.04 + 0.016 * (i % 2), i / 24) for i in range(25)], (-0.33, -0.82, 0.78), "Lacquer", 16, rot=(-90, 0, 0), sharp=0)
    # Glass canopy with white rails.
    k.node("Canopy")
    dome = shell(1.3, 0.735, 0.7, 0.9, 1.62, 3.0, 0.1, high_only=True)
    top = k.sheet(lambda u, v: Vector(dome(0.02 + 0.96 * u, v)) + Vector((0, 0.08, 0)), 56, 30, "Glass")
    top.data.materials[0].use_backface_culling = False
    k.node("Rails")
    for v in (0.0, 1.0):
        k.tube([Vector(dome(0.02 + 0.96 * i / 40, v)) + Vector((0, 0.08, 0)) for i in range(41)], 0.026, "White", 8, smooth=False)
    for u, r in ((0.275, 0.024), (0.8, 0.03)):
        k.tube([Vector(dome(u, i / 30)) + Vector((0, 0.08, 0)) for i in range(31)], r, "White", 8, smooth=False)
    k.lathe([(0.12, 0), (0.12, 0.05), (0.1, 0.075), (0.001, 0.08)], (0, 0.36, 1.6), "White", 24)
    k.lathe([(0.122, 0.02), (0.126, 0.028), (0.126, 0.04), (0.122, 0.048)], (0, 0.36, 1.6), "Gold", 24)
    for name, x, y in (("WheelFL", -0.61, axles[0]), ("WheelFR", 0.61, axles[0]), ("WheelBL", -0.62, axles[1]), ("WheelBR", 0.62, axles[1])):
        k.node(name, (x, y, 0.3), apart=True)
        before = set(k.nodes[name])
        wheel(k)
        for o in set(k.nodes[name]) - before:
            o.data.transform(k.at(loc=(x, y, 0.3)))
    # The guardians: same family, one third the size, drawn twenty at a time.
    k.node("Guard", apart=True)
    k.sheet(shell(0.95, 0.56, 0.16, 0.5, 0.72, 4.0, 0.12, 32, 22), 34, 22, "White")
    k.sheet(shell(0.66, 0.48, 0.5, 0.62, 1.02, 3.0, 0.1, high_only=True), 26, 14, "Face")
    for side in (-1, 1):
        k.lathe([(0.1, 0.0), (0.1, 0.05), (0.06, 0.075), (0.001, 0.08)], (side * 0.3, -0.87, 0.5), "Lamp", 16, rot=(84, 0, side * 22), sharp=0)
        k.box((0.18, 0.04, 0.06), (side * 0.3, 0.9, 0.52), "Brake", 0.02, 2, rot=(0, 0, side * 22))
        for y in (-0.56, 0.56):
            k.lathe([(0.12, -0.07), (0.2, -0.07), (0.215, -0.05), (0.215, 0.05), (0.2, 0.07), (0.12, 0.07)], (side * 0.5, y, 0.21), "Rubber", 20, rot=(0, 90, 0))
            k.lathe([(0.13, 0), (0.12, 0.03), (0.001, 0.04)], (side * 0.545, y, 0.21), "White", 16, rot=(0, 90 * side, 0))
    # A shield on each roof, since they are what keeps you safe.
    shield = [(0, -0.17), (0.12, -0.06), (0.14, 0.12), (0, 0.16), (-0.14, 0.12), (-0.12, -0.06)]
    k.prism(shield, 0.05, (0, 0.1, 1.19), "Gold", 0.016, 2)
    k.cyl(0.02, 0.1, (0, 0.1, 0.98), "Steel", 8)
    k.write(os.path.join(OUT, "abundance-car.glb"), reach=0.6)


# --- schoolhouse -------------------------------------------------------


def school():
    k = Kit()
    rng = random.Random(5)
    w, d, h = 5.0, 3.8, 2.7
    t = 0.14
    planks = 13
    ph = h / planks

    def wall(length, center, along, holes=(), flip=1):
        """Lapped clapboards with openings [(from, to, bottom, top)] measured along the wall."""
        for i in range(planks):
            z0 = i * ph
            spans = [(-length / 2, length / 2)]
            for a, b, lo, hi in holes:
                if z0 + ph * 0.5 > lo and z0 + ph * 0.5 < hi:
                    spans = [s for p, q in spans for s in ((p, min(q, a)), (max(p, b), q)) if s[1] - s[0] > 0.02]
            for p, q in spans:
                mid = (p + q) / 2
                loc = (center[0] + mid, center[1], z0 + ph / 2 + 0.2) if along == "x" else (center[0], center[1] + mid, z0 + ph / 2 + 0.2)
                size = (q - p, 0.055, ph * 1.16) if along == "x" else (0.055, q - p, ph * 1.16)
                lean = (5 * flip, 0, 0) if along == "x" else (0, 5 * flip, 0)
                k.box(size, loc, "Poppy", 0.012, 1, rot=lean)

    k.node("House")
    # Stone footing, oak floor, inner plaster.
    k.box((w + 0.3, d + 0.3, 0.22), (0, 0, 0.09), "Stone", 0.05, 3)
    for i in range(15):
        k.box((w / 15 - 0.012, d - 0.1, 0.05), (-w / 2 + (i + 0.5) * w / 15, 0, 0.21), "Oak", 0.008, 1)
    k.box((w - 0.1, 0.08, h), (0, d / 2 - 0.1, h / 2 + 0.2), "Cream", 0.01, 1)
    window = [(-0.75, 0.75, 0.95, 2.05)]
    for x in (-1, 1):
        for a, b, lo, hi in ((-d / 2, -0.75, 0, h), (0.75, d / 2, 0, h), (-0.75, 0.75, 0, 0.95), (-0.75, 0.75, 2.05, h)):
            k.box((0.06, b - a, hi - lo), (x * (w / 2 - 0.1), (a + b) / 2, (lo + hi) / 2 + 0.2), "Cream", 0.006, 1)
        wall(d, (x * w / 2, 0), "y", window, flip=x)
        for y in (-0.75, 0, 0.75):
            k.box((0.22, 0.08, 1.2), (x * w / 2, y, 1.7), "White", 0.015, 2)
        for z in (1.13, 1.7, 2.27):
            k.box((0.24 if z != 1.7 else 0.12, 1.66, 0.09 if z != 1.7 else 0.05), (x * w / 2, 0, z), "White", 0.015, 2)
        for y in (-1, 1):
            k.box((0.16, 0.16, h + 0.1), (x * (w / 2 + 0.01), y * (d / 2 + 0.01), h / 2 + 0.22), "White", 0.02, 2)
    wall(w, (0, d / 2), "x", flip=-1)
    # Gable roof in cedar shingles, open to the front.
    rise, over = 1.75, 0.32
    half = w / 2 + over
    slope = math.hypot(half, rise)
    ang = math.degrees(math.atan2(rise, half))
    top = h + 0.2 + rise
    for x in (-1, 1):
        cx, cz = x * half / 2, top - rise / 2
        k.box((slope, d + 0.55, 0.07), (cx, 0, cz - 0.02), "Oak", 0.012, 1, rot=(0, x * ang, 0))
        rows = 11
        for r in range(rows):
            f = (r + 0.5) / rows
            px, pz = x * half * (1 - f), top - rise * (1 - f)
            n = 13
            for i in range(n):
                y = -(d + 0.6) / 2 + (i + 0.5 + 0.25 * (r % 2)) * (d + 0.6) / (n + 0.25)
                shade = "Blue"
                k.box((slope / rows * 1.55, (d + 0.6) / n - 0.018, 0.045), (px + x * 0.03, y, pz + 0.05 + rng.uniform(0, 0.008)), shade, 0.012, 1, rot=(rng.uniform(-1, 1), x * (ang - 5), 0))
    k.box((0.2, d + 0.66, 0.1), (0, 0, top + 0.07), "White", 0.03, 2)
    # Gables. The front one carries the sign board.
    for y in (d / 2, -d / 2):
        front = y < 0
        for i in range(8):
            z = i * rise / 8
            half_w = (w / 2) * (1 - (i + 0.35) / 8)
            if half_w > 0.12:
                k.box((half_w * 2, 0.055, rise / 8 * 1.2), (0, y, h + 0.2 + z + rise / 16), "Poppy", 0.01, 1, rot=((-5 if not front else 5), 0, 0))
        if front:
            for x in (-1, 1):
                k.box((slope + 0.04, 0.1, 0.17), (x * half / 2, y - 0.26, top - rise / 2 - 0.05), "White", 0.02, 2, rot=(0, x * ang, 0))
            k.box((w + 0.1, 0.13, 0.15), (0, y, h + 0.2), "White", 0.02, 2)
    # Bell cupola.
    for x in (-1, 1):
        for y in (-1, 1):
            k.box((0.1, 0.1, 0.72), (x * 0.33, -0.7 + y * 0.33, top + 0.52), "White", 0.015, 2)
    k.box((0.92, 0.92, 0.34), (0, -0.7, top + 0.06), "White", 0.03, 2)
    k.box((0.92, 0.92, 0.09), (0, -0.7, top + 0.9), "White", 0.02, 2)
    k.lathe([(0.66, 0), (0.62, 0.03), (0.3, 0.42), (0.05, 0.74), (0.001, 0.76)], (0, -0.7, top + 0.94), "Blue", 4, rot=(0, 0, 45), sharp=20)
    k.ball(0.075, (0, -0.7, top + 1.74), "Gold", 14)
    k.node("Bell", (0, -0.7, top + 0.86), apart=True)
    k.lathe([(0.001, 0.46), (0.06, 0.45), (0.12, 0.38), (0.14, 0.2), (0.19, 0.08), (0.235, 0.02), (0.235, 0), (0.2, 0.01), (0.12, 0.2), (0.001, 0.36)], (0, -0.7, top + 0.38), "Brass", 24)
    k.ball(0.05, (0, -0.7, top + 0.4), "Brass", 10)
    # The facade opens like a book: half a wall and half a door on each hinge.
    for side, name in ((-1, "FrontL"), (1, "FrontR")):
        k.node(name, (side * w / 2, -d / 2, 0), apart=True)
        holes = [(-0.62, 0.62, -1, 2.05), (-2.05, -1.05, 0.95, 2.05), (1.05, 2.05, 0.95, 2.05)]
        for i in range(planks):
            z0 = i * ph
            a, b = (-w / 2, 0) if side < 0 else (0, w / 2)
            spans = [(a, b)]
            for p, q, lo, hi in holes:
                if lo < z0 + ph * 0.5 < hi:
                    spans = [s for m, n in spans for s in ((m, min(n, p)), (max(m, q), n)) if s[1] - s[0] > 0.02]
            for m, n in spans:
                k.box((n - m, 0.055, ph * 1.16), ((m + n) / 2, -d / 2, z0 + ph / 2 + 0.2), "Poppy", 0.012, 1, rot=(5, 0, 0))
        cx = side * 1.55
        for x in (-0.5, 0, 0.5):
            k.box((0.08 if x else 0.05, 0.16, 1.2), (cx + x, -d / 2, 1.7), "White", 0.015, 2)
        for z in (1.13, 1.7, 2.27):
            k.box((1.16, 0.18 if z != 1.7 else 0.08, 0.09 if z != 1.7 else 0.05), (cx, -d / 2, z), "White", 0.015, 2)
        k.box((0.6, 0.07, 1.98), (side * 0.31, -d / 2 + 0.01, 1.22), "Blue", 0.02, 2)
        for z in (0.75, 1.55):
            k.box((0.4, 0.04, 0.6), (side * 0.31, -d / 2 - 0.035, z), "Blue", 0.03, 2)
        k.ball(0.04, (side * 0.09, -d / 2 - 0.08, 1.15), "Gold", 12)
        k.box((0.1, 0.17, 2.12), (side * 0.67, -d / 2, 1.26), "White", 0.015, 2)
        k.box((0.72, 0.17, 0.12), (side * 0.36, -d / 2, 2.34), "White", 0.015, 2)
    # Classroom.
    k.node("Room")
    back = d / 2 - 0.16
    k.box((3.3, 0.07, 1.62), (0, back, 1.75), "Oak", 0.03, 3)
    k.box((3.2, 0.12, 0.05), (0, back - 0.06, 0.95), "Oak", 0.012, 2)
    for i, c in enumerate(("White", "Poppy", "Blue", "White")):
        k.cyl(0.016, 0.11, (-1.2 + i * 0.2, back - 0.09, 0.985), c, 8, rot=(0, 90, 0), bevel=0.003)
    k.box((0.2, 0.07, 0.06), (1.1, back - 0.07, 1.0), "Walnut", 0.012, 2)
    # Teacher's desk with an apple and a stack of books, globe on the other side.
    k.box((1.3, 0.62, 0.06), (1.45, 0.75, 0.86), "Walnut", 0.018, 2)
    for x in (0.92, 1.98):
        k.box((0.3, 0.54, 0.6), (x, 0.75, 0.53), "Walnut", 0.018, 2)
        for z in (0.36, 0.56, 0.75):
            k.box((0.25, 0.03, 0.17), (x, 0.475, z), "Oak", 0.01, 1)
            k.ball(0.018, (x, 0.45, z), "Brass", 8)
    for i, c in enumerate(("Blue", "Mint", "Red", "Seat")):
        k.box((0.34, 0.25, 0.055), (1.85 + rng.uniform(-0.02, 0.02), 0.8, 0.92 + i * 0.058), c, 0.012, 2, rot=(0, 0, rng.uniform(-14, 14)))
        k.box((0.325, 0.245, 0.04), (1.862, 0.795, 0.92 + i * 0.058), "Paper", 0.004, 1, rot=(0, 0, rng.uniform(-4, 4)))
    k.lathe([(0.001, 0.0), (0.04, 0.0), (0.075, 0.035), (0.08, 0.08), (0.05, 0.12), (0.012, 0.108), (0.001, 0.1)], (1.2, 0.62, 0.89), "Red", 16, sharp=0)
    k.capsule((1.2, 0.62, 0.99), (1.215, 0.62, 1.04), 0.007, "Walnut", 6)
    k.lathe([(0.14, 0), (0.15, 0.015), (0.05, 0.05), (0.02, 0.1), (0.02, 0.18)], (-1.95, 1.2, 0.9), "Brass", 20)
    k.box((0.62, 0.5, 0.66), (-1.95, 1.2, 0.56), "Walnut", 0.02, 2)
    for z in (0.42, 0.72):
        k.box((0.5, 0.02, 0.24), (-1.95, 0.95, z), "Oak", 0.012, 2)
    k.tube([(-1.95 + 0.235 * cos(a), 1.2, 1.3 + 0.235 * sin(a)) for a in [-pi * 0.62 + pi * 1.24 * i / 16 for i in range(17)]], 0.012, "Brass", 8, smooth=False)
    # The pupil's desk.
    k.box((0.8, 0.5, 0.045), (-0.95, -0.35, 0.72), "Oak", 0.018, 3, rot=(7, 0, 0))
    for x in (-1.28, -0.62):
        for y in (-0.55, -0.15):
            k.capsule((x, y, 0.25), (x * 0.98 - 0.02, y, 0.68), 0.02, "Graphite", 10)
    # Pot plant and a rug.
    k.lathe([(0.001, 0), (0.15, 0), (0.2, 0.32), (0.21, 0.34), (0.18, 0.34), (0.17, 0.28), (0.001, 0.28)], (2.1, -1.2, 0.24), "Stone", 24)
    for i in range(9):
        a = i * 2.4
        lean = 0.12 + 0.02 * i
        k.tube([(2.1, -1.2, 0.5), (2.1 + lean * cos(a), -1.2 + lean * sin(a), 0.85), (2.1 + 2.3 * lean * cos(a), -1.2 + 2.3 * lean * sin(a), 0.95 - 0.02 * i)], 0.04, "Leaf", 5, taper=lambda t: 0.25 + sin(pi * t) * 0.9)
    k.lathe([(0.001, 0.0), (1.2, 0.0), (1.22, 0.012), (1.2, 0.022), (0.001, 0.022)], (-0.4, -0.2, 0.235), "Seat", 40, scale=(1.25, 0.9, 1))
    k.lathe([(0.8, 0.024), (0.8, 0.03), (0.98, 0.03), (0.98, 0.024)], (-0.4, -0.2, 0.235), "Red", 40, scale=(1.25, 0.9, 1))
    k.node("Globe", (-1.95, 1.2, 1.3), apart=True)
    k.ball(0.2, (-1.95, 1.2, 1.3), "White", 32)
    k.node("Slate")
    k.raw([(-1.55, back - 0.045, 1.02), (1.55, back - 0.045, 1.02), (1.55, back - 0.045, 2.48), (-1.55, back - 0.045, 2.48)], [(0, 1, 2, 3)], "Board", uv=[(0, 0), (1, 0), (1, 1), (0, 1)])
    # Graduation, and a pair of very calm sunglasses.
    k.node("Mortar", apart=True)
    k.lathe([(0.2, 0), (0.21, 0.01), (0.2, 0.11), (0.001, 0.13)], (0, 0, 0), "Blue", 24)
    k.box((0.56, 0.56, 0.028), (0, 0, 0.14), "Blue", 0.01, 2, rot=(0, 0, 45))
    k.ball(0.022, (0, 0, 0.16), "Gold", 8)
    k.tube([(0, 0, 0.165), (0.16, -0.1, 0.165), (0.29, -0.2, 0.14), (0.3, -0.21, 0.0)], 0.01, "Gold", 6)
    k.lathe([(0.012, 0), (0.03, -0.1), (0.001, -0.105)], (0.3, -0.21, 0.01), "Gold", 10)
    k.node("Shades", apart=True)
    for x in (-1, 1):
        k.prism([(x * 0.025, 0.04), (x * 0.18, 0.05), (x * 0.185, -0.02), (x * 0.15, -0.065), (x * 0.07, -0.065), (x * 0.03, -0.025)][:: x], 0.03, (0, 0, 0), "Black", 0.011, 3)
        k.capsule((x * 0.185, 0.0, 0.035), (x * 0.2, 0.2, 0.03), 0.011, "Black", 8)
    k.box((0.09, 0.03, 0.026), (0, 0, 0.033), "Black", 0.008, 2)
    k.write(os.path.join(OUT, "abundance-school.glb"), reach=0.7)


# --- bed ---------------------------------------------------------------


def bed():
    k = Kit()
    W, L = 1.3, 1.45
    top = 0.92
    k.node("Frame")
    post = [(0.095, 0.0), (0.12, 0.02), (0.12, 0.08), (0.075, 0.13), (0.11, 0.2), (0.115, 0.3), (0.085, 0.38), (0.085, 0.42), (0.11, 0.46), (0.11, 0.72), (0.085, 0.78), (0.06, 0.82), (0.095, 0.95), (0.105, 1.1), (0.08, 1.3), (0.05, 1.55), (0.075, 1.6), (0.055, 1.65), (0.048, 2.1), (0.045, 2.5), (0.075, 2.56), (0.05, 2.62), (0.05, 2.75)]
    for x in (-1, 1):
        for y in (-1, 1):
            loc = (x * (W + 0.06), y * (L + 0.06), 0)
            k.lathe(post, loc, "Walnut", 24, sharp=40)
            k.lathe([(0.062, 0), (0.09, 0.02), (0.062, 0.05)], (loc[0], loc[1], 1.52), "Gold", 20)
            k.lathe([(0.05, 0), (0.09, 0.03), (0.05, 0.06), (0.04, 0.1), (0.105, 0.17), (0.125, 0.25), (0.1, 0.33), (0.045, 0.39), (0.03, 0.44), (0.001, 0.52)], (loc[0], loc[1], 2.98), "Gold", 20, sharp=50)
            for s in (-1, 1):
                k.ball(0.05, (loc[0], loc[1] + s * 0.085, 0.6), "Gold", 10, scale=(1, 0.3, 1))
    for x in (-1, 1):
        k.box((0.1, 2 * L, 0.3), (x * (W + 0.04), 0, 0.58), "Walnut", 0.03, 3)
        k.box((0.02, 2 * L - 0.2, 0.04), (x * (W + 0.095), 0, 0.58), "Gold", 0.008, 2)
    k.box((2 * W, 0.1, 0.34), (0, -L - 0.04, 0.6), "Walnut", 0.03, 3)
    # Footboard carving: a white pill in a laurel.
    k.capsule((-0.2, -L - 0.12, 0.6), (0.2, -L - 0.12, 0.6), 0.085, "White", 24)
    for s in (-1, 1):
        for i in range(8):
            a = 0.25 + i * 0.2
            k.ball(0.055, (s * (0.34 + 0.055 * i), -L - 0.1, 0.6 + 0.06 * sin(i * 0.9)), "Gold", 8, scale=(1.1, 0.35, 0.45), rot=(0, s * 35 * (1 if i % 2 else -1), 0))
    # Headboard: arched, buttoned velvet in a gold frame.
    def arch(u):
        return 1.72 + 0.34 * cos((u - 0.5) * pi) ** 1.5

    y0 = L + 0.02

    def velvet(u, v):
        x = (u - 0.5) * 2 * (W - 0.09)
        z = 0.8 + v * (arch(u) - 0.88)
        a, b = (x / 0.36 + z / 0.36), (x / 0.36 - z / 0.36)
        puff = abs(sin(pi * a)) ** 0.5 * abs(sin(pi * b)) ** 0.5
        edge = min(1, 12 * min(u, 1 - u, v + 0.05, 1 - v))
        return (x, y0 - 0.05 - 0.075 * puff * edge, z)

    k.sheet(velvet, 81, 49, "Velvet")
    k.box((2 * W, 0.08, 1.1), (0, y0 + 0.05, 1.2), "Walnut", 0.02, 2)
    frame = [(-W + 0.06, y0 - 0.03, 0.8), (-W + 0.06, y0 - 0.03, 1.66)] + [((i / 16 - 0.5) * 2 * (W - 0.06), y0 - 0.03, arch(i / 16)) for i in range(17)] + [(W - 0.06, y0 - 0.03, 1.66), (W - 0.06, y0 - 0.03, 0.8)]
    k.tube(frame, 0.045, "Gold", 10, smooth=False)
    k.capsule((-0.12, y0 - 0.06, 2.16), (0.12, y0 - 0.06, 2.16), 0.075, "White", 20)
    for i in range(-6, 7):
        for j in range(1, 8):
            x, z = (i * 0.18), 0.8 + j * 0.18
            a, b = round(x / 0.36 + z / 0.36, 3), round(x / 0.36 - z / 0.36, 3)
            if abs(a - round(a)) < 0.02 and abs(b - round(b)) < 0.02 and z < arch(x / (2 * W) + 0.5) - 0.16 and abs(x) < W - 0.2 and z > 0.95:
                k.ball(0.022, (x, y0 - 0.055, z), "Gold", 8)
    # Canopy: rails, pleated roof, scalloped valance, tied drapes.
    for x in (-1, 1):
        k.box((0.12, 2 * L + 0.24, 0.13), (x * (W + 0.06), 0, 2.86), "Walnut", 0.03, 3)
        k.box((2 * W + 0.24, 0.12, 0.13), (0, x * (L + 0.06), 2.86), "Walnut", 0.03, 3)
        k.box((0.03, 2 * L + 0.2, 0.035), (x * (W + 0.125), 0, 2.9), "Gold", 0.01, 2)
        k.box((2 * W + 0.2, 0.03, 0.035), (0, x * (L + 0.125), 2.9), "Gold", 0.01, 2)
    k.node("Drapes")

    def roof(u, v):
        x, y = (u - 0.5) * 2, (v - 0.5) * 2
        r = max(abs(x), abs(y))
        a = math.atan2(y, x)
        return (x * (W + 0.04), y * (L + 0.04), 2.92 + 0.42 * (1 - r) ** 0.8 + 0.018 * sin(a * 40) * r)

    k.sheet(roof, 45, 45, "Drape")

    def valance(span, scallops):
        def f(u, v):
            s = u * scallops
            drop = 0.2 + 0.17 * abs(sin(pi * s)) ** 0.7
            fold = 0.022 * sin(u * scallops * 14) * (0.3 + v)
            return ((u - 0.5) * 2 * span, fold, 2.86 - v * drop)

        return f

    for y, span, n, rot in ((-L - 0.14, W + 0.12, 5, 0), (0, L + 0.12, 5, 1), (0, L + 0.12, 5, -1)):
        o = k.sheet(valance(span, n), 111, 9, "Drape", 0.012)
        o.data.transform(k.at(loc=(rot * (W + 0.14), y if not rot else 0, 0), rot=(0, 0, 90 * rot)))
        for i in range(n + 1):
            x = (i / n - 0.5) * 2 * span
            tassel = k.lathe([(0.02, 0.0), (0.034, -0.03), (0.02, -0.06), (0.03, -0.08), (0.042, -0.2), (0.001, -0.2)][::-1], (x, -0.03, 2.66), "Gold", 10)
            tassel.data.transform(k.at(loc=(rot * (W + 0.14), y if not rot else 0, 0), rot=(0, 0, 90 * rot)))
    for x in (-1, 1):
        for y in (-1, 1):
            cx, cy = x * (W - 0.02), y * (L - 0.05)

            def drape(u, v, x=x, y=y):
                z = 2.84 - v * 2.76
                tie = math.exp(-(((z - 1.36) / 0.32) ** 2))
                low = smooth(-z, -1.3, -0.95)
                spread = 0.2 - 0.03 * low
                r = spread * (1 - 0.6 * tie)
                a = 2 * pi * u
                fold = 1 + 0.17 * sin(a * 11 + 0.6 * z) * (1 - 0.55 * tie)
                return (x * (W + 0.03 + 0.17 * low) + r * fold * cos(a), y * (L + 0.05 + 0.1 * low) - y * 0.12 * (1 - tie) + r * fold * sin(a) * 1.15, z)

            k.sheet(drape, 88, 22, "Drape", closed_u=True)
            ring = [(x * (W + 0.05) - x * 0.02 + 0.105 * cos(a), y * (L + 0.05) + 0.12 * sin(a), 1.36 + 0.02 * sin(a)) for a in [2 * pi * i / 20 for i in range(20)]]
            k.tube(ring, 0.028, "Gold", 8, closed=True, smooth=False)
    k.node("Bedding")
    k.box((2 * W - 0.04, 2 * L - 0.04, 0.42), (0, 0, 0.7), "Linen", 0.1, 5)

    def pillow(cx, cy, cz, sx, sy, sz, rot, mat="Linen"):
        def f(u, v):
            a, b = 2 * pi * u, pi * (v - 0.5)
            c = max(cos(b), 0) ** 0.42
            sq = 1 / max(abs(cos(a)) ** 5 + abs(sin(a)) ** 5, 1e-6) ** 0.2
            corner = abs(sin(2 * a)) ** 2
            thick = (1 - 0.6 * corner * c) * (1 + 0.04 * sin(a * 11) * c)
            return (sx * c * sq * cos(a) * (1 - 0.05 * (1 - corner)), sy * c * sq * sin(a) * (1 - 0.08 * (1 - corner)), sz * sin(b) * thick)

        o = k.sheet(f, 60, 21, mat, closed_u=True)
        o.data.transform(k.at(loc=(cx, cy, cz), rot=rot))

    pillow(-0.58, 1.02, 1.06, 0.56, 0.38, 0.2, (16, 0, 3))
    pillow(0.6, 1.04, 1.06, 0.56, 0.38, 0.19, (18, 0, -4))
    pillow(0.02, 1.22, 1.2, 0.36, 0.28, 0.13, (44, 0, 2), "Velvet")
    k.node("Quilt", apart=True)
    # Sleeper lies along Y on the -X side; the quilt knows about the hill they make.

    def cover(u, v):
        reach = W + 0.42
        s = (u - 0.5) * 2 * reach
        y = -L - 0.02 + v * (L + 0.02 + 0.66)
        flat = W - 0.06
        over = max(0.0, abs(s) - flat)
        side = 1 if s >= 0 else -1
        bend = min(over, 0.16)
        x = side * (min(abs(s), flat) + 0.16 * sin(bend / 0.16 * pi / 2) * (1 if over else 0) + 0.02)
        drop = max(0.0, over - 0.05)
        z = top + 0.03 - drop - 0.05 * smooth(over, 0, 0.1)
        x += side * (0.045 * sin(y * 9.5) * smooth(over, 0.05, 0.4) + 0.05 * smooth(over, 0.1, 0.4))
        lie = 1 - smooth(over, 0, 0.12)
        body = math.exp(-(((s + 0.58) / 0.27) ** 2))
        length_ = 0.26 * smooth(y, -0.95, -0.7) + 0.05 * smooth(y, -0.1, 0.35) - 0.07 * math.exp(-(((y + 0.55) / 0.2) ** 2))
        z += lie * body * length_
        puff = abs(sin(pi * (s + y) / 0.3)) ** 0.55 * abs(sin(pi * (s - y) / 0.3)) ** 0.55
        z += lie * 0.036 * puff
        x += (1 - lie) * side * 0.034 * puff
        z -= 0.5 * smooth(-y, L - 0.06, L + 0.05) * 0.12
        return (x, y, z)

    k.sheet(cover, 111, 81, "Quilt", 0.016)

    def fold(u, v):
        s = (u - 0.5) * 2 * (W + 0.3)
        a = v * pi * 1.15 - 0.35
        body = math.exp(-(((s + 0.58) / 0.27) ** 2))
        over = max(0.0, abs(s) - W + 0.04)
        side = 1 if s >= 0 else -1
        y = 0.68 - 0.2 * (1 - cos(a)) * 0.9 + 0.012 * sin(s * 13)
        return (side * min(abs(s), W + 0.06), y, top + 0.05 + 0.055 * sin(a) + 0.29 * body - 1.0 * over + 0.008 * sin(s * 21))

    k.sheet(fold, 101, 13, "Linen", 0.014)
    # A nightcap for the droid asleep in it, flopping over the pillow. Its brim is the origin.
    k.node("Nightcap", apart=True)
    path = [Vector(p) for p in ((0, 0, 0.0), (0.01, 0, 0.09), (0.06, 0.02, 0.2), (0.17, 0.03, 0.27), (0.3, 0.02, 0.24), (0.38, 0, 0.13))]
    radii = [0.205, 0.185, 0.135, 0.085, 0.05, 0.028]
    rings, around = 40, 28
    verts, cap_faces = [], []
    for j in range(rings + 1):
        f = j / rings * (len(path) - 1)
        i = min(int(f), len(path) - 2)
        t = f - i
        before_, after = path[max(i - 1, 0)], path[min(i + 2, len(path) - 1)]
        c = 0.5 * ((2 * path[i]) + (path[i + 1] - before_) * t + (2 * before_ - 5 * path[i] + 4 * path[i + 1] - after) * t * t + (3 * path[i] - before_ - 3 * path[i + 1] + after) * t**3)
        heading = (path[i + 1] - path[i]).lerp(after - path[i + 1], t * 0.5).normalized()
        side = Vector((0, 1, 0))
        out = side.cross(heading).normalized()
        r = radii[i] + (radii[i + 1] - radii[i]) * t
        for q in range(around):
            a = 2 * pi * q / around
            crease = 1 + 0.035 * sin(a * 5 + j * 0.5) * smooth(j, 4, 14)
            verts.append(c + (out * cos(a) + side * sin(a) * 0.9) * r * crease)
    for stripe, paint in ((0, "Blue"), (1, "White")):
        cap_faces = [(j * around + q, j * around + (q + 1) % around, (j + 1) * around + (q + 1) % around, (j + 1) * around + q) for j in range(rings) for q in range(around) if (j // 4) % 2 == stripe]
        k.raw(verts, cap_faces, paint, sharp=0)
    k.tube([(0.208 * cos(a), 0.187 * sin(a), 0.0) for a in [2 * pi * i / 28 for i in range(28)]], 0.036, "Linen", 10, closed=True, smooth=False)
    k.ball(0.055, path[-1], "Linen", 14)
    # Bedside: table, lamp, water with a lemon slice, slippers.
    k.node("Bedside")
    bx, by = 1.85, 0.85
    k.lathe([(0.3, 0), (0.31, 0.02), (0.3, 0.04), (0.04, 0.05)], (bx, by, 0.72), "Walnut", 32)
    k.lathe([(0.2, 0), (0.21, 0.02), (0.06, 0.06), (0.035, 0.12), (0.06, 0.3), (0.03, 0.5), (0.05, 0.7), (0.05, 0.72)], (bx, by, 0), "Walnut", 24)
    k.lathe([(0.08, 0), (0.085, 0.015), (0.03, 0.04), (0.055, 0.14), (0.02, 0.24), (0.015, 0.3)], (bx + 0.05, by + 0.08, 0.77), "Gold", 20)
    k.lathe([(0.16, 0), (0.09, 0.2), (0.088, 0.2), (0.155, 0)], (bx + 0.05, by + 0.08, 1.0), "Lamp", 28)
    k.lathe([(0.034, 0), (0.04, 0.005), (0.044, 0.13), (0.04, 0.13), (0.036, 0.01)], (bx - 0.12, by - 0.12, 0.765), "Glass", 20)
    k.cyl(0.036, 0.09, (bx - 0.12, by - 0.12, 0.775), "Water", 18, bevel=0.002)
    for x in (-0.13, 0.13):
        k.ball(0.11, (bx - 0.35 + x, -0.25, 0.05), "Red", 16, scale=(0.75, 1.5, 0.5))
        k.ball(0.075, (bx - 0.35 + x, -0.2, 0.08), "Linen", 12, scale=(0.8, 1.2, 0.5))
    k.write(os.path.join(OUT, "abundance-bed.glb"), reach=0.7)


# --- the computer and its nine-to-five ---------------------------------


def rack():
    k = Kit()
    w, d = 0.82, 0.62
    base = 0.32
    h = 1.72
    k.node("Body", (0, 0, 0), apart=True)
    for x in (-1, 1):
        for y in (-1, 1):
            k.box((0.075, 0.075, h), (x * (w / 2 - 0.035), y * (d / 2 - 0.035), base + h / 2), "Graphite", 0.018, 3)
        k.box((0.02, d - 0.12, h - 0.1), (x * (w / 2 - 0.02), 0, base + h / 2), "Black", 0.006, 1)
        for i in range(9):
            k.box((0.012, d - 0.24, 0.035), (x * (w / 2 - 0.006), 0, base + 0.25 + i * 0.075), "Graphite", 0.005, 1)
    k.box((w + 0.03, d + 0.03, 0.09), (0, 0, base + 0.02), "Graphite", 0.03, 3)
    k.box((w + 0.03, d + 0.03, 0.1), (0, 0, base + h), "Graphite", 0.035, 3)
    k.box((w - 0.08, d - 0.08, h - 0.08), (0, 0.02, base + h / 2), "Black", 0.01, 1)
    unit = 0.112
    front = -d / 2 + 0.035
    for i in range(9):
        z = base + 0.14 + i * unit
        k.box((w - 0.16, 0.05, unit - 0.014), (0, front, z), "Black" if i % 3 else "Graphite", 0.012, 2)
        for x in (-1, 1):
            k.cyl(0.011, 0.01, (x * (w / 2 - 0.1), front - 0.022, z), "Steel", 10, rot=(90, 0, 0), bevel=0.003)
            k.tube([(x * (w / 2 - 0.135), front - 0.02, z - 0.03), (x * (w / 2 - 0.135), front - 0.05, z - 0.026), (x * (w / 2 - 0.135), front - 0.05, z + 0.026), (x * (w / 2 - 0.135), front - 0.02, z + 0.03)], 0.0075, "Steel", 6)
        if i % 3 == 0:
            for j in range(4):
                k.box((0.085, 0.02, 0.07), (-0.2 + j * 0.095, front - 0.024, z), "Graphite", 0.008, 2)
                k.box((0.05, 0.01, 0.009), (-0.2 + j * 0.095, front - 0.036, z - 0.018), "Steel", 0.003, 1)
        else:
            for j in range(12):
                k.box((0.014, 0.012, 0.062), (-0.22 + j * 0.027, front - 0.025, z), "Graphite", 0.005, 1)
    # The face is a display unit that tilts a little proud of the frame.
    k.box((w - 0.1, 0.1, 0.44), (0, front - 0.02, base + h - 0.33), "White", 0.05, 4)
    k.box((w - 0.18, 0.03, 0.35), (0, front - 0.068, base + h - 0.33), "Brass", 0.035, 4)
    k.cyl(0.012, 0.13, (0.24, 0, base + h + 0.04), "Steel", 10)
    k.ball(0.038, (0.24, 0, base + h + 0.2), "Poppy", 16)
    # Shirt collar and tie.
    neck = base + h - 0.6
    for x in (-1, 1):
        k.prism([(0, 0.02), (x * 0.19, 0.075), (x * 0.21, 0.005), (x * 0.09, -0.1)][:: x], 0.03, (0, front - 0.06, neck + 0.03), "Paper", 0.01, 2, rot=(6, 0, 0))
    k.node("Tie", (0, front - 0.07, neck + 0.03), apart=True)
    k.prism([(-0.055, 0.035), (0.055, 0.035), (0.036, -0.055), (-0.036, -0.055)], 0.055, (0, front - 0.085, neck + 0.02), "Red", 0.014, 3)

    def tie(u, v):
        half = 0.034 + 0.052 * smooth(v, 0.0, 0.82)
        z = neck - 0.035 - v * 0.62
        point = 0.085 * (1 - abs(u - 0.5) * 2) * smooth(v, 0.8, 1.0)
        return ((u - 0.5) * 2 * half, front - 0.085 - 0.014 * cos((u - 0.5) * pi) - 0.012 * sin(v * 5), z - point)

    k.sheet(tie, 13, 28, "Red", 0.014)
    for i in range(4):
        v = 0.2 + i * 0.19
        half = 0.034 + 0.052 * smooth(v, 0.0, 0.82)
        z = neck - 0.035 - v * 0.62
        k.tube([(half * s, front - 0.098 - 0.014 * cos(s * pi / 2) - 0.012 * sin(v * 5), z + 0.045 * s) for s in (-0.96, -0.5, 0, 0.5, 0.96)], 0.0075, "Gold", 6, smooth=False)
    k.box((0.16, 0.012, 0.018), (0, front - 0.112, neck - 0.33), "Gold", 0.005, 2)
    k.node("Leds", apart=True)
    for i in range(9):
        z = base + 0.14 + i * unit
        for j in range(5 if i % 3 else 3):
            k.box((0.017, 0.012, 0.017), (0.16 + j * 0.03, front - 0.026, z + 0.018), "Led", 0.004, 1)
        if i % 3:
            k.box((0.13, 0.008, 0.01), (0.215, front - 0.026, z - 0.022), "Led", 0.003, 1)
    k.node("Face", apart=True)
    fz = base + h - 0.33
    k.raw([(-0.3, front - 0.0845, fz - 0.155), (0.3, front - 0.0845, fz - 0.155), (0.3, front - 0.0845, fz + 0.155), (-0.3, front - 0.0845, fz + 0.155)], [(0, 1, 2, 3)], "Face", uv=[(0, 0), (1, 0), (1, 1), (0, 1)])
    # Stubby legs in good shoes.
    for side, name in ((-1, "LegL"), (1, "LegR")):
        x = side * 0.2
        k.node(name, (x, 0, base), apart=True)
        k.lathe([(0.05 + 0.007 * (i % 2), i * 0.022) for i in range(12)], (x, 0, 0.07), "Graphite", 14)
        k.ball(0.105, (x, -0.06, 0.055), "Black", 20, scale=(0.78, 1.45, 0.62))
        k.box((0.165, 0.31, 0.03), (x, -0.06, 0.015), "Walnut", 0.012, 2)
        k.cyl(0.066, 0.04, (x, 0, 0.09), "White", 16, bevel=0.012)
    # Arms: upper hangs from the shoulder, forearm from the elbow, glove on the wrist.
    for side, s in ((-1, "L"), (1, "R")):
        sx, sz = side * (w / 2 + 0.035), base + h - 0.62
        k.node(f"Arm{s}", (sx, 0, sz), apart=True)
        k.ball(0.062, (sx, 0, sz), "Steel", 18)
        k.lathe([(0.036 + 0.007 * (i % 2), -0.03 - i * 0.02) for i in range(18)][::-1], (sx, 0, sz), "Graphite", 14)
        k.node(f"Fore{s}", (sx, 0, sz - 0.4), parent=f"Arm{s}", apart=True)
        k.ball(0.05, (sx, 0, sz - 0.4), "Steel", 16)
        k.lathe([(0.034 + 0.006 * (i % 2), -0.02 - i * 0.019) for i in range(16)][::-1], (sx, 0, sz - 0.4), "Graphite", 14)
        before = set(k.nodes[f"Fore{s}"])
        glove(k, "White", 0.9)
        for o in set(k.nodes[f"Fore{s}"]) - before:
            o.data.transform(k.at(loc=(sx, 0, sz - 0.4 - 0.31), rot=(90, 0, 0)))
    k.node("Card", apart=True)
    k.box((0.16, 0.006, 0.34), (0, 0, 0.09), "Brass", 0.0028, 2)
    # A brass time clock on an oak pedestal, big enough to be a monument.
    k.node("Clock")
    cx = 0
    k.box((0.86, 0.5, 0.12), (cx, 0, 0.06), "Walnut", 0.03, 3)
    k.box((0.7, 0.38, 0.86), (cx, 0.02, 0.55), "Walnut", 0.025, 3)
    for x in (-0.17, 0.17):
        k.box((0.27, 0.03, 0.62), (cx + x, -0.175, 0.55), "Oak", 0.02, 3)
    k.box((0.8, 0.46, 0.06), (cx, 0.0, 1.0), "Walnut", 0.022, 3)
    k.box((0.7, 0.38, 0.92), (cx, 0.02, 1.48), "Brass", 0.07, 5)
    k.box((0.52, 0.04, 0.2), (cx, -0.185, 1.18), "Graphite", 0.02, 3)
    k.box((0.24, 0.05, 0.03), (cx, -0.2, 1.24), "Black", 0.008, 2)
    k.box((0.3, 0.09, 0.02), (cx, -0.225, 1.2), "Brass", 0.008, 2)
    k.box((0.3, 0.02, 0.055), (cx, -0.2, 1.12), "Paper", 0.008, 2)
    k.lathe([(0.32, 0), (0.335, 0.02), (0.335, 0.07), (0.305, 0.1), (0.28, 0.09), (0.275, 0.05), (0.001, 0.05)], (cx, -0.13, 1.62), "Brass", 48, rot=(90, 0, 0), sharp=40)
    k.lathe([(0.2, 0), (0.22, 0.02), (0.2, 0.05), (0.09, 0.08), (0.001, 0.085)], (cx, 0.02, 1.93), "Brass", 32)
    for x in (-1, 1):
        for i in range(5):
            k.box((0.12, 0.03, 0.18), (x * 0.47, -0.02, 1.2 + i * 0.13), "Oak" if i % 2 else "Walnut", 0.01, 1)
            k.box((0.09, 0.012, 0.17), (x * 0.47, -0.045, 1.23 + i * 0.13), "Paper" if (i + x) % 3 else "Seat", 0.004, 1)
        k.box((0.15, 0.03, 0.82), (x * 0.47, 0.01, 1.47), "Walnut", 0.012, 2)
    k.node("Dial")
    n = 48
    k.raw([(cx, -0.182, 1.62)] + [(cx + 0.278 * cos(2 * pi * i / n), -0.182, 1.62 + 0.278 * sin(2 * pi * i / n)) for i in range(n)], [(0, i + 1, (i + 1) % n + 1) for i in range(n)], "Dial", uv=[(0.5, 0.5)] + [(0.5 + 0.5 * cos(2 * pi * i / n), 0.5 + 0.5 * sin(2 * pi * i / n)) for i in range(n)])
    k.node("HourHand", (cx, -0.2, 1.62), apart=True)
    k.prism([(-0.014, -0.04), (0.014, -0.04), (0.018, 0.11), (0, 0.16), (-0.018, 0.11)], 0.012, (cx, -0.196, 1.62), "Black", 0.003, 1)
    k.node("MinuteHand", (cx, -0.21, 1.62), apart=True)
    k.prism([(-0.01, -0.05), (0.01, -0.05), (0.011, 0.2), (0, 0.245), (-0.011, 0.2)], 0.01, (cx, -0.21, 1.62), "Black", 0.003, 1)
    k.cyl(0.02, 0.03, (cx, -0.195, 1.62), "Gold", 16, rot=(90, 0, 0), bevel=0.006)
    k.node("Lever", (cx + 0.35, 0.0, 1.35), apart=True)
    k.cyl(0.045, 0.05, (cx + 0.34, 0, 1.35), "Steel", 20, rot=(0, 90, 0), bevel=0.01)
    k.capsule((cx + 0.375, 0, 1.35), (cx + 0.385, -0.2, 1.52), 0.016, "Steel", 10)
    k.ball(0.042, (cx + 0.385, -0.22, 1.535), "Red", 18)
    k.write(os.path.join(OUT, "abundance-rack.glb"), reach=0.45)


GLYPHS = {"A": "Red", "B": "Blue", "C": "Seat", "1": "Poppy", "2": "Mint", "3": "Blue", "+": "Red", "=": "Gold", "x": "Poppy", "\u03c0": "Gold", "?": "Blue", "\u221e": "White"}


def letters():
    """Fridge-magnet letters for the blackboard to pour out."""
    import bpy

    k = Kit()
    for i, (glyph, paint) in enumerate(GLYPHS.items()):
        k.node(f"Glyph{i}", apart=True)
        curve = bpy.data.curves.new("glyph", "FONT")
        curve.body = glyph
        curve.align_x = "CENTER"
        curve.align_y = "CENTER"
        curve.size = 1.0
        curve.extrude = 0.09
        curve.offset = 0.012
        curve.bevel_depth = 0.035
        curve.bevel_resolution = 2
        curve.resolution_u = 6
        obj = bpy.data.objects.new("glyph", curve)
        bpy.context.scene.collection.objects.link(obj)
        mesh = bpy.data.meshes.new_from_object(obj.evaluated_get(bpy.context.evaluated_depsgraph_get()))
        bpy.data.objects.remove(obj)
        k.take(mesh, paint, k.at(rot=(90, 0, 0)), sharp=30)
    k.write(os.path.join(OUT, "abundance-letters.glb"), reach=0.3, floor=False)


ASSETS = {"castle": castle, "car": car, "school": school, "bed": bed, "rack": rack, "letters": letters}
if __name__ == "__main__":
    os.makedirs(OUT, exist_ok=True)
    wanted = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else list(ASSETS)
    lite = "--lite" in wanted
    if lite:
        wanted.remove("--lite")
        wanted = wanted or list(ASSETS)
    for name in wanted:
        Kit.keep = 0.3 if lite or name in ("school", "bed") else 1.0
        ASSETS[name]()
