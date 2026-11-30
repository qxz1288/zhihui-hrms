/* Static smoke test: render every page for every role without a browser. */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const DIR = path.resolve(__dirname, '..');
const files = ['js/data.js', 'js/ui.js', 'js/views.js', 'js/ai.js'];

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
  location: { hash: '', search: '', pathname: '/design/hrms-prototype-v1.html' },
  localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
  innerWidth: 1440, innerHeight: 900,
  document: {
    querySelector() { return null; },
    querySelectorAll() { return []; },
    getElementById() { return null; },
    createElement() { return stubEl(); },
    addEventListener() {}, removeEventListener() {},
    body: stubEl(),
    documentElement: stubEl()
  },
  fetch: () => Promise.reject(new Error('offline')),
  getComputedStyle: () => ({ getPropertyValue: () => '' })
};
sandbox.window = sandbox;
vm.createContext(sandbox);

for (const f of files) {
  try {
    vm.runInContext(fs.readFileSync(path.join(DIR, f), 'utf8'), sandbox, { filename: f });
  } catch (e) {
    console.log('LOAD FAIL', f, e.message);
    process.exit(1);
  }
}

const DB = sandbox.DB, V = sandbox.VIEWS;
const roles = ['ADMIN', 'HR', 'MANAGER', 'EMPLOYEE'];
const pages = ['dashboard', 'employees', 'org', 'attendance', 'leave', 'salary', 'reports', 'settings', 'my-attendance', 'my-leave', 'my-salary'];
const navPages = {
  ADMIN: pages, HR: pages,
  MANAGER: ['dashboard', 'employees', 'org', 'attendance', 'leave', 'salary', 'reports', 'my-attendance', 'my-leave', 'my-salary'],
  EMPLOYEE: ['dashboard', 'org', 'my-attendance', 'my-leave', 'my-salary']
};
const baseState = {
  q: '', dept: '', status: '', pageNo: 1, attDate: '2026-11-12', attStatus: '',
  attMonth: '2026-11', salaryMonth: '2026-11', orgDept: 3, calDay: '2026-11-12',
  tabAtt: 'record', tabLeave: 'pending', tabSalary: 'payroll', tabReport: 'people', tabSettings: 'users'
};
const tabStates = {
  tabAtt: ['record', 'summary', 'abnormal', 'rule'],
  tabLeave: ['pending', 'all', 'mine'],
  tabSalary: ['payroll', 'standard', 'adjust'],
  tabReport: ['people', 'attendance', 'cost'],
  tabSettings: ['users', 'menus', 'dict', 'oplog', 'loginlog']
};

let fails = 0, renders = 0;
const problems = [];
function check(html, label) {
  renders++;
  if (typeof html !== 'string' || html.length < 80) { problems.push(`${label}: empty/short output`); fails++; return; }
  if (/undefined|\[object Object\]/.test(html)) problems.push(`${label}: contains undefined/[object Object]`);
  if (/NaN/.test(html)) problems.push(`${label}: contains NaN`);
  const opens = (html.match(/<div\b/g) || []).length;
  const closes = (html.match(/<\/div>/g) || []).length;
  if (Math.abs(opens - closes) > 2) problems.push(`${label}: div imbalance ${opens}/${closes}`);
}

for (const role of roles) {
  for (const page of navPages[role]) {
    const state = Object.assign({ role, page }, baseState);
    try {
      const html = V.render(state);
      check(html, `${role}/${page}`);
    } catch (e) { problems.push(`${role}/${page} THROW ${e.message}\n${e.stack.split('\n')[1]}`); fails++; }

    for (const [key, vals] of Object.entries(tabStates)) {
      for (const v of vals) {
        const st = Object.assign({}, state, { [key]: v });
        try { check(V.render(st), `${role}/${page}/${key}=${v}`); }
        catch (e) { problems.push(`${role}/${page}/${key}=${v} THROW ${e.message}`); fails++; }
      }
    }
  }
}

/* drawers */
for (const tab of ['basic', 'job', 'contract', 'attendance', 'salary']) {
  try { check(V.empDrawerBody(DB.byId(5), tab), `drawer/${tab}`); } catch (e) { problems.push(`drawer/${tab} THROW ${e.message}`); fails++; }
}
for (const l of DB.leaves.slice(0, 5)) {
  try { check(V.leaveDetailBody(l), `leave/${l.no}`); } catch (e) { problems.push(`leave/${l.no} THROW ${e.message}`); fails++; }
}
for (const e of [DB.byId(5), DB.byId(12), DB.byId(9)]) {
  for (const m of ['2026-11', '2026-10']) {
    try { check(V.payslipBody(DB.byId(e.id), m), `payslip/${e.id}/${m}`); } catch (err) { problems.push(`payslip THROW ${err.message}`); fails++; }
  }
}

/* data sanity */
const active = DB.activeEmployees();
if (active.length !== 32) problems.push(`active employees = ${active.length} (expected 32)`);
const novDays = DB.monthWorkdays(2026, 11).length;
if (novDays !== 21) problems.push(`Nov workdays = ${novDays} (expected 21)`);
const s = DB.salaryOf(5, '2026-11');
if (!(s.gross > 0 && s.net > 0 && s.net < s.gross)) problems.push('salary math broken: ' + JSON.stringify({ gross: s.gross, net: s.net }));

console.log(JSON.stringify({ renders, fails, active: active.length, novWorkdays: novDays, problems: problems.slice(0, 25) }, null, 2));


