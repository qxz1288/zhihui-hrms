'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { loadConfig } = require('../server/config');
const { createApp } = require('../server/index');

const silent = { info() {}, warn() {}, error() {} };
const PASSWORD = 'Admin@123';
const TODAY = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const after = (days) => {
  const d = new Date(Date.now() + days * 86400000);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};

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
  config.secret = 'test-secret-talent-batch-contract-0123';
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

test('合同批量签署：按部门生成、跳过已有生效合同', async () => {
  const hr = await login('hr');

  const emp = await api('/api/hr/employees', {
    name: '批量签署测试', phone: '13900002222', position: '测试工程师',
    deptId: '9999', deptName: '未分配', level: 'P5', hireDate: TODAY, status: '试用',
    baseSalary: 10000, postSalary: 2000, allowance: 500,
  }, hr);
  assert.equal(emp.status, 201, JSON.stringify(emp.data));

  const tpls = await api('/api/hr/contracts/templates', undefined, hr);
  assert.equal(tpls.status, 200);
  assert.ok((tpls.data.list || []).length > 0);
  const templateId = tpls.data.list[0].id;

  const first = await api('/api/hr/contracts/batch', {
    deptId: '9999', templateId, type: '固定期限', startDate: TODAY, endDate: after(365 * 3),
  }, hr);
  assert.equal(first.status, 201, JSON.stringify(first.data));
  assert.ok(first.data.count >= 1, JSON.stringify(first.data));
  const created = first.data.created.find((x) => x.name === '批量签署测试');
  assert.ok(created, '应包含新建员工：' + JSON.stringify(first.data.created));

  const contracts = await api('/api/hr/employees/' + created.employeeId + '/contracts', undefined, hr);
  assert.equal(contracts.status, 200);
  assert.equal(contracts.data.current.contractNo, created.contractNo);
  assert.equal(contracts.data.current.status, '生效中');

  const second = await api('/api/hr/contracts/batch', {
    deptId: '9999', templateId, type: '固定期限', startDate: TODAY, endDate: after(365 * 3),
  }, hr);
  assert.equal(second.status, 201, JSON.stringify(second.data));
  assert.equal(second.data.count, 0);
  const skipped = second.data.skipped.find((x) => x.name === '批量签署测试');
  assert.ok(skipped && /已有生效合同/.test(skipped.reason));
});

test('合同批量签署：员工无权调用', async () => {
  const chen = await login('chen');
  const denied = await api('/api/hr/contracts/batch', {
    deptId: '9999', startDate: TODAY, endDate: after(365),
  }, chen);
  assert.equal(denied.status, 403, JSON.stringify(denied.data));
});