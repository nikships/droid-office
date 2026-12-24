"""Sculpts WHITEPILL's headliner, a droid whose head is the white pill, and exports
src/client/public/whitepill/performer.glb.

    /Applications/Blender.app/Contents/MacOS/Blender --background --python tools/whitepill/performer.py [-- --turntable DIR]

Start the binary inside Blender.app: through the Homebrew symlink it cannot find its own scripts.

Everything is authored in the client's axes (metres, +y up, +z the way the headliner faces, +x its
left), so a joint here is the same triple the rig in `whitepill/performer/` reads. There is one
skinned mesh per material. Porcelain is weighted rigidly to one bone; the cape is smooth.
"""
import math
import sys
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools/concert"))
from sculpt import GRAPHITE, WHITE, along, ball, bake_occlusion, build, capsule, grid, hoop, loft, mirror, pchip, ring, smooth, srgb, sweep  # noqa: E402

OUT = ROOT / "src/client/public/whitepill/performer.glb"
TAU = math.tau
# Drawn at the proportions that look right, then exported at this scale to stand exactly 1.8 m.
TOP = 1.84
SIZE = 1.8 / TOP

# ---------------------------------------------------------------- skeleton

JOINTS: dict[str, tuple[str | None, tuple[float, float, float]]] = {
    "hips": (None, (0, 0.97, 0)),
    "spine": ("hips", (0, 1.06, 0)),
    "chest": ("spine", (0, 1.15, 0)),
    "glyph": ("chest", (0, 1.283, 0.1335)),
    "neck": ("chest", (0, 1.395, 0)),
    "head": ("neck", (0, 1.45, 0)),
}
SHOULDER, ELBOW, WRIST = (0.194, 1.335, 0), (0.194, 1.075, 0), (0.194, 0.845, 0)
HIP, KNEE, ANKLE, TOE = (0.092, 0.93, 0), (0.092, 0.51, 0), (0.092, 0.098, -0.012), (0.092, 0.03, 0.1)
HAND = 1.14
FINGERS = {"index": 0.0226, "middle": 0.0076, "ring": -0.0074, "pinky": -0.0213}
LENGTHS = {"index": 1.02, "middle": 1.1, "ring": 1.03, "pinky": 0.86}
THUMB = [tuple(WRIST[i] + HAND * d[i] for i in range(3)) for d in ((-0.008, -0.030, 0.020), (-0.016, -0.060, 0.0395), (-0.020, -0.089, 0.0505), (-0.023, -0.114, 0.057))]
CAPE_CHAINS = 7


def finger_joints(name: str):
    size = LENGTHS[name] * HAND
    y = WRIST[1] - 0.088 * HAND + (0.006 if name == "pinky" else 0)
    return [(WRIST[0], y - s, WRIST[2] + FINGERS[name] * HAND) for s in (0, 0.036 * size, 0.062 * size, 0.084 * size)]


def add_joints() -> None:
    for side, sign in (("L", 1), ("R", -1)):
        def j(name, parent, p):
            JOINTS[name + side] = (parent, (p[0] * sign, p[1], p[2]))

        j("clavicle", "chest", (0.05, 1.345, 0))
        j("arm", "clavicle" + side, SHOULDER)
        j("fore", "arm" + side, ELBOW)
        j("hand", "fore" + side, WRIST)
        for digit, points in [*((f, finger_joints(f)) for f in FINGERS), ("thumb", THUMB)]:
            parent = "hand" + side
            # Joint 3 is the very tip. Nothing is weighted to it; the client aims the grip with it.
            for k, p in enumerate(points):
                j(f"{digit}{k}", parent, p)
                parent = f"{digit}{k}{side}"
        j("thigh", "hips", HIP)
        j("shin", "thigh" + side, KNEE)
        j("foot", "shin" + side, ANKLE)
        j("toe", "foot" + side, TOE)


add_joints()

# ---------------------------------------------------------------- mesh kit


