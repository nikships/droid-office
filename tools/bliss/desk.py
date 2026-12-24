"""Models what stands on the desk in BLISS's `desktop` act, and the screen `yellowstone` is lit by, and exports
src/client/public/bliss/desk.glb.

    /Applications/Blender.app/Contents/MacOS/Blender --background --python tools/bliss/desk.py

Everything is at the headliner's scale: it is 1.8 m tall and a key is a stepping stone 34 cm across, so a
centimetre of real desk is 18 cm here. Parts that move are modelled about their own pivots.
"""
import math
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools/concert"))
import sculpt  # noqa: E402
from sculpt import along, bake_occlusion, ball, build_props, capsule, grid, hoop, loft, pchip, smooth, spow, srgb, sweep  # noqa: E402

OUT = ROOT / "src/client/public/bliss/desk.glb"
TAU = math.tau
PEARL = srgb("#f3f2ec")
SILVER = srgb("#d3d8df")
BLUE = srgb("#2b74e4")
DEEP = srgb("#0b2f94")
INK = srgb("#141a28")
LEMON = srgb("#ffd23e")
CREAM = srgb("#fbf6ea")


def placed(make, matrix=None, at=(0, 0, 0)):
    """Runs `make` and then moves what it drew."""
    first = len(sculpt.PIECES)
    make()
    for piece in sculpt.PIECES[first:]:
        if matrix is not None:
            piece.verts = piece.verts @ np.asarray(matrix, float).T
        piece.verts = piece.verts + np.asarray(at, float)


def pitch(a):
    c, s = math.cos(a), math.sin(a)
    return [[1, 0, 0], [0, c, -s], [0, s, c]]


def aim(direction):
    """Takes +y to `direction`."""
    y = np.asarray(direction, float)
    y /= np.linalg.norm(y)
    x = np.cross(y, (0.0, 0.0, 1.0) if abs(y[2]) < 0.9 else (1.0, 0.0, 0.0))
    x /= np.linalg.norm(x)
    return np.stack([x, y, np.cross(x, y)], 1)


# ---------------------------------------------------------------- keyboard

def keycap():
    def dish(P, th, y):
        top = smooth(P[..., 1], 0.155, 0.17)
        P[..., 1] -= 0.013 * top * np.clip(1 - (P[..., 0] / 0.115) ** 2, 0, 1)
        return P

    loft("cap", "keycap", [(0.17, 0, 0, 0, -0.006), (0.17, 0.05, 0.05, 0, -0.006), (0.17, 0.095, 0.095, 0, -0.006), (0.1695, 0.108, 0.109, 0, -0.006), (0.166, 0.1155, 0.1165, 0, -0.006), (0.158, 0.1195, 0.1205, 0, -0.005), (0.08, 0.137, 0.138, 0, -0.002), (0.012, 0.15, 0.15, 0, 0), (0, 0.151, 0.151, 0, 0), (0, 0.13, 0.13, 0, 0)], "x", 40, 15, power=5.5, color=(1, 1, 1), shape=dish)


def chassis():
    w, d = 2.72, 1.19
    loft("gel", "chassis", [(0.12, 0, 0), (0.12, w - 0.12, d - 0.12), (0.125, w - 0.07, d - 0.07), (0.19, w - 0.05, d - 0.05), (0.215, w - 0.015, d - 0.015), (0.215, w + 0.05, d + 0.05), (0.19, w + 0.11, d + 0.11), (0.12, w + 0.14, d + 0.14), (0.05, w + 0.13, d + 0.13), (0.012, w + 0.08, d + 0.08), (0.012, 0, 0)], "x", 132, 40, power=13, color=BLUE)
    for x in (2.2, 2.36, 2.52):
        ball("lamp", "chassis", (x, 0.226, -d + 0.0), 0.02, "x", (1, 1, 1), 16, 8, (1.4, 0.5, 0.8))


# ---------------------------------------------------------------- mouse. It looks along +z, and the rider sits on the hump.

