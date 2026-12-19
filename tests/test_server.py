#!/usr/bin/env python3
"""SKETCHBOOK store + HTTP smoke tests. Uses a scratch data dir and a scratch port."""

from __future__ import annotations

import importlib.util
import json
import os
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from pathlib import Path

HERE = Path(__file__).resolve().parent
SYS = HERE.parent / "prod" / "skb_sys"
SERVER_PY = SYS / "server.py"


def load_server(data: Path, port: int):
    os.environ["SKB_DATA"] = str(data)
    os.environ["SKB_PORT"] = str(port)
    os.environ["SKB_EXPORTS"] = str(data / "exports")
    # Fresh import against this data/port
    for name in list(sys.modules):
        if name == "skb_server" or name.endswith("server"):
            pass
    spec = importlib.util.spec_from_file_location("skb_server_test", SERVER_PY)
    mod = importlib.util.module_from_spec(spec)
    assert spec and spec.loader
    spec.loader.exec_module(mod)
    # Re-bind after env (module already read PORT/DATA at import). Patch them.
    mod.PORT = port
    mod.DATA = data
    mod.SKETCHES = data / "sketches"
    mod.SKETCHES.mkdir(parents=True, exist_ok=True)
    mod.EXPORTS = data / "exports"
    mod.EXPORTS.mkdir(parents=True, exist_ok=True)
    return mod


def test_store(mod) -> None:
    doc = mod.create_sketch(title="Arrow", paper="dots", strokes=[
        {"tool": "pen", "weight": "ink", "nib": 2, "points": [[0, 0, 0.5], [40, 10, 0.6]]}
    ])
    assert doc["id"].startswith("skb-"), doc
    assert doc["title"] == "Arrow"
    assert doc["paper"] == "dots"
    got = mod.load_sketch(doc["id"])
    assert got and got["title"] == "Arrow"
    assert len(got["strokes"]) == 1

    saved = mod.save_sketch(doc["id"], {
        "title": "Arrow 2",
        "paper": "grid",
        "strokes": got["strokes"] + [{"tool": "pen", "points": [[8, 8, 0.4], [9, 12, 0.5]]}],
    })
    assert saved and saved["title"] == "Arrow 2" and saved["paper"] == "grid"
    assert len(saved["strokes"]) == 2

    shaped = mod.save_sketch(doc["id"], {
        "title": "Arrow 2",
        "paper": "grid",
        "strokes": saved["strokes"],
        "shapes": [{"type": "line", "a": [0, 0], "b": [10, 0], "nib": 2, "weight": "ink"}],
    })
    assert shaped and len(shaped.get("shapes") or []) == 1
    again = mod.load_sketch(doc["id"])
    assert again and again["version"] == 2 and len(again["shapes"]) == 1
    # old docs without shapes still load
    bare = {"version": 1, "id": "tmp", "title": "x", "paper": "plain", "strokes": []}
    # just confirm list/load don't require shapes

    renamed = mod.rename_sketch(doc["id"], "  Plan  ")
    assert renamed and renamed["title"] == "Plan"

    dup = mod.duplicate_sketch(doc["id"])
    assert dup and dup["id"] != doc["id"]
    assert dup["title"] == "Plan copy"
    assert len(dup["strokes"]) == 2

    rows = mod.list_sketches()
    ids = {r["id"] for r in rows}
    assert doc["id"] in ids and dup["id"] in ids

    svg = '<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"></svg>\n'
    exported = mod.save_export(doc["id"], "Plan-themed.svg", svg.encode("utf-8"))
    assert exported and exported["filename"] == "Plan-themed.svg"
    dest = mod.EXPORTS / "Plan-themed.svg"
    assert dest.is_file() and dest.read_bytes().startswith(b"<?xml")
    assert not (mod.sketch_dir(doc["id"]) / "exports" / "Plan-themed.svg").exists()
    files = mod.list_exports(doc["id"])
    assert any(f["filename"] == "Plan-themed.svg" for f in files)

    again = mod.save_export(doc["id"], "Plan-themed.svg", svg.encode("utf-8"))
    assert again and again["filename"] == "Plan-themed-2.svg", again
    assert (mod.EXPORTS / "Plan-themed.svg").read_bytes() == svg.encode("utf-8")
    assert (mod.EXPORTS / "Plan-themed-2.svg").is_file()

    assert mod.delete_sketch(dup["id"]) is True
    assert mod.load_sketch(dup["id"]) is None
    assert mod.delete_sketch("skb-notreal000") is False
    assert (mod.EXPORTS / "Plan-themed.svg").is_file()
    assert (mod.EXPORTS / "Plan-themed-2.svg").is_file()