GOLD = srgb("#e8b56a")
INK = srgb("#120d14")
ORANGE = srgb("#ee6018")
POPPY = srgb("#f0523a")
LINING = srgb("#d23a1c")


# ---------------------------------------------------------------- torso


CHEST = [(1.41, 0.0, 0.0), (1.409, 0.0458, 0.048), (1.402, 0.0824, 0.075), (1.385, 0.1153, 0.097), (1.35, 0.1409, 0.116), (1.3, 0.1519, 0.126), (1.25, 0.1482, 0.125), (1.2, 0.1308, 0.114), (1.16, 0.118, 0.098), (1.145, 0.106, 0.09), (1.141, 0.098, 0.083), (1.141, 0.0, 0.0)]


def torso():
    loft("porcelain", "torso", CHEST, "chest", 60, 30, seams=(1.378, 1.186), ribs=(math.pi / 2, 3 * math.pi / 2, math.pi), power=2.35)
    # The chest medallion: an ink dish in a gold ring. The client sets the office glyph into it.
    x, y, z = JOINTS["glyph"][1]
    ball("joint", "torso", (x, y, z - 0.0075), 0.043, "chest", INK, 36, 6, (1, 1, 0.13))
    ring((x, y, z - 0.0055), 0.0445, 0.0045, "chest", ORANGE)
    # Ink bellows let the waist bend.
    for i in range(5):
        k = i / 4
        y = 1.137 - 0.0225 * i
        w = {"chest": max(0.0, 1 - 2 * k), "spine": 1 - abs(2 * k - 1), "hips": max(0.0, 2 * k - 1)}
        rx, rz = 0.092 + 0.006 * abs(2 * k - 1), 0.08 + 0.005 * abs(2 * k - 1)
        loft("joint", "torso", [(y + 0.013, rx - 0.012, rz - 0.012), (y + 0.009, rx - 0.002, rz - 0.002), (y, rx, rz), (y - 0.009, rx - 0.002, rz - 0.002), (y - 0.013, rx - 0.012, rz - 0.012)], w, 36, 7, color=GRAPHITE)
    loft("porcelain", "torso", [(1.046, 0.0, 0.0), (1.046, 0.088, 0.078), (1.042, 0.1, 0.088), (1.025, 0.116, 0.1), (0.985, 0.128, 0.108), (0.94, 0.122, 0.104), (0.9, 0.092, 0.088), (0.874, 0.05, 0.056), (0.868, 0.0, 0.0)], "hips", 48, 22, seams=(1.012,), ribs=(math.pi / 2, 3 * math.pi / 2), power=2.4)
    sweep("joint", "torso", np.stack([np.linspace(-0.032, 0.032, 12), np.full(12, 0.986), 0.1115 - 0.7 * np.linspace(-0.032, 0.032, 12) ** 2], -1), 0.0085, 0.0045, "hips", ORANGE, 12, up=(0, 0, 1))
    for i in range(3):
        k = i / 2
        y = 1.413 + 0.017 * i
        loft("joint", "torso", [(y + 0.011, 0.034, 0.034), (y + 0.007, 0.046, 0.046), (y, 0.049, 0.049), (y - 0.007, 0.046, 0.046), (y - 0.011, 0.034, 0.034)], {"neck": 1 - k * 0.7, "head": k * 0.7}, 32, 7, color=GRAPHITE)


# ---------------------------------------------------------------- head

CAP, SHELL = 0.1495, 0.143
JOIN, BOTTOM = 1.612, 1.424
EYE_Y = 1.7


