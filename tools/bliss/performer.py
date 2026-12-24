"""Sculpts BLISS's headliner, a tangerine candy-plastic droid with a globe for a head, and exports
src/client/public/bliss/performer.glb and the lighter performer-lite.glb that crowds of copies use.

    /Applications/Blender.app/Contents/MacOS/Blender --background --python tools/bliss/performer.py

Start the binary inside Blender.app: through the Homebrew symlink it cannot find its own scripts.

Joints are in the client's axes (metres, +y up, +z the way it faces, +x its left) and keep the names
WHITEPILL's headliner uses, so both move with `world/concert/performer/`. The client draws the `shell`
twice, inside and out, with the `guts` between, and the `globe` is only a sphere: its weather is a shader.
"""
import math
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools/concert"))
import sculpt  # noqa: E402
from sculpt import along, bake_occlusion, ball, build, capsule, grid, hoop, loft, mirror, pchip, ring, smooth, srgb, sweep  # noqa: E402

OUT = ROOT / "src/client/public/bliss"
TAU = math.tau

HIP, KNEE, ANKLE, TOE = (0.108, 0.655, 0), (0.108, 0.375, 0), (0.108, 0.1, -0.012), (0.108, 0.034, 0.105)
SHOULDER, ELBOW, WRIST = (0.246, 1.125, 0), (0.246, 0.89, 0), (0.246, 0.682, 0)
FINGERS = {"index": 0.0315, "middle": 0.0, "ring": -0.0305}
LENGTHS = {"index": 0.96, "middle": 1.06, "ring": 0.94}
THUMB = [tuple(WRIST[i] + d[i] for i in range(3)) for d in ((-0.010, -0.028, 0.030), (-0.022, -0.058, 0.057), (-0.027, -0.087, 0.071), (-0.030, -0.110, 0.079))]
FAN = (0, 0.985, 0.088)
LAMP = (0, 1.142, 0.1635)
GLOBE, RADIUS = 1.54, 0.26

JOINTS: dict[str, tuple[str | None, tuple[float, float, float]]] = {
    "hips": (None, (0, 0.7, 0)),
    "spine": ("hips", (0, 0.785, 0)),
    "chest": ("spine", (0, 0.86, 0)),
    "fan": ("chest", FAN),
    "neck": ("chest", (0, 1.235, 0)),
    "head": ("neck", (0, 1.275, 0)),
}


def finger_joints(name: str):
    y = WRIST[1] - 0.092
    return [(WRIST[0], y - s * LENGTHS[name], WRIST[2] + FINGERS[name]) for s in (0, 0.036, 0.062, 0.085)]


def add_joints() -> None:
    for side, sign in (("L", 1), ("R", -1)):
        def j(name, parent, p):
            JOINTS[name + side] = (parent, (p[0] * sign, p[1], p[2]))

        j("clavicle", "chest", (0.08, 1.135, 0))
        j("arm", "clavicle" + side, SHOULDER)
        j("fore", "arm" + side, ELBOW)
        j("hand", "fore" + side, WRIST)
        for digit, points in [*((f, finger_joints(f)) for f in FINGERS), ("thumb", THUMB)]:
            parent = "hand" + side
            for k, p in enumerate(points[:3]):
                j(f"{digit}{k}", parent, p)
                parent = f"{digit}{k}{side}"
        j("thigh", "hips", HIP)
        j("shin", "thigh" + side, KNEE)
        j("foot", "shin" + side, ANKLE)
        j("toe", "foot" + side, TOE)


add_joints()

CANDY = srgb("#ff8a1f")
MILK = srgb("#f6f5f0")
SILVER = srgb("#d3d8df")
DARK = srgb("#8f97a3")
INK = srgb("#1a2030")
BOARD = srgb("#1f7a4a")
SMOKE = srgb("#fff3e2")
GILT = srgb("#ffcf6b")
RAINBOW = [srgb(c) for c in ("#f4f4ee", "#e2452a", "#ffd23e", "#3c9f38", "#2b74e4", "#7a4fd0", "#f4f4ee", "#e2452a", "#ffd23e", "#2b74e4")]

