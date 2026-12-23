"""Draws the Mac app's menu bar icon from the app icon's glyph (build/icon.png).

    uv run --with pillow python tools/tray-icon.py

Writes src/desktop/{running,stopped}.png: the glyph at 18 pt (@2x) in the office's orange for a running
office, and the same orange dimmed for an office that isn't running. Never a template image: DroidProxy's
icon is the same glyph in the menu bar's own colour. Commit what it writes.
"""

import io
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "build" / "icon.png"
OUT = ROOT / "src" / "desktop"
ORANGE = (0xEF, 0x6F, 0x2E)
# How much of the glyph's opacity a stopped office keeps.
DIMMED = 0.4
POINTS = 18
# The glyph fills 16 of the 18 points, as Apple's menu bar icons leave a point of air on each side.
GLYPH_POINTS = 16
# The glyph is #eeeeee on a dark brown background: its blue channel tells them apart.
LOW, HIGH = 40, 238


def glyph_mask() -> Image.Image:
    icon = Image.open(SOURCE).convert("RGB")
    blue = icon.getchannel("B")
    mask = blue.point(lambda v: max(0, min(255, round((v - LOW) * 255 / (HIGH - LOW)))))
    # Only the glyph itself, not the background's lighter corners: crop to what is clearly the glyph.
    box = blue.point(lambda v: 255 if v > 150 else 0).getbbox()
    side = max(box[2] - box[0], box[3] - box[1])
    cx, cy = (box[0] + box[2]) // 2, (box[1] + box[3]) // 2
    return mask.crop((cx - side // 2, cy - side // 2, cx + side // 2, cy + side // 2))


def render(mask: Image.Image, scale: int, opacity: float) -> bytes:
    size, glyph = POINTS * scale, GLYPH_POINTS * scale
    alpha = mask.resize((glyph, glyph), Image.LANCZOS).point(lambda v: round(v * opacity))
    image = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    fill = Image.new("RGBA", (glyph, glyph), (*ORANGE, 255))
    fill.putalpha(alpha)
    offset = (size - glyph) // 2
    image.paste(fill, (offset, offset))
    out = io.BytesIO()
    image.save(out, "PNG", optimize=True)
    return out.getvalue()


def main() -> None:
    mask = glyph_mask()
    for state, opacity in (("running", 1.0), ("stopped", DIMMED)):
        (OUT / f"{state}.png").write_bytes(render(mask, 2, opacity))


if __name__ == "__main__":
    main()