def head():
    """A capsule: the cap slides over the shell and a glowing band sits in the join."""
    cols = 80

    def half(profile, seam=()):
        pr = np.array(profile)
        th = -math.pi + np.arange(cols) * TAU / cols
        P = np.stack([pr[:, 1:2] * np.sin(th), np.broadcast_to(pr[:, :1], (len(pr), cols)), pr[:, 1:2] * np.cos(th)], -1)
        # Decimetres along the shell from between the eyes, so the client can draw them undistorted.
        arc = np.linspace(-math.pi, math.pi, cols + 1) * CAP / 0.1
        uv = np.stack(np.broadcast_arrays(arc[None], (pr[:, :1] - EYE_Y) / 0.1), -1)
        grid("head", "head", P, "head", WHITE, uv=uv)

    k = np.linspace(0, math.pi / 2, 26)
    lip = JOIN + 0.0055
    half([(TOP - CAP + CAP * math.cos(a), CAP * math.sin(a)) for a in k] + [(y, CAP) for y in np.linspace(TOP - CAP, lip + 0.003, 8)[1:]] + [(lip + 0.0008, CAP - 0.0008), (lip, CAP - 0.003), (lip, CAP - 0.02)])
    lip = JOIN - 0.0055
    half([(lip, SHELL - 0.02), (lip, SHELL - 0.003), (lip - 0.0008, SHELL - 0.0008)] + [(y, SHELL) for y in np.linspace(lip - 0.003, BOTTOM + SHELL, 6)] + [(BOTTOM + SHELL - SHELL * math.sin(a), SHELL * math.cos(a)) for a in np.linspace(0, math.pi / 2, 24)[1:]])
    a = np.linspace(-math.pi / 2, math.pi / 2, 9)
    r = 0.5 * (CAP + SHELL)
    band = [(JOIN + 0.0068, r - 0.016)] + [(JOIN - 0.0062 * math.sin(t), r - 0.0016 + 0.0042 * math.cos(t)) for t in a] + [(JOIN - 0.0068, r - 0.016)]
    loft("seam", "head", [(y, w, w) for y, w in band], "head", 84, 12, color=(1, 1, 1))


# ---------------------------------------------------------------- arms


def arm():
    x, _, z = SHOULDER
    ball("joint", "arm", SHOULDER, 0.05, "armL", GRAPHITE, 20, 10)
    loft("porcelain", "arm", [(1.4, 0.0, 0.0, x, z), (1.3985, 0.018, 0.018, x, z), (1.39, 0.04, 0.041, x, z), (1.37, 0.0585, 0.06, x + 0.002, z), (1.335, 0.068, 0.07, x + 0.004, z), (1.3, 0.068, 0.07, x + 0.004, z), (1.268, 0.0625, 0.0645, x + 0.003, z), (1.262, 0.0585, 0.0605, x + 0.003, z), (1.264, 0.046, 0.048, x + 0.002, z)], "armL", 36, 20, seams=(1.285,), ribs=(math.pi / 2,))
    loft("porcelain", "arm", [(1.285, 0.034, 0.034, x, z), (1.28, 0.04, 0.041, x, z), (1.2, 0.0405, 0.042, x, z), (1.14, 0.0375, 0.039, x, z), (1.112, 0.035, 0.0365, x, z), (1.1065, 0.031, 0.032, x, z), (1.1065, 0, 0, x, z)], "armL", 28, 14, seams=(1.135,), ribs=(math.pi / 2,))
    hoop("joint", "arm", (x, 1.108, z), 0.0325, 0.034, 0.0024, "armL", ORANGE, 28, 6)
    ball("joint", "arm", ELBOW, 0.0325, "foreL", GRAPHITE, 22, 12)
    for s in (-1, 1):
        ball("joint", "arm", (x + s * 0.0305, ELBOW[1], z), 0.0135, "foreL", GOLD, 18, 6, (0.35, 1, 1))
    # A broad gauntlet gives the forearm its weight.
    loft("porcelain", "arm", [(1.049, 0, 0, x, z), (1.049, 0.034, 0.035, x, z), (1.044, 0.041, 0.0425, x, z), (1.02, 0.0465, 0.049, x, z), (0.975, 0.047, 0.05, x, z), (0.92, 0.0405, 0.0435, x, z), (0.885, 0.0345, 0.0375, x, z), (0.872, 0.033, 0.036, x, z), (0.867, 0.0285, 0.0315, x, z), (0.867, 0, 0, x, z)], "foreL", 32, 19, seams=(1.028, 0.897), ribs=(math.pi / 2, 3 * math.pi / 2))
    hoop("joint", "arm", (x, 0.8685, z), 0.0295, 0.0325, 0.0022, "foreL", ORANGE, 32, 6)
    ball("joint", "arm", WRIST, 0.0235, "handL", GRAPHITE, 24, 14)
    hand()


