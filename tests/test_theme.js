"use strict";
const assert = require("assert");
const theme = require("../prod/skb_sys/theme.js");

const phx = theme.resolveEntry("elle.phx");
assert.ok(phx && phx.glow > 0, "phosphor glows");
assert.equal(theme.resolveEntry("PHOSPHOR_TERMINAL").glow, phx.glow, "name aliases code");

const det = theme.resolveEntry("DETECTIVE");
assert.ok(det.dry, "detective ink is a little dry");
assert.equal(det.glow || 0, 0, "detective has no phosphor glow");
assert.ok(det.inkAlpha < 1, "detective ink is slightly soft");

const unknown = theme.resolveTheme({ code: "made.up" }, { paper: "#111", ink: "#eee", faint: "#999", grid: "#222" });
assert.equal(unknown.paper, "#111", "unknown skin uses provided tokens");
assert.equal(unknown.ink, "#eee");
assert.equal(unknown.glow, 0, "unknown skin has no special glow");
assert.equal(unknown.inkAlpha, 1, "unknown skin uses full ink");

const fallback = theme.resolveTheme({ code: "nope-not-real" }, null);
assert.equal(fallback.paper, theme.FALLBACK.paper, "no tokens -> fallback paper");
assert.equal(fallback.ink, theme.FALLBACK.ink, "no tokens -> fallback ink");

const demoP = theme.demoTheme("phosphor");
assert.equal(demoP.code, "elle.phx");
assert.equal(demoP.ink, "#33ff33");
assert.equal(demoP.paper, "#020802");
assert.ok(demoP.glow > 0);

const demoD = theme.demoTheme("detective");
assert.equal(demoD.code, "kronos.det");
assert.equal(demoD.paper, "#f3ead5");
assert.equal(demoD.ink, "#1c2433");
assert.ok(demoD.dry);

const light = theme.demoTheme("light");
assert.equal(light.paper, "#faf7f0");
assert.equal(light.ink, "#1e2129");
assert.ok(light.accent, "demo light has accent");

// Regression: a stuck --skb-paper hex must not win over a later light --dex-paper.
function mockCss(vars) {
  global.document = { documentElement: { getAttribute: function () { return ""; }, style: {} } };
  global.window = global.window || {};
  global.getComputedStyle = function () {
    return { getPropertyValue: function (n) { return vars[n] || ""; } };
  };
}

mockCss({
  "--skb-paper": "#12151e",
  "--skb-ink": "#e4e8f0",
  "--dex-paper": "#faf7f0",
  "--dex-ink": "#1e2129",
  "--dex-mute": "#5f6676",
  "--dex-accent": "#3a5ad0",
  "--dex-grid": "rgba(30,33,41,0.12)"
});
const afterSkin = theme.resolveTheme(null);
assert.equal(afterSkin.paper, "#faf7f0", "paper follows --dex-paper, not a leftover --skb-paper");
assert.equal(afterSkin.ink, "#1e2129", "ink follows --dex-ink, not a leftover --skb-ink");
assert.equal(afterSkin.accent, "#3a5ad0", "accent follows --dex-accent");

mockCss({
  "--dex-paper": "#020802",
  "--dex-ink": "#33ff33",
  "--dex-mute": "#1fae1f",
  "--dex-accent": "#44ff44",
  "--dex-grid": "rgba(51,255,51,0.14)"
});
const phxLive = theme.resolveTheme(null);
assert.equal(phxLive.paper, "#020802");
assert.equal(phxLive.ink, "#33ff33");

console.log("test_theme.js ok");
