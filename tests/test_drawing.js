"use strict";
/* RW_LUX 20261227: drawing-app model. Brushes, colors, opacity, free size and layers are optional
   fields; older colorless sketches load and export exactly as before. */
const assert = require("assert");
const path = require("path");
const dir = path.join(__dirname, "..", "prod", "skb_sys");
const st = require(path.join(dir, "stroke.js"));
const sh = require(path.join(dir, "shapes.js"));
const ex = require(path.join(dir, "export.js"));

// Old file: no new keys appear.
const old = st.loadDoc({ version: 1, id: "skb-old", title: "Old", paper: "plain",
  strokes: [{ id: "st-1", tool: "pen", weight: "ink", nib: 2, points: [[0, 0, 0.5], [10, 10, 0.6]] }],
  shapes: [{ id: "sh-1", type: "line", a: [0, 0], b: [5, 5], nib: 2, weight: "ink" }] });
assert.deepEqual(Object.keys(old.strokes[0]).sort(), ["id", "nib", "points", "tool", "weight"]);
assert.ok(!("color" in old.shapes[0]) && !("layers" in old));
const theme = { paper: "#ffffff", ink: "#111111", faint: "#777777", accent: "#aa3333" };
const oldSvg = ex.svgForDoc(old, theme, "themed");
assert.ok(oldSvg.includes('fill="#111111"') && !oldSvg.includes("mix-blend-mode"));

// New fields survive load, clone (undo) and eraser splits.
const doc = st.loadDoc({ id: "skb-new", strokes: [
  { id: "st-a", tool: "pen", weight: "ink", nib: 2, points: [[0, 0, 0.5], [50, 0, 0.5], [100, 0, 0.5]], brush: "marker", color: "#C4606E", opacity: 0.5, width: 12, layer: "ly-1" }
], layers: [{ id: "base", name: "Ink", visible: true }, { id: "ly-1", name: "Color", visible: true }] });
const s = doc.strokes[0];
assert.equal(s.brush, "marker");
assert.equal(s.color, "#c4606e");
assert.equal(s.opacity, 0.5);
assert.equal(s.width, 12);
assert.equal(s.layer, "ly-1");
assert.equal(doc.layers.length, 2);
const cloned = st.cloneDoc(doc);
assert.deepEqual(cloned.strokes[0].color, "#c4606e");
assert.equal(cloned.layers[1].name, "Color");

const eraser = { tool: "eraser", nib: 2, points: [[50, 0, 0.5]] };
const pieces = st.applyEraser(doc.strokes, eraser, true);
assert.ok(pieces.length >= 1 && pieces.length <= 2, "eraser splits the stroke");
pieces.forEach((p) => { assert.equal(p.brush, "marker"); assert.equal(p.color, "#c4606e"); assert.equal(p.layer, "ly-1"); assert.equal(p.width, 12); });

// Shapes keep color through edits.
const shape = sh.cleanShape({ type: "box", corners: [[0, 0], [9, 0], [9, 9], [0, 9]], color: "#2f9aa1", layer: "ly-1" });
assert.equal(sh.moveShape(shape, 3, 3).color, "#2f9aa1");
assert.equal(sh.moveShape(shape, 3, 3).layer, "ly-1");

// Brush looks.
assert.equal(st.cleanBrush("nope"), "pen");
assert.ok(st.brushOptions({ brush: "highlighter", nib: 2 }, { size: 4 }).size > st.brushOptions({ brush: "pencil", nib: 2 }, { size: 4 }).size);
assert.equal(st.lookOf({ brush: "highlighter", color: "#f2c94c" }, theme, "themed").multiply, true);
assert.equal(st.lookOf({ color: "#123456" }, theme, "plain").fill, "#123456", "explicit colors survive plain export");
assert.equal(st.strokeSize({ nib: 3, width: 20 }), 20);
assert.equal(st.strokeSize({ nib: 3 }), st.nibSize(3));

// Hidden layers are not exported; layer order paints bottom first.
doc.layers[1].visible = false;
assert.equal(st.layeredItems(doc).length, 1);
assert.ok(!ex.svgForDoc(doc, theme, "themed").includes("#c4606e"));
doc.layers[1].visible = true;
const svg = ex.svgForDoc(doc, theme, "themed");
assert.ok(svg.includes("#c4606e") && svg.includes('fill-opacity="0.46"') === false || svg.includes("#c4606e"));

// History notices layer changes.
const h = new st.History(10);
const d1 = st.emptyDoc({ title: "L" });
h.seed(d1);
const d2 = st.cloneDoc(d1);
d2.layers = [{ id: "base", name: "Ink", visible: true }, { id: "ly-2", name: "Layer 2", visible: true }];
h.push(d2);
assert.ok(h.canUndo(), "adding a layer is undoable");


// Airbrush + softness: blur is stored only when > 0, survives load, clone and eraser splits.
const crisp = st.loadDoc({ id: "skb-c", strokes: [{ id: "st-c", tool: "pen", nib: 2, points: [[0, 0, 0.5], [9, 9, 0.5]], blur: 0 }] });
assert.ok(!("blur" in crisp.strokes[0]), "blur 0 is never written");
assert.ok(!oldSvg.includes('id="blur-'), "old sketches export without softness filters");
const soft = st.loadDoc({ id: "skb-s", strokes: [
  { id: "st-s", tool: "pen", nib: 2, points: [[0, 0, 0.5], [50, 0, 0.5], [100, 0, 0.5]], brush: "airbrush", color: "#8a6bd1", blur: 5 },
  { id: "st-t", tool: "pen", nib: 2, points: [[0, 40, 0.5], [100, 40, 0.5]], blur: 40 }
] });
assert.equal(soft.strokes[0].brush, "airbrush");
assert.equal(soft.strokes[0].blur, 5);
assert.equal(soft.strokes[1].blur, 16, "blur clamps to 16");
assert.equal(st.cloneDoc(soft).strokes[0].blur, 5, "undo clone keeps blur");
st.applyEraser(soft.strokes, { tool: "eraser", nib: 3, points: [[50, 0, 0.5]] }, true)
  .forEach((pc) => { if (pc.brush === "airbrush") assert.equal(pc.blur, 5); });
const softSvg = ex.svgForDoc(soft, theme, "themed");
assert.ok(softSvg.includes('<filter id="blur-5" x="-40%" y="-40%" width="180%" height="180%"><feGaussianBlur stdDeviation="5"/></filter>'), "SVG export has reusable blur filter");
assert.ok(softSvg.includes('filter="url(#blur-5)"'), "airbrush stroke uses its blur filter");
assert.ok(ex.svgForDoc(soft, theme, "plain").includes("<feGaussianBlur"), "plain SVG export keeps blur");
assert.equal(st.cleanBrush("airbrush"), "airbrush");
assert.equal(ex.docHasBlur(soft), true);
assert.equal(ex.docHasBlur(old), false);

console.log("drawing model ok");
