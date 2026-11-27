// The layout's settings dialog, opened by t3-tabs (`t3-tabs.settings`). Herdr's own Settings copied (frame/settings/main.js):
// its sizes, type and theme colors as they are there, not T3's, so it reads as Herdr's. What it holds is t3.settings (docs/adr/0009).
import { div, svg } from "gpui-kit";
import { h_flex, v_flex, Select, Popup } from "gpui-base";
import * as fs from "fs/promises";
import { theme, props, closeOverlay, run, shared, setShared, appHome, readTextFile, exec, layout } from "herdr";
import { SETTINGS, t3Settings } from "./layout-settings.js";
import { stopsInit, stop, focusRoot } from "./focus.js";
import { menuKeys, openLit } from "./list.js";
import { menuRow } from "./menu-row.js";
import { sidebarParts } from "./sidebar.js";
import { keyOf, keyMap } from "./tip.js";

const SECTIONS = [
  { id: "home", title: "Home", icon: "mods/t3-chrome/icons/house.svg" },
  { id: "sidebar", title: "Sidebar", icon: "mods/t3-chrome/icons/panel-left.svg" },
  { id: "shortcuts", title: "Shortcuts", icon: "mods/t3-chrome/icons/keyboard.svg" },
];

const SHORTCUT_GROUPS = [
  {
    title: "侧栏与面板",
    items: [
      { title: "开关左侧栏", about: "折叠或展开左侧栏", action: "t3-tabs.toggle-sidebar" },
      { title: "切换 Inbox / Lists 模式", about: "在注意力收件箱与列表间切换（侧栏展开时生效）", action: "t3-tabs.sidebar" },
      { title: "打开 / 关闭详情（Details）", about: "查看目录、本机/远程 VS Code 打开、Actions 与 Review", action: "t3-tabs.details" },
      { title: "打开 / 关闭 Files 文件面板", about: "浏览与搜索当前 Space 的文件树", action: "t3-tabs.files" },
      { title: "打开 / 关闭 Changes 面板（Git 变更）", about: "查看本机与远程 Git 仓库改动、行级 Diff 并支持直接提交", action: "t3-tabs.changes" },
      { title: "开关右侧面板", about: "隐藏或恢复右侧面板并停留在上次页面", action: "t3-tabs.panel" },
      { title: "打开 / 关闭 Review 面板", about: "代码变更与审阅（需额外安装 Review 扩展）", action: "t3-tabs.review", optionalPage: "review" },
    ],
  },
  {
    title: "Inbox 与 Agent 导航",
    items: [
      { title: "收起当前 Agent（Settle）", about: "仅 Inbox 模式且当前 Agent 非运行中时生效；已收起时再按取回", action: "t3-tabs.settle" },
      { title: "撤销 Settle / Snooze / 取消置顶", about: "仅在刚执行后的 5 秒底部提示期内生效", action: "t3-tabs.undo" },
      { title: "下一个 / 上一个 Agent", about: "按当前侧栏顺序切换 Agent（到头不循环）", actions: ["t3-tabs.next", "t3-tabs.prev"] },
      { title: "回到 Home 页面", about: "快速切回安静的 Home 起始页", action: "t3-tabs.home" },
      { title: "打开 Clean up 清理对话框", about: "回收已 Settle 的 Agent、空闲 Shell 与遗留后台进程", action: "t3-tabs.cleanup" },
    ],
  },
  {
    title: "跳转、标签与 Space 管理",
    items: [
      { title: "快速跳转（Go to）", about: "按名称搜索并跳到任意窗格、Agent 或普通程序", action: "mod.open:t3-picker" },
      { title: "新建标签", about: "在当前 Space 新建标签；在 Home 时先选择 Space", action: "t3-tabs.new" },
      { title: "关闭当前标签 / 窗格", about: "执行安全关闭（如有前台程序运行会先弹窗确认）", actions: ["t3-tabs.close-tab", "t3-tabs.close-pane"] },
      { title: "切换下一个 / 上一个标签", about: "在当前 Space 显示的标签间循环切换", actions: ["t3-tabs.tab-next", "t3-tabs.tab-prev"] },
      { title: "直达第 1–9 个标签", about: "按序号快速切换到对应标签", action: "t3-tabs.tab:1", range: true },
      { title: "切换下一个 / 上一个 Space", about: "跨 Space 切换工作区（跳过 Home）", actions: ["t3-tabs.space-next", "t3-tabs.space-prev"] },
      { title: "直达第 1–9 个 Space", about: "按序号快速切换 Space", action: "t3-tabs.space:1", range: true },
    ],
  },
  {
    title: "布局与系统常用",
    items: [
      { title: "打开 Herdr T3 设置", about: "打开本设置窗口（Home、Sidebar 与快捷键说明）", action: "t3-tabs.settings" },
      { title: "循环切换布局", about: "在 herdr-t3 / board / main 等布局之间切换", action: "layout.switch" },
      { title: "打开命令面板", about: "搜索并执行所有 Herdr 命令", action: "app.palette" },
      { title: "打开 Herdr 应用设置", about: "外观主题、字体、机器管理、提醒与更新", action: "app.settings" },
      { title: "向右 / 向下分屏", about: "在当前标签页内拆分新终端窗格", actions: ["pane.split:right", "pane.split:down"] },
      { title: "缩放 / 还原当前窗格", about: "临时全屏显示当前分屏窗格", action: "pane.zoom" },
      { title: "终端内搜索", about: "搜索当前终端屏幕与历史滚动缓冲区", action: "terminal.search" },
      { title: "紧急重置布局与快捷键", about: "Herdr 内置逃生热键（不可覆盖），回到默认 main 布局", fixed: "Ctrl+Alt+Shift+Esc" },
    ],
  },
];

