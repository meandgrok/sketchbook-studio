/* SKETCHBOOK · cc.skb · paper and ink from the current skin.
 * Strokes stay colorless. Paper/ink come from dsc-load tokens
 * (--dex-paper, --dex-ink, --dex-accent, --dex-mute, --dex-grid).
 * A small map, keyed by skin code or name, adds glow or ink feel.
 * Unknown skins use the tokens as-is.
 */
(function (root) {
  "use strict";

  /**
   * Optional per-skin overrides. Keys may be a skin code (elle.phx)
   * or a skin name (PHOSPHOR_TERMINAL). Values only tweak feel:
   * glow, ink/faint alpha, a dry texture. Colors still come from tokens
   * so phosphor tints (green/red/amber/blue) follow the skin.
   */
  var MAP = {
    "elle.phx": { glow: 10, glowAlpha: 0.55, inkAlpha: 1, faintAlpha: 0.45, paperGrain: 0 },
    "PHOSPHOR_TERMINAL": { alias: "elle.phx" },
    "kronos.det": { glow: 0, inkAlpha: 0.94, faintAlpha: 0.42, paperGrain: 0.04, dry: true },
    "DETECTIVE": { alias: "kronos.det" },
    "edde.arc": { glow: 0, inkAlpha: 0.96, faintAlpha: 0.4, paperGrain: 0.03 },
    "ARCHIVIST": { alias: "edde.arc" },
    "kronos.nbk": { glow: 0, inkAlpha: 0.98, faintAlpha: 0.4, paperGrain: 0.02 },
    "NOTEBOOK": { alias: "kronos.nbk" },
    "elle.www": { glow: 0, inkAlpha: 1, faintAlpha: 0.4, paperGrain: 0 },
    "POCKET_WWW": { alias: "elle.www" },
    "cc.dex": { glow: 0, inkAlpha: 1, faintAlpha: 0.4, paperGrain: 0 },
    "DEX_DARK": { alias: "cc.dex" },
    "cc.dxl": { glow: 0, inkAlpha: 1, faintAlpha: 0.38, paperGrain: 0 },
    "DEX_LIGHT": { alias: "cc.dxl" }
  };

  var FALLBACK = {
    paper: "#12151e",
    ink: "#e4e8f0",
    faint: "#8b93a7",
    accent: "#6a8cff",
    grid: "rgba(106, 140, 255, 0.16)",
    glow: 0,
    glowAlpha: 0,
    inkAlpha: 1,
    faintAlpha: 0.4,
    paperGrain: 0,
    dry: false,
    code: "",
    name: "",
    tint: ""
  };

  function resolveEntry(key) {
    if (!key) return null;
    var k = String(key);
    var seen = {};
    while (k && MAP[k] && !seen[k]) {
      seen[k] = 1;
      if (MAP[k].alias) { k = MAP[k].alias; continue; }
      return MAP[k];
    }
    return MAP[k] && !MAP[k].alias ? MAP[k] : null;
  }

  /* Read only live --dex-* tokens. Never consult --skb-*, which used to be
     written as computed hex on <html> and then shadowed the skin forever. */
  var DEX_PAPER = ["--dex-paper", "--dex-panel", "--dex-well", "--dex-stage-bg"];
  var DEX_INK = ["--dex-ink"];
  var DEX_FAINT = ["--dex-mute", "--dex-mute-lo", "--dex-dim"];
  var DEX_ACCENT = ["--dex-accent", "--dex-accent-hi"];
  var DEX_GRID = ["--dex-grid"];

  function readCssColor(cs, names, fallback) {
    var i, v;
    for (i = 0; i < names.length; i++) {
      v = (cs.getPropertyValue(names[i]) || "").trim();
      if (v && v !== "initial" && v !== "inherit" && v !== "unset") return v;
    }
    return fallback;
  }

  function currentSkinKeys(forced) {
    var keys = [];
    if (forced) {
      if (forced.code) keys.push(forced.code);
      if (forced.name) keys.push(forced.name);
    }
    try {
      var de = document.documentElement;
      var code = de.getAttribute("data-dsc-skin") || "";
      var tint = de.getAttribute("data-dsc-tint") || "";
      if (code) keys.push(code);
      if (typeof window !== "undefined" && window.__dsc && typeof window.__dsc.list === "function") {
        var list = window.__dsc.list() || [];
        var i, s;
        for (i = 0; i < list.length; i++) {
          s = list[i];
          if (s && (s.code === code || (forced && (s.code === forced.code || s.name === forced.name)))) {
            if (s.name) keys.push(s.name);
            if (s.code) keys.push(s.code);
          }
        }
      }
      return { keys: keys, code: code || (forced && forced.code) || "", tint: tint, name: (forced && forced.name) || "" };
    } catch (err) {
      return { keys: keys, code: (forced && forced.code) || "", tint: "", name: (forced && forced.name) || "" };
    }
  }

  function lookup(keys) {
    var i, e;
    for (i = 0; i < keys.length; i++) {
      e = resolveEntry(keys[i]);
      if (e) return e;
    }
    return null;
  }

  /**
   * Build the live theme. `forced` may pass {code, name, paper, ink}
   * for tests or ?demo=1&theme=elle.phx screenshots.
   */
  function resolveTheme(forced, cssVars) {
    var info = currentSkinKeys(forced);
    var entry = lookup(info.keys) || {};
    var paper = FALLBACK.paper, ink = FALLBACK.ink, faint = FALLBACK.faint, grid = FALLBACK.grid;
    var accent = FALLBACK.accent || FALLBACK.ink;

    if (cssVars && typeof cssVars === "object") {
      if (cssVars.paper) paper = cssVars.paper;
      if (cssVars.ink) ink = cssVars.ink;
      if (cssVars.faint) faint = cssVars.faint;
      if (cssVars.accent) accent = cssVars.accent;
      if (cssVars.grid) grid = cssVars.grid;
    } else if (typeof document !== "undefined" && document.documentElement) {
      try {
        var cs = getComputedStyle(document.documentElement);
        paper = readCssColor(cs, DEX_PAPER, paper);
        ink = readCssColor(cs, DEX_INK, ink);
        faint = readCssColor(cs, DEX_FAINT, faint);
        accent = readCssColor(cs, DEX_ACCENT, accent);
        grid = readCssColor(cs, DEX_GRID, grid);
      } catch (err) { /* baked fallback stays */ }
    }

    if (forced) {
      if (forced.paper) paper = forced.paper;
      if (forced.ink) ink = forced.ink;
      if (forced.faint) faint = forced.faint;
      if (forced.accent) accent = forced.accent;
      if (forced.grid) grid = forced.grid;
    }

    return {
      paper: paper,
      ink: ink,
      faint: faint,
      accent: accent,
      grid: grid,
      glow: entry.glow || 0,
      glowAlpha: entry.glowAlpha == null ? 0 : entry.glowAlpha,
      inkAlpha: entry.inkAlpha == null ? 1 : entry.inkAlpha,
      faintAlpha: entry.faintAlpha == null ? 0.4 : entry.faintAlpha,
      paperGrain: entry.paperGrain || 0,
      dry: !!entry.dry,
      code: info.code,
      name: info.name,
      tint: info.tint,
      keys: info.keys.slice()
    };
  }

  /** Built-in demo palettes used when a screenshot cannot load dsc-load. */
  var DEMO = {
    "elle.phx": { code: "elle.phx", name: "PHOSPHOR_TERMINAL", paper: "#020802", ink: "#33ff33", faint: "#1fae1f", accent: "#44ff44", grid: "rgba(51,255,51,0.14)" },
    "PHOSPHOR_TERMINAL": { alias: "elle.phx" },
    "phosphor": { alias: "elle.phx" },
    "kronos.det": { code: "kronos.det", name: "DETECTIVE", paper: "#f3ead5", ink: "#1c2433", faint: "#7b6d58", accent: "#a1352a", grid: "rgba(28,36,51,0.16)" },
    "DETECTIVE": { alias: "kronos.det" },
    "detective": { alias: "kronos.det" },
    "cc.dxl": { code: "cc.dxl", name: "DEX_LIGHT", paper: "#faf7f0", ink: "#1e2129", faint: "#5f6676", accent: "#3a5ad0", grid: "rgba(30,33,41,0.12)" },
    "DEX_LIGHT": { alias: "cc.dxl" },
    "light": { alias: "cc.dxl" },
    "cc.dex": { code: "cc.dex", name: "DEX_DARK", paper: "#12151e", ink: "#e4e8f0", faint: "#8b93a7", accent: "#6a8cff", grid: "rgba(106,140,255,0.16)" },
    "DEX_DARK": { alias: "cc.dex" }
  };

  function demoTheme(key) {
    var k = String(key || "");
    var seen = {};
    while (k && DEMO[k] && DEMO[k].alias && !seen[k]) {
      seen[k] = 1;
      k = DEMO[k].alias;
    }
    var pal = DEMO[k];
    if (!pal || pal.alias) return resolveTheme({ code: k }, null);
    return resolveTheme({ code: pal.code, name: pal.name, paper: pal.paper, ink: pal.ink, faint: pal.faint, accent: pal.accent, grid: pal.grid });
  }

  var api = {
    MAP: MAP,
    FALLBACK: FALLBACK,
    DEX_PAPER: DEX_PAPER,
    DEX_INK: DEX_INK,
    DEX_FAINT: DEX_FAINT,
    DEX_ACCENT: DEX_ACCENT,
    DEX_GRID: DEX_GRID,
    resolveEntry: resolveEntry,
    resolveTheme: resolveTheme,
    demoTheme: demoTheme,
    currentSkinKeys: currentSkinKeys
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.SKBTheme = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
