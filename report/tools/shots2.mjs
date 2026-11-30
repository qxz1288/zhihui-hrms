// Capture remaining screenshots (finance / GM / ops) through CDP.
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';

const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PORT = 9338;
const OUT = 'E:\\web_program\\report\\shots\\app';
const BASE = 'http://127.0.0.1:5180';
const PROFILE = 'E:\\web_program\\report\\.chrome-profile-shots2';

mkdirSync(OUT, { recursive: true });
try { rmSync(PROFILE, { recursive: true, force: true }); } catch {}

const chrome = spawn(CHROME, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${PROFILE}`,
  '--window-size=1600,1000', '--hide-scrollbars', '--force-device-scale-factor=2',
  'about:blank'
], { stdio: 'ignore' });

async function waitVersion() {
  for (let i = 0; i < 120; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/json/version`);
      if (r.ok) return await r.json();
    } catch {}
    await sleep(200);
  }
  throw new Error('chrome devtools not ready');
}

function connect(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let id = 0;
    const pending = new Map();
    const listeners = [];
    ws.addEventListener('open', () => resolve({
      send(method, params = {}) {
        const mid = ++id;
        ws.send(JSON.stringify({ id: mid, method, params }));
        return new Promise((res, rej) => pending.set(mid, { res, rej }));
      },
      on(fn) { listeners.push(fn); },
      close() { ws.close(); }
    }));
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && pending.has(msg.id)) {
        const { res, rej } = pending.get(msg.id);
        pending.delete(msg.id);
        msg.error ? rej(new Error(msg.error.message)) : res(msg.result);
      } else if (msg.method) listeners.forEach((f) => f(msg));
    });
    ws.addEventListener('error', () => reject(new Error('ws error')));
  });
}

async function main() {
  await waitVersion();
  const t = await (await fetch(`http://127.0.0.1:${PORT}/json/new?url=about:blank`, { method: 'PUT' })).json();
  const cdp = await connect(t.webSocketDebuggerUrl);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 2, mobile: false });

  async function nav(url) {
    const done = new Promise((res) => {
      let settled = false;
      const finish = () => { if (!settled) { settled = true; res(); } };
      cdp.on((m) => { if (m.method === 'Page.loadEventFired') finish(); });
      setTimeout(finish, 8000);
    });
    await cdp.send('Page.navigate', { url });
    await done;
    await sleep(1500);
  }
  async function ev(expr) {
    const r = await cdp.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
    return r.result.value;
  }
  async function shot(name) {
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(`${OUT}\\${name}.png`, Buffer.from(data, 'base64'));
    console.log('saved', name);
  }
  async function login(user, pwd, second) {
    const body = JSON.stringify({ username: user, password: pwd, ...(second ? { secondPassword: second } : {}) });
    await nav(`${BASE}/login`);
    const status = await ev(`fetch('/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:${JSON.stringify(body)}}).then(r=>r.status)`);
    console.log('login', user, status);
    if (status !== 200) throw new Error(`login failed ${user} ${status}`);
  }

  await login('finance', 'Admin@123');
  await nav(`${BASE}/app`);
  await sleep(1500);
  const hasSalary = await ev(`!!document.querySelector('[data-val="salary"]')`);
  console.log('finance nav salary?', hasSalary);
  await ev(`document.querySelector('[data-val="salary"]').click()`);
  await sleep(1600);
  await shot('07-finance-salary');

  await login('gm', 'Admin@123', 'Ops@2026');
  await nav(`${BASE}/app`);
  await sleep(2200);
  await shot('08-gm-dashboard');

  await login('admin', 'Admin@123', 'Ops@2026');
  await nav(`${BASE}/ops`);
  await sleep(1800);
  await shot('09-ops');

  cdp.close();
  chrome.kill();
}

main().then(() => { try { chrome.kill(); } catch {} process.exit(0); })
  .catch((e) => { console.error(e); try { chrome.kill(); } catch {} process.exit(1); });