function hasLayoutBlock(node, id) {
  if (!node) return false;
  if (node.id === id) return true;
  return (node.children ?? []).some((c) => hasLayoutBlock(c, id));
}

function buildShortcutGroups() {
  const needed = [];
  for (const g of SHORTCUT_GROUPS) {
    for (const item of g.items) {
      if (item.action) needed.push(item.action);
      if (item.actions) needed.push(...item.actions);
    }
  }
  const map = keyMap(needed), root = layout();
  return SHORTCUT_GROUPS.map((g) => ({
    title: g.title,
    items: g.items.map((item) => {
      if (item.optionalPage && !hasLayoutBlock(root, item.optionalPage)) {
        return { title: item.title, about: item.about, badges: ["未安装扩展"] };
      }
      let badges;
      if (item.fixed) badges = [item.fixed];
      else if (item.actions) {
        const out = item.actions.map((a) => map[a]).filter(Boolean);
        badges = out.length ? out : ["未绑定"];
      } else {
        const k = map[item.action];
        badges = k ? [item.range ? k.replace(/1$/, "1..9") : k] : ["未绑定"];
      }
      return { title: item.title, about: item.about, badges };
    }),
  }));
}
// A row's value is t3.settings' `key`, unless it has `get` and `set`: what the sidebar shows is the layout's own stack, which
// its key (`also`, named in the hint as keys.json binds it) switches too, so it's read from there each time and never copied into t3.settings.
const ROWS = [
  { section: "home", key: "afterAway", title: "After putting away", about: "Settling, snoozing or dragging away the agent in view.", options: () => [["home", "Home"], ["next", "Next card"]] },
  { section: "home", key: "homeMod", title: "Home shows", about: "A terminal, or a mod that offers itself with \"home\": true in its mod.json.", options: (view) => view.homeMods },
  { section: "sidebar", key: "sidebarShows", title: "Sidebar shows", about: "The Inbox, or the Spaces and Agents lists.", also: "t3-tabs.sidebar", options: () => [["inbox", "Inbox"], ["lists", "Lists"]],
    get: () => sidebarParts(layout()).stack?.active ?? "lists", set: (child) => run("layout.select", { stack: "sidebar-lists", child }) },
];
// Home as a shell, not a mod (homeMod null): an agent started there turns that space into an ordinary one (t3-tabs/navigation.js).
const TERMINAL = [null, "Terminal"];

export function initSettings(view, cx) {
  view.keys = cx.focus_handle();
  view.keys.focus();
  stopsInit(view, cx, "modal");
  view.homeMods = [];
  view.section = SECTIONS[0].id;
  // The row whose menu is open, and each row's handles: its button's, and its menu's while open.
  view.picking = null;
  view.pickAt = -1;
  view.pick = Object.fromEntries(ROWS.map((r) => [r.key, { focus: cx.focus_handle(), keys: cx.focus_handle() }]));
  view.shortcutGroups = buildShortcutGroups();
  findHomeMods(view, cx);
}

