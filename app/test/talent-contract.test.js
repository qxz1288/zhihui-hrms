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

async function login(username, identity) {
  const r = await api('/api/auth/login', { channel: 'password', username, password: PASSWORD, identity });
  assert.equal(r.status, 200, 'login ' + username);
  return r.cookie;
}

test.before(async () => {
  const config = loadConfig({ dbFile: ':memory:', devMode: true, port: 0 });
  config.secret = 'test-secret-talent-contract-0123456';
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

test('合同：到期任务 30/15/7 天幂等生成，可续签', async () => {
  const hr = await login('hr', 'hr');
  const before = await api('/api/hr/tasks', undefined, hr);
  const baseCount = before.data.list.length;

  const added = await api('/api/hr/employees/12/contracts', {
    contractNo: 'HT-TEST-T30', type: '固定期限', startDate: '2026-11-27', endDate: '2026-12-20', status: '生效中',
  }, hr);
  assert.ok([200, 201].includes(added.status), JSON.stringify(added.data));

  await api('/api/hr/tasks', undefined, hr);
  const tasks = await api('/api/hr/tasks', undefined, hr);
  const mine = tasks.data.list.filter((t) => t.title.includes('温言'));
  assert.ok(mine.length >= 3, '应生成 30/15/7 三条任务');
  assert.equal(new Set(mine.map((t) => t.id)).size, mine.length);

  const again = await api('/api/hr/tasks', undefined, hr);
  assert.equal(again.data.list.length, tasks.data.list.length);
  assert.ok(tasks.data.list.length >= baseCount + 3);

  const contracts = await api('/api/hr/employees/12/contracts', undefined, hr);
  const old = contracts.data.contracts.find((c) => c.contractNo === 'HT-TEST-T30');
  assert.ok(old);
  const renewed = await api('/api/hr/contracts/' + old.id + '/renew', {
    startDate: '2026-12-21', endDate: '2029-12-20', type: '固定期限',
  }, hr);
  assert.equal(renewed.status, 200, JSON.stringify(renewed.data));

  const after = await api('/api/hr/employees/12/contracts', undefined, hr);
  assert.equal(after.data.contracts.filter((c) => c.status === '生效中').length, 1);
  assert.ok(after.data.contracts.some((c) => c.contractNo === 'HT-TEST-T30' && c.status === '已续签'));
});

test('合同模板：占位符渲染并输出合同正文', async () => {
  const hr = await login('hr', 'hr');
  const tpl = await api('/api/hr/contracts/templates', undefined, hr);
  assert.equal(tpl.status, 200);
  assert.ok(tpl.data.list.length >= 1);
  const t = tpl.data.list[0];
  assert.ok(Array.isArray(t.fields) && t.fields.includes('employeeName'));

  const employee = await api('/api/hr/employees/12', undefined, hr);
  const contractId = employee.data.contracts && employee.data.contracts[0] && employee.data.contracts[0].id;
  assert.ok(contractId, '员工应有合同');
  const rendered = await api('/api/hr/contracts/' + contractId + '/render', {
    templateId: t.id,
    values: { employeeName: '温言', position: '测试工程师' },
  }, hr);
  assert.equal(rendered.status, 200);
  assert.match(rendered.data.html, /温言/);
});