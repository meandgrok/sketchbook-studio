"""roseIMG brush bar fit (20261227): every visible control inside #brushBar sits inside the pill.

In Orbital Obsidian (cc.dex) and Solar Alabaster (cc.dxl), with Undo and Redo showing, at
1100x760, 1100x700, 1050x760, 980x760 and 980x700 with the sketches rail open and shut,
both with the default 20px canvas inset and with the canvas inset to 64px (the narrower canvas
Proof measured, where the 1100px bar used to spill once Redo appeared):
  child.left >= bar.left + 8 and child.right <= bar.right - 8 for every visible descendant,
  bar.scrollWidth <= bar.clientWidth (nothing spills past the pill),
  bar.left >= toolDock.right + 8 and no control overlaps the left tool dock,
  the bar stays inside the canvas, dividers stay visible, and at 1100x760 with the default inset
  the bar keeps two rows.
Needs Playwright (python) and Chromium. Skins come from the page's dsc loader when reachable.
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

MEASURE = """() => {
  const bar = document.getElementById('brushBar');
  const b = bar.getBoundingClientRect();
  const dock = document.getElementById('toolbar').getBoundingClientRect();
  const wrap = document.querySelector('.paper-wrap').getBoundingClientRect();
  const vis = e => { const r = e.getBoundingClientRect(); const cs = getComputedStyle(e);
    return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none'; };
  const bad = [];
  const dockHits = [];
  let minL = Infinity, minR = Infinity, count = 0;
  for (const e of bar.querySelectorAll('*')) {
    if (!vis(e)) continue;
    count++;
    const r = e.getBoundingClientRect();
    minL = Math.min(minL, r.left - b.left);
    minR = Math.min(minR, b.right - r.right);
    if (r.left < b.left + 8 || r.right > b.right - 8 || r.top < b.top - 0.5 || r.bottom > b.bottom + 0.5)
      bad.push((e.id || e.className || e.tagName) + ' L' + (r.left - b.left).toFixed(1) + ' R' + (b.right - r.right).toFixed(1));
    if (e.matches('button, input, label, output, .swatch') && r.right > dock.left && r.left < dock.right && r.bottom > dock.top && r.top < dock.bottom)
      dockHits.push(e.id || e.className || e.tagName);
  }
  const rows = [...bar.querySelectorAll('.bar-row')].map(r => r.getBoundingClientRect());
  const seps = [...bar.querySelectorAll('.dock-sep')].filter(vis).map(e => e.getBoundingClientRect().width);
  const app = document.querySelector('.app');
  return { bar: [b.left, b.top, b.right, b.bottom], dockRight: dock.right, wrap: [wrap.left, wrap.right],
           bad, dockHits, minL, minR, count, rows: rows.length, rowTops: rows.map(r => Math.round(r.top)),
           rowHeights: rows.map(r => Math.round(r.height)), seps, sw: bar.scrollWidth, cw: bar.clientWidth,
           railShut: !!(app && app.classList.contains('is-rail-shut')),
           undo: !document.getElementById('btnUndo').hidden, redo: !document.getElementById('btnRedo').hidden,
           bg: getComputedStyle(document.body).backgroundColor };
}"""


def free_port():
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    port = s.getsockname()[1]
    s.close()
    return port


def stroke(pg, y):
    box = pg.locator("#paper").bounding_box()
    pg.mouse.move(box["x"] + 150, box["y"] + y)
    pg.mouse.down()
    pg.mouse.move(box["x"] + 300, box["y"] + y + 30, steps=5)
    pg.mouse.up()
    pg.wait_for_timeout(150)


def check(label, m, two_rows):
    problems = []
    if m["bad"]:
        problems.append("controls outside the pill: " + "; ".join(str(x) for x in m["bad"][:6]))
    if m["sw"] > m["cw"]:
        problems.append(f"bar content spills: scrollWidth {m['sw']} > clientWidth {m['cw']}")
    if m["bar"][0] < m["dockRight"] + 8:
        problems.append(f"bar too close to tool dock: bar.left {m['bar'][0]:.1f} dock.right {m['dockRight']:.1f}")
    if m["dockHits"]:
        problems.append("controls overlap the tool dock: " + ", ".join(str(x) for x in m["dockHits"][:6]))
    if m["bar"][2] > m["wrap"][1] or m["bar"][0] < m["wrap"][0]:
        problems.append("bar runs past the canvas edge")
    if two_rows and (m["rows"] != 2 or len(set(m["rowTops"])) != 2 or any(h > 40 for h in m["rowHeights"])):
        problems.append(f"expected two single-line rows at 1100px, got tops {m['rowTops']} heights {m['rowHeights']}")
    if any(w < 0.5 for w in m["seps"]):
        problems.append(f"a divider collapsed: {m['seps']}")
    if not (m["undo"] and m["redo"]):
        problems.append("undo/redo not both visible")
    status = "FAIL" if problems else "ok"
    print(f"{label}: {status} bar [{m['bar'][0]:.1f}, {m['bar'][2]:.1f}] dock.right {m['dockRight']:.1f} "
          f"dock gap {m['bar'][0] - m['dockRight']:.1f} min left pad {m['minL']:.1f} min right pad {m['minR']:.1f} "
          f"scroll/client {m['sw']}/{m['cw']} row heights {m['rowHeights']} visible {m['count']}")
    for p in problems:
        print("   ", p)
    return not problems


def set_rail(pg, shut):
    is_shut = pg.evaluate("document.querySelector('.app').classList.contains('is-rail-shut')")
    if is_shut != shut:
        pg.click("#railShut" if shut else "#railOpen")
        pg.wait_for_timeout(400)


def main():
    port = free_port()
    data = tempfile.mkdtemp(prefix="skb-barfit-")
    env = dict(os.environ, SKB_PORT=str(port), SKB_DATA=data)
    proc = subprocess.Popen([sys.executable, str(SYS / "server.py")], env=env,
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    ok = True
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
            for inset in (20, 64):
                for W, H in ((1100, 760), (1100, 700), (1050, 760), (980, 760), (980, 700)):
                    for skin, name in (("cc.dex", "Orbital Obsidian"), ("cc.dxl", "Solar Alabaster")):
                        pg = browser.new_page(viewport={"width": W, "height": H})
                        pg.goto(base)
                        pg.wait_for_timeout(900)
                        pg.evaluate("s => { if (window.__dsc && window.__dsc.pick) window.__dsc.pick(s); }", skin)
                        pg.wait_for_timeout(500)
                        if inset != 20:
                            pg.add_style_tag(content=".paper-wrap { margin-left: %dpx !important; margin-right: %dpx !important; }" % (inset, inset))
                            pg.wait_for_timeout(200)
                        set_rail(pg, False)
                        if pg.locator("#btnNew").is_visible():
                            pg.click("#btnNew")
                            if pg.locator("#nameDlg[open]").count():
                                pg.fill("#nameInput", "Bar fit")
                                pg.click("#nameOk")
                            pg.wait_for_timeout(500)
                        bg = pg.evaluate("getComputedStyle(document.body).backgroundColor")
                        want = {"cc.dex": "rgb(7, 10, 15)", "cc.dxl": "rgb(255, 255, 255)"}[skin]
                        print(f"{W}x{H} {name}: " + ("skin confirmed" if bg == want else f"warning, skin not confirmed ({bg})"))
                        stroke(pg, 150)
                        stroke(pg, 220)
                        pg.keyboard.press("Control+z")
                        pg.wait_for_timeout(300)
                        for shut in (False, True):
                            set_rail(pg, shut)
                            m = pg.evaluate(MEASURE)
                            ok &= check(f"{W}x{H} {name} inset {inset} rail {'shut' if shut else 'open'}", m,
                                        two_rows=(W == 1100 and inset == 20))
                        pg.close()
            browser.close()
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except Exception:
            proc.kill()
    print("brush bar fit ok" if ok else "brush bar fit FAILED")
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