// The mods that can be Home: `"home": true` in their mod.json.
// The layout's own page reads Default, as its title is Home's own name; Terminal comes next.
async function findHomeMods(view, cx) {
  const dir = `${appHome()}/mods`;
  let names = await fs.readdir(dir).catch(() => null);
  if (!names) names = (await exec("ls", [dir]).catch(() => null))?.stdout.split(/\r?\n/).filter(Boolean) ?? [];
  const found = (await Promise.all(names.map(async (name) => {
    try { return { name, ...JSON.parse(await readTextFile(`${dir}/${name}/mod.json`) ?? "{}") }; } catch { return null; }
  }))).filter((m) => m?.home);
  view.homeMods = found.map((m) => [m.name, m.name === "t3-home" ? "Default" : m.title ?? m.name]).sort((a, b) => Number(b[0] === "t3-home") - Number(a[0] === "t3-home") || a[1].localeCompare(b[1]));
  view.homeMods.splice(view.homeMods[0]?.[0] === "t3-home" ? 1 : 0, 0, TERMINAL);
  cx.notify();
}

export function settingsView(view) {
  const t = theme(), now = t3Settings(), done = () => closeOverlay(props().overlay);
  // What Home shows changes at once, as the person picking it expects to see.
  const pick = (key, value) => {
    setShared(SETTINGS, { ...shared(SETTINGS), [key]: value });
    if (key === "homeMod") run("t3-tabs.home-mod");
  };
  // Herdr's row: what it is on the left, the control on the right.
  const row = (r) => {
    const key = r.also && keyOf(r.also);
    return h_flex().w_full().gap(16).py(12).items_center().border_b(1).border_color(t.border)
      .child(v_flex().flex_1().min_w(0).gap(3)
        .child(div().text_size(14).text_color(t.foreground).child(r.title))
        .child(div().text_size(12.5).line_height("18px").text_color(t.dim).child(key ? `${r.about} ${key} switches it too.` : r.about)))
      .child(menu(r));
  };
  // The layout's menu, as the agents list's sort menu, on the kit's Select as the Snooze unit's: hung 4px under the button, as
  // wide; nothing lit until a key or the pointer gets there; ↑/↓, Home, End, typeahead, Enter or Space, Esc; the one in use ticked.
  const menu = (r) => {
    const value = r.get ? r.get() : now[r.key];
    const options = r.options(view), id = `st-${r.key}`, label = options.find(([v]) => v === value)?.[1] ?? value;
    const { focus, keys } = view.pick[r.key], open = view.picking === r.key;
    // Opened by keys (Enter or Space on the button: no press), its first row lit; by the pointer, none (list.js openLit).
    const show = (on, keys = false) => { view.picking = on ? r.key : null; view.pickAt = openLit(on && keys); };
    const choose = (picked) => {
      show(false);
      focus.focus();
      if (picked === value) return;
      if (r.set) r.set(picked);
      else pick(r.key, picked);
    };
    const trigger = stop(view, t, id, h_flex().id(id).w_full().h(32).px(11).gap(8).rounded(8).border_1().border_color(t.border).bg(t.raised).items_center().cursor_pointer()
      .hover((s) => s.bg(t.hover)).on_hover((on) => { view.overPick = on ? r.key : null; })
      .role("button").accessibility_label(`${r.title}: ${label}`)
      .on_mouse_down("left", () => { view.pickPress = true; })
      .on_click((_e, cx) => {
        show(!open, !view.pickPress);
        view.pickPress = false;
        (open ? focus : keys).focus();
        cx.notify();
      })
      .child(div().flex_1().min_w(0).truncate().text_size(13.5).text_color(t.foreground).child(label))
      .child(svg("mods/t3-chrome/icons/chevron-down.svg").size(14).mr(-4).flex_none().text_color(t.muted)), 8, { handle: focus });
    const list = v_flex().id(`${id}-menu`).w(220).mt(4).p(4).rounded(8).bg(t.popover).border_1().border_color(t.border).shadow_lg().text_size(14)
      .track_focus(keys)
      // The trigger's own click toggles, so a press on it isn't "elsewhere".
      .on_mouse_down_out((_e, cx) => { if (view.overPick !== r.key) { show(false); cx.notify(); } })
      // Its Esc here, before the dialog's own, which would close it.
      .on_key_down(menuKeys(view, options.map(([, l]) => l), (at) => choose(options[at][0]), { at: "pickAt", close: () => { show(false); focus.focus(); } }))
      .children(options.map(([v, name], i) => menuRow(view, t, `${id}-${v ?? "terminal"}`, { at: [view, "pickAt", i], label: name,
        trail: v === value ? svg("mods/t3-chrome/icons/check.svg").size(14).flex_none().text_color(t.foreground) : null, pick: (cx) => { choose(v); cx.notify(); } })
        .role("list_box_option").aria_selected(v === value)));
    return Select.new(id).w(220).flex_none().accessibility_label(r.title).open(open).track_focus(focus).content_focus_handle(keys)
      .on_open_change((on, cx) => { show(on); cx.notify(); })
      .child(Popup.new(`${id}-popup`, trigger).w_full().when(open, (el) => el.content(list)));
  };
  const nav = v_flex().flex_none().w(190).h_full().p(10).gap(2).border_r(1).border_color(t.border)
    .child(div().px(10).pt(6).pb(12).text_size(16).font_semibold().text_color(t.foreground).child("Herdr T3"))
    // Herdr's nav: the section shown on the raised fill, its icon in the accent; another muted, lit hovered. A click shows it.
    .children(SECTIONS.map((s) => {
      const on = view.section === s.id, id = `st-s-${s.id}`;
      return stop(view, t, id, h_flex().id(id).gap(10).px(10).py(7).items_center().rounded(7).cursor_pointer()
        .when(on, (el) => el.bg(t.raised)).when(!on, (el) => el.hover((st) => st.bg(t.hover)))
        .role("tab").aria_selected(on).accessibility_label(s.title)
        .on_click((_e, cx) => { view.section = s.id; view.picking = null; cx.notify(); })
        .child(svg(s.icon).size(15).text_color(on ? t.accent : t.muted))
        .child(div().flex_1().text_size(13.5).text_color(on ? t.foreground : t.muted).child(s.title)), 7);
    }));
  const section = SECTIONS.find((s) => s.id === view.section) ?? SECTIONS[0];
  const shortcutsBody = () => {
    const groups = view.shortcutGroups ?? (view.shortcutGroups = buildShortcutGroups());
    const keycap = (text, dim) => div().flex_none().px(8).py(3).rounded(6).border_1().border_color(t.border)
      .bg(dim ? t.surface : t.raised).text_size(11.5).font_medium().text_color(dim ? t.dim : t.foreground).child(text);
    const shortcutRow = (item) => h_flex().w_full().gap(12).py(9).items_center().border_b(1).border_color(t.border)
      .child(v_flex().flex_1().min_w(0).gap(2)
        .child(div().text_size(13.5).text_color(t.foreground).child(item.title))
        .when(Boolean(item.about), (el) => el.child(div().text_size(12).line_height("17px").text_color(t.dim).child(item.about))))
      .child(h_flex().flex_none().gap(6).items_center().children(item.badges.map((b) => keycap(b, b === "未绑定" || b === "未安装扩展"))));
    return v_flex().id("st-shortcuts-scroll").flex_1().min_h(0).w_full().pr(6).overflow_y_scrollbar().gap(16)
      .children(groups.map((g) =>
        v_flex().w_full()
          .child(div().pt(4).pb(6).text_size(12).font_semibold().text_color(t.accent).child(g.title))
          .children(g.items.map(shortcutRow))
      ))
      .child(div().pt(2).pb(8).text_size(12).line_height("18px").text_color(t.dim)
        .child("提示：按键读取自 ~/.config/herdr-app/keys.json（Windows 改用 Alt / Ctrl+Shift 组合，避开 Win 键与 Ctrl+Alt 外部热键冲突）。"));
  };
  return focusRoot(view, h_flex().id("settings").track_focus(view.keys).w_full().h(620).min_h(0).items_start()
    .on_key_down((e, cx) => {
      if (e.key !== "escape") return;
      done();
      cx.stop_propagation();
    })
    .child(nav)
    .child(v_flex().flex_1().min_w(0).h_full().px(28).py(22)
      .child(div().flex_none().pt(6).pb(8).text_size(12).font_semibold().text_color(t.dim).child(section.title.toUpperCase()))
      .when(section.id === "shortcuts", (el) => el.child(shortcutsBody()))
      .when(section.id !== "shortcuts", (el) => el.children(ROWS.filter((r) => r.section === section.id).map(row)))));
}
