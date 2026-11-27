// File menus and Files use the same paths and directory listings (POSIX sh + Windows PowerShell).
import { sortEntries } from "./file-tree.js";

/** `a/b`: either may be "" (the space's folder, or a path from it). */
export const join = (a, b) => !a ? b : !b ? a : `${a.replace(/[\\/]+$/, "")}/${b}`;

// A folder's entries, NUL-separated kind and name, `.git` left out (as Herdr's files mod lists them).
export const LIST = 'for p in "$1"/* "$1"/.[!.]* "$1"/..?*; do [ -e "$p" ] || [ -L "$p" ] || continue; n=${p##*/}; [ "$n" = .git ] && continue; if [ -d "$p" ]; then k=d; else k=f; fi; printf "%s\\0%s\\0" "$k" "$n"; done; test -d "$1"';

// The listing script's output: a kind (d or f) and a name, each ended by NUL; in file-tree.js's order.
export function parseListing(stdout) {
  const fields = stdout.split("\0"), out = [];
  for (let i = 0; i + 1 < fields.length; i += 2) out.push({ name: fields[i + 1], dir: fields[i] === "d" });
  return sortEntries(out);
}

const psQuote = (s) => `'${String(s).replace(/['‘’‚‛]/g, "$&$&")}'`;

async function listWindowsDirectory(exec, dir, on) {
  const winDir = dir.replace(/\//g, "\\");
  const cmd = "[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); & { param($p) @(Get-ChildItem -LiteralPath $p -Force -ErrorAction Stop | Where-Object Name -ne '.git' | ForEach-Object { @{ name=$_.Name; dir=($_.PSIsContainer -and (-not ($_.Attributes -band [IO.FileAttributes]::ReparsePoint) -or -not $_.LinkType -or ($_.Target -and [IO.Directory]::Exists(([IO.Path]::Combine([IO.Path]::GetDirectoryName($_.FullName), $_.Target[0])))))) } }) | ConvertTo-Json -Compress } " + psQuote(winDir);
  const r = await exec("powershell", ["-NoProfile", "-Command", cmd], { on }).catch((e) => ({ code: 1, stdout: "", stderr: String(e?.message ?? e) }));
  if (r.code !== 0) return { code: r.code, entries: [], stderr: r.stderr || `Listing it ended with code ${r.code}.` };
  const raw = r.stdout.trim();
  if (!raw) return { code: 0, entries: [], stderr: "" };
  try {
    const parsed = JSON.parse(raw);
    const arr = Array.isArray(parsed) ? parsed : [parsed];
    return { code: 0, entries: sortEntries(arr.map((e) => ({ name: e.name, dir: Boolean(e.dir) }))), stderr: "" };
  } catch (e) {
    return { code: 1, entries: [], stderr: String(e?.message ?? e) };
  }
}

/**
 * Lists one directory locally or remotely, choosing PowerShell on Windows and `sh` elsewhere.
 * @param {any} exec
 * @param {string} dir
 * @param {string | null | undefined} on
 * @param {string | undefined} platform
 */
export async function listDirectory(exec, dir, on, platform) {
  if (!on && platform === "windows") return listWindowsDirectory(exec, dir, on);
  let r;
  try {
    r = await exec("sh", ["-c", LIST, "files", dir], { on });
  } catch (e) {
    if (on && String(e).includes("cannot start sh")) return listWindowsDirectory(exec, dir, on);
    return { code: 1, entries: [], stderr: String(e?.message ?? e) };
  }
  if (r.code !== 0) return { code: r.code, entries: [], stderr: r.stderr || `Listing it ended with code ${r.code}.` };
  return { code: 0, entries: parseListing(r.stdout), stderr: "" };
}
