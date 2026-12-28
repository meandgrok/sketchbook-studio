/* SKETCHBOOK · cc.skb · SVG and PNG export from colorless strokes. */
(function (root) {
  "use strict";

  function freehand() {
    return (typeof module !== "undefined" && module.exports)
      ? { fh: require("./freehand.js"), st: require("./stroke.js"), sh: require("./shapes.js") }
      : { fh: root.SKBFreehand, st: root.SKBStroke, sh: root.SKBShapes };
  }

  function strokeOptions(stroke, last) {
    var lib = freehand();
    var size = lib.st.nibSize(stroke.nib);
    var base = {
      size: size,
      thinning: 0.55,
      smoothing: 0.45,
      streamline: 0.35,
      simulatePressure: false,
      last: last !== false,
      start: { cap: true, taper: 0 },
      end: { cap: true, taper: 0 }
    };
    // Brushes and free sizes only change strokes that carry them; older strokes keep the original outline.
    if (lib.st.brushOptions && ((stroke && stroke.brush) || (stroke && stroke.width != null))) {
      return lib.st.brushOptions(stroke, base);
    }
    return base;
  }

  function strokeLook(stroke, theme, style) {
    var lib = freehand();
    if (lib.st.lookOf) return lib.st.lookOf(stroke, theme, style);
    return null;
  }

  function blurOf(item) {
    var lib = freehand();
    return lib.st.cleanBlur ? lib.st.cleanBlur(item && item.blur) : null;
  }

  function blurId(b) {
    return "blur-" + String(b).replace(".", "_");
  }

  /** Reusable softness filters: <filter id="blur-N"><feGaussianBlur stdDeviation="N"/></filter>. */
  function blurDefs(items) {
    var seen = {}, ids = [];
    items.forEach(function (it) {
      var b = blurOf(it);
      if (b == null || seen[b]) return;
      seen[b] = 1;
      ids.push(b);
    });
    if (!ids.length) return [];
    ids.sort(function (a, b) { return a - b; });
    var out = ["  <defs>"];
    ids.forEach(function (b) {
      out.push('    <filter id="' + blurId(b) + '" x="-40%" y="-40%" width="180%" height="180%"><feGaussianBlur stdDeviation="' + b + '"/></filter>');
    });
    out.push("  </defs>");
    return out;
  }

  function hasLook(item) {
    return !!(item && (item.brush || item.color || item.opacity != null));
  }

  function outlineFor(stroke, last) {
    var lib = freehand();
    return lib.fh.getStroke(stroke.points || [], strokeOptions(stroke, last));
  }

  function pathFor(stroke, last) {
    var lib = freehand();
    var outline = outlineFor(stroke, last);
    return lib.fh.getSvgPathFromStroke(outline);
  }


  function colorForWeight(weight, theme, style) {
    if (style === "plain") {
      return { fill: "currentColor", alpha: weight === "faint" ? 0.4 : weight === "accent" ? 0.7 : 1 };
    }
    if (weight === "faint") return { fill: theme.faint || theme.ink, alpha: theme.faintAlpha == null ? 0.4 : theme.faintAlpha };
    if (weight === "accent") return { fill: theme.accent || theme.ink, alpha: theme.inkAlpha == null ? 1 : theme.inkAlpha };
    return { fill: theme.ink || "#000", alpha: theme.inkAlpha == null ? 1 : theme.inkAlpha };
  }

  function pathFromPts(pts, close) {
    if (!pts || !pts.length) return "";
    var d = ["M", round2(pts[0][0]), round2(pts[0][1])];
    var i;
    for (i = 1; i < pts.length; i++) d.push("L", round2(pts[i][0]), round2(pts[i][1]));
    if (close) d.push("Z");
    return d.join(" ");
  }

  function svgForShape(shape, theme, style) {
    var lib = freehand();
    if (!shape) return "";
    var col = colorForWeight(shape.weight, theme, style);
    var shapeOpacity = 1;
    if (shape.color || shape.opacity != null) {
      var lk = lib.st.lookOf(shape, theme, style);
      col = { fill: lk.fill, alpha: lk.alpha };
      shapeOpacity = 1;
    }
    var w = shape.width != null && lib.st.strokeSize ? lib.st.strokeSize(shape) : lib.st.nibSize(shape.nib || 2);
    var glow = (style === "themed" && theme.glow > 0 && shape.weight !== "faint") ? ' filter="url(#skb-glow)"' : "";
    var stroke = ' stroke="' + xmlEscape(col.fill) + '" stroke-opacity="' + col.alpha + '" stroke-width="' + w + '" stroke-linecap="round" stroke-linejoin="round"';
    var fillNone = ' fill="none"';
    var fillPaint = ' fill="' + xmlEscape(col.fill) + '" fill-opacity="' + (col.alpha * (shape.type === "fill" ? 1 : 0.35)) + '"';
    if (shape.type === "line") {
      return '  <path' + fillNone + stroke + glow + ' d="' + pathFromPts([shape.a, shape.b], false) + '"/>';
    }
    if (shape.type === "box") {
      var d = pathFromPts(shape.corners, true);
      if (shape.filled) return '  <path' + fillPaint + stroke + glow + ' d="' + d + '"/>';
      return '  <path' + fillNone + stroke + glow + ' d="' + d + '"/>';
    }
    if (shape.type === "ellipse") {
      var d2 = pathFromPts(lib.sh.ellipsePath(shape.corners, 72), true);
      if (shape.filled) return '  <path' + fillPaint + stroke + glow + ' d="' + d2 + '"/>';
      return '  <path' + fillNone + stroke + glow + ' d="' + d2 + '"/>';
    }
    if (shape.type === "fill") {
      return '  <path' + fillPaint + ' stroke="none"' + glow + ' d="' + pathFromPts(shape.points, true) + '"/>';
    }
    return "";
  }

  function drawShapeOnCanvas(ctx, shape, theme, style) {
    var lib = freehand();
    if (!shape) return;
    var col = colorForWeight(shape.weight, theme, style);
    if ((shape.color || shape.opacity != null) && lib.st.lookOf) {
      var lk2 = lib.st.lookOf(shape, theme, style);
      col = { fill: lk2.fill, alpha: lk2.alpha };
    }
    var w = shape.width != null && lib.st.strokeSize ? lib.st.strokeSize(shape) : lib.st.nibSize(shape.nib || 2);
    ctx.save();
    if (style === "plain") {
      ctx.strokeStyle = "#000000";
      ctx.fillStyle = "#000000";
      ctx.shadowBlur = 0;
    } else {
      ctx.strokeStyle = col.fill;
      ctx.fillStyle = col.fill;
      if (theme.glow > 0 && shape.weight !== "faint") {
        ctx.shadowColor = col.fill;
        ctx.shadowBlur = theme.glow;
      } else {
        ctx.shadowBlur = 0;
      }
    }
    ctx.lineWidth = w;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.globalAlpha = col.alpha;
    function trace(pts, close) {
      if (!pts || !pts.length) return;
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      var i;
      for (i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
      if (close) ctx.closePath();
    }
    if (shape.type === "line") {
      trace([shape.a, shape.b], false);
      ctx.stroke();
    } else if (shape.type === "box") {
      trace(shape.corners, true);
      if (shape.filled) { ctx.globalAlpha = col.alpha * 0.35; ctx.fill(); ctx.globalAlpha = col.alpha; }
      ctx.stroke();
    } else if (shape.type === "ellipse") {
      trace(lib.sh.ellipsePath(shape.corners, 72), true);
      if (shape.filled) { ctx.globalAlpha = col.alpha * 0.35; ctx.fill(); ctx.globalAlpha = col.alpha; }
      ctx.stroke();
    } else if (shape.type === "fill") {
      trace(shape.points, true);
      ctx.fill();
    }
    ctx.restore();
  }

  function xmlEscape(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c];
    });
  }

  /**
   * style: "themed" (paper + ink colors) or "plain" (black ink on
   * transparent; fill is currentColor so a host can recolor, with a
   * #000 fallback via the color attribute).
   */
  function svgForDoc(doc, theme, style) {
    var lib = freehand();
    style = style === "plain" ? "plain" : "themed";
    theme = theme || {};
    var bounds = lib.st.boundsOf(doc, 24);
    var w = Math.ceil(bounds.w);
    var h = Math.ceil(bounds.h);
    var x = bounds.x;
    var y = bounds.y;
    var ink = style === "plain" ? "#000000" : (theme.ink || "#000000");
    var faint = style === "plain" ? "rgba(0,0,0,0.4)" : (theme.faint || ink);
    var paper = style === "plain" ? "none" : (theme.paper || "#ffffff");
    var inkAlpha = style === "plain" ? 1 : (theme.inkAlpha == null ? 1 : theme.inkAlpha);
    var faintAlpha = style === "plain" ? 0.4 : (theme.faintAlpha == null ? 0.4 : theme.faintAlpha);
    var glow = style === "themed" ? (theme.glow || 0) : 0;
    var parts = [];
    parts.push('<?xml version="1.0" encoding="UTF-8"?>');
    parts.push('<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" version="1.1"');
    parts.push('  viewBox="' + [round2(x), round2(y), w, h].join(" ") + '"');
    parts.push('  width="' + w + '" height="' + h + '"');
    if (style === "plain") {
      parts.push('  color="#000000"');
    }
    parts.push('  data-skb="' + xmlEscape((doc && doc.id) || "") + '"');
    parts.push('  data-style="' + style + '">');
    if (style === "themed") {
      parts.push('  <rect x="' + round2(x) + '" y="' + round2(y) + '" width="' + w + '" height="' + h + '" fill="' + xmlEscape(paper) + '"/>');
      if (glow > 0) {
        parts.push('  <filter id="skb-glow">');
        parts.push('    <feGaussianBlur stdDeviation="' + (glow / 3) + '" result="b"/>');
        parts.push('    <feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge>');
        parts.push("  </filter>");
      }
    }
    var groups = lib.st.layeredItems ? lib.st.layeredItems(doc) : null;
    if (!groups) {
      groups = [{ items: ((doc && doc.strokes) || []).map(function (x) { return { kind: "stroke", item: x }; })
        .concat(((doc && doc.shapes) || []).map(function (x) { return { kind: "shape", item: x }; })) }];
    }
    var allItems = [];
    groups.forEach(function (g) { g.items.forEach(function (x) { allItems.push(x.item); }); });
    blurDefs(allItems).forEach(function (line) { parts.push(line); });
    var i, s, d, fill, opacity, filter, gi, entry, blend, sg;
    for (gi = 0; gi < groups.length; gi++) {
      for (i = 0; i < groups[gi].items.length; i++) {
        entry = groups[gi].items[i];
        if (entry.kind === "shape") {
          sg = svgForShape(entry.item, theme, style);
          if (sg && blurOf(entry.item) != null) sg = sg.replace(/ filter="url\(#skb-glow\)"/, "").replace(/^  <(\w+)/, '  <$1 filter="url(#' + blurId(blurOf(entry.item)) + ')"');
          if (sg) parts.push(sg);
          continue;
        }
        s = entry.item;
        if (!s || s.tool === "eraser") continue;
        d = pathFor(s, true);
        if (!d) continue;
        blend = "";
        if (hasLook(s)) {
          var lk = strokeLook(s, theme, style);
          fill = lk.fill;
          opacity = lk.alpha;
          filter = (glow > 0 && s.weight !== "faint" && !lk.multiply) ? ' filter="url(#skb-glow)"' : "";
          if (lk.multiply) blend = ' style="mix-blend-mode:multiply"';
        } else if (style === "plain") {
          fill = "currentColor";
          opacity = s.weight === "faint" ? 0.4 : 1;
          filter = "";
        } else {
          fill = s.weight === "faint" ? faint : ink;
          opacity = s.weight === "faint" ? faintAlpha : inkAlpha;
          filter = (glow > 0 && s.weight !== "faint") ? ' filter="url(#skb-glow)"' : "";
        }
        if (blurOf(s) != null) filter = ' filter="url(#' + blurId(blurOf(s)) + ')"';
        parts.push('  <path fill="' + xmlEscape(fill) + '" fill-opacity="' + opacity + '" stroke="none"' + filter + blend + ' d="' + d + '"/>');
      }
    }
    parts.push("</svg>");
    return parts.join("\n") + "\n";
  }

  function round2(n) {
    return Math.round(n * 100) / 100;
  }

  function paperPattern(ctx, theme, paper, bounds, scale) {
    var kind = paper || "plain";
    var grid = theme.grid || "rgba(0,0,0,0.12)";
    var step = (kind === "dots" ? 24 : kind === "lines" ? 28 : 32) * (scale || 1);
    var x, y, x0 = bounds.x, y0 = bounds.y, x1 = bounds.x + bounds.w, y1 = bounds.y + bounds.h;
    ctx.save();
    ctx.beginPath();
    ctx.strokeStyle = grid;
    ctx.fillStyle = grid;
    ctx.lineWidth = Math.max(1, (scale || 1) * 0.8);
    ctx.globalAlpha = 1;
    if (kind === "grid") {
      for (x = Math.floor(x0 / step) * step; x <= x1; x += step) {
        ctx.moveTo(x, y0); ctx.lineTo(x, y1);
      }
      for (y = Math.floor(y0 / step) * step; y <= y1; y += step) {
        ctx.moveTo(x0, y); ctx.lineTo(x1, y);
      }
      ctx.stroke();
    } else if (kind === "lines") {
      for (y = Math.floor(y0 / step) * step; y <= y1; y += step) {
        ctx.moveTo(x0, y); ctx.lineTo(x1, y);
      }
      ctx.stroke();
    } else if (kind === "dots") {
      for (x = Math.floor(x0 / step) * step; x <= x1; x += step) {
        for (y = Math.floor(y0 / step) * step; y <= y1; y += step) {
          ctx.beginPath();
          ctx.arc(x, y, Math.max(0.8, (scale || 1) * 0.9), 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
    ctx.restore();
  }

  function drawDocToCanvas(ctx, doc, theme, style, scale, skipBlur) {
    var lib = freehand();
    style = style === "plain" ? "plain" : "themed";
    theme = theme || {};
    scale = scale || 1;
    var bounds = lib.st.boundsOf(doc, 24);
    ctx.save();
    ctx.scale(scale, scale);
    ctx.translate(-bounds.x, -bounds.y);
    if (style === "themed") {
      ctx.fillStyle = theme.paper || "#ffffff";
      ctx.fillRect(bounds.x, bounds.y, bounds.w, bounds.h);
      paperPattern(ctx, theme, doc.paper, bounds, 1);
    } else {
      ctx.clearRect(bounds.x, bounds.y, bounds.w, bounds.h);
    }
    var groups2 = lib.st.layeredItems ? lib.st.layeredItems(doc) : [{ items: ((doc && doc.strokes) || []).map(function (x) { return { kind: "stroke", item: x }; })
      .concat(((doc && doc.shapes) || []).map(function (x) { return { kind: "shape", item: x }; })) }];
    var flat = [];
    groups2.forEach(function (g) { flat = flat.concat(g.items); });
    var strokes = flat.filter(function (x) { return x.kind === "stroke"; }).map(function (x) { return x.item; });
    var order = flat;
    var i, s, outline, j, glow;
    for (var oi = 0; oi < order.length; oi++) {
      if (order[oi].kind === "shape") {
        if (!(skipBlur && blurOf(order[oi].item) != null)) drawShapeOnCanvas(ctx, order[oi].item, theme, style);
        continue;
      }
      s = order[oi].item;
      if (!s || s.tool === "eraser") continue;
      if (skipBlur && blurOf(s) != null) continue;
      outline = outlineFor(s, true);
      if (!outline.length) continue;
      ctx.beginPath();
      ctx.moveTo(outline[0][0], outline[0][1]);
      for (j = 1; j < outline.length; j++) ctx.lineTo(outline[j][0], outline[j][1]);
      ctx.closePath();
      ctx.globalCompositeOperation = "source-over";
      if (hasLook(s)) {
        var lk3 = strokeLook(s, theme, style);
        ctx.globalAlpha = lk3.alpha;
        ctx.fillStyle = lk3.fill === "currentColor" ? "#000000" : lk3.fill;
        ctx.shadowColor = "transparent";
        ctx.shadowBlur = 0;
        if (lk3.multiply && style === "themed") ctx.globalCompositeOperation = "multiply";
      } else if (style === "plain") {
        ctx.globalAlpha = s.weight === "faint" ? 0.4 : 1;
        ctx.fillStyle = "#000000";
        ctx.shadowColor = "transparent";
        ctx.shadowBlur = 0;
      } else {
        glow = theme.glow || 0;
        ctx.globalAlpha = s.weight === "faint"
          ? (theme.faintAlpha == null ? 0.4 : theme.faintAlpha)
          : (theme.inkAlpha == null ? 1 : theme.inkAlpha);
        ctx.fillStyle = s.weight === "faint" ? (theme.faint || theme.ink) : (theme.ink || "#000");
        if (glow > 0 && s.weight !== "faint") {
          ctx.shadowColor = theme.ink || "#000";
          ctx.shadowBlur = glow;
        } else {
          ctx.shadowColor = "transparent";
          ctx.shadowBlur = 0;
        }
      }
      ctx.fill();
    }
    ctx.globalCompositeOperation = "source-over";
    ctx.restore();
    return bounds;
  }

  /** True when any visible item carries softness. */
  function docHasBlur(doc) {
    var lib = freehand();
    var groups = lib.st.layeredItems ? lib.st.layeredItems(doc) : [{ items: ((doc && doc.strokes) || []).concat((doc && doc.shapes) || []).map(function (x) { return { item: x }; }) }];
    var hit = false;
    groups.forEach(function (g) { g.items.forEach(function (x) { if (blurOf(x.item) != null) hit = true; }); });
    return hit;
  }

  /**
   * PNG with the exact SVG softness: when the sketch has soft strokes, rasterize the exported SVG
   * (native feGaussianBlur) so paint order and blur match the SVG export exactly.
   * Resolves to a canvas; falls back to the plain canvas render when SVG rasterizing is unavailable.
   */
  function canvasForDocAsync(doc, theme, style, scale) {
    var c = canvasForDoc(doc, theme, style, scale);
    if (!c || typeof document === "undefined" || typeof Image === "undefined" || !docHasBlur(doc)) return Promise.resolve(c);
    var svg = svgForDoc(doc, theme, style);
    var out = document.createElement("canvas");
    out.width = c.width; out.height = c.height;
    svg = svg.replace(/width="[^"]*" height="[^"]*"/, 'width="' + out.width + '" height="' + out.height + '"');
    return new Promise(function (resolve) {
      var img = new Image();
      var url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
      img.onload = function () {
        var ox = out.getContext("2d");
        if (style === "plain") { ox.fillStyle = "#ffffff"; ox.fillRect(0, 0, out.width, out.height); }
        ox.drawImage(img, 0, 0, out.width, out.height);
        URL.revokeObjectURL(url);
        resolve(out);
      };
      img.onerror = function () { URL.revokeObjectURL(url); resolve(c); };
      img.src = url;
    });
  }

  function canvasForDoc(doc, theme, style, scale) {
    if (typeof document === "undefined") return null;
    scale = scale === 4 ? 4 : scale === 2 ? 2 : 1;
    var lib = freehand();
    var bounds = lib.st.boundsOf(doc, 24);
    var c = document.createElement("canvas");
    c.width = Math.max(1, Math.ceil(bounds.w * scale));
    c.height = Math.max(1, Math.ceil(bounds.h * scale));
    var ctx = c.getContext("2d");
    drawDocToCanvas(ctx, doc, theme, style, scale);
    return c;
  }

  var api = {
    strokeOptions: strokeOptions,
    outlineFor: outlineFor,
    pathFor: pathFor,
    svgForDoc: svgForDoc,
    drawDocToCanvas: drawDocToCanvas,
    drawShapeOnCanvas: drawShapeOnCanvas,
    canvasForDoc: canvasForDoc,
    canvasForDocAsync: canvasForDocAsync,
    docHasBlur: docHasBlur,
    paperPattern: paperPattern
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.SKBExport = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
