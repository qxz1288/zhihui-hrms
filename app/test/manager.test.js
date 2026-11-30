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

async function login(username, identity) {
  return api('/api/auth/login', { channel: 'password', username, password: PASSWORD, identity });
}

test.before(async () => {
  const config = loadConfig({ dbFile: ':memory:', devMode: true, port: 0 });
  config.secret = 'test-secret-manager-0123456789abcdef';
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

async function managerCookie() {
  const res = await login('manager', 'employee');
  assert.equal(res.status, 200, JSON.stringify(res.data));
  return res.cookie;
}

async function chenCookie() {
  const res = await login('chen', 'employee');
  return res.cookie;
}

test('经理概览只包含本部门团队，且不含薪资字段', async () => {
  const cookie = await managerCookie();
  const res = await api('/api/manager/overview', undefined, cookie);
  assert.equal(res.status, 200, JSON.stringify(res.data));
  const body = res.data;
  assert.equal(body.ok, true);
  assert.ok(body.team.size >= 8, `team size ${body.team.size}`);
  assert.ok(body.pendingCount >= 2);
  assert.ok(body.members.length >= 8);
  for (const member of body.members) {
    assert.equal(member.baseSalary, undefined);
    assert.equal(member.base_salary, undefined);
    assert.equal(member.salary, undefined);
    assert.match(member.empNo, /^ZH\d{4}$/);
    assert.ok(member.today && member.month);
  }
});

test('经理只能看到待自己审批的团队请假', async () => {
  const cookie = await managerCookie();
  const res = await api('/api/manager/leaves?scope=pending', undefined, cookie);
  assert.equal(res.status, 200);
  assert.ok(res.data.applications.length >= 2);
  for (const item of res.data.applications) {
    assert.equal(item.status, '待部门经理');
    assert.ok(item.employeeName);
    assert.ok(Array.isArray(item.records));
  }
});

test('通过请假后转人事终审，并写入审批记录', async () => {
  const cookie = await managerCookie();
  const pending = await api('/api/manager/leaves?scope=pending', undefined, cookie);
  const target = pending.data.applications[0];
  const res = await api(`/api/manager/leaves/${target.id}/approve`, { comment: '同意，做好交接' }, cookie);
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.application.status, '待HR');
  const step1 = res.data.application.records.find((r) => r.step === 1);
  const step2 = res.data.application.records.find((r) => r.step === 2);
  assert.equal(step1.action, '已通过');
  assert.equal(step1.comment, '同意，做好交接');
  assert.equal(step2.action, '待处理');

  const again = await api(`/api/manager/leaves/${target.id}/approve`, {}, cookie);
  assert.equal(again.status, 409);
});

test('驳回必须填写原因，填写后状态为已驳回', async () => {
  const cookie = await managerCookie();
  const pending = await api('/api/manager/leaves?scope=pending', undefined, cookie);
  const target = pending.data.applications[0];
  const blank = await api(`/api/manager/leaves/${target.id}/reject`, { comment: '  ' }, cookie);
  assert.equal(blank.status, 400);
  assert.equal(blank.data.error.field, 'comment');

  const res = await api(`/api/manager/leaves/${target.id}/reject`, { comment: '项目上线冲突，请改期' }, cookie);
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.application.status, '已驳回');
});

test('团队考勤按日返回，不含薪资字段', async () => {
  const cookie = await managerCookie();
  const res = await api('/api/manager/attendance', undefined, cookie);
  assert.equal(res.status, 200);
  assert.ok(res.data.records.length >= 8);
  assert.equal(res.data.summary.total, res.data.records.length);
  const first = res.data.records[0];
  assert.ok(first.name && first.empNo);
  assert.equal(first.salary, undefined);
});

test('部门报表统计结构与考勤，不包含薪资成本', async () => {
  const cookie = await managerCookie();
  const res = await api('/api/manager/report', undefined, cookie);
  assert.equal(res.status, 200);
  const body = res.data;
  assert.ok(body.structure.total >= 8);
  assert.ok(Array.isArray(body.structure.byDept));
  assert.ok(body.attendance.workdays >= 1);
  assert.equal(body.salaryCost, undefined);
  assert.equal(body.cost, undefined);
});

test('经理查看成员档案时手机号与邮箱脱敏，且不返回薪资', async () => {
  const cookie = await managerCookie();
  const overview = await api('/api/manager/overview', undefined, cookie);
  const member = overview.data.members.find((m) => m.empNo === 'ZH0013');
  const res = await api(`/api/manager/members/${member.id}`, undefined, cookie);
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.match(res.data.member.phone, /\*{4}/);
  assert.match(res.data.member.email, /\*/);
  assert.equal(res.data.member.baseSalary, undefined);
});

test('经理不能查看其他部门员工', async () => {
  const cookie = await managerCookie();
  const res = await api('/api/manager/members/1', undefined, cookie);
  assert.ok([403, 404].includes(res.status), `status ${res.status}`);
});

test('员工与匿名用户不能访问经理端接口', async () => {
  const cookie = await chenCookie();
  const denied = await api('/api/manager/overview', undefined, cookie);
  assert.equal(denied.status, 403);
  const anon = await api('/api/manager/overview');
  assert.equal(anon.status, 401);
});
