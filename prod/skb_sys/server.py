#!/usr/bin/env python3
"""SKETCHBOOK · cc.skb — a pocket sketchbook. Binds 127.0.0.1 only; never the LAN."""

from __future__ import annotations

import base64
import hashlib
import json
import os
import re
import secrets
import sys
import tempfile
import threading
import time
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

SKU = "cc.skb"
HOST = "127.0.0.1"
PORT = int(os.environ.get("SKB_PORT", "43251"))
SYS = Path(__file__).resolve().parent
ROOT = SYS.parents[1]  # .../SKETCHBOOK
DATA = Path(os.environ.get("SKB_DATA") or (ROOT / "data"))
SKETCHES = DATA / "sketches"

def default_exports_dir() -> Path:
    # Inside a larger ROM collection, exports go to the shared .mypi folder above
    # the app (.mypi/sketchbook/exports). A standalone checkout has no .mypi
    # folder above it, so exports go to data/exports inside the app folder.
    for parent in ROOT.parents:
        shared = parent / ".mypi"
        if shared.is_dir():
            return shared / "sketchbook" / "exports"
    return DATA / "exports"

EXPORTS = Path(os.environ.get("SKB_EXPORTS") or default_exports_dir())
ID_RE = re.compile(r"^skb-[a-z0-9]{6,32}$")
SAFE_FILE_RE = re.compile(r"^[A-Za-z0-9._@\- ]{1,120}$")
PAPERS = {"plain", "dots", "grid", "lines"}

_lock = threading.RLock()
_client_writes: dict[tuple[str, str], int] = {}


def _atomic_write(path: Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix=path.name + ".", suffix=".tmp", dir=str(path.parent))
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(data)
        Path(tmp).replace(path)
    except Exception:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


def _atomic_json(path: Path, data: dict[str, Any]) -> None:
    _atomic_write(path, (json.dumps(data, indent=2) + "\n").encode("utf-8"))


def new_id() -> str:
    # skb- + 6-digit date + 8 hex, e.g. skb-261120a1b2c3d4  (fits ID_RE)
    return "skb-" + time.strftime("%y%m%d") + secrets.token_hex(4)


def sketch_dir(sid: str) -> Path:
    return SKETCHES / sid


def sketch_path(sid: str) -> Path:
    return sketch_dir(sid) / "page.sketch"


def exports_dir(sid: str | None = None) -> Path:
    return EXPORTS


def now_iso() -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())


def clean_title(raw: Any) -> str:
    s = str(raw or "").strip().replace("\n", " ").replace("\r", " ")
    s = s[:80].strip() or "Untitled"
    return s


def clean_paper(raw: Any) -> str:
    s = str(raw or "plain").strip().lower()
    return s if s in PAPERS else "plain"


def load_sketch(sid: str) -> dict[str, Any] | None:
    path = sketch_path(sid)
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    if not isinstance(data, dict):
        return None
    data["id"] = sid
    data["title"] = clean_title(data.get("title"))
    data["paper"] = clean_paper(data.get("paper"))
    try:
        data["version"] = int(data.get("version") or 1)
    except (TypeError, ValueError):
        data["version"] = 1
    if data["version"] < 1:
        data["version"] = 1
    if not isinstance(data.get("strokes"), list):
        data["strokes"] = []
    if not isinstance(data.get("shapes"), list):
        data["shapes"] = []
    return data


def meta_of(doc: dict[str, Any]) -> dict[str, Any]:
    strokes = doc.get("strokes") if isinstance(doc.get("strokes"), list) else []
    return {
        "id": doc.get("id"),
        "title": clean_title(doc.get("title")),
        "created": doc.get("created") or "",
        "modified": doc.get("modified") or "",
        "paper": clean_paper(doc.get("paper")),
        "strokes": len(strokes),
        "shapes": len(doc.get("shapes") or []) if isinstance(doc.get("shapes"), list) else 0,
    }


def list_sketches() -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    if not SKETCHES.is_dir():
        return rows
    for path in SKETCHES.iterdir():
        if not path.is_dir() or not ID_RE.fullmatch(path.name):
            continue
        doc = load_sketch(path.name)
        if doc:
            rows.append(meta_of(doc))
    rows.sort(key=lambda r: str(r.get("modified") or r.get("created") or ""), reverse=True)
    return rows


