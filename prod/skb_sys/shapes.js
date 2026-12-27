/* SKETCHBOOK · cc.skb · colorless shape and fill objects.
 * Lines, quads, ellipses and flood fills stay theme-relative, like strokes.
 */
(function (root) {
  "use strict";

  var TYPES = { line: 1, box: 1, ellipse: 1, fill: 1 };
  var WEIGHTS = { ink: 1, faint: 1, accent: 1 };

  function uid(prefix) {
    prefix = prefix || "sh";
    return prefix + "-" + Date.now().toString(16).slice(-6) + Math.random().toString(16).slice(2, 8);
  }

  function clampNib(n) {
    n = parseInt(n, 10);
    return n === 1 || n === 3 ? n : 2;
  }

  function cleanWeight(w) {
    w = String(w || "ink").toLowerCase();
    return WEIGHTS[w] ? w : "ink";
  }

  function pt(raw) {
    if (!raw) return null;
    var x, y;
    if (Array.isArray(raw)) { x = +raw[0]; y = +raw[1]; }
    else { x = +raw.x; y = +raw.y; }
    if (!isFinite(x) || !isFinite(y)) return null;
    return [Math.round(x * 100) / 100, Math.round(y * 100) / 100];
  }

  function pts(list) {
    var out = [], i, p;
    if (!Array.isArray(list)) return out;
    for (i = 0; i < list.length; i++) {
      p = pt(list[i]);
      if (p) out.push(p);
    }
    return out;
  }

  function dist(a, b) {
    var dx = b[0] - a[0], dy = b[1] - a[1];
    return Math.sqrt(dx * dx + dy * dy);
  }

  function add(a, b) { return [a[0] + b[0], a[1] + b[1]]; }
  function sub(a, b) { return [a[0] - b[0], a[1] - b[1]]; }
  function mid(a, b) { return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; }

  /** Snap a ray from origin to point onto 15° increments (shift-line). */
  function snapAngle(origin, point, stepDeg) {
    stepDeg = stepDeg || 15;
    var dx = point[0] - origin[0], dy = point[1] - origin[1];
    var len = Math.sqrt(dx * dx + dy * dy) || 0;
    if (len === 0) return [origin[0], origin[1]];
    var ang = Math.atan2(dy, dx);
    var step = stepDeg * Math.PI / 180;
    var snapped = Math.round(ang / step) * step;
    return [origin[0] + Math.cos(snapped) * len, origin[1] + Math.sin(snapped) * len];
  }

  /** Axis-aligned rect from two corners; shift forces a square. */
  function rectFromDrag(a, b, square) {
    var x0 = a[0], y0 = a[1], x1 = b[0], y1 = b[1];
    var w = x1 - x0, h = y1 - y0;
    if (square) {
      var s = Math.max(Math.abs(w), Math.abs(h)) || 0;
      w = (w < 0 ? -s : s);
      h = (h < 0 ? -s : s);
      x1 = x0 + w;
      y1 = y0 + h;
    }
    var l = Math.min(x0, x1), t = Math.min(y0, y1), r = Math.max(x0, x1), btm = Math.max(y0, y1);
    // TL, TR, BR, BL
    return [[l, t], [r, t], [r, btm], [l, btm]];
  }

  function bilinear(quad, u, v) {
    var a = quad[0], b = quad[1], c = quad[2], d = quad[3];
    var k00 = (1 - u) * (1 - v), k10 = u * (1 - v), k11 = u * v, k01 = (1 - u) * v;
    return [
      k00 * a[0] + k10 * b[0] + k11 * c[0] + k01 * d[0],
      k00 * a[1] + k10 * b[1] + k11 * c[1] + k01 * d[1]
    ];
  }

  function ellipsePath(quad, steps) {
    steps = steps || 64;
    var out = [], i, t, u, v;
    for (i = 0; i <= steps; i++) {
      t = (i / steps) * Math.PI * 2;
      u = 0.5 + 0.5 * Math.cos(t);
      v = 0.5 + 0.5 * Math.sin(t);
      out.push(bilinear(quad, u, v));
    }
    return out;
  }

  function movePts(list, dx, dy) {
    return (list || []).map(function (p) { return [p[0] + dx, p[1] + dy]; });
  }

  function cleanShape(raw) {
    if (!raw || typeof raw !== "object") return null;
    var type = String(raw.type || "").toLowerCase();
    if (!TYPES[type]) return null;
    var base = {
      id: String(raw.id || uid("sh")),
      type: type,
      weight: cleanWeight(raw.weight),
      nib: clampNib(raw.nib),
      filled: !!raw.filled
    };
    if (type === "line") {
      var a = pt(raw.a || (raw.points && raw.points[0]));
      var b = pt(raw.b || (raw.points && raw.points[1]));
      if (!a || !b) return null;
      base.a = a;
      base.b = b;
      return base;
    }
    if (type === "box" || type === "ellipse") {
      var corners = pts(raw.corners);
      if (corners.length !== 4) return null;
      base.corners = corners;
      return base;
    }
    if (type === "fill") {
      var contour = pts(raw.points || raw.contour);
      if (contour.length < 3) return null;
      base.points = contour;
      delete base.filled;
      delete base.nib;
      return base;
    }
    return null;
  }

  // Optional drawing fields (color, opacity, width, layer) ride along untouched when absent.
  var _cleanShapeBase = cleanShape;
  cleanShape = function (raw) {
    var out = _cleanShapeBase(raw);
    var lib = (typeof root !== "undefined" && root.SKBStroke) ? root.SKBStroke
      : (typeof require === "function" ? (function () { try { return require("./stroke.js"); } catch (e) { return null; } })() : null);
    if (out && lib && lib.carryLook) lib.carryLook(raw, out, false);
    return out;
  };

  function shapeBounds(shape, acc) {
    acc = acc || { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
    function eat(p) {
      if (!p) return;
      if (p[0] < acc.minX) acc.minX = p[0];
      if (p[1] < acc.minY) acc.minY = p[1];
      if (p[0] > acc.maxX) acc.maxX = p[0];
      if (p[1] > acc.maxY) acc.maxY = p[1];
    }
    if (!shape) return acc;
    if (shape.type === "line") { eat(shape.a); eat(shape.b); }
    else if (shape.corners) shape.corners.forEach(eat);
    else if (shape.points) shape.points.forEach(eat);
    return acc;
  }

  function moveShape(shape, dx, dy) {
    var s = cleanShape(shape);
    if (!s) return null;
    if (s.type === "line") { s.a = add(s.a, [dx, dy]); s.b = add(s.b, [dx, dy]); }
    else if (s.corners) s.corners = movePts(s.corners, dx, dy);
    else if (s.points) s.points = movePts(s.points, dx, dy);
    return s;
  }

  function setCorner(shape, index, point) {
    var s = cleanShape(shape);
    if (!s || !s.corners || index < 0 || index > 3) return s;
    s.corners = s.corners.slice();
    s.corners[index] = pt(point) || s.corners[index];
    return s;
  }

  function centroid(shape) {
    if (shape.type === "line") return mid(shape.a, shape.b);
    var list = shape.corners || shape.points || [];
    if (!list.length) return [0, 0];
    var x = 0, y = 0, i;
    for (i = 0; i < list.length; i++) { x += list[i][0]; y += list[i][1]; }
    return [x / list.length, y / list.length];
  }

  function rotateShape(shape, origin, radians) {
    var s = cleanShape(shape);
    if (!s) return null;
    function rot(p) {
      var dx = p[0] - origin[0], dy = p[1] - origin[1];
      var c = Math.cos(radians), si = Math.sin(radians);
      return [origin[0] + dx * c - dy * si, origin[1] + dx * si + dy * c];
    }
    if (s.type === "line") { s.a = rot(s.a); s.b = rot(s.b); }
    else if (s.corners) s.corners = s.corners.map(rot);
    else if (s.points) s.points = s.points.map(rot);
    return s;
  }

  function distToSeg(p, a, b) {
    var abx = b[0] - a[0], aby = b[1] - a[1];
    var len2 = abx * abx + aby * aby;
    var t = 0;
    if (len2 > 0) t = ((p[0] - a[0]) * abx + (p[1] - a[1]) * aby) / len2;
    if (t < 0) t = 0;
    else if (t > 1) t = 1;
    var x = a[0] + abx * t, y = a[1] + aby * t;
    var dx = p[0] - x, dy = p[1] - y;
    return Math.sqrt(dx * dx + dy * dy);
  }

  function pointInPoly(p, poly) {
    var inside = false, i, j, xi, yi, xj, yj;
    for (i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      xi = poly[i][0]; yi = poly[i][1];
      xj = poly[j][0]; yj = poly[j][1];
      if (((yi > p[1]) !== (yj > p[1])) &&
          (p[0] < (xj - xi) * (p[1] - yi) / ((yj - yi) || 1e-9) + xi)) {
        inside = !inside;
      }
    }
    return inside;
  }

  function hitShape(shape, p, slop) {
    slop = slop == null ? 8 : slop;
    if (!shape || !p) return null;
    if (shape.type === "line") {
      return distToSeg(p, shape.a, shape.b) <= slop ? { kind: "body" } : null;
    }
    if (shape.type === "box") {
      var c = shape.corners;
      var i;
      for (i = 0; i < 4; i++) {
        if (distToSeg(p, c[i], c[(i + 1) % 4]) <= slop) return { kind: "body" };
      }
      if (shape.filled && pointInPoly(p, c)) return { kind: "body" };
      return null;
    }
    if (shape.type === "ellipse") {
      var ring = ellipsePath(shape.corners, 48);
      var dmin = Infinity, j;
      for (j = 1; j < ring.length; j++) {
        dmin = Math.min(dmin, distToSeg(p, ring[j - 1], ring[j]));
      }
      if (dmin <= slop) return { kind: "body" };
      if (shape.filled && pointInPoly(p, ring)) return { kind: "body" };
      return null;
    }
    if (shape.type === "fill") {
      return pointInPoly(p, shape.points) ? { kind: "body" } : null;
    }
    return null;
  }

  function handleAt(shape, p, slop) {
    slop = slop == null ? 8 : slop;
    if (shape.type === "line") {
      if (dist(p, shape.a) <= slop) return { kind: "a" };
      if (dist(p, shape.b) <= slop) return { kind: "b" };
      return null;
    }
    if (shape.corners) {
      var i;
      for (i = 0; i < 4; i++) {
        if (dist(p, shape.corners[i]) <= slop) return { kind: "corner", index: i };
      }
      // rotation handle: above the top edge midpoint (corners 0-1)
      var rh = rotateHandlePos(shape);
      if (rh && dist(p, rh) <= slop) return { kind: "rotate" };
    }
    return null;
  }

  function rotateHandlePos(shape) {
    if (!shape.corners) return null;
    var a = shape.corners[0], b = shape.corners[1];
    var m = mid(a, b);
    var dx = b[0] - a[0], dy = b[1] - a[1];
    var len = Math.sqrt(dx * dx + dy * dy) || 1;
    // outward normal (up relative to TL->TR)
    var nx = -dy / len, ny = dx / len;
    // flip so it points away from the quad centroid
    var c = centroid(shape);
    var toC = [c[0] - m[0], c[1] - m[1]];
    if (nx * toC[0] + ny * toC[1] > 0) { nx = -nx; ny = -ny; }
    return [m[0] + nx * 22, m[1] + ny * 22];
  }

  function applyHandle(shape, handle, point, originStart, angle0) {
    if (!handle) return shape;
    if (handle.kind === "a") { var s = cleanShape(shape); s.a = pt(point) || s.a; return s; }
    if (handle.kind === "b") { var s2 = cleanShape(shape); s2.b = pt(point) || s2.b; return s2; }
    if (handle.kind === "corner") return setCorner(shape, handle.index, point);
    if (handle.kind === "rotate") {
      var o = originStart || centroid(shape);
      var start = handle.start || point;
      var a0 = Math.atan2((start[1] - o[1]), (start[0] - o[0]));
      var a1 = Math.atan2((point[1] - o[1]), (point[0] - o[0]));
      return rotateShape(shape, o, a1 - a0);
    }
    return shape;
  }

  /* ---- flood fill + contour ---- */

  function closeGaps(mask, w, h, radius) {
    // Dilate then erode a binary Uint8 mask (1 = ink).
    radius = radius || 2;
    var dil = morph(mask, w, h, radius, true);
    return morph(dil, w, h, radius, false);
  }

  function morph(src, w, h, r, dilate) {
    var out = new Uint8Array(w * h);
    var x, y, dx, dy, i, on, nx, ny;
    for (y = 0; y < h; y++) {
      for (x = 0; x < w; x++) {
        on = dilate ? 0 : 1;
        for (dy = -r; dy <= r && (dilate ? !on : on); dy++) {
          ny = y + dy;
          if (ny < 0 || ny >= h) continue;
          for (dx = -r; dx <= r; dx++) {
            nx = x + dx;
            if (nx < 0 || nx >= w) continue;
            if (src[ny * w + nx]) {
              if (dilate) { on = 1; break; }
            } else if (!dilate) {
              on = 0; break;
            }
          }
        }
        out[y * w + x] = on;
      }
    }
    return out;
  }

  function floodMask(ink, w, h, sx, sy) {
    sx = Math.round(sx); sy = Math.round(sy);
    if (sx < 0 || sy < 0 || sx >= w || sy >= h) return null;
    if (ink[sy * w + sx]) return { leak: false, empty: true, mask: null };
    var fill = new Uint8Array(w * h);
    var stack = [sx, sy];
    var i, x, y, edge = 0, count = 0;
    var max = w * h;
    while (stack.length) {
      y = stack.pop();
      x = stack.pop();
      if (x < 0 || y < 0 || x >= w || y >= h) continue;
      i = y * w + x;
      if (fill[i] || ink[i]) continue;
      fill[i] = 1;
      count++;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) edge++;
      if (count > max * 0.6) return { leak: true, mask: null, count: count };
      stack.push(x + 1, y, x - 1, y, x, y + 1, x, y - 1);
    }
    // A fill that pours along a large fraction of the frame edge is a leak.
    var rim = 2 * (w + h);
    if (edge > rim * 0.35) return { leak: true, mask: fill, count: count };
    return { leak: false, mask: fill, count: count };
  }

  function traceContour(mask, w, h) {
    // Walk the first boundary pixel clockwise.
    var x, y, sx = -1, sy = -1, i;
    for (y = 0; y < h && sx < 0; y++) {
      for (x = 0; x < w; x++) {
        if (mask[y * w + x]) { sx = x; sy = y; break; }
      }
    }
    if (sx < 0) return [];
    // Moore neighborhood clockwise starting east
    var dirs = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
    var path = [], cx = sx, cy = sy, dir = 0, guard = 0, k, nx, ny, found;
    do {
      path.push([cx, cy]);
      found = false;
      // start searching a little left of the way we came in
      for (k = 0; k < 8; k++) {
        var d = (dir + 6 + k) % 8;
        nx = cx + dirs[d][0];
        ny = cy + dirs[d][1];
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        if (mask[ny * w + nx]) {
          cx = nx; cy = ny; dir = d; found = true; break;
        }
      }
      if (!found) break;
      guard++;
    } while ((cx !== sx || cy !== sy) && guard < w * h);
    return simplify(path, 1.2);
  }

  function simplify(points, eps) {
    if (points.length <= 4) return points.slice();
    // Ramer–Douglas–Peucker
    function rdp(pts, a, b, out) {
      var maxD = 0, idx = -1, i, d;
      for (i = a + 1; i < b; i++) {
        d = distToSeg(pts[i], pts[a], pts[b]);
        if (d > maxD) { maxD = d; idx = i; }
      }
      if (maxD > eps && idx >= 0) {
        rdp(pts, a, idx, out);
        rdp(pts, idx, b, out);
      } else {
        out.push(pts[b]);
      }
    }
    var out = [points[0]];
    rdp(points, 0, points.length - 1, out);
    return out;
  }

  /**
   * Flood-fill an ink mask (Uint8, 1 = ink) at world/bitmap coords.
   * ink may already have had small gaps closed by the caller.
   */
  function floodToShape(ink, w, h, x, y, weight, origin, scale) {
    origin = origin || [0, 0];
    scale = scale || 1;
    var res = floodMask(ink, w, h, x, y);
    if (!res || res.empty) return { ok: false, reason: "on-ink" };
    if (res.leak || !res.mask) return { ok: false, reason: "open" };
    var contour = traceContour(res.mask, w, h);
    if (contour.length < 3) return { ok: false, reason: "tiny" };
    var world = contour.map(function (p) {
      return [origin[0] + p[0] / scale, origin[1] + p[1] / scale];
    });
    var shape = cleanShape({ type: "fill", weight: weight || "ink", points: world });
    return { ok: true, shape: shape };
  }

  var api = {
    TYPES: TYPES,
    uid: uid,
    cleanShape: cleanShape,
    cleanWeight: cleanWeight,
    snapAngle: snapAngle,
    rectFromDrag: rectFromDrag,
    bilinear: bilinear,
    ellipsePath: ellipsePath,
    moveShape: moveShape,
    setCorner: setCorner,
    rotateShape: rotateShape,
    centroid: centroid,
    hitShape: hitShape,
    handleAt: handleAt,
    rotateHandlePos: rotateHandlePos,
    applyHandle: applyHandle,
    shapeBounds: shapeBounds,
    closeGaps: closeGaps,
    floodMask: floodMask,
    floodToShape: floodToShape,
    pointInPoly: pointInPoly,
    distToSeg: distToSeg,
    pt: pt
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.SKBShapes = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
