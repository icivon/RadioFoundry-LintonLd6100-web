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
# Other highlight colours and themes come from the firmware UI gallery (docs/ux/screens/160x128 in the firmware
# repository) and are kept as 1x sources under public/assets/screens/1x; this script derives their 2x/4x copies.
THEME_VARIANTS = ["night", "light", "high_contrast", "red", "yellow", "light_blue"]
VARIANT_BASES = ["home_dmr", "channels"]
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

variant_count = 0
for base_name in VARIANT_BASES:
    for variant in THEME_VARIANTS:
        name = f"{base_name}__{variant}"
        one_x = os.path.join(ASSETS, "screens", "1x", f"{name}.png")
        if not os.path.exists(one_x):
            continue
        base = Image.open(one_x).convert("RGB")
        if base.size != (WIDTH, HEIGHT):
            raise SystemExit(f"{one_x}: expected {WIDTH}x{HEIGHT}, got {base.size}")
        for scale in (2, 4):
            out_dir = os.path.join(ASSETS, "screens", f"{scale}x")
            os.makedirs(out_dir, exist_ok=True)
            base.resize((WIDTH * scale, HEIGHT * scale), Image.Resampling.NEAREST).save(os.path.join(out_dir, f"{name}.png"))
        variant_count += 1
print(f"wrote {len(NAMES)} screens × 3 scales and {variant_count} theme variants × 2 derived scales")