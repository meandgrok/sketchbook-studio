/* SKETCHBOOK · cc.skb · stroke outline
 *
 * A compact, local implementation of the perfect-freehand outline
 * algorithm (Steve Ruiz, MIT). Vendored here so the rom never loads
 * a CDN. See vendor/perfect-freehand/LICENSE.
 *
 * Points are {x, y, pressure} or [x, y, pressure]. The outline is a
 * closed polygon of [x, y] pairs, suitable for canvas fill or SVG.
 */
(function (root) {
  "use strict";

  function num(v, d) {
    v = +v;
    return isFinite(v) ? v : d;
  }

  function clamp(n, a, b) {
    return n < a ? a : n > b ? b : n;
  }

  function lrp(a, b, t) {
    return a + (b - a) * t;
  }

  function dist(a, b) {
    var dx = b.x - a.x, dy = b.y - a.y;
    return Math.sqrt(dx * dx + dy * dy);
  }

  function toPoint(raw) {
    if (!raw) return null;
    if (typeof raw.x === "number") {
      return {
        x: raw.x,
        y: raw.y,
        pressure: raw.pressure == null ? 0.5 : num(raw.pressure, 0.5)
      };
    }
    if (Array.isArray(raw) && raw.length >= 2) {
      return {
        x: +raw[0],
        y: +raw[1],
        pressure: raw.length > 2 ? num(raw[2], 0.5) : 0.5
      };
    }
    return null;
  }

  function defaults(options) {
    options = options || {};
    var start = options.start || {};
    var end = options.end || {};
    return {
      size: num(options.size, 8),
      thinning: options.thinning == null ? 0.5 : num(options.thinning, 0.5),
      smoothing: options.smoothing == null ? 0.5 : num(options.smoothing, 0.5),
      streamline: options.streamline == null ? 0.5 : num(options.streamline, 0.5),
      easing: typeof options.easing === "function" ? options.easing : function (t) { return t; },
      simulatePressure: options.simulatePressure !== false,
      last: !!options.last,
      start: {
        cap: start.cap !== false,
        taper: num(start.taper, 0),
        easing: typeof start.easing === "function" ? start.easing : function (t) { return t; }
      },
      end: {
        cap: end.cap !== false,
        taper: num(end.taper, 0),
        easing: typeof end.easing === "function" ? end.easing : function (t) { return t; }
      }
    };
  }

  /**
   * Smooth input points into a run of stroke points with radius,
   * running length, and unit vector.
   */
  function getStrokePoints(points, options) {
    var opt = defaults(options);
    var pts = [];
    var i, p;
    if (!points || !points.length) return pts;
    for (i = 0; i < points.length; i++) {
      p = toPoint(points[i]);
      if (p) pts.push(p);
    }
    if (!pts.length) return [];

    // Dedup exact repeats so a stuck sample does not zero the vector.
    var cleaned = [pts[0]];
    for (i = 1; i < pts.length; i++) {
      if (pts[i].x !== cleaned[cleaned.length - 1].x ||
          pts[i].y !== cleaned[cleaned.length - 1].y) {
        cleaned.push(pts[i]);
      } else {
        cleaned[cleaned.length - 1].pressure = pts[i].pressure;
      }
    }
    pts = cleaned;

    // A single point becomes a tiny two-point dab so it still outlines.
    if (pts.length === 1) {
      pts = [
        pts[0],
        { x: pts[0].x + 0.01, y: pts[0].y, pressure: pts[0].pressure }
      ];
    }

    var streamline = clamp(opt.streamline, 0, 0.95);
    var t = 0.15 + (1 - streamline) * 0.85;
    var sm = [{ x: pts[0].x, y: pts[0].y, pressure: pts[0].pressure }];
    for (i = 1; i < pts.length; i++) {
      sm.push({
        x: lrp(sm[i - 1].x, pts[i].x, t),
        y: lrp(sm[i - 1].y, pts[i].y, t),
        pressure: lrp(sm[i - 1].pressure, pts[i].pressure, t)
      });
    }
    if (opt.last) {
      sm[sm.length - 1] = {
        x: pts[pts.length - 1].x,
        y: pts[pts.length - 1].y,
        pressure: pts[pts.length - 1].pressure
      };
    }

    var out = [];
    var len = 0;
    var prev = sm[0];
    out.push({
      x: prev.x,
      y: prev.y,
      pressure: clamp(prev.pressure, 0, 1),
      vector: { x: 1, y: 0 },
      distance: 0,
      runningLength: 0
    });

    for (i = 1; i < sm.length; i++) {
      var cur = sm[i];
      var d = dist(prev, cur);
      if (d <= 0) continue;
      len += d;
      var vx = (cur.x - prev.x) / d;
      var vy = (cur.y - prev.y) / d;
      var pressure = cur.pressure;
      if (opt.simulatePressure) {
        // Faster travel thins the stroke; slower travel thickens it.
        var acc = clamp(d / Math.max(1, opt.size), 0, 1);
        pressure = clamp(0.5 - acc * 0.45 + (1 - acc) * 0.15, 0.05, 1);
      }
      out.push({
        x: cur.x,
        y: cur.y,
        pressure: clamp(pressure, 0, 1),
        vector: { x: vx, y: vy },
        distance: d,
        runningLength: len
      });
      prev = cur;
    }

    if (out.length === 1) {
      out.push({
        x: out[0].x + 0.01,
        y: out[0].y,
        pressure: out[0].pressure,
        vector: { x: 1, y: 0 },
        distance: 0.01,
        runningLength: 0.01
      });
    }

    // Smooth vectors so sharp corners do not spike the outline.
    for (i = 1; i < out.length - 1; i++) {
      var a = out[i - 1].vector, b = out[i].vector;
      var sx = a.x + b.x, sy = a.y + b.y;
      var sl = Math.sqrt(sx * sx + sy * sy) || 1;
      out[i].vector = { x: sx / sl, y: sy / sl };
    }
    return out;
  }

  function radiusFor(pressure, opt) {
    var thin = opt.thinning;
    var t = opt.easing(clamp(pressure, 0, 1));
    var r;
    if (thin >= 0) r = opt.size * (1 - thin * (1 - t));
    else r = opt.size * (1 - thin * (t - 1));
    return Math.max(0.25, r / 2);
  }

  function taperScale(running, total, taper, ease) {
    if (!taper || total <= 0) return 1;
    var span = Math.min(taper, total);
    if (span <= 0) return 1;
    var t = clamp(running / span, 0, 1);
    return ease(t);
  }

  /**
   * Build a left/right outline around stroke points and cap the ends.
   */
  function getStrokeOutlinePoints(strokePoints, options) {
    var opt = defaults(options);
    var pts = strokePoints || [];
    if (pts.length < 2) return [];

    var total = pts[pts.length - 1].runningLength;
    var left = [];
    var right = [];
    var i;

    for (i = 0; i < pts.length; i++) {
      var p = pts[i];
      var r = radiusFor(p.pressure, opt);
      r *= taperScale(p.runningLength, total, opt.start.taper, opt.start.easing);
      r *= taperScale(total - p.runningLength, total, opt.end.taper, opt.end.easing);
      r = Math.max(0.2, r);

      var vx = p.vector.x, vy = p.vector.y;
      var nx = -vy, ny = vx;
      var smooth = clamp(opt.smoothing, 0, 1);
      if (i > 0 && i < pts.length - 1 && smooth > 0) {
        // Blend with neighbors so the outline is not jagged.
        var pv = pts[i - 1].vector, nv = pts[i + 1].vector;
        var bx = lrp(vx, (pv.x + vx + nv.x) / 3, smooth);
        var by = lrp(vy, (pv.y + vy + nv.y) / 3, smooth);
        var bl = Math.sqrt(bx * bx + by * by) || 1;
        nx = -(by / bl);
        ny = bx / bl;
      }

      left.push([p.x + nx * r, p.y + ny * r]);
      right.push([p.x - nx * r, p.y - ny * r]);
    }

    var outline = left.slice();
    var last = pts[pts.length - 1];
    var first = pts[0];

    if (opt.end.cap) {
      capArc(outline, last, last.vector, radiusFor(last.pressure, opt) *
        taperScale(0, total, opt.end.taper, opt.end.easing) || 0.2);
    }
    for (i = right.length - 1; i >= 0; i--) outline.push(right[i]);
    if (opt.start.cap) {
      var sv = { x: -first.vector.x, y: -first.vector.y };
      capArc(outline, first, sv, radiusFor(first.pressure, opt) *
        taperScale(0, total, opt.start.taper, opt.start.easing) || 0.2);
    }
    return outline;
  }

  function capArc(outline, p, vector, r) {
    r = Math.max(0.2, r);
    var steps = 8;
    var nx = -vector.y, ny = vector.x;
    var i;
    for (i = 1; i < steps; i++) {
      var a = (Math.PI * i) / steps;
      var c = Math.cos(a), s = Math.sin(a);
      // Rotate the left normal toward the right normal around the tip.
      var cx = nx * c - vector.x * s;
      var cy = ny * c - vector.y * s;
      outline.push([p.x + cx * r, p.y + cy * r]);
    }
  }

  function getStroke(points, options) {
    return getStrokeOutlinePoints(getStrokePoints(points, options), options);
  }

  /** Mid-point quadratic path, closed, from an outline polygon. */
  function getSvgPathFromStroke(stroke) {
    var pts = stroke || [];
    if (!pts.length) return "";
    var d = [];
    var i, p0, p1, mx, my;
    p0 = pts[0];
    d.push("M", fix(p0[0]), fix(p0[1]), "Q");
    for (i = 0; i < pts.length; i++) {
      p0 = pts[i];
      p1 = pts[(i + 1) % pts.length];
      mx = (p0[0] + p1[0]) / 2;
      my = (p0[1] + p1[1]) / 2;
      d.push(fix(p0[0]), fix(p0[1]), fix(mx), fix(my));
    }
    d.push("Z");
    return d.join(" ");
  }

  function fix(n) {
    return Math.round(n * 100) / 100;
  }

  var api = {
    getStroke: getStroke,
    getStrokePoints: getStrokePoints,
    getStrokeOutlinePoints: getStrokeOutlinePoints,
    getSvgPathFromStroke: getSvgPathFromStroke,
    toPoint: toPoint,
    defaults: defaults
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.SKBFreehand = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
