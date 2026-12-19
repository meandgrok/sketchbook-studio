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
    selected: null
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

  function setStatus(msg, sticky) {
    var el = $("status");
    if (!el) return;
    el.textContent = msg || "";
    if (statusTimer) clearTimeout(statusTimer);
    if (msg && !sticky) {
      statusTimer = setTimeout(function () { if (el.textContent === msg) el.textContent = ""; }, 2400);
    }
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

  function strokeOpts(isLast) {
    var size = st.nibSize(state.nib);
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

    var strokes = state.doc.strokes || [];
    var i, s;
    for (i = 0; i < strokes.length; i++) {
      s = strokes[i];
      if (!s || s.tool === "eraser") continue;
      drawStroke(s, true, s.weight);
    }
    var shapes = state.doc.shapes || [];
    var i2, g, drawn;
    for (i2 = 0; i2 < shapes.length; i2++) {
      g = shapes[i2];
      if (drag && drag.current && drag.current.id === g.id) g = drag.current;
      if (ex && ex.drawShapeOnCanvas) ex.drawShapeOnCanvas(ctx, g, theme, "themed");
    }
    if (draft) {
      drawn = shapeFromDraft(draft);
      if (drawn && ex && ex.drawShapeOnCanvas) ex.drawShapeOnCanvas(ctx, drawn, theme, "themed");
    }
    if (live && live.points.length) {
      if (live.tool === "eraser") drawEraserCursor(live);
      else drawStroke({ points: live.points, nib: live.nib, tool: "pen", weight: live.weight }, live.ended, live.weight);
    }
    var sel = (drag && drag.current) || selectedShape() || (draft && shapeFromDraft(draft));
    if (sel) drawHandles(sel);
    ctx.restore();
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
    var outline = fh.getStroke(stroke.points || [], Object.assign(strokeOpts(isLast), {
      size: st.nibSize(stroke.nib || state.nib),
      simulatePressure: !strokeHasRealPressure(stroke)
    }));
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
    ctx.globalAlpha = alpha;
    ctx.fillStyle = col;
    if (weight !== "faint" && theme.glow > 0) {
      ctx.shadowColor = col;
      ctx.shadowBlur = theme.glow * Math.max(0.6, view.scale);
    } else {
      ctx.shadowColor = "transparent";
      ctx.shadowBlur = 0;
    }
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.globalAlpha = 1;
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

  function scheduleSave() {
    state.dirty = true;
    setStatus("Saving…", true);
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(saveNow, 800);
  }

  function saveNow() {
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = 0; }
    if (!state.doc || !state.doc.id) return Promise.resolve();
    state.doc.modified = st.nowIso();
    state.saving = true;
    return api("PUT", "/api/sketches/" + encodeURIComponent(state.doc.id), state.doc).then(function (res) {
      state.saving = false;
      if (res && res.ok) {
        state.dirty = false;
        if (res.sketch) {
          state.doc.title = res.sketch.title || state.doc.title;
          state.doc.modified = res.sketch.modified || state.doc.modified;
        }
        setStatus("Saved");
        refreshList();
        writePlace();
      } else setStatus((res && res.error) || "Save failed", true);
    }).catch(function (err) {
      state.saving = false;
      setStatus("Save failed", true);
    });
  }

  function api(method, path, body) {
    var opts = { method: method, headers: { "Accept": "application/json" } };
    if (body !== undefined) {
      opts.headers["Content-Type"] = "application/json";
      opts.body = JSON.stringify(body);
    }
    return fetch(path, opts).then(function (r) {
      return r.json().catch(function () { return { ok: false, error: "bad response" }; });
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
      btns.appendChild(rowBtn("Rename", "rename"));
      btns.appendChild(rowBtn("Copy", "dup"));
      btns.appendChild(rowBtn("Delete", "del"));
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

  function adoptDoc(doc, fromHist) {
    state.doc = st.loadDoc(doc) || st.emptyDoc({ title: "Untitled" });
    if (!fromHist) {
      hist.seed(state.doc);
    }
    state.dirty = false;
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
        adoptDoc(res.sketch);
        setStatus("");
      });
    };
    if (state.dirty) return saveNow().then(go);
    return go();
  }

  // ROSEIMG1 20261125: the page title lives in its own shrinking span inside the mark, so a long name ends in an
  // ellipsis (full name in the tooltip) and never runs under the window buttons; the SKETCHBOOK stamp stays.
  function showCapTitle() {
    var t = (state.doc && state.doc.title) || "SKETCHBOOK";
    $("capTitle").textContent = t;
    $("capMark").title = t;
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
        adoptDoc(res.sketch);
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
          adoptDoc(res.sketch);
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
    commitStroke({
      id: live.id,
      tool: live.tool,
      weight: live.weight,
      nib: live.nib,
      points: live.points
    });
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

  var TOOLS = { pen: 1, eraser: 1, line: 1, box: 1, ellipse: 1, fill: 1, select: 1 };

  function setTool(tool) {
    if (!TOOLS[tool]) tool = "pen";
    state.tool = tool;
    if (state.tool !== "eraser") state.toolBeforeEraser = state.tool;
    Object.keys(TOOLS).forEach(function (t) {
      wrap.classList.toggle("tool-" + t, state.tool === t);
    });
    if (tool !== "select" && tool !== "fill") {
      /* keep the current selection so handles stay available after placing */
    }
    if (tool === "pen" || tool === "eraser" || tool === "fill") {
      /* leave selection; fill clicks a region, pen starts a new stroke on down */
    }
    writePlace();
    syncToolButtons();
    paint();
  }

  function setNib(n) {
    state.nib = st.clampNib(n);
    syncToolButtons();
  }

  function syncToolButtons() {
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
    $("btnUndo").disabled = !hist.canUndo();
    $("btnRedo").disabled = !hist.canRedo();
    $("btnPaper").textContent = paperLabel(state.doc.paper);
  }

  $("btnPen").addEventListener("click", function () { setTool("pen"); });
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
    if (key === "p" || key === "P") setTool("pen");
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
      var c = ex.canvasForDoc(state.doc, theme, opts.style, opts.scale);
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

  function copyPng(opts) {
    var c = ex.canvasForDoc(state.doc, theme, opts.style, opts.scale);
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
    }).then(function () {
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
  window.addEventListener("beforeunload", function () {
    if (state.dirty) {
      try {
        navigator.sendBeacon("/api/sketches/" + encodeURIComponent(state.doc.id),
          new Blob([JSON.stringify(state.doc)], { type: "application/json" }));
      } catch (err) { /* best effort */ }
    }
  });

  $("stabilize").value = String(Math.round(state.stabilize * 100));
  boot();
})();
