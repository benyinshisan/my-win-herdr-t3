// agentStep walks the active sidebar's order without wrapping at ends, and enters at first/last from Home or null view.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { strip } = require("./check-kit.js");

const src = [
  strip(fs.readFileSync(path.join(__dirname, "store.js"), "utf8")),
  strip(fs.readFileSync(path.join(__dirname, "sidebar.js"), "utf8")),
  strip(fs.readFileSync(path.join(__dirname, "agent-step.js"), "utf8")),
  "globalThis.agentStep = agentStep; globalThis.KEY = KEY;",
].join("\n");

const ctx = vm.createContext({});
vm.runInContext(src, ctx);
const { agentStep, KEY } = ctx;

const layout = (mode) => ({
  id: "root",
  children: [{ id: "sidebar", children: [{ id: "sidebar-lists", active: mode }] }],
});
const read = (data) => (k) => data[k];

// 1. Inbox mode: steps forward/backward and stops at both ends without wrapping.
{
  const root = layout("inbox");
  const spaces = [{ id: "sp1", active: true, machine: null }, { id: "home", active: false, machine: null }];
  const state = { [KEY.home]: "home", [KEY.inboxRows]: { order: ["a", "b", "c"], view: "b" } };
  assert.equal(agentStep(root, read(state), spaces, 1), "c");
  assert.equal(agentStep(root, read(state), spaces, -1), "a");

  state[KEY.inboxRows].view = "c";
  assert.equal(agentStep(root, read(state), spaces, 1), null, "stops at end without wrapping");
  state[KEY.inboxRows].view = "a";
  assert.equal(agentStep(root, read(state), spaces, -1), null, "stops at start without wrapping");
}

// 2. From Home or null view: +1 enters first, -1 enters last; empty order returns null.
{
  const root = layout("inbox");
  const atHome = [{ id: "home", active: true, machine: null }];
  const state = { [KEY.home]: "home", [KEY.inboxRows]: { order: ["a", "b", "c"], view: "b" } };
  assert.equal(agentStep(root, read(state), atHome, 1), "a", "from Home, next opens top card");
  assert.equal(agentStep(root, read(state), atHome, -1), "c", "from Home, prev opens last card");

  const away = [{ id: "sp1", active: true, machine: null }];
  assert.equal(agentStep(root, read({ [KEY.home]: "home", [KEY.inboxRows]: { order: ["a", "b"], view: null } }), away, 1), "a");
  assert.equal(agentStep(root, read({ [KEY.home]: "home", [KEY.inboxRows]: { order: ["a", "b"], view: null } }), away, -1), "b");
  assert.equal(agentStep(root, read({ [KEY.home]: "home", [KEY.inboxRows]: { order: [], view: null } }), away, 1), null);
}

// 3. Lists mode reads agentsRows; unknown view returns null.
{
  const root = layout("lists");
  const spaces = [{ id: "sp1", active: true, machine: null }];
  const state = {
    [KEY.home]: "home",
    [KEY.inboxRows]: { order: ["x"], view: "x" },
    [KEY.agentsRows]: { order: ["m1", "m2"], view: "m1" },
  };
  assert.equal(agentStep(root, read(state), spaces, 1), "m2", "Lists mode uses agentsRows");
  assert.equal(agentStep(root, read(state), spaces, -1), null, "Lists mode stops at start");
  assert.equal(agentStep(root, read({ [KEY.home]: "home", [KEY.agentsRows]: { order: ["m1", "m2"], view: "gone" } }), spaces, 1), null);
}

console.log("ok: shared/agent-step.js steps within active sidebar order, stops at ends, and enters from Home/null.");
