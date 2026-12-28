"""RW_LUX 20261227: roseIMG luxury chrome and server persistence of drawing layers. No browser needed."""
import json
import os
import re
import sys
import tempfile
import threading
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SYS = ROOT / "prod" / "skb_sys"
html = (SYS / "index.html").read_text(encoding="utf-8")
css = (SYS / "app.css").read_text(encoding="utf-8")
app = (SYS / "app.js").read_text(encoding="utf-8")

# Option 1 chrome and primary CTA tokens.
assert 'data-rw-standalone-header' in html
assert 'id="cartBtn"' in html and 'class="rw-cart-btn"' in html
assert 'rw-rail' in html and 'id="railShut"' in html and 'id="railOpen"' in html
assert 'id="btnMore"' in html and 'rw-btn-primary" id="btnExport"' in html
assert "--dex-role-cta-bg" in css and "--dex-role-cta-ink" in css
# Every original control id survives.
for ident in ["btnNew", "shelfSearch", "sketchList", "btnPen", "btnEraser", "btnLine", "btnBox", "btnEllipse",
              "btnFill", "btnSelect", "btnFaint", "btnAccent", "stabilize", "btnPaper", "btnUndo", "btnRedo",
              "btnClear", "btnExport", "paper", "nameDlg", "nameInput", "confirmDlg", "exportDlg", "exportCopy",
              "exportList", "capTitle", "capMark"]:
    assert f'id="{ident}"' in html, ident
for ident in ["btnPencil", "btnMarker", "btnHighlighter", "btnDropper", "brushSize", "brushOpacity", "layerList", "btnAddLayer", "keysDlg"]:
    assert f'id="{ident}"' in html, ident
# No native title tooltips in markup, no native dialogs in script.
assert not re.search(r'\stitle="', html), "title tooltip in markup"
assert not re.search(r'\b(window\.)?(alert|confirm|prompt)\(', app)
assert 'spellcheck="true"' in html and 'spellcheck="false"' not in html
# Menu geometry.
assert re.search(r"\.rw-menu button[^{]*\{[^}]*height: 27px", css)
assert "border-radius: 10px" in css
# Tool dock clicks are not strokes.
assert 'closest("#toolbar, #brushBar, .rw-menu' in app
# Existing shortcuts preserved.
for key in ['"p"', '"e"', '"l"', '"b"', '"c"', '"f"', '"v"', '"["', '"]"', '"g"']:
    assert f"key === {key}" in app, key

# Server keeps layers through save, reload and duplicate.
tmp = tempfile.mkdtemp(prefix="skb-lux-")
os.environ["SKB_DATA"] = tmp
sys.path.insert(0, str(SYS))
import server  # noqa: E402

doc = server.create_sketch(title="Layers")
sid = doc["id"]
saved = server.save_sketch(sid, {"title": "Layers", "paper": "plain",
    "strokes": [{"id": "st-1", "tool": "pen", "weight": "ink", "nib": 2, "points": [[0, 0, 0.5]], "brush": "pencil", "color": "#c4606e", "layer": "ly-1"}],
    "shapes": [],
    "layers": [{"id": "base", "name": "Ink", "visible": True}, {"id": "ly-1", "name": "Color", "visible": False}]})
assert saved["layers"][1]["visible"] is False
again = server.save_sketch(sid, {"title": "Layers renamed", "strokes": saved["strokes"], "shapes": []})
assert again["layers"][1]["name"] == "Color", "a save without layers must not drop them"
loaded = server.load_sketch(sid)
assert loaded["strokes"][0]["brush"] == "pencil" and loaded["layers"][1]["id"] == "ly-1"
dup = server.duplicate_sketch(sid)
assert server.load_sketch(dup["id"])["layers"][1]["name"] == "Color"
print("luxury chrome + layer persistence ok")

# Airbrush, softness slider, SVG soft layer, shortcut sheet columns, layer menu placement, title rule.
html = (ROOT / "prod" / "skb_sys" / "index.html").read_text()
app = (ROOT / "prod" / "skb_sys" / "app.js").read_text()
css = (ROOT / "prod" / "skb_sys" / "app.css").read_text()
assert 'id="btnAirbrush"' in html and 'id="paperSoft"' in html
assert 'id="brushBlur" min="0" max="16"' in html
assert 'setTool("airbrush")' in app and 'feGaussianBlur' in app
assert 'state.blur = 5' in app
assert 'kind === "layer"' in app
assert 'grid-template-columns: 1fr 1fr' in css and '.paper-soft' in css
assert "roseIMG · " in app
print("airbrush + layout polish ok")