def hand():
    x, wy, z = WRIST

    def cup(P, th, y):
        # Hollow the palm on the inner side and lift the heel of the thumb.
        inner = np.clip(-np.sin(th), 0, 1)[None]
        t = smooth(y, wy - 0.022, wy - 0.057)[:, None] * (1 - smooth(y, wy - 0.085, wy - 0.102)[:, None])
        P[..., 0] += 0.0048 * inner * t
        P[..., 0] -= 0.005 * inner * np.exp(-(((P[..., 2] - z - 0.02) / 0.015) ** 2)) * np.exp(-(((P[..., 1] - wy + 0.039) / 0.025) ** 2))
        return P

    palm = [(0.012, 0, 0, 0), (0.012, 0.0095, 0.0105, 0), (0.0145, 0.0128, 0.0162, 0), (0.021, 0.0142, 0.0205, 0.001), (0.04, 0.0146, 0.0268, 0.002), (0.062, 0.0137, 0.0308, 0.001), (0.078, 0.012, 0.0308, 0), (0.0855, 0.0098, 0.029, 0), (0.0885, 0.004, 0.0235, 0), (0.089, 0, 0, 0)]
    loft("porcelain", "arm", [(wy - HAND * d, HAND * rx, HAND * rz, x, z + HAND * cz) for d, rx, rz, cz in palm], "handL", 36, 24, power=2.5, shape=cup)
    digits = {"index": 0.0078, "middle": 0.0081, "ring": 0.0077, "pinky": 0.0068, "thumb": 0.0096}
    for name, r in digits.items():
        j = THUMB if name == "thumb" else finger_joints(name)
        taper = [HAND * r * k for k in (1.0, 0.94, 0.88, 0.78)]
        for k in range(3):
            capsule("porcelain", "arm", j[k], j[k + 1], taper[k], taper[k + 1], f"{name}{k}L", cols=16)
            ball("joint", "arm", j[k], taper[k] * 0.9, f"{name}{k}L", cols=14, rows=8)


# ---------------------------------------------------------------- legs


def leg():
    x = HIP[0]
    ball("joint", "legs", HIP, 0.058, "thighL", GRAPHITE, 20, 10)
    loft("porcelain", "legs", [(0.905, 0, 0, x, 0), (0.905, 0.046, 0.05, x, 0), (0.899, 0.0565, 0.063, x, 0), (0.86, 0.0635, 0.072, x, 0.001), (0.78, 0.0645, 0.0735, x, 0.002), (0.67, 0.0575, 0.065, x, 0.002), (0.58, 0.051, 0.0565, x, 0.001), (0.556, 0.0485, 0.0535, x, 0), (0.55, 0.043, 0.048, x, 0), (0.55, 0, 0, x, 0)], "thighL", 32, 16, seams=(0.83, 0.585), ribs=(math.pi / 2, 3 * math.pi / 2))
    hoop("joint", "legs", (x, 0.552, 0), 0.0445, 0.0495, 0.0028, "thighL", ORANGE, 30, 6)
    ball("joint", "legs", KNEE, 0.046, "shinL", GRAPHITE, 24, 14)
    # Knee cap.
    ball("porcelain", "legs", (x, KNEE[1] - 0.002, 0.03), 0.034, "shinL", WHITE, 24, 12, (0.95, 1.12, 0.72))
    for s in (-1, 1):
        ball("joint", "legs", (x + s * 0.0435, KNEE[1], 0), 0.018, "shinL", GOLD, 18, 6, (0.32, 1, 1))
    # Shin guards flare into the boots.
    loft("porcelain", "legs", [(0.472, 0, 0, x, 0), (0.472, 0.041, 0.043, x, 0), (0.466, 0.0485, 0.052, x, 0), (0.42, 0.054, 0.061, x, -0.003), (0.36, 0.0545, 0.063, x, -0.005), (0.28, 0.0495, 0.0575, x, -0.005), (0.21, 0.0485, 0.056, x, -0.006), (0.165, 0.052, 0.0595, x, -0.007), (0.142, 0.0545, 0.062, x, -0.008), (0.135, 0.05, 0.0575, x, -0.008), (0.14, 0.036, 0.042, x, -0.008)], "shinL", 32, 20, seams=(0.44, 0.182), ribs=(math.pi / 2, 3 * math.pi / 2))
    hoop("joint", "legs", (x, 0.1735, -0.007), 0.0525, 0.0602, 0.0026, "shinL", ORANGE, 32, 6)
    ball("joint", "legs", ANKLE, 0.041, "footL", GRAPHITE, 20, 10)
    boot()