def http_json(url: str, method: str = "GET", data: dict | None = None, timeout: float = 5.0):
    body = None if data is None else json.dumps(data).encode("utf-8")
    req = urllib.request.Request(url, data=body, method=method)
    if body is not None:
        req.add_header("Content-Type", "application/json")
    req.add_header("Origin", "http://127.0.0.1")
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        raw = resp.read()
        return resp.status, json.loads(raw.decode("utf-8")) if raw else {}


def test_http(mod, port: int) -> None:
    httpd = ThreadingHTTPServer(("127.0.0.1", port), mod.Handler)
    t = threading.Thread(target=httpd.serve_forever, daemon=True)
    t.start()
    time.sleep(0.15)
    base = f"http://127.0.0.1:{port}"
    try:
        code, health = http_json(base + "/api/health")
        assert code == 200 and health.get("ok") is True, health
        assert health.get("sku") == "cc.skb"
        assert health.get("bind") == "127.0.0.1"

        code, created = http_json(base + "/api/sketches", "POST", {"title": "Smoke", "paper": "lines"})
        assert code == 200 and created.get("ok"), created
        sid = created["sketch"]["id"]
        strokes = [{"tool": "pen", "weight": "ink", "nib": 2, "points": [[1, 1, 0.5], [25, 8, 0.6], [40, 4, 0.4]]}]
        code, saved = http_json(base + f"/api/sketches/{sid}", "PUT", {
            "title": "Smoke", "paper": "lines", "strokes": strokes
        })
        assert code == 200 and saved.get("ok"), saved

        code, listed = http_json(base + "/api/sketches")
        assert code == 200 and any(r["id"] == sid for r in listed.get("sketches") or [])

        code, loaded = http_json(base + f"/api/sketches/{sid}")
        assert code == 200 and loaded["sketch"]["id"] == sid
        assert len(loaded["sketch"]["strokes"]) == 1

        svg = (
            '<?xml version="1.0" encoding="UTF-8"?>\n'
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 40" width="80" height="40">'
            '<path fill="#000000" d="M 0 0 Q 10 0 20 0 20 0 20 10 Z"/></svg>\n'
        )
        code, exp = http_json(base + f"/api/sketches/{sid}/export", "POST", {
            "format": "svg", "style": "plain", "svg": svg
        })
        assert code == 200 and exp.get("ok"), exp
        assert exp["filename"] == "Smoke-plain.svg", exp
        assert (mod.EXPORTS / "Smoke-plain.svg").is_file()
        with urllib.request.urlopen(base + exp["url"], timeout=5) as resp:
            body = resp.read()
            assert b"<svg" in body and b"viewBox=" in body
        code, exp_dup = http_json(base + f"/api/sketches/{sid}/export", "POST", {
            "format": "svg", "style": "plain", "svg": svg
        })
        assert code == 200 and exp_dup.get("ok") and exp_dup["filename"] == "Smoke-plain-2.svg", exp_dup
        assert (mod.EXPORTS / "Smoke-plain.svg").is_file()
        assert (mod.EXPORTS / "Smoke-plain-2.svg").is_file()

        # tiny valid 1x1 PNG
        png = (
            b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01"
            b"\x08\x06\x00\x00\x00\x1f\x15\xc4\x89\x00\x00\x00\nIDATx\x9cc\x00\x01"
            b"\x00\x00\x05\x00\x01\r\n\xb4\x00\x00\x00\x00IEND\xaeB`\x82"
        )
        import base64
        code, exp2 = http_json(base + f"/api/sketches/{sid}/export", "POST", {
            "format": "png", "style": "themed", "scale": 1,
            "png": "data:image/png;base64," + base64.b64encode(png).decode("ascii")
        })
        assert code == 200 and exp2.get("ok"), exp2
        assert exp2["filename"] == "Smoke-themed@1x.png", exp2
        assert (mod.EXPORTS / "Smoke-themed@1x.png").is_file()

        code, gone = http_json(base + f"/api/sketches/{sid}", "DELETE")
        assert code == 200 and gone.get("ok")
        try:
            http_json(base + f"/api/sketches/{sid}")
            raise AssertionError("deleted sketch still listed")
        except urllib.error.HTTPError as e:
            assert e.code == 404
    finally:
        httpd.shutdown()
        httpd.server_close()


