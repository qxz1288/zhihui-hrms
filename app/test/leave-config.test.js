'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { loadConfig } = require('../server/config');
const { createApp } = require('../server/index');

const silent = { info() {}, warn() {}, error() {} };
const PASSWORD = 'Admin@123';

let app;
let base;
let employeeId;

function start() {
  return new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
}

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

test.before(async () => {
  const config = loadConfig({ dbFile: ':memory:', devMode: true, port: 0 });
  config.secret = 'test-secret-leavecfg-0123456789';
  config.smtp = { host: '' };
  config.companyMailbox = 'office@zhihui.test';
  config.operatorPassword = 'Ops@2026';
  app = createApp(config, silent);
  await start();
  base = `http://127.0.0.1:${app.server.address().port}`;
});

test.after(async () => {
  await new Promise((resolve) => app.server.close(resolve));
  if (typeof app.close === 'function') await app.close();
});

async function login(username, identity) {
  const res = await api('/api/auth/login', { channel: 'password', username, password: PASSWORD, identity });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  return res.cookie;
}

test('假期类型默认种子齐全，并返回使用量', async () => {
  const cookie = await login('hr', 'hr');
  const res = await api('/api/hr/leave-types', undefined, cookie);
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.ok(res.data.types.length >= 5);
  const annual = res.data.types.find((t) => t.code === 'annual');
  assert.equal(annual.name, '年假');
  assert.equal(annual.paid, true);
  assert.equal(typeof annual.usage, 'number');
});

test('可新增、编辑假期类型，编码重复与非法编码被拒绝', async () => {
  const cookie = await login('hr', 'hr');
  const created = await api('/api/hr/leave-types', {
    code: 'study',
    name: '学习假',
    paid: false,
    annualDays: 2,
    minUnit: 1,
    requiresProof: false,
  }, cookie);
  assert.equal(created.status, 201, JSON.stringify(created.data));
  assert.equal(created.data.type.code, 'study');
  assert.equal(created.data.type.paid, false);

  const duplicate = await api('/api/hr/leave-types', { code: 'study', name: '重复' }, cookie);
  assert.equal(duplicate.status, 409);

  const badCode = await api('/api/hr/leave-types', { code: 'Bad Code', name: '非法' }, cookie);
  assert.equal(badCode.status, 400);
  assert.equal(badCode.data.error.field, 'code');

  const updated = await api('/api/hr/leave-types/study', { name: '进修假', annualDays: 3, minUnit: 1 }, cookie, 'PATCH');
  assert.equal(updated.status, 200, JSON.stringify(updated.data));
  assert.equal(updated.data.type.name, '进修假');
  assert.equal(updated.data.type.annualDays, 3);
});

test('新员工按假期类型配置初始化额度', async () => {
  const cookie = await login('hr', 'hr');
  const created = await api('/api/hr/employees', {
    name: '假期配置测试',
    phone: '13900005555',
    email: 'leavecfg@zhihui.com',
    deptName: '研发部 · 后端组',
    position: '后端工程师',
    hireDate: '2026-05-01',
  }, cookie);
  assert.equal(created.status, 201, JSON.stringify(created.data));
  employeeId = created.data.employee.id;
  const detail = await api('/api/hr/employees/' + employeeId + '/balances?year=2026', undefined, cookie);
  assert.equal(detail.status, 200, JSON.stringify(detail.data));
  assert.equal(detail.data.year, 2026);
  const study = detail.data.balances.find((b) => b.type === 'study');
  assert.equal(study.total, 3);
  assert.equal(study.remaining, 3);
});

test('人事可调整员工额度并留痕，非法调整被拒绝', async () => {
  const cookie = await login('hr', 'hr');
  const adjusted = await api('/api/hr/employees/' + employeeId + '/balances/adjust', {
    year: 2026,
    type: 'annual',
    total: 8,
    used: 1,
    reason: '司龄折算补发年假',
  }, cookie);
  assert.equal(adjusted.status, 200, JSON.stringify(adjusted.data));
  assert.equal(adjusted.data.balance.total, 8);
  assert.equal(adjusted.data.balance.remaining, 7);

  const list = await api('/api/hr/employees/' + employeeId + '/balances?year=2026', undefined, cookie);
  const annual = list.data.balances.find((b) => b.type === 'annual');
  assert.equal(annual.total, 8);
  assert.equal(annual.used, 1);
  assert.equal(list.data.logs.length, 1);
  assert.equal(list.data.logs[0].reason, '司龄折算补发年假');

  const overUsed = await api('/api/hr/employees/' + employeeId + '/balances/adjust', {
    year: 2026, type: 'annual', used: 9, reason: '测试超额',
  }, cookie);
  assert.equal(overUsed.status, 400);
  assert.equal(overUsed.data.error.field, 'used');

  const noChange = await api('/api/hr/employees/' + employeeId + '/balances/adjust', {
    year: 2026, type: 'annual', total: 8, used: 1, reason: '没有变化',
  }, cookie);
  assert.equal(noChange.status, 400);

  const shortReason = await api('/api/hr/employees/' + employeeId + '/balances/adjust', {
    year: 2026, type: 'annual', total: 9, reason: '改',
  }, cookie);
  assert.equal(shortReason.status, 400);
  assert.equal(shortReason.data.error.field, 'reason');
});

test('已被引用的假期类型不能删除，未使用的可以删除', async () => {
  const cookie = await login('hr', 'hr');
  const used = await api('/api/hr/leave-types/study', undefined, cookie, 'DELETE');
  assert.equal(used.status, 409);

  const temp = await api('/api/hr/leave-types', { code: 'temp', name: '临时假' }, cookie);
  assert.equal(temp.status, 201);
  const del = await api('/api/hr/leave-types/temp', undefined, cookie, 'DELETE');
  assert.equal(del.status, 200, JSON.stringify(del.data));

  const employee = await login('chen', 'employee');
  const forbidden = await api('/api/hr/leave-types', undefined, employee);
  assert.equal(forbidden.status, 403);
});
