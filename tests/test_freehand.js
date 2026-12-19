"use strict";
const assert = require("assert");
const fh = require("../prod/skb_sys/freehand.js");

const line = [
  [0, 0, 0.5],
  [10, 0, 0.6],
  [20, 0, 0.7],
  [40, 2, 0.5],
  [80, 8, 0.4]
];

const outline = fh.getStroke(line, { size: 8, last: true, simulatePressure: false });
assert.ok(outline.length >= 8, "outline has enough points");
outline.forEach(function (p) {
  assert.ok(Array.isArray(p) && p.length >= 2, "pair");
  assert.ok(isFinite(p[0]) && isFinite(p[1]), "finite");
});

// Closed-ish polygon: first and last are near the start cap, area > 0.
let area = 0;
for (let i = 0; i < outline.length; i++) {
  const a = outline[i], b = outline[(i + 1) % outline.length];
  area += a[0] * b[1] - b[0] * a[1];
}
area = Math.abs(area / 2);
assert.ok(area > 50, "outline encloses area, got " + area);

// A dab (one point) still produces a small outline.
const dab = fh.getStroke([[12, 24, 0.8]], { size: 6, last: true });
assert.ok(dab.length >= 6, "dab outlines");

// Streamline does not throw on two points.
const short = fh.getStroke([[0, 0, 0.5], [1, 1, 0.5]], { size: 4, streamline: 0.8, last: true });
assert.ok(short.length >= 4, "short stroke outlines");

const path = fh.getSvgPathFromStroke(outline);
assert.ok(path.startsWith("M "), "path starts with M");
assert.ok(path.indexOf("Q") >= 0, "quadratic midpoints");
assert.ok(/Z$/.test(path.trim()), "path closed");
assert.ok(!/NaN/.test(path), "no NaN in path");

const pts = fh.getStrokePoints(line, { streamline: 0.4, last: true, simulatePressure: false });
assert.ok(pts[0].runningLength === 0, "start length 0");
assert.ok(pts[pts.length - 1].runningLength > 0, "accumulates length");
assert.ok(pts.every(function (p) { return p.pressure >= 0 && p.pressure <= 1; }), "pressure clamped");

console.log("test_freehand.js ok");
