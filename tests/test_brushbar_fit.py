"""roseIMG brush bar fit (20261227): every visible control inside #brushBar sits inside the pill.

At 1100x760, in Orbital Obsidian (cc.dex) and Solar Alabaster (cc.dxl), with Undo and Redo showing:
  child.left >= bar.left + 8 and child.right <= bar.right - 8 for every visible descendant,
  bar.left >= toolDock.right + 10, the bar stays inside the canvas, and the bar keeps two rows.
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
  let minL = Infinity, minR = Infinity, count = 0;
  for (const e of bar.querySelectorAll('*')) {
    if (!vis(e)) continue;
    count++;
    const r = e.getBoundingClientRect();
    minL = Math.min(minL, r.left - b.left);
    minR = Math.min(minR, b.right - r.right);
    if (r.left < b.left + 8 || r.right > b.right - 8 || r.top < b.top - 0.5 || r.bottom > b.bottom + 0.5)
      bad.push((e.id || e.className || e.tagName) + ' L' + (r.left - b.left).toFixed(1) + ' R' + (b.right - r.right).toFixed(1));
  }
  const rows = [...bar.querySelectorAll('.bar-row')].map(r => r.getBoundingClientRect());
  const seps = [...bar.querySelectorAll('.dock-sep')].map(e => e.getBoundingClientRect().width);
  return { bar: [b.left, b.top, b.right, b.bottom], dockRight: dock.right, wrap: [wrap.left, wrap.right],
           bad, minL, minR, count, rows: rows.length, rowTops: rows.map(r => Math.round(r.top)),
           rowHeights: rows.map(r => Math.round(r.height)), seps,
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
    pg.mouse.move(box["x"] + 300, box["y"] + y)
    pg.mouse.down()
    pg.mouse.move(box["x"] + 420, box["y"] + y + 30, steps=5)
    pg.mouse.up()
    pg.wait_for_timeout(150)


def check(label, m):
    problems = []
    if m["bad"]:
        problems.append("controls outside the pill: " + "; ".join(m["bad"][:6]))
    if m["bar"][0] < m["dockRight"] + 10:
        problems.append(f"bar overlaps tool dock: bar.left {m['bar'][0]:.1f} dock.right {m['dockRight']:.1f}")
    if m["bar"][2] > m["wrap"][1]:
        problems.append("bar runs past the canvas right edge")
    if m["rows"] != 2 or len(set(m["rowTops"])) != 2:
        problems.append(f"expected two rows, got tops {m['rowTops']}")
    if any(h > 40 for h in m["rowHeights"]):
        problems.append(f"a row wrapped: heights {m['rowHeights']}")
    if any(w < 0.5 for w in m["seps"]):
        problems.append(f"a divider collapsed: {m['seps']}")
    status = "FAIL" if problems else "ok"
    print(f"{label}: {status} bar [{m['bar'][0]:.1f}, {m['bar'][2]:.1f}] dock.right {m['dockRight']:.1f} "
          f"dock gap {m['bar'][0] - m['dockRight']:.1f} min left pad {m['minL']:.1f} min right pad {m['minR']:.1f} "
          f"visible {m['count']} undo/redo {m['undo']}/{m['redo']}")
    for p in problems:
        print("   ", p)
    return not problems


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
            for skin, name in (("cc.dex", "Orbital Obsidian"), ("cc.dxl", "Solar Alabaster")):
                pg = browser.new_page(viewport={"width": 1100, "height": 760})
                pg.goto(base)
                pg.wait_for_timeout(900)
                pg.evaluate("s => { if (window.__dsc && window.__dsc.pick) window.__dsc.pick(s); }", skin)
                pg.wait_for_timeout(500)
                if pg.locator("#nameDlg[open]").count() == 0 and pg.locator("#btnNew").is_visible():
                    pg.click("#btnNew")
                    if pg.locator("#nameDlg[open]").count():
                        pg.fill("#nameInput", "Bar fit")
                        pg.click("#nameOk")
                    pg.wait_for_timeout(500)
                m0 = pg.evaluate(MEASURE)
                want = {"cc.dex": "rgb(7, 10, 15)", "cc.dxl": "rgb(255, 255, 255)"}[skin]
                if m0["bg"] != want:
                    print(f"{name}: warning, skin not confirmed (body background {m0['bg']})")
                else:
                    print(f"{name}: skin confirmed ({m0['bg']})")
                ok &= check(f"{name} fresh", m0)
                stroke(pg, 200)
                stroke(pg, 300)
                pg.keyboard.press("Control+z")
                pg.wait_for_timeout(300)
                m = pg.evaluate(MEASURE)
                if not (m["undo"] and m["redo"]):
                    print(f"{name}: warning, undo/redo not both visible")
                ok &= check(f"{name} undo+redo visible", m)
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