def boot():
    bend = lambda P: {"toeL": smooth(P[..., 2], 0.075, 0.115), "footL": 1 - smooth(P[..., 2], 0.075, 0.115)}
    along("porcelain", "legs", HIP[0], [(-0.078, 0.003, 0.045, 0.052), (-0.0755, 0.022, 0.034, 0.066), (-0.066, 0.038, 0.027, 0.083), (-0.04, 0.0475, 0.0235, 0.1), (0.0, 0.0505, 0.0225, 0.1035), (0.035, 0.0515, 0.022, 0.093), (0.07, 0.054, 0.0215, 0.079), (0.105, 0.0555, 0.0215, 0.0715), (0.135, 0.0505, 0.0215, 0.062), (0.155, 0.038, 0.022, 0.05), (0.166, 0.02, 0.025, 0.039), (0.169, 0.003, 0.029, 0.032)], bend, WHITE, 32, 26, 0.4, 2.5)
    along("joint", "legs", HIP[0], [(-0.08, 0.004, 0.02, 0.027), (-0.076, 0.027, 0.0185, 0.0285), (-0.06, 0.0435, 0.0175, 0.029), (0.0, 0.0535, 0.0165, 0.0285), (0.07, 0.057, 0.016, 0.028), (0.11, 0.0585, 0.016, 0.028), (0.145, 0.048, 0.0165, 0.0285), (0.166, 0.026, 0.018, 0.028), (0.173, 0.004, 0.02, 0.026)], bend, ORANGE, 28, 18, 0.35, 3)
    along("joint", "legs", HIP[0], [(-0.077, 0.004, 0.0, 0.018), (-0.073, 0.027, 0.0, 0.019), (-0.056, 0.042, 0.0, 0.019), (0.0, 0.0515, 0.0, 0.0185), (0.07, 0.055, 0.0, 0.018), (0.11, 0.0565, 0.0, 0.018), (0.142, 0.047, 0.001, 0.018), (0.162, 0.026, 0.004, 0.019), (0.169, 0.004, 0.009, 0.018)], bend, GRAPHITE, 28, 18, 0.25, 3.4)


# ---------------------------------------------------------------- cape

CAPE_V = [0, 0.03, 0.075, 0.16, 0.32, 0.6, 1]
CAPE_Y = (CAPE_V, [1.414, 1.411, 1.392, 1.318, 1.145, 0.8, 0.31])
CAPE_X = (CAPE_V, [0.082, 0.112, 0.148, 0.178, 0.212, 0.305, 0.47])
CAPE_Z = (CAPE_V, [0.078, 0.096, 0.122, 0.147, 0.168, 0.235, 0.36])
CAPE_CUTS = (0.07, 0.29, 0.52, 0.76)


def cape_spread(v):
    return 0.98 + 0.4 * smooth(v, 0.1, 0.75)


