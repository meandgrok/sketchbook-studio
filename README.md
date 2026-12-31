<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/banner/roseimg-banner-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/banner/roseimg-banner-light.png">
  <img alt="roseIMG: A pocket sketchbook with one good pen and lovely paper." src="docs/banner/roseimg-banner-light.png" width="100%">
</picture>

# SKETCHBOOK · cc.skb

**Early-stage production — runs.**

A local ink and shape studio by Dani and Grok · ALICE_BOX ([alicebox.io](https://alicebox.io), [dani@alicebox.io](mailto:dani@alicebox.io)), shared as part of [me & grok](https://github.com/meandgrok).

A pocket sketchbook. One good pen, pressure from a
Wacom tablet, smooth strokes, and paper that follows the active theme.
Phosphor ink on a dark terminal page, detective's ink on sepia paper, black
on cream in a light theme — the strokes themselves stay colorless, so the
same sketch repaints when the environment changes.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/roseimg-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/roseimg-light.png">
  <img alt="roseIMG showing a drawing of a cottage and pine trees beneath the sun, with purple, teal, and green rolling hills." src="docs/screenshots/roseimg-light.png" width="100%">
</picture>

Port: **43251** (loopback only, `127.0.0.1`). Never the LAN.

## Quick start

Python 3.9 or newer. The server uses only the Python standard library, and the
page is plain HTML, CSS, and JavaScript, so nothing needs to be installed.
Node.js is only needed to run the JavaScript tests.

From the repository root:

```
python run-standalone.py
```

This starts the server and opens [http://127.0.0.1:43251/](http://127.0.0.1:43251/)
in your browser. Use `python run-standalone.py --no-open` to start it without
opening a browser, and press Ctrl+C to stop it. On Windows, `run.bat` does the
same thing.

You can also start the server directly:

```
python prod/skb_sys/server.py
```

then open [http://127.0.0.1:43251/](http://127.0.0.1:43251/) yourself.

To see a sample page without saving anything, open
[http://127.0.0.1:43251/?demo=1](http://127.0.0.1:43251/?demo=1).

Set `SKB_PORT` to use a port other than 43251.

## Colors from clrCAT

Open **clrCAT** above the drawing to see your filed colors and every palette pack in clrCAT.
roseIMG reads them directly from the installed clrCAT, even when clrCAT is closed, and never
changes them. **Custom color** and **Free pick** still choose any color. Without clrCAT, the
plain color controls remain and a quiet hint says to get clrCAT from the Store.

### Tests

```
python tests/test_server.py
python tests/test_clrcat.py
node tests/test_freehand.js
node tests/test_stroke.js
node tests/test_shapes.js
node tests/test_export.js
node tests/test_theme.js
node tests/test_name_on_create.js
```

## Running inside a ROM desk

Inside the Pocket ROM desk this app came from, SKETCHBOOK opens as a
desk-sized window (1100×760) through the desk's window host.
`prod/run-in-deck-host.py` is kept for that setup; it needs the desk's window
host, which is not part of this repository. On its own, use
`run-standalone.py` as above.

## The pen

- A Wacom (or any pointer) stylus uses real pressure. The eraser end and the
  barrel button act as the eraser when the browser exposes them.
- A mouse or finger gets a steady or speed-based pressure instead.
- Coalesced pointer samples and a small stabilizer keep lines smooth. The
  Smooth slider adds more of that if you want it.
- Tools: Pen (P), Eraser (E), Line (L; Shift snaps 15°), Box (B; Shift for a
  square), Circle (C; Shift for a circle), Fill (F), and Select (V). After a
  box or ellipse is placed, its corner handles stay editable so you can skew
  it into any quad; a rotation handle sits above the top edge. Fill paints a
  closed box or ellipse directly, or flood-fills a freehand-enclosed region
  (with a little gap closing). Shapes use the current nib, not pressure, and
  stay selected until you deselect them (Esc, Enter, or a click on empty
  paper). Faint and Accent inks are theme-relative, like the pen.
- Three nib sizes (`[` `]`), undo and redo (Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y),
  and Clear with a confirmation.
- Paper: Plain, Dots, Grid, Lines (G cycles them). Space-drag or middle-drag
  pans; the wheel or a pinch zooms. Paper and ink follow the active theme
  skin live — a light skin gives light paper and dark ink, phosphor a dark
  green page with bright green ink, detective a sepia page. Switching the
  theme or skin updates the page without a reload.

## Files

Sketches live in this app's own `data/sketches/<id>/` folder as `page.sketch`
(JSON: title, dates, paper, colorless strokes and optional shapes). Older page.sketch files without a shapes list still load. The shelf on the left lists them: New, rename,
duplicate, delete (with confirmation). The page autosaves. Each theme
remembers the last sketch you had open. Set `SKB_DATA` to keep sketches in a
different folder.

## Export

SVG (vector paths, viewBox cropped to the ink plus a little padding) and PNG
at 1×, 2× or 4×. Each can be **as themed** (this paper and ink) or **plain**
(black ink on transparent; SVG uses `currentColor` with a `#000` fallback).
Exports are saved flat into one exports folder, named from
the sketch title with `-themed` or `-plain` (and `@2x` / `@4x` on PNGs). A
colliding name gets `-2`, `-3`, and is never overwritten. You can also download
or copy a PNG to the clipboard. Saved files in the export list can be dragged
out of the window.

Where exports are saved, in order of priority:

1. `SKB_EXPORTS`, if set, names the exports folder.
2. Otherwise, if a shared `.mypi` folder exists above the app (as it does
   inside the Pocket ROM collection), exports go to `.mypi/sketchbook/exports`.
3. Otherwise, in a standalone checkout, exports go to `data/exports` inside
   the app folder. The folder is created when the server starts.

## This computer only

The server binds `127.0.0.1` and will refuse any other host. There is no LAN
mode in this version.

## Layout

| Path | What it is |
|---|---|
| `run-standalone.py` | starts the server and opens it in the browser |
| `run.bat` | Windows launcher that calls `run-standalone.py` |
| `prod/skb_sys/server.py` | loopback-only HTTP server and sketch store |
| `prod/skb_sys/index.html`, `app.js`, `app.css` | the sketchbook page |
| `prod/skb_sys/stroke.js`, `shapes.js`, `freehand.js`, `export.js`, `theme.js` | strokes, shapes, freehand outlines, SVG/PNG export, themes |
| `prod/skb_sys/vendor/perfect-freehand/LICENSE` | MIT license notice for the perfect-freehand outline algorithm the freehand strokes are based on |
| `prod/run-in-deck-host.py` | launcher for the ROM desk window host (not included here) |
| `tests/` | server tests (Python) and client tests (Node.js) |
| `data/` | sketches (`data/sketches/`) and, standalone, exports (`data/exports/`); not tracked by git |

## Credits

Freehand stroke outlines are based on [perfect-freehand](https://github.com/steveruizok/perfect-freehand) by Steve Ruiz, MIT licensed. See `prod/skb_sys/vendor/perfect-freehand/LICENSE`.