FINE = True


def n(count: int, least=5) -> int:
    return count if FINE else max(least, round(count * 0.3))


# ---------------------------------------------------------------- body

CHEST = [(1.262, 0, 0), (1.261, 0.07, 0.065), (1.25, 0.112, 0.1), (1.222, 0.152, 0.133), (1.17, 0.188, 0.16), (1.08, 0.213, 0.179), (0.98, 0.218, 0.184), (0.905, 0.2, 0.172), (0.862, 0.174, 0.152), (0.842, 0.15, 0.132), (0.84, 0.13, 0.115)]
PELVIS = [(0.782, 0.115, 0.1), (0.782, 0.138, 0.122), (0.772, 0.154, 0.136), (0.735, 0.171, 0.149), (0.688, 0.164, 0.144), (0.645, 0.122, 0.116), (0.618, 0.06, 0.064), (0.612, 0, 0)]


def wall(y, inset=0.0):
    """Half-widths of the chest shell at a height, for things that sit against it."""
    ys, xs, zs = zip(*CHEST[1:])
    return pchip(ys, xs, y) - inset, pchip(ys, zs, y) - inset


def box(material, group, centre, size, weights, color, bevel=0.12):
    """A block with softened corners."""
    x, y, z = size
    k = [(-1, 0), (-1, 1 - bevel), (-1 + bevel, 1), (1 - bevel, 1), (1, 1 - bevel), (1, 0)]
    e = 2 / 9
    th = np.arange(16) * TAU / 16
    c, s = np.sign(np.sin(th)) * np.abs(np.sin(th)) ** e, np.sign(np.cos(th)) * np.abs(np.cos(th)) ** e
    P = np.stack([np.stack([centre[0] + x / 2 * w * c, centre[1] + y / 2 * w * s, np.full(16, centre[2] + z / 2 * h)], -1) for h, w in k])
    grid(material, group, P, weights, color)


def torso():
    loft("shell", "torso", CHEST, "chest", n(72), n(34, 14), seams=(1.197,) if FINE else (), ribs=(math.pi / 2, 3 * math.pi / 2) if FINE else (), power=2.2, depth=0.0016, color=CANDY)
    loft("shell", "torso", PELVIS, "hips", n(56), n(22, 10), power=2.3, color=CANDY)
    for i in range(3):
        k = i / 2
        y = 0.832 - 0.021 * i
        w = {"chest": max(0.0, 1 - 2 * k), "spine": 1 - abs(2 * k - 1), "hips": max(0.0, 2 * k - 1)}
        r = (0.146, 0.128)
        loft("rubber", "torso", [(y + 0.013, r[0] - 0.022, r[1] - 0.022), (y + 0.009, r[0] - 0.004, r[1] - 0.004), (y, *r), (y - 0.009, r[0] - 0.004, r[1] - 0.004), (y - 0.013, r[0] - 0.022, r[1] - 0.022)], w, n(44), n(9, 5), color=MILK)
    # The power lamp that breathes.
    x, y, z = LAMP
    ball("silver", "torso", (x, y, z), 0.03, "chest", SILVER, n(36), n(12), (1.0, 0.62, 0.3))
    ball("lamp", "torso", (x, y, z + 0.0035), 0.0235, "chest", (1, 1, 1), n(32), n(12), (1.0, 0.56, 0.36))
    if not FINE:
        return
    for s in (-1, 1):
        for y in (1.1, 0.93):
            rx, _ = wall(y)
            ball("silver", "torso", (s * (rx - 0.001), y, 0.018), 0.0085, "chest", SILVER, 14, 6, (0.35, 1, 1))
    # Louvres across the back.
    for i in range(5):
        y = 1.12 - 0.026 * i
        half = 0.07 - 0.006 * abs(i - 2)
        x = np.linspace(-half, half, 14)
        rx, rz = wall(y)
        P = np.stack([x, np.full(14, y), -rz * (1 - np.abs(x / rx) ** 2.2) ** (1 / 2.2) - 0.0005], -1)
        sweep("rubber", "torso", P, 0.0042, 0.0024, "chest", INK, 8, up=(0, 0, -1))


