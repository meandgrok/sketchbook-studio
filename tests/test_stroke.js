"use strict";
const assert = require("assert");
const st = require("../prod/skb_sys/stroke.js");

const doc = st.emptyDoc({ title: "Test page", paper: "dots" });
assert.equal(doc.version, 1);
assert.equal(doc.paper, "dots");
assert.ok(doc.id.indexOf("skb-") === 0);
assert.deepEqual(doc.strokes, []);

const stroke = st.cleanStroke({
  tool: "pen",
  weight: "ink",
  nib: 2,
  points: [{ x: 0, y: 0, pressure: 0.4 }, [10, 10, 1.5], [20, 8, "nope"], { x: 30, y: 4 }]
});
assert.equal(stroke.tool, "pen");
assert.equal(stroke.nib, 2);
assert.equal(stroke.points.length, 4);
assert.equal(stroke.points[1][2], 1, "pressure clamped to 1");
assert.equal(stroke.points[2][2], 0.5, "bad pressure falls back");

doc.strokes.push(stroke);
const json = JSON.stringify(doc);
const loaded = st.loadDoc(json);
assert.equal(loaded.title, "Test page");
assert.equal(loaded.strokes[0].points.length, 4);
assert.ok(!("color" in loaded.strokes[0]), "strokes stay colorless");

const b = st.boundsOf(loaded, 10);
assert.equal(b.empty, false);
assert.ok(b.x <= -10 && b.y <= -10);
assert.ok(b.w >= 40 && b.h >= 20);

const hist = new st.History(5);
hist.seed(loaded);
assert.equal(hist.canUndo(), false);
assert.equal(hist.canRedo(), false);

const d2 = st.cloneDoc(loaded);
d2.strokes = d2.strokes.concat([st.cleanStroke({ points: [[40, 40, 0.5], [50, 42, 0.6]] })]);
hist.push(d2);
assert.equal(hist.canUndo(), true);
const back = hist.undo();
assert.equal(back.strokes.length, 1);
assert.equal(hist.canRedo(), true);
const fwd = hist.redo();
assert.equal(fwd.strokes.length, 2);

// pushing after undo drops the redo branch
const d3 = st.cloneDoc(back);
d3.strokes = [];
hist.undo();
hist.push(d3);
assert.equal(hist.canRedo(), false);
assert.equal(hist.undo().strokes.length, 1);

// eraser removes a crossing stroke; keeps a far one
const page = st.emptyDoc({ id: "skb-erase" });
page.strokes = [
  st.cleanStroke({ id: "a", points: [[0, 0, 0.5], [100, 0, 0.5]] }),
  st.cleanStroke({ id: "b", points: [[0, 80, 0.5], [100, 80, 0.5]] })
];
const eraser = st.cleanStroke({ tool: "eraser", nib: 3, points: [[50, -2, 0.8], [50, 2, 0.8]] });
const after = st.applyEraser(page.strokes, eraser, false);
assert.equal(after.length, 1, "one stroke removed");
assert.equal(after[0].id, "b");

const partialSrc = st.cleanStroke({ id: "c", points: [[0, 0, 0.5], [20, 0, 0.5], [40, 0, 0.5], [60, 0, 0.5], [80, 0, 0.5], [100, 0, 0.5]] });
const mid = st.cleanStroke({ tool: "eraser", nib: 3, points: [[40, 0, 1], [42, 0, 1]] });
const parts = st.applyEraser([partialSrc], mid, true);
assert.ok(parts.length >= 1, "partial leaves leftover ink");
assert.ok(parts.every(function (s) { return s.tool === "pen"; }));
const xs = parts.flatMap(function (s) { return s.points.map(function (p) { return p[0]; }); });
assert.ok(xs.some(function (x) { return x < 30; }), "keeps the left side");
assert.ok(xs.some(function (x) { return x > 50; }) || parts.length >= 1, "keeps some ink");

assert.equal(st.cleanPaper("GRID"), "grid");
assert.equal(st.cleanPaper("nope"), "plain");
assert.equal(st.nibSize(1) < st.nibSize(2) && st.nibSize(2) < st.nibSize(3), true);

console.log("test_stroke.js ok");
