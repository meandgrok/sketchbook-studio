"""Read-only view of the installed clrCAT's catalogs. Never writes or copies them."""
from __future__ import annotations

import json
import os
import re
from pathlib import Path
from typing import Any

IDS = {"cc.clr", "cc-clr"}
HEX = re.compile(r"#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})")


def _read(path: Path) -> Any:
    if path.stat().st_size > 20_000_000:
        raise ValueError("file too large")
    return json.loads(path.read_text(encoding="utf-8-sig"))


def _try(path: Path) -> Any:
    try:
        return _read(path)
    except (OSError, ValueError):
        return None


def _is_clr(folder: Path) -> bool:
    man = _try(folder / "rom.manifest")
    return isinstance(man, dict) and any(
        isinstance(man.get(k), str) and man.get(k) in IDS for k in ("sku", "id")
    )


def find_install(root: Path) -> Path | None:
    shelves: list[Path] = [root.parent]
    for key in ("DECK_HOST_ROMS", "ROSEWOOD_APP_DATA_DIR", "MYPI_ROOT"):
        raw = os.environ.get(key, "").strip()
        if raw:
            p = Path(raw).expanduser()
            shelves.append(p if key == "DECK_HOST_ROMS" else p.parent / "roms")

    seen: set[str] = set()
    for shelf in shelves:
        key = str(shelf)
        if key in seen:
            continue
        seen.add(key)
        try:
            children = sorted(shelf.iterdir(), key=lambda p: p.name.lower())
        except OSError:
            children = []
        for child in children:
            try:
                if not child.name.startswith(".") and child.is_dir() and _is_clr(child):
                    return child
            except OSError:
                continue
        links = _try(shelf / "links.json")
        rows = links.get("links") if isinstance(links, dict) else None
        if isinstance(rows, list):
            for row in rows:
                if isinstance(row, dict) and isinstance(row.get("path"), str) and row["path"]:
                    child = Path(row["path"])
                    if _is_clr(child):
                        return child
    return None


def _colors(raw: Any) -> list[dict[str, str]]:
    out: list[dict[str, str]] = []
    if not isinstance(raw, list):
        return out
    for c in raw:
        if not isinstance(c, dict) or not isinstance(c.get("hex"), str) or not HEX.fullmatch(c["hex"]):
            continue
        h = c["hex"].lower()
        if len(h) in (4, 5):
            h = "#" + "".join(ch * 2 for ch in h[1:])
        name = c.get("name")
        out.append({"name": name if isinstance(name, str) and name else h.upper(), "hex": h})
    return out


def catalogs(root: Path) -> dict[str, Any]:
    install = find_install(root)
    if install is None:
        return {"ok": True, "installed": False, "catalogs": []}

    problems: list[str] = []
    legacy = install / "prod" / "safe_box" / "favorites.json"
    data = os.environ.get("CLR_DATA", "").strip()
    app = os.environ.get("ROSEWOOD_APP_DATA_DIR", "").strip()
    if data:
        fav = Path(data).expanduser() / "favorites.json"
    elif app:
        folder = Path(app) / "clrCAT"
        fav = folder / "favorites.json"
        # clrCAT copies its older file the first time it starts inside Rosewood.
        # Until then, read that older file without doing the copy ourselves.
        if not os.path.lexists(fav) and not os.path.lexists(folder / "favorites-migration.done"):
            fav = legacy
    else:
        fav = legacy

    filed: list[dict[str, str]] = []
    try:
        if os.path.lexists(fav):
            doc = _read(fav)
            if not isinstance(doc, dict) or not isinstance(doc.get("colors"), list):
                raise ValueError("unexpected filed colors")
            filed = _colors(doc["colors"])
    except (OSError, ValueError):
        problems.append("clrCAT's filed colors can't be read right now.")

    result: list[dict[str, Any]] = [{"id": "filed", "name": "Filed colors", "colors": filed}]

    clr_sys = install / "prod" / "clr_sys"
    library = clr_sys / "vendor" / "colorpick"
    env_lib = os.environ.get("COLORPICK_DIR", "").strip()
    if env_lib:
        library = Path(env_lib)
    else:
        for parent in clr_sys.resolve().parents:
            cand = parent / ".mypi" / "libs" / "colorpick"
            if cand.is_dir():
                library = cand
                break

    base = library / "palettes"
    index = _try(base / "index.json")
    entries = index.get("palettes") if isinstance(index, dict) else None
    if not isinstance(entries, list):
        problems.append("clrCAT's palette packs can't be read right now.")
        entries = []
    for i, entry in enumerate(entries):
        if not isinstance(entry, dict):
            continue
        f = entry.get("file")
        if not isinstance(f, str) or not f or "/" in f or "\\" in f or f.startswith("."):
            continue
        try:
            target = (base / f).resolve()
            target.relative_to(base.resolve())
            doc = _read(target)
        except (OSError, ValueError):
            problems.append("Some clrCAT palette packs can't be read right now.")
            continue
        if not isinstance(doc, dict) or doc.get("schema") != "dcc-colorpick-palette.v1":
            continue
        name = doc.get("name") or entry.get("name") or f
        result.append({
            "id": "pack-" + str(i),
            "name": str(name),
            "colors": _colors(doc.get("colors")),
        })

    out: dict[str, Any] = {"ok": True, "installed": True, "catalogs": result}
    if problems:
        out["message"] = " ".join(dict.fromkeys(problems))
    return out
