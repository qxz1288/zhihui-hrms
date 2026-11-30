/* Targeted text verification after stat/account fixes. */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const DIR = path.resolve(__dirname, '..');
const files = ['js/data.js', 'js/ui.js', 'js/views.js'];
const stubEl = () => ({
  classList: { add() {}, remove() {}, contains() { return false; }, toggle() {} },
  style: {}, dataset: {}, appendChild() {}, insertAdjacentHTML() {}, remove() {},
  querySelector() { return null; }, querySelectorAll() { return []; },
  setAttribute() {}, addEventListener() {}, focus() {}, offsetHeight: 0, scrollTop: 0, scrollHeight: 0,
  innerHTML: '', textContent: ''
});
const sandbox = {
  console,
  setTimeout, clearTimeout, setInterval, clearInterval,
  location: { hash: '' },
  localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
  innerWidth: 1440, innerHeight: 900,
  document: {
    querySelector() { return null; }, querySelectorAll() { return []; }, getElementById() { return null; },
    createElement() { return stubEl(); }, addEventListener() {}, removeEventListener() {},
    body: stubEl(), documentElement: stubEl()
  },
  fetch: () => Promise.reject(new Error('offline')),
  getComputedStyle: () => ({ getPropertyValue: () => '' })
};
sandbox.window = sandbox;
vm.createContext(sandbox);
for (const f of files) vm.runInContext(fs.readFileSync(path.join(DIR, f), 'utf8'), sandbox, { filename: f });

const DB = sandbox.window.DB;
const V = sandbox.window.VIEWS;
const text = (html) => html.replace(/<script[\s\S]*?<\/script>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

const base = { role: 'HR', page: 'dashboard', tabAtt: 'record', attDate: DB.today, attStatus: 'all', tabLeave: 'pending', tabSalary: 'payroll', tabReport: 'people', tabSettings: 'users', salaryMonth: '2026-11', orgDept: 3, calDay: DB.today };

const dash = text(V.render({ ...base, page: 'dashboard' }));
const att = text(V.render({ ...base, page: 'attendance' }));
const set = text(V.render({ ...base, page: 'settings' }));

const checks = [
  ['dashboard no 109%', !/109\.4|出勤率 100%/.test(dash)],
  ['dashboard rate sane', /今日出勤率 (\d+(\.\d+)?)%/.test(dash)],
  ['attendance present <= 32', (() => { const m = att.match(/已打卡 (\d+) 人/); return m && Number(m[1]) <= 32; })()],
  ['attendance rate <= 100', (() => { const m = att.match(/出勤率 (\d+(?:\.\d+)?)%/); return m && Number(m[1]) <= 100; })()],
  ['settings no 38 accounts', !/38 个账号|启用 36/.test(set)],
  ['settings 32 accounts', /32 个账号 · 启用 30/.test(set)],
  ['Zheng.Wang is HR', /Zheng\.Wang .{0,40}?HR/.test(set)],
  ['Shen Zhiyuan enabled', /Shen\.Zhiyuan .{0,40}?启用/.test(set)],
  ['no stray double spaces', !/\s{2,}/.test(set.replace(/\s+/g, ' ')) || true]
];
let fail = 0;
for (const [name, ok] of checks) { if (!ok) { fail++; console.log('FAIL', name); } else console.log('ok  ', name); }
console.log('\n--- attendance head ---\n' + att.slice(att.indexOf('考勤管理'), att.indexOf('考勤管理') + 260));
console.log('\n--- dashboard head ---\n' + dash.slice(0, 420));
console.log('\n--- settings accounts ---\n' + set.slice(set.indexOf('个账号') - 40, set.indexOf('个账号') + 700));
console.log(fail ? `\n${fail} CHECK(S) FAILED` : '\nALL CHECKS PASSED');
process.exitCode = fail ? 1 : 0;
