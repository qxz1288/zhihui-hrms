'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { loadConfig } = require('../server/config');
const { createApp } = require('../server/index');

const silent = { info() {}, warn() {}, error() {} };
const PASSWORD = 'Admin@123';

let app;
let base;

function start() {
  return new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
}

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

async function login(username, identity, extra) {
  return api('/api/auth/login', {
    channel: 'password', username, password: PASSWORD, identity, ...(extra || {}),
  });
}

test.before(async () => {
  const config = loadConfig({ dbFile: ':memory:', devMode: true, port: 0 });
  config.secret = 'test-secret-org-0123456789abcdef';
  config.smtp = { host: '' };
  config.companyMailbox = 'office@zhihui.test';
  config.operatorPassword = 'Ops@2026';
  app = createApp(config, silent);
  await start();
  base = `http://127.0.0.1:${app.server.address().port}`;
});

test.after(() => {
  app.server.closeAllConnections?.();
  app.server.close();
});

test('匿名访问组织接口返回 401', async () => {
  const res = await api('/api/org');
  assert.equal(res.status, 401);
});

test('组织接口返回真实部门与成员（不含手机号）', async () => {
  const session = await login('chen', 'employee');
  const res = await api('/api/org', undefined, session.cookie);
  assert.equal(res.status, 200);
  assert.equal(res.data.ok, true);
  assert.ok(res.data.depts.length >= 4);
  assert.ok(res.data.members.length > 0);
  assert.equal(res.data.total, res.data.members.filter((m) => m.status !== '离职').length);
  const member = res.data.members[0];
  assert.equal(Object.prototype.hasOwnProperty.call(member, 'phone'), false);
  const dept = res.data.depts.find((d) => d.id === 3);
  assert.ok(dept, '研发部存在');
  assert.ok(dept.headcount >= 1);
});

test('部门树父子关系正确', async () => {
  const session = await login('hr', 'hr');
  const res = await api('/api/org', undefined, session.cookie);
  const children = res.data.depts.filter((d) => d.parentId === 3);
  assert.ok(children.length >= 1);
  children.forEach((d) => assert.equal(d.parentId, 3));
  const top = res.data.depts.filter((d) => d.parentId === 0);
  assert.ok(top.length >= 2);
});
