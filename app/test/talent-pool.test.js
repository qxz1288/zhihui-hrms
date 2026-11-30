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
  config.secret = 'test-secret-talent-pool-0123';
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

test('人才库：录入、检索、推荐到需求', async () => {
  const hr = await login('hr');
  const phone = '13700003333';

  const created = await api('/api/hr/talent-pool', {
    name: '池中小满', phone, position: '前端工程师', expYears: 5,
    currentCompany: '某科技', expectedSalary: 28000, source: '历史候选人',
    skills: 'Vue、TypeScript',
  }, hr);
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const poolId = created.data.item.id;
  assert.equal(created.data.item.status, '可用');

  const found = await api('/api/hr/talent-pool?q=' + encodeURIComponent('小满'), undefined, hr);
  assert.equal(found.status, 200);
  assert.ok((found.data.list || []).some((x) => x.id === poolId));

  const dup = await api('/api/hr/talent-pool', { name: '重复手机号', phone }, hr);
  assert.equal(dup.status, 409, JSON.stringify(dup.data));

  const req = await api('/api/hr/recruitment/requisitions', {
    title: '前端工程师', deptId: '3', deptName: '研发部', headcount: 1, reason: '人才库测试',
  }, hr);
  assert.equal(req.status, 201, JSON.stringify(req.data));

  const invited = await api('/api/hr/talent-pool/' + poolId + '/invite', { reqId: req.data.item.id }, hr);
  assert.equal(invited.status, 201, JSON.stringify(invited.data));
  assert.equal(invited.data.item.name, '池中小满');
  assert.equal(invited.data.item.stage, '新简历');
  assert.equal(invited.data.item.source, '人才库');

  const again = await api('/api/hr/talent-pool/' + poolId + '/invite', { reqId: req.data.item.id }, hr);
  assert.equal(again.status, 409, JSON.stringify(again.data));

  const list = await api('/api/hr/talent-pool', undefined, hr);
  const row = (list.data.list || []).find((x) => x.id === poolId);
  assert.equal(row.status, '已推荐');
  assert.ok(row.lastContactAt);
});

test('人才库：员工无权访问', async () => {
  const chen = await login('chen');
  const denied = await api('/api/hr/talent-pool', undefined, chen);
  assert.equal(denied.status, 403, JSON.stringify(denied.data));
});