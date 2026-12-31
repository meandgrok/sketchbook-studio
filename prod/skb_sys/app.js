/* SKETCHBOOK · cc.skb · paper, pen, and a quiet shelf of sketches. */
(function () {
  "use strict";

  var fh = window.SKBFreehand;
  var st = window.SKBStroke;
  var th = window.SKBTheme;
  var ex = window.SKBExport;
  var sh = window.SKBShapes;

  var PLACE_KEY = "cc.skb.place";
  var mindset = "";
  var mindsetApplied = false;
  var forcedTheme = null;
  var theme = th.resolveTheme(null);

  var state = {
    list: [],
    doc: st.emptyDoc({ title: "Untitled", paper: "plain" }),
    dirty: false,
    saving: false,
    tool: "pen",
    faint: false,
    accent: false,
    nib: 2,
    stabilize: 0.45,
    toolBeforeEraser: "pen",
    selected: null,
    brush: "pen",
    color: "",
    opacity: 1,
    size: null,
    layer: "base",
    blur: 0
  };
  var draft = null;
  var drag = null;
  var hist = new st.History(80);
  var view = { x: 0, y: 0, scale: 1 };
  var live = null;
  var pointers = new Map();
  var panning = false;
  var panLast = null;
  var spaceDown = false;
  var pinch = null;
  var saveTimer = 0;
  var statusTimer = 0;

  var $ = function (id) { return document.getElementById(id); };
  var canvas = $("paper");
  var wrap = $("paperWrap");
  var ctx = canvas.getContext("2d");

  function mindsetId(raw) {
    var s = String(raw || "").trim().toLowerCase();
    return /^[a-z0-9][a-z0-9-]{0,23}$/.test(s) ? s : "";
  }
  function mindsetFromDesk() {
    try { if (window.__DESK_EMBED && window.__DESK_EMBED.mindset) return mindsetId(window.__DESK_EMBED.mindset); } catch (err) {}
    try { return mindsetId(new URLSearchParams(location.search).get("mindset")); } catch (err) { return ""; }
  }
  function seatedOnDesk() {
    try { return !!(window.__DESK_EMBED || (window.parent && window.parent !== window)); } catch (err) { return false; }
  }
  function placeStorageKey() {
    return mindset ? PLACE_KEY + "." + mindset : PLACE_KEY;
  }
  function readPlace() {
    try {
      var data = JSON.parse(localStorage.getItem(placeStorageKey()) || "");
      if (data && typeof data === "object") return data;
    } catch (err) { /* fall through */ }
    if (mindset) {
      try {
        var shared = JSON.parse(localStorage.getItem(PLACE_KEY) || "");
        if (shared && typeof shared === "object") return shared;
      } catch (err) { /* first visit */ }
    }
    return {};
  }
  function writePlace() {
    try {
      localStorage.setItem(placeStorageKey(), JSON.stringify({
        id: state.doc && state.doc.id || "",
        paper: state.doc && state.doc.paper || "plain",
        tool: state.tool,
        nib: state.nib
      }));
    } catch (err) { /* the place is only a convenience */ }
  }

  function waitMindset(ms) {
    var already = mindsetId(mindset) || mindsetFromDesk();
    if (already) { mindset = already; return Promise.resolve(already); }
    if (!seatedOnDesk()) return Promise.resolve("");
    return new Promise(function (resolve) {
      var done = false;
      var finish = function (id) {
        if (done) return;
        done = true;
        window.removeEventListener("desk-mindset", onEvt);
        window.removeEventListener("message", onMsg);
        resolve(id || "");
      };
      var take = function (raw) {
        var id = mindsetId(raw);
        if (id) { mindset = id; finish(id); return true; }
        return false;
      };
      var onEvt = function (e) { take(e && e.detail && e.detail.id); };
      var onMsg = function (e) {
        var d = (e && e.data) || {};
        if (d.desk === "cc.srf" && d.t === "mindset") take(d.id);
      };
      window.addEventListener("desk-mindset", onEvt);
      window.addEventListener("message", onMsg);
      setTimeout(function () { finish(mindsetFromDesk()); }, ms || 800);
    });
  }

  function onDeskMindset(id) {
    id = mindsetId(id);
    if (!id) return;
    if (id === mindset && mindsetApplied) return;
    if (mindset && id !== mindset) writePlace();
    mindset = id;
    mindsetApplied = true;
    scheduleThemeRefresh();
    var place = readPlace();
    if (place && place.id && place.id !== (state.doc && state.doc.id)) {
      openSketch(place.id, true);
    } else {
      writePlace();
    }
  }

  window.addEventListener("desk-mindset", function (e) { onDeskMindset(e && e.detail && e.detail.id); });
  window.addEventListener("message", function (e) {
    var d = (e && e.data) || {};
    if (d.desk === "cc.srf" && d.t === "mindset") onDeskMindset(d.id);
    if (d.desk === "cc.srf" && (d.t === "skin" || d.t === "deskstyle" || d.t === "mindset")) {
      scheduleThemeRefresh();
    }
  });

  function qs() {
    try { return new URLSearchParams(location.search); } catch (err) { return new URLSearchParams(); }
  }

  // Status lines go to the one standard top-center Rosewood toast. Quiet save chatter stays silent.
  function setStatus(msg, sticky) {
    var el = $("status");
    if (el) el.textContent = msg || "";
    if (!msg || msg === "Saving…" || msg === "Saved" || msg === "Demo") return;
    var kind = /fail|could not|not closed|nothing|not available/i.test(msg) ? "error" : "info";
    if (window.RW && RW.toast) RW.toast(msg, kind);
  }

  function applyTheme() {
    var de = document.documentElement;
    if (forcedTheme) {
      theme = th.demoTheme(forcedTheme);
      // Demo/screenshot only: dress DEX tokens so chrome and paper match.
      // Never write a computed --skb-* hex — that used to outrank the live skin.
      de.style.setProperty("--dex-paper", theme.paper);
      de.style.setProperty("--dex-panel", theme.paper);
      de.style.setProperty("--dex-panel-hi", theme.paper);
      de.style.setProperty("--dex-well", theme.paper);
      de.style.setProperty("--dex-ink", theme.ink);
      de.style.setProperty("--dex-mute", theme.faint);
      de.style.setProperty("--dex-accent", theme.accent || theme.ink);
      de.style.setProperty("--dex-grid", theme.grid);
      de.style.setProperty("--dex-cap-bg", theme.paper);
      de.style.setProperty("--dex-cap-ink", theme.ink);
      if (theme.code) de.setAttribute("data-dsc-skin", theme.code);
    } else {
      ["--skb-paper", "--skb-ink", "--skb-faint", "--skb-grid"].forEach(function (k) {
        de.style.removeProperty(k);
      });
      theme = th.resolveTheme(null);
    }
    paint();
  }

  function scheduleThemeRefresh() {
    [0, 32, 80, 200, 400].forEach(function (ms) { setTimeout(applyTheme, ms); });
  }

  if (typeof MutationObserver !== "undefined") {
    new MutationObserver(function () { scheduleThemeRefresh(); }).observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-dsc-skin", "data-dsc-tint"]
    });
  }

  function cssSize() {
    var r = wrap.getBoundingClientRect();
    return { w: Math.max(1, r.width), h: Math.max(1, r.height) };
  }

  function resizeCanvas() {
    var dpr = window.devicePixelRatio || 1;
    var sz = cssSize();
    canvas.width = Math.round(sz.w * dpr);
    canvas.height = Math.round(sz.h * dpr);
    canvas.style.width = sz.w + "px";
    canvas.style.height = sz.h + "px";
    paint();
  }

  function screenToWorld(sx, sy) {
    var r = canvas.getBoundingClientRect();
    return {
      x: (sx - r.left - view.x) / view.scale,
      y: (sy - r.top - view.y) / view.scale
    };
  }

  function pressureOf(e) {
    if (e.pointerType === "pen" || e.pointerType === "eraser") {
      var p = +e.pressure;
      if (!isFinite(p) || p <= 0) p = 0.5;
      return Math.max(0.02, Math.min(1, p));
    }
    return null; // mouse/touch: simulate from speed
  }

  function currentSize() {
    return state.size != null ? state.size : st.nibSize(state.nib);
  }

  function strokeOpts(isLast) {
    var size = st.nibSize(state.nib);
    if (live && live.tool === "eraser" && live.width != null) size = live.width;
    if (state.tool === "eraser") size *= 1.25;
    return {
      size: size,
      thinning: state.tool === "eraser" ? 0.2 : 0.55,
      smoothing: 0.45,
      streamline: state.stabilize,
      simulatePressure: live && live.simulatePressure,
      last: !!isLast,
      start: { cap: true, taper: 0 },
      end: { cap: true, taper: 0 }
    };
  }

  /* Soft strokes are painted by a real SVG layer (#paperSoft) using native <feGaussianBlur>
     filters, so the live canvas shows exactly the softness the SVG export keeps. When any
     visible item is soft, the SVG layer draws every stroke and shape (in paint order) and the
     canvas draws only the paper, eraser cursor and selection handles. */
  var SVGNS = "http://www.w3.org/2000/svg";
  function softBlur(item) {
    return item && st.cleanBlur ? st.cleanBlur(item.blur) : null;
  }
  function softSvgEl(name, attrs) {
    var el = document.createElementNS(SVGNS, name);
    Object.keys(attrs || {}).forEach(function (k) { el.setAttribute(k, attrs[k]); });
    return el;
  }
  function softStrokePath(stroke, isLast) {
    var base = Object.assign(strokeOpts(isLast), {
      size: st.nibSize(stroke.nib || state.nib),
      simulatePressure: !strokeHasRealPressure(stroke)
    });
    if ((stroke.brush && stroke.brush !== "pen") || stroke.width != null) base = st.brushOptions(stroke, base);
    var outline = fh.getStroke(stroke.points || [], base);
    return outline.length ? fh.getSvgPathFromStroke(outline) : "";
  }
  function strokeMarkup(stroke, isLast) {
    var d = softStrokePath(stroke, isLast);
    if (!d) return "";
    var look = st.lookOf(stroke, theme, "themed");
    var fill = look.fill === "currentColor" ? (theme.ink || "#000") : look.fill;
    var glow = (theme.glow > 0 && stroke.weight !== "faint" && !look.multiply && softBlur(stroke) == null) ? ' filter="url(#skb-live-glow)"' : "";
    var blend = look.multiply ? ' style="mix-blend-mode:multiply"' : "";
    return '<path fill="' + fill + '" fill-opacity="' + look.alpha + '" stroke="none"' + glow + blend + ' d="' + d + '"/>';
  }
  function shapeMarkup(shape) {
    var svg = ex.svgForDoc({ strokes: [], shapes: [shape] }, theme, "themed");
    return svg.split("\n").filter(function (l) {
      return /^  </.test(l) && !/^  <rect /.test(l) && !/^  <(\/?)(defs|filter|feGaussianBlur)/.test(l);
    }).join("");
  }
  function softScene() {
    var items = [];
    st.layeredItems(state.doc).forEach(function (g) { g.items.forEach(function (x) { items.push(x); }); });
    if (draft) {
      var d = shapeFromDraft(draft);
      if (d) items.push({ kind: "shape", item: d });
    }
    if (live && live.points.length && live.tool !== "eraser") items.push({ kind: "stroke", item: live, live: true });
    return items;
  }
  function sceneHasSoft(items) {
    return items.some(function (x) { return softBlur(x.item) != null; });
  }
  function paintSoftLayer(items, active) {
    var svg = $("paperSoft");
    if (!svg || !ex) return;
    var sz = cssSize();
    svg.setAttribute("width", sz.w);
    svg.setAttribute("height", sz.h);
    svg.setAttribute("viewBox", "0 0 " + sz.w + " " + sz.h);
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    if (!active) return;
    var blurs = {};
    items.forEach(function (x) { var b = softBlur(x.item); if (b != null) blurs[b] = 1; });
    var defs = softSvgEl("defs");
    Object.keys(blurs).forEach(function (b) {
      var f = softSvgEl("filter", { id: "blur-" + String(b).replace(".", "_"), x: "-40%", y: "-40%", width: "180%", height: "180%" });
      f.appendChild(softSvgEl("feGaussianBlur", { stdDeviation: b }));
      defs.appendChild(f);
    });
    if (theme.glow > 0) {
      var gf = softSvgEl("filter", { id: "skb-live-glow", x: "-20%", y: "-20%", width: "140%", height: "140%" });
      gf.appendChild(softSvgEl("feGaussianBlur", { stdDeviation: theme.glow / 3, result: "b" }));
      var merge = softSvgEl("feMerge");
      merge.appendChild(softSvgEl("feMergeNode", { in: "b" }));
      merge.appendChild(softSvgEl("feMergeNode", { in: "SourceGraphic" }));
      gf.appendChild(merge);
      defs.appendChild(gf);
    }
    svg.appendChild(defs);
    var root = softSvgEl("g", { transform: "translate(" + view.x + " " + view.y + ") scale(" + view.scale + ")" });
    svg.appendChild(root);
    var holder = document.createElementNS(SVGNS, "svg");
    items.forEach(function (x) {
      var it = x.item;
      if (x.kind === "shape" && drag && drag.current && drag.current.id === it.id) it = drag.current;
      var m = x.kind === "shape" ? shapeMarkup(it) : (it.tool === "eraser" ? "" : strokeMarkup(it, x.live ? !!it.ended : true));
      if (!m) return;
      var b = softBlur(it);
      holder.innerHTML = m;
      Array.prototype.slice.call(holder.childNodes).forEach(function (node) {
        if (node.nodeType !== 1) return;
        if (b != null) {
          node.removeAttribute("filter");
          node.setAttribute("filter", "url(#blur-" + String(b).replace(".", "_") + ")");
        }
        root.appendChild(node);
      });
    });
  }

  function paint() {
    var dpr = window.devicePixelRatio || 1;
    var w = canvas.width, h = canvas.height;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    var sz = cssSize();

    ctx.save();
    ctx.translate(view.x, view.y);
    ctx.scale(view.scale, view.scale);

    var left = -view.x / view.scale;
    var top = -view.y / view.scale;
    var ww = sz.w / view.scale;
    var hh = sz.h / view.scale;

    ctx.fillStyle = theme.paper;
    ctx.fillRect(left - 40, top - 40, ww + 80, hh + 80);
    drawPaper(left, top, ww, hh);

    var softItems = softScene();
    var softActive = sceneHasSoft(softItems);
    var groups = st.layeredItems(state.doc);
    var gi, ii, entry, s, g, drawn;
    if (softActive) groups = [];
    for (gi = 0; gi < groups.length; gi++) {
      for (ii = 0; ii < groups[gi].items.length; ii++) {
        entry = groups[gi].items[ii];
        if (entry.kind === "stroke") {
          s = entry.item;
          if (!softBlur(s)) drawStroke(s, true, s.weight);
        } else {
          g = entry.item;
          if (drag && drag.current && drag.current.id === g.id) g = drag.current;
          if (!softBlur(g) && ex && ex.drawShapeOnCanvas) ex.drawShapeOnCanvas(ctx, g, theme, "themed");
        }
      }
    }
    if (draft && !softActive) {
      drawn = shapeFromDraft(draft);
      if (drawn && ex && ex.drawShapeOnCanvas) ex.drawShapeOnCanvas(ctx, drawn, theme, "themed");
    }
    if (live && live.points.length) {
      if (live.tool === "eraser") drawEraserCursor(live);
      else if (!softActive) drawStroke(live, live.ended, live.weight);
    }
    var sel = (drag && drag.current) || selectedShape() || (draft && shapeFromDraft(draft));
    if (sel) drawHandles(sel);
    ctx.restore();
    paintSoftLayer(softItems, softActive);
  }

  function drawPaper(left, top, ww, hh) {
    var kind = state.doc.paper || "plain";
    if (kind === "plain") return;
    var step = kind === "dots" ? 24 : kind === "lines" ? 28 : 32;
    ctx.save();
    ctx.strokeStyle = theme.grid;
    ctx.fillStyle = theme.grid;
    ctx.lineWidth = 1 / view.scale;
    ctx.globalAlpha = 1;
    var x0 = Math.floor(left / step) * step;
    var y0 = Math.floor(top / step) * step;
    var x, y;
    if (kind === "grid") {
      ctx.beginPath();
      for (x = x0; x < left + ww + step; x += step) { ctx.moveTo(x, top - step); ctx.lineTo(x, top + hh + step); }
      for (y = y0; y < top + hh + step; y += step) { ctx.moveTo(left - step, y); ctx.lineTo(left + ww + step, y); }
      ctx.stroke();
    } else if (kind === "lines") {
      ctx.beginPath();
      for (y = y0; y < top + hh + step; y += step) { ctx.moveTo(left - step, y); ctx.lineTo(left + ww + step, y); }
      ctx.stroke();
    } else if (kind === "dots") {
      for (x = x0; x < left + ww + step; x += step) {
        for (y = y0; y < top + hh + step; y += step) {
          ctx.beginPath();
          ctx.arc(x, y, 1.05 / view.scale, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
    ctx.restore();
  }

  function drawStroke(stroke, isLast, weight) {
    var base = Object.assign(strokeOpts(isLast), {
      size: st.nibSize(stroke.nib || state.nib),
      simulatePressure: !strokeHasRealPressure(stroke)
    });
    if ((stroke.brush && stroke.brush !== "pen") || stroke.width != null) base = st.brushOptions(stroke, base);
    var outline = fh.getStroke(stroke.points || [], base);
    if (!outline.length) return;
    ctx.beginPath();
    ctx.moveTo(outline[0][0], outline[0][1]);
    var j;
    for (j = 1; j < outline.length; j++) ctx.lineTo(outline[j][0], outline[j][1]);
    ctx.closePath();
    var col = theme.ink;
    var alpha = theme.inkAlpha == null ? 1 : theme.inkAlpha;
    if (weight === "faint") {
      col = theme.faint;
      alpha = theme.faintAlpha == null ? 0.4 : theme.faintAlpha;
    } else if (weight === "accent") {
      col = theme.accent || theme.ink;
    }
    ctx.globalCompositeOperation = "source-over";
    if (stroke.brush || stroke.color || stroke.opacity != null) {
      var look = st.lookOf(stroke, theme, "themed");
      col = look.fill === "currentColor" ? (theme.ink || "#000") : look.fill;
      alpha = look.alpha;
      if (look.multiply) ctx.globalCompositeOperation = "multiply";
    }
    ctx.globalAlpha = alpha;
    ctx.fillStyle = col;
    if (weight !== "faint" && theme.glow > 0 && ctx.globalCompositeOperation !== "multiply") {
      ctx.shadowColor = col;
      ctx.shadowBlur = theme.glow * Math.max(0.6, view.scale);
    } else {
      ctx.shadowColor = "transparent";
      ctx.shadowBlur = 0;
    }
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
  }

  function strokeHasRealPressure(stroke) {
    var pts = stroke.points || [];
    var i, seen = {};
    for (i = 0; i < pts.length; i++) {
      seen[String(pts[i][2])] = 1;
    }
    return Object.keys(seen).length > 1;
  }

  function drawEraserCursor(current) {
    var last = current.points[current.points.length - 1];
    if (!last) return;
    ctx.save();
    ctx.beginPath();
    ctx.arc(last[0], last[1], st.nibSize(current.nib) * 0.7, 0, Math.PI * 2);
    ctx.strokeStyle = theme.ink;
    ctx.globalAlpha = 0.45;
    ctx.lineWidth = 1.2 / view.scale;
    ctx.stroke();
    ctx.restore();
  }

  var saveRevision = 0;
  var pendingSaves = 0;
  var saveChain = Promise.resolve();
  var lastSaveFailed = false;
  var lastReportedDirty = null;
  var unloadSent = "";
  var saveClient = Date.now().toString(36) + "-" + Math.random().toString(36).slice(2) + "-" + Math.random().toString(36).slice(2);
  var writeSeq = 0;
  var saveTracks = new Map();
  var RECOVERY_PREFIX = "cc.skb.pending.";
  var recoveryLockHeld = false;
  var discardedOnExit = false;
  var unloaded = false;
  var failedRecovery = new Map();

  function copyDoc(doc) { return JSON.parse(JSON.stringify(doc)); }
  function recoveryKey(id) { return RECOVERY_PREFIX + saveClient + "/" + id; }

  function holdRecoveryLock() {
    if (recoveryLockHeld) return;
    recoveryLockHeld = true;
    try {
      if (navigator.locks && navigator.locks.request) {
        navigator.locks.request("cc.skb.recovery." + saveClient, function () {
          return new Promise(function () {});
        }).catch(function () { recoveryLockHeld = false; });
      }
    } catch (err) { recoveryLockHeld = false; }
  }

  function track(id) {
    if (!saveTracks.has(id)) saveTracks.set(id, { confirmed: null, candidates: [], edit: 0, token: "", doc: null });
    return saveTracks.get(id);
  }

  function possibleBases(t) {
    var out = [];
    if (t.confirmed) out.push(t.confirmed);
    t.candidates.forEach(function (c) { out.push(c); });
    return out;
  }

  function nextWrite(token) {
    writeSeq++;
    return { client: saveClient, seq: writeSeq, token: token || (saveClient + "-" + writeSeq) };
  }

  function storeRecovery(doc) {
    if (!doc || !doc.id || discardedOnExit) return false;
    var t = track(doc.id);
    t.doc = doc;
    holdRecoveryLock();
    try {
      localStorage.setItem(recoveryKey(doc.id), JSON.stringify({
        client: saveClient,
        seq: writeSeq,
        time: Date.now(),
        closed: unloaded,
        token: t.token,
        allowed: possibleBases(t).map(function (c) { return c.token; }).filter(Boolean),
        doc: doc
      }));
      return true;
    } catch (err) {
      // An older recovery copy must not replace the newer drawing after reopening.
      try { localStorage.removeItem(recoveryKey(doc.id)); } catch (ignore) {}
      return false;
    }
  }

  function clearRecovery(id) {
    try { localStorage.removeItem(recoveryKey(id)); } catch (err) {}
    var t = saveTracks.get(id);
    if (t) { t.doc = null; t.token = ""; }
  }

  // Rosewood reads the same unsaved-work markers as miraIDE.
  function hasUnsavedWork() { return !!(state.dirty || pendingSaves > 0); }
  function reportDriveDirty() {
    var dirty = hasUnsavedWork();
    document.documentElement.dataset.dirty = dirty ? "true" : "false";
    document.documentElement.dataset.autosave = "true";
    window.__rosewoodDirty = dirty;
    if (lastReportedDirty !== dirty) {
      lastReportedDirty = dirty;
      var de = window.__DESK_EMBED;
      if (de && typeof de.post === "function") {
        try { de.post("dirty", { dirty: dirty, title: document.title || "roseIMG", item: (state.doc && state.doc.title) || "" }); } catch (err) {}
      }
    }
  }

  function scheduleSave() {
    saveRevision++;
    state.dirty = true;
    discardedOnExit = false;
    var stored = false;
    if (state.doc && state.doc.id) {
      var t = track(state.doc.id);
      t.edit++;
      t.token = saveClient + "-edit-" + saveRevision;
      stored = storeRecovery(state.doc);
    }
    reportDriveDirty();
    setStatus("Saving…", true);
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(saveNow, stored ? 800 : 0);
  }

  function saveNow() {
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = 0; }
    if (!state.doc || !state.doc.id) return Promise.resolve();
    var doc = state.doc;
    doc.modified = st.nowIso();
    pendingSaves++;
    state.saving = true;
    reportDriveDirty();

    function write() {
      // Undo and redo replace the document object; a queued save must write the latest one.
      if (state.doc && state.doc.id === doc.id) doc = state.doc;
      var revision = saveRevision;
      var t = track(doc.id);
      var edit = t.edit;
      var meta = nextWrite();
      var snapshot = copyDoc(doc);
      var candidate = { token: meta.token, doc: snapshot };
      t.candidates.push(candidate);
      // Retain the confirmed base and recent attempts if saves repeatedly fail.
      if (t.candidates.length > 4) t.candidates.shift();
      if (t.doc && t.doc.id === doc.id) storeRecovery(t.doc);
      var promise;
      try {
        var body = Object.assign({}, snapshot, { _skbWrite: meta });
        promise = api("PUT", "/api/sketches/" + encodeURIComponent(doc.id), body);
      }
      catch (err) { promise = Promise.reject(err); }
      function finish() {
        pendingSaves--;
        state.saving = pendingSaves > 0;
      }
      return promise.then(function (res) {
        finish();
        if (res && res.ok) {
          if (res.saveToken) candidate.token = res.saveToken;
          t.confirmed = candidate;
          t.candidates = [];
          if (t.edit === edit) clearRecovery(doc.id);
          else if (t.doc) storeRecovery(t.doc);
          lastSaveFailed = false;
          if (state.doc === doc) {
            if (revision === saveRevision) state.dirty = false;
            if (res.sketch) {
              state.doc.title = res.sketch.title || state.doc.title;
              state.doc.modified = res.sketch.modified || state.doc.modified;
            }
            setStatus(state.dirty ? "Saving…" : "Saved", state.dirty);
          }
          reportDriveDirty();
          refreshList();
          writePlace();
        } else {
          lastSaveFailed = true;
          reportDriveDirty();
          setStatus((res && res.error) || "Save failed", true);
        }
      }, function () {
        finish();
        lastSaveFailed = true;
        reportDriveDirty();
        setStatus("Save failed", true);
      });
    }
    // Keep writes in order so an older snapshot cannot replace a newer stroke.
    var next = pendingSaves === 1 ? write() : saveChain.then(write, write);
    saveChain = next.catch(function () {});
    return next;
  }

  function flushAutosave() {
    function step(attempt) {
      if (attempt > 10) return Promise.resolve(false);
      if (pendingSaves) return saveChain.then(function () { return step(attempt + 1); });
      if (!state.dirty) return Promise.resolve(true);
      return saveNow().then(function () {
        if (lastSaveFailed) return false;
        return step(attempt + 1);
      });
    }
    return step(0);
  }

  window.addEventListener("message", function (e) {
    var de = window.__DESK_EMBED;
    var d = e && e.data;
    if (!de || !d || typeof d !== "object" || d.desk !== "cc.srf") return;
    if (e.source !== window.parent || e.origin !== de.desk) return;
    if (d.t === "query-dirty") {
      reportDriveDirty();
      de.post("dirty-state", { query_id: d.query_id, dirty: hasUnsavedWork(), autosave: true, title: document.title || "roseIMG", item: (state.doc && state.doc.title) || "" });
    } else if (d.t === "discard-autosave") {
      saveTracks.forEach(function (t, id) { clearRecovery(id); });
      if (saveTimer) { clearTimeout(saveTimer); saveTimer = 0; }
      discardedOnExit = true;
      de.post("discard-autosave-done", { query_id: d.query_id });
    } else if (d.t === "flush-autosave") {
      flushAutosave().then(function (ok) {
        reportDriveDirty();
        de.post("flush-autosave-done", { query_id: d.query_id, dirty: !ok || hasUnsavedWork() });
      }, function () {
        de.post("flush-autosave-done", { query_id: d.query_id, dirty: true });
      });
    }
  });
  reportDriveDirty();

  function api(method, path, body) {
    var opts = { method: method, headers: { "Accept": "application/json" } };
    if (body !== undefined) {
      opts.headers["Content-Type"] = "application/json";
      opts.body = JSON.stringify(body);
    }
    return fetch(path, opts).then(function (r) {
      return r.json().catch(function () { return { ok: false, error: "Could not reach roseIMG. Try again when it is running." }; });
    });
  }

  function refreshList() {
    return api("GET", "/api/sketches").then(function (res) {
      state.list = (res && res.sketches) || [];
      renderList();
    });
  }

  function renderList() {
    var q = ($("shelfSearch").value || "").trim().toLowerCase();
    var ul = $("sketchList");
    ul.textContent = "";
    var i, s, li, name, when, btns;
    for (i = 0; i < state.list.length; i++) {
      s = state.list[i];
      if (q && String(s.title || "").toLowerCase().indexOf(q) < 0) continue;
      li = document.createElement("li");
      if (s.id === state.doc.id) li.className = "on";
      li.dataset.id = s.id;
      name = document.createElement("span");
      name.className = "name";
      name.textContent = s.title || "Untitled";
      when = document.createElement("span");
      when.className = "when";
      when.textContent = prettyWhen(s.modified || s.created);
      btns = document.createElement("span");
      btns.className = "row-btns";
      btns.hidden = true;
      li.appendChild(name);
      li.appendChild(btns);
      li.appendChild(when);
      li.addEventListener("click", onListClick);
      ul.appendChild(li);
    }
    showCapTitle();
    $("btnPaper").textContent = paperLabel(state.doc.paper);
  }

  function rowBtn(label, act) {
    var b = document.createElement("button");
    b.type = "button";
    b.dataset.act = act;
    b.textContent = label;
    return b;
  }

  function prettyWhen(iso) {
    if (!iso) return "";
    var d = new Date(iso);
    if (isNaN(d.getTime())) return "";
    var now = new Date();
    var same = d.toDateString() === now.toDateString();
    var t = d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
    if (same) return t;
    return d.toLocaleDateString(undefined, { month: "short", day: "numeric" }) + " " + t;
  }

  function paperLabel(p) {
    p = st.cleanPaper(p);
    return ({ plain: "Plain", dots: "Dots", grid: "Grid", lines: "Lines" })[p] || "Paper";
  }

  function onListClick(e) {
    var id = this.dataset.id;
    var act = e.target && e.target.dataset && e.target.dataset.act;
    if (act === "rename") { e.stopPropagation(); promptRename(id); return; }
    if (act === "dup") { e.stopPropagation(); duplicateSketch(id); return; }
    if (act === "del") { e.stopPropagation(); confirmDelete(id); return; }
    if (id !== state.doc.id) openSketch(id);
  }

  function adoptDoc(doc, fromHist, token) {
    state.doc = st.loadDoc(doc) || st.emptyDoc({ title: "Untitled" });
    if (!fromHist && state.doc.id) {
      var previousTrack = saveTracks.get(state.doc.id);
      saveTracks.set(state.doc.id, {
        confirmed: { token: token || "", doc: copyDoc(state.doc) },
        candidates: [],
        edit: previousTrack ? previousTrack.edit + 1 : 0,
        token: "",
        doc: null
      });
    }
    if (!fromHist) {
      hist.seed(state.doc);
    }
    state.dirty = false;
    saveRevision++;
    reportDriveDirty();
    renderList();
    paint();
    writePlace();
    syncToolButtons();
  }

  function openSketch(id, quiet) {
    var go = function () {
      return api("GET", "/api/sketches/" + encodeURIComponent(id)).then(function (res) {
        if (!res || !res.ok || !res.sketch) {
          if (!quiet) setStatus((res && res.error) || "Could not open");
          return;
        }
        adoptDoc(res.sketch, false, res.saveToken);
        setStatus("");
        if (failedRecovery.has(id)) {
          var recovered = failedRecovery.get(id);
          failedRecovery.delete(id);
          state.doc = st.loadDoc(recovered.doc) || state.doc;
          hist.seed(state.doc);
          var rt = track(id);
          rt.confirmed = { token: "", doc: copyDoc(res.sketch) };
          rt.candidates = (recovered.allowed || []).map(function (token) { return { token: token, doc: copyDoc(res.sketch) }; });
          paint();
          scheduleSave();
          try { localStorage.removeItem(recovered.key); } catch (err) {}
        }
      });
    };
    if (state.dirty) return saveNow().then(go);
    return go();
  }

  // ROSEIMG1 20261125: the page title lives in its own shrinking span inside the mark, so a long name ends in an
  // ellipsis (full name in the tooltip) and never runs under the window buttons; the SKETCHBOOK stamp stays.
  function showCapTitle() {
    // Rosewood title bar rule: official app name first, then the open sketch.
    var name = (state.doc && state.doc.title) || "";
    var t = (!name || name === "Untitled") ? "roseIMG" : "roseIMG · " + name;
    $("capTitle").textContent = t;
    $("capMark").title = t;
    if (typeof document !== "undefined") document.title = t;
  }

  // New (the button) asks for a name first; blank means Untitled. Pages the app makes by itself
  // (empty shelf at boot, last page deleted) stay Untitled without asking.
  function askNewSketch() {
    var dlg = $("nameDlg");
    dlg.dataset.mode = "new";
    dlg.dataset.id = "";
    $("nameDlgTitle").textContent = "New page";
    $("nameOk").textContent = "Create";
    $("nameInput").value = "";
    $("nameInput").placeholder = "Untitled";
    $("nameHint").hidden = false;
    dlg.showModal();
    $("nameInput").focus();
  }

  function newSketch(title) {
    title = typeof title === "string" && title.trim() ? title.trim() : "Untitled";
    var go = function () {
      return api("POST", "/api/sketches", {
        title: title,
        paper: state.doc.paper || "plain"
      }).then(function (res) {
        if (!res || !res.ok || !res.sketch) { setStatus("Could not create"); return; }
        adoptDoc(res.sketch, false, res.saveToken);
        refreshList();
        setStatus("New page");
      });
    };
    if (state.dirty) return saveNow().then(go);
    return go();
  }

  function promptRename(id) {
    id = id || state.doc.id;
    var row = state.list.filter(function (s) { return s.id === id; })[0];
    var title = (row && row.title) || state.doc.title || "Untitled";
    var dlg = $("nameDlg");
    dlg.dataset.mode = "rename";
    $("nameDlgTitle").textContent = "Rename";
    $("nameOk").textContent = "Save";
    $("nameInput").placeholder = "Untitled";
    $("nameHint").hidden = true;
    $("nameInput").value = title;
    dlg.showModal();
    $("nameInput").focus();
    $("nameInput").select();
    dlg.dataset.id = id;
  }

  $("nameCancel").addEventListener("click", function () { $("nameDlg").close(); });
  $("nameForm").addEventListener("submit", function (e) {
    e.preventDefault();
    var id = $("nameDlg").dataset.id;
    var title = $("nameInput").value.trim() || "Untitled";
    $("nameDlg").close();
    if ($("nameDlg").dataset.mode === "new") { newSketch(title); return; }
    api("POST", "/api/sketches/" + encodeURIComponent(id) + "/rename", { title: title }).then(function (res) {
      if (res && res.ok) {
        if (state.doc.id === id) state.doc.title = title;
        var renamed = saveTracks.get(id);
        if (renamed && renamed.confirmed && res.saveToken && !renamed.candidates.length) {
          renamed.confirmed.token = res.saveToken;
          renamed.confirmed.doc.title = title;
          if (renamed.doc) storeRecovery(renamed.doc);
        }
        refreshList();
        renderList();
        showCapTitle();
        writePlace();
      }
    });
  });

  function duplicateSketch(id) {
    id = id || state.doc.id;
    var go = function () {
      return api("POST", "/api/sketches/" + encodeURIComponent(id) + "/duplicate").then(function (res) {
        if (res && res.ok && res.sketch) {
          adoptDoc(res.sketch, false, res.saveToken);
          refreshList();
          setStatus("Duplicated");
        }
      });
    };
    if (state.dirty) return saveNow().then(go);
    return go();
  }

  var pendingConfirm = null;
  function confirmDelete(id) {
    var row = state.list.filter(function (s) { return s.id === id; })[0];
    pendingConfirm = { kind: "delete", id: id };
    $("confirmTitle").textContent = "Delete this sketch?";
    $("confirmNote").textContent = (row && row.title ? "“" + row.title + "”" : "This page") + " will be removed. Exports already saved to .mypi stay where they are.";
    $("confirmOk").textContent = "Delete";
    $("confirmDlg").showModal();
  }
  function confirmClear() {
    pendingConfirm = { kind: "clear" };
    $("confirmTitle").textContent = "Clear this page?";
    $("confirmNote").textContent = "Every stroke and shape on this page will be erased. You can still undo afterwards.";
    $("confirmOk").textContent = "Clear";
    $("confirmDlg").showModal();
  }
  $("confirmCancel").addEventListener("click", function () { $("confirmDlg").close(); pendingConfirm = null; });
  $("confirmForm").addEventListener("submit", function (e) {
    e.preventDefault();
    var job = pendingConfirm;
    pendingConfirm = null;
    $("confirmDlg").close();
    if (!job) return;
    if (job.kind === "clear") {
      state.doc.strokes = [];
      state.doc.shapes = [];
      state.selected = null;
      hist.push(state.doc);
      paint();
      scheduleSave();
      return;
    }
    if (job.kind === "delete") {
      api("DELETE", "/api/sketches/" + encodeURIComponent(job.id)).then(function (res) {
        if (!res || !res.ok) { setStatus("Could not delete"); return; }
        clearRecovery(job.id);
        if (state.doc.id === job.id) {
          if (state.list.length > 1) {
            var next = state.list.filter(function (s) { return s.id !== job.id; })[0];
            return refreshList().then(function () { return openSketch(next.id); });
          }
          return refreshList().then(newSketch);
        }
        refreshList();
      });
    }
  });

  function commitStroke(stroke) {
    if (!stroke || !stroke.points || !stroke.points.length) return;
    if (stroke.tool === "eraser") {
      state.doc.strokes = st.applyEraser(state.doc.strokes, stroke, true);
      eraseShapesAlong(stroke);
    } else {
      state.doc.strokes = state.doc.strokes.concat([st.cleanStroke(stroke)]);
    }
    state.doc.modified = st.nowIso();
    hist.push(state.doc);
    paint();
    scheduleSave();
    syncToolButtons();
  }

  function isEraserPointer(e) {
    if (e.pointerType === "eraser") return true;
    if (e.button === 5) return true;
    if (e.buttons & 32) return true;
    return false;
  }

  function typingTarget(el) {
    if (!el) return false;
    var tag = (el.tagName || "").toLowerCase();
    if (tag === "input" || tag === "textarea" || tag === "select") return true;
    if (el.isContentEditable) return true;
    return !!(el.closest && el.closest("dialog, input, textarea"));
  }


  function currentWeight() {
    if (state.accent) return "accent";
    if (state.faint) return "faint";
    return "ink";
  }

  function selectedShape() {
    var id = state.selected;
    if (!id || !sh) return null;
    var list = state.doc.shapes || [];
    var i;
    for (i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  }

  function hitTopShape(p, slop) {
    if (!sh) return null;
    var list = state.doc.shapes || [];
    var i, s;
    for (i = list.length - 1; i >= 0; i--) {
      s = list[i];
      if (drag && drag.current && drag.current.id === s.id) s = drag.current;
      if (sh.hitShape(s, p, slop)) return s;
    }
    return null;
  }

  function midPt(a, b) {
    return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  }

  function distPt(a, b) {
    var dx = a[0] - b[0], dy = a[1] - b[1];
    return Math.sqrt(dx * dx + dy * dy);
  }

  function shapeFromDraft(d) {
    if (!d || !sh) return null;
    var a = d.start, b = d.end;
    if (d.type === "line") {
      if (d.shift) b = sh.snapAngle(a, b, 15);
      if (distPt(a, b) < 1) return null;
      return sh.cleanShape({ type: "line", a: a, b: b, nib: d.nib, weight: d.weight });
    }
    if (d.type === "box" || d.type === "ellipse") {
      if (Math.abs(a[0] - b[0]) < 1 && Math.abs(a[1] - b[1]) < 1) return null;
      return sh.cleanShape({
        type: d.type,
        corners: sh.rectFromDrag(a, b, d.shift),
        nib: d.nib,
        weight: d.weight
      });
    }
    return null;
  }

  function commitShape(shape, keepSelected) {
    shape = sh && sh.cleanShape(shape);
    if (!shape) return;
    var list = (state.doc.shapes || []).slice();
    var i, found = -1;
    var existed = list.some(function (x) { return x.id === shape.id; });
    if (!existed) stampLook(shape, false);
    for (i = 0; i < list.length; i++) if (list[i].id === shape.id) found = i;
    if (found >= 0) list[found] = shape;
    else list.push(shape);
    state.doc.shapes = list;
    state.doc.modified = st.nowIso();
    if (keepSelected !== false) state.selected = shape.id;
    hist.push(state.doc);
    paint();
    scheduleSave();
    syncToolButtons();
  }

  function removeShape(id) {
    if (!id) return;
    state.doc.shapes = (state.doc.shapes || []).filter(function (s) { return s.id !== id; });
    if (state.selected === id) state.selected = null;
    state.doc.modified = st.nowIso();
    hist.push(state.doc);
    paint();
    scheduleSave();
    syncToolButtons();
  }

  function pruneSelection() {
    if (state.selected && !selectedShape()) state.selected = null;
  }

  function eraseShapesAlong(stroke) {
    var pts = stroke.points || [];
    var slop = st.nibSize(stroke.nib || state.nib) * 0.75;
    var list = state.doc.shapes || [];
    if (!list.length || !sh) return;
    var keep = [];
    var i, s, k, hit;
    for (i = 0; i < list.length; i++) {
      s = list[i];
      hit = false;
      for (k = 0; k < pts.length; k++) {
        if (sh.hitShape(s, pts[k], slop)) { hit = true; break; }
      }
      if (hit) {
        if (state.selected === s.id) state.selected = null;
      } else keep.push(s);
    }
    if (keep.length !== list.length) state.doc.shapes = keep;
  }

  function shapeToFillAt(p) {
    if (!sh) return null;
    var list = state.doc.shapes || [];
    var i, s;
    for (i = list.length - 1; i >= 0; i--) {
      s = list[i];
      if (s.type === "box" && s.corners && sh.pointInPoly(p, s.corners)) return s;
      if (s.type === "ellipse" && s.corners && sh.pointInPoly(p, sh.ellipsePath(s.corners, 48))) return s;
    }
    return null;
  }

  function doFillAt(p) {
    var target = shapeToFillAt(p);
    if (target) {
      var next = sh.cleanShape(target);
      next.filled = true;
      next.weight = currentWeight();
      commitShape(next, true);
      setStatus("");
      return;
    }
    var res = tryFloodFill(p);
    if (res && res.ok && res.shape) {
      commitShape(res.shape, true);
      setStatus("");
    } else {
      var why = res && res.reason;
      setStatus(why === "open" ? "That area is not closed" : "Nothing to fill");
    }
  }

  function tryFloodFill(world) {
    if (!sh) return { ok: false };
    var pad = 96;
    var b = st.boundsOf(state.doc, pad);
    var minX = world[0] - pad, minY = world[1] - pad;
    var maxX = world[0] + pad, maxY = world[1] + pad;
    if (b && isFinite(b.x)) {
      minX = Math.min(minX, b.x);
      minY = Math.min(minY, b.y);
      maxX = Math.max(maxX, b.x + b.w);
      maxY = Math.max(maxY, b.y + b.h);
    }
    var scale = 2;
    var w = Math.max(8, Math.ceil((maxX - minX) * scale));
    var h = Math.max(8, Math.ceil((maxY - minY) * scale));
    var maxPx = 2500 * 2500;
    if (w * h > maxPx) {
      scale = Math.sqrt(maxPx / ((maxX - minX) * (maxY - minY)));
      w = Math.max(8, Math.ceil((maxX - minX) * scale));
      h = Math.max(8, Math.ceil((maxY - minY) * scale));
    }
    var c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    var cx = c.getContext("2d", { willReadFrequently: true });
    if (!cx) return { ok: false };
    cx.setTransform(scale, 0, 0, scale, -minX * scale, -minY * scale);
    drawInkMask(cx);
    var img;
    try { img = cx.getImageData(0, 0, w, h); }
    catch (err) { return { ok: false }; }
    var ink = new Uint8Array(w * h);
    var i, a;
    for (i = 0; i < w * h; i++) {
      a = img.data[i * 4 + 3];
      ink[i] = a > 24 ? 1 : 0;
    }
    ink = sh.closeGaps(ink, w, h, 2);
    var lx = (world[0] - minX) * scale;
    var ly = (world[1] - minY) * scale;
    return sh.floodToShape(ink, w, h, lx, ly, currentWeight(), [minX, minY], scale);
  }

  function drawInkMask(cx) {
    var plain = { paper: "#fff", ink: "#000", faint: "#000", accent: "#000", glow: 0, inkAlpha: 1, faintAlpha: 1 };
    var strokes = state.doc.strokes || [];
    var i, s, outline, j;
    for (i = 0; i < strokes.length; i++) {
      s = strokes[i];
      if (!s || s.tool === "eraser") continue;
      outline = fh.getStroke(s.points || [], Object.assign(strokeOpts(true), {
        size: st.nibSize(s.nib || state.nib),
        simulatePressure: !strokeHasRealPressure(s)
      }));
      if ((s.brush && s.brush !== "pen") || s.width != null) {
        outline = fh.getStroke(s.points || [], st.brushOptions(s, Object.assign(strokeOpts(true), { simulatePressure: !strokeHasRealPressure(s) })));
      }
      if (!outline.length) continue;
      cx.beginPath();
      cx.moveTo(outline[0][0], outline[0][1]);
      for (j = 1; j < outline.length; j++) cx.lineTo(outline[j][0], outline[j][1]);
      cx.closePath();
      cx.fillStyle = "#000";
      cx.globalAlpha = 1;
      cx.shadowBlur = 0;
      cx.fill();
    }
    var shapes = state.doc.shapes || [];
    for (i = 0; i < shapes.length; i++) {
      if (ex && ex.drawShapeOnCanvas) ex.drawShapeOnCanvas(cx, shapes[i], plain, "plain");
    }
  }

  function drawHandles(shape) {
    if (!shape) return;
    var pts = [];
    if (shape.type === "line") pts = [shape.a, shape.b];
    else if (shape.corners) pts = shape.corners.slice();
    var r = 5 / view.scale;
    ctx.save();
    ctx.shadowBlur = 0;
    ctx.globalAlpha = 1;
    ctx.lineWidth = 1.2 / view.scale;
    ctx.strokeStyle = theme.accent || theme.ink;
    ctx.fillStyle = theme.paper;
    var i, p;
    for (i = 0; i < pts.length; i++) {
      p = pts[i];
      if (!p) continue;
      ctx.beginPath();
      ctx.rect(p[0] - r, p[1] - r, r * 2, r * 2);
      ctx.fill();
      ctx.stroke();
    }
    var rh = sh && shape.corners ? sh.rotateHandlePos(shape) : null;
    if (rh && shape.corners) {
      var m = midPt(shape.corners[0], shape.corners[1]);
      ctx.beginPath();
      ctx.moveTo(m[0], m[1]);
      ctx.lineTo(rh[0], rh[1]);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(rh[0], rh[1], r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }

  function deselect() {
    draft = null;
    drag = null;
    wrap.classList.remove("moving", "handle");
    if (state.selected) state.selected = null;
    paint();
  }

  function onPointerDown(e) {
    // The tool dock and brush bar float inside the paper; their clicks are not strokes.
    if (e.target && e.target.closest && e.target.closest("#toolbar, #brushBar, .rw-menu, #paperSoft")) return;
    if (e.button === 1 || (spaceDown && e.button === 0)) {
      panning = true;
      panLast = { x: e.clientX, y: e.clientY };
      wrap.classList.add("panning");
      try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
      e.preventDefault();
      return;
    }
    if (e.button !== 0 && e.button !== 5 && e.pointerType !== "eraser") return;
    e.preventDefault();
    try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
    pointers.set(e.pointerId, e);
    if (pointers.size === 2) {
      beginPinch();
      live = null;
      return;
    }
    var world = screenToWorld(e.clientX, e.clientY);
    var p = [world.x, world.y];
    var slop = 10 / view.scale;
    var eraser = state.tool === "eraser" || isEraserPointer(e);
    if (isEraserPointer(e) && state.tool !== "eraser") {
      state.toolBeforeEraser = state.tool;
    }
    if (eraser) {
      var pr = pressureOf(e);
      live = {
        id: st.uid("st"),
        tool: "eraser",
        weight: "ink",
        nib: state.nib,
        width: state.size != null ? state.size : undefined,
        points: [[world.x, world.y, pr == null ? 0.5 : pr]],
        simulatePressure: pr == null,
        ended: false,
        pointerId: e.pointerId
      };
      paint();
      return;
    }
    if (state.tool === "fill") {
      doFillAt(p);
      return;
    }
    if (state.tool === "dropper") {
      pickColorAt(e.clientX, e.clientY);
      return;
    }
    var sel = selectedShape();
    if (sel && (state.tool === "select" || state.selected)) {
      var handle = sh.handleAt(sel, p, slop);
      if (handle) {
        if (handle.kind === "rotate") handle = { kind: "rotate", start: p.slice() };
        drag = {
          kind: "handle",
          handle: handle,
          startShape: sh.cleanShape(sel),
          startPt: p,
          origin: sh.centroid(sel),
          current: sel,
          pointerId: e.pointerId
        };
        wrap.classList.add("handle");
        return;
      }
      if (sh.hitShape(sel, p, slop)) {
        drag = {
          kind: "move",
          startShape: sh.cleanShape(sel),
          startPt: p,
          current: sel,
          pointerId: e.pointerId
        };
        wrap.classList.add("moving");
        return;
      }
    }
    if (state.tool === "select") {
      var hit = hitTopShape(p, slop);
      if (hit) {
        state.selected = hit.id;
        drag = {
          kind: "move",
          startShape: sh.cleanShape(hit),
          startPt: p,
          current: hit,
          pointerId: e.pointerId
        };
        wrap.classList.add("moving");
        paint();
        return;
      }
      state.selected = null;
      paint();
      return;
    }
    if (state.tool === "line" || state.tool === "box" || state.tool === "ellipse") {
      state.selected = null;
      draft = {
        type: state.tool,
        start: p,
        end: p,
        shift: !!e.shiftKey,
        nib: state.nib,
        weight: currentWeight(),
        pointerId: e.pointerId
      };
      paint();
      return;
    }
    state.selected = null;
    var pr2 = pressureOf(e);
    live = {
      id: st.uid("st"),
      tool: "pen",
      weight: currentWeight(),
      nib: state.nib,
      points: [[world.x, world.y, pr2 == null ? 0.5 : pr2]],
      simulatePressure: pr2 == null,
      ended: false,
      pointerId: e.pointerId
    };
    stampLook(live, true);
    paint();
  }

  function onPointerMove(e) {
    if (panning && panLast) {
      view.x += e.clientX - panLast.x;
      view.y += e.clientY - panLast.y;
      panLast = { x: e.clientX, y: e.clientY };
      paint();
      e.preventDefault();
      return;
    }
    if (pointers.has(e.pointerId)) pointers.set(e.pointerId, e);
    if (pointers.size === 2 && pinch) {
      movePinch();
      e.preventDefault();
      return;
    }
    if (drag && drag.pointerId === e.pointerId) {
      e.preventDefault();
      var wp = screenToWorld(e.clientX, e.clientY);
      var pt = [wp.x, wp.y];
      if (drag.kind === "move") {
        drag.current = sh.moveShape(drag.startShape, pt[0] - drag.startPt[0], pt[1] - drag.startPt[1]);
      } else if (drag.kind === "handle") {
        var dest = pt;
        if ((drag.handle.kind === "a" || drag.handle.kind === "b") && e.shiftKey) {
          dest = sh.snapAngle(drag.handle.kind === "a" ? drag.startShape.b : drag.startShape.a, pt, 15);
        }
        drag.current = sh.applyHandle(drag.startShape, drag.handle, dest, drag.origin);
      }
      paint();
      return;
    }
    if (draft && draft.pointerId === e.pointerId) {
      e.preventDefault();
      var wp2 = screenToWorld(e.clientX, e.clientY);
      draft.end = [wp2.x, wp2.y];
      draft.shift = !!e.shiftKey;
      paint();
      return;
    }
    if (!live || live.pointerId !== e.pointerId) return;
    e.preventDefault();
    var evts = (typeof e.getCoalescedEvents === "function" && e.getCoalescedEvents()) || [e];
    var i, ev, world, pr, last, dx, dy, vpr;
    for (i = 0; i < evts.length; i++) {
      ev = evts[i];
      world = screenToWorld(ev.clientX, ev.clientY);
      pr = pressureOf(ev);
      if (pr == null) {
        last = live.points[live.points.length - 1];
        dx = world.x - last[0]; dy = world.y - last[1];
        var dist = Math.sqrt(dx * dx + dy * dy);
        vpr = Math.max(0.15, Math.min(1, 0.85 - dist / 18));
        pr = vpr;
      }
      last = live.points[live.points.length - 1];
      if (last && Math.abs(last[0] - world.x) < 0.15 && Math.abs(last[1] - world.y) < 0.15) {
        last[2] = pr;
        continue;
      }
      live.points.push([world.x, world.y, pr]);
    }
    if (isEraserPointer(e)) live.tool = "eraser";
    paint();
  }

  function onPointerUp(e) {
    pointers.delete(e.pointerId);
    if (panning && (e.button === 1 || e.button === 0 || e.pointerType !== "mouse")) {
      panning = false;
      panLast = null;
      wrap.classList.remove("panning");
    }
    if (pinch && pointers.size < 2) pinch = null;
    if (drag && drag.pointerId === e.pointerId) {
      e.preventDefault();
      if (drag.current) commitShape(drag.current, true);
      drag = null;
      wrap.classList.remove("moving", "handle");
      return;
    }
    if (draft && draft.pointerId === e.pointerId) {
      e.preventDefault();
      var made = shapeFromDraft(draft);
      draft = null;
      if (made) commitShape(made, true);
      else paint();
      return;
    }
    if (!live || live.pointerId !== e.pointerId) return;
    e.preventDefault();
    live.ended = true;
    if (live.points.length === 1) {
      var p = live.points[0];
      live.points.push([p[0] + 0.2, p[1], p[2]]);
    }
    var done = {
      id: live.id,
      tool: live.tool,
      weight: live.weight,
      nib: live.nib,
      points: live.points
    };
    ["brush", "color", "opacity", "width", "layer", "blur"].forEach(function (k) {
      if (live[k] != null) done[k] = live[k];
    });
    commitStroke(done);
    live = null;
  }

  function beginPinch() {
    var arr = Array.from(pointers.values());
    if (arr.length < 2) return;
    var a = arr[0], b = arr[1];
    var mid = { x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 };
    var d = Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY) || 1;
    pinch = { mid: mid, dist: d, view: { x: view.x, y: view.y, scale: view.scale } };
  }

  function movePinch() {
    var arr = Array.from(pointers.values());
    if (arr.length < 2 || !pinch) return;
    var a = arr[0], b = arr[1];
    var mid = { x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 };
    var d = Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY) || 1;
    zoomAt(mid.x, mid.y, pinch.view.scale * (d / pinch.dist), true);
    view.x += mid.x - pinch.mid.x;
    view.y += mid.y - pinch.mid.y;
    pinch.mid = mid;
    paint();
  }

  function zoomAt(clientX, clientY, next, alreadyWorlded) {
    var r = canvas.getBoundingClientRect();
    var sx = clientX - r.left, sy = clientY - r.top;
    var worldX = (sx - view.x) / view.scale;
    var worldY = (sy - view.y) / view.scale;
    view.scale = Math.max(0.2, Math.min(8, next));
    view.x = sx - worldX * view.scale;
    view.y = sy - worldY * view.scale;
    if (!alreadyWorlded) paint();
  }

  wrap.addEventListener("pointerdown", onPointerDown);
  wrap.addEventListener("pointermove", onPointerMove);
  wrap.addEventListener("pointerup", onPointerUp);
  wrap.addEventListener("pointercancel", onPointerUp);
  wrap.addEventListener("contextmenu", function (e) { e.preventDefault(); });
  wrap.addEventListener("wheel", function (e) {
    e.preventDefault();
    var factor = e.deltaY < 0 ? 1.08 : 1 / 1.08;
    zoomAt(e.clientX, e.clientY, view.scale * factor);
  }, { passive: false });

  window.addEventListener("keydown", function (e) {
    if (e.code === "Space" && !typingTarget(e.target)) {
      spaceDown = true;
      wrap.classList.add("space");
      if (!e.repeat) e.preventDefault();
    }
  });
  window.addEventListener("keyup", function (e) {
    if (e.code === "Space") {
      spaceDown = false;
      wrap.classList.remove("space");
    }
  });

  function undo() {
    var d = hist.undo();
    if (!d) return;
    state.doc = d;
    pruneSelection();
    paint();
    renderList();
    scheduleSave();
    syncToolButtons();
  }
  function redo() {
    var d = hist.redo();
    if (!d) return;
    state.doc = d;
    pruneSelection();
    paint();
    renderList();
    scheduleSave();
    syncToolButtons();
  }

  function cyclePaper() {
    var order = ["plain", "dots", "grid", "lines"];
    var i = order.indexOf(st.cleanPaper(state.doc.paper));
    state.doc.paper = order[(i + 1) % order.length];
    hist.push(state.doc);
    renderList();
    paint();
    scheduleSave();
  }

  var TOOLS = { pen: 1, pencil: 1, marker: 1, highlighter: 1, airbrush: 1, eraser: 1, line: 1, box: 1, ellipse: 1, fill: 1, dropper: 1, select: 1 };
  var BRUSH_TOOLS = { pen: 1, pencil: 1, marker: 1, highlighter: 1, airbrush: 1 };

  /** Put the current brush, color, opacity, size and layer on a new stroke or shape (only non-default fields). */
  function stampLook(item, isStroke) {
    if (isStroke && BRUSH_TOOLS[state.tool] && state.tool !== "pen") item.brush = state.tool;
    if (state.color) item.color = state.color;
    var op = state.opacity;
    if (op != null && op < 1) item.opacity = Math.round(op * 100) / 100;
    if (state.size != null && Math.abs(state.size - st.nibSize(state.nib)) > 0.01) item.width = state.size;
    if (state.layer && state.layer !== "base") item.layer = state.layer;
    if (state.blur > 0) item.blur = Math.round(state.blur * 10) / 10;
  }

  function setTool(tool) {
    if (!TOOLS[tool]) tool = "pen";
    var wasTool = state.tool;
    state.tool = tool;
    if (state.tool !== "eraser") state.toolBeforeEraser = state.tool;
    Object.keys(TOOLS).forEach(function (t) {
      wrap.classList.toggle("tool-" + t, state.tool === t);
    });
    if (tool !== "select" && tool !== "fill") {
      /* keep the current selection so handles stay available after placing */
    }
    if (BRUSH_TOOLS[tool]) state.brush = tool;
    // Airbrush starts soft (5); leaving it for any other tool (brushes, eraser, shapes,
    // fill, dropper, select) returns Soft to 0, so shapes never inherit its softness.
    if (tool === "airbrush" && wasTool !== "airbrush" && !(state.blur > 0)) state.blur = 5;
    else if (wasTool === "airbrush" && tool !== "airbrush") state.blur = 0;
    if (tool === "pen" || tool === "eraser" || tool === "fill") {
      /* leave selection; fill clicks a region, pen starts a new stroke on down */
    }
    writePlace();
    syncToolButtons();
    paint();
  }

  function setNib(n) {
    state.nib = st.clampNib(n);
    state.size = null;
    syncToolButtons();
  }

  function setSize(v) {
    v = st.cleanWidth(v);
    state.size = v;
    syncToolButtons();
  }

  function syncToolButtons() {
    ["pencil", "marker", "highlighter", "airbrush", "dropper"].forEach(function (t) {
      var b = $("btn" + t.charAt(0).toUpperCase() + t.slice(1));
      if (b) b.classList.toggle("on", state.tool === t);
    });
    $("btnPen").classList.toggle("on", state.tool === "pen");
    $("btnEraser").classList.toggle("on", state.tool === "eraser");
    $("btnLine").classList.toggle("on", state.tool === "line");
    $("btnBox").classList.toggle("on", state.tool === "box");
    $("btnEllipse").classList.toggle("on", state.tool === "ellipse");
    $("btnFill").classList.toggle("on", state.tool === "fill");
    $("btnSelect").classList.toggle("on", state.tool === "select");
    $("btnFaint").classList.toggle("on", state.faint);
    $("btnFaint").setAttribute("aria-pressed", state.faint ? "true" : "false");
    $("btnAccent").classList.toggle("on", state.accent);
    $("btnAccent").setAttribute("aria-pressed", state.accent ? "true" : "false");
    document.querySelectorAll(".tool.nib").forEach(function (b) {
      b.classList.toggle("on", +b.dataset.nib === state.nib);
    });
    $("btnUndo").hidden = !hist.canUndo();
    $("btnRedo").hidden = !hist.canRedo();
    syncBrushBar();
    $("btnPaper").textContent = paperLabel(state.doc.paper);
  }

  $("btnPen").addEventListener("click", function () { setTool("pen"); });
  $("btnPencil").addEventListener("click", function () { setTool("pencil"); });
  $("btnMarker").addEventListener("click", function () { setTool("marker"); });
  $("btnHighlighter").addEventListener("click", function () { setTool("highlighter"); });
  $("btnAirbrush").addEventListener("click", function () { setTool("airbrush"); });
  $("brushBlur").addEventListener("input", function () {
    var v = +$("brushBlur").value;
    state.blur = isFinite(v) ? Math.max(0, Math.min(16, v)) : 0;
    syncBrushBar();
    paint();
  });
  $("btnDropper").addEventListener("click", function () { setTool("dropper"); });
  $("brushSize").addEventListener("input", function () { setSize(+$("brushSize").value); });
  $("brushOpacity").addEventListener("input", function () {
    state.opacity = Math.max(0.05, Math.min(1, (+$("brushOpacity").value) / 100));
    syncBrushBar();
  });
  $("btnEraser").addEventListener("click", function () { setTool("eraser"); });
  $("btnLine").addEventListener("click", function () { setTool("line"); });
  $("btnBox").addEventListener("click", function () { setTool("box"); });
  $("btnEllipse").addEventListener("click", function () { setTool("ellipse"); });
  $("btnFill").addEventListener("click", function () { setTool("fill"); });
  $("btnSelect").addEventListener("click", function () { setTool("select"); });
  $("btnFaint").addEventListener("click", function () {
    state.faint = !state.faint;
    if (state.faint) state.accent = false;
    syncToolButtons();
  });
  $("btnAccent").addEventListener("click", function () {
    state.accent = !state.accent;
    if (state.accent) state.faint = false;
    syncToolButtons();
  });
  document.querySelectorAll(".tool.nib").forEach(function (b) {
    b.addEventListener("click", function () { setNib(+b.dataset.nib); });
  });
  $("stabilize").addEventListener("input", function () {
    state.stabilize = (+$("stabilize").value) / 100;
  });
  $("btnPaper").addEventListener("click", cyclePaper);
  $("btnUndo").addEventListener("click", undo);
  $("btnRedo").addEventListener("click", redo);
  $("btnClear").addEventListener("click", confirmClear);
  $("btnNew").addEventListener("click", askNewSketch);
  $("shelfSearch").addEventListener("input", renderList);
  $("btnExport").addEventListener("click", openExport);

  window.addEventListener("keydown", function (e) {
    if (typingTarget(e.target)) return;
    var key = e.key;
    if ((e.ctrlKey || e.metaKey) && !e.altKey && key === "\\") { e.preventDefault(); toggleRail(); return; }
    if ((e.ctrlKey || e.metaKey) && key.toLowerCase() === "s") { e.preventDefault(); saveNow().then(function () { if (!state.dirty) RW.toast("Saved", "success"); }); return; }
    if ((e.ctrlKey || e.metaKey) && key.toLowerCase() === "z") {
      e.preventDefault();
      if (e.shiftKey) redo(); else undo();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && key.toLowerCase() === "y") {
      e.preventDefault();
      redo();
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (key === "Escape") { e.preventDefault(); deselect(); return; }
    if (key === "Enter") {
      e.preventDefault();
      if (draft) {
        var made = shapeFromDraft(draft);
        draft = null;
        if (made) commitShape(made, false);
        else { state.selected = null; paint(); }
      } else {
        state.selected = null;
        paint();
      }
      return;
    }
    if ((key === "Delete" || key === "Backspace") && state.selected) {
      e.preventDefault();
      removeShape(state.selected);
      return;
    }
    if (key === "?") { e.preventDefault(); toggleKeys(); return; }
    if (key === "z" || key === "Z") { if (e.shiftKey) redo(); else undo(); return; }
    if ((e.ctrlKey || e.metaKey)) return;
    if (key === "n" || key === "N") setTool("pencil");
    else if (key === "m" || key === "M") setTool("marker");
    else if (key === "h" || key === "H") setTool("highlighter");
    else if ((key === "a" || key === "A") && !e.ctrlKey && !e.metaKey) setTool("airbrush");
    else if (key === "i" || key === "I") setTool("dropper");
    else if (key === "+" || key === "=") zoomStep(1.2);
    else if (key === "-" || key === "_") zoomStep(1 / 1.2);
    else if (key === "0") resetZoom();
    else if (key === "p" || key === "P") setTool("pen");
    else if (key === "e" || key === "E") setTool("eraser");
    else if (key === "l" || key === "L") setTool("line");
    else if (key === "b" || key === "B") setTool("box");
    else if (key === "c" || key === "C" || key === "o" || key === "O") setTool("ellipse");
    else if (key === "f" || key === "F") setTool("fill");
    else if (key === "v" || key === "V") setTool("select");
    else if (key === "[") setNib(state.nib - 1 || 1);
    else if (key === "]") setNib(state.nib + 1);
    else if (key === "g" || key === "G") cyclePaper();
  });

  function openExport() {
    $("exportDlg").showModal();
    listExports();
    syncExportFields();
  }
  function syncExportFields() {
    var fmt = ($("exportForm").fmt.value);
    $("pngScale").hidden = fmt !== "png";
    $("exportCopy").hidden = fmt !== "png";
  }
  $("exportForm").addEventListener("change", syncExportFields);
  $("exportCancel").addEventListener("click", function () { $("exportDlg").close(); });

  function currentExportOpts() {
    var form = $("exportForm");
    return {
      format: form.fmt.value === "png" ? "png" : "svg",
      style: form.style.value === "plain" ? "plain" : "themed",
      scale: form.scale.value === "4" ? 4 : form.scale.value === "2" ? 2 : 1
    };
  }

  function fileBase(opts) {
    var title = (state.doc.title || "sketch").replace(/[^\w\- ]+/g, "").trim().replace(/\s+/g, "-") || "sketch";
    return title + "-" + opts.style + (opts.format === "png" ? "@" + opts.scale + "x" : "");
  }

  $("exportForm").addEventListener("submit", function (e) {
    e.preventDefault();
    doExport(currentExportOpts(), true).then(function () { listExports(); });
  });
  $("exportCopy").addEventListener("click", function () {
    var opts = currentExportOpts();
    opts.format = "png";
    copyPng(opts);
  });

  function doExport(opts, download) {
    if (state.dirty) {
      return saveNow().then(function () { return doExport(opts, download); });
    }
    var payload = { format: opts.format, style: opts.style, scale: opts.scale, theme: theme };
    if (opts.format === "svg") {
      payload.svg = ex.svgForDoc(state.doc, theme, opts.style);
    } else {
      return pngCanvasFor(opts).then(function (c) {
      if (!c) return Promise.reject(new Error("no canvas"));
      return new Promise(function (resolve, reject) {
        c.toBlob(function (blob) {
          if (!blob) { reject(new Error("png failed")); return; }
          blobToDataUrl(blob).then(function (dataUrl) {
            payload.png = dataUrl;
            return postExport(payload, download, opts, blob);
          }).then(resolve, reject);
        }, "image/png");
      });
      });
    }
    return postExport(payload, download, opts, null);
  }

  function postExport(payload, download, opts, blob) {
    return api("POST", "/api/sketches/" + encodeURIComponent(state.doc.id) + "/export", payload).then(function (res) {
      if (!res || !res.ok) { setStatus((res && res.error) || "Export failed"); return res; }
      setStatus("Exported");
      if (download && res.url) {
        var a = document.createElement("a");
        a.href = res.url;
        a.download = res.filename || (fileBase(opts) + "." + opts.format);
        document.body.appendChild(a);
        a.click();
        a.remove();
      } else if (download && blob) {
        var url = URL.createObjectURL(blob);
        var a2 = document.createElement("a");
        a2.href = url;
        a2.download = fileBase(opts) + "." + opts.format;
        document.body.appendChild(a2);
        a2.click();
        a2.remove();
        setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
      }
      return res;
    });
  }

  function blobToDataUrl(blob) {
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () { resolve(String(r.result || "")); };
      r.onerror = reject;
      r.readAsDataURL(blob);
    });
  }

  function pngCanvasFor(opts) {
    if (ex.canvasForDocAsync) return ex.canvasForDocAsync(state.doc, theme, opts.style, opts.scale);
    return Promise.resolve(ex.canvasForDoc(state.doc, theme, opts.style, opts.scale));
  }

  function copyPng(opts) {
    pngCanvasFor(opts).then(function (c) { copyPngCanvas(c); });
  }

  function copyPngCanvas(c) {
    if (!c || !navigator.clipboard || !window.ClipboardItem) {
      setStatus("Clipboard is not available");
      return;
    }
    c.toBlob(function (blob) {
      if (!blob) { setStatus("Copy failed"); return; }
      navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]).then(function () {
        setStatus("Copied PNG");
      }).catch(function () { setStatus("Copy failed"); });
    }, "image/png");
  }

  function listExports() {
    api("GET", "/api/sketches/" + encodeURIComponent(state.doc.id) + "/exports").then(function (res) {
      var ul = $("exportList");
      ul.textContent = "";
      var files = (res && res.files) || [];
      if (!files.length) return;
      files.forEach(function (f) {
        var li = document.createElement("li");
        var a = document.createElement("a");
        a.href = f.url;
        a.download = f.filename;
        a.textContent = f.filename;
        a.draggable = true;
        a.addEventListener("dragstart", function (e) {
          try {
            var abs = location.origin + f.url;
            e.dataTransfer.setData("DownloadURL", f.mime + ":" + f.filename + ":" + abs);
            e.dataTransfer.setData("text/uri-list", abs);
            e.dataTransfer.setData("text/plain", f.filename);
          } catch (err) { /* drag is a convenience */ }
        });
        li.appendChild(a);
        ul.appendChild(li);
      });
    });
  }

  function demoStrokes(withShapes) {
    var d = st.emptyDoc({ id: "skb-demo", title: "Demo", paper: "dots" });
    d.strokes = [
      st.cleanStroke({ nib: 2, points: box(80, 70, 260, 160) }),
      st.cleanStroke({ nib: 2, points: arrow(80, 280, 260, 280) }),
      st.cleanStroke({ nib: 3, weight: "ink", points: wave(80, 360, 280, 6) }),
      st.cleanStroke({ nib: 1, weight: "faint", points: [[90, 410, 0.5], [200, 414, 0.5], [300, 408, 0.5]] })
    ];
    if (withShapes !== false && sh) {
      d.shapes = [
        sh.cleanShape({ type: "line", a: [80, 455], b: [340, 455], nib: 2, weight: "ink" }),
        sh.cleanShape({ type: "box", corners: sh.rectFromDrag([80, 480], [210, 590], false), nib: 2, weight: "ink", filled: true }),
        sh.cleanShape({ id: "sh-skew", type: "box", corners: [[230, 500], [360, 470], [380, 600], [240, 610]], nib: 2, weight: "ink" }),
        sh.cleanShape({ type: "ellipse", corners: sh.rectFromDrag([80, 620], [220, 740], false), nib: 2, weight: "ink" }),
        sh.cleanShape({ type: "fill", weight: "accent", points: blobPts(310, 680, 48, 36, 28) })
      ].filter(Boolean);
    }
    return d;
  }
  function blobPts(cx, cy, rx, ry, n) {
    var pts = [], i, t;
    for (i = 0; i < n; i++) {
      t = i / n * Math.PI * 2;
      pts.push([cx + Math.cos(t) * rx, cy + Math.sin(t) * ry]);
    }
    return pts;
  }
  function box(x, y, w, h) {
    return [
      [x, y, 0.5], [x + w, y, 0.55], [x + w, y + h, 0.5],
      [x, y + h, 0.55], [x, y, 0.5], [x + 1, y + 1, 0.4]
    ];
  }
  function arrow(x1, y1, x2, y2) {
    var pts = [];
    var i, t;
    for (i = 0; i <= 12; i++) {
      t = i / 12;
      pts.push([x1 + (x2 - x1) * t, y1 + (y2 - y1) * t, 0.45 + 0.2 * Math.sin(t * Math.PI)]);
    }
    pts.push([x2 - 22, y2 - 16, 0.6], [x2, y2, 0.7], [x2 - 22, y2 + 16, 0.6]);
    return pts;
  }
  function wave(x, y, w, n) {
    var pts = [], i, t;
    for (i = 0; i <= 40; i++) {
      t = i / 40;
      pts.push([x + w * t, y + Math.sin(t * n * Math.PI * 2) * 18, 0.4 + 0.3 * (1 - Math.abs(t - 0.5))]);
    }
    return pts;
  }

  function bootDemo() {
    var q = qs();
    forcedTheme = q.get("theme") || q.get("skin") || "elle.phx";
    applyTheme();
    adoptDoc(demoStrokes(q.get("shapes") !== "0"));
    var skew = (state.doc.shapes || []).filter(function (s) { return s.id === "sh-skew"; })[0];
    if (skew && q.get("handles") !== "0") state.selected = skew.id;
    view = { x: 48, y: 18, scale: 0.95 };
    paint();
    setStatus("Demo");
    document.documentElement.setAttribute("data-dsc-skin", theme.code || forcedTheme);
  }

  function readRecoveryEntries() {
    var entries = [];
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var key = localStorage.key(i);
        if (!key || key.indexOf(RECOVERY_PREFIX) !== 0) continue;
        try {
          var entry = JSON.parse(localStorage.getItem(key) || "");
          if (entry && entry.doc && entry.doc.id && entry.client !== saveClient) {
            entry.key = key;
            entries.push(entry);
          }
        } catch (err) {}
      }
    } catch (err) {}
    entries.sort(function (a, b) { return (a.time || 0) - (b.time || 0); });
    return entries;
  }

  function recoverDrawings() {
    var entries = readRecoveryEntries();
    if (!entries.length) return Promise.resolve();

    function removeIfSame(entry) {
      try {
        var raw = JSON.parse(localStorage.getItem(entry.key) || "null");
        if (raw && raw.token === entry.token && raw.time === entry.time) localStorage.removeItem(entry.key);
      } catch (err) {}
    }

    function preserveCopy(entry) {
      var doc = copyDoc(entry.doc);
      var title = String(doc.title || "Untitled").slice(0, 68) + " (recovered)";
      return api("POST", "/api/sketches", { title: title, paper: doc.paper || "plain" }).then(function (created) {
        if (!created || !created.ok || !created.sketch) throw new Error("Could not recover drawing");
        doc.id = created.sketch.id;
        doc.title = title;
        return api("PUT", "/api/sketches/" + encodeURIComponent(doc.id), doc);
      }).then(function (res) {
        if (!res || !res.ok) throw new Error("Could not recover drawing");
        removeIfSame(entry);
        setStatus("Recovered unsaved drawing as a separate page.");
      });
    }

    function restore(entry) {
      var id = entry.doc.id;
      return api("GET", "/api/sketches/" + encodeURIComponent(id)).then(function (current) {
        if (!current || !current.ok || !current.sketch) {
          // Do not recreate a sketch that was deliberately deleted.
          var listed = state.list.some(function (row) { return row.id === id; });
          if (!listed && current && current.error === "not found") {
            removeIfSame(entry);
            return;
          }
          throw new Error("Could not recover drawing");
        }
        var body = Object.assign({}, entry.doc, {
          _skbWrite: nextWrite(),
          _skbRecovery: { token: entry.token, allowed: entry.allowed || [] },
          _skbPrevious: { client: entry.client, seq: entry.seq || 0 }
        });
        return api("PUT", "/api/sketches/" + encodeURIComponent(id), body).then(function (res) {
          if (res && res.ok) {
            removeIfSame(entry);
            return;
          }
          if (res && res.conflict) return preserveCopy(entry);
          throw new Error("Could not recover drawing");
        });
      }).catch(function () {
        failedRecovery.set(id, entry);
      });
    }

    var locks = Promise.resolve(null);
    try {
      if (navigator.locks && navigator.locks.query) locks = navigator.locks.query().catch(function () { return null; });
    } catch (err) {}
    return locks.then(function (info) {
      var held = new Set();
      if (info && info.held) info.held.forEach(function (lock) { held.add(lock.name); });
      var chain = Promise.resolve();
      entries.forEach(function (entry) {
        if (!entry.closed) {
          if (held.has("cc.skb.recovery." + entry.client)) return;
          // Without lock information, only restore copies left by a page that unloaded.
          if (!info) return;
        }
        chain = chain.then(function () { return restore(entry); });
      });
      return chain.then(refreshList);
    });
  }

  function boot() {
    var q = qs();
    if (q.get("demo") === "1") {
      bootDemo();
      resizeCanvas();
      return;
    }
    applyTheme();
    resizeCanvas();
    waitMindset(800).then(function () {
      mindsetApplied = !!mindset;
      return refreshList();
    }).then(recoverDrawings).then(function () {
      var place = readPlace();
      if (place && place.id && state.list.some(function (s) { return s.id === place.id; })) {
        return openSketch(place.id, true);
      }
      if (state.list.length) return openSketch(state.list[0].id, true);
      return newSketch();
    }).then(function () {
      var place = readPlace();
      if (place && place.nib) setNib(place.nib);
      if (place && place.tool) setTool(place.tool);
      syncToolButtons();
    });
  }

  window.addEventListener("resize", resizeCanvas);
  function drawingDelta(base, current) {
    var fields = {};
    var arrays = {};
    Object.keys(current).forEach(function (name) {
      if (["id", "created", "modified", "strokes", "shapes", "layers"].indexOf(name) >= 0) return;
      if (JSON.stringify(current[name]) !== JSON.stringify(base[name])) fields[name] = current[name];
    });
    ["strokes", "shapes", "layers"].forEach(function (name) {
      if (!Array.isArray(current[name])) return;
      if (!Array.isArray(base[name])) {
        fields[name] = current[name];
        return;
      }
      var a = base[name].map(function (item) { return JSON.stringify(item); });
      var b = current[name].map(function (item) { return JSON.stringify(item); });
      var start = 0, suffix = 0;
      while (start < a.length && start < b.length && a[start] === b[start]) start++;
      if (start === a.length && start === b.length) return;
      while (suffix < a.length - start && suffix < b.length - start &&
             a[a.length - 1 - suffix] === b[b.length - 1 - suffix]) suffix++;
      arrays[name] = {
        length: a.length,
        start: start,
        count: a.length - start - suffix,
        items: current[name].slice(start, current[name].length - suffix)
      };
    });
    return { set: fields, arrays: arrays };
  }

  function byteSize(body) { return new Blob([body]).size; }

  function flushOnUnload() {
    if (discardedOnExit) return;
    unloaded = true;
    saveTracks.forEach(function (t) {
      if (t.doc) storeRecovery(t.doc);
    });
    if (!hasUnsavedWork() || !state.doc || !state.doc.id) return;
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = 0; }
    var key = state.doc.id + ":" + saveRevision;
    if (unloadSent === key) return;
    unloadSent = key;
    var doc = state.doc;
    var path = "/api/sketches/" + encodeURIComponent(doc.id);
    var t = track(doc.id);
    try {
      var meta = nextWrite(t.token || "");
      if (!t.token) {
        t.token = meta.token;
      }
      t.doc = doc;
      storeRecovery(doc);
      var current = copyDoc(doc);
      var body = JSON.stringify(Object.assign({}, current, { _skbWrite: meta }));
      // The desk prefixes fetch and XMLHttpRequest on LAN. Keepalive requests have a 64 KB limit.
      if (byteSize(body) > 60000) {
        var choices = [];
        var bases = possibleBases(t).reverse();
        body = "";
        for (var i = 0; i < bases.length; i++) {
          if (!bases[i].token) continue;
          var delta = drawingDelta(bases[i].doc, current);
          delta.base = bases[i].token;
          var trial = choices.concat([delta]);
          var encoded = JSON.stringify({ _skbWrite: meta, _skbDelta: trial });
          if (byteSize(encoded) <= 32000) {
            choices = trial;
            body = encoded;
          }
        }
      }
      // The synchronous browser copy restores anything too large for one unload request.
      if (!body) return;
      fetch(path, {
        method: "PUT",
        headers: { "Accept": "application/json", "Content-Type": "application/json" },
        body: body,
        keepalive: true
      }).catch(function () { unloadSent = ""; });
    } catch (err) { unloadSent = ""; /* The browser recovery copy is restored on the next open. */ }
  }
  window.addEventListener("pagehide", flushOnUnload);
  window.addEventListener("pageshow", function (e) {
    unloadSent = "";
    if (e && e.persisted) {
      unloaded = false;
      recoveryLockHeld = false;
      saveTracks.forEach(function (t) { if (t.doc) storeRecovery(t.doc); });
      if (state.dirty && !saveTimer) saveTimer = setTimeout(saveNow, 0);
    }
  });
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "hidden" && state.dirty && saveTimer) saveNow();
  });

  $("stabilize").value = String(Math.round(state.stabilize * 100));
  boot();

  /* ===================== RW_LUX 20261227 · drawing app chrome ===================== */
  var SWATCHES = [
    { name: "Graphite", color: "#2b2a28" },
    { name: "Rose", color: "#c4606e" },
    { name: "Brass", color: "#c9a566" },
    { name: "Teal", color: "#2f9aa1" },
    { name: "Blue", color: "#4f74d9" },
    { name: "Green", color: "#4f9a5a" },
    { name: "Violet", color: "#8a6bd1" },
    { name: "Cream", color: "#f3ead5" }
  ];
  var railShut = false;

  function syncBrushBar() {
    var size = currentSize();
    var bs = $("brushSize");
    if (bs && document.activeElement !== bs) bs.value = String(size);
    if ($("brushSizeOut")) $("brushSizeOut").textContent = String(Math.round(size * 10) / 10);
    var op = Math.round((state.opacity == null ? 1 : state.opacity) * 100);
    var bb = $("brushBlur");
    if (bb) bb.value = String(state.blur || 0);
    if ($("brushBlurOut")) $("brushBlurOut").textContent = String(Math.round((state.blur || 0) * 10) / 10);
    if ($("brushOpacity")) $("brushOpacity").value = String(op);
    if ($("brushOpacityOut")) $("brushOpacityOut").textContent = op + "%";
    var themeOn = !state.color && !state.faint && !state.accent;
    $("swatchTheme").classList.toggle("on", themeOn);
    $("swatchTheme").setAttribute("aria-pressed", themeOn ? "true" : "false");
    document.querySelectorAll("#swatches .swatch").forEach(function (b) {
      b.classList.toggle("on", !!state.color && b.dataset.color === state.color);
    });
    syncClr();
    $("customColor").closest(".custom-color").classList.toggle("on", !!state.color && !SWATCHES.some(function (s) { return s.color === state.color; }));
    var zl = $("btnZoomReset");
    if (zl) zl.textContent = Math.round(view.scale * 100) + "%";
    var pt = $("pageTitle");
    if (pt) pt.textContent = (state.doc && state.doc.title) || "Untitled";
  }

  function buildSwatches() {
    var box = $("swatches");
    box.textContent = "";
    SWATCHES.forEach(function (s) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "swatch";
      b.dataset.color = s.color;
      b.style.setProperty("--sw", s.color);
      b.setAttribute("data-tip", s.name);
      b.setAttribute("aria-label", s.name);
      b.addEventListener("click", function () { setColor(s.color); });
      box.appendChild(b);
    });
  }

  function setColor(c) {
    state.color = st.cleanColor(c) || "";
    if (state.color) { state.faint = false; state.accent = false; }
    if (state.tool === "dropper") setTool(state.brush || "pen");
    syncToolButtons();
  }

  $("swatchTheme").addEventListener("click", function () {
    state.color = "";
    state.faint = false;
    state.accent = false;
    syncToolButtons();
  });
  $("btnFaint").addEventListener("click", function () { state.color = ""; syncToolButtons(); });
  $("btnAccent").addEventListener("click", function () { state.color = ""; syncToolButtons(); });
  $("customColor").addEventListener("input", function () { setColor($("customColor").value); });

  /* ---------- clrCAT catalogs (read-only) ---------- */
  var clrData = null, clrStamp = "", clrLoading = false, clrAgain = false;
  var clrAlphaApplied = false;

  function syncClr() {
    document.querySelectorAll("#clrCatalogs .clr-swatch").forEach(function (b) {
      var on = !!state.color && b.dataset.color.slice(0, 7) === state.color;
      b.classList.toggle("on", on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
    });
    if (state.color) $("clrFree").value = state.color;
  }

  function renderClr() {
    var d = clrData || {};
    var stamp = JSON.stringify(d);
    if (stamp === clrStamp) return;
    clrStamp = stamp;
    $("clrHint").hidden = !(d.installed === false);
    var msg = d.message || (d.installed === false ? "Get clrCAT from the Store" : "");
    $("clrMessage").textContent = msg;
    $("clrMessage").hidden = !msg;
    var box = $("clrCatalogs");
    var focused = document.activeElement && box.contains(document.activeElement) ? document.activeElement.dataset.key : "";
    box.textContent = "";
    (d.catalogs || []).forEach(function (cat, ci) {
      var row = document.createElement("div");
      row.className = "clr-catalog";
      var h = document.createElement("h3");
      h.textContent = cat.name;
      row.appendChild(h);
      var list = document.createElement("div");
      list.className = "clr-swatches";
      if (!cat.colors.length) {
        var empty = document.createElement("span");
        empty.className = "clr-empty";
        empty.textContent = cat.id === "filed" ? "No colors filed yet." : "No colors in this catalog.";
        list.appendChild(empty);
      }
      cat.colors.forEach(function (c, i) {
        var base = st.cleanColor(c.hex.slice(0, 7));
        if (!base) return;
        var b = document.createElement("button");
        var alpha = c.hex.length === 9 ? parseInt(c.hex.slice(7), 16) : 255;
        var label = c.name + " · " + c.hex.toUpperCase();
        b.type = "button";
        b.className = "clr-swatch";
        b.dataset.color = alpha === 255 ? base : c.hex;
        b.dataset.key = ci + ":" + i;
        b.style.setProperty("--sw", c.hex);
        b.setAttribute("data-tip", label);
        b.setAttribute("aria-label", label);
        b.addEventListener("click", function () {
          setColor(base);
          if (alpha !== 255) {
            state.opacity = Math.max(0.05, Math.min(1, alpha / 255));
          } else if (clrAlphaApplied) {
            state.opacity = null;
          }
          clrAlphaApplied = alpha !== 255;
          $("customColor").value = base;
          syncBrushBar();
        });
        list.appendChild(b);
      });
      row.appendChild(list);
      box.appendChild(row);
    });
    syncClr();
    if (focused) {
      box.querySelectorAll(".clr-swatch").forEach(function (b) {
        if (b.dataset.key === focused) b.focus({ preventScroll: true });
      });
    }
  }

  function loadClr() {
    if (clrLoading) { clrAgain = true; return; }
    clrLoading = true;
    fetch("/api/clrcat", { cache: "no-store" })
      .then(function (r) { if (!r.ok) throw new Error("clrCAT"); return r.json(); })
      .then(function (d) { clrData = d; renderClr(); })
      .catch(function () {
        clrData = { installed: clrData ? clrData.installed : true, catalogs: [],
                    message: "clrCAT's colors can't be read right now." };
        renderClr();
      })
      .then(function () {
        clrLoading = false;
        if (clrAgain) { clrAgain = false; loadClr(); }
      });
  }

  function setClrOpen(open) {
    $("clrHint").classList.toggle("clr-hint-open", open);
    $("clrPanel").hidden = !open;
    $("btnClr").setAttribute("aria-expanded", open ? "true" : "false");
    $("clrToggleSign").textContent = open ? "−" : "+";
    if (open) loadClr();
  }

  $("btnClr").addEventListener("click", function () { setClrOpen($("clrPanel").hidden); });
  $("clrFree").addEventListener("input", function () {
    setColor($("clrFree").value);
    $("customColor").value = $("clrFree").value;
  });
  $("brushOpacity").addEventListener("input", function () { clrAlphaApplied = false; });
  window.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && !$("clrPanel").hidden && !document.querySelector("dialog[open]")) {
      if (!$("rwMenu").hidden) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      setClrOpen(false);
      $("btnClr").focus({ preventScroll: true });
    }
  }, true);
  // Let keyboard users activate these controls with Enter; the canvas also listens for Enter.
  ["btnClr", "clrPanel"].forEach(function (id) {
    $(id).addEventListener("keydown", function (e) {
      if (e.key === "Enter" && (e.target.tagName === "BUTTON")) {
        e.preventDefault();
        e.stopPropagation();
        e.target.click();
      }
    });
  });
  window.addEventListener("focus", loadClr);
  document.addEventListener("visibilitychange", function () { if (!document.hidden) loadClr(); });
  setInterval(function () {
    if (!document.hidden && (!$("clrPanel").hidden || (clrData && clrData.installed === false))) loadClr();
  }, 2000);
  loadClr();

  function pickColorAt(clientX, clientY) {
    try {
      var dpr = window.devicePixelRatio || 1;
      var r = canvas.getBoundingClientRect();
      var x = Math.round((clientX - r.left) * dpr), y = Math.round((clientY - r.top) * dpr);
      var px = ctx.getImageData(x, y, 1, 1).data;
      var hex = "#" + [px[0], px[1], px[2]].map(function (v) { return ("0" + v.toString(16)).slice(-2); }).join("");
      setColor(hex);
      RW.toast("Picked " + hex.toUpperCase());
    } catch (err) {
      RW.toast("Couldn't pick a color there", "error");
    }
  }

  /* ---------- zoom ---------- */
  function zoomStep(f) {
    var r = canvas.getBoundingClientRect();
    zoomAt(r.left + r.width / 2, r.top + r.height / 2, view.scale * f);
    syncBrushBar();
  }
  function resetZoom() {
    view = { x: 0, y: 0, scale: 1 };
    paint();
    syncBrushBar();
  }
  $("btnZoomIn").addEventListener("click", function () { zoomStep(1.2); });
  $("btnZoomOut").addEventListener("click", function () { zoomStep(1 / 1.2); });
  $("btnZoomReset").addEventListener("click", resetZoom);
  wrap.addEventListener("wheel", function () { setTimeout(syncBrushBar, 0); }, { passive: true });

  /* ---------- rail ---------- */
  function setRail(shut) {
    railShut = !!shut;
    $("app").classList.toggle("is-rail-shut", railShut);
    $("railShut").setAttribute("aria-expanded", railShut ? "false" : "true");
    RW.setTip($("railShut"), railShut ? "Show sketches" : "Hide sketches");
    $("railOpen").hidden = true;
    $("railOpen").setAttribute("aria-expanded", railShut ? "false" : "true");
    try { localStorage.setItem("cc.skb.rail", railShut ? "shut" : "open"); } catch (err) {}
    resizeCanvas();
  }
  function toggleRail() { setRail(!railShut); }
  $("railShut").addEventListener("click", toggleRail);
  $("railOpen").addEventListener("click", toggleRail);
  try { if (localStorage.getItem("cc.skb.rail") === "shut") setRail(true); } catch (err) {}

  /* ---------- layers ---------- */
  function layers() { return st.layersOf(state.doc); }
  function ensureLayers() {
    if (!Array.isArray(state.doc.layers) || !state.doc.layers.length) return null;
    return state.doc.layers;
  }
  function activeLayer() {
    var ls = layers();
    if (!ls.some(function (l) { return l.id === state.layer; })) state.layer = ls[ls.length - 1].id;
    return state.layer;
  }
  var EYE = '<svg class="rw-ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.8 12S6.2 5.8 12 5.8 21.2 12 21.2 12 17.8 18.2 12 18.2 2.8 12 2.8 12Z"/><circle cx="12" cy="12" r="2.8"/></svg>';
  var EYE_OFF = '<svg class="rw-ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9.8 6.1A9 9 0 0 1 12 5.8c5.8 0 9.2 6.2 9.2 6.2a16 16 0 0 1-2.6 3.3M6.4 7.4C4.1 9 2.8 12 2.8 12s3.4 6.2 9.2 6.2a9 9 0 0 0 4.6-1.3"/><path d="m4 4 16 16"/></svg>';

  function renderLayers() {
    var ul = $("layerList");
    if (!ul) return;
    var ls = layers();
    var act = activeLayer();
    ul.textContent = "";
    ls.slice().reverse().forEach(function (l) {
      var li = document.createElement("li");
      li.dataset.id = l.id;
      if (l.id === act) li.className = "on";
      if (l.visible === false) li.classList.add("is-hidden");
      var name = document.createElement("span");
      name.className = "layer-name";
      name.textContent = l.name;
      var eye = document.createElement("button");
      eye.type = "button";
      eye.className = "layer-eye";
      eye.dataset.eye = l.id;
      eye.innerHTML = l.visible === false ? EYE_OFF : EYE;
      eye.setAttribute("data-tip", l.visible === false ? "Show layer" : "Hide layer");
      eye.setAttribute("aria-label", (l.visible === false ? "Show " : "Hide ") + l.name);
      eye.setAttribute("aria-pressed", l.visible === false ? "false" : "true");
      li.appendChild(name);
      li.appendChild(eye);
      ul.appendChild(li);
    });
  }
  function writeLayers(ls) {
    state.doc.layers = ls;
  }
  function addLayer() {
    var ls = layers().map(function (l) { return { id: l.id, name: l.name, visible: l.visible }; });
    var n = ls.length + 1;
    var id = "ly-" + Date.now().toString(16).slice(-6) + Math.random().toString(16).slice(2, 5);
    ls.push({ id: id, name: "Layer " + n, visible: true });
    writeLayers(ls);
    state.layer = id;
    hist.push(state.doc);
    renderLayers();
    scheduleSave();
    RW.toast("Added Layer " + n, "success");
  }
  function toggleLayerVisible(id) {
    var ls = layers().map(function (l) { return { id: l.id, name: l.name, visible: l.visible }; });
    ls.forEach(function (l) { if (l.id === id) l.visible = l.visible === false; });
    writeLayers(ls);
    hist.push(state.doc);
    renderLayers();
    paint();
    scheduleSave();
  }
  function layerHasContent(id) {
    return (state.doc.strokes || []).some(function (s) { return st.layerOf(s) === id; }) ||
      (state.doc.shapes || []).some(function (s) { return st.layerOf(s) === id; });
  }
  function deleteLayer(id) {
    var ls = layers();
    if (ls.length < 2) return;
    var run = function () {
      var keep = ls.filter(function (l) { return l.id !== id; });
      state.doc.strokes = (state.doc.strokes || []).filter(function (s) { return st.layerOf(s) !== id; });
      state.doc.shapes = (state.doc.shapes || []).filter(function (s) { return st.layerOf(s) !== id; });
      writeLayers(keep);
      if (state.layer === id) state.layer = keep[keep.length - 1].id;
      hist.push(state.doc);
      renderLayers();
      paint();
      scheduleSave();
    };
    if (!layerHasContent(id)) { run(); return; }
    pendingConfirm = { kind: "layer", run: run };
    $("confirmTitle").textContent = "Delete this layer?";
    $("confirmNote").textContent = "Everything drawn on this layer will be removed. You can still undo afterwards.";
    $("confirmOk").textContent = "Delete";
    $("confirmDlg").showModal();
  }
  function mergeLayerDown(id) {
    var ls = layers();
    var idx = ls.findIndex(function (l) { return l.id === id; });
    if (idx <= 0) return;
    var below = ls[idx - 1].id;
    function relayer(item) {
      if (st.layerOf(item) !== id) return;
      if (below === "base") delete item.layer; else item.layer = below;
    }
    (state.doc.strokes || []).forEach(relayer);
    (state.doc.shapes || []).forEach(relayer);
    writeLayers(ls.filter(function (l) { return l.id !== id; }));
    if (state.layer === id) state.layer = below;
    hist.push(state.doc);
    renderLayers();
    paint();
    scheduleSave();
  }
  function askLayerName(id) {
    var l = layers().filter(function (x) { return x.id === id; })[0];
    if (!l) return;
    var dlg = $("nameDlg");
    dlg.dataset.mode = "layer";
    dlg.dataset.id = id;
    $("nameDlgTitle").textContent = "Rename layer";
    $("nameOk").textContent = "Save";
    $("nameHint").hidden = true;
    $("nameInput").value = l.name;
    dlg.showModal();
    $("nameInput").focus();
    $("nameInput").select();
  }
  $("btnAddLayer").addEventListener("click", addLayer);
  $("layerList").addEventListener("click", function (e) {
    var eye = e.target.closest("[data-eye]");
    if (eye) { toggleLayerVisible(eye.dataset.eye); return; }
    var li = e.target.closest("li");
    if (!li) return;
    state.layer = li.dataset.id;
    renderLayers();
  });
  $("layerList").addEventListener("dblclick", function (e) {
    var li = e.target.closest("li");
    if (li && !e.target.closest("[data-eye]")) askLayerName(li.dataset.id);
  });
  // Layer rename rides the same name dialog.
  $("nameForm").addEventListener("submit", function (e) {
    if ($("nameDlg").dataset.mode !== "layer") return;
    e.preventDefault();
    e.stopImmediatePropagation();
    var id = $("nameDlg").dataset.id;
    var name = $("nameInput").value.trim() || "Layer";
    $("nameDlg").close();
    writeLayers(layers().map(function (l) { return { id: l.id, name: l.id === id ? name.slice(0, 40) : l.name, visible: l.visible }; }));
    hist.push(state.doc);
    renderLayers();
    scheduleSave();
  }, true);
  // Layer delete confirmation rides the confirm dialog.
  $("confirmForm").addEventListener("submit", function (e) {
    if (!pendingConfirm || pendingConfirm.kind !== "layer") return;
    e.preventDefault();
    e.stopImmediatePropagation();
    var run = pendingConfirm.run;
    pendingConfirm = null;
    $("confirmDlg").close();
    run();
  }, true);

  // New strokes and shapes land on the active layer; the eraser only touches the active layer.
  var _commitStroke = commitStroke;
  commitStroke = function (stroke) {
    if (stroke && stroke.tool === "eraser") {
      var act = activeLayer();
      var all = state.doc.strokes || [];
      var mine = all.filter(function (s) { return st.layerOf(s) === act; });
      var rest = all.filter(function (s) { return st.layerOf(s) !== act; });
      var keptShapes = (state.doc.shapes || []).filter(function (s) { return st.layerOf(s) !== act; });
      var myShapes = (state.doc.shapes || []).filter(function (s) { return st.layerOf(s) === act; });
      state.doc.strokes = mine;
      state.doc.shapes = myShapes;
      state.doc.strokes = rest.concat(st.applyEraser(mine, stroke, true));
      eraseShapesAlong(stroke);
      state.doc.shapes = keptShapes.concat(state.doc.shapes || []);
      state.doc.modified = st.nowIso();
      hist.push(state.doc);
      paint();
      scheduleSave();
      syncToolButtons();
      return;
    }
    _commitStroke(stroke);
  };

  /* ---------- menus ---------- */
  var menuEl = $("rwMenu");
  var menuOwner = null;
  var menuHome = menuEl.parentNode;
  function closeMenu() {
    if (menuEl.hidden) return;
    menuEl.hidden = true;
    if (menuEl.parentNode !== menuHome) menuHome.appendChild(menuEl);
    if (menuOwner) menuOwner.setAttribute("aria-expanded", "false");
    menuOwner = null;
  }
  function openMenu(items, x, y, owner, kind) {
    if (owner && menuOwner === owner && !menuEl.hidden) { closeMenu(); return; }
    closeMenu();
    menuEl.textContent = "";
    items.forEach(function (it) {
      if (!it) return;
      if (it.sep) {
        if (!menuEl.children.length || menuEl.lastElementChild.classList.contains("rw-menu-sep")) return;
        var sep = document.createElement("div");
        sep.className = "rw-menu-sep";
        menuEl.appendChild(sep);
        return;
      }
      if (it.head) {
        var h = document.createElement("div");
        h.className = "rw-menu-head";
        h.textContent = it.head;
        menuEl.appendChild(h);
        return;
      }
      var b = document.createElement("button");
      b.type = "button";
      b.setAttribute("role", "menuitem");
      if (it.danger) b.className = "is-danger";
      if (it.icon) b.appendChild(RW.icon(it.icon));
      var lab = document.createElement("span");
      lab.className = "rw-menu-label";
      lab.textContent = it.label;
      b.appendChild(lab);
      if (it.key) {
        var k = document.createElement("span");
        k.className = "rw-menu-key";
        k.textContent = it.key;
        b.appendChild(k);
      }
      b.addEventListener("click", function () { closeMenu(); it.run(); });
      menuEl.appendChild(b);
    });
    while (menuEl.lastElementChild && menuEl.lastElementChild.classList.contains("rw-menu-sep")) menuEl.lastElementChild.remove();
    // A modal dialog makes everything outside it inert and sits in the top layer.
    var container = kind === "export" ? $("exportDlg") : menuHome;
    if (menuEl.parentNode !== container) container.appendChild(menuEl);
    menuEl.hidden = false;
    var r = menuEl.getBoundingClientRect();
    var left = Math.max(6, Math.min(x, window.innerWidth - r.width - 6));
    var top = Math.max(6, Math.min(y, window.innerHeight - r.height - 6));
    if (kind === "layer") {
      // Layers sit low in the rail: open upward and rightward into the clear canvas,
      // never over the floating brush bar or the "+ New sketch" button.
      var shelf = $("shelf").getBoundingClientRect();
      left = Math.max(6, Math.min(shelf.right + 6, window.innerWidth - r.width - 6));
      top = y - r.height;
      var block = [];
      ["brushBar", "btnNew"].forEach(function (id) { var el = $(id); if (el && el.offsetParent !== null) block.push(el.getBoundingClientRect()); });
      function hits(tp) { return block.some(function (b) { return left < b.right + 4 && left + r.width > b.left - 4 && tp < b.bottom + 4 && tp + r.height > b.top - 4; }); }
      if (top < 6 || hits(top)) top = y + 4;
      var guard = 0;
      while (hits(top) && top > 6 && guard++ < 200) top -= 4;
      top = Math.max(6, Math.min(top, window.innerHeight - r.height - 6));
    }
    menuEl.style.left = left + "px";
    menuEl.style.top = top + "px";
    menuOwner = owner || null;
    if (owner) owner.setAttribute("aria-expanded", "true");
    var first = menuEl.querySelector("button");
    if (first && owner) first.focus();
  }
  document.addEventListener("pointerdown", function (e) {
    if (!menuEl.hidden && !menuEl.contains(e.target) && !(menuOwner && menuOwner.contains(e.target))) closeMenu();
  }, true);
  window.addEventListener("blur", closeMenu);
  window.addEventListener("resize", closeMenu);

  function historyItems() {
    return [
      hist.canUndo() ? { label: "Undo", icon: "undo", key: "Ctrl+Z", run: undo } : null,
      hist.canRedo() ? { label: "Redo", icon: "redo", key: "Ctrl+Shift+Z", run: redo } : null
    ];
  }
  function pageEmpty() {
    return !(state.doc.strokes || []).length && !(state.doc.shapes || []).length;
  }

  $("btnMore").addEventListener("click", function () {
    var r = $("btnMore").getBoundingClientRect();
    openMenu([
      { label: "Rename sketch", icon: "rename", key: "F2", run: function () { promptRename(state.doc.id); } },
      { label: "Duplicate sketch", icon: "copy", run: function () { duplicateSketch(state.doc.id); } },
      { sep: true },
      { label: "Paper: " + paperLabel(state.doc.paper), icon: "paper", key: "G", run: cyclePaper },
      { label: "Reset zoom", icon: "search", key: "0", run: resetZoom },
      { sep: true },
      { label: "Keyboard shortcuts", icon: "keyboard", key: "?", run: toggleKeys },
      pageEmpty() ? null : { sep: true },
      pageEmpty() ? null : { label: "Clear page", icon: "trash", danger: true, run: confirmClear }
    ], r.right - 210, r.bottom + 6, $("btnMore"));
  });

  document.addEventListener("contextmenu", function (e) {
    var t = e.target;
    if (t.closest && t.closest("input, textarea, [contenteditable]")) return; // keep the shared spelling / edit menu
    var row = t.closest && t.closest("#sketchList li");
    var layer = t.closest && t.closest("#layerList li");
    e.preventDefault();
    var exported = t.closest && t.closest("#exportList li");
    if (exported) {
      var link = exported.querySelector("a[href]");
      if (!link || !link.getAttribute("href")) { closeMenu(); return; }
      var filename = link.getAttribute("download") || link.textContent || "";
      var clipboard = navigator.clipboard;
      openMenu([
        { label: "Download", icon: "export", run: function () { link.click(); } },
        /\.png$/i.test(filename) && clipboard && clipboard.write && window.ClipboardItem ? {
          label: "Copy PNG", icon: "image", run: function () {
            try {
              var blob = fetch(link.href).then(function (res) {
                if (!res.ok) throw new Error("Could not read export");
                return res.blob();
              }).then(function (data) { return new Blob([data], { type: "image/png" }); });
              clipboard.write([new ClipboardItem({ "image/png": blob })]).then(function () {
                setStatus("Copied PNG");
              }).catch(function () { setStatus("Copy failed"); });
            } catch (err) { setStatus("Copy failed"); }
          }
        } : null,
        filename && clipboard && clipboard.writeText ? {
          label: "Copy name", icon: "copy", run: function () {
            clipboard.writeText(filename).then(function () {
              setStatus("Copied name");
            }).catch(function () { setStatus("Copy failed"); });
          }
        } : null
      ], e.clientX, e.clientY, null, "export");
      return;
    }
    if (row) {
      var id = row.dataset.id;
      openMenu([
        { label: "Open", icon: "open", run: function () { if (id !== state.doc.id) openSketch(id); } },
        { label: "Rename", icon: "rename", key: "F2", run: function () { promptRename(id); } },
        { label: "Duplicate", icon: "copy", run: function () { duplicateSketch(id); } },
        { sep: true },
        { label: "Delete", icon: "trash", danger: true, run: function () { confirmDelete(id); } }
      ].filter(function (it) { return !(it.label === "Open" && id === state.doc.id); }), e.clientX, e.clientY);
      return;
    }
    if (layer) {
      var lid = layer.dataset.id;
      var ls = layers();
      var l = ls.filter(function (x) { return x.id === lid; })[0];
      var idx = ls.findIndex(function (x) { return x.id === lid; });
      state.layer = lid;
      renderLayers();
      openMenu([
        { label: "Rename layer", icon: "rename", run: function () { askLayerName(lid); } },
        { label: l && l.visible === false ? "Show layer" : "Hide layer", icon: l && l.visible === false ? "eye" : "eye-off", run: function () { toggleLayerVisible(lid); } },
        idx > 0 ? { label: "Merge down", icon: "layers", run: function () { mergeLayerDown(lid); } } : null,
        ls.length > 1 ? { sep: true } : null,
        ls.length > 1 ? { label: "Delete layer", icon: "trash", danger: true, run: function () { deleteLayer(lid); } } : null
      ], e.clientX, e.clientY, null, "layer");
      return;
    }
    if (t.closest && (t.closest("#paperWrap"))) {
      var items = historyItems();
      if (state.selected) items.push({ label: "Delete selected shape", icon: "trash", key: "Delete", danger: true, run: function () { removeShape(state.selected); } });
      if (items.length) items.push({ sep: true });
      items.push({ label: "Pen", icon: "pen", key: "P", run: function () { setTool("pen"); } });
      items.push({ label: "Eraser", icon: "eraser", key: "E", run: function () { setTool("eraser"); } });
      items.push({ label: "Paper: " + paperLabel(state.doc.paper), icon: "paper", key: "G", run: cyclePaper });
      items.push({ sep: true });
      items.push({ label: "Export…", icon: "export", run: openExport });
      openMenu(items, e.clientX, e.clientY);
      return;
    }
  });

  /* cartridge menu (standalone): Dress-up… is owned by the skin loader on [data-deck-menu]; add Restart */
  $("cartBtn").addEventListener("click", function () {
    if (window.__dsc) return; // the skin loader opens its own Dress-up menu on the cartridge
    var r = $("cartBtn").getBoundingClientRect();
    openMenu([{ label: "Restart ROM", icon: "reset", run: function () { location.reload(); } }], r.left, r.bottom + 6, $("cartBtn"));
  });

  $("exportDlg").addEventListener("close", function () {
    if (menuEl.parentNode === $("exportDlg")) closeMenu();
  });
  $("exportList").addEventListener("scroll", function () {
    if (menuEl.parentNode === $("exportDlg")) closeMenu();
  });

  window.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && !menuEl.hidden) {
      if (menuEl.parentNode === $("exportDlg")) e.preventDefault();
      e.stopPropagation(); closeMenu(); return;
    }
    if (typingTarget(e.target)) return;
    if (e.key === "F2") { e.preventDefault(); promptRename(state.doc.id); }
  }, true);

  /* ---------- shortcut sheet ---------- */
  var KEYS = [
    ["Drawing", [["Pencil", "N"], ["Pen", "P"], ["Marker", "M"], ["Highlighter", "H"], ["Airbrush", "A"], ["Eraser", "E"], ["Eyedropper", "I"]]],
    ["Shapes", [["Line (Shift snaps 15°)", "L"], ["Box (Shift for a square)", "B"], ["Circle", "C or O"], ["Fill", "F"], ["Select and edit", "V"], ["Deselect", "Esc or Enter"], ["Delete selected shape", "Delete"]]],
    ["Brush", [["Thinner / thicker nib", "[ / ]"], ["Softness (blur)", "Soft slider"], ["Smooth strokes", "Smooth slider"]]],
    ["View", [["Pan", "Space-drag or middle-drag"], ["Zoom", "Wheel or pinch"], ["Zoom in / out", "+ / -"], ["Reset zoom", "0"], ["Cycle paper", "G"], ["Show or hide sketches", "Ctrl+\\"]]],
    ["History and files", [["Undo", "Ctrl+Z or Z"], ["Redo", "Ctrl+Shift+Z, Ctrl+Y or Shift+Z"], ["Save now", "Ctrl+S"], ["Rename sketch", "F2"], ["Keyboard shortcuts", "?"]]]
  ];
  function toggleKeys() {
    var dlg = $("keysDlg");
    if (dlg.open) { dlg.close(); return; }
    var g = $("keysGrid");
    g.textContent = "";
    KEYS.forEach(function (sec, si) {
      var col = document.createElement("div");
      col.className = "keys-col";
      g.appendChild(col);
      var h = document.createElement("div");
      h.className = "keys-sec";
      h.textContent = sec[0];
      col.appendChild(h);
      sec[1].forEach(function (row) {
        var a = document.createElement("span");
        a.textContent = row[0];
        var k = document.createElement("kbd");
        k.textContent = row[1];
        col.appendChild(a);
        col.appendChild(k);
      });
    });
    dlg.showModal();
    dlg.scrollTop = 0;
  }
  $("keysClose").addEventListener("click", function () { $("keysDlg").close(); });

  /* refresh chrome after every paint-affecting change */
  var _renderList = renderList;
  renderList = function () {
    _renderList();
    renderLayers();
    syncBrushBar();
  };
  var _paint = paint;
  paint = function () {
    _paint();
    var zl = $("btnZoomReset");
    if (zl) zl.textContent = Math.round(view.scale * 100) + "%";
  };
  buildSwatches();
  renderLayers();
  syncBrushBar();
})();
