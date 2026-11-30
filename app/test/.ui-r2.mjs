import { JSDOM, CookieJar } from 'jsdom';

const BASE = 'http://127.0.0.1:5185';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function login(username, secondPassword) {
  const res = await fetch(BASE + '/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify({ channel: 'password', mode: 'password', username, password: 'Admin@123', secondPassword }),
  });
  const raw = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
  const m = raw.join(';').match(/zhihui_sid=[^;]+/);
  return { status: res.status, cookie: m ? m[0] : '' };
}

async function open(username, secondPassword) {
  const l = await login(username, secondPassword);
  const errors = [];
  const jar = new CookieJar();
  jar.setCookieSync(l.cookie + '; Path=/', BASE);
  const dom = await JSDOM.fromURL(BASE + '/app', {
    cookieJar: jar, runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true,
    beforeParse(window) {
      window.fetch = async (input, init = {}) => {
        const url = new URL(typeof input === 'string' ? input : input.url, BASE).href;
        const headers = Object.assign({}, init.headers || {}, { Cookie: l.cookie });
        return fetch(url, Object.assign({}, init, { headers }));
      };
      window.matchMedia = () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} });
      window.scrollTo = () => {};
      window.alert = () => {};
      window.addEventListener('error', (e) => errors.push('window:' + e.message));
      window.addEventListener('unhandledrejection', (e) => errors.push('reject:' + (e.reason && e.reason.message)));
      const origError = window.console.error;
      window.console.error = (...args) => { errors.push('console:' + args.join(' ')); origError.apply(window.console, args); };
      window.console.warn = () => {};
    },
  });
  for (let i = 0; i < 60 && !(dom.window.APP && dom.window.APP.state); i += 1) await wait(100);
  await wait(600);
  return { dom, w: dom.window, errors };
}

async function visit(w, page) {
  w.APP.go(page);
  await wait(1200);
  const view = w.document.querySelector('#view');
  const text = (view ? view.textContent : '').replace(/\s+/g, ' ').trim();
  return {
    text,
    rows: view ? view.querySelectorAll('tbody tr').length : 0,
    sessions: view ? view.querySelectorAll('.tr-session').length : 0,
    cards: view ? view.querySelectorAll('.ppl-card').length : 0,
  };
}

let fails = 0;
function ok(cond, label, extra) {
  if (cond) console.log('  ok  ' + label);
  else { fails++; console.log('  FAIL ' + label + (extra !== undefined ? ' :: ' + JSON.stringify(extra) : '')); }
}

(async () => {
  const gm = await open('gm', 'Ops@2026');
  const gmNav = Array.from(gm.w.document.querySelectorAll('.nav a, .nav button')).map((x) => x.textContent.trim()).filter(Boolean);
  ok(gmNav.some((x) => x.includes('培训')), 'GM nav has training', gmNav);
  const gmTr = await visit(gm.w, 'training');
  ok(gmTr.sessions >= 3, 'GM training page renders sessions', gmTr);
  ok(gmTr.text.includes('完成'), 'GM sees roster/completion affordance', gmTr.text.slice(0, 120));
  ok(gm.errors.length === 0, 'GM page no console errors', gm.errors);
  gm.dom.window.close();

  const hr = await open('hr');
  const acc = await visit(hr.w, 'accounts');
  ok(acc.rows >= 7, 'HR accounts page renders rows', acc.rows);
  ok(acc.text.includes('部门经理'), 'account role label merged to 部门经理', acc.text.slice(0, 120));
  ok(hr.errors.length === 0, 'HR pages no console errors', hr.errors);
  hr.dom.window.close();

  const mgr = await open('manager');
  const mtr = await visit(mgr.w, 'training');
  ok(mtr.sessions >= 3, 'manager training page renders sessions', mtr);
  ok(mgr.errors.length === 0, 'manager pages no console errors', mgr.errors);
  mgr.dom.window.close();

  const forgot = await JSDOM.fromURL(BASE + '/forgot', { runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true });
  await wait(600);
  const ftext = forgot.window.document.body.textContent.replace(/\s+/g, ' ');
  ok(/工号/.test(ftext) && /身份证/.test(ftext), 'forgot page renders fields', ftext.slice(0, 100));
  ok(Boolean(forgot.window.document.querySelector('#step-1')), 'forgot page has step1');
  forgot.window.close();

  console.log(fails ? `\n${fails} FAILED` : '\nALL PASS');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });