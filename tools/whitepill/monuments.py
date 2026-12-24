"""Model the WHITEPILL monuments.

/Applications/Blender.app/Contents/MacOS/Blender --background --python tools/whitepill/monuments.py [-- race zero ...]
"""

import math
import os
import random
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from monuments_kit import *  # noqa: E402,F403


def finish(name, pieces, reach=6, angle=42, floor=True):
    layers = pieces if isinstance(pieces[0], list) else [pieces]
    # Things that arrive separately must not leave their shade on each other.
    for layer in layers:
        for other in layers:
            for o in other:
                o.hide_render = other is not layer
        for o in layer:
            smooth(o, angle)
        occlusion(layer, reach, floor)
    for o in sum(layers, []):
        o.hide_render = False
    export(name)


def colossus(pose, scale, triangles, seed, mat="Basalt"):
    """A stone droid. Its eyes are carved proud of the visor so they still read once weathered."""
    guard = droid(pose, "guard", mat, scale, skip=("PupilL", "PupilR"))
    remesh(guard, scale * 0.0052)
    p, n = verts(guard), normals(guard)
    crumble = np.clip(fbm(p, scale * 0.2, 3, seed) * 2 - 0.62, 0, 1) * scale * 0.009
    set_verts(guard, p + n * (fbm(p, scale * 0.05, 3, seed + 4) * scale * 0.0016 - crumble)[:, None])
    decimate(guard, triangles)
    return move(guard, 0, 0, -verts(guard)[:, 2].min())


def race():
    """A gate at the end of days, held by two stone droids, that is only a finish line."""
    pieces = []
    for side in (-1, 1):
        x = side * 13.2
        courses = []
        z = 0.0
        for i, (h, w) in enumerate([(3.0, 10.6), (4.3, 8.4), (4.0, 8.2), (4.4, 8.0), (3.9, 7.8), (3.6, 7.6)]):
            block = cuboid(w, 7.4 - i * 0.12, h - 0.1, f"course{i}", "Basalt", (x + side * (0.25 if i % 2 else 0), 1.6, z), 0.985)
            courses.append(weather(block, 0.16, 0.42, 0.05, seed=i * 7 + side, triangles=2600))
            z += h
        pieces.append(join(courses, f"Pylon{'L' if side < 0 else 'R'}"))
        # A colossus before each pylon, its outer fist round the pole of what looks like a scythe.
        out, near = ("R", "L") if side > 0 else ("L", "R")
        pose = {f"arm{out}": (-0.55, 0, side * 0.62), f"forearm{out}": (-1.15, 0, side * 0.1), f"arm{near}": (0.05, 0, -side * 0.14), f"forearm{near}": (-0.3, 0, 0), "neck": (0.14, 0, 0)}
        guard = colossus(pose, 13.4, 24000, 3 + side)
        move(guard, side * 12.6, -4.5, 2.15)
        hand = fist(pose, out, 13.4)
        print("pole", side, hand.x + side * 12.6, hand.y - 4.5, hand.z + 2.15)
        plinth = weather(cuboid(12.0, 7.6, 2.3, "plinth", "Basalt", (x, -4.4, 0), 0.96), 0.13, 0.4, 0.05, seed=31 + side, triangles=4000)
        pieces += [guard, plinth]
    lintel = weather(cuboid(37.5, 8.0, 5.6, "Lintel", "Basalt", (0, 1.6, 23.3)), 0.17, 0.5, 0.04, seed=2, triangles=9000)
    boolean(lintel, move(letters("END OF THE HUMAN RACE", 2.6, 1.3, "copperplate", width=33.5, spacing=1.06), 0, -2.4, 26.2))
    crown = []
    for i in range(9):
        h = 5.4 - abs(i - 4) * 0.62 + (0.7 if i % 2 else 0)
        tooth = cuboid(2.5, 4.6, h, "tooth", "Basalt", ((i - 4) * 3.9, 1.6, 28.7), 0.32)
        crown.append(weather(tooth, 0.14, 0.45, 0.07, seed=50 + i, triangles=800))
    pieces += [lintel, join(crown, "Crown")]
    finish("race", pieces, 7)


# --- zero ------------------------------------------------------------------


def torso(z):
    """Half width and half depth of the jacket at height z above its hem."""
    heights = [0, 1.2, 3.2, 6.0, 8.0, 9.2, 10.2, 11.0]
    wide = [7.35, 7.2, 7.1, 7.75, 8.2, 7.9, 6.9, 5.9]
    deep = [4.0, 3.95, 3.9, 4.35, 4.4, 4.1, 3.6, 3.3]
    return np.interp(z, heights, wide), np.interp(z, heights, deep)


def chest(x, z, out=0.0):
    """The y of the jacket's front at (x, z), pushed out by `out`."""
    w, d = torso(z)
    k = np.clip(np.abs(x) / w, 0, 0.995)
    return -(d + out) * (1 - k**2.6) ** (1 / 2.6)


def shell(grow=0.0, low=0.0, high=11.0, name="shell", mat="Leather"):
    rings, count = [], 96
    zs = np.linspace(low, high, 46)
    for z in zs:
        w, d = torso(z)
        ring = ellipse(w + grow, d + grow, count, 2.6)
        rings.append([(x, y, z) for x, y in ring])
    vertices = [v for r in rings for v in r] + [(0, 0, low), (0, 0, high)]
    faces = []
    for r in range(len(rings) - 1):
        for i in range(count):
            j = (i + 1) % count
            faces.append((r * count + i, r * count + j, (r + 1) * count + j, (r + 1) * count + i))
    top = (len(rings) - 1) * count
    for i in range(count):
        j = (i + 1) % count
        faces.append((len(vertices) - 2, j, i))
        faces.append((len(vertices) - 1, top + i, top + j))
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(vertices, [], faces)
    return add(mesh, name, mat)


def drape(outline, thickness, out, name="panel", mat="Leather", detail=0.22):
    """A leather panel cut to an (x, z) outline and laid on the jacket's front."""
    panel = plate(outline, 1.0, name, mat)
    remesh(panel, detail)
    p = verts(panel)
    y = chest(p[:, 0], p[:, 2], out)
    # The rim rolls under so the edge reads as folded leather.
    p[:, 1] = y - p[:, 1] * -thickness
    set_verts(panel, p)
    mod = panel.modifiers.new("smooth", "SMOOTH")
    mod.iterations = 4
    apply(panel)
    return decimate(panel, 1600)


def zipper(points, name="zip", tooth=0.2):
    """Metal teeth and a cord along a path."""
    path = np.array(points, float)
    seg = np.linalg.norm(np.diff(path, axis=0), axis=1)
    along = np.concatenate([[0], np.cumsum(seg)])
    parts = [tube([tuple(p) for p in path], 0.13, name, "Zinc", resolution=1)]
    for i, s in enumerate(np.arange(0, along[-1], tooth)):
        at = [np.interp(s, along, path[:, c]) for c in range(3)]
        ahead = [np.interp(min(s + 0.05, along[-1]), along, path[:, c]) for c in range(3)]
        t = cuboid(0.34, 0.22, tooth * 0.5, "tooth", "Zinc")
        angle = math.atan2(ahead[0] - at[0], ahead[2] - at[2] + 1e-6)
        turn(t, angle, "Y")
        parts.append(move(t, at[0] + (0.07 if i % 2 else -0.07), at[1] - 0.1, at[2]))
    return join(parts, name)


def zero():
    """p(doom) = 0, in a black leather jacket, keeping a very straight face."""
    base = weather(cuboid(21, 13, 4.4, "Plinth", "Stone", (0, 0, 0), 0.97), 0.14, 0.42, 0.045, seed=4, triangles=9000)
    boolean(base, move(letters("p(doom) =", 2.3, 1.2, "caslon", width=15), 0, -6.35, 2.2))
    step = weather(cuboid(25, 17, 1.1, "Step", "Stone", (0, 0, -0.1)), 0.14, 0.4, 0.05, seed=9, triangles=5000)

    ring = plate(ellipse(6.6, 10.2, 120, 2.25), 5.0, "Zero", "Stone", (0, 0, 14.9))
    boolean(ring, plate(ellipse(3.75, 6.9, 96, 2.25), 9, "counter", "Stone", (0, 0, 15.1)))
    weather(ring, 0.12, 0.4, 0.045, seed=12, triangles=20000)
    face = weather(plate(ellipse(4.2, 7.3, 80, 2.25), 1.3, "Face", "Stone", (0, 0.4, 15.1)), 0.12, 0.2, 0.03, seed=15, triangles=5000)
    brow = weather(cuboid(5.6, 0.7, 0.5, "brow", "Stone", (0, -0.6, 19.05)), 0.07, 0.16, 0.02, seed=16, triangles=1500)
    face = join([face, brow], "Face")

    eyes = []
    for side in (-1, 1):
        ball = sphere(1.0, (0, 0, 0), "eye", "Marble", detail=4)
        pupil = sphere(0.52, (0, -0.62, 0), "pupil", "Onyx", (1, 0.87, 1), 3)
        glint = sphere(0.13, (-0.2, -1.05, 0.2), "glint", "Glint", (1, 0.4, 1), 2)
        eye = join([ball, pupil, glint], f"Eye{'L' if side < 0 else 'R'}")
        eye.location = (side * 1.55, -0.35, 17.6)
        # Half a stone shell that rolls down over the ball.
        lid = sphere(1.2, (0, 0, 0), "lid", "Stone", detail=4)
        boolean(lid, sphere(1.08, (0, 0, 0), "hollow", "Stone", detail=3))
        boolean(lid, cuboid(4, 4, 4, "below", "Stone", (0, 0, -4)))
        lid.name = f"Lid{'L' if side < 0 else 'R'}"
        lid.location = eye.location
        eyes += [eye, lid]

    # His mouth is a spirit level, so the face can be exactly as straight as it claims.
    body = bevelled(cuboid(4.9, 0.75, 0.86, "level", "Brass", (0, 0, -0.43)), 0.08)
    boolean(body, plate(rounded(2.3, 0.44, 0.2), 3, "window", "Brass"))
    caps = [bevelled(cuboid(0.34, 0.9, 1.0, "cap", "Brass", (s * 2.32, 0, -0.5)), 0.06) for s in (-1, 1)]
    marks = [cuboid(0.05, 0.05, 0.46, "mark", "Onyx", (s * 0.42, -0.30, -0.23)) for s in (-1, 1)]
    level = join([body, *caps, *marks], "Mouth")
    vial = turn(cylinder(0.21, 2.3, (-1.15, 0, 0), "X", "Vial", "Vial", 20), 0)
    bubble = sphere(0.17, (0, -0.1, 0.03), "Bubble", "Glint", (1.7, 0.9, 0.9), 3)
    for o in (level, vial, bubble):
        o.location = (0, -0.7, 14.1)

    # --- the jacket ---
    hull = shell()
    sleeves = []
    for s in (-1, 1):
        path = [(s * 6.6, 0.1, 9.4), (s * 8.4, 0.0, 8.5), (s * 9.7, -0.2, 6.4), (s * 10.1, -0.7, 4.4), (s * 9.3, -2.4, 3.0), (s * 7.5, -4.1, 2.5)]
        for i in range(24):
            k = i / 23 * (len(path) - 1)
            a = path[int(min(k, len(path) - 2))]
            b = path[int(min(k, len(path) - 2)) + 1]
            f = k - int(min(k, len(path) - 2))
            r = np.interp(i / 23, [0, 0.2, 0.55, 1], [2.3, 2.45, 2.1, 1.75])
            sleeves.append(sphere(r, tuple(a[c] + (b[c] - a[c]) * f for c in range(3)), "arm", "Leather", detail=2))
    coat = join([hull, *sleeves], "Coat")
    remesh(coat, 0.16)
    mod = coat.modifiers.new("smooth", "SMOOTH")
    mod.iterations = 10
    apply(coat)
    p, n = verts(coat), normals(coat)
    # Folds: ridges squeezed along the height at the elbows and waist, slack on the chest and back.
    elbow = np.exp(-(((np.abs(p[:, 0]) - 10) / 2.4) ** 2 + ((p[:, 2] - 4.0) / 2.4) ** 2))
    waist = np.exp(-(((p[:, 2] - 1.9) / 1.5) ** 2))
    pit = np.exp(-(((np.abs(p[:, 0]) - 7.6) / 1.4) ** 2 + ((p[:, 2] - 7.0) / 1.9) ** 2))
    squeeze = p * np.array([0.45, 0.45, 1.5]) + fbm(p, 4.0, 2, 8)[:, None] * 1.4
    crease = 1 - np.abs(noise(squeeze, 1.5, 3))
    fine = 1 - np.abs(noise(p * np.array([0.7, 0.7, 1.5]) + 5, 0.8, 6))
    depth = (crease**3 - 0.4) * (0.05 + 0.34 * elbow + 0.2 * waist + 0.26 * pit) + (fine**4 - 0.3) * (0.04 + 0.1 * elbow + 0.07 * pit)
    set_verts(coat, p + n * (depth + fbm(p, 3.5, 2, 5) * 0.22)[:, None])
    boolean(coat, shell(-0.55, -1, 12.5, "lining", "Lining"))
    boolean(coat, plate([(-1.5, -1), (1.5, -1), (1.9, 3), (3.1, 7.4), (4.6, 12), (-4.6, 12), (-3.1, 7.4), (-1.9, 3)], 9, "opening", "Lining", (0, -5.5, 0)))
    decimate(coat, 26000)

    trim = []
    for s in (-1, 1):
        lapel = [(1.55, 2.4), (2.6, 4.6), (4.75, 6.2), (5.5, 7.5), (4.35, 7.75), (5.2, 8.7), (4.9, 10.3), (3.9, 10.2), (3.1, 7.4)]
        trim.append(drape([(s * x, z) for x, z in lapel], 0.26, 0.34, "lapel"))
        front = [(s * float(np.interp(z, [0, 3, 7.4, 10.2], [1.5, 1.9, 3.1, 4.0])), z) for z in np.linspace(0.15, 10.0, 22)]
        trim.append(zipper([(x + s * 0.1, float(chest(x, z, 0.12)), z) for x, z in front], "frontzip"))
        pocket = [(s * (3.5 + 0.62 * t), 5.2 - 2.5 * t) for t in np.linspace(0, 1, 9)]
        trim.append(zipper([(x, float(chest(x, z, 0.1)), z) for x, z in pocket], "pocket", 0.17))
        strap = bevelled(cuboid(1.15, 4.3, 0.24, "strap", "Leather"), 0.07)
        turn(strap, s * 0.42, "Y")
        trim.append(move(strap, s * 6.6, 0, 10.35))
        for at in ((s * 6.2, -1.9, 10.75), (s * 4.95, float(chest(4.95, 7.35, 0.6)), 7.35), (s * 4.75, float(chest(4.75, 9.9, 0.6)), 9.9)):
            trim.append(sphere(0.25, at, "snap", "Zinc", (1, 0.8, 0.8), 2))
        # Stitching beside the front zip.
        for z in np.arange(0.5, 6.4, 0.32):
            x = s * (float(np.interp(z, [0, 3, 7.4], [1.5, 1.9, 3.1])) + 0.62)
            trim.append(cuboid(0.05, 0.07, 0.2, "stitch", "Stitch", (x, float(chest(x, z, 0.06)), z)))
    belt = []
    for z0, grow in ((0.15, 0.26),):
        outer, inner = shell(grow, z0, z0 + 1.25, "belt"), shell(-0.2, z0 - 1, z0 + 3, "beltcut")
        boolean(outer, inner)
        boolean(outer, plate([(-1.4, -1), (1.4, -1), (1.4, 3), (-1.4, 3)], 9, "gap", "Leather", (0, -5.5, 0)))
        belt.append(outer)
    buckle = plate(rounded(1.9, 1.75, 0.3), 0.28, "buckle", "Zinc")
    boolean(buckle, plate(rounded(1.25, 1.1, 0.18), 2, "hole", "Zinc"))
    trim += [*belt, move(buckle, 2.6, float(chest(2.6, 0.8, 0.5)), 0.8)]
    collar = []
    for s in (-1, 1):
        wing = plate([(s * 4.2, 9.4), (s * 6.4, 9.9), (s * 7.0, 11.6), (s * 6.1, 13.0), (s * 4.9, 11.9)], 0.42, "wing", "Leather")
        remesh(wing, 0.16)
        q = verts(wing)
        q[:, 1] += -2.9 + ((np.abs(q[:, 0]) - 4.2) / 2.6) ** 2 * 1.9 - (q[:, 2] - 9.4) * 0.18
        set_verts(wing, q)
        collar.append(decimate(wing, 700))
    stand = shell(0.15, 9.7, 11.0, "stand")
    boolean(stand, shell(-0.35, 9, 12, "neck"))
    p = verts(stand)
    p[:, 2] += np.clip(p[:, 1] / 3.4, -0.4, 1) * 1.2 * (p[:, 2] > 10.2)
    set_verts(stand, p)
    boolean(stand, plate([(-4.4, 8), (4.4, 8), (4.4, 14), (-4.4, 14)], 8, "front", "Leather", (0, -4.6, 0)))
    jacket = join([coat, *trim, *collar, stand], "Jacket")
    jacket.location = (0, 0, 4.35)
    finish("zero", [[base, step], [ring, face, *eyes, level, vial, bubble], [jacket]], 4, 50)


# --- years -----------------------------------------------------------------


def years():
    """Five steps to 2030, then a week whose hours are free to leave."""
    pieces = []
    for i in range(5):
        h = 2.5 * (i + 1)
        w = 17 - i * 0.7
        block = weather(cuboid(w, 3.9, h + 2, f"Y{2026 + i}", "Stone", (0, 0, -2)), 0.12, 0.38, 0.045, seed=60 + i, triangles=5200)
        size = 1.75 if i < 4 else 1.95
        boolean(block, move(letters(str(2026 + i), size, 0.9, "caslon", spacing=1.12), 0, -1.9, h - 1.22))
        block.location = (0, 3.6 * i, 0)
        pieces.append(block)
    flutes = 20
    bm_profile = [(0, 0), (2.02, 0), (2.12, 0.08), (2.12, 0.2), (2.02, 0.28), (1.98, 1.9), (2.1, 1.98), (2.1, 2.1), (2.0, 2.18), (0, 2.18)]
    drum = lathe(bm_profile, flutes * 6, "Hour", "Stone")
    p = verts(drum)
    a = np.arctan2(p[:, 1], p[:, 0])
    r = np.linalg.norm(p[:, :2], axis=1)
    shaft = ((p[:, 2] > 0.25) & (p[:, 2] < 1.95) & (r > 1)).astype(float)
    cut = np.abs(np.sin(a * flutes / 2)) ** 0.8 * 0.13 * shaft
    p[:, 0] -= np.cos(a) * cut
    p[:, 1] -= np.sin(a) * cut
    p += (fbm(p, 0.7, 2, 7) * 0.02 * (r > 1))[:, None]
    set_verts(drum, p)
    pieces.append(drum)
    for i, day in enumerate("MTWTFSS"):
        foot = weather(cuboid(5.0, 5.0, 2.2, f"Day{i}", "Stone", (0, 0, 0), 0.96), 0.1, 0.3, 0.035, seed=80 + i, triangles=2600)
        boolean(foot, move(letters(day, 1.25, 0.7, "caslon"), 0, -2.45, 1.15))
        foot.location = ((i - 3) * 6.2, 0, 1.6)
        pieces.append(foot)
    long = weather(cuboid(46, 8.4, 1.7, "Shift", "Stone"), 0.13, 0.34, 0.04, seed=93, triangles=7000)
    boolean(long, move(letters("THREE-HOUR SHIFTS OR A FIFTEEN-HOUR WEEK  ·  J. M. KEYNES, 1930", 0.72, 0.7, "copperplate", width=42, spacing=1.05), 0, -4.2, 0.86))
    pieces.append(long)
    for o in pieces[5:]:
        o.location.y += 74
    drum.location = (200, 0, 0)
    # A wing for every hour that flies: three ranks of feathers on a curved arm.
    feathers = []
    for rank, (count, length, wide) in enumerate([(9, 2.5, 0.42), (8, 1.65, 0.4), (7, 0.95, 0.36)]):
        for i in range(count):
            t = i / (count - 1)
            lay = math.radians(-78 + 92 * t)
            blade = plate([(0, -wide / 2 * 0.5), (length * 0.55, -wide / 2), (length * 0.9, -wide * 0.36), (length, 0), (length * 0.9, wide * 0.36), (length * 0.55, wide / 2), (0, wide / 2 * 0.5)], 0.05, "feather", "Feather")
            turn(blade, -lay, "Y")
            feathers.append(move(blade, 0.25 + 1.75 * t, -0.05 * rank, 0.1 + 0.85 * math.sin(t * 1.9) - 0.12 * rank))
    arm = tube([(0, 0, 0), (0.7, 0, 0.55), (1.5, 0, 0.95), (2.15, 0, 0.8)], 0.17, "arm", "Feather", resolution=2)
    wing = join([*feathers, arm], "Wing")
    wing.location = (-200, 0, 0)
    pieces.append(wing)
    finish("years", pieces, 5, 40, floor=False)


# --- paradise --------------------------------------------------------------


def spiral(cx, cz, r, turns, start, hand=1, steps=26):
    out = []
    for i in range(steps + 1):
        t = i / steps
        a = start + hand * turns * 2 * math.pi * t
        k = r * (1 - 0.86 * t)
        out.append((cx + k * math.cos(a), 0, cz + k * math.sin(a)))
    return out


def rose():
    """A full garden rose, opening upward."""
    parts = []
    rows = [(4, 0.10, 0.34, 0.16), (5, 0.20, 0.42, 0.42), (6, 0.31, 0.40, 0.8), (7, 0.42, 0.34, 1.12)]
    for row, (count, radius, tall, lean) in enumerate(rows):
        for i in range(count):
            vertices, faces = [], []
            for v in range(3):
                for u in range(3):
                    a = (u / 2 - 0.5) * 1.5
                    k = v / 2
                    wide = math.sin(math.pi * (0.22 + 0.62 * k)) * (0.16 + radius * 0.75)
                    curl = 0.10 * k**4 * (1 + row * 0.5)
                    out = radius * (0.35 + 0.65 * k) + math.sin(lean) * tall * k * 0.55 + curl - 0.12 * (a / 1.2) ** 2 * k
                    vertices.append((math.sin(a) * wide, -out, math.cos(lean) * tall * (k ** 0.8) - curl * 0.8))
            for v in range(2):
                for u in range(2):
                    b = v * 3 + u
                    faces.append((b, b + 1, b + 4, b + 3))
            mesh = bpy.data.meshes.new("petal")
            mesh.from_pydata(vertices, [], faces)
            petal = add(mesh, "petal", "Petal")
            parts.append(turn(petal, 2 * math.pi * i / count + row * 0.7, "Z"))
    return join(parts, "Rose")


def sprig():
    parts = []
    for i, (a, length) in enumerate([(-1.25, 0.6), (-0.55, 0.78), (0.1, 0.9), (0.75, 0.74), (1.4, 0.58)]):
        w = length * 0.3
        vertices = [(0, 0, 0), (-w, 0.03, length * 0.45), (0, -0.07, length * 0.5), (w, 0.03, length * 0.45), (0, 0.06, length)]
        mesh = bpy.data.meshes.new("leaf")
        mesh.from_pydata(vertices, [], [(0, 2, 1), (0, 3, 2), (1, 2, 4), (2, 3, 4)])
        parts.append(turn(turn(add(mesh, "leaf", "Leaf"), 0.5 - 0.2 * (i % 3), "X"), a, "Y"))
    return join(parts, "Sprig")


def paradise():
    """Gates that were never locked, and one very small worried visitor."""
    stone, gates = [], []
    for s in (-1, 1):
        n = "L" if s < 0 else "R"
        x = s * 10.9
        shaft = weather(cuboid(4.6, 4.6, 13.6, "shaft", "Stone", (x, 0, 1.9), 0.95), 0.12, 0.34, 0.04, seed=100 + s, triangles=4200)
        boolean(shaft, plate(rounded(2.5, 9.2, 1.2), 0.8, "panel", "Stone", (x, -2.25, 8.4)))
        star = lathe([(0, 0), (0.75, 0), (0.9, 0.18), (0.5, 0.34), (0, 0.42)], 24, "boss", "Gilt")
        turn(star, math.pi / 2, "X")
        base = lathe([(0, 0), (4.4, 0), (4.4, 1.0), (4.0, 1.3), (3.8, 1.9), (3.3, 2.2), (0, 2.2)], 4, "base", "Stone")
        turn(base, math.pi / 4, "Z")
        cap = lathe([(0, 0), (3.2, 0), (3.4, 0.5), (3.9, 0.8), (4.3, 1.4), (4.3, 1.9), (3.4, 2.2), (0, 2.2)], 4, "cap", "Stone")
        turn(cap, math.pi / 4, "Z")
        urn = lathe([(0, 0), (1.0, 0), (1.0, 0.3), (0.45, 0.6), (0.5, 0.9), (1.35, 1.7), (1.65, 2.5), (1.5, 3.0), (1.75, 3.25), (1.45, 3.3), (1.2, 2.9), (0, 2.8)], 40, "urn", "Stone")
        pieces = [shaft, weather(move(base, x, 0, 0), 0.1, 0.25, 0.03, seed=110 + s, triangles=1800), weather(move(cap, x, 0, 15.2), 0.1, 0.25, 0.03, seed=120 + s, triangles=2200), move(urn, x, 0, 17.3), move(star, x, -1.95, 11.5)]
        wall = [weather(cuboid(9.2, 2.6, 7.2 - i * 1.5, "wall", "Stone", (s * (17.6 + i * 9.1), 0.2, 0)), 0.14, 0.36, 0.05, seed=130 + i + s, triangles=2600) for i in range(3)]
        coping = [weather(cuboid(9.6, 3.4, 0.8, "coping", "Stone", (s * (17.6 + i * 9.1), 0.2, 7.1 - i * 1.5)), 0.12, 0.26, 0.04, seed=140 + i + s, triangles=1100) for i in range(3)]
        stone.append(join([*pieces, *wall, *coping], f"Pier{n}"))

        # One leaf, hinged at its own origin and reaching toward the middle.
        W = 8.1
        top = lambda u: 11.4 + 5.0 * math.sin(u * math.pi / 2) ** 1.4  # noqa: E731
        bars = []
        for i in range(10):
            u = i / 9
            h = top(u)
            bars.append(tube([(u * W, 0, 0.5), (u * W, 0, h + (0.9 if 0 < i < 9 else 0.1))], 0.2 if i in (0, 9) else 0.105, "bar", "Gilt", resolution=2))
            if 0 < i < 9:
                bars.append(move(lathe([(0, 0), (0.12, 0), (0.24, 0.12), (0.12, 0.25), (0.3, 0.6), (0.16, 1.05), (0, 1.5)], 10, "spear", "Gilt"), u * W, 0, h + 0.8))
        for z in (0.7, 4.3, 5.7):
            bars.append(cuboid(W + 0.2, 0.3, 0.26, "rail", "Gilt", (W / 2, 0, z)))
        bars.append(tube([(u * W, 0, top(u)) for u in np.linspace(0, 1, 20)], 0.19, "arch", "Gilt", resolution=2))
        for i in range(9):
            hoop = tube([(math.cos(a) * 0.42 + (i + 0.5) / 9 * W, 0, math.sin(a) * 0.42 + 5.13) for a in np.linspace(0, 2 * math.pi, 17)], 0.07, "hoop", "Gilt", resolution=1)
            bars.append(hoop)
        for u, z, r in ((0.17, 9.0, 1.05), (0.5, 9.6, 1.25), (0.83, 10.2, 1.05)):
            for hand in (-1, 1):
                bars.append(tube(spiral(u * W + hand * r * 0.52, z, r * 0.62, 1.6, math.pi / 2 - hand * 1.3, hand), 0.095, "scroll", "Gilt", resolution=1))
                bars.append(tube(spiral(u * W + hand * r * 0.52, z - r * 1.35, r * 0.55, 1.5, -math.pi / 2 + hand * 1.3, -hand), 0.085, "scroll", "Gilt", resolution=1))
        for i in range(4):
            for hand in (-1, 1):
                bars.append(tube(spiral((i + 0.5) / 4 * W + hand * 0.5, 2.5, 0.55, 1.5, math.pi / 2 - hand * 1.2, hand), 0.08, "scroll", "Gilt", resolution=1))
        leaf = join(bars, f"Gate{n}")
        if s > 0:
            p = verts(leaf)
            p[:, 0] *= -1
            set_verts(leaf, p)
            leaf.data.flip_normals()
        leaf.location = (s * 8.35, -0.3, 0)
        gates.append(leaf)

    sign = bevelled(plate(rounded(3.5, 1.5, 0.24), 0.16, "Sign", "Enamel"), 0.03)
    closed = move(letters("CLOSED", 0.74, 0.1, "futura", mat="Red", width=2.85), 0, -0.1, 0)
    opened = turn(move(letters("OPEN", 0.8, 0.1, "futura", mat="Green"), 0, -0.1, 0), math.pi, "Z")
    chain = [tube([(-1.2, 0, 0.72), (0, 0, 1.55), (1.2, 0, 0.72)], 0.035, "chain", "Zinc", resolution=1)]
    sign = join([sign, closed, opened], "Sign")
    chain = join(chain, "Chain")
    sign.location = chain.location = (0, -0.95, 3.1)

    # Where roses may grow: the piers, the wall tops, a swag over the gate.
    trellis = []
    for s in (-1, 1):
        trellis += [cuboid(5.1, 5.1, 10, "t", "Trellis", (s * 10.9, 0, 7.2)), cuboid(27, 3.6, 2.2, "t", "Trellis", (s * 26, 0.1, 4.9)), cuboid(27, 3.0, 5, "t", "Trellis", (s * 26, 0.1, 0.2))]
        trellis.append(cuboid(6.4, 6.4, 1.2, "t", "Trellis", (s * 10.9, 0, 15.6)))
    trellis.append(tube([(-10.9 + 21.8 * t, 0, 17.4 + 5.0 * math.sin(math.pi * t)) for t in np.linspace(0, 1, 30)], 0.95, "t", "Trellis", resolution=3))
    trellis = join(trellis, "Trellis")
    bower = tube([(8.2 * math.cos(a), 0, 11.5 * math.sin(a)) for a in np.linspace(0, math.pi, 34)], 0.85, "Bower", "Trellis", resolution=3)
    bough = tube([(-10.9 + 21.8 * t, 0.15 * math.sin(t * 40), 17.4 + 5.0 * math.sin(math.pi * t)) for t in np.linspace(0, 1, 60)], 0.2, "Bough", "Bark", resolution=2)

    tub = lathe([(0, 0), (1.15, 0), (1.2, 0.18), (1.05, 0.3), (1.3, 1.0), (1.5, 1.15), (1.5, 1.35), (1.3, 1.35), (1.25, 1.15), (0, 1.1)], 40, "Tub", "Stone")
    dome = sphere(1.45, (0, 0, 1.75), "Dome", "Trellis", (1, 1, 0.92), 2)

    # A white pill in a mitre, with sensible red shoes.
    body = lathe([(0, 0.18), (0.42, 0.2), (0.60, 0.36), (0.64, 0.6), (0.62, 1.4), (0.60, 1.75), (0.52, 2.02), (0.36, 2.22), (0.18, 2.31), (0, 2.33)], 48, "body", "Porcelain")
    sash = lathe([(0.60, 0.92), (0.665, 0.93), (0.67, 1.1), (0.60, 1.12)], 48, "sash", "Cream")
    cape = lathe([(0.38, 1.62), (0.64, 1.30), (0.71, 1.18), (0.725, 1.2), (0.69, 1.36), (0.60, 1.62), (0.45, 1.74)], 48, "cape", "Cream")
    cross = [cuboid(0.05, 0.04, 0.26, "cross", "Gilt", (0, -0.73, 1.22)), cuboid(0.17, 0.04, 0.05, "cross", "Gilt", (0, -0.73, 1.38))]
    shoes = [sphere(0.19, (s * 0.24, -0.2, 0.12), "shoe", "Red", (0.85, 1.45, 0.62), 3) for s in (-1, 1)]
    pope = join([body, sash, cape, *cross, *shoes], "Pope")
    mitre = []
    for s in (-1, 1):
        blade = plate([(-0.42, 0), (0.42, 0), (0.50, 0.36), (0.32, 0.72), (0, 1.02), (-0.32, 0.72), (-0.50, 0.36)], 0.06, "blade", "Cream")
        remesh(blade, 0.022)
        q = verts(blade)
        q[:, 1] = s * (0.40 * np.sqrt(np.clip(1 - (q[:, 0] / 0.56) ** 2, 0, 1)) * (1 - 0.72 * (q[:, 2] / 1.02) ** 1.5) + 0.03) + q[:, 1]
        set_verts(blade, q)
        mitre.append(decimate(blade, 700))
    band = lathe([(0.40, -0.05), (0.525, -0.05), (0.535, 0.14), (0.40, 0.14)], 40, "band", "Gilt")
    p = verts(band)
    p[:, 1] *= 0.94
    set_verts(band, p)
    pale = [cuboid(0.1, 0.05, 0.62, "pale", "Gilt", (0, -0.45, 0.14))]
    turn(pale[0], -0.27, "X")
    mitre = join([*mitre, band, *pale], "Mitre")
    mitre.location = (0, 0.02, 2.06)
    eyes = join([sphere(0.115, (s * 0.2, -0.5, 1.84), "eye", "Onyx", (0.8, 0.5, 1.25), 3) for s in (-1, 1)], "PopeEyes")
    brows = []
    for s in (-1, 1):
        brow = bevelled(cuboid(0.27, 0.07, 0.07, "brow", "Onyx", (0, 0, 0)), 0.02)
        turn(brow, s * 0.42, "Y")
        brows.append(move(brow, s * 0.21, -0.45, 2.05))
    brows = join(brows, "PopeBrows")

    ladder = [tube([(s * 0.42, -1.5, 0), (s * 0.3, 0.1, 6.4)], 0.06, "rail", "Bark", resolution=1) for s in (-1, 1)]
    for i in range(11):
        t = (i + 0.7) / 11.6
        ladder.append(tube([(-0.42 + 0.12 * t, -1.5 + 1.6 * t, 6.4 * t), (0.42 - 0.12 * t, -1.5 + 1.6 * t, 6.4 * t)], 0.045, "rung", "Bark", resolution=1))
    ladder = join(ladder, "Ladder")
    can = [lathe([(0, 0), (0.2, 0), (0.21, 0.02), (0.21, 0.34), (0.12, 0.36), (0.12, 0.33), (0, 0.33)], 24, "can", "Tin"), tube([(0.18, 0, 0.08), (0.42, 0, 0.26), (0.55, 0, 0.46)], 0.035, "spout", "Tin", resolution=1), move(turn(lathe([(0, 0), (0.03, 0), (0.09, 0.1), (0, 0.11)], 14, "rose", "Tin"), 0.8, "Y"), 0.54, 0, 0.44), tube([(-0.2, 0, 0.06), (-0.38, 0, 0.22), (-0.2, 0, 0.4), (0.05, 0, 0.42)], 0.022, "handle", "Tin", resolution=1)]
    can = join(can, "Can")
    flower, leaves = rose(), sprig()
    for i, o in enumerate([flower, leaves, ladder, can, tub]):
        o.location = (100 + i * 20, 100, 0)
    for o in (trellis, bower, dome):
        o.location = (0, 300, 0)
    finish("paradise", [[*stone, bough], gates, [sign, chain], [pope, mitre, eyes, brows], [flower], [leaves], [ladder], [can], [tub], [trellis, bower, dome]], 4, 45)


