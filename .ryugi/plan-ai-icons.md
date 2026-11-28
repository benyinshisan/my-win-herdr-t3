# Revised plan: AI space icon + AI rename (after GPT-6.2-Sol audit)

Audit: codex `gpt-6.2-sol` (read-only pane t1y) against AGENTS.md, ADRs, sidebar/storage specs.
Core changes from the audit: owner moves to the resident t3-tabs; the auto-icon source limitation is handled explicitly; context is opt-in; settings shrink to one argv command + fixed timeout; Undo goes through shared/notice; favicon deletion is a separate decision; every mark surface and check layer is listed.

## 1. Owner and entry points

- `t3-tabs` (always mounted) owns both the icon watcher and the `rename-ai` command; `t3-spaces` only renders the mark. This survives Inbox mode, hidden sidebar, other layouts and cold start.
- One command: `t3-tabs.rename-ai:<space-id>` (no id = current space).
- Menu rows: the space context menu in `t3-menu` (next to Rename), the breadcrumb's space menu in `t3-tabs`, and the space menus of Agents/Inbox filters where the target space is known. All run the same command with the target id.
- One key (`keys.json`, e.g. `alt-r`) runs it for the current space. Do **not** add a mod palette entry in the first version.
- Update the name shown next to every mark (`displayName`) in Spaces, breadcrumb, Agents, Inbox cards/rows/filters, Go to, New and Clean up, not just t3-spaces/t3-tabs.

## 2. Settings

`t3.settings` (defaults in `shared/layout-settings.js`, already shared to t3-tabs):

- `aiCommand`: argv array (JSON), default `[]`. Empty = off. The prompt is appended as the last argument; no `sh -c`, so Windows without sh and paths with spaces work. Runs locally; remote folder is prompt text only.
- `aiTimeout` is fixed at 30 s in v1 (no control).
- No `iconAuto` toggle in v1; clearing `aiCommand` disables. Remove the heuristic/hash auto icon.
- Settings page (`t3-chrome` AI section, custom body): one command field (JSON array), Test button with a fixed sample, help text: local execution, permissions, 30 s, output = one emoji (icon) or `emoji name` (rename), privacy note.
- Command contract: stdout one emoji, or `emoji name`; `trim()`; icon boundaries same as `leadingIcon`; name 1-48 chars, no control chars; nonzero/empty/timeout/invalid -> no change.
- `omp` example: `["omp","-p","--mode=json","--no-pty","--smol","--system-prompt","..."]`; the command must print only the emoji/name (wrap `--mode=json` extraction in a script). ACP (`omp acp`) is an optional wrapper behind the same setting.

## 3. Auto icon after a manual rename (source limitation)

- `t3-tabs` watches `spaces()` names. It skips: no `aiCommand`, names already starting with an icon, Home (`Home`/`Home\u200b`), and names it wrote itself (AI icon, Undo) via a `written` map.
- The Herdr API cannot tell a person's rename from an internal folder-name change; document this. The first version prefixes any non-suppressed external name change; clearing `aiCommand` turns it off.
- Every write goes through a helper that records the written name before `space.rename`, so the next tick does not re-prefix it.
- Undo: use `shared/notice.js` (owned by t3-tabs), with the old name restored only if the current name still equals the written name. Works from the sidebar footer, the hidden-sidebar tab bar and the existing Undo key.

## 4. AI rename flow

1. Target id (menu) or active space (key).
2. Context (default): name, folder, machine, branch/repo facts when already read, tab names.
3. Conversations: **opt-in** setting `aiTerminals` (default false). When on: live terminals of that space only, `hc read <terminal> --lines 40`, at most 8 terminals, total cap ~6K; prompt says the excerpts are recent conversation. Settings/Test use a fixed sample, not real terminals.
4. Prompt: "Reply exactly: one emoji, a space, a short name (2-5 words)." Include the context.
5. Latest request per space wins; on return re-check the space exists, the source name/folder is unchanged; then `space.rename` with `icon + " " + name`.
6. Failure/slow: no change; a toast with the error; no retry.
7. Success: toast with Undo (old name); the AI write is recorded as written so the icon watcher skips it.

## 5. Project favicon

- Keep the existing order in v1: name prefix, project favicon, letter/digit, folder. The name icon already wins. Do not bundle the favicon deletion.
- If you later confirm deletion: stop `projectIcon`/`looked`/`lastIcon`/`t3.spaceIcons`, remove `cache/t3-icons/`, keep `t3.projects` records for New/reopen, and verify old names/reopen on the same machine and folder. That is a separate change with its own checks.

## 6. Checks and docs

- `check-tabs` (new): auto icon watcher (fake timers/promises), Home skip, own-write suppression, Undo, AI rename context, latest-request, closed target, invalid output, timeout, no command.
- `check-project`: leading icon/monogram/displayName; keep favicon cases in v1.
- `check-settings`: field/Test/round-trip; `check-menu`: the space menu row; Agents/Inbox menus as applicable.
- Every mark surface above gets a check at its own layer; local/SSH, hidden sidebar, Inbox/Lists, consecutive renames, late results, Undo.
- Bilingual CHANGELOG, user guide/README; `docs/internals/specs/sidebar.md`, `storage.md`; RECIPE only if the rebuild mark rule changes; sync.sh copies/standalone; `check.sh` all passed; demo screenshot at default sidebar width.

## 7. Decisions to confirm

- Is terminal conversation opt-in (audit recommendation) or on by default (your requirement)? Privately, the excerpts are the costly/private part.
- Delete project favicon now or later?
- One `aiCommand` for both icon and rename (audit) or two commands?
- Menu surfaces: space context menu + breadcrumb + Agents/Inbox filters + key; OS menu bar isn't a mod surface.