def works():
    """What the shell lets you see: a ribcage round a fan, a rainbow of ribbon cable and a board."""
    for i, y in enumerate((1.17, 1.115, 1.055, 0.995, 0.935, 0.885)):
        for s in (-1, 1):
            a = np.linspace(math.pi * 0.985, 0.62 + 0.05 * i, 30)
            low = np.maximum(y - 0.05 * smooth(-a, -math.pi, -0.7), 0.868)
            rx, rz = wall(low, 0.016)
            e = 2 / 2.2
            P = np.stack([s * rx * np.sin(a) ** e, low, rz * np.sign(np.cos(a)) * np.abs(np.cos(a)) ** e], -1)
            taper = 0.0085 * (0.45 + 0.55 * smooth(a, 0.6, 1.4))
            sweep("guts", "works", P, taper, 0.0042, "chest", srgb("#ffb066"), 8, up=(0, 1, 0))
    capsule("silver", "works", (0, 1.24, -0.115), (0, 0.86, -0.12), 0.012, 0.012, "chest", SILVER, 14)
    for i in range(9):
        ball("silver", "works", (0, 1.2 - 0.04 * i, -0.117), 0.019, "chest", SILVER, 16, 8, (1.1, 0.55, 1))

    # The fan, in a ring on three struts.
    x, y, z = FAN
    ring((x, y, z), 0.099, 0.0072, "chest", SILVER, "silver", "works", 56, 10)
    ring((x, y, z - 0.024), 0.099, 0.005, "chest", DARK, "silver", "works", 48, 8)
    for i in range(3):
        a = TAU * (i / 3 + 0.08)
        sweep("silver", "works", np.array([(x + r * math.sin(a), y + r * math.cos(a), z - 0.026) for r in (0.0, 0.05, 0.1)]), 0.005, 0.0035, "chest", DARK, 8, up=(0, 0, 1))
    r = np.linspace(0.019, 0.088, 9)[:, None]
    for i in range(7):
        k = np.linspace(-1, 1, 9)[None]
        a = TAU * i / 7 + 0.3 * smooth(r, 0.02, 0.09) + k * (0.34 - 0.06 * smooth(r, 0.05, 0.09))
        d = z - 0.006 + 0.0135 * k * (1.1 - 5 * r)
        P = np.stack([x + r * np.sin(a), y + r * np.cos(a), np.broadcast_to(d, a.shape)], -1)
        tone = SMOKE * (0.86 + 0.14 * k[..., None])
        for off, flip in ((0.0012, 1), (-0.0012, -1)):
            grid("guts", "works", P + (0, 0, off), "fan", tone, closed=False, toward=(0, 0, flip))
    ball("silver", "works", (x, y, z + 0.002), 0.023, "fan", SILVER, 28, 12, (1, 1, 0.62))
    ball("guts", "works", (x, y, z + 0.0145), 0.0085, "fan", srgb("#2b74e4"), 18, 8, (1, 1, 0.4))

    # The ribbon leaves the neck, folds over the fan and goes down past the hip.
    way = np.array([(-0.012, 1.25, 0.0), (-0.012, 1.216, 0.052), (-0.03, 1.178, 0.095), (-0.075, 1.142, 0.108), (-0.118, 1.092, 0.104), (-0.142, 1.03, 0.09), (-0.147, 0.965, 0.078), (-0.13, 0.905, 0.074), (-0.1, 0.862, 0.06), (-0.07, 0.83, 0.03)])
    t = np.linspace(0, len(way) - 1, 58)
    path = np.stack([pchip(np.arange(len(way)), way[:, k], t) for k in range(3)], -1)
    flat = np.stack([np.interp(t, [0, 2, 4, 7, 9], c) for c in ((1, 0.8, 0.45, 0.35, 0.9), (0, 0.5, 0.25, -0.3, 0), (0, -0.15, -0.8, -0.85, 0.2))], -1)
    flat /= np.linalg.norm(flat, axis=1, keepdims=True)
    for i, tint in enumerate(RAINBOW):
        sweep("guts", "works", path + flat * (i - 4.5) * 0.0062, 0.0034, 0.0034, "chest", tint, 6)

    # The board stands behind the fan.
    z = -0.062
    box("guts", "works", (0, 1.03, z), (0.25, 0.27, 0.006), "chest", BOARD)
    for cx, cy, w, h in ((0.075, 1.125, 0.05, 0.05), (-0.07, 1.12, 0.062, 0.03), (0.08, 0.93, 0.042, 0.034), (-0.085, 0.945, 0.03, 0.05)):
        box("guts", "works", (cx, cy, z + 0.009), (w, h, 0.012), "chest", INK)
        for s in (-1, 1):
            for k in range(5):
                box("silver", "works", (cx + s * w * 0.53, cy + h * (k / 4 - 0.5) * 0.8, z + 0.005), (0.007, 0.0036, 0.004), "chest", SILVER)
    for cx, cy, tint in ((0.02, 1.155, GILT), (0.036, 1.135, srgb("#2b74e4")), (0.118, 1.06, GILT), (0.118, 1.03, GILT), (-0.118, 1.06, srgb("#2b74e4"))):
        capsule("guts", "works", (cx, cy, z), (cx, cy, z + 0.03), 0.0095, 0.0095, "chest", tint, 14)

    # One clean bone in each limb. The body carries the detail.
    for right in (False, True):
        mirror(right)
        for a, b, bone in ((SHOULDER, ELBOW, "armL"), (ELBOW, WRIST, "foreL"), (HIP, KNEE, "thighL"), (KNEE, ANKLE, "shinL")):
            capsule("silver", "works", a, b, 0.017, 0.014, bone, SILVER, 14)
    mirror(False)