# --- the conjecture --------------------------------------------------------


def tallies():
    """Eighty-seven years, counted in fives."""
    marks = []
    for n in range(87):
        group, i = divmod(n, 5)
        row, col = divmod(group, 6)
        x = -5.35 + col * 2.14
        z = 12.6 - row * 2.55
        if i < 4:
            mark = cuboid(0.17, 1.5, 1.75, "mark", "Inlay", (x + (i - 1.5) * 0.36, -2.0, z - 0.87))
            turn_at = random.uniform(-0.05, 0.05)
            p = verts(mark)
            p[:, 0] += (p[:, 2] - z) * turn_at
            set_verts(mark, p)
        else:
            mark = cuboid(0.17, 1.52, 2.25, "mark", "Inlay", (0, 0, -1.12))
            turn(mark, 0.95, "Y")
            move(mark, x, -2.0, z)
        marks.append(mark)
    return marks


def conjecture():
    outline = [(-7.4, 0), (-7.7, 6), (-7.35, 12), (-6.7, 17.2), (-4.8, 20.2), (-1.8, 21.6), (1.6, 21.7), (4.9, 20.4), (6.9, 17.0), (7.4, 11.5), (7.65, 5.5), (7.3, 0)]
    slab = weather(plate(outline, 3.4, "slab", "Stone"), 0.14, 0.55, 0.06, seed=201, triangles=20000)
    rng = random.Random(5)
    edge = [(rng.uniform(-0.9, 0.9) + (0.5 if i % 2 else -0.5), -2 + i * 1.25) for i in range(21)]
    halves = []
    # Split before carving: a slab this full of cuts no longer splits cleanly.
    for s in (-1, 1):
        half = slab.copy()
        half.data = slab.data.copy()
        bpy.context.collection.objects.link(half)
        boolean(half, plate(edge + [(s * -20, 24), (s * -20, -3)], 12, "crack", "Core"), solver="MANIFOLD")
        random.seed("tally")
        marks = tallies()
        # The diagonals cross their own group, so they are cut in a second pass.
        boolean(half, join([m for i, m in enumerate(marks) if i % 5 < 4], "upright"))
        boolean(half, join([m for i, m in enumerate(marks) if i % 5 == 4], "diagonal"))
        boolean(half, move(letters("O. H. KELLER, 1939", 0.95, 0.9, "caslon", width=8.6), 0, -1.7, 18.0))
        boolean(half, move(letters("TRUE IN EVERY DIMENSION?", 0.62, 0.9, "copperplate", width=10.6), 0, -1.7, 15.5))
        half.name = "HalfL" if s < 0 else "HalfR"
        halves.append(half)
    bpy.data.objects.remove(slab)
    foot = weather(cuboid(20, 8.5, 1.6, "Foot", "Stone", (0, 0, -0.2), 0.97), 0.13, 0.4, 0.05, seed=210, triangles=5000)
    chips = weather(sphere(0.6, (0, 0, 0), "Chip", "Stone", (1, 0.7, 0.8), 2), 0.12, 0.2, 0.1, seed=3, triangles=160)
    chips.location = (100, 0, 0)
    frame = [cuboid(10.6, 0.5, 0.42, "f", "Oak", (0, 0, -0.42)), cuboid(10.6, 0.5, 0.42, "f", "Oak", (0, 0, 6.0)), cuboid(0.42, 0.5, 6.84, "f", "Oak", (-5.1, 0, -0.42)), cuboid(0.42, 0.5, 6.84, "f", "Oak", (5.1, 0, -0.42)), cuboid(9.8, 0.8, 0.16, "f", "Oak", (0, -0.5, -0.16))]
    for s in (-1, 1):
        frame.append(tube([(s * 4.2, 1.6, -1.7), (s * 3.9, 0.3, 6.3)], 0.17, "leg", "Oak", resolution=2))
        frame.append(tube([(s * 5.6, -1.0, -1.7), (s * 5.2, 0.25, 6.3)], 0.17, "leg", "Oak", resolution=2))
    easel = join([bevelled(f, 0.05) if i < 5 else f for i, f in enumerate(frame)], "Easel")
    easel.location = (60, 0, 1.7)
    stool = join([lathe([(0, 0.95), (0.62, 0.95), (0.66, 1.0), (0.66, 1.1), (0.6, 1.14), (0, 1.14)], 28, "seat", "Oak"), *[tube([(math.cos(a) * 0.62, math.sin(a) * 0.62, 0), (math.cos(a) * 0.4, math.sin(a) * 0.4, 0.98)], 0.07, "leg", "Oak", resolution=1) for a in np.arange(4) * math.pi / 2 + 0.6]], "Stool")
    stool.location = (80, 0, 0)
    finish("conjecture", [[halves[0]], [halves[1]], [foot], [chips], [easel], [stool]], 4, 42)


