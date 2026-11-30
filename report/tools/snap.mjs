// Render a local HTML page to PNG via headless Chrome.
// Usage: node report/tools/snap.mjs <url> <out.png> <width> <height>
import { spawn } from 'node:child_process';
import { writeFileSync, rmSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';

const [url, out, w = '1240', h = '1120'] = process.argv.slice(2);
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PORT = 9340;
const PROFILE = 'E:\\web_program\\report\\.chrome-profile-snap';

try { rmSync(PROFILE, { recursive: true, force: true }); } catch {}
const chrome = spawn(CHROME, [
  '--headless=new', '--disable-gpu', '--no-first-run', `--remote-debugging-port=${PORT}`,
  `--user-data-dir=${PROFILE}`, `--window-size=${w},${h}`, '--hide-scrollbars',
  '--force-device-scale-factor=2', 'about:blank'
], { stdio: 'ignore' });

async function waitVersion() {
  for (let i = 0; i < 120; i++) {
    try { const r = await fetch(`http://127.0.0.1:${PORT}/json/version`); if (r.ok) return; } catch {}
    await sleep(200);
  }
  throw new Error('chrome not ready');
}

function connect(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let id = 0; const pending = new Map(); const listeners = [];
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
        const { res, rej } = pending.get(msg.id); pending.delete(msg.id);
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
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: Number(w), height: Number(h), deviceScaleFactor: 2, mobile: false });
  const done = new Promise((res) => {
    let settled = false;
    const finish = () => { if (!settled) { settled = true; res(); } };
    cdp.on((m) => { if (m.method === 'Page.loadEventFired') finish(); });
    setTimeout(finish, 8000);
  });
  await cdp.send('Page.navigate', { url });
  await done;
  await sleep(800);
  // shrink viewport to exact content height so the PNG has no trailing blank space
  const res = await cdp.send('Runtime.evaluate', {
    expression: 'Math.ceil(document.body.getBoundingClientRect().height) + 2',
    returnByValue: true
  });
  const ch = res.result.value;
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: Number(w), height: ch, deviceScaleFactor: 2, mobile: false });
  await sleep(300);
  const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(out, Buffer.from(data, 'base64'));
  console.log('saved', out, `${w}x${ch}`);
  cdp.close();
}

main().then(() => { try { chrome.kill(); } catch {} process.exit(0); })
  .catch((e) => { console.error(e); try { chrome.kill(); } catch {} process.exit(1); });
