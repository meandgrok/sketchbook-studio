"""roseIMG proof-gate fixes (20261227):
  1. #btnMore is a borderless ghost icon at rest in Orbital Obsidian and Solar Alabaster,
     with a soft surface only on hover / focus-visible / open menu (HIG 02).
  2. Airbrush softness does not leak into Line, Box or Circle: leaving Airbrush resets Soft to 0,
     and exported SVG shapes carry no filter="url(#blur-...)".
Needs Playwright (python) and Chromium.
"""
import os
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SYS = ROOT / "prod" / "skb_sys"
from playwright.sync_api import sync_playwright  # noqa: E402

MORE = """() => { const b = document.getElementById('btnMore'); const c = getComputedStyle(b);
  return { bg: c.backgroundColor, bc: c.borderTopColor, bw: c.borderTopWidth, expanded: b.getAttribute('aria-expanded') }; }"""

failures = []


def ok(cond, msg):
    print(("  ok   " if cond else "  FAIL ") + msg)
    if not cond:
        failures.append(msg)


def transparent(color):
    return color in ("transparent", "rgba(0, 0, 0, 0)")


def free_port():
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    port = s.getsockname()[1]
    s.close()
    return port


def drag(pg, x1, y1, x2, y2):
    box = pg.locator("#paper").bounding_box()
    pg.mouse.move(box["x"] + x1, box["y"] + y1)
    pg.mouse.down()
    pg.mouse.move(box["x"] + x2, box["y"] + y2, steps=6)
    pg.mouse.up()
    pg.wait_for_timeout(200)


def saved_doc(pg):
    return pg.evaluate("fetch('/api/sketches').then(r=>r.json()).then(j=>fetch('/api/sketches/'+j.sketches[0].id).then(r=>r.json()))")