def head():
    # A brushed cup the globe sits in, over a rubber gasket.
    loft("rubber", "torso", [(1.272, 0.088, 0.088), (1.27, 0.108, 0.106), (1.262, 0.118, 0.115), (1.252, 0.119, 0.116), (1.244, 0.105, 0.102)], {"neck": 0.6, "chest": 0.4}, n(56), n(11, 6), color=MILK)
    cup = [(1.266, 0.09), (1.267, 0.112), (1.272, 0.128), (1.288, 0.1385), (1.312, 0.1465), (1.327, 0.1515), (1.3325, 0.1515), (1.334, 0.1485), (1.33, 0.143)]
    loft("silver", "head", [(y, r, r) for y, r in cup], "head", n(80), n(22, 10), color=SILVER)
    a = np.linspace(0, math.pi, n(52, 18))
    ball("globe", "head", (0, GLOBE, 0), RADIUS, "head", (1, 1, 1), n(88, 32), len(a))


# ---------------------------------------------------------------- limbs


def arm():
    x, _, z = SHOULDER
    ball("silver", "arm", SHOULDER, 0.054, "armL", SILVER, n(30), n(16))
    loft("shell", "arm", [(1.206, 0, 0, x, z), (1.2045, 0.024, 0.026, x, z), (1.194, 0.05, 0.053, x, z), (1.17, 0.0725, 0.076, x, z), (1.13, 0.0815, 0.085, x + 0.001, z), (1.08, 0.0775, 0.081, x + 0.001, z), (1.02, 0.0655, 0.069, x, z), (0.965, 0.0575, 0.06, x, z), (0.94, 0.0545, 0.057, x, z), (0.934, 0.049, 0.0515, x, z), (0.934, 0.036, 0.038, x, z)], "armL", n(36), n(24, 10), power=2.1, color=CANDY)
    hoop("silver", "arm", (x, 0.9365, z), 0.0465, 0.0485, 0.0055, "armL", SILVER, n(34), n(8))
    ball("silver", "arm", ELBOW, 0.0415, "foreL", SILVER, n(28), n(16))
    for s in (-1, 1):
        ball("rubber", "arm", (x + s * 0.039, ELBOW[1], z), 0.0165, "foreL", MILK, n(20), 6, (0.35, 1, 1))
    loft("shell", "arm", [(0.86, 0.036, 0.038, x, z), (0.86, 0.049, 0.051, x, z), (0.853, 0.056, 0.0585, x, z), (0.82, 0.064, 0.067, x, z), (0.775, 0.0665, 0.07, x, z), (0.735, 0.063, 0.0665, x, z), (0.722, 0.058, 0.0615, x, z), (0.722, 0.04, 0.043, x, z)], "foreL", n(36), n(20, 9), power=2.1, color=CANDY)
    loft("rubber", "arm", [(0.7225, 0.04, 0.043, x, z), (0.7225, 0.0565, 0.06, x, z), (0.718, 0.061, 0.0645, x, z), (0.71, 0.061, 0.0645, x, z), (0.7055, 0.0565, 0.06, x, z), (0.7055, 0.036, 0.039, x, z)], "foreL", n(36), n(10, 6), color=MILK)
    ball("silver", "arm", WRIST, 0.0305, "handL", SILVER, n(24), n(14))
    hand()


