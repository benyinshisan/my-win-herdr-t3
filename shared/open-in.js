// Shared Open in probe & launcher across Details, Files, and Review.
// Supports local apps on macOS, Windows, and Linux, plus Remote-SSH editors for remote machines.
import { image, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { checking, exec, hc, theme, window } from "herdr";
import { focusRoot } from "./focus.js";
import { menuKeys, scrollList } from "./list.js";
import { menuRow, MENU_ROW } from "./menu-row.js";

const CACHE_VER = 6;

// T3 contracts/editor.ts; LaunchServices on macOS, where.exe on Windows, which on Linux.
const EDITORS = [
  "Visual Studio Code", "Visual Studio Code - Insiders", "Cursor", "VSCodium", "Trae", "Kiro", "Zed", "Antigravity", "Windsurf",
  "IntelliJ IDEA", "Aqua", "CLion", "DataGrip", "DataSpell", "GoLand", "PhpStorm", "PyCharm", "Rider", "RubyMine", "RustRover", "WebStorm",
];

// Editors that accept `--remote ssh-remote+<sshTarget> <remotePath>` from the local machine.
const REMOTE_SSH_EDITORS = new Set([
  "Visual Studio Code", "Visual Studio Code - Insiders", "Cursor", "VSCodium", "Trae", "Kiro", "Antigravity", "Windsurf",
]);

const WIN_CLI = {
  "Visual Studio Code": ["code.exe", "code.cmd"],
  "Visual Studio Code - Insiders": ["code-insiders.exe", "code-insiders.cmd"],
  Cursor: ["cursor.exe", "cursor.cmd"],
  VSCodium: ["codium.exe", "codium.cmd"],
  Trae: ["trae.exe", "trae.cmd"],
  Kiro: ["kiro.exe", "kiro.cmd"],
  Zed: ["zed.exe", "zed.cmd"],
  Antigravity: ["antigravity.exe", "antigravity.cmd", "agy.cmd"],
  Windsurf: ["windsurf.exe", "windsurf.cmd"],
  "IntelliJ IDEA": ["idea64.exe", "idea.cmd"],
  Aqua: ["aqua64.exe", "aqua.cmd"],
  CLion: ["clion64.exe", "clion.cmd"],
  DataGrip: ["datagrip64.exe", "datagrip.cmd"],
  DataSpell: ["dataspell64.exe", "dataspell.cmd"],
  GoLand: ["goland64.exe", "goland.cmd"],
  PhpStorm: ["phpstorm64.exe", "phpstorm.cmd"],
  PyCharm: ["pycharm64.exe", "pycharm.cmd"],
  Rider: ["rider64.exe", "rider.cmd"],
  RubyMine: ["rubymine64.exe", "rubymine.cmd"],
  RustRover: ["rustrover64.exe", "rustrover.cmd"],
  WebStorm: ["webstorm64.exe", "webstorm.cmd"],
};

const POSIX_CLI = {
  "Visual Studio Code": ["code", "/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code"],
  "Visual Studio Code - Insiders": ["code-insiders", "/Applications/Visual Studio Code - Insiders.app/Contents/Resources/app/bin/code-insiders"],
  Cursor: ["cursor", "/Applications/Cursor.app/Contents/Resources/app/bin/cursor"],
  VSCodium: ["codium", "/Applications/VSCodium.app/Contents/Resources/app/bin/codium"],
  Trae: ["trae", "/Applications/Trae.app/Contents/Resources/app/bin/trae"],
  Kiro: ["kiro"],
  Zed: ["zed"],
  Antigravity: ["antigravity", "agy"],
  Windsurf: ["windsurf"],
  "IntelliJ IDEA": ["idea"],
  Aqua: ["aqua"],
  CLion: ["clion"],
  DataGrip: ["datagrip"],
  DataSpell: ["dataspell"],
  GoLand: ["goland"],
  PhpStorm: ["phpstorm"],
  PyCharm: ["pycharm"],
  Rider: ["rider"],
  RubyMine: ["rubymine"],
  RustRover: ["rustrover"],
  WebStorm: ["webstorm"],
};

const SHORT_NAMES = {
  "Visual Studio Code": "VS Code",
  "Visual Studio Code - Insiders": "VS Code Insiders",
};

export function defaultTarget(platform = window()?.platform) {
  if (platform === "windows") return "Explorer";
  if (platform === "linux") return "File Manager";
  return "Finder";
}

export function isFileManager(name) {
  return name === "Finder" || name === "Explorer" || name === "File Manager";
}

/** @param {string} [platform] */
export function supportsOpenIn(platform = window()?.platform) {
  return platform === "macos" || platform === "windows" || platform === "linux";
}

export function remoteTargets(names = knownTargets()) {
  if (!names) return [];
  return names.filter((name) => REMOTE_SSH_EDITORS.has(name));
}

export function targetLabel(name, remote = false) {
  if (!remote) return name;
  return `${SHORT_NAMES[name] ?? name} (SSH)`;
}

async function probeWindowsCommand(candidates) {
  for (const cmd of candidates) {
    const r = await exec("where.exe", [cmd]).catch(() => null);
    const hit = r?.code === 0 ? r.stdout.trim().split(/\r?\n/)[0]?.trim() : "";
    if (hit) return hit;
  }
  return null;
}

async function probePosixCommand(candidates) {
  for (const cmd of candidates) {
    if (cmd.startsWith("/")) {
      const r = await exec("sh", ["-c", '[ -x "$1" ]', "sh", cmd]).catch(() => null);
      if (r?.code === 0) return cmd;
    } else {
      const r = await exec("sh", ["-c", 'command -v "$1" >/dev/null 2>&1', "sh", cmd]).catch(() => null);
      if (r?.code === 0) return cmd;
    }
  }
  return null;
}

export async function resolveMachineTarget(machine) {
  if (!machine) return null;
  if (checking()) return machine;
  const cache = (/** @type {any} */ (globalThis).t3MachineTargets ??= new Map());
  const cached = cache.get(machine);
  if (cached && Date.now() - cached.at < 30000) return cached.target;
  try {
    const r = await hc(["machine", "ls", "--json"]);
    if (r.code === 0) {
      const list = JSON.parse(r.stdout).machines ?? [];
      for (const m of list) {
        if (m?.name) cache.set(m.name, { target: m.target || m.name, at: Date.now() });
      }
      const found = cache.get(machine);
      if (found) return found.target;
    }
  } catch {}
  return machine;
}

async function resolveRemotePath(machine, path) {
  const raw = (path || "~").trim() || "~";
  if (raw !== "~" && !raw.startsWith("~/")) return raw;
  const r = await exec("sh", ["-c", 'printf %s "$HOME"', "sh"], { on: machine }).catch(() => null);
  const remoteHome = r?.code === 0 ? r.stdout.trim() : "";
  if (!remoteHome) return raw;
  return raw === "~" ? remoteHome : `${remoteHome.replace(/\/$/, "")}/${raw.slice(2)}`;
}

// Pass batch arguments via delayed-expanded env vars so cmd.exe never parses &, |, ^, %, (, ) in paths.
function batchLauncherScript(cmd, args) {
  const quotePs = (s) => `'${s.replace(/['\u2018\u2019\u201a\u201b]/g, "$&$&")}'`;
  for (const value of [cmd, ...args]) {
    if (/[\0\r\n"]/.test(value)) throw new Error("Path contains characters that cannot be safely passed to a Windows batch launcher.");
  }
  const lines = [`$env:HERDR_CMD = ${quotePs(cmd)}`];
  const parts = ['"!HERDR_CMD!"'];
  args.forEach((arg, i) => {
    const key = `HERDR_ARG_${i}`;
    lines.push(`[Environment]::SetEnvironmentVariable('${key}', ${quotePs(arg)})`);
    parts.push(`"!${key}!"`);
  });
  lines.push(`& cmd.exe /d /s /v:on /c ${quotePs(`"${parts.join(" ")}"`)}`);
  lines.push("exit $LASTEXITCODE");
  return lines.join("; ");
}

async function launchEditorCli(platform, name, args) {
  const bins = /** @type {any} */ (globalThis).t3OpenInTargets?.bins;
  if (platform === "windows") {
    const cmd = bins?.[name] ?? (await probeWindowsCommand(WIN_CLI[name] ?? []));
    if (!cmd) throw new Error(`${name} CLI not found on PATH.`);
    const isBatch = /\.(cmd|bat)$/i.test(cmd);
    const r = isBatch
      ? await exec("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", batchLauncherScript(cmd, args)])
      : await exec(cmd, args);
    if (r.code !== 0) throw new Error(r.stderr || `${name} couldn't be opened.`);
    return;
  }
  const cmd = bins?.[name] ?? (await probePosixCommand(POSIX_CLI[name] ?? []));
  if (!cmd) throw new Error(`${name} CLI not found on PATH.`);
  const r = await exec(cmd, args);
  if (r.code !== 0) throw new Error(r.stderr || `${name} couldn't be opened.`);
}

export function installedTargets() {
  const platform = window()?.platform;
  const fallback = defaultTarget(platform);
  if (checking()) return Promise.resolve([fallback]);
  const cache = /** @type {any} */ (globalThis).t3OpenInTargets;
  if (cache?.version === CACHE_VER && cache?.platform === platform) return cache.promise;
  const entry = { version: CACHE_VER, platform, names: null, bins: {}, promise: null };

  if (platform === "windows") {
    entry.promise = Promise.all(EDITORS.map(async (name) => {
      const cmd = await probeWindowsCommand(WIN_CLI[name] ?? []);
      if (cmd) entry.bins[name] = cmd;
      return cmd ? name : null;
    })).then((names) => (entry.names = [fallback, ...names.filter(Boolean)]));
  } else if (platform === "macos") {
    entry.promise = Promise.all(EDITORS.map(async (name) => {
      const r = await exec("open", ["-Ra", name]).catch(() => null);
      if (r?.code !== 0) return null;
      if (REMOTE_SSH_EDITORS.has(name)) {
        const cmd = await probePosixCommand(POSIX_CLI[name] ?? []);
        if (cmd) entry.bins[name] = cmd;
      }
      return name;
    })).then((names) => (entry.names = [fallback, ...names.filter(Boolean)]));
  } else if (platform === "linux") {
    entry.promise = Promise.all(EDITORS.map(async (name) => {
      const cmd = await probePosixCommand(POSIX_CLI[name] ?? []);
      if (cmd) entry.bins[name] = cmd;
      return cmd ? name : null;
    })).then((names) => (entry.names = [fallback, ...names.filter(Boolean)]));
  } else {
    entry.names = [fallback];
    entry.promise = Promise.resolve(entry.names);
  }

  /** @type {any} */ (globalThis).t3OpenInTargets = entry;
  return entry.promise;
}

// A hot-reloaded view may have lost its init await; rendering reads only completed metadata.
export const knownTargets = () => {
  const cache = /** @type {any} */ (globalThis).t3OpenInTargets;
  return cache?.version === CACHE_VER && cache?.platform === window()?.platform ? cache.names : null;
};

/**
 * Opens `path` in `name`. When `options.machine` is set, launches a local Remote-SSH editor targeting that machine.
 * @param {string} name
 * @param {string} path
 * @param {() => boolean} [isCurrent]
 * @param {{ machine?: string | null, reveal?: boolean }} [options]
 */
export async function openTarget(name, path, isCurrent = () => true, options = {}) {
  const machine = options?.machine ?? null;
  const reveal = Boolean(options?.reveal);
  const platform = window()?.platform;
  if ((!path && !machine) || !isCurrent()) return null;

  // Remote machine: always launch a local Remote-SSH capable editor (never Explorer/Finder).
  if (machine) {
    const allowed = remoteTargets(await installedTargets());
    if (!allowed.length) throw new Error("No installed editor with Remote-SSH support (such as VS Code or Cursor) was found.");
    if (!allowed.includes(name)) name = allowed.includes("Visual Studio Code") ? "Visual Studio Code" : allowed[0];
    const [sshTarget, remotePath] = await Promise.all([
      resolveMachineTarget(machine),
      resolveRemotePath(machine, path),
    ]);
    if (!isCurrent()) return null;
    await launchEditorCli(platform, name, ["--remote", `ssh-remote+${sshTarget}`, remotePath]);
    return name;
  }

  // Local machine.
  const fm = defaultTarget(platform);
  if (!EDITORS.includes(name)) name = fm;

  if (platform === "windows") {
    const winPath = path.replace(/\//g, "\\");
    if (isFileManager(name)) {
      if (!isCurrent()) return null;
      const args = reveal ? [`/select,${winPath}`] : [winPath];
      const r = await exec("explorer.exe", args);
      // explorer.exe commonly exits with code 1 even when opening succeeds.
      if (r.stderr?.trim()) throw new Error(r.stderr.trim());
      return fm;
    }
    if (!isCurrent()) return null;
    await launchEditorCli(platform, name, [winPath]);
    return name;
  }

  if (platform === "macos") {
    if (reveal) {
      if (!isCurrent()) return null;
      const r = await exec("open", ["-R", "--", path]);
      if (r.code !== 0) throw new Error(r.stderr || "Couldn't reveal in Finder.");
      return "Finder";
    }
    if (name !== "Finder") {
      const present = await exec("open", ["-Ra", name]).catch(() => null);
      if (present?.code !== 0) { name = "Finder"; /** @type {any} */ (globalThis).t3OpenInTargets = null; }
    }
    if (!isCurrent()) return null;
    const r = await exec("open", name === "Finder" ? ["--", path] : ["-a", name, "--", path]);
    if (r.code !== 0) throw new Error(r.stderr || "The application couldn't be opened.");
    return name;
  }

  if (platform === "linux") {
    if (isFileManager(name)) {
      if (!isCurrent()) return null;
      const r = await exec("xdg-open", [path]);
      if (r.code !== 0) throw new Error(r.stderr || "Couldn't open with xdg-open.");
      return fm;
    }
    if (!isCurrent()) return null;
    await launchEditorCli(platform, name, [path]);
    return name;
  }

  throw new Error("Open in is not supported on this platform.");
}

// T3's OpenInPicker: brand art in its own colours, a one-colour brand mark in the text's, any other app the dim generic window.
const APP_ART = { Finder: "finder", "Visual Studio Code": "vscode", "Visual Studio Code - Insiders": "vscode", VSCodium: "vscodium" };
const APP_MARKS = { Explorer: "folder-open", "File Manager": "folder-open", Cursor: "cursor", Zed: "zed" };
/** `mod` the folder whose icons/ holds them (scripts/sync.sh copies them into Files). @param {string} mod @param {string} name @param {any} t */
export function targetIcon(mod, name, t, size = 16) {
  if (APP_ART[name]) return image(`${mod}/icons/${APP_ART[name]}.svg`).size(size).flex_none();
  return svg(`${mod}/icons/${APP_MARKS[name] ?? "app-window"}.svg`).size(size).flex_none().text_color(APP_MARKS[name] ? t.foreground : t.dim);
}

// At most this tall, so twenty editors scroll and the keys' row stays in view (list.js scrollList).
const OPEN_IN_MAX = 420;
/** The popup's height for `names` (a row saying why when there are none). */
export const openInHeight = (names) => Math.min(OPEN_IN_MAX, 8 + Math.max(1, names.length) * MENU_ROW);

/** An Open in menu opened before the probe has finished: redrawn once it has, so it lists what it found (targetsMenu). */
export function awaitTargets(cx) {
  if (!knownTargets() && /** @type {any} */ (globalThis).t3OpenInTargets) cx.spawn(async (cx) => { await installedTargets(); cx.notify(); });
}

/** Open in's menu, Files' and Details': only picks the app (`choose(name, cx)`); the button beside it opens. No names: `reason`.
 *  `names` are what its button knew as it opened; once the probe has found more (awaitTargets), those. `mod` the folder whose
 *  icons/ hold the apps'. `view.keys` takes the keyboard, `view.at` is the lit row. */
export function targetsMenu(view, mod, names, reason, choose, remote = false) {
  if (names.length) {
    const known = knownTargets();
    if (known) names = remote ? remoteTargets(known) : known;
  }
  const t = theme(), pick = (at, cx) => choose(names[at], cx);
  return focusRoot(view, v_flex().id("open-in-menu").size_full().p(4).bg(t.popover).track_focus(view.keys)
    .on_key_down(menuKeys(view, names, pick))
    .when(!names.length, el => el.child(h_flex().id("open-in-unavailable").min_h(28).px(8).items_center().text_size(14).text_color(t.dim).child(reason ?? "No installed editors found")))
    .when(names.length > 0, el => el.child(scrollList(view, "open-in-list", { count: names.length, row: MENU_ROW, at: view.at, height: Math.min(names.length * MENU_ROW, OPEN_IN_MAX - 8),
      wheeled: (keep) => { if (keep >= 0) view.at = keep; },
      draw: (i) => menuRow(view, t, `open-in-${i}`, { at: [view, "at", i], label: targetLabel(names[i], remote), icon: targetIcon(mod, names[i], t), pick: (cx) => pick(i, cx) })
        .accessibility_label(`Open in ${targetLabel(names[i], remote)}`) }))));
}
