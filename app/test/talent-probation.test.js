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
  config.secret = 'test-secret-talent-probation-012345';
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

test('试用期：30/60/90 自动建档，评价后可转正', async () => {
  const hr = await login('hr', 'hr');

  const staff = await api('/api/hr/employees', {
    name: '试用测试员', phone: '13900002222', deptId: '3', deptName: '研发部',
    position: '测试工程师', hireDate: '2026-08-20', status: '试用', level: 'P5',
    baseSalary: 15000, postSalary: 3000,
  }, hr);
  assert.equal(staff.status, 201);
  const empId = (staff.data.employee && staff.data.employee.id) || staff.data.employeeId;
  assert.ok(empId > 0, '应返回员工 ID');

  const list = await api('/api/hr/probation', undefined, hr);
  assert.equal(list.status, 200);
  const reviews = list.data.list.filter((r) => r.employeeId === empId);
  assert.deepEqual(reviews.map((r) => r.stage).sort((a, b) => a - b), [30, 60, 90]);

  // 员工自评 30 天
  const self = await api('/api/hr/probation/' + empId + '/reviews', {
    stage: 30, selfSummary: '完成入职培训，独立承担两个模块测试',
  }, hr);
  assert.equal(self.status, 200);
  assert.equal(self.data.item.status, '待上级');

  // 上级评价 30 天
  const mgr = await api('/api/hr/probation/' + empId + '/reviews', {
    stage: 30, managerSummary: '上手快，用例设计需加强', score: 4, recommendation: '通过',
  }, hr);
  assert.equal(mgr.status, 200);
  assert.equal(mgr.data.item.status, '待HR');

  // 90 天评价 + 决策
  await api('/api/hr/probation/' + empId + '/reviews', {
    stage: 90, managerSummary: '可独立负责项目', score: 4.5, recommendation: '通过',
  }, hr);
  const decision = await api('/api/hr/probation/' + empId + '/decision', {
    recommendation: '通过', comment: '试用期表现符合预期',
  }, hr);
  assert.equal(decision.status, 200);

  const detail = await api('/api/hr/employees/' + empId, undefined, hr);
  assert.equal(detail.data.employee.status, '在职');

  const changes = await api('/api/hr/employees/' + empId + '/changes', undefined, hr);
  assert.equal(changes.status, 200);
  assert.ok(changes.data.changes.some((c) => c.kind === 'regular'), '应写入转正异动');
});

test('试用期：员工只能看本人评估', async () => {
  const hr = await login('hr', 'hr');
  const staff = await login('chen', 'employee');
  const list = await api('/api/hr/probation', undefined, staff);
  assert.equal(list.status, 200);
  // 陈屿为正式员工，不应看到团队其他人的试用评估
  const ids = new Set(list.data.list.map((r) => r.employeeId));
  assert.ok(!ids.has(14), '不应看到其他员工的评估');
});