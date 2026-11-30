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

async function login(username, identity, extra = {}) {
  return api('/api/auth/login', { channel: 'password', username, password: PASSWORD, identity, ...extra });
}

async function opsCookie() {
  const res = await login('admin', 'ops', { secondPassword: 'Ops@2026' });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  return res.cookie;
}

function monthNow() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

test.before(async () => {
  const config = loadConfig({ dbFile: ':memory:', devMode: true, port: 0 });
  config.secret = 'test-secret-ops-0123456789abcdef';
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

test('运维概览返回账号、在线与今日事件统计', async () => {
  const cookie = await opsCookie();
  const res = await api('/api/ops/overview', undefined, cookie);
  assert.equal(res.status, 200);
  assert.ok(res.data.users.total >= 4);
  assert.equal(typeof res.data.users.active, 'number');
  assert.equal(typeof res.data.online, 'number');
  assert.ok(res.data.loginsToday >= 1);
});

test('账号列表包含员工档案关联且不泄露密码', async () => {
  const cookie = await opsCookie();
  const res = await api('/api/ops/users', undefined, cookie);
  assert.equal(res.status, 200);
  const admin = res.data.users.find((user) => user.username === 'admin');
  assert.equal(admin.role, 'ADMIN');
  assert.equal(admin.roleLabel, '运维人员');
  assert.ok(admin.empNo);
  assert.equal(JSON.stringify(res.data).includes('password_hash'), false);
});

test('角色、菜单、字典为预置数据', async () => {
  const cookie = await opsCookie();
  const roles = await api('/api/ops/roles', undefined, cookie);
  assert.equal(roles.status, 200);
  assert.equal(roles.data.roles.length, 5);
  assert.ok(roles.data.roles.every((role) => role.label && role.scope));
  assert.ok(roles.data.roles.some((role) => role.key === 'GM'));

  const menus = await api('/api/ops/menus', undefined, cookie);
  assert.equal(menus.status, 200);
  assert.ok(menus.data.menus.length >= 4);
  assert.ok(menus.data.menus.some((group) => group.items.some((item) => item.roles.includes('EMPLOYEE'))));

  const dicts = await api('/api/ops/dicts', undefined, cookie);
  assert.equal(dicts.status, 200);
  const leaveType = dicts.data.dicts.find((dict) => dict.code === 'leave_type');
  assert.ok(leaveType && leaveType.items.length >= 4);
});

test('非运维账号访问被拒绝', async () => {
  const hr = await login('hr', 'hr');
  const forbidden = await api('/api/ops/overview', undefined, hr.cookie);
  assert.equal(forbidden.status, 403);
  const anonymous = await api('/api/ops/overview');
  assert.equal(anonymous.status, 401);
});

test('停用账号后无法登录，重新启用后恢复', async () => {
  const cookie = await opsCookie();
  const users = await api('/api/ops/users', undefined, cookie);
  const chen = users.data.users.find((user) => user.username === 'chen');

  const disabled = await api(`/api/ops/users/${chen.id}/status`, { status: 'disabled' }, cookie);
  assert.equal(disabled.status, 200);
  const blocked = await login('chen', 'employee');
  assert.equal(blocked.status, 403);
  assert.match(blocked.data.error.message, /停用/);

  const enabled = await api(`/api/ops/users/${chen.id}/status`, { status: 'active' }, cookie);
  assert.equal(enabled.status, 200);
  const ok = await login('chen', 'employee');
  assert.equal(ok.status, 200);
});

test('不能停用当前登录账号', async () => {
  const cookie = await opsCookie();
  const users = await api('/api/ops/users', undefined, cookie);
  const admin = users.data.users.find((user) => user.username === 'admin');
  const res = await api(`/api/ops/users/${admin.id}/status`, { status: 'disabled' }, cookie);
  assert.equal(res.status, 400);
});

test('字典项可以新增、去重与停用', async () => {
  const cookie = await opsCookie();
  const added = await api('/api/ops/dicts/leave_type/items', { label: '育儿假', sort: 9 }, cookie);
  assert.equal(added.status, 201);
  const duplicate = await api('/api/ops/dicts/leave_type/items', { label: '育儿假' }, cookie);
  assert.equal(duplicate.status, 409);

  const off = await api(`/api/ops/dict-items/${added.data.id}/status`, { status: 'disabled' }, cookie);
  assert.equal(off.status, 200);
  const dicts = await api('/api/ops/dicts', undefined, cookie);
  const item = dicts.data.dicts.find((d) => d.code === 'leave_type').items.find((i) => i.id === added.data.id);
  assert.equal(item.status, 'disabled');
});

test('登录日志与操作日志可查询', async () => {
  const cookie = await opsCookie();
  const logins = await api('/api/ops/logs?kind=login&page=1&pageSize=10', undefined, cookie);
  assert.equal(logins.status, 200);
  assert.ok(logins.data.total >= 1);
  assert.ok(logins.data.rows.some((row) => row.event === 'login'));

  const operations = await api('/api/ops/logs?kind=operation&page=1&pageSize=10', undefined, cookie);
  assert.equal(operations.status, 200);
  assert.ok(operations.data.rows.some((row) => String(row.action).startsWith('user.')));
});

test('薪资查看必须填写原因并写入审计，未生成工资条返回 404', async () => {
  const cookie = await opsCookie();
  const users = await api('/api/ops/users', undefined, cookie);
  const chen = users.data.users.find((user) => user.username === 'chen');
  const month = monthNow();

  const shortReason = await api('/api/ops/salary-view', { employeeId: chen.employeeId, month, reason: '看看' }, cookie);
  assert.equal(shortReason.status, 400);
  assert.equal(shortReason.data.error.field, 'reason');

  const missing = await api('/api/ops/salary-view', { employeeId: chen.employeeId, month: '1999-01', reason: '核对历史薪资发放记录' }, cookie);
  assert.equal(missing.status, 404);

  const hr = await login('hr', 'hr');
  const run = await api('/api/hr/payroll/run', { month }, hr.cookie);
  assert.equal(run.status, 200, JSON.stringify(run.data));

  const viewed = await api('/api/ops/salary-view', { employeeId: chen.employeeId, month, reason: '核对本月薪资核算结果' }, cookie);
  assert.equal(viewed.status, 200, JSON.stringify(viewed.data));
  assert.ok(viewed.data.payslip.net > 0);
  assert.ok(Array.isArray(viewed.data.payslip.items));

  const logs = await api('/api/ops/salary-access', undefined, cookie);
  assert.equal(logs.status, 200);
  assert.ok(logs.data.logs.some((row) => row.month === month && row.reason.includes('核对本月')));

  const ops = await api('/api/ops/logs?kind=operation&pageSize=50', undefined, cookie);
  assert.ok(ops.data.rows.some((row) => row.action === 'salary.view'));
});

test('运维可重置密码、解除锁定、变更角色与强制下线', async () => {
  const cookie = await opsCookie();
  const users = await api('/api/ops/users', undefined, cookie);
  const chen = users.data.users.find((user) => user.username === 'chen');

  const weak = await api(`/api/ops/users/${chen.id}/password`, { password: '123456' }, cookie);
  assert.equal(weak.status, 400);
  assert.equal(weak.data.error.field, 'password');

  const reset = await api(`/api/ops/users/${chen.id}/password`, { password: 'Reset@12345' }, cookie);
  assert.equal(reset.status, 200);
  assert.equal(reset.data.generated, false);

  const relogin = await api('/api/auth/login', {
    channel: 'password', username: 'chen', password: 'Reset@12345', identity: 'employee',
  });
  assert.equal(relogin.status, 200);

  for (let i = 0; i < 5; i += 1) {
    await api('/api/auth/login', { channel: 'password', username: 'chen', password: 'wrong-pass', identity: 'employee' });
  }
  const locked = await api('/api/auth/login', {
    channel: 'password', username: 'chen', password: 'Reset@12345', identity: 'employee',
  });
  assert.equal(locked.status, 423);

  const unlock = await api(`/api/ops/users/${chen.id}/unlock`, {}, cookie);
  assert.equal(unlock.status, 200);
  const afterUnlock = await api('/api/auth/login', {
    channel: 'password', username: 'chen', password: 'Reset@12345', identity: 'employee',
  });
  assert.equal(afterUnlock.status, 200);
  const session = afterUnlock.cookie;

  const demoteSelf = await api(`/api/ops/users/${(users.data.users.find((u) => u.username === 'admin')).id}/role`, { role: 'HR' }, cookie);
  assert.equal(demoteSelf.status, 409);

  const promote = await api(`/api/ops/users/${chen.id}/role`, { role: 'MANAGER' }, cookie);
  assert.equal(promote.status, 200);
  assert.equal(promote.data.user.role, 'MANAGER');

  const revoke = await api(`/api/ops/users/${chen.id}/sessions`, undefined, cookie, 'DELETE');
  assert.equal(revoke.status, 200);
  const me = await api('/api/auth/me', undefined, session);
  assert.equal(me.status, 401);

  const restored = await api(`/api/ops/users/${chen.id}/role`, { role: 'EMPLOYEE' }, cookie);
  assert.equal(restored.status, 200);
});