SPINE = [(-1.02, 0.02, 0.20), (-1.0, 0.16, 0.27), (-0.93, 0.27, 0.385), (-0.75, 0.375, 0.545), (-0.45, 0.435, 0.655), (-0.2, 0.44, 0.665), (0.1, 0.42, 0.62), (0.45, 0.405, 0.52), (0.75, 0.395, 0.41), (0.92, 0.36, 0.33), (0.995, 0.27, 0.27), (1.015, 0.12, 0.215)]
WAIST = 0.165


def shell(theta, z, off=0.0):
    zs, ws, hs = zip(*SPINE)
    w, h = pchip(zs, ws, z) - off, pchip(zs, hs, z) - off
    e = 2 / 2.35
    return np.stack([w * spow(np.cos(theta), e), WAIST + (h - WAIST) * spow(np.sin(theta), e), z], -1)


def plate(group, a, b, z0, z1, pivot=(0, 0, 0), color=PEARL, rows=34, cols=26):
    """A curved panel with thickness and rounded lips, cut out of the mouse's back."""
    bulge = lambda n: 0.5 - 0.5 * np.cos(np.linspace(0, math.pi, n))
    z = z0 + (z1 - z0) * bulge(rows)
    t = a + (b - a) * bulge(cols)
    lip = 0.012
    rings = []
    for k, zed in enumerate(z):
        edge = min(1.0, min(k, rows - 1 - k) / 2.0)
        inset = lip * (1 - math.sqrt(max(0.0, 1 - (1 - edge) ** 2)))
        outer = shell(t, np.full(cols, zed), inset)
        inner = shell(t[::-1], np.full(cols, zed), 0.03)
        for end in (0, -1):
            outer[end] = shell(np.array([t[end]]), np.array([zed]), lip)[0]
        rings.append(np.concatenate([outer, inner]))
    P = np.array(rings)
    P = np.concatenate([np.repeat(P[:1].mean(1, keepdims=True), P.shape[1], 1), P, np.repeat(P[-1:].mean(1, keepdims=True), P.shape[1], 1)])
    grid("pearl", group, P - np.asarray(pivot, float), "x", color)


HINGE = (0, 0.5, 0.13)


def mouse():
    plate("mouse", 0.0, math.pi, -1.018, 0.1, rows=44, cols=60)
    plate("clickL", 0.02, math.pi / 2 - 0.105, 0.125, 1.012, HINGE)
    plate("clickR", math.pi / 2 + 0.105, math.pi - 0.02, 0.125, 1.012, HINGE)
    # The belly is the same blue gel as the keyboard, and the light inside it is red.
    belly = [(z, max(w - 0.008, 0.012), 0.035 if abs(z) < 0.9 else 0.06, WAIST + 0.012) for z, w, _ in SPINE]
    along("gel", "mouse", 0, belly, "x", BLUE, 64, 44, 0.55, 3)
    along("dark", "mouse", 0, [(z * 0.96, max(w - 0.09, 0.01), 0.15, WAIST + 0.02 + max(h - WAIST - 0.02, 0) * 0.72) for z, w, h in SPINE], "x", INK, 40, 26, 1, 2.3)
    along("led", "mouse", 0, [(z * 0.94, max(w - 0.05, 0.01), 0.012, 0.05) for z, w, _ in SPINE], "x", (1, 1, 1), 40, 24, 0.6, 3)
    for s in (-1, 1):
        for z in (-0.6, 0.6):
            loft("dark", "mouse", [(0.016, 0, 0, s * 0.2, z), (0.016, 0.09, 0.05, s * 0.2, z), (0.0, 0.088, 0.048, s * 0.2, z), (0, 0, 0, s * 0.2, z)], "x", 20, 8, color=INK)
    # The strain relief its tail grows out of.
    for i in range(6):
        hoop_z = 1.01 + 0.03 * i
        placed(lambda: loft("dark", "mouse", [(0.012, 0.02, 0.02), (0.009, 0.052 - 0.004 * i, 0.052 - 0.004 * i), (-0.009, 0.052 - 0.004 * i, 0.052 - 0.004 * i), (-0.012, 0.02, 0.02)], "x", 20, 7, color=INK), aim((0, 0, 1)), (0, 0.15, hoop_z))
    # The wheel, about its own axle.
    a = np.linspace(0, TAU, 73)[:-1]
    r = 0.115 + 0.006 * np.sign(np.sin(a * 18))
    x = [-0.035, -0.033, -0.026, 0.026, 0.033, 0.035]
    k = [0.0, 0.86, 1.0, 1.0, 0.86, 0.0]
    P = np.stack([np.stack([np.full(72, xx), r * kk * np.cos(a), r * kk * np.sin(a)], -1) for xx, kk in zip(x, k)])
    grid("rubber", "wheel", P, "x", srgb("#e8e8e4"))


