const BASE = 'http://127.0.0.1:5180';
const jar = new Map();

async function req(path, opts = {}) {
  const headers = Object.assign({ Accept: 'application/json' }, opts.headers || {});
  const cookies = [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
  if (cookies) headers.Cookie = cookies;
  let body = opts.body;
  if (body && typeof body !== 'string') {
    headers['Content-Type'] = 'application/json; charset=utf-8';
    body = JSON.stringify(body);
  }
  const res = await fetch(BASE + path, { method: opts.method || 'GET', headers, body, redirect: 'manual' });
  for (const line of res.headers.getSetCookie ? res.headers.getSetCookie() : []) {
    const m = line.match(/^([^=]+)=([^;]*)/);
    if (m) jar.set(m[1], m[2]);
  }
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (e) {}
  return { status: res.status, json, text };
}

async function login(username, password = 'Admin@123') {
  const r = await req('/api/auth/login', { method: 'POST', body: { channel: 'password', mode: 'password', username, password } });
  console.log('login', username, r.status, r.json && r.json.user ? r.json.user.role : (r.json && r.json.message) || '');
  return r;
}

(async () => {
  let r = await req('/');
  console.log('home', r.status);

  await login('hr');
  r = await req('/api/admin/accounts');
  console.log('accounts', r.status, r.json && r.json.list ? r.json.list.length : r.text.slice(0, 80));

  await login('finance');
  for (const p of ['/api/people/me', '/api/people/summary', '/api/people/schedule?month=2026-11', '/api/people/training', '/api/people/performance']) {
    r = await req(p);
    const j = r.json || {};
    console.log(p, r.status, 'canManage=' + j.canManage, 'keys=' + Object.keys(j).slice(0, 8).join(','));
  }
  r = await req('/api/hr/attendance?month=2026-11');
  console.log('finance attendance', r.status, r.json && r.json.records ? r.json.records.length : '');

  await login('manager');
  r = await req('/api/people/schedule?month=2026-11');
  console.log('manager schedule', r.status, 'members=' + (r.json && r.json.members ? r.json.members.length : 0), 'days=' + (r.json && r.json.days ? r.json.days.length : 0));
  r = await req('/api/people/performance');
  console.log('manager performance', r.status, 'goals=' + (r.json && r.json.goals ? r.json.goals.length : 0), 'members=' + (r.json && r.json.members ? r.json.members.length : 0));

  await login('chen');
  r = await req('/api/people/training');
  console.log('employee training', r.status, 'sessions=' + (r.json && r.json.sessions ? r.json.sessions.length : 0));
  r = await req('/api/people/performance');
  console.log('employee performance', r.status, 'goals=' + (r.json && r.json.goals ? r.json.goals.length : 0));
  r = await req('/api/people/schedule');
  console.log('employee schedule', r.status, r.json && r.json.canManage, r.json && r.json.mine ? 'mine' : 'no-mine');
})().catch((e) => { console.error(e); process.exit(1); });