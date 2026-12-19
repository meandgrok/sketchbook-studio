"use strict";
const assert = require("assert");
const sh = require("../prod/skb_sys/shapes.js");
const st = require("../prod/skb_sys/stroke.js");

const line = sh.cleanShape({ type: "line", a: [0, 0], b: [40, 0], nib: 2 });
assert.equal(line.type, "line");
assert.deepEqual(line.b, [40, 0]);

const snapped = sh.snapAngle([0, 0], [10, 1], 15);
assert.ok(Math.abs(snapped[1]) < 1e-9, "near-horizontal snaps to 0°");
const snap45 = sh.snapAngle([0, 0], [10, 10], 15);
assert.ok(Math.abs(snap45[0] - snap45[1]) < 1e-6, "45° stays 45°");

const square = sh.rectFromDrag([10, 10], [40, 25], true);
assert.equal(square[1][0] - square[0][0], square[2][1] - square[1][1], "shift makes a square");

const box = sh.cleanShape({ type: "box", corners: square, weight: "ink", nib: 2 });
assert.equal(box.corners.length, 4);
const moved = sh.moveShape(box, 5, -2);
assert.equal(moved.corners[0][0], square[0][0] + 5);
assert.equal(box.corners[0][0], square[0][0], "move does not mutate source");

const skewed = sh.setCorner(box, 2, [80, 90]);
assert.deepEqual(skewed.corners[2], [80, 90]);
assert.notDeepEqual(skewed.corners[2], box.corners[2]);

const ell = sh.cleanShape({ type: "ellipse", corners: sh.rectFromDrag([0, 0], [40, 20], false), filled: true });
const ring = sh.ellipsePath(ell.corners, 32);
assert.ok(ring.length >= 32);
assert.ok(sh.pointInPoly([20, 10], ring), "center of ellipse is inside");
assert.ok(!sh.pointInPoly([200, 10], ring), "far point is outside");
assert.ok(sh.hitShape(ell, [20, 10], 4), "filled ellipse hits interior");

// flood fill a closed box in a tiny mask
const w = 20, h = 20;
const ink = new Uint8Array(w * h);
function setInk(x, y) { ink[y * w + x] = 1; }
for (let x = 3; x <= 16; x++) { setInk(x, 3); setInk(x, 16); }
for (let y = 3; y <= 16; y++) { setInk(3, y); setInk(16, y); }
const flooded = sh.floodToShape(ink, w, h, 10, 10, "ink", [0, 0], 1);
assert.ok(flooded.ok, "closed region fills");
assert.equal(flooded.shape.type, "fill");
assert.ok(flooded.shape.points.length >= 3);
assert.ok(sh.pointInPoly([10, 10], flooded.shape.points));

const leakedInk = new Uint8Array(w * h);
const leak = sh.floodToShape(leakedInk, w, h, 5, 5, "ink");
assert.equal(leak.ok, false);
assert.equal(leak.reason, "open");

// document compatibility: old sketch without shapes still loads
const old = st.loadDoc({ version: 1, id: "skb-old", title: "Old", paper: "plain",
  strokes: [{ points: [[0, 0, 0.5], [8, 2, 0.5]] }] });
assert.ok(old);
assert.equal(old.strokes.length, 1);
assert.deepEqual(old.shapes, []);

const doc = st.emptyDoc({ id: "skb-new", title: "New" });
doc.shapes = [box, line];
const hist = new st.History();
hist.seed(doc);
const d2 = st.cloneDoc(doc);
d2.shapes = [box];
hist.push(d2);
assert.equal(hist.canUndo(), true);
assert.equal(hist.undo().shapes.length, 2);

const b = st.boundsOf(doc, 0);
assert.ok(b.w >= 40 && b.h >= 15, "bounds include shapes");

console.log("test_shapes.js ok");