def hand():
    x, wy, z = WRIST

    def cup(P, th, y):
        inner = np.clip(-np.sin(th), 0, 1)[None]
        t = smooth(y, wy - 0.028, wy - 0.06)[:, None] * (1 - smooth(y, wy - 0.084, wy - 0.1)[:, None])
        P[..., 0] += 0.006 * inner * t
        return P

    palm = [(0.008, 0, 0), (0.008, 0.015, 0.019), (0.013, 0.021, 0.03), (0.024, 0.0245, 0.0395), (0.046, 0.0255, 0.0465), (0.07, 0.0238, 0.0485), (0.089, 0.0205, 0.0465), (0.0975, 0.0155, 0.042), (0.101, 0.007, 0.033), (0.1015, 0, 0)]
    loft("shell", "arm", [(wy - d, rx, rz, x, z) for d, rx, rz in palm], "handL", n(34), n(20, 9), power=2.4, shape=cup, color=CANDY)
    for name, r in {"index": 0.0168, "middle": 0.0174, "ring": 0.0164, "thumb": 0.0182}.items():
        j = THUMB if name == "thumb" else finger_joints(name)
        for k in range(3):
            tip = k == 2
            capsule("rubber" if tip else "shell", "arm", j[k], j[k + 1], r * (1.03 if tip else 1.0 - 0.02 * k), r * (0.96 if tip else 0.97 - 0.02 * k), f"{name}{k}L", MILK if tip else CANDY, n(16, 7))
            if FINE:
                ball("silver", "arm", j[k], r * 0.94, f"{name}{k}L", SILVER, 14, 8)


def leg():
    x = HIP[0]
    ball("silver", "legs", HIP, 0.064, "thighL", SILVER, n(28), n(14))
    loft("shell", "legs", [(0.655, 0.04, 0.045, x, 0), (0.655, 0.064, 0.07, x, 0), (0.647, 0.077, 0.083, x, 0), (0.6, 0.0845, 0.0905, x, 0.001), (0.53, 0.081, 0.086, x, 0.002), (0.46, 0.07, 0.074, x, 0.001), (0.432, 0.064, 0.068, x, 0), (0.425, 0.057, 0.061, x, 0), (0.425, 0.04, 0.043, x, 0)], "thighL", n(40), n(22, 9), power=2.1, color=CANDY)
    hoop("silver", "legs", (x, 0.4275, 0), 0.0545, 0.058, 0.0062, "thighL", SILVER, n(36), n(8))
    ball("silver", "legs", KNEE, 0.0505, "shinL", SILVER, n(30), n(16))
    ball("rubber", "legs", (x, KNEE[1], 0.031), 0.036, "shinL", MILK, n(28), n(12), (0.98, 1.06, 0.78))
    # The shins flare into bell-bottoms.
    loft("shell", "legs", [(0.338, 0.042, 0.045, x, 0), (0.338, 0.056, 0.06, x, 0), (0.33, 0.0635, 0.068, x, 0), (0.29, 0.07, 0.0755, x, 0), (0.23, 0.0735, 0.08, x, 0), (0.17, 0.0805, 0.088, x, -0.001), (0.135, 0.0865, 0.0945, x, -0.002), (0.126, 0.0845, 0.0925, x, -0.002), (0.128, 0.07, 0.077, x, -0.002)], "shinL", n(40), n(22, 9), power=2.1, color=CANDY)
    hoop("rubber", "legs", (x, 0.1275, -0.002), 0.082, 0.0895, 0.0065, "shinL", MILK, n(40), n(8))
    ball("silver", "legs", ANKLE, 0.047, "footL", SILVER, n(24), n(12))
    shoe()


