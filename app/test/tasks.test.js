'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { loadConfig } = require('../server/config');
const { createApp } = require('../server/index');

const silent = { info() {}, warn() {}, error() {} };
const PASSWORD = 'Admin@123';

let app;
let base;

async function api(pathname, body, cookie) {
  const res = await fetch(base + pathname, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'Content-Type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  const setCookie = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
  return { status: res.status, data, cookie: (setCookie[0] || '').split(';')[0] };
}

async function login(username) {
  const r = await api('/api/auth/login', { channel: 'password', username, password: PASSWORD });
  assert.equal(r.status, 200, 'login ' + username + ': ' + JSON.stringify(r.data));
  return r.cookie;
}

test.before(async () => {
  const config = loadConfig({ dbFile: ':memory:', devMode: true, port: 0 });
  config.secret = 'test-secret-tasks-0123456789';
  config.smtp = { host: '' };
  config.companyMailbox = 'office@zhihui.test';
  config.operatorPassword = 'Ops@2026';
  app = createApp(config, silent);
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${app.server.address().port}`;
});

test.after(async () => {
  await new Promise((resolve) => app.server.close(resolve));
});

test('hr sees aggregated tasks with counts', async () => {
  const cookie = await login('hr');
  const r = await api('/api/people/tasks', undefined, cookie);
  assert.equal(r.status, 200);
  assert.ok(Array.isArray(r.data.items), 'items array');
  assert.ok(r.data.counts && typeof r.data.counts.all === 'number');
  assert.equal(r.data.counts.all, r.data.items.length);
});

test('manager sees own department tasks only', async () => {
  const cookie = await login('manager');
  const r = await api('/api/people/tasks', undefined, cookie);
  assert.equal(r.status, 200);
  assert.ok(Array.isArray(r.data.items));
  for (const it of r.data.items) {
    if (it.kind === 'leave' || it.kind === 'contract' || it.kind === 'probation') {
      assert.ok(!/运营部/.test(it.meta || ''), 'no cross-department item: ' + JSON.stringify(it));
    }
  }
});

test('employee does not see department-wide approvals', async () => {
  const cookie = await login('chen');
  const r = await api('/api/people/tasks', undefined, cookie);
  assert.equal(r.status, 200);
  assert.equal(r.data.counts.leave || 0, 0, 'employee should not see leave approvals');
  assert.equal(r.data.counts.appeal || 0, 0, 'employee should not see appeals');
  for (const it of r.data.items) {
    assert.notEqual(it.kind, 'leave');
    assert.notEqual(it.kind, 'appeal');
  }
});

test('anonymous is rejected', async () => {
  const r = await api('/api/people/tasks');
  assert.equal(r.status, 401);
});