# --- nine to five ----------------------------------------------------------


def clock():
    """A doomsday clock that turns out to be where everyone clocks in."""
    body = plate(rounded(17.5, 27.5, 3.2, 10), 9.0, "body", "Case", (0, 0, 14.4))
    remesh(body, 0.3)
    mod = body.modifiers.new("round", "SMOOTH")
    mod.iterations = 7
    apply(body)
    boolean(body, move(turn(cylinder(7.35, 2.4, (0, 0, 0), "Z", "well", "Case", 96), math.pi / 2, "X"), 0, -3.0, 18.4))
    boolean(body, plate(rounded(7.2, 1.5, 0.5), 5, "slot", "Dark", (0, -4.2, 7.4)))
    decimate(body, 14000)
    plinth = weather(cuboid(23, 14, 2.2, "plinth", "Case", (0, 0, -0.2), 0.96), 0.12, 0.35, 0.03, seed=300, triangles=5000)
    trim = [move(turn(lathe([(7.2, 0), (7.9, 0), (8.05, 0.25), (8.0, 0.6), (7.6, 0.8), (7.2, 0.62)], 96, "bezel", "Brass"), math.pi / 2, "X"), 0, -4.2, 18.4)]
    lip = plate(rounded(8.4, 2.6, 0.8), 0.7, "lip", "Brass", (0, -4.7, 7.4))
    boolean(lip, plate(rounded(7.0, 1.3, 0.45), 3, "slot", "Brass", (0, -4.7, 7.4)))
    trim.append(bevelled(lip, 0.08))
    plaque = bevelled(plate(rounded(8.6, 1.5, 0.3), 0.3, "plaque", "Brass", (0, -4.6, 4.2)), 0.05)
    boolean(plaque, move(letters("PLEASE CLOCK OUT", 0.62, 0.5, "copperplate", width=7.4), 0, -4.75, 4.2))
    trim.append(plaque)
    for s in (-1, 1):
        for z in (3.2, 25.6):
            trim.append(sphere(0.34, (s * 7.4, -4.45, z), "screw", "Brass", (1, 0.45, 1), 2))
    trim += [move(lathe([(0, 0), (1.2, 0), (1.2, 0.4), (0.4, 0.6), (0.4, 1.3), (2.6, 1.5), (2.75, 1.8), (2.4, 2.9), (1.4, 3.7), (0, 4.0)], 48, "bell", "Brass"), 0, 0, 28.0)]
    trim = join(trim, "Trim")
    dial = turn(cylinder(7.3, 0.3, (0, 0, 0), "Z", "dial", "Dial", 96), math.pi / 2, "X")
    ticks = []
    for i in range(60):
        a = 2 * math.pi * i / 60
        big = i % 5 == 0
        tick = cuboid(0.24 if big else 0.1, 0.14, 0.75 if big else 0.42, "tick", "Ink", (0, -0.34, 6.15 if big else 6.48))
        ticks.append(turn(tick, a, "Y"))
    # The last quarter to midnight is painted red, as doomsday clocks are.
    wedge = [(0, 0)] + [(math.sin(a) * 6.95, math.cos(a) * 6.95) for a in np.linspace(-math.pi / 2, 0, 24)]
    dial = join([dial, *ticks, plate(wedge, 0.05, "wedge", "Alarm", (0, -0.31, 0))], "Dial")
    dial.location = (0, -3.15, 18.4)
    numerals = []
    for n in range(1, 13):
        a = 2 * math.pi * n / 12
        figure = bevelled(letters(str(n), 1.75, 0.7, "caslon", mat="Ink"), 0.03)
        figure.name = f"N{n}"
        figure.location = (math.sin(a) * 4.95, -3.75, 18.4 + math.cos(a) * 4.95)
        numerals.append(figure)
    hour = plate([(-0.42, -0.9), (0.42, -0.9), (0.34, 0.9), (0.85, 1.7), (0, 3.9), (-0.85, 1.7), (-0.34, 0.9)], 0.22, "Hour", "Ink")
    minute = plate([(-0.32, -1.5), (0.32, -1.5), (0.2, 4.3), (0.5, 4.7), (0, 6.3), (-0.5, 4.7), (-0.2, 4.3)], 0.22, "Minute", "Ink")
    hub = turn(lathe([(0, 0), (0.7, 0), (0.7, 0.3), (0.4, 0.55), (0, 0.6)], 32, "Hub", "Brass"), math.pi / 2, "X")
    hour.location, minute.location, hub.location = (0, -4.2, 18.4), (0, -4.5, 18.4), (0, -4.6, 18.4)
    case = join([body, plinth], "Case")
    finish("clock", [[case, trim], [dial], numerals, [hour], [minute], [hub]], 5, 40)


