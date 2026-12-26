#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
# Copyright (c) 2026 The RadioFoundry Authors
# Copyright (c) 2026 The RadioFoundry LD-6100 Web contributors
"""Build the static User Manual bundle from the upstream RadioFoundry docs.

The site only ships the User Manual (docs/user), rendered with the upstream markdown-it setup so heading ids,
glossary tooltips and tables match the upstream site. Usage:

    python scripts/sync-manual.py [--upstream E:/peng/RadioFoundry]

Requirements: Python 3.10+ and markdown-it-py (`pip install markdown-it-py`).
Outputs public/manual/index.json, one HTML file per language and chapter under public/manual/lang/,
and the referenced screenshots under public/manual/assets/.
"""

from __future__ import annotations

import argparse
import json
import os
import posixpath
import re
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / "public" / "manual"
ASSET_DIR = OUT_DIR / "assets"
LANG_DIR = OUT_DIR / "lang"
OUT_INDEX = OUT_DIR / "index.json"

UPSTREAM_SITE = "https://radiofoundry.org"

CHAPTER_GROUPS = {
    "index": "overview",
    "01-introduction": "start",
    "02-installing": "start",
    "03-first-boot": "start",
    "04-programming": "start",
    "05-keys-and-navigation": "using",
    "06-home-screen": "using",
    "07-channels-zones-vfo": "using",
    "08-fm": "using",
    "09-dmr": "using",
    "10-messages-and-signaling": "using",
    "11-emergency": "using",
    "12-scan": "using",
    "13-aprs": "using",
    "14-hotspot": "using",
    "15-usb-network": "using",
    "16-battery-and-power": "using",
    "18-satellite": "using",
    "17-settings": "reference",
    "20-troubleshooting": "reference",
    "21-faq": "reference",
    "22-glossary": "reference",
    "23-radios": "reference",
    "18-moving-from-stock-md380": "moving",
    "19-moving-from-stock-dm32": "moving",
}

ATTR_REF = re.compile(r'(<[a-z][^>]*?\b(?:src|href|data-more)\s*=\s*")([^"]+)(")', re.I)
EXTERNAL_LINK = re.compile(r"<a\s+([^>]*href=\"https?://[^\"]+\"[^>]*)>")


def rel_from_docs(src: str, page_src: str) -> str | None:
    """Resolve a relative reference inside a user manual page to a path under docs/."""
    if not src or src.startswith(("#", "/", "data:", "mailto:")) or re.match(r"^[a-z][a-z0-9+.-]*:", src, re.I):
        return None
    path = src.split("#", 1)[0].split("?", 1)[0]
    resolved = posixpath.normpath(posixpath.join(posixpath.dirname(page_src), path))
    return resolved[len("docs/"):] if resolved.startswith("docs/") else None


class ManualBuilder:
    def __init__(self, upstream: Path):
        self.upstream = upstream
        self.site_dir = upstream / "site"
        self.asset_files: set[str] = set()
        self.missing_assets: set[str] = set()
        sys.path.insert(0, str(self.site_dir))
        from rfoundrysite.docs import Docs  # type: ignore

        self.docs = Docs("https://github.com/RadioFoundry/RadioFoundry", "main", ["en", "zh"], "en")
        self.pages = self.docs.section_pages("user")

    def rewrite(self, body: str, lang: str, page_src: str) -> str:
        def replace_attr(match: re.Match[str]) -> str:
            attr, value = match.group(0).split('"', 2)[0], match.group(2)
            if attr.endswith("src="):
                rel = rel_from_docs(value, page_src)
                if rel:
                    source = self.upstream / "docs" / rel
                    if source.is_file():
                        self.asset_files.add(rel)
                    else:
                        self.missing_assets.add(rel)
                    return f'{attr}"/manual/assets/{rel}"'
                return match.group(0)
            if value.startswith("../"):
                rel = rel_from_docs(value, page_src)
                if rel:
                    suffix = value[len(value.split("#", 1)[0]):] if "#" in value else ""
                    base = f"{UPSTREAM_SITE}/docs" if lang == "en" else f"{UPSTREAM_SITE}/zh/docs"
                    return f'{attr}"{base}/{rel}{suffix}"'
            return match.group(0)

        body = ATTR_REF.sub(replace_attr, body)

        def open_external(match: re.Match[str]) -> str:
            attrs = match.group(1)
            if "target=" in attrs:
                return match.group(0)
            return f'<a {attrs} target="_blank" rel="noopener noreferrer">'

        body = EXTERNAL_LINK.sub(open_external, body)
        body = body.replace("<img ", '<img loading="lazy" ')
        return body

    def build(self) -> dict:
        chapters = []
        for order, page in enumerate(self.pages):
            stem = page["src"][len("docs/user/"):-3]
            slug = "index" if stem == "README" else stem
            group = CHAPTER_GROUPS.get(slug, "using")
            entry = {
                "slug": slug,
                "order": order,
                "group": group,
                "title": {},
                "html": {},
                "toc": {},
            }
            for lang in ("en", "zh"):
                body, toc, _fallback = self.docs.render(page, lang)
                entry["title"][lang] = self.docs.title_for(page, lang)
                entry["html"][lang] = self.rewrite(body, lang, page["src"])
                entry["toc"][lang] = [
                    {"level": level, "id": hid, "text": text} for level, hid, text in toc
                ]
            chapters.append(entry)
        return {"chapters": chapters}

    def write(self, data: dict) -> None:
        if ASSET_DIR.exists():
            shutil.rmtree(ASSET_DIR)
        for rel in sorted(self.asset_files):
            source = self.upstream / "docs" / rel
            target = ASSET_DIR / rel
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(source, target)
        OUT_DIR.mkdir(parents=True, exist_ok=True)
        # Keep one chapter per file so the page only downloads the chapter it shows.
        lang_dir = LANG_DIR
        if lang_dir.exists():
            shutil.rmtree(lang_dir)
        lang_dir.mkdir(parents=True, exist_ok=True)
        index = {"chapters": []}
        for entry in data["chapters"]:
            index["chapters"].append({
                "slug": entry["slug"],
                "order": entry["order"],
                "group": entry["group"],
                "title": entry["title"],
                "toc": entry["toc"],
            })
            for lang in ("en", "zh"):
                out = lang_dir / f"{entry['slug']}.{lang}.json"
                out.write_text(json.dumps({"html": entry["html"][lang]}, ensure_ascii=False), encoding="utf-8")
        OUT_INDEX.write_text(json.dumps(index, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--upstream", default=os.environ.get("UPSTREAM_RADIOFOUNDRY", r"E:\peng\RadioFoundry"))
    args = parser.parse_args()
    upstream = Path(args.upstream)
    if not (upstream / "docs" / "user").is_dir():
        print(f"Upstream docs/user not found: {upstream}", file=sys.stderr)
        return 1
    try:
        import markdown_it  # noqa: F401
    except ImportError:
        print("markdown-it-py is required: pip install markdown-it-py", file=sys.stderr)
        return 1
    builder = ManualBuilder(upstream)
    data = builder.build()
    builder.write(data)
    missing = sorted(builder.missing_assets)
    print(f"Chapters: {len(data['chapters'])}; images: {len(builder.asset_files)}; missing: {len(missing)}")
    if missing:
        print("Missing referenced images:", file=sys.stderr)
        for item in missing:
            print(f"  - {item}", file=sys.stderr)
        return 1
    print(f"Wrote {OUT_DIR.relative_to(ROOT)} ({sum(p.stat().st_size for p in OUT_DIR.rglob('*') if p.is_file()) // 1024} KiB)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())