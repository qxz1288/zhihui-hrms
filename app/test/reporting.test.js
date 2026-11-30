'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { loadConfig } = require('../server/config');
const { createApp } = require('../server/index');

const silent = { info() {}, warn() {}, error() {} };

let app;
let base;

async function api(pathname, body, cookie, method) {
  const verb = method || (body === undefined ? 'GET' : 'POST');
  const res = await fetch(base + pathname, {
    method: verb,
    headers: { 'Content-Type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  const setCookie = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
  return { status: res.status, data, cookie: (setCookie[0] || '').split(';')[0] };
}

async function login(username) {
  const r = await api('/api/auth/login', { channel: 'password', username, password: 'Admin@123' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return r.cookie;
}

test.before(async () => {
  const config = loadConfig({ dbFile: ':memory:', devMode: true, port: 0 });
  config.secret = 'test-secret-reporting-0123';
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

test('自定义报表：保存、运行、权限与字段白名单', async () => {
  const hr = await login('hr');

  const meta = await api('/api/hr/reports/custom', undefined, hr);
  assert.equal(meta.status, 200, JSON.stringify(meta.data));
  assert.ok((meta.data.sources || []).length >= 4);
  const src = meta.data.sources.find((s) => s.key === 'employees');
  assert.ok(src);

  const created = await api('/api/hr/reports/custom', {
    name: '研发部花名册',
    source: 'employees',
    columns: ['empNo', 'name', 'deptName', 'status'],
    filters: { deptId: '3' },
  }, hr);
  assert.equal(created.status, 201, JSON.stringify(created.data));

  const run = await api(`/api/hr/reports/custom/${created.data.id}/run`, {}, hr);
  assert.equal(run.status, 200, JSON.stringify(run.data));
  assert.equal(run.data.columns.length, 4);
  assert.ok(run.data.rows.length > 0, '应返回研发部员工');

  const adhoc = await api('/api/hr/reports/custom/run', {
    source: 'attendance',
    columns: ['workDate', 'name', 'status'],
    filters: { from: '2000-01-01', to: '2099-12-31' },
  }, hr);
  assert.equal(adhoc.status, 200, JSON.stringify(adhoc.data));
  assert.ok(adhoc.data.rows.length > 0);

  const bad = await api('/api/hr/reports/custom/run', { source: 'employees', columns: ['password_hash'] }, hr);
  assert.equal(bad.status, 400, JSON.stringify(bad.data));

  const chen = await login('chen');
  const denied = await api('/api/hr/reports/custom', undefined, chen);
  assert.equal(denied.status, 403, JSON.stringify(denied.data));
});