// Capture screenshots of the running HRMS app through the Chrome DevTools Protocol.
// Usage: node report/tools/shots.mjs
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';

const EDGE = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PORT = 9333;
const OUT = 'E:\\web_program\\report\\shots\\app';
const BASE = 'http://127.0.0.1:5180';
const PROFILE = 'E:\\web_program\\report\\.edge-profile';

mkdirSync(OUT, { recursive: true });
try { rmSync(PROFILE, { recursive: true, force: true }); } catch {}

const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${PROFILE}`,
  '--window-size=1600,1000', '--hide-scrollbars', '--force-device-scale-factor=2',
  'about:blank'
], { stdio: 'ignore' });

async function waitVersion() {
  for (let i = 0; i < 100; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/json/version`);
      if (r.ok) return await r.json();
    } catch {}
    await sleep(200);
  }
  throw new Error('edge devtools not ready');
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
  const ver = await waitVersion();
  const t = await (await fetch(`http://127.0.0.1:${PORT}/json/new?url=about:blank`, { method: 'PUT' })).json();
  const cdp = await connect(t.webSocketDebuggerUrl);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: 1600, height: 1000, deviceScaleFactor: 2, mobile: false
  });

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

  async function ev(expr, awaitPromise = true) {
    const r = await cdp.send('Runtime.evaluate', { expression: expr, awaitPromise, returnByValue: true });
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

  // 1. login page (no auth)
  await nav(`${BASE}/login`);
  await shot('01-login');

  // 2. employee workbench + attendance
  await login('chen', 'Admin@123');
  await nav(`${BASE}/app`);
  await sleep(1200);
  await shot('02-employee-dashboard');
  await ev(`document.querySelector('[data-val="my-attendance"]').click()`);
  await sleep(1000);
  await shot('03-my-attendance');

  // 3. manager approvals
  await login('manager', 'Admin@123');
  await nav(`${BASE}/app`);
  await sleep(1200);
  await shot('04-manager-dashboard');
  await ev(`document.querySelector('[data-val="leave"]').click()`);
  await sleep(1200);
  await shot('05-manager-leave');

  // 4. HR: staff and salary
  await login('hr', 'Admin@123');
  await nav(`${BASE}/app`);
  await sleep(1200);
  await ev(`document.querySelector('[data-val="employees"]').click()`);
  await sleep(1200);
  await shot('06-hr-employees');
  await ev(`document.querySelector('[data-val="salary"]').click()`);
  await sleep(1400);
  await shot('07-hr-salary');

  // 5. GM cockpit (needs secondary password)
  await login('gm', 'Admin@123', 'Ops@2026');
  await nav(`${BASE}/app`);
  await sleep(1800);
  await shot('08-gm-dashboard');

  // 6. ops console (admin, secondary password)
  await login('admin', 'Admin@123', 'Ops@2026');
  await nav(`${BASE}/ops`);
  await sleep(1500);
  await shot('09-ops');

  cdp.close();
  edge.kill();
}

main().then(() => { try { edge.kill(); } catch {} process.exit(0); })
  .catch((e) => { console.error(e); try { edge.kill(); } catch {} process.exit(1); });