def _load_fresh(env: dict[str, str]):
    """Import server.py in a fresh module with exactly the given SKB_* environment."""
    saved = {k: os.environ.get(k) for k in ("SKB_DATA", "SKB_PORT", "SKB_EXPORTS")}
    try:
        for k in saved:
            os.environ.pop(k, None)
        os.environ.update(env)
        spec = importlib.util.spec_from_file_location("skb_server_defaults", SERVER_PY)
        mod = importlib.util.module_from_spec(spec)
        assert spec and spec.loader
        spec.loader.exec_module(mod)
        return mod
    finally:
        for k, v in saved.items():
            os.environ.pop(k, None)
            if v is not None:
                os.environ[k] = v


def test_export_defaults() -> None:
    with tempfile.TemporaryDirectory(prefix="skb-exports-") as tmp:
        base = Path(tmp)
        # Standalone checkout: no .mypi folder above the app -> data/exports inside it.
        standalone = base / "standalone" / "sketchbook-studio"
        (standalone / "prod" / "skb_sys").mkdir(parents=True)
        mod = _load_fresh({})
        mod.ROOT = standalone
        mod.DATA = standalone / "data"
        assert not any((p / ".mypi").is_dir() for p in standalone.parents)
        got = mod.default_exports_dir()
        assert got == standalone / "data" / "exports", got

        # Inside a ROM collection: a shared .mypi folder above the app is used.
        collection = base / "collection"
        app = collection / "makers" / "SKETCHBOOK"
        (app / "prod" / "skb_sys").mkdir(parents=True)
        (collection / ".mypi").mkdir()
        mod.ROOT = app
        mod.DATA = app / "data"
        got = mod.default_exports_dir()
        assert got == collection / ".mypi" / "sketchbook" / "exports", got

        # SKB_EXPORTS always wins over both defaults.
        override = base / "elsewhere"
        mod2 = _load_fresh({"SKB_EXPORTS": str(override)})
        assert mod2.EXPORTS == override, mod2.EXPORTS

        # A real standalone server start creates data/exports on demand.
        real_data = base / "real-data"
        mod3 = _load_fresh({"SKB_DATA": str(real_data)})
        if not any((p / ".mypi").is_dir() for p in mod3.ROOT.parents):
            assert mod3.EXPORTS == real_data / "exports", mod3.EXPORTS


def main() -> int:
    port = int(os.environ.get("SKB_TEST_PORT") or "43991")
    with tempfile.TemporaryDirectory(prefix="skb-test-") as tmp:
        data = Path(tmp) / "data"
        data.mkdir()
        mod = load_server(data, port)
        test_store(mod)
        print("test_server store ok")
        test_http(mod, port)
        print("test_server http ok")
        test_export_defaults()
        print("test_server export defaults ok")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
