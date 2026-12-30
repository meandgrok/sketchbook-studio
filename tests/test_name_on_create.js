"use strict";
/* ROSEIMG1 20261125: New asks for a name (blank = Untitled), app-made pages stay Untitled without asking,
   and the cap keeps the page title in its own shrinking span beside the SKETCHBOOK stamp. No server needed. */
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const dir = path.join(__dirname, "..", "prod", "skb_sys");
const src = fs.readFileSync(path.join(dir, "app.js"), "utf8");
const html = fs.readFileSync(path.join(dir, "index.html"), "utf8");

function grab(name) {
  const at = src.indexOf("  function " + name + "(");
  assert.ok(at >= 0, "missing " + name);
  let i = src.indexOf("{", at), depth = 0;
  for (; i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}" && --depth === 0) return src.slice(at, i + 1);
  }
  throw new Error("unclosed " + name);
}
function submitHandler() {
  const at = src.indexOf('$("nameForm").addEventListener("submit", function (e) {');
  assert.ok(at >= 0, "missing name form submit");
  const body = src.slice(at + '$("nameForm").addEventListener("submit", '.length);
  let i = body.indexOf("{"), depth = 0;
  for (; i < body.length; i++) {
    if (body[i] === "{") depth++;
    else if (body[i] === "}" && --depth === 0) return "var onNameSubmit = " + body.slice(0, i + 1) + ";";
  }
  throw new Error("unclosed submit");
}

function el(id) {
  return { id, dataset: {}, textContent: "", value: "", placeholder: "", hidden: false, title: "", open: false,
    showModal() { this.open = true; }, close() { this.open = false; }, focus() { focused = id; }, select() {} };
}
let focused = "";
const els = {};
const posts = [];
const sb = {
  state: { doc: { id: "skb-1", title: "Old", paper: "plain" }, list: [], dirty: false },
  $: (id) => (els[id] = els[id] || el(id)),
  api: (method, url, body) => { posts.push({ method, url, body }); return Promise.resolve({ ok: true, sketch: { id: "skb-2", title: body && body.title } }); },
  adoptDoc: (d) => { sb.state.doc = d; }, refreshList: () => Promise.resolve([]), renderList() {}, writePlace() {},
  setStatus() {}, saveNow: () => Promise.resolve(), saveTracks: new Map(), storeRecovery() {},
};
vm.runInNewContext(["showCapTitle", "askNewSketch", "newSketch", "promptRename"].map(grab).join("\n") + "\n" + submitHandler() +
  "\nthis.askNewSketch = askNewSketch; this.newSketch = newSketch; this.onNameSubmit = onNameSubmit; this.showCapTitle = showCapTitle; this.promptRename = promptRename;", sb);

(async () => {
  sb.askNewSketch();
  assert.ok(els.nameDlg.open, "New opens the name sheet");
  assert.equal(els.nameDlgTitle.textContent, "New page");
  assert.equal(els.nameOk.textContent, "Create");
  assert.equal(els.nameInput.value, "", "the field starts empty");
  assert.equal(els.nameInput.placeholder, "Untitled", "Untitled is only the hint");
  assert.equal(focused, "nameInput", "the field is ready to type");
  assert.equal(posts.length, 0, "nothing is created before the name");

  els.nameInput.value = "  Leaf studies  ";
  sb.onNameSubmit({ preventDefault() {} });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(posts.length, 1);
  assert.deepEqual([posts[0].method, posts[0].url, posts[0].body.title], ["POST", "/api/sketches", "Leaf studies"], "typed name is the page name");

  sb.askNewSketch();
  els.nameInput.value = "   ";
  sb.onNameSubmit({ preventDefault() {} });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(posts[1].body.title, "Untitled", "blank means Untitled");

  sb.newSketch();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(posts[2].body.title, "Untitled", "app-made pages stay Untitled without asking");
  sb.newSketch([]);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(posts[3].body.title, "Untitled", "a promise value passed through .then is not a name");

  sb.state.list = [{ id: "skb-9", title: "Kept" }];
  sb.promptRename("skb-9");
  assert.equal(els.nameDlgTitle.textContent, "Rename");
  assert.equal(els.nameOk.textContent, "Save");
  assert.equal(els.nameInput.value, "Kept");
  assert.ok(els.nameHint.hidden, "rename has no blank hint");
  els.nameInput.value = "Kept two";
  sb.onNameSubmit({ preventDefault() {} });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(posts[4].url, "/api/sketches/skb-9/rename", "rename still renames");

  sb.state.doc = { title: "A very long page name" };
  sb.showCapTitle();
  assert.equal(els.capTitle.textContent, "roseIMG · A very long page name", "title bar keeps roseIMG first");
  assert.equal(els.capMark.title, "roseIMG · A very long page name", "full title in the tooltip");
  sb.state.doc = { title: "Untitled" };
  sb.showCapTitle();
  assert.equal(els.capTitle.textContent, "roseIMG", "untitled shows just roseIMG");

  assert.ok(/id="capMark"[^>]*data-shell-stamp="SKETCHBOOK"><span class="dex-shell-title" id="capTitle">/.test(html), "title span sits inside the stamped mark");
  assert.ok(!/id="nameInput"[^>]*required/.test(html), "a blank name is allowed");
  assert.ok(/id="nameHint"/.test(html));
  console.log("name on create ok");
})().catch((e) => { console.error(e); process.exit(1); });
