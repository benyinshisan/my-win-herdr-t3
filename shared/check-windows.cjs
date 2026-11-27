// Cross-platform Windows compatibility checks: file-listing (PowerShell), tip keyOf, model insidePath/filesRoot.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

// 1) shared/file-listing.js: join backslash normalization + Windows PowerShell listing + remote sh fallback
{
  const src = ["file-tree.js", "file-listing.js"]
    .map((f) => fs.readFileSync(path.join(__dirname, f), "utf8"))
    .join("\n")
    .replace(/^import [^;]*;\r?\n/gm, "")
    .replace(/^export (async )?(function|const) /gm, "$1$2 ") + "\nglobalThis.fl = { join, listDirectory, parseListing };";
  const ctx = vm.createContext({});
  vm.runInContext(src, ctx);
  const { join, listDirectory } = ctx.fl;

  assert.equal(join("C:\\Users\\shenk\\repo\\", "src/main.js"), "C:\\Users\\shenk\\repo/src/main.js");
  assert.equal(join("C:\\Users\\shenk\\repo", ""), "C:\\Users\\shenk\\repo");

  (async () => {
    const calls = [];
    const fakeExec = async (cmd, args, opts) => {
      calls.push([cmd, args, opts]);
      if (cmd === "powershell") {
        // Single-entry JSON object (PowerShell ConvertTo-Json without array when 1 item) vs array
        if (args[2].includes("single")) return { code: 0, stdout: '{"name":"README.md","dir":false}', stderr: "" };
        if (args[2].includes("中文")) return { code: 0, stdout: '[{"name":"文件.md","dir":false},{"name":"src","dir":true}]', stderr: "" };
        return { code: 0, stdout: "[]", stderr: "" };
      }
      if (cmd === "sh") {
        if (opts?.on === "win-remote") throw new Error("cannot start sh: program not found");
        return { code: 0, stdout: "d\0src\0f\0a.js\0", stderr: "" };
      }
      return { code: 1, stdout: "", stderr: "unexpected" };
    };

    const r1 = await listDirectory(fakeExec, "C:\\Users\\shenk\\中文目录", null, "windows");
    assert.equal(r1.code, 0);
    assert.deepEqual(JSON.parse(JSON.stringify(r1.entries)), [{ name: "src", dir: true }, { name: "文件.md", dir: false }], "Windows PowerShell listing sorts dirs first and preserves Unicode");
    assert.equal(calls.at(-1)[0], "powershell");

    const rSingle = await listDirectory(fakeExec, "C:\\single", null, "windows");
    assert.deepEqual(JSON.parse(JSON.stringify(rSingle.entries)), [{ name: "README.md", dir: false }], "handles single-object JSON from ConvertTo-Json");

    const rRemoteLinux = await listDirectory(fakeExec, "/home/dev/repo", "10.126.126.1", "windows");
    assert.equal(calls.at(-1)[0], "sh", "remote Linux still uses sh even when host is Windows");
    assert.deepEqual(JSON.parse(JSON.stringify(rRemoteLinux.entries)), [{ name: "src", dir: true }, { name: "a.js", dir: false }]);

    const rRemoteWin = await listDirectory(fakeExec, "C:\\single", "win-remote", "windows");
    assert.equal(rRemoteWin.code, 0, "remote Windows falls back to PowerShell when sh is missing");
    assert.equal(calls.at(-1)[0], "powershell");

    // 2) shared/tip.js: keyOf prefers non-cmd bindings on Windows and cmd bindings on macOS
    const tipSrc = fs.readFileSync(path.join(__dirname, "tip.js"), "utf8")
      .replace(/^import [^;]*;\r?\n/gm, "")
      .replace(/^export (async )?(function|const) /gm, "$1$2 ") + "\nglobalThis.tipMod = { keyOf, keyLabel };";
    let plat = "windows";
    const bindings = [
      { section: "layout:herdr-t3", keys: "cmd-shift-b", action: "t3-tabs.details" },
      { section: "layout:herdr-t3", keys: "ctrl-alt-d", action: "t3-tabs.details" },
      { section: "layout:herdr-t3", keys: "cmd-shift-s", action: "t3-tabs.settle" },
      { section: "layout:herdr-t3", keys: "ctrl-alt-s", action: "t3-tabs.settle" },
    ];
    const tipCtx = vm.createContext({ keys: () => bindings, window: () => ({ platform: plat }), div: () => ({}), v_flex: () => ({}), Popup: {} });
    vm.runInContext(tipSrc, tipCtx);
    assert.equal(tipCtx.tipMod.keyOf("t3-tabs.details"), "Ctrl+Alt+D", "Windows prefers non-Super shortcut in tooltips");
    assert.equal(tipCtx.tipMod.keyOf("t3-tabs.settle"), "Ctrl+Alt+S");
    plat = "macos";
    assert.equal(tipCtx.tipMod.keyOf("t3-tabs.details"), "⇧⌘B", "macOS prefers Cmd shortcut in tooltips");

    // 3) mods/t3-files/model.js: filesRoot handles Windows backslashes and case-insensitive drive letters
    const modelSrc = ["file-tree.js", "file-listing.js"].map((f) => fs.readFileSync(path.join(__dirname, f), "utf8")).join("\n")
      + "\n" + fs.readFileSync(path.join(__dirname, "..", "mods", "t3-files", "model.js"), "utf8")
        .replace(/^import [^;]*;\r?\n/gm, "")
        .replace(/^export (async )?(function|const) /gm, "$1$2 ")
      + "\nglobalThis.modelMod = { filesRoot };";
    const modelCtx = vm.createContext({});
    vm.runInContext(modelSrc.replace(/^import [^;]*;\r?\n/gm, "").replace(/^export (async )?(function|const) /gm, "$1$2 "), modelCtx);
    assert.equal(
      modelCtx.modelMod.filesRoot({ machine: null, folder: "D:\\herdr-t3" }, "", "d:\\herdr-t3\\mods\\t3-files", "C:\\Users\\shenk"),
      "D:\\herdr-t3",
      "keeps Windows project root when terminal moves into a subdirectory"
    );
    assert.equal(
      modelCtx.modelMod.filesRoot({ machine: null, folder: "C:\\Users\\shenk" }, "", "D:\\herdr-t3", "C:\\Users\\shenk"),
      "D:\\herdr-t3",
      "follows live cwd when space started at local Windows home"
    );

    // 4) mods/t3-chrome/settings.js: shortcuts tab renders all Chinese groups & live Windows keycaps
    const kit = require("./check-kit.js");
    const el = kit.elements({ args: "auto" });
    const stSrc = ["store.js", "tip.js", "layout-settings.js", "focus.js", "list.js", "menu-row.js", "sidebar.js"].map((f) => fs.readFileSync(path.join(__dirname, f), "utf8")).join("\n")
      + "\n" + fs.readFileSync(path.join(__dirname, "..", "mods", "t3-chrome", "settings.js"), "utf8")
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
          { section: "layout:herdr-t3", keys: "alt-g", action: "t3-tabs.review" },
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
    assert.ok(stText.includes("侧栏与面板") && stText.includes("Inbox 与 Agent 导航") && stText.includes("跳转、标签与 Space 管理") && stText.includes("布局与系统常用"));
    assert.ok(stText.includes("Alt+D"), "shows Alt+D Windows shortcut for Details");
    assert.ok(stText.includes("Ctrl+1..9"), "formats 1..9 range for tab shortcuts");
    assert.ok(stText.includes("Alt+1..9"), "formats 1..9 range for space shortcuts");
    assert.ok(stText.includes("未安装扩展"), "marks uninstalled Review extension clearly");
    assert.ok(stText.includes("Ctrl+Shift+L"), "shows global layout switch shortcut");
    assert.ok(stText.includes("Ctrl+Alt+Shift+Esc"), "shows built-in escape hatch shortcut");

    console.log("ok: Windows PowerShell file listing, platform-aware keyOf tooltips, Windows backslash path handling, and Chinese shortcuts settings tab");
  })().catch((e) => { console.error(e); process.exitCode = 1; });
}