def create_sketch(title: str = "Untitled", paper: str = "plain",
                  strokes: list[Any] | None = None, shapes: list[Any] | None = None,
                  sid: str | None = None) -> dict[str, Any]:
    with _lock:
        kid = sid if sid and ID_RE.fullmatch(sid) and not sketch_path(sid).is_file() else None
        if not kid:
            for _ in range(8):
                cand = new_id()
                if not sketch_path(cand).exists():
                    kid = cand
                    break
            if not kid:
                raise RuntimeError("could not allocate a sketch id")
        stamp = now_iso()
        doc: dict[str, Any] = {
            "version": 1,
            "id": kid,
            "title": clean_title(title),
            "created": stamp,
            "modified": stamp,
            "paper": clean_paper(paper),
            "strokes": strokes if isinstance(strokes, list) else [],
            "shapes": shapes if isinstance(shapes, list) else [],
        }
        _atomic_json(sketch_path(kid), doc)
        return doc


_RESERVED_DOC_KEYS = {"version", "id", "title", "created", "modified", "paper", "strokes", "shapes", "layers"}


def save_sketch(sid: str, incoming: dict[str, Any]) -> dict[str, Any] | None:
    if not ID_RE.fullmatch(sid):
        return None
    with _lock:
        existing = load_sketch(sid)
        if not existing:
            return None
        strokes = incoming.get("strokes")
        if not isinstance(strokes, list):
            strokes = existing.get("strokes") or []
        shapes = incoming.get("shapes")
        if not isinstance(shapes, list):
            shapes = existing.get("shapes") if isinstance(existing.get("shapes"), list) else []
        version = 2 if shapes else 1
        try:
            incoming_v = int(incoming.get("version") or existing.get("version") or 1)
        except (TypeError, ValueError):
            incoming_v = 1
        if incoming_v > version:
            version = incoming_v
        doc = {
            "version": version,
            "id": sid,
            "title": clean_title(incoming.get("title") or existing.get("title")),
            "created": existing.get("created") or now_iso(),
            "modified": now_iso(),
            "paper": clean_paper(incoming.get("paper") or existing.get("paper")),
            "strokes": strokes,
            "shapes": shapes,
        }
        # Keep extra top-level fields (e.g. drawing layers) that this server does not interpret.
        for src in (existing, incoming):
            for key, val in src.items():
                if key not in doc and key not in _RESERVED_DOC_KEYS:
                    doc[key] = val
        if "layers" not in incoming and isinstance(existing.get("layers"), list):
            doc["layers"] = existing["layers"]
        elif "layers" in incoming:
            if isinstance(incoming.get("layers"), list):
                doc["layers"] = incoming["layers"]
            else:
                doc.pop("layers", None)
        _atomic_json(sketch_path(sid), doc)
        return doc


class SaveConflict(Exception):
    pass


def save_token(sid: str) -> str:
    with _lock:
        try:
            return (sketch_dir(sid) / ".save-token").read_text(encoding="utf-8").strip()
        except OSError:
            try:
                return hashlib.sha256(sketch_path(sid).read_bytes()).hexdigest()[:24]
            except OSError:
                return ""


def _record_token(sid: str, token: str) -> None:
    _atomic_write(sketch_dir(sid) / ".save-token", token.encode("utf-8"))


def _close_previous(sid: str, previous: Any) -> None:
    if isinstance(previous, dict) and isinstance(previous.get("client"), str) and type(previous.get("seq")) is int:
        key = (sid, previous["client"])
        _client_writes[key] = max(_client_writes.get(key, 0), previous["seq"])


