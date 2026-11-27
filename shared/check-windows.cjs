// Cross-platform Windows compatibility checks for shared/ modules: file-listing (PowerShell) and tip keyOf/keyMap.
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

    // 2) shared/tip.js: keyOf & keyMap prefer non-cmd bindings on Windows and cmd bindings on macOS
    const tipSrc = fs.readFileSync(path.join(__dirname, "tip.js"), "utf8")
      .replace(/^import [^;]*;\r?\n/gm, "")
      .replace(/^export (async )?(function|const) /gm, "$1$2 ") + "\nglobalThis.tipMod = { keyOf, keyMap, keyLabel };";
    let plat = "windows";
    const bindings = [
      { section: "layout:herdr-t3", keys: "cmd-shift-b", action: "t3-tabs.details" },
      { section: "layout:herdr-t3", keys: "alt-d", action: "t3-tabs.details" },
      { section: "layout:herdr-t3", keys: "cmd-shift-s", action: "t3-tabs.settle" },
      { section: "layout:herdr-t3", keys: "alt-s", action: "t3-tabs.settle" },
    ];
    const tipCtx = vm.createContext({ keys: () => bindings, window: () => ({ platform: plat }), div: () => ({}), v_flex: () => ({}), Popup: {} });
    vm.runInContext(tipSrc, tipCtx);
    assert.equal(tipCtx.tipMod.keyOf("t3-tabs.details"), "Alt+D", "Windows prefers non-Super shortcut in tooltips");
    assert.equal(tipCtx.tipMod.keyOf("t3-tabs.settle"), "Alt+S");
    assert.deepEqual(JSON.parse(JSON.stringify(tipCtx.tipMod.keyMap(["t3-tabs.details", "t3-tabs.settle"]))), {
      "t3-tabs.details": "Alt+D",
      "t3-tabs.settle": "Alt+S",
    });
    plat = "macos";
    assert.equal(tipCtx.tipMod.keyOf("t3-tabs.details"), "⇧⌘B", "macOS prefers Cmd shortcut in tooltips");

    console.log("ok: shared/ Windows PowerShell file listing and platform-aware keyOf/keyMap tooltips");
  })().catch((e) => { console.error(e); process.exitCode = 1; });
}