# ---------------------------------------------------------------- the landscape


def mug():
    out = [(0.0, 0.0), (0.0, 0.56), (0.03, 0.62), (0.1, 0.665), (0.4, 0.7), (1.5, 0.715), (1.64, 0.72), (1.69, 0.705), (1.7, 0.68), (1.69, 0.655), (1.6, 0.645), (0.3, 0.63), (0.14, 0.56), (0.12, 0.0)]

    def tone(P, c):
        r = np.hypot(P[..., 0], P[..., 2])
        inside = (r < 0.68) & (P[..., 1] > 0.1)
        return np.where(inside[..., None], CREAM, c)

    loft("glaze", "mug", [(y, r, r) for y, r in out], "x", 88, 70, color=BLUE, tone=tone)
    way = np.array([(0.68, 1.38), (0.86, 1.42), (1.06, 1.33), (1.14, 1.08), (1.1, 0.78), (0.94, 0.52), (0.78, 0.42), (0.66, 0.42)])
    t = np.linspace(0, len(way) - 1, 44)
    path = np.stack([pchip(np.arange(8), way[:, 0], t), pchip(np.arange(8), way[:, 1], t), 0 * t], -1)
    sweep("glaze", "mug", path, 0.12, 0.066, "x", BLUE, 18, up=(1, 0, 0))
    loft("coffee", "mug", [(1.36, 0, 0), (1.36, 0.3, 0.3), (1.362, 0.6, 0.6), (1.38, 0.652, 0.652)], "x", 60, 10, color=(1, 1, 1))


def pencil():
    """Lies along +x with its point at the origin."""
    def draw():
        # Six flats, softened.
        th = np.arange(36) * TAU / 36
        hexed = 1 / np.cos((th + math.pi / 6) % (math.pi / 3) - math.pi / 6)
        hexed = np.minimum(hexed, 1.11)
        rows = [(0.0, 0.004, "tip"), (0.015, 0.014, "tip"), (0.1, 0.03, "tip"), (0.1, 0.03, "wood"), (0.31, 0.077, "wood"), (0.325, 0.08, "paint"), (2.86, 0.08, "paint"), (2.86, 0.082, "tin"), (3.06, 0.082, "tin"), (3.06, 0.075, "gum"), (3.17, 0.073, "gum"), (3.2, 0.055, "gum"), (3.205, 0.0, "gum")]
        paint = {"tip": INK, "wood": srgb("#e3bd8a"), "paint": LEMON, "tin": SILVER, "gum": srgb("#e98d9a")}
        P, c = [], []
        for y, r, kind in rows:
            k = hexed if kind == "paint" or (kind == "wood" and r > 0.06) else np.ones(36)
            P.append(np.stack([r * k * np.sin(th), np.full(36, y), r * k * np.cos(th)], -1))
            c.append(np.tile(paint[kind], (36, 1)))
        grid("lacquer", "pencil", np.array(P), "x", np.array(c))

    placed(draw, aim((1, 0, 0)), (0, 0.088, 0))


def notes():
    half = 0.68
    for i in range(5):
        y = 0.036 * i
        shade = LEMON * (0.93 + 0.07 * (i % 2))
        placed(lambda: loft("paper", "notes", [(0.034, 0, 0), (0.034, half - 0.004, half - 0.004), (0.031, half, half), (0.003, half, half), (0, half - 0.004, half - 0.004), (0, 0, 0)], "x", 72, 10, power=26, color=shade), at=(0.006 * (i % 3 - 1), y, 0.005 * (i % 2)))
    # The top sheet has been written on, and its foot curls up.
    u, v = np.meshgrid(np.linspace(-half, half, 25), np.linspace(0, 1, 34))
    turn = 1.15 * smooth(v, 0.35, 1.0) * (0.8 + 0.2 * u / half)
    dv = 2 * half / 33
    y = 0.184 + np.cumsum(np.sin(turn) * dv, 0)
    z = -half + np.cumsum(np.cos(turn) * dv, 0)
    uv = np.stack([(u + half) / (2 * half), v], -1)
    P = np.stack([u, y, z], -1)
    grid("note", "notes", P, "x", (1, 1, 1), closed=False, uv=uv, toward=(0, 1, 0))
    grid("paper", "notes", P - (0, 0.004, 0), "x", LEMON * 0.9, closed=False, toward=(0, -1, 0))


