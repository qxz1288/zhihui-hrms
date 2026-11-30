import { JSDOM, CookieJar } from 'jsdom';

const BASE = 'http://127.0.0.1:5180';
const inbox = [];
let cookie = '';

async function login(username, password = 'Admin@123', secondPassword) {
  const body = { channel: 'password', mode: 'password', username, password };
  if (secondPassword) body.secondPassword = secondPassword;
  const res = await fetch(BASE + '/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8', Accept: 'application/json' },
    body: JSON.stringify(body),
  });
  const raw = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
  const m = raw.join(';').match(/zhihui_sid=[^;]+/);
  cookie = m ? m[0] : '';
  return { status: res.status, cookie };
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function open(username, password, secondPassword) {
  const l = await login(username, password, secondPassword);
  console.log('login', username, l.status, Boolean(l.cookie));
  const errors = [];
  const jar = new CookieJar();
  jar.setCookieSync(cookie + '; Path=/', BASE);
  const dom = await JSDOM.fromURL(BASE + '/app', {
    cookieJar: jar,
    runScripts: 'dangerously',
    resources: 'usable',
    pretendToBeVisual: true,
    beforeParse(window) {
      window.fetch = async (input, init = {}) => {
        const url = new URL(typeof input === 'string' ? input : input.url, BASE).href;
        console.log('[fetch]', url);
        const headers = Object.assign({}, init.headers || {}, { Cookie: cookie });
        const out = await fetch(url, Object.assign({}, init, { headers }));
        console.log('[fetch:done]', url, out.status);
        return out;
      };
      window.matchMedia = () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} });
      window.scrollTo = () => {};
      window.alert = () => {};
      window.prompt = () => '';
      window.addEventListener('error', (e) => errors.push('window:' + e.message));
      window.addEventListener('unhandledrejection', (e) => errors.push('reject:' + (e.reason && e.reason.message)));
      const origError = window.console.error;
      window.console.error = (...args) => { errors.push('console:' + args.join(' ')); origError.apply(window.console, args); };
      window.console.warn = () => {};
    },
  });
  console.log('dom loaded?', Boolean(dom.window.document), dom.window.location.pathname, dom.window.document.title);
  for (let i = 0; i < 60 && !(dom.window.APP && dom.window.APP.state); i += 1) await wait(100);
  const w = dom.window;
  console.log('APP?', Boolean(w.APP), 'errors', errors.slice(0, 3), 'viewLen', (w.document.querySelector('#view') || {}).innerHTML ? w.document.querySelector('#view').innerHTML.length : 0);
  await wait(800);
  return { dom, w, errors };
}

async function visit(w, page) {
  console.log('visit:start', page, 'APP', Boolean(w.APP));
  w.APP.go(page);
  console.log('visit:gone', page);
  await wait(1400);
  console.log('visit:waited', page);
  const view = w.document.querySelector('#view');
  const text = (view ? view.textContent : '').replace(/\s+/g, ' ').trim();
  const counts = {
    rows: view ? view.querySelectorAll('tbody tr').length : 0,
    cells: view ? view.querySelectorAll('.sch-cell').length : 0,
    goals: view ? view.querySelectorAll('.pf-goal').length : 0,
    sessions: view ? view.querySelectorAll('.tr-session').length : 0,
  };
  return { len: text.length, counts, hasEmpty: /加载失败|暂无数据/.test(text) && text.length < 300, sample: text.slice(0, 90) };
}

(async () => {
  const fin = await open('finance');
  const w = fin.w;
  console.log('render eval', w.eval("(function(){try{var h=VIEWS.render({page:'schedule',role:'FINANCE'});return 'len='+h.length}catch(e){return 'ERR '+e.message}})()"));
  console.log('mount eval', w.eval("(function(){try{PEOPLE.mount({page:'schedule',role:'FINANCE'});return 'called'}catch(e){return 'ERR '+e.message}})()"));
  await wait(1500);
  console.log('after mount viewLen', w.document.querySelector('#view').innerHTML.length);
  const nav = ['schedule', 'performance', 'training', 'attendance', 'salary'];
  console.log('FINANCE pages', nav.join(','));
  for (const page of ['dashboard', 'schedule', 'performance', 'training', 'attendance', 'salary']) {
    if (!nav.includes(page)) { console.log('skip', page); continue; }
    const r = await visit(w, page);
    console.log('page', page, r.len, JSON.stringify(r.counts), r.sample);
  }
  console.log('finance errors', fin.errors.slice(0, 5));
  fin.dom.window.close();

  const hr = await open('hr');
  console.log('HR nav', 'accounts,recruitment,onboarding');
  for (const page of ['accounts', 'recruitment', 'onboarding']) {
    const r = await visit(hr.w, page);
    console.log('page', page, r.len, JSON.stringify(r.counts), r.sample);
  }
  console.log('hr errors', hr.errors.slice(0, 5));
  hr.dom.window.close();

  const emp = await open('chen');
  for (const page of ['my-training', 'my-performance']) {
    const r = await visit(emp.w, page);
    console.log('page', page, r.len, JSON.stringify(r.counts), r.sample);
  }
  console.log('employee errors', emp.errors.slice(0, 5));
  emp.dom.window.close();

  const mgr = await open('manager');
  for (const page of ['dashboard', 'schedule', 'performance', 'training']) {
    const r = await visit(mgr.w, page);
    console.log('mgr-page', page, r.len, JSON.stringify(r.counts), r.sample);
  }
  console.log('manager errors', mgr.errors.slice(0, 5));
  mgr.dom.window.close();

  const gm = await open('gm', 'Admin@123', 'Ops@2026');
  const gmNav = Array.from(gm.w.document.querySelectorAll('.nav a, .nav button')).map((x) => x.textContent.trim()).filter(Boolean);
  console.log('GM nav', JSON.stringify(gmNav));
  console.log('GM has training?', /学时|培训/.test(gmNav.join('|')));
  for (const page of ['dashboard', 'reports', 'gm-approvals']) {
    const r = await visit(gm.w, page);
    console.log('gm-page', page, r.len, JSON.stringify(r.counts), r.sample);
  }
  console.log('gm errors', gm.errors.slice(0, 5));
  gm.dom.window.close();
})().catch((e) => { console.error(e); process.exit(1); });