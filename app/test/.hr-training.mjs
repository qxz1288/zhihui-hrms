import { JSDOM, CookieJar } from 'jsdom';
const BASE = 'http://127.0.0.1:5180';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const res = await fetch(BASE + '/api/auth/login', {
  method: 'POST', headers: { 'Content-Type': 'application/json; charset=utf-8' },
  body: JSON.stringify({ channel: 'password', mode: 'password', username: 'hr', password: 'Admin@123' }),
});
const raw = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
const cookie = raw.join(';').match(/zhihui_sid=[^;]+/)[0];
const errors = [];
const jar = new CookieJar();
jar.setCookieSync(cookie + '; Path=/', BASE);
const dom = await JSDOM.fromURL(BASE + '/app', {
  cookieJar: jar, runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true,
  beforeParse(window) {
    window.fetch = async (input, init = {}) => {
      const url = new URL(typeof input === 'string' ? input : input.url, BASE).href;
      const out = await fetch(url, Object.assign({}, init, { headers: Object.assign({}, init.headers || {}, { Cookie: cookie }) }));
      console.log('[fetch]', url, out.status);
      if (out.status === 401) console.log('  401!');
      return out;
    };
    window.matchMedia = () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} });
    window.scrollTo = () => {};
    window.addEventListener('error', (e) => errors.push('window:' + e.message));
    window.addEventListener('unhandledrejection', (e) => errors.push('reject:' + (e.reason && e.reason.message)));
    const oe = window.console.error;
    window.console.error = (...a) => { errors.push('console:' + a.join(' ')); oe.apply(window.console, a); };
  },
});
for (let i = 0; i < 60 && !(dom.window.APP && dom.window.APP.state); i += 1) await wait(100);
const w = dom.window;
console.log('start', w.location.pathname, 'role', w.APP.state.role);
w.APP.go('training');
await wait(1800);
console.log('after', w.location.pathname, 'page', w.APP.state.page);
console.log('view', (w.document.querySelector('#view') || {}).textContent.replace(/\s+/g, ' ').slice(0, 160));
console.log('errors', errors.slice(0, 6));
w.close();