def write_sketch(sid: str, incoming: dict[str, Any]) -> dict[str, Any] | None:
    """Apply full saves, small unload changes and browser recovery copies in order."""
    with _lock:
        if not ID_RE.fullmatch(sid):
            return None
        existing = load_sketch(sid)
        if not existing:
            return None
        body = dict(incoming)
        meta = body.pop("_skbWrite", None)
        previous = body.pop("_skbPrevious", None)
        recovery = body.pop("_skbRecovery", None)
        delta = body.pop("_skbDelta", None)

        key = None
        seq = 0
        token = ""
        if meta is not None:
            if (not isinstance(meta, dict) or not isinstance(meta.get("client"), str)
                    or type(meta.get("seq")) is not int or not isinstance(meta.get("token"), str)
                    or not meta["token"] or len(meta["token"]) > 100):
                raise SaveConflict("invalid save")
            key = (sid, meta["client"])
            seq = meta["seq"]
            token = meta["token"]
            if seq <= _client_writes.get(key, 0):
                return existing

        current = save_token(sid)
        if isinstance(recovery, dict):
            if current == recovery.get("token"):
                _close_previous(sid, previous)
                return existing
            allowed = recovery.get("allowed")
            if not isinstance(allowed, list) or current not in allowed:
                raise SaveConflict("drawing changed")

        if delta is not None:
            if not isinstance(delta, list):
                raise SaveConflict("invalid drawing change")
            chosen = next((c for c in delta if isinstance(c, dict) and c.get("base") == current), None)
            if chosen is None:
                raise SaveConflict("drawing changed")
            fields = chosen.get("set") or {}
            arrays = chosen.get("arrays") or {}
            if not isinstance(fields, dict) or not isinstance(arrays, dict):
                raise SaveConflict("invalid drawing change")
            body = dict(existing)
            for name, value in fields.items():
                if name not in ("id", "created", "modified", "strokes", "shapes"):
                    body[name] = value
            for name, change in arrays.items():
                if name not in ("strokes", "shapes", "layers") or not isinstance(change, dict):
                    raise SaveConflict("invalid drawing change")
                old = body.get(name)
                start, count, items = change.get("start"), change.get("count"), change.get("items")
                if (not isinstance(old, list) or type(start) is not int or type(count) is not int
                        or not isinstance(items, list) or start < 0 or count < 0
                        or start + count > len(old) or change.get("length") != len(old)):
                    raise SaveConflict("drawing changed")
                body[name] = old[:start] + items + old[start + count:]

        saved = save_sketch(sid, body)
        if saved is not None:
            _record_token(sid, token or secrets.token_hex(12))
            if key is not None:
                _client_writes[key] = seq
            _close_previous(sid, previous)
        return saved


def rename_sketch(sid: str, title: str) -> dict[str, Any] | None:
    with _lock:
        doc = load_sketch(sid)
        if not doc:
            return None
        doc["title"] = clean_title(title)
        doc["modified"] = now_iso()
        _atomic_json(sketch_path(sid), doc)
        _record_token(sid, secrets.token_hex(12))
    return doc


def duplicate_sketch(sid: str) -> dict[str, Any] | None:
    src = load_sketch(sid)
    if not src:
        return None
    title = clean_title(src.get("title"))
    if not title.endswith(" copy"):
        title = (title + " copy")[:80]
    doc = create_sketch(title=title, paper=clean_paper(src.get("paper")),
                        strokes=list(src.get("strokes") or []),
                        shapes=list(src.get("shapes") or []))
    extra = {k: v for k, v in src.items() if k not in _RESERVED_DOC_KEYS or k == "layers"}
    if extra:
        doc.update(extra)
        with _lock:
            _atomic_json(sketch_path(doc["id"]), doc)
    return doc


def delete_sketch(sid: str) -> bool:
    if not ID_RE.fullmatch(sid):
        return False
    root = sketch_dir(sid)
    if not root.is_dir():
        return False
    with _lock:
        for dirpath, dirnames, filenames in os.walk(root, topdown=False):
            for name in filenames:
                try:
                    Path(dirpath, name).unlink()
                except OSError:
                    return False
            for name in dirnames:
                try:
                    Path(dirpath, name).rmdir()
                except OSError:
                    return False
        try:
            root.rmdir()
        except OSError:
            return False
    return True


def unique_filename(folder: Path, filename: str) -> str:
    """Keep the given name if it is free; otherwise append -2, -3, ... before the suffix."""
    stem = Path(filename).stem
    ext = Path(filename).suffix
    candidate = filename
    n = 2
    while (folder / candidate).is_file():
        candidate = f"{stem}-{n}{ext}"
        n += 1
        if n > 9999:
            return filename
    return candidate


