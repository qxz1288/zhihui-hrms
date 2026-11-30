/* Dump key page text for role review. */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const DIR = path.resolve(__dirname, '..');
const stub = () => ({ classList: { add() {}, remove() {}, contains() { return false; }, toggle() {} }, style: {}, dataset: {}, appendChild() {}, insertAdjacentHTML() {}, remove() {}, querySelector() { return null; }, querySelectorAll() { return []; }, setAttribute() {}, addEventListener() {}, focus() {}, innerHTML: '', textContent: '' });
const sb = { console, setTimeout, clearTimeout, setInterval, clearInterval, location: { hash: '' }, localStorage: { getItem: () => null, setItem() {}, removeItem() {} }, innerWidth: 1440, innerHeight: 900, document: { querySelector: () => null, querySelectorAll: () => [], getElementById: () => null, createElement: stub, addEventListener() {}, removeEventListener() {}, body: stub(), documentElement: stub() }, fetch: () => Promise.reject(new Error('x')), getComputedStyle: () => ({ getPropertyValue: () => '' }) };
sb.window = sb;
vm.createContext(sb);
for (const f of ['js/data.js', 'js/ui.js', 'js/views.js']) vm.runInContext(fs.readFileSync(path.join(DIR, f), 'utf8'), sb, { filename: f });
const DB = sb.window.DB, V = sb.window.VIEWS;
const text = (h) => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const base = { role: 'HR', page: 'dashboard', tabAtt: 'record', attDate: DB.today, attStatus: 'all', tabLeave: 'pending', tabSalary: 'payroll', tabReport: 'people', tabSettings: 'users', salaryMonth: '2026-11', orgDept: 3, calDay: DB.today };
for (const role of ['MANAGER', 'EMPLOYEE']) {
  for (const page of ['dashboard', 'attendance', 'leave', 'my-attendance', 'my-leave', 'my-salary', 'org']) {
    try {
      const t = text(V.render({ ...base, role, page }));
      const cut = t.length > 460 ? t.slice(0, 460) + ' …' : t;
      console.log(`\n===== ${role} / ${page} =====\n${cut}`);
    } catch (e) { console.log(`ERR ${role}/${page}: ${e.message}`); }
  }
}
