"""Photographs one moment of each earlier BLISS act for the windows in `closing`, and packs them into
src/client/world/bliss/panes/stills.webp. Run it again whenever one of these acts changes:

    uv run --with pillow python tools/bliss/stills.py
"""
import subprocess
import tempfile
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "src/client/world/bliss/panes/stills.webp"
# Seconds into the song, latest first: the order `closing` shuts them in.
TIMES = [131.5, 118, 106, 94.5, 91, 87, 83, 72.3, 62, 57, 45.1, 34, 28.3, 18.5, 11.5, 3.5]
TILE = (512, 320)
GRID = 4

with tempfile.TemporaryDirectory() as folder:
    times = ",".join(str(t) for t in TIMES)
    subprocess.run(["node", "tools/concert/stage.mjs", "shots", "--show", "bliss", "--times", times, "--size", "1024x640", "--out", folder], cwd=ROOT, check=True)
    sheet = Image.new("RGB", (TILE[0] * GRID, TILE[1] * GRID))
    for i, time in enumerate(TIMES):
        still = Image.open(Path(folder) / f"{time}.png").convert("RGB").resize(TILE, Image.LANCZOS)
        sheet.paste(still, ((i % GRID) * TILE[0], (i // GRID) * TILE[1]))
    sheet.save(OUT, quality=80, method=6)
print(OUT, OUT.stat().st_size // 1024, "KB")
