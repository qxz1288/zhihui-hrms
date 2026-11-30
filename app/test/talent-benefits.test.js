'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { loadConfig } = require('../server/config');
const { createApp } = require('../server/index');

const silent = { info() {}, warn() {}, error() {} };
const PASSWORD = 'Admin@123';
const TODAY = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);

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
  config.secret = 'test-secret-talent-benefits-0123';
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

test('福利：计划、参保、名单与员工可见性', async () => {
  const hr = await login('hr');

  const emp = await api('/api/hr/employees', {
    name: '福利测试', phone: '13900004444', position: '测试工程师',
    deptId: '9999', deptName: '未分配', level: 'P5', hireDate: TODAY, status: '试用',
  }, hr);
  assert.equal(emp.status, 201, JSON.stringify(emp.data));

  const plan = await api('/api/hr/benefits/plans', {
    name: '年度体检', category: '健康', scope: '全员', amount: 800, cycle: '年度',
    description: '每年一次体检',
  }, hr);
  assert.equal(plan.status, 201, JSON.stringify(plan.data));
  const planId = plan.data.item.id;

  const enrolled = await api('/api/hr/benefits/plans/' + planId + '/enroll', { deptId: '9999' }, hr);
  assert.equal(enrolled.status, 201, JSON.stringify(enrolled.data));
  assert.ok(enrolled.data.count >= 1);

  const roster = await api('/api/hr/benefits/plans/' + planId + '/roster', undefined, hr);
  assert.equal(roster.status, 200);
  assert.ok((roster.data.list || []).some((x) => x.name === '福利测试'));

  const plans = await api('/api/hr/benefits', undefined, hr);
  assert.equal(plans.status, 200);
  const row = (plans.data.list || []).find((x) => x.id === planId);
  assert.ok(row.enrolled >= 1);

  const chen = await login('chen');
  const mine = await api('/api/hr/benefits', undefined, chen);
  assert.equal(mine.status, 200);
  assert.equal(mine.data.canManage, false);
  assert.ok((mine.data.list || []).every((x) => x.enrolled === undefined));
});

test('福利：员工不能创建计划', async () => {
  const chen = await login('chen');
  const denied = await api('/api/hr/benefits/plans', { name: 'x', category: 'x' }, chen);
  assert.equal(denied.status, 403);
});