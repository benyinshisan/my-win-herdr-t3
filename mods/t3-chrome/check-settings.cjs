// Layout Settings shortcuts tab: reads keys() once in init and renders live Windows keycaps and extension state.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const kit = require("./check-kit.js");

const el = kit.elements({ args: "auto" });
const stSrc = [
  "store.js", "tip.js", "layout-settings.js", "focus.js", "list.js", "menu-row.js", "sidebar.js", "settings.js",
].map((f) => fs.readFileSync(path.join(__dirname, f), "utf8")).join("\n")
  + "\nglobalThis.stMod = { initSettings, settingsView };";

let keysReads = 0;
const stCtx = vm.createContext({
  div: () => el("div"), h_flex: () => el("h"), v_flex: () => el("v"), svg: (s) => el("svg", s),
  Select: { new: (id) => el("select").id(id) }, Popup: { new: (id, tr) => el("popup").id(id).child(tr) },
  theme: () => new Proxy({}, { get: () => "#ffffff" }),
  props: () => ({ overlay: "o1" }),
  closeOverlay() {}, run() {}, shared: () => ({}), setShared() {}, appHome: () => "C:\\Users\\shenk\\.config\\herdr-app",
  readTextFile: async () => null, exec: async () => ({ code: 1, stdout: "" }), layout: () => ({}),
  keys: () => {
    keysReads++;
    return [
      { section: "layout:herdr-t3", keys: "cmd-shift-b", action: "t3-tabs.details" },
      { section: "layout:herdr-t3", keys: "alt-d", action: "t3-tabs.details" },
      { section: "layout:herdr-t3", keys: "ctrl-1", action: "t3-tabs.tab:1" },
      { section: "layout:herdr-t3", keys: "alt-1", action: "t3-tabs.space:1" },
      { section: "layout:herdr-t3", keys: "alt-g", action: "t3-tabs.changes" },
      { section: "global", keys: "ctrl-shift-l", action: "layout.switch" },
    ];
  },
  window: () => ({ platform: "windows" }),
  fs: { readdir: async () => [] },
  checking: () => false,
});

vm.runInContext(stSrc.replace(/^import [^;]*;\r?\n/gm, "").replace(/^export (async )?(function|const) /gm, "$1$2 "), stCtx);
const stView = {};
const stCx = { focus_handle: () => ({ focus() {}, is_focused: () => false }), notify() {}, stop_propagation() {}, timer: { every: () => ({ cancel() {} }) } };
stCtx.stMod.initSettings(stView, stCx);
stView.section = "shortcuts";
const stTree = stCtx.stMod.settingsView(stView);
stCtx.stMod.settingsView(stView);

assert.equal(keysReads, 1, "shortcuts tab reads keys() once in init and zero times during render");
const stText = kit.strings(stTree);
assert.ok(stText.includes("Shortcuts") && stText.includes("SHORTCUTS"), "uses consistent English nav title for Shortcuts");
assert.ok(stText.includes("侧栏与面板") && stText.includes("Inbox 与 Agent 导航") && stText.includes("跳转、标签与 Space 管理") && stText.includes("布局与系统常用"));
assert.ok(stText.includes("Alt+D"), "shows Alt+D Windows shortcut for Details");
assert.ok(stText.includes("Alt+G"), "shows Alt+G Windows shortcut for Changes");
assert.ok(stText.includes("Ctrl+1..9"), "formats 1..9 range for tab shortcuts");
assert.ok(stText.includes("Alt+1..9"), "formats 1..9 range for space shortcuts");
assert.ok(stText.includes("未安装扩展"), "marks uninstalled Review extension clearly");
assert.ok(stText.includes("Ctrl+Shift+L"), "shows global layout switch shortcut");
assert.ok(stText.includes("Ctrl+Alt+Shift+Esc"), "shows built-in escape hatch shortcut");

console.log("ok: mods/t3-chrome/settings.js shortcuts tab renders cached Windows keycaps and extension state");
