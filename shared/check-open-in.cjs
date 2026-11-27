const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const source = fs.readFileSync(`${__dirname}/open-in.js`, "utf8").replace(/^import .*;\r?\n/gm, "").replace(/^export /gm, "");

function load({ platform = "macos", installed = new Set(), bins = {}, machines = [], remoteHome = "/home/dev", explorerExit = 0, explorerStderr = "", previous } = {}) {
  const calls = [];
  const context = vm.createContext({
    checking: () => false,
    window: () => ({ platform }),
    t3OpenInTargets: previous,
    hc: async (args) => {
      calls.push(["hc", args, undefined]);
      if (args[0] === "machine" && args[1] === "ls") {
        return { code: 0, stdout: JSON.stringify({ machines }), stderr: "" };
      }
      return { code: 1, stdout: "", stderr: "unexpected hc" };
    },
    exec: async (command, args, opts) => {
      calls.push([command, args, opts]);
      if (command === "open" && args[0] === "-Ra") {
        return { code: installed.has(args[1]) ? 0 : 1, stdout: "", stderr: "" };
      }
      if (command === "where.exe") {
        const hit = bins[args[0]];
        return hit ? { code: 0, stdout: `${hit}\r\n`, stderr: "" } : { code: 1, stdout: "", stderr: "" };
      }
      if (command === "sh" && args[1]?.includes("$HOME") && opts?.on) {
        return { code: 0, stdout: remoteHome, stderr: "" };
      }
      if (command === "sh" && args[1]?.includes("command -v")) {
        const hit = bins[args[3]];
        return hit ? { code: 0, stdout: `${hit}\n`, stderr: "" } : { code: 1, stdout: "", stderr: "" };
      }
      if (command === "sh" && args[1]?.includes("[ -x")) {
        const hit = bins[args[3]];
        return hit ? { code: 0, stdout: "", stderr: "" } : { code: 1, stdout: "", stderr: "" };
      }
      if (command === "explorer.exe") {
        return { code: explorerExit, stdout: "", stderr: explorerStderr };
      }
      return { code: 0, stdout: "", stderr: "" };
    },
  });
  vm.runInContext(source, context);
  return { calls, context };
}

