/* SKETCHBOOK · cc.skb · colorless stroke model and undo/redo.
 * A stroke stores points + pressure + tool + weight. Color comes from the
 * current skin at paint/export time, never from the file.
 */
(function (root) {
  "use strict";

  var TOOLS = { pen: 1, eraser: 1 };
  var WEIGHTS = { ink: 1, faint: 1, accent: 1 };
  var PAPERS = { plain: 1, dots: 1, grid: 1, lines: 1 };
  var NIBS = { 1: 2.2, 2: 4.5, 3: 9 };
  /* Drawing-app brushes. "pen" is the original pressure pen and is never written to the file,
     so older sketches keep exactly the same shape. */
  var BRUSHES = { pen: 1, pencil: 1, marker: 1, highlighter: 1, airbrush: 1 };
  var BASE_LAYER = "base";
  var MAX_HISTORY = 80;

  function uid(prefix) {
    prefix = prefix || "s";
    var a = Math.random().toString(16).slice(2, 10);
    var b = Date.now().toString(16).slice(-6);
    return prefix + "-" + b + a;
  }

  function nowIso() {
    return new Date().toISOString();
  }

  function clampNib(n) {
    n = parseInt(n, 10);
    return n === 1 || n === 3 ? n : 2;
  }

  function nibSize(n) {
    return NIBS[clampNib(n)] || NIBS[2];
  }

  function cleanPaper(p) {
    p = String(p || "plain").toLowerCase();
    return PAPERS[p] ? p : "plain";
  }

  function cleanTool(t) {
    t = String(t || "pen").toLowerCase();
    return TOOLS[t] ? t : "pen";
  }

  function cleanWeight(w) {
    w = String(w || "ink").toLowerCase();
    return WEIGHTS[w] ? w : "ink";
  }

  function cleanBrush(b) {
    b = String(b || "pen").toLowerCase();
    return BRUSHES[b] ? b : "pen";
  }

  /** Optional explicit color, "#rrggbb". Anything else means "theme ink" (colorless). */
  function cleanColor(c) {
    if (typeof c !== "string") return "";
    c = c.trim().toLowerCase();
    if (/^#[0-9a-f]{6}$/.test(c)) return c;
    if (/^#[0-9a-f]{3}$/.test(c)) return "#" + c[1] + c[1] + c[2] + c[2] + c[3] + c[3];
    return "";
  }

  function cleanOpacity(o) {
    if (o == null || o === "") return null;
    o = +o;
    if (!isFinite(o)) return null;
    o = Math.round(Math.max(0.05, Math.min(1, o)) * 100) / 100;
    return o >= 1 ? null : o;
  }

  function cleanWidth(w) {
    if (w == null || w === "") return null;
    w = +w;
    if (!isFinite(w) || w <= 0) return null;
    return Math.round(Math.max(0.5, Math.min(80, w)) * 100) / 100;
  }

  /** Optional softness, 0-16 (SVG feGaussianBlur stdDeviation). Stored only when > 0. */
  function cleanBlur(b) {
    if (b == null || b === "") return null;
    b = +b;
    if (!isFinite(b) || b <= 0) return null;
    return Math.round(Math.min(16, b) * 10) / 10;
  }

  function cleanLayerId(l) {
    if (typeof l !== "string") return "";
    l = l.trim();
    return /^[A-Za-z0-9_-]{1,40}$/.test(l) && l !== BASE_LAYER ? l : "";
  }

  /** Copy the optional drawing fields (brush, color, opacity, width, layer) onto a cleaned object. */
  function carryLook(raw, out, allowBrush) {
    if (allowBrush) {
      var b = cleanBrush(raw.brush);
      if (b !== "pen") out.brush = b;
    }
    var c = cleanColor(raw.color);
    if (c) out.color = c;
    var o = cleanOpacity(raw.opacity);
    if (o != null) out.opacity = o;
    var w = cleanWidth(raw.width);
    if (w != null) out.width = w;
    var l = cleanLayerId(raw.layer);
    if (l) out.layer = l;
    var bl = cleanBlur(raw.blur);
    if (bl != null) out.blur = bl;
    return out;
  }

  function strokeSize(stroke) {
    if (stroke && stroke.width != null) {
      var w = cleanWidth(stroke.width);
      if (w != null) return w;
    }
    return nibSize(stroke && stroke.nib);
  }

  function cleanLayers(list) {
    if (!Array.isArray(list)) return null;
    var out = [], seen = {}, i, l, id;
    for (i = 0; i < list.length; i++) {
      l = list[i];
      if (!l || typeof l !== "object") continue;
      id = String(l.id || "");
      if (id !== BASE_LAYER) id = cleanLayerId(id);
      if (!id || seen[id]) continue;
      seen[id] = 1;
      out.push({
        id: id,
        name: String(l.name || "Layer").replace(/[\r\n]+/g, " ").slice(0, 40) || "Layer",
        visible: l.visible !== false
      });
    }
    if (!seen[BASE_LAYER]) out.unshift({ id: BASE_LAYER, name: "Ink", visible: true });
    return out;
  }

  function layerOf(item) {
    return (item && cleanLayerId(item.layer)) || BASE_LAYER;
  }

  function layersOf(doc) {
    var l = doc && Array.isArray(doc.layers) ? cleanLayers(doc.layers) : null;
    return l && l.length ? l : [{ id: BASE_LAYER, name: "Ink", visible: true }];
  }

  function hiddenLayers(doc) {
    var out = {}, list = (doc && doc.layers) || [], i;
    if (!Array.isArray(list)) return out;
    for (i = 0; i < list.length; i++) {
      if (list[i] && list[i].visible === false) out[list[i].id === BASE_LAYER ? BASE_LAYER : cleanLayerId(list[i].id)] = 1;
    }
    return out;
  }

  /**
   * Brush character. Each brush turns the chosen size into an outline:
   *  pen         the original pressure pen (unchanged)
   *  pencil      thinner, grainy, pressure-sensitive graphite
   *  marker      broad, almost constant width, slightly translucent
   *  highlighter wide flat chisel, translucent, drawn with multiply
   */
  var BRUSH_LOOK = {
    pen: { size: 1, thinning: 0.55, smoothing: 0.45, alpha: 1, cap: true },
    pencil: { size: 0.62, thinning: 0.72, smoothing: 0.5, alpha: 0.86, cap: true },
    marker: { size: 1.7, thinning: 0.12, smoothing: 0.55, alpha: 0.92, cap: true },
    highlighter: { size: 3.4, thinning: 0, smoothing: 0.6, alpha: 0.38, cap: false },
    airbrush: { size: 2.2, thinning: 0.2, smoothing: 0.6, alpha: 0.7, cap: true }
  };

  function brushLook(brush) {
    return BRUSH_LOOK[cleanBrush(brush)] || BRUSH_LOOK.pen;
  }

  function brushOptions(stroke, base) {
    var look = brushLook(stroke && stroke.brush);
    var o = {};
    var k;
    for (k in base) o[k] = base[k];
    o.size = strokeSize(stroke) * look.size;
    o.thinning = look.thinning;
    o.smoothing = look.smoothing;
    o.start = { cap: look.cap, taper: 0 };
    o.end = { cap: look.cap, taper: 0 };
    if (cleanBrush(stroke && stroke.brush) === "highlighter") o.simulatePressure = false;
    return o;
  }

  /** Final paint for a stroke or shape: { fill, alpha, multiply, pencil }. */
  function lookOf(item, theme, style) {
    item = item || {};
    theme = theme || {};
    var brush = cleanBrush(item.brush);
    var bl = brushLook(brush);
    var weight = cleanWeight(item.weight);
    var fill, alpha;
    if (item.color && cleanColor(item.color)) {
      fill = cleanColor(item.color);
      alpha = 1;
    } else if (style === "plain") {
      fill = brush === "highlighter" && weight === "ink" ? "#000000" : "currentColor";
      alpha = weight === "faint" ? 0.4 : weight === "accent" ? (item.type ? 0.7 : 1) : 1;
      if (!item.type && weight === "accent") alpha = 1;
    } else if (weight === "faint") {
      fill = theme.faint || theme.ink || "#000";
      alpha = theme.faintAlpha == null ? 0.4 : theme.faintAlpha;
    } else if (weight === "accent") {
      fill = theme.accent || theme.ink || "#000";
      alpha = theme.inkAlpha == null ? 1 : theme.inkAlpha;
    } else {
      fill = theme.ink || "#000";
      alpha = theme.inkAlpha == null ? 1 : theme.inkAlpha;
    }
    if (style === "plain" && item.color && cleanColor(item.color)) fill = cleanColor(item.color);
    alpha *= bl.alpha;
    if (item.opacity != null) {
      var o = +item.opacity;
      if (isFinite(o)) alpha *= Math.max(0.05, Math.min(1, o));
    }
    return {
      fill: fill,
      alpha: Math.round(alpha * 1000) / 1000,
      multiply: brush === "highlighter",
      pencil: brush === "pencil",
      brush: brush
    };
  }

  /** Items grouped by layer, bottom layer first; hidden layers dropped. Strokes then shapes inside a layer. */
  function layeredItems(doc) {
    var layers = layersOf(doc);
    var hidden = hiddenLayers(doc);
    var known = {};
    layers.forEach(function (l) { known[l.id] = 1; });
    var strokes = (doc && doc.strokes) || [];
    var shapes = (doc && doc.shapes) || [];
    var out = [];
    layers.forEach(function (l) {
      if (hidden[l.id]) return;
      var items = [];
      strokes.forEach(function (s) {
        if (!s || s.tool === "eraser") return;
        var lid = layerOf(s);
        if (!known[lid]) lid = BASE_LAYER;
        if (lid === l.id) items.push({ kind: "stroke", item: s });
      });
      shapes.forEach(function (g) {
        if (!g) return;
        var lid = layerOf(g);
        if (!known[lid]) lid = BASE_LAYER;
        if (lid === l.id) items.push({ kind: "shape", item: g });
      });
      out.push({ layer: l, items: items });
    });
    return out;
  }

  function cleanPoint(raw) {
    var x, y, pr;
    if (!raw) return null;
    if (Array.isArray(raw)) {
      x = +raw[0]; y = +raw[1]; pr = raw.length > 2 ? +raw[2] : 0.5;
    } else {
      x = +raw.x; y = +raw.y; pr = raw.pressure == null ? 0.5 : +raw.pressure;
    }
    if (!isFinite(x) || !isFinite(y)) return null;
    if (!isFinite(pr)) pr = 0.5;
    if (pr < 0) pr = 0;
    if (pr > 1) pr = 1;
    return [Math.round(x * 100) / 100, Math.round(y * 100) / 100, Math.round(pr * 1000) / 1000];
  }

  function cleanStroke(raw) {
    if (!raw || typeof raw !== "object") return null;
    var pts = Array.isArray(raw.points) ? raw.points : [];
    var out = [];
    var i, p;
    for (i = 0; i < pts.length; i++) {
      p = cleanPoint(pts[i]);
      if (p) out.push(p);
    }
    if (!out.length) return null;
    var stroke = {
      id: String(raw.id || uid("st")),
      tool: cleanTool(raw.tool),
      weight: cleanWeight(raw.weight),
      nib: clampNib(raw.nib || raw.size),
      points: out
    };
    return carryLook(raw, stroke, true);
  }

  function emptyDoc(partial) {
    partial = partial || {};
    var created = partial.created || nowIso();
    return {
      version: 1,
      id: String(partial.id || uid("skb")),
      title: String(partial.title || "Untitled").slice(0, 80) || "Untitled",
      created: created,
      modified: partial.modified || created,
      paper: cleanPaper(partial.paper),
      strokes: [],
      shapes: []
    };
  }

  function loadDoc(raw) {
    if (typeof raw === "string") {
      try { raw = JSON.parse(raw); } catch (err) { return null; }
    }
    if (!raw || typeof raw !== "object") return null;
    var doc = emptyDoc(raw);
    var strokes = Array.isArray(raw.strokes) ? raw.strokes : [];
    var i, s;
    for (i = 0; i < strokes.length; i++) {
      s = cleanStroke(strokes[i]);
      if (s) doc.strokes.push(s);
    }
    var sh = (typeof root !== "undefined" && root.SKBShapes) ? root.SKBShapes
      : (typeof require === "function" ? (function () { try { return require("./shapes.js"); } catch (e) { return null; } })() : null);
    var shapes = Array.isArray(raw.shapes) ? raw.shapes : [];
    doc.shapes = [];
    if (sh && sh.cleanShape) {
      var k, g;
      for (k = 0; k < shapes.length; k++) {
        g = sh.cleanShape(shapes[k]);
        if (g) doc.shapes.push(g);
      }
    }
    if (Array.isArray(raw.layers)) {
      var layers = cleanLayers(raw.layers);
      if (layers && layers.length) doc.layers = layers;
    }
    return doc;
  }

  function cloneDoc(doc) {
    return loadDoc(JSON.stringify(doc));
  }

  function boundsOf(doc, pad) {
    pad = pad == null ? 24 : pad;
    var hidden = hiddenLayers(doc);
    var strokes = ((doc && doc.strokes) || []).filter(function (x) { return !hidden[layerOf(x)]; });
    var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    var i, j, p, pts;
    for (i = 0; i < strokes.length; i++) {
      if (strokes[i].tool === "eraser") continue;
      pts = strokes[i].points || [];
      for (j = 0; j < pts.length; j++) {
        p = pts[j];
        if (p[0] < minX) minX = p[0];
        if (p[1] < minY) minY = p[1];
        if (p[0] > maxX) maxX = p[0];
        if (p[1] > maxY) maxY = p[1];
      }
    }
    var shapes = ((doc && doc.shapes) || []).filter(function (x) { return !hidden[layerOf(x)]; });
    for (i = 0; i < shapes.length; i++) {
      var acc = { minX: minX, minY: minY, maxX: maxX, maxY: maxY };
      var shLib = (typeof root !== "undefined" && root.SKBShapes) ? root.SKBShapes
        : (typeof require === "function" ? (function () { try { return require("./shapes.js"); } catch (e) { return null; } })() : null);
      if (shLib && shLib.shapeBounds) acc = shLib.shapeBounds(shapes[i], acc);
      minX = acc.minX; minY = acc.minY; maxX = acc.maxX; maxY = acc.maxY;
    }
    // Soft (blurred) strokes feather past their points; keep the feather inside the export.
    var maxBlur = 0;
    strokes.concat(shapes).forEach(function (it) { var b = cleanBlur(it && it.blur); if (b && b > maxBlur) maxBlur = b; });
    if (maxBlur > 0) pad = pad + Math.ceil(maxBlur * 3);
    if (!isFinite(minX)) return { x: 0, y: 0, w: 1, h: 1, empty: true, pad: pad };
    return {
      x: minX - pad,
      y: minY - pad,
      w: Math.max(1, (maxX - minX) + pad * 2),
      h: Math.max(1, (maxY - minY) + pad * 2),
      empty: false,
      pad: pad
    };
  }

  function pointNearSegment(px, py, ax, ay, bx, by, rad) {
    var abx = bx - ax, aby = by - ay;
    var len2 = abx * abx + aby * aby;
    var t = 0;
    if (len2 > 0) t = ((px - ax) * abx + (py - ay) * aby) / len2;
    if (t < 0) t = 0;
    else if (t > 1) t = 1;
    var x = ax + abx * t, y = ay + aby * t;
    var dx = px - x, dy = py - y;
    return dx * dx + dy * dy <= rad * rad;
  }

  function strokeHitsEraser(stroke, eraser, radius) {
    var a = stroke.points || [], b = eraser.points || [];
    if (!a.length || !b.length) return false;
    var i, j, p, q, r;
    var rad = radius || Math.max(nibSize(eraser.nib), nibSize(stroke.nib)) * 0.7;
    // Point-vs-point first (dabs).
    for (i = 0; i < a.length; i++) {
      for (j = 0; j < b.length; j++) {
        p = a[i]; q = b[j];
        r = rad + (q[2] || 0.5) * nibSize(eraser.nib) * 0.4;
        if ((p[0] - q[0]) * (p[0] - q[0]) + (p[1] - q[1]) * (p[1] - q[1]) <= r * r) return true;
      }
    }
    if (a.length < 2 || b.length < 2) return false;
    for (i = 1; i < a.length; i++) {
      for (j = 1; j < b.length; j++) {
        if (pointNearSegment(a[i][0], a[i][1], b[j - 1][0], b[j - 1][1], b[j][0], b[j][1], rad)) return true;
        if (pointNearSegment(b[j][0], b[j][1], a[i - 1][0], a[i - 1][1], a[i][0], a[i][1], rad)) return true;
      }
    }
    return false;
  }

  /**
   * Apply a finished eraser stroke: drop any pen stroke it touches.
   * Partial erase: split a hit stroke into leftover runs of points
   * that stayed outside the eraser radius.
   */
  function applyEraser(strokes, eraser, partial) {
    var out = [];
    var i, s;
    var rad = nibSize(eraser.nib) * 0.85;
    for (i = 0; i < strokes.length; i++) {
      s = strokes[i];
      if (s.tool === "eraser" || !strokeHitsEraser(s, eraser, rad * 1.2)) {
        if (s.tool !== "eraser") out.push(s);
        continue;
      }
      if (!partial) continue;
      var chunks = splitAwayFromEraser(s, eraser, rad);
      Array.prototype.push.apply(out, chunks);
    }
    return out;
  }

  function splitAwayFromEraser(stroke, eraser, rad) {
    var pts = stroke.points || [];
    var keep = [];
    var i, p, hit, chunk, j, q, r, k;
    var epts = eraser.points || [];
    function erased(pt) {
      for (j = 0; j < epts.length; j++) {
        q = epts[j];
        r = rad + (q[2] || 0.5) * nibSize(eraser.nib) * 0.35;
        if ((pt[0] - q[0]) * (pt[0] - q[0]) + (pt[1] - q[1]) * (pt[1] - q[1]) <= r * r) return true;
      }
      return false;
    }
    chunk = [];
    for (i = 0; i < pts.length; i++) {
      p = pts[i];
      hit = erased(p);
      if (!hit) chunk.push(p);
      else if (chunk.length) {
        if (chunk.length >= 1) {
          keep.push(chunk);
        }
        chunk = [];
      }
    }
    if (chunk.length) keep.push(chunk);
    var out = [];
    for (k = 0; k < keep.length; k++) {
      if (keep[k].length < 1) continue;
      var piece = {
        id: uid("st"),
        tool: stroke.tool,
        weight: stroke.weight,
        nib: stroke.nib,
        points: keep[k].slice()
      };
      ["brush", "color", "opacity", "width", "layer", "blur"].forEach(function (key) {
        if (stroke[key] != null) piece[key] = stroke[key];
      });
      out.push(piece);
    }
    return out;
  }

  function History(limit) {
    this.limit = limit || MAX_HISTORY;
    this.stack = [];
    this.index = -1;
  }

  History.prototype.seed = function (doc) {
    this.stack = [cloneDoc(doc)];
    this.index = 0;
  };

  History.prototype.push = function (doc) {
    var next = cloneDoc(doc);
    if (!next) return;
    if (this.index < this.stack.length - 1) {
      this.stack = this.stack.slice(0, this.index + 1);
    }
    var cur = this.stack[this.index];
    if (cur && JSON.stringify(cur.strokes) === JSON.stringify(next.strokes) &&
        JSON.stringify(cur.shapes || []) === JSON.stringify(next.shapes || []) &&
        cur.paper === next.paper && cur.title === next.title &&
        JSON.stringify(cur.layers || []) === JSON.stringify(next.layers || [])) {
      return;
    }
    this.stack.push(next);
    if (this.stack.length > this.limit) {
      this.stack.shift();
    }
    this.index = this.stack.length - 1;
  };

  History.prototype.canUndo = function () { return this.index > 0; };
  History.prototype.canRedo = function () { return this.index >= 0 && this.index < this.stack.length - 1; };

  History.prototype.undo = function () {
    if (!this.canUndo()) return null;
    this.index -= 1;
    return cloneDoc(this.stack[this.index]);
  };

  History.prototype.redo = function () {
    if (!this.canRedo()) return null;
    this.index += 1;
    return cloneDoc(this.stack[this.index]);
  };

  var api = {
    TOOLS: TOOLS,
    WEIGHTS: WEIGHTS,
    PAPERS: PAPERS,
    NIBS: NIBS,
    BRUSHES: BRUSHES,
    BASE_LAYER: BASE_LAYER,
    cleanBrush: cleanBrush,
    cleanColor: cleanColor,
    cleanOpacity: cleanOpacity,
    cleanWidth: cleanWidth,
    cleanLayerId: cleanLayerId,
    cleanBlur: cleanBlur,
    carryLook: carryLook,
    strokeSize: strokeSize,
    cleanLayers: cleanLayers,
    layersOf: layersOf,
    hiddenLayers: hiddenLayers,
    layerOf: layerOf,
    brushLook: brushLook,
    brushOptions: brushOptions,
    lookOf: lookOf,
    layeredItems: layeredItems,
    uid: uid,
    nowIso: nowIso,
    clampNib: clampNib,
    nibSize: nibSize,
    cleanPaper: cleanPaper,
    cleanTool: cleanTool,
    cleanWeight: cleanWeight,
    cleanPoint: cleanPoint,
    cleanStroke: cleanStroke,
    emptyDoc: emptyDoc,
    loadDoc: loadDoc,
    cloneDoc: cloneDoc,
    boundsOf: boundsOf,
    strokeHitsEraser: strokeHitsEraser,
    applyEraser: applyEraser,
    History: History
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.SKBStroke = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
