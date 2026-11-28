const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(__dirname + '/win-notify.js', 'utf8').replace(/^\uFEFF?import .*;\s*$/gm, '').replace(/export /g, '');
const context = vm.createContext({});
vm.runInContext(source, context);
const { enqueueWinNotify, drainWinNotify } = vm.runInContext('({enqueueWinNotify, drainWinNotify})', context);
(async () => {
  const calls = [], actions = [];
  let state = { platform: 'windows', active: false }, checking = false, result = 'CLICKED';
  const deps = { window: () => state, checking: () => checking, appHome: () => 'C:/app', exec: async (...args) => { calls.push(args); return {code: 0, stdout: result}; }, focusAgent: x => actions.push(['focus', x]), run: (name, args) => actions.push([name, args]) };
  async function item(action) { enqueueWinNotify({ title: 'Hello', body: 'World', level: 'info', action }); await drainWinNotify({}, deps); }
  state.active = true; await item(); state.active = false; state.platform = 'linux'; await item(); state.platform = 'windows'; checking = true; await item(); checking = false; assert.equal(calls.length, 0);
  await item({name:'agent.focus',args:{terminal:'remote/t1'}}); assert.deepEqual(actions[0], ['focus','remote/t1']);
  assert.equal(calls[0][1][4], '-File'); assert.equal(calls[0][1][5], 'C:/app/mods/t3-tabs/win-notify.ps1'); assert.equal(calls[0][2].timeout, 150000);
  await item({name:'other',args:{x:1}}); assert.equal(actions[1][0], 'other'); assert.equal(actions[1][1].x, 1);
  result = 'DISMISSED'; await item({name:'other'}); assert.equal(actions.length,2);
  console.log('win-notify checks passed');
})().catch(e => { console.error(e); process.exitCode=1; });
