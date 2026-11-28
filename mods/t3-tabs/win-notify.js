import { exec, appHome, window, checking, run } from "herdr";
import { focusAgent } from "./zoom.js";

export function enqueueWinNotify(item) {
  (globalThis.t3WinNotifyQueue ??= []).push(item);
}

export async function drainWinNotify(_cx, deps = { exec, appHome, window, checking, run, focusAgent }) {
  const queue = (globalThis.t3WinNotifyQueue ??= []);
  const items = queue.splice(0);
  if (deps.checking() || deps.window()?.platform !== "windows" || deps.window()?.active !== false) return;
  await Promise.all(items.map(async ({ title, body, level, action }) => {
    const script = `${deps.appHome()}/mods/t3-tabs/win-notify.ps1`;
    const safeTitle = String(title ?? "").replace(/[\r\n]+/g, " ").trim();
    const safeBody = String(body ?? "").replace(/[\r\n]+/g, " ").trim();
    if (!safeTitle && !safeBody) return;
    try {
      const result = await deps.exec(
        "powershell.exe",
        ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-File", script, "-Title", safeTitle || "Herdr", "-Body", safeBody || safeTitle, "-Level", level ?? "info"],
        { timeout: 150000 },
      );
      if (result.code !== 0 || result.stdout.trim() !== "CLICKED" || !action?.name) return;
      if (action.name === "agent.focus" && action.args?.terminal) deps.focusAgent(action.args.terminal);
      else deps.run(action.name, action.args ?? {});
    } catch {}
  }));
}