def save_export(sid: str, filename: str, body: bytes) -> dict[str, Any] | None:
    if not ID_RE.fullmatch(sid) or not sketch_path(sid).is_file():
        return None
    if not SAFE_FILE_RE.fullmatch(filename) or ".." in filename or "/" in filename or "\\" in filename:
        return None
    folder = exports_dir(sid)
    filename = unique_filename(folder, filename)
    if not SAFE_FILE_RE.fullmatch(filename):
        return None
    dest = folder / filename
    _atomic_write(dest, body)
    return {"filename": filename, "url": f"/api/sketches/{sid}/exports/{urllib.parse.quote(filename)}",
            "bytes": len(body)}


def list_exports(sid: str) -> list[dict[str, Any]]:
    folder = exports_dir(sid)
    if not folder.is_dir():
        return []
    rows = []
    for p in sorted(folder.iterdir(), key=lambda x: x.stat().st_mtime, reverse=True):
        if not p.is_file() or p.name.startswith("."):
            continue
        mime = "image/svg+xml" if p.suffix.lower() == ".svg" else "image/png" if p.suffix.lower() == ".png" else "application/octet-stream"
        rows.append({
            "filename": p.name,
            "url": f"/api/sketches/{sid}/exports/{urllib.parse.quote(p.name)}",
            "mime": mime,
            "bytes": p.stat().st_size,
        })
    return rows


def origin_ok(handler: BaseHTTPRequestHandler) -> bool:
    raw = (handler.headers.get("Origin") or "").strip()
    if not raw:
        raw = (handler.headers.get("Referer") or "").strip()
        if not raw:
            return True
    try:
        u = urllib.parse.urlparse(raw)
    except ValueError:
        return False
    host = (u.hostname or "").lower()
    return host in ("127.0.0.1", "localhost", "::1")