def cape_at(u, v, fold=1.0, off=0.0):
    """The cape at `u` across its width (-1 to 1) and `v` down its length, pushed out by `off`."""
    u, v = np.broadcast_arrays(np.asarray(u, float), np.asarray(v, float))
    a = u * cape_spread(v)
    pleat = np.cos(u * 6.5 * math.pi) + 0.22 * np.cos(u * 13 * math.pi + 0.7)
    r = off + fold * 0.034 * smooth(v, 0.05, 1.0) * pleat
    y = pchip(*CAPE_Y, v) - 0.05 * smooth(v, 0.4, 1) * np.cos(u * math.pi / 2)
    return np.stack([(pchip(*CAPE_X, v) + r) * np.sin(a), y, -(pchip(*CAPE_Z, v) + r) * np.cos(a)], -1)


def cape_joints():
    for i in range(CAPE_CHAINS):
        parent = "chest"
        for k, v in enumerate(CAPE_CUTS):
            name = f"cape{k}{i}"
            JOINTS[name] = (parent, tuple(cape_at(i / (CAPE_CHAINS - 1) * 2 - 1, v, 0.0).tolist()))
            parent = name


def cape_weights(u, v):
    u, v = np.broadcast_arrays(np.asarray(u, float), np.asarray(v, float))
    x = np.clip((u + 1) / 2, 0, 1) * (CAPE_CHAINS - 1)
    cuts = [smooth(v, c - 0.06, c + 0.12) for c in CAPE_CUTS] + [np.zeros_like(v)]
    w = {"chest": 1 - cuts[0]}
    for i in range(CAPE_CHAINS):
        share = np.clip(1 - np.abs(x - i), 0, 1)
        for k in range(len(CAPE_CUTS)):
            w[f"cape{k}{i}"] = share * cuts[k] * (1 - cuts[k + 1])
    return w


def cape():
    cols, rows = 92, 30
    u = np.linspace(-1, 1, cols)
    v = np.linspace(0, 1, rows)[:, None]
    for off, tint, flip in ((0.0, POPPY, False), (-0.0045, LINING, True)):
        P = cape_at(u[None], v, 1, off)
        grid("cloth", "cape", P, cape_weights(u[None], v), tint, closed=False, toward=(0, 0, 1 if flip else -1))
    # Gold piping: down one side, along the hem and up the other.
    side, hem = np.linspace(0.02, 1, 40), np.linspace(-1, 1, 130)
    us = np.concatenate([np.full(40, -1.0), hem[1:-1], np.full(40, 1.0)])
    vs = np.concatenate([side, np.full(128, 1.0), side[::-1]])
    def piping(u, v, size):
        w = cape_weights(u, v)
        P = cape_at(u, v, 1, -0.002)
        rows = len(P) + 2
        pad = {b: np.concatenate([x[:1], x, x[-1:]])[:, None] * np.ones((rows, 6)) for b, x in w.items()}
        sweep("joint", "cape", P, size, size, lambda _: pad, GOLD, 6)
    piping(us, vs, 0.0066)
    collar()


