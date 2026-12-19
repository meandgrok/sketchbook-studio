"use strict";
const assert = require("assert");
const { XMLParser } = (function () {
  // no extra XML lib: use a light well-formedness check
  return {};
})();
const st = require("../prod/skb_sys/stroke.js");
const theme = require("../prod/skb_sys/theme.js");
const exp = require("../prod/skb_sys/export.js");

const doc = st.emptyDoc({ id: "skb-ex", title: "Arrow", paper: "plain" });
doc.strokes = [
  st.cleanStroke({ points: [[10, 10, 0.4], [40, 12, 0.6], [90, 40, 0.8], [120, 44, 0.5]] }),
  st.cleanStroke({ weight: "faint", nib: 1, points: [[20, 80, 0.5], [80, 82, 0.5]] })
];

const pal = theme.demoTheme("elle.phx");
const svg = exp.svgForDoc(doc, pal, "themed");
assert.ok(svg.startsWith("<?xml version=\"1.0\" encoding=\"UTF-8\"?>"), "xml decl");
assert.ok(/<svg[\s>]/.test(svg), "svg root");
assert.ok(/xmlns="http:\/\/www.w3.org\/2000\/svg"/.test(svg), "svg ns");
assert.ok(/viewBox="/.test(svg), "viewBox present");
const vb = svg.match(/viewBox="([^"]+)"/)[1].split(/\s+/).map(Number);
assert.equal(vb.length, 4, "viewBox has 4 numbers");
assert.ok(vb.every(isFinite), "viewBox finite");
assert.ok(vb[2] > 0 && vb[3] > 0, "viewBox has size");
// cropped around the drawing, not a huge empty page
assert.ok(vb[0] < 10 && vb[1] < 10, "viewBox origin padded around ink");
assert.ok(vb[2] < 400 && vb[3] < 400, "viewBox is cropped, not a full desk");
assert.ok(svg.indexOf('fill="' + pal.paper + '"') >= 0, "themed paper");
assert.ok((svg.match(/<path /g) || []).length === 2, "two ink paths");
assert.ok(svg.trim().endsWith("</svg>"), "closed root");
assert.ok(!/NaN/.test(svg), "no NaN");
// well-formed enough: equal open/close for svg, path self-contained
assert.equal((svg.match(/<svg\b/g) || []).length, 1);
assert.equal((svg.match(/<\/svg>/g) || []).length, 1);

const plain = exp.svgForDoc(doc, pal, "plain");
assert.ok(plain.indexOf("currentColor") >= 0, "plain uses currentColor");
assert.ok(/color="#000000"/.test(plain), "plain color fallback #000");
assert.ok(plain.indexOf('fill="' + pal.paper + '"') < 0, "plain has no paper fill");
assert.ok(plain.indexOf("skb-glow") < 0, "plain has no glow filter");

const empty = st.emptyDoc({ id: "empty" });
const emptySvg = exp.svgForDoc(empty, pal, "plain");
assert.ok(/viewBox="/.test(emptySvg), "empty doc still has viewBox");

const path = exp.pathFor(doc.strokes[0], true);
assert.ok(path.startsWith("M "), "path");
assert.ok(/Z$/.test(path.trim()), "closed path");

console.log("test_export.js ok");