def main():
    port = free_port()
    data = tempfile.mkdtemp(prefix="skb-proof-")
    env = dict(os.environ, SKB_PORT=str(port), SKB_DATA=data)
    proc = subprocess.Popen([sys.executable, str(SYS / "server.py")], env=env,
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        base = f"http://127.0.0.1:{port}/"
        for _ in range(50):
            try:
                urllib.request.urlopen(base, timeout=1).read()
                break
            except Exception:
                time.sleep(0.1)
        with sync_playwright() as p:
            browser = p.chromium.launch()
            for skin, name in (("cc.dex", "Orbital Obsidian"), ("cc.dxl", "Solar Alabaster")):
                print(name)
                pg = browser.new_page(viewport={"width": 1100, "height": 760})
                pg.goto(base)
                pg.wait_for_timeout(900)
                pg.evaluate("s => { if (window.__dsc && window.__dsc.pick) window.__dsc.pick(s); }", skin)
                pg.wait_for_timeout(500)
                pg.mouse.move(5, 400)
                pg.wait_for_timeout(150)
                rest = pg.evaluate(MORE)
                ok(transparent(rest["bg"]), f"#btnMore rest background transparent (got {rest['bg']})")
                ok(transparent(rest["bc"]) or rest["bw"] == "0px", f"#btnMore rest border transparent (got {rest['bc']} {rest['bw']})")
                pg.hover("#btnMore")
                pg.wait_for_timeout(200)
                hov = pg.evaluate(MORE)
                ok(not transparent(hov["bg"]), f"#btnMore hover shows a soft surface (got {hov['bg']})")
                pg.mouse.move(5, 400)
                pg.click("#btnMore")
                pg.wait_for_timeout(300)
                opn = pg.evaluate(MORE)
                ok(opn["expanded"] == "true" and not transparent(opn["bg"]), f"#btnMore open-menu surface (expanded {opn['expanded']}, bg {opn['bg']})")
                pg.keyboard.press("Escape")
                pg.wait_for_timeout(200)
                pg.close()

            # Softness leak: Airbrush -> Line / Box / Circle.
            pg = browser.new_page(viewport={"width": 1100, "height": 760})
            pg.goto(base)
            pg.wait_for_timeout(900)
            if pg.locator("#btnNew").is_visible():
                pg.click("#btnNew")
                if pg.locator("#nameDlg[open]").count():
                    pg.fill("#nameInput", "Soft shapes")
                    pg.click("#nameOk")
                pg.wait_for_timeout(500)
            print("Airbrush softness vs shapes")
            y = 120
            for tool, label in (("btnLine", "Line"), ("btnBox", "Box"), ("btnEllipse", "Circle")):
                pg.click("#btnAirbrush")
                pg.wait_for_timeout(100)
                soft_air = pg.input_value("#brushBlur")
                ok(float(soft_air) == 5, f"Airbrush starts Soft at 5 (got {soft_air})")
                pg.click("#" + tool)
                pg.wait_for_timeout(100)
                soft = pg.input_value("#brushBlur")
                ok(float(soft) == 0, f"Airbrush -> {label} resets Soft to 0 (got {soft})")
                drag(pg, 300, y, 460, y + 70)
                y += 110
            # Pen still resets, and a Soft value set by hand on a shape tool is kept when moving between shapes.
            pg.click("#btnAirbrush")
            pg.click("#btnPen")
            ok(float(pg.input_value("#brushBlur")) == 0, "Airbrush -> Pen resets Soft to 0")
            pg.click("#btnBox")
            pg.evaluate("() => { const s = document.getElementById('brushBlur'); s.value = 4; s.dispatchEvent(new Event('input')); }")
            pg.click("#btnLine")
            ok(float(pg.input_value("#brushBlur")) == 4, "Soft set by hand on Box carries to Line (explicit choice kept)")
            pg.wait_for_timeout(1200)
            doc = saved_doc(pg)
            shapes = doc["sketch"].get("shapes", [])
            ok(len(shapes) >= 3, f"three shapes saved (got {len(shapes)})")
            blurred = [s for s in shapes[:3] if s.get("blur")]
            ok(not blurred, f"shapes drawn after Airbrush carry no blur (got {[s.get('blur') for s in shapes]})")
            pg.close()
            browser.close()
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except Exception:
            proc.kill()

    # Exported SVG of the saved sketch: the first three shapes must not reference a blur filter.
    sys.path.insert(0, str(ROOT / "tests"))
    import json
    sketches = sorted(Path(data, "sketches").glob("*/page.sketch"))
    docs = [json.loads(f.read_text()) for f in sketches]
    docs = [d.get("sketch", d) for d in docs]
    target = [d for d in docs if d.get("title") == "Soft shapes"]
    if not target:
        ok(False, "saved 'Soft shapes' sketch found for export check")
    else:
        script = ("const st=require(process.argv[1]+'/stroke.js');const th=require(process.argv[1]+'/theme.js');"
                  "const ex=require(process.argv[1]+'/export.js');let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{"
                  "const doc=JSON.parse(s);process.stdout.write(ex.svgForDoc(doc, th.demoTheme('cc.dex'), 'themed'));});")
        res = subprocess.run(["node", "-e", script, str(SYS)], input=json.dumps(target[0]), capture_output=True, text=True)
        svg = res.stdout
        ok(res.returncode == 0 and "<svg" in svg, "SVG export produced")
        import re
        shape_tags = re.findall(r"<path\b[^>]*>", svg)
        bad = [t for t in shape_tags if "url(#blur-" in t]
        # the hand-set Soft 4 on the last shape is an explicit choice; only the first three must be crisp
        ok(len(shape_tags) >= 3, f"exported SVG contains the drawn shapes (got {len(shape_tags)} paths)")
        ok(not bad and "url(#blur-" not in svg and "feGaussianBlur" not in svg, f"exported SVG shapes after Airbrush have no blur filter (blurred paths: {len(bad)})")
        print(f"  export: {len(shape_tags)} shape tags, {len(bad)} with blur filter")
    print("proof fixes FAILED" if failures else "proof fixes ok")
    return 1 if failures else 0


if __name__ == "__main__":
    raise SystemExit(main())
