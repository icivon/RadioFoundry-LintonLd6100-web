# SPDX-License-Identifier: MIT
# Copyright (c) 2026 The RadioFoundry Authors
# Build public/assets/screens/<n>x/<name>.png whole-number copies of the 160×128 panel screenshots from the existing
# 640×512 (4x) sources. Requires Pillow (python -m pip install pillow); run from the repository root:
#   python scripts/prepare-screens.py
import os
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ASSETS = os.path.join(ROOT, "public", "assets")
NAMES = ["home_dmr", "home_fm", "channels", "contacts", "satellite", "settings", "zone_offer", "diagnostics", "about", "crash_log"]
WIDTH, HEIGHT = 160, 128

for name in NAMES:
    src = Image.open(os.path.join(ASSETS, f"{name}.png")).convert("RGB")
    base = src.resize((WIDTH, HEIGHT), Image.Resampling.NEAREST)
    for scale in (1, 2, 4):
        out_dir = os.path.join(ASSETS, "screens", f"{scale}x")
        os.makedirs(out_dir, exist_ok=True)
        if scale == 4:
            # Keep the original 4x artwork exactly.
            src.save(os.path.join(out_dir, f"{name}.png"))
        else:
            base.resize((WIDTH * scale, HEIGHT * scale), Image.Resampling.NEAREST).save(os.path.join(out_dir, f"{name}.png"))
print(f"wrote {len(NAMES)} screens × 3 scales")