def small_things():
    loft("rubber", "eraser", [(0.25, 0, 0), (0.25, 0.4, 0.17), (0.243, 0.43, 0.195), (0.2, 0.445, 0.21), (0.05, 0.445, 0.21), (0.008, 0.43, 0.195), (0, 0.4, 0.17), (0, 0, 0)], "x", 56, 22, power=6, color=PEARL)
    loft("paper", "eraser", [(0.256, 0.0, 0.0, 0.16, 0), (0.256, 0.27, 0.2, 0.16, 0), (0.25, 0.283, 0.213, 0.16, 0), (0.02, 0.283, 0.216, 0.16, 0), (0.012, 0.27, 0.2, 0.16, 0)], "x", 56, 16, power=9, color=BLUE)
    # A map pin on its side.
    def pin():
        loft("gel", "pin", [(0.36, 0, 0), (0.36, 0.09, 0.09), (0.345, 0.115, 0.115), (0.325, 0.118, 0.118), (0.3, 0.075, 0.075), (0.2, 0.055, 0.055), (0.12, 0.075, 0.075), (0.09, 0.125, 0.125), (0.07, 0.128, 0.128), (0.06, 0.11, 0.11), (0.06, 0, 0)], "x", 32, 26, color=srgb("#7fe3f5"))
        capsule("metal", "pin", (0, 0.07, 0), (0, -0.2, 0), 0.0095, 0.003, "x", SILVER, 10)

    placed(pin, aim((0.93, 0.36, 0.1)), (0, 0.115, 0))


def lamp():
    """The base is at the origin; the shade hangs over (−2.9, 0, 1.9)."""
    loft("enamel", "lamp", [(0.26, 0, 0), (0.26, 0.3, 0.3), (0.22, 0.95, 0.95), (0.15, 1.12, 1.12), (0.04, 1.17, 1.17), (0, 1.15, 1.15), (0, 0, 0)], "x", 72, 22, color=DEEP)
    foot, elbow, head = np.array((0, 0.3, 0)), np.array((0.9, 4.3, -0.5)), np.array((-1.9, 6.5, 0.85))
    side = np.array((0.42, 0, 0.9))
    for a, b in ((foot, elbow), (elbow, head)):
        for s in (-1, 1):
            capsule("metal", "lamp", a + side * 0.13 * s, b + side * 0.13 * s, 0.055, 0.055, "x", SILVER, 14)
        t = np.linspace(0.08, 0.34, 150)[:, None]
        w = t * TAU * 62
        across = np.cross(b - a, side)
        across /= np.linalg.norm(across)
        coil = a + (b - a) * t + 0.075 * (np.cos(w) * side + np.sin(w) * across)
        sweep("metal", "lamp", coil, 0.016, 0.016, "x", SILVER, 6)
    for p in (foot, elbow, head):
        placed(lambda: loft("enamel", "lamp", [(0.24, 0, 0), (0.24, 0.15, 0.15), (0.21, 0.19, 0.19), (-0.21, 0.19, 0.19), (-0.24, 0.15, 0.15), (-0.24, 0, 0)], "x", 28, 12, color=DEEP), aim(side), p)
    way = np.array((-2.9, 0, 1.9)) - np.array((-2.2, 6.4, 1.05))
    way /= np.linalg.norm(way)

    def shade():
        outer = [(-0.5, 0.0), (-0.5, 0.2), (-0.47, 0.27), (-0.2, 0.32), (0.1, 0.5), (0.5, 0.86), (0.95, 1.13), (1.0, 1.14), (1.0, 1.1), (0.94, 1.08), (0.5, 0.81), (0.12, 0.45), (0.0, 0.0)]

        def tone(P, c):
            r = np.hypot(P[..., 0], P[..., 2])
            y = P[..., 1]
            inside = r < np.interp(y, [-0.5, -0.2, 0.1, 0.5, 0.95], [0.1, 0.3, 0.475, 0.835, 1.1])
            return np.where((inside & (y > -0.05))[..., None], CREAM, c)

        loft("enamel", "lamp", [(-y, r, r) for y, r in outer], "x", 72, 60, color=DEEP, tone=lambda P, c: tone(P * (1, -1, 1), c))
        ball("bulb", "lamp", (0, -0.5, 0), 0.34, "x", (1, 1, 1), 36, 20, (1, 1.12, 1))

    placed(shade, aim(-way), (-2.2, 6.4, 1.05))