def bubble():
    """The answer to everything, building-sized."""
    slab = plate(rounded(25, 9.4, 3.9, 12), 3.0, "Bubble", "Bubble", (0, 0, 7.2))
    tail = plate([(-9.6, 4.4), (-5.2, 3.6), (-6.6, 1.6), (-10.8, 0.2), (-9.4, 2.0)], 2.6, "tail", "Bubble")
    slab = join([slab, tail], "Bubble")
    remesh(slab, 0.22)
    mod = slab.modifiers.new("soft", "SMOOTH")
    mod.iterations = 9
    apply(slab)
    decimate(slab, 9000)
    words = []
    for name, x, z in (("You’re", -7.6, 8.75), ("absolutely", 2.95, 8.75), ("right!", 0, 5.0)):
        size = 2.5 if name != "right!" else 3.1
        word = bevelled(letters(name, size, 0.8, "rounded", mat="Letter"), 0.05)
        word.name = {"You’re": "Your", "absolutely": "Absolutely", "right!": "Right"}[name]
        word.location = (x, -1.75, z)
        words.append(word)
    pill = plate(rounded(9.6, 5.2, 2.55, 12), 2.4, "Typing", "Bubble", (0, 0, 0))
    remesh(pill, 0.2)
    mod = pill.modifiers.new("soft", "SMOOTH")
    mod.iterations = 7
    apply(pill)
    decimate(pill, 4000)
    dot = sphere(0.72, (0, 0, 0), "Dot", "Letter", (1, 0.55, 1), 3)
    pill.location, dot.location = (100, 0, 0), (130, 0, 0)
    finish("bubble", [[slab], *[[w] for w in words], [pill], [dot]], 4, 45, floor=False)


def office():
    """What the wheat is given back: a cubicle and its chair."""
    walls = []
    for (w, d, x, y) in ((3.0, 0.1, 0, 0.75), (0.1, 1.6, -1.5, 0), (0.1, 1.6, 1.5, 0)):
        walls.append(bevelled(cuboid(w, d, 1.5, "cloth", "Felt", (x, y, 0.12)), 0.03))
        walls.append(bevelled(cuboid(w + 0.08, d + 0.06, 0.07, "cap", "Alloy", (x, y, 1.6)), 0.015))
        walls.append(bevelled(cuboid(w + 0.06, d + 0.05, 0.12, "skirt", "Alloy", (x, y, 0)), 0.015))
    for x, y in ((-1.5, 0.75), (1.5, 0.75), (-1.5, -0.8), (1.5, -0.8)):
        walls.append(bevelled(cuboid(0.14, 0.14, 1.7, "post", "Alloy", (x, y, 0)), 0.02))
    walls.append(bevelled(cuboid(2.86, 0.78, 0.06, "desk", "Oak", (0, 0.32, 0.74)), 0.02))
    screen = bevelled(plate(rounded(0.86, 0.54, 0.04), 0.05, "screen", "Alloy", (0.1, 0.45, 1.22)), 0.01)
    walls += [screen, plate(rounded(0.8, 0.48, 0.02), 0.01, "glass", "Screen", (0.1, 0.42, 1.22)), cuboid(0.07, 0.05, 0.2, "neck", "Alloy", (0.1, 0.5, 0.8)), bevelled(cuboid(0.3, 0.2, 0.025, "stand", "Alloy", (0.1, 0.48, 0.8)), 0.008)]
    walls.append(bevelled(cuboid(0.52, 0.18, 0.03, "keys", "Alloy", (0.1, 0.12, 0.8)), 0.008))
    walls += [cylinder(0.055, 0.12, (0.72, 0.2, 0.8), "Z", "mug", "Paint", 18), cylinder(0.12, 0.2, (-0.95, 0.4, 0.8), "Z", "pot", "Paint", 18, 0.15)]
    for i in range(9):
        a = i * 0.7
        walls.append(tube([(-0.95, 0.4, 0.98), (-0.95 + 0.1 * math.cos(a), 0.4 + 0.1 * math.sin(a), 1.2), (-0.95 + 0.24 * math.cos(a), 0.4 + 0.2 * math.sin(a), 1.22 + 0.05 * (i % 3))], 0.018, "leaf", "Plant", resolution=1))
    for i, (x, z, c) in enumerate(((-0.62, 1.32, "Note"), (-0.44, 1.36, "Paint"), (0.95, 1.3, "Paper"), (1.18, 1.16, "Note"))):
        walls.append(turn(cuboid(0.15, 0.012, 0.15, "note", c), 0.1 * (i % 3 - 1), "Y"))
        move(walls[-1], x, 0.69, z)
    for z in (0.12, 0.42):
        walls.append(bevelled(cuboid(0.44, 0.5, 0.28, "drawer", "Alloy", (1.12, 0.4, z)), 0.015))
    cubicle = join(walls, "Cubicle")
    chair = []
    for i in range(5):
        a = 2 * math.pi * i / 5 + 0.3
        chair.append(tube([(0, 0, 0.13), (0.34 * math.cos(a), 0.34 * math.sin(a), 0.09)], 0.028, "leg", "Alloy", resolution=1))
        chair.append(sphere(0.045, (0.35 * math.cos(a), 0.35 * math.sin(a), 0.045), "castor", "Dark", (0.7, 1, 1), 2))
    chair.append(cylinder(0.035, 0.36, (0, 0, 0.1), "Z", "gas", "Alloy", 14))
    seat = plate(ellipse(0.29, 0.28, 32, 3), 0.1, "seat", "Seat")
    turn(seat, math.pi / 2, "X")
    chair.append(bevelled(move(seat, 0, 0, 0.5), 0.03))
    back = plate(rounded(0.5, 0.62, 0.16), 0.08, "back", "Seat")
    remesh(back, 0.03)
    p = verts(back)
    p[:, 1] += 0.9 * p[:, 0] ** 2 * -1 + 0.12 * p[:, 2]
    set_verts(back, p)
    decimate(back, 500)
    chair.append(move(back, 0, 0.31, 0.98))
    chair.append(tube([(0, 0.05, 0.44), (0, 0.32, 0.5), (0, 0.36, 0.85)], 0.03, "spine", "Alloy", resolution=1))
    for s in (-1, 1):
        chair.append(tube([(s * 0.2, 0.05, 0.47), (s * 0.34, 0.05, 0.5), (s * 0.34, 0.05, 0.7)], 0.02, "arm", "Alloy", resolution=1))
        chair.append(bevelled(cuboid(0.07, 0.28, 0.04, "rest", "Dark", (s * 0.34, 0.02, 0.7)), 0.012))
    chair = join(chair, "Chair")
    chair.location = (20, 0, 0)
    finish("office", [[cubicle], [chair]], 0.7, 40)


BUILD = {"race": race, "zero": zero, "years": years, "paradise": paradise, "conjecture": conjecture, "clock": clock, "bubble": bubble, "office": office}
wanted = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else list(BUILD)
for key in wanted:
    random.seed(key)
    reset()
    BUILD[key]()