def shoe():
    bend = lambda P: {"toeL": smooth(P[..., 2], 0.08, 0.125), "footL": 1 - smooth(P[..., 2], 0.08, 0.125)}
    x = HIP[0]
    upper = [(-0.098, 0.004, 0.05, 0.06), (-0.094, 0.034, 0.042, 0.082), (-0.08, 0.055, 0.036, 0.104), (-0.05, 0.068, 0.034, 0.12), (0.0, 0.073, 0.033, 0.125), (0.045, 0.076, 0.033, 0.119), (0.09, 0.081, 0.033, 0.104), (0.135, 0.079, 0.033, 0.091), (0.17, 0.064, 0.034, 0.073), (0.19, 0.036, 0.037, 0.056), (0.196, 0.005, 0.042, 0.047)]
    along("shell", "legs", x, upper, bend, CANDY, n(38, 16), n(30, 14), 0.4, 2.3)
    sole = [(-0.112, 0.005, 0.012, 0.036), (-0.108, 0.036, 0.003, 0.045), (-0.09, 0.061, 0, 0.048), (-0.04, 0.076, 0, 0.046), (0.03, 0.08, 0, 0.044), (0.1, 0.09, 0, 0.044), (0.15, 0.0855, 0.001, 0.046), (0.185, 0.066, 0.005, 0.05), (0.206, 0.035, 0.013, 0.051), (0.2125, 0.005, 0.024, 0.043)]
    along("rubber", "legs", x, sole, bend, MILK, n(38, 16), n(30, 14), 0.3, 3)
    # The insole shows through the upper, so it is not white.
    piece = sculpt.PIECES[-1]
    piece.color[(piece.verts[:, 1] > 0.04) & (np.abs(np.abs(piece.verts[:, 0]) - x) < 0.05)] = CANDY * 0.55
    if FINE:
        band = [(-0.114, 0.005, 0.02, 0.025), (-0.11, 0.0375, 0.0185, 0.0265), (-0.09, 0.0625, 0.018, 0.027), (-0.04, 0.0775, 0.018, 0.027), (0.03, 0.0815, 0.018, 0.027), (0.1, 0.0915, 0.018, 0.027), (0.15, 0.087, 0.0185, 0.0275), (0.186, 0.0675, 0.0205, 0.0295), (0.2075, 0.0365, 0.0235, 0.0325), (0.2145, 0.005, 0.0265, 0.031)]
        along("silver", "legs", x, band, bend, DARK, 38, 30, 1, 5)
        for i in range(2):
            s = np.linspace(-1, 1, 12)
            zed = 0.03 + 0.032 * i
            P = np.stack([x + 0.052 * s, 0.121 - 0.007 * i - 0.022 * np.abs(s) ** 2.4, np.full(12, zed)], -1)
            sweep("rubber", "legs", P, 0.0095, 0.0048, "footL", MILK, 8, up=(0, 1, 0))


# ---------------------------------------------------------------- export

MATERIALS = {
    "shell": dict(roughness=0.18, coat=1.0),
    "guts": dict(roughness=0.5),
    "silver": dict(roughness=0.3, metallic=1.0),
    "rubber": dict(roughness=0.55),
    "globe": dict(roughness=0.05),
    "lamp": dict(roughness=0.4, emit=(1, 1, 1)),
}


def main():
    global FINE
    for FINE, name in ((True, "performer.glb"), (False, "performer-lite.glb")):
        sculpt.PIECES.clear()
        torso()
        head()
        if FINE:
            works()
        for right in (False, True):
            mirror(right)
            arm()
            leg()
        mirror(False)
        bake_occlusion(rays=28 if FINE else 40, strength=0.55, skip=("globe", "lamp"))
        build(OUT / name, JOINTS, MATERIALS)


main()