def collar():
    """A stand collar, open at the front, that frames the capsule."""
    a = np.linspace(0.62, TAU - 0.62, 56)
    rise = 0.62 + 0.38 * smooth(np.abs(a - math.pi), 2.4, 0.9)
    v = np.linspace(0, 1, 6)[:, None]
    for off, tint, out in ((0.0, POPPY, -1), (-0.0045, LINING, 1)):
        r = 0.099 + 0.03 * v**1.4 + off
        P = np.stack([r * np.sin(a), 1.402 + 0.066 * v * rise, r * 0.94 * np.cos(a)], -1)
        grid("cloth", "cape", P, "chest", tint, closed=False, toward=(0, 0, out))
    r = 0.129 - 0.002
    edge = np.stack([r * np.sin(a), 1.402 + 0.066 * rise, r * 0.94 * np.cos(a)], -1)
    ends = [np.stack([np.interp(np.linspace(0, 1, 6)[:-1], [0, 1], [(0.097) * math.sin(b), edge[e][0]]), np.interp(np.linspace(0, 1, 6)[:-1], [0, 1], [1.402, edge[e][1]]), np.interp(np.linspace(0, 1, 6)[:-1], [0, 1], [0.097 * 0.94 * math.cos(b), edge[e][2]])], -1) for b, e in ((a[0], 0), (a[-1], -1))]
    sweep("joint", "cape", np.concatenate([ends[0], edge, ends[1][::-1]]), 0.0036, 0.0036, "chest", GOLD, 8)
    # Two little capsules hold it shut.
    for s in (-1, 1):
        ball("joint", "cape", (s * 0.064, 1.404, 0.086), 0.0125, "chest", GOLD, 18, 10, (1.5, 0.95, 0.8))


# ---------------------------------------------------------------- occlusion and export


MATERIALS = {
    "porcelain": dict(roughness=0.24, coat=1.0),
    "head": dict(roughness=0.2, coat=1.0),
    "seam": dict(roughness=0.4, emit=ORANGE),
    "joint": dict(roughness=0.34, metallic=0.6),
    "cloth": dict(roughness=0.6),
}


def turntable(folder: Path):
    folder.mkdir(parents=True, exist_ok=True)
    scene = bpy.context.scene
    world = bpy.data.worlds.new("studio")
    scene.world = world
    world.use_nodes = True
    world.node_tree.nodes["Background"].inputs[0].default_value = (0.36, 0.5, 0.62, 1)
    for at, power, size, tint in (((-3, -3.2, 3.4), 260, 2.5, (1, 0.82, 0.6)), ((3.4, -2, 1.6), 60, 2, (0.75, 0.88, 1)), ((1.5, 3.5, 3), 220, 1.5, (1, 0.8, 0.62))):
        light = bpy.data.lights.new("key", "AREA")
        light.energy, light.size, light.color = power, size, tint
        o = bpy.data.objects.new("key", light)
        o.location = at
        o.rotation_euler = (Vector((0, 0, 1.1)) - Vector(at)).to_track_quat("-Z", "Y").to_euler()
        scene.collection.objects.link(o)
    lens = bpy.data.cameras.new("camera")
    camera = bpy.data.objects.new("camera", lens)
    scene.collection.objects.link(camera)
    scene.camera = camera
    scene.render.engine = "BLENDER_EEVEE"
    body = {"front": 0, "quarter": 38, "side": 90, "back": 180}
    shots = {name: (angle, 5.6, 0.95, 85, 620, 1100) for name, angle in body.items()}
    shots |= {"head": (0, 1.5, 1.6, 85, 900, 900), "bust": (30, 2.2, 1.4, 85, 900, 900), "boots": (40, 1.5, 0.12, 85, 900, 700), "hand": (90, 1.0, 0.78, 85, 700, 900)}
    for name, (angle, distance, height, focal, w, h) in shots.items():
        a = math.radians(angle)
        lens.lens = focal
        aim = Vector((WRIST[0] if name == "hand" else 0, 0, height))
        camera.location = aim + Vector((math.sin(a) * distance, -math.cos(a) * distance, distance * 0.06))
        camera.rotation_euler = (aim - camera.location).to_track_quat("-Z", "Y").to_euler()
        scene.render.resolution_x, scene.render.resolution_y = w, h
        scene.render.filepath = str(folder / f"{name}.png")
        bpy.ops.render.render(write_still=True)


def main():
    cape_joints()
    torso()
    head()
    cape()
    for right in (False, True):
        mirror(right)
        arm()
        leg()
    mirror(False)
    bake_occlusion(skip=("seam",))
    build(OUT, JOINTS, MATERIALS, SIZE, {"cloth": 70})
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    if "--turntable" in argv:
        turntable(Path(argv[argv.index("--turntable") + 1]))


main()