def read_clrcat() -> dict[str, Any]:
    import importlib.util
    spec = importlib.util.spec_from_file_location("skb_clrcat", str(SYS / "clrcat.py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    try:
        return mod.catalogs(ROOT)
    except OSError:
        return {"ok": False, "installed": True, "catalogs": [],
                "message": "clrCAT's colors can't be read right now."}


class Handler(BaseHTTPRequestHandler):
    server_version = "SKETCHBOOK/1"

    def log_message(self, fmt: str, *args: Any) -> None:
        sys.stderr.write("%s - %s\n" % (self.address_string(), fmt % args))

    def _client_ok(self) -> bool:
        host = self.client_address[0]
        return host in ("127.0.0.1", "::1", "localhost")

    def _send(self, code: int, body: bytes, ctype: str, extra: dict[str, str] | None = None) -> None:
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        if extra:
            for k, v in extra.items():
                self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def _json(self, code: int, data: dict[str, Any]) -> None:
        raw = (json.dumps(data, indent=2) + "\n").encode("utf-8")
        self._send(code, raw, "application/json; charset=utf-8")

    def _read_json(self) -> dict[str, Any]:
        try:
            n = int(self.headers.get("Content-Length") or "0")
        except ValueError:
            n = 0
        if n < 0 or n > 20_000_000:
            return {}
        raw = self.rfile.read(n) if n else b""
        if not raw:
            return {}
        try:
            data = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, ValueError):
            return {}
        return data if isinstance(data, dict) else {}

    def _forbid(self) -> None:
        self._json(403, {"ok": False, "error": "loopback only"})

    def do_OPTIONS(self) -> None:
        if not self._client_ok() or not origin_ok(self):
            self._forbid()
            return
        self.send_response(204)
        self.send_header("Allow", "GET, POST, PUT, DELETE, HEAD, OPTIONS")
        self.end_headers()

    def do_HEAD(self) -> None:
        self.do_GET(head=True)

    def do_GET(self, head: bool = False) -> None:
        if not self._client_ok():
            self._forbid()
            return
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path or "/"

        if path in ("/api/health", "/health"):
            self._json(200, {"ok": True, "sku": SKU, "port": PORT, "bind": HOST})
            return
        if path == "/api/clrcat":
            host = (self.headers.get("Host") or "").lower()
            try:
                local = urllib.parse.urlparse("//" + host).hostname in ("127.0.0.1", "localhost", "::1")
            except ValueError:
                local = False
            site = (self.headers.get("Sec-Fetch-Site") or "").lower()
            if not local or not origin_ok(self) or site in ("cross-site", "same-site"):
                self._forbid()
                return
            self._json(200, read_clrcat())
            return
        if path == "/api/sketches":
            self._json(200, {"ok": True, "sketches": list_sketches()})
            return

        m = re.match(r"^/api/sketches/(skb-[a-z0-9]{6,32})$", path)
        if m:
            with _lock:
                doc = load_sketch(m.group(1))
                token = save_token(m.group(1)) if doc else ""
            if not doc:
                self._json(404, {"ok": False, "error": "not found"})
                return
            self._json(200, {"ok": True, "sketch": doc, "saveToken": token})
            return

        m = re.match(r"^/api/sketches/(skb-[a-z0-9]{6,32})/exports$", path)
        if m:
            if not load_sketch(m.group(1)):
                self._json(404, {"ok": False, "error": "not found"})
                return
            self._json(200, {"ok": True, "files": list_exports(m.group(1))})
            return

        m = re.match(r"^/api/sketches/(skb-[a-z0-9]{6,32})/exports/([^/]+)$", path)
        if m:
            sid, name = m.group(1), urllib.parse.unquote(m.group(2))
            if not SAFE_FILE_RE.fullmatch(name):
                self._json(400, {"ok": False, "error": "bad filename"})
                return
            dest = exports_dir(sid) / name
            if not dest.is_file() or dest.resolve().parent != exports_dir(sid).resolve():
                self._json(404, {"ok": False, "error": "not found"})
                return
            ctype = "image/svg+xml; charset=utf-8" if dest.suffix.lower() == ".svg" else (
                "image/png" if dest.suffix.lower() == ".png" else "application/octet-stream")
            body = dest.read_bytes()
            extra = {"Content-Disposition": f'attachment; filename="{name}"'}
            if head:
                self.send_response(200)
                self.send_header("Content-Type", ctype)
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                return
            self._send(200, body, ctype, extra)
            return

        self._static(path, head=head)

    def _static(self, path: str, head: bool = False) -> None:
        if path == "/":
            path = "/index.html"
        rel = path.lstrip("/")
        if ".." in rel or rel.startswith("/") or "\\" in rel:
            self._json(400, {"ok": False, "error": "bad path"})
            return
        dest = (SYS / rel).resolve()
        if not str(dest).startswith(str(SYS.resolve())) or not dest.is_file():
            self._json(404, {"ok": False, "error": "not found"})
            return
        ext = dest.suffix.lower()
        ctypes = {
            ".html": "text/html; charset=utf-8",
            ".js": "application/javascript; charset=utf-8",
            ".css": "text/css; charset=utf-8",
            ".json": "application/json; charset=utf-8",
            ".svg": "image/svg+xml",
            ".md": "text/plain; charset=utf-8",
            ".txt": "text/plain; charset=utf-8",
        }
        body = dest.read_bytes()
        if head:
            self.send_response(200)
            self.send_header("Content-Type", ctypes.get(ext, "application/octet-stream"))
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            return
        self._send(200, body, ctypes.get(ext, "application/octet-stream"))

    def do_PUT(self) -> None:
        self._write("PUT")

    def do_POST(self) -> None:
        self._write("POST")

    def do_DELETE(self) -> None:
        if not self._client_ok() or not origin_ok(self):
            self._forbid()
            return
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path or "/"
        m = re.match(r"^/api/sketches/(skb-[a-z0-9]{6,32})$", path)
        if not m:
            self._json(404, {"ok": False, "error": "not found"})
            return
        ok = delete_sketch(m.group(1))
        if not ok:
            self._json(404, {"ok": False, "error": "not found"})
            return
        self._json(200, {"ok": True})

    def _write(self, method: str) -> None:
        if not self._client_ok() or not origin_ok(self):
            self._forbid()
            return
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path or "/"
        body = self._read_json()

        if path == "/api/sketches" and method == "POST":
            doc = create_sketch(title=clean_title(body.get("title")),
                                paper=clean_paper(body.get("paper")),
                                strokes=body.get("strokes") if isinstance(body.get("strokes"), list) else None)
            self._json(200, {"ok": True, "sketch": doc, "saveToken": save_token(doc["id"])})
            return

        m = re.match(r"^/api/sketches/(skb-[a-z0-9]{6,32})$", path)
        if m and method in ("PUT", "POST"):
            sid = m.group(1)
            try:
                with _lock:
                    doc = write_sketch(sid, body)
                    token = save_token(sid) if doc else ""
            except SaveConflict:
                self._json(409, {"ok": False, "error": "Could not save this drawing because it changed.", "conflict": True})
                return
            if not doc:
                self._json(404, {"ok": False, "error": "not found"})
                return
            self._json(200, {"ok": True, "sketch": meta_of(doc), "saveToken": token})
            return

        m = re.match(r"^/api/sketches/(skb-[a-z0-9]{6,32})/rename$", path)
        if m and method == "POST":
            with _lock:
                doc = rename_sketch(m.group(1), clean_title(body.get("title")))
                token = save_token(doc["id"]) if doc else ""
            if not doc:
                self._json(404, {"ok": False, "error": "not found"})
                return
            self._json(200, {"ok": True, "sketch": meta_of(doc), "saveToken": token})
            return

        m = re.match(r"^/api/sketches/(skb-[a-z0-9]{6,32})/duplicate$", path)
        if m and method == "POST":
            doc = duplicate_sketch(m.group(1))
            if not doc:
                self._json(404, {"ok": False, "error": "not found"})
                return
            self._json(200, {"ok": True, "sketch": doc, "saveToken": save_token(doc["id"])})
            return

        m = re.match(r"^/api/sketches/(skb-[a-z0-9]{6,32})/export$", path)
        if m and method == "POST":
            self._export(m.group(1), body)
            return

        self._json(404, {"ok": False, "error": "not found"})

    def _export(self, sid: str, body: dict[str, Any]) -> None:
        if not load_sketch(sid):
            self._json(404, {"ok": False, "error": "not found"})
            return
        fmt = str(body.get("format") or "svg").lower()
        style = str(body.get("style") or "themed").lower()
        if style not in ("themed", "plain"):
            style = "themed"
        try:
            scale = int(body.get("scale") or 1)
        except (TypeError, ValueError):
            scale = 1
        if scale not in (1, 2, 4):
            scale = 1
        doc = load_sketch(sid) or {}
        title = re.sub(r"[^\w\- ]+", "", clean_title(doc.get("title"))).strip().replace(" ", "-") or "sketch"
        if fmt == "svg":
            svg = str(body.get("svg") or "")
            if not svg.lstrip().startswith("<") or "<svg" not in svg:
                self._json(400, {"ok": False, "error": "missing svg"})
                return
            if not svg.lstrip().startswith("<?xml"):
                svg = '<?xml version="1.0" encoding="UTF-8"?>\n' + svg
            filename = f"{title}-{style}.svg"
            saved = save_export(sid, filename, svg.encode("utf-8"))
        elif fmt == "png":
            raw = str(body.get("png") or "")
            if raw.startswith("data:"):
                try:
                    raw = raw.split(",", 1)[1]
                except IndexError:
                    raw = ""
            try:
                blob = base64.b64decode(raw, validate=False)
            except (ValueError, TypeError):
                blob = b""
            if not blob.startswith(b"\x89PNG"):
                self._json(400, {"ok": False, "error": "missing png"})
                return
            filename = f"{title}-{style}@{scale}x.png"
            saved = save_export(sid, filename, blob)
        else:
            self._json(400, {"ok": False, "error": "format must be svg or png"})
            return
        if not saved:
            self._json(400, {"ok": False, "error": "could not save export"})
            return
        saved["ok"] = True
        saved["mime"] = "image/svg+xml" if fmt == "svg" else "image/png"
        self._json(200, saved)


def main() -> int:
    # Hard rule: loopback only. SKB_HOST is ignored if someone tries to widen it.
    SKETCHES.mkdir(parents=True, exist_ok=True)
    EXPORTS.mkdir(parents=True, exist_ok=True)
    httpd = ThreadingHTTPServer((HOST, PORT), Handler)
    bound = httpd.server_address[0]
    if bound not in ("127.0.0.1", "localhost", "::1"):
        httpd.server_close()
        print("SKETCHBOOK refuses to bind anywhere but 127.0.0.1", file=sys.stderr)
        return 2
    print(f"SKETCHBOOK {SKU} on http://{HOST}:{PORT}/ (loopback only)", flush=True)
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nbye", flush=True)
    finally:
        httpd.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
