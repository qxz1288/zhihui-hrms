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
  config.secret = 'test-secret-talent-establishment-0123';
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

test('编制：占用统计、超编拦截与特批', async () => {
  const hr = await login('hr');

  const est = await api('/api/hr/recruitment/establishment', undefined, hr);
  assert.equal(est.status, 200, JSON.stringify(est.data));
  const list = est.data.list || [];
  assert.ok(list.length > 0, '应返回部门编制列表');
  const row = list.find((x) => x.plan > 0 && x.available != null && x.available >= 0);
  assert.ok(row, '应存在已设置编制的部门：' + JSON.stringify(list));

  const need = Math.min(99, row.available + 1);
  const blocked = await api('/api/hr/recruitment/requisitions', {
    title: '编制校验测试岗',
    deptId: row.deptId,
    deptName: row.deptName,
    headcount: need,
    reason: '编制校验',
  }, hr);
  assert.equal(blocked.status, 409, JSON.stringify(blocked.data));
  assert.match(String(blocked.data.error && blocked.data.error.message), /编制不足/);

  const forced = await api('/api/hr/recruitment/requisitions', {
    title: '编制校验测试岗',
    deptId: row.deptId,
    deptName: row.deptName,
    headcount: need,
    reason: '编制校验',
    override: true,
    overrideReason: '新业务立项，编制待调整',
  }, hr);
  assert.equal(forced.status, 201, JSON.stringify(forced.data));
  assert.equal(forced.data.item.overPlan, true);
  assert.equal(forced.data.item.overrideReason, '新业务立项，编制待调整');

  const after = await api('/api/hr/recruitment/establishment', undefined, hr);
  const updated = (after.data.list || []).find((x) => String(x.deptId) === String(row.deptId));
  assert.ok(updated.occupied >= row.occupied + need);
});

test('编制：非人事不能读取编制表', async () => {
  const chen = await login('chen');
  const denied = await api('/api/hr/recruitment/establishment', undefined, chen);
  assert.equal(denied.status, 403, JSON.stringify(denied.data));
});