(async () => {
  // 1) macOS local discovery, caching, literal argv launch, source invalidation, Finder fallback
  {
    const expected = [
      "Visual Studio Code", "Visual Studio Code - Insiders", "Cursor", "VSCodium", "Trae", "Kiro", "Zed", "Antigravity", "Windsurf",
      "IntelliJ IDEA", "Aqua", "CLion", "DataGrip", "DataSpell", "GoLand", "PhpStorm", "PyCharm", "Rider", "RubyMine", "RustRover", "WebStorm",
    ];
    const { context, calls } = load({
      platform: "macos",
      installed: new Set([...expected, "Sublime Text", "Xcode", "TextEdit"]),
      previous: Promise.resolve(["Finder", "Visual Studio Code"]),
    });
    const targets = await context.installedTargets();
    assert.deepEqual(Array.from(targets), ["Finder", ...expected], "macOS discovers all T3 editors and ignores stale cache");
    const count = calls.length;
    assert.deepEqual(Array.from(vm.runInContext("knownTargets()", context)), ["Finder", ...expected], "knownTargets returns completed cache");
    await context.installedTargets();
    assert.equal(calls.length, count, "Files and Details reuse one async discovery per run");
    const specialPath = '/tmp/a "quoted"; $(no-command)\nfile';
    assert.equal(await context.openTarget("VSCodium", specialPath), "VSCodium");
    assert.deepEqual(JSON.parse(JSON.stringify(calls.at(-1).slice(0, 2))), ["open", ["-a", "VSCodium", "--", specialPath]], "macOS launch uses literal argv");
    assert.equal(await context.openTarget("VSCodium", specialPath, () => false), null);
    assert.equal(calls.length, count + 2, "invalidated sources do not launch or probe");

    const missing = load({ platform: "macos", installed: new Set() });
    assert.equal(await missing.context.openTarget("VSCodium", specialPath), "Finder");
    assert.deepEqual(JSON.parse(JSON.stringify(missing.calls.at(-1).slice(0, 2))), ["open", ["--", specialPath]], "uninstalled editor falls back to Finder");
  }

  // 2) Windows local discovery, Explorer (including exit code 1 quirk & /select reveal), .cmd vs .exe editors
  {
    const { context, calls } = load({
      platform: "windows",
      bins: {
        "code.cmd": "C:\\Users\\shenk\\AppData\\Local\\Programs\\Microsoft VS Code\\bin\\code.cmd",
        "cursor.cmd": "C:\\Users\\shenk\\AppData\\Local\\Programs\\cursor\\resources\\app\\bin\\cursor.cmd",
        "zed.exe": "C:\\Users\\shenk\\AppData\\Local\\Programs\\Zed\\zed.exe",
      },
      explorerExit: 1,
      explorerStderr: "",
    });
    assert.equal(context.defaultTarget("windows"), "Explorer");
    const targets = await context.installedTargets();
    assert.deepEqual(Array.from(targets), ["Explorer", "Visual Studio Code", "Cursor", "Zed"], "Windows discovers Explorer + installed CLIs via where.exe");

    // Explorer opens normalized Windows path and tolerates benign exit code 1.
    assert.equal(await context.openTarget("Explorer", "C:/Users/shenk/my project"), "Explorer");
    assert.deepEqual(JSON.parse(JSON.stringify(calls.at(-1))), ["explorer.exe", ["C:\\Users\\shenk\\my project"], null]);

    // Explorer reveal mode uses /select,<winPath>.
    assert.equal(await context.openTarget("Explorer", "C:/Users/shenk/my project/a.js", () => true, { reveal: true }), "Explorer");
    assert.deepEqual(JSON.parse(JSON.stringify(calls.at(-1))), ["explorer.exe", ["/select,C:\\Users\\shenk\\my project\\a.js"], null]);

    // VS Code (.cmd) runs via PowerShell + delayed-expanded cmd.exe env vars using the full path from where.exe (so %~dp0 resolves).
    assert.equal(await context.openTarget("Visual Studio Code", "C:/Users/shenk/my project"), "Visual Studio Code");
    assert.equal(calls.at(-1)[0], "powershell.exe");
    assert.deepEqual(Array.from(calls.at(-1)[1].slice(0, 3)), ["-NoProfile", "-NonInteractive", "-Command"]);
    assert.ok(calls.at(-1)[1][3].includes("$env:HERDR_CMD = 'C:\\Users\\shenk\\AppData\\Local\\Programs\\Microsoft VS Code\\bin\\code.cmd'"));
    assert.ok(calls.at(-1)[1][3].includes("SetEnvironmentVariable('HERDR_ARG_0', 'C:\\Users\\shenk\\my project')"));
    assert.ok(calls.at(-1)[1][3].includes("& cmd.exe /d /s /v:on /c"));
    assert.equal(calls.at(-1)[2], undefined);

    // Shell metacharacters in NTFS folder names stay isolated inside single-quoted env vars, never raw cmd.exe args.
    const metaPath = "C:/work/a&whoami|calc^%TEMP%(1)";
    assert.equal(await context.openTarget("Visual Studio Code", metaPath), "Visual Studio Code");
    assert.equal(calls.at(-1)[0], "powershell.exe");
    assert.ok(calls.at(-1)[1][3].includes("SetEnvironmentVariable('HERDR_ARG_0', 'C:\\work\\a&whoami|calc^%TEMP%(1)')"));
    assert.ok(!calls.some(([cmd]) => cmd === "cmd.exe"), "never invokes cmd.exe directly with raw args");

    // Control characters / quotes unsafe for batch expansion are rejected before spawning.
    await assert.rejects(() => context.openTarget("Visual Studio Code", 'C:/work/a"&whoami'), /batch launcher/i);
    await assert.rejects(() => context.openTarget("Visual Studio Code", "C:/work/a\nwhoami"), /batch launcher/i);

    // When both .exe and .cmd exist on Windows, .exe is preferred directly without cmd/powershell wrapper.
    const preferExe = load({
      platform: "windows",
      bins: { "code.exe": "C:\\VSCode\\code.exe", "code.cmd": "C:\\VSCode\\bin\\code.cmd" },
    });
    await preferExe.context.installedTargets();
    assert.equal(await preferExe.context.openTarget("Visual Studio Code", "C:/work/a&b"), "Visual Studio Code");
    assert.deepEqual(JSON.parse(JSON.stringify(preferExe.calls.at(-1))), ["C:\\VSCode\\code.exe", ["C:\\work\\a&b"], null]);

    // Zed (.exe) runs directly without cmd.exe wrapper.
    assert.equal(await context.openTarget("Zed", "C:/repo"), "Zed");
    assert.deepEqual(JSON.parse(JSON.stringify(calls.at(-1))), ["C:\\Users\\shenk\\AppData\\Local\\Programs\\Zed\\zed.exe", ["C:\\repo"], null]);

    // Unknown app falls back to Explorer.
    assert.equal(await context.openTarget("NotAnEditor", "C:/repo"), "Explorer");
    assert.equal(calls.at(-1)[0], "explorer.exe");

    // Explorer with non-empty stderr surfaces an error.
    const broken = load({ platform: "windows", explorerExit: 1, explorerStderr: "Access denied" });
    await assert.rejects(() => broken.context.openTarget("Explorer", "C:/secret"), /Access denied/);
  }

  // 3) Remote-SSH from Windows: filters out Explorer/Zed, resolves hc machine target, expands ~, launches locally
  {
    const { context, calls } = load({
      platform: "windows",
      bins: {
        "code.cmd": "C:\\VSCode\\bin\\code.cmd",
        "cursor.cmd": "C:\\Cursor\\bin\\cursor.cmd",
        "zed.exe": "C:\\Zed\\zed.exe",
      },
      machines: [{ name: "10.126.126.1", target: "cgzzzz@10.126.126.1", state: "connected" }],
      remoteHome: "/home/cgzzzz",
    });
    const all = await context.installedTargets();
    const remote = context.remoteTargets(all);
    assert.deepEqual(Array.from(remote), ["Visual Studio Code", "Cursor"], "remoteTargets excludes Explorer and non-SSH editors");
    assert.equal(context.targetLabel("Visual Studio Code", true), "VS Code (SSH)");
    assert.equal(context.targetLabel("Cursor", true), "Cursor (SSH)");
    assert.equal(context.targetLabel("Explorer", false), "Explorer");

    // Explicit absolute remote path with VS Code launches locally with --remote ssh-remote+<target>.
    assert.equal(
      await context.openTarget("Visual Studio Code", "/mnt/kuorong/workplace/slay-the-spire-myself", () => true, { machine: "10.126.126.1" }),
      "Visual Studio Code"
    );
    const launchCall = calls.at(-1);
    assert.equal(launchCall[0], "powershell.exe", "remote VS Code (.cmd) runs locally via safe batch launcher");
    assert.equal(launchCall[2], undefined, "no remote `on` option");
    assert.ok(launchCall[1][3].includes("$env:HERDR_CMD = 'C:\\VSCode\\bin\\code.cmd'"));
    assert.ok(launchCall[1][3].includes("SetEnvironmentVariable('HERDR_ARG_0', '--remote')"));
    assert.ok(launchCall[1][3].includes("SetEnvironmentVariable('HERDR_ARG_1', 'ssh-remote+cgzzzz@10.126.126.1')"));
    assert.ok(launchCall[1][3].includes("SetEnvironmentVariable('HERDR_ARG_2', '/mnt/kuorong/workplace/slay-the-spire-myself')"));

    // Passing Explorer remotely falls back to Visual Studio Code and expands ~/work on the remote machine.
    assert.equal(await context.openTarget("Explorer", "~/work", () => true, { machine: "10.126.126.1" }), "Visual Studio Code");
    assert.ok(
      calls.some(([cmd, args, opts]) => cmd === "sh" && args[1]?.includes("$HOME") && opts?.on === "10.126.126.1"),
      "expands remote ~ on the remote machine"
    );
    assert.equal(calls.at(-1)[0], "powershell.exe");
    assert.ok(calls.at(-1)[1][3].includes("SetEnvironmentVariable('HERDR_ARG_2', '/home/cgzzzz/work')"));

    // Source invalidation during remote open cancels launch.
    let alive = true;
    const beforeAbort = calls.length;
    const aborted = await context.openTarget("Cursor", "/tmp/a", () => {
      const ok = alive;
      alive = false;
      return ok;
    }, { machine: "10.126.126.1" });
    assert.equal(aborted, null, "stale source cancels remote launch after async probe");
    assert.ok(!calls.slice(beforeAbort).some(([cmd]) => cmd === "powershell.exe" || cmd === "cmd.exe"), "no editor launched after source went stale");

    // No Remote-SSH editors installed -> clear error.
    const noEditors = load({ platform: "windows", bins: { "zed.exe": "C:\\Zed\\zed.exe" } });
    await assert.rejects(
      () => noEditors.context.openTarget("Visual Studio Code", "/home/cgzzzz", () => true, { machine: "10.126.126.1" }),
      /Remote-SSH/
    );
  }

  console.log("ok: open-in discovery and launch across macOS, Windows local (Explorer/VS Code/Cursor/Zed) and Remote-SSH");
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