# ---------------------------------------------------------------- the screen

SCREEN = (2.62, 1.97)


def crt():
    """Faces +z and stands on y = 0. The glass is 5.2 by 3.9 with its middle at (0, 3.15, 0)."""
    def tube():
        # Lofted along +y and then laid down, so rx is across and rz is up.
        w, h = SCREEN
        rim = [(-0.12, w - 0.04, h - 0.04), (-0.05, w + 0.01, h + 0.01), (0.09, w + 0.09, h + 0.09), (0.13, w + 0.15, h + 0.15), (0.14, w + 0.24, h + 0.24), (0.1, w + 0.36, h + 0.36), (-0.02, w + 0.43, h + 0.43), (-0.5, w + 0.45, h + 0.45), (-0.62, w + 0.42, h + 0.42), (-0.66, w + 0.36, h + 0.36)]
        loft("pearl", "crt", rim[::1], "x", 148, 44, power=9, color=PEARL)
        loft("gel", "crt", [(-0.6, w + 0.37, h + 0.37), (-1.0, w + 0.36, h + 0.36), (-1.8, w + 0.05, h + 0.0), (-2.7, w - 0.65, h - 0.62), (-3.5, w - 1.1, h - 0.85), (-3.7, w - 1.3, h - 1.0), (-3.72, 0, 0)], "x", 120, 34, power=5, color=BLUE)

    # +y of the loft becomes +z, its z becomes -y.
    placed(tube, [[1, 0, 0], [0, 0, -1], [0, 1, 0]], (0, 3.15, 0))
    w, h = SCREEN
    u, v = np.meshgrid(np.linspace(-1, 1, 49), np.linspace(1, -1, 37))
    bow = 0.15 * (1 - u * u) + 0.11 * (1 - v * v) - 0.26
    grid("screen", "crt", np.stack([u * w, 3.15 + v * h, 0.06 + bow], -1), "x", (1, 1, 1), closed=False, uv=np.stack([(u + 1) / 2, (1 - v) / 2], -1), toward=(0, 0, 1))
    loft("pearl", "crt", [(0.75, 0.0, 0.0, 0, -1.2), (0.75, 0.9, 0.8, 0, -1.2), (0.45, 1.05, 0.95, 0, -1.2), (0.22, 1.7, 1.5, 0, -1.1), (0.08, 1.95, 1.75, 0, -1.05), (0, 1.95, 1.75, 0, -1.05), (0, 0, 0, 0, -1.05)], "x", 72, 24, power=3, color=PEARL)
    ball("lamp", "crt", (2.45, 0.93, 0.2), 0.055, "x", (1, 1, 1), 20, 10, (1.5, 0.8, 0.5))
    for i in range(3):
        ball("pearl", "crt", (1.5 + 0.28 * i, 0.93, 0.18), 0.075, "x", PEARL * 0.9, 20, 10, (1.3, 0.7, 0.5))


MATERIALS = {k: dict(roughness=0.4) for k in ("cap", "gel", "pearl", "dark", "rubber", "led", "lamp", "glaze", "coffee", "lacquer", "paper", "note", "enamel", "metal", "bulb", "screen")}


def main():
    keycap()
    chassis()
    mouse()
    mug()
    pencil()
    notes()
    small_things()
    lamp()
    crt()
    bake_occlusion(rays=30, reach=0.22, strength=0.6, skip=("led", "lamp", "bulb", "screen", "note", "coffee"))
    build_props(OUT, MATERIALS, {"lacquer": 30})


main()
