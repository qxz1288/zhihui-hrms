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
    headers: {
      'Content-Type': 'application/json',
      ...(cookie ? { cookie } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  const setCookie = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
  return { status: res.status, data, cookie: (setCookie[0] || '').split(';')[0] };
}

async function loginC(username = 'chen', password = PASSWORD) {
  const identity = username === 'hr' ? 'hr' : username === 'admin' ? 'ops' : 'employee';
  return api('/api/auth/login', { channel: 'password', username, password, identity });
}

async function chenCookie() {
  const res = await loginC('chen');
  assert.equal(res.status, 200, JSON.stringify(res.data));
  return res.cookie;
}

function todayStr() {
  const date = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function futureWorkday(offset) {
  const date = new Date();
  date.setDate(date.getDate() + offset);
  while ([0, 6].includes(date.getDay())) date.setDate(date.getDate() + 1);
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

test.before(async () => {
  const config = loadConfig({ dbFile: ':memory:', devMode: true, port: 0 });
  config.secret = 'test-secret-employee-0123456789abcdef';
  config.smtp = { host: '' };
  config.companyMailbox = 'office@zhihui.test';
  config.operatorPassword = 'Ops@2026';
  app = createApp(config, silent);
  await start();
  base = `http://127.0.0.1:${app.server.address().port}`;
});

test.after(async () => {
  app.server.closeAllConnections?.();
  await app.close();
});

test('员工档案：姓名、部门、直属上级与假期余额', async () => {
  const cookie = await chenCookie();
  const me = await api('/api/employee/me', undefined, cookie);
  assert.equal(me.status, 200);
  assert.equal(me.data.employee.name, '陈屿');
  assert.equal(me.data.employee.deptName, '研发部 · 前端组');
  assert.equal(me.data.employee.managerName, '沈知远');
  assert.ok(me.data.employee.balances.some((item) => item.type === 'annual'));
});

test('考勤月视图：记录、汇总、今日状态与申诉列表', async () => {
  const cookie = await chenCookie();
  const res = await api('/api/employee/attendance', undefined, cookie);
  assert.equal(res.status, 200);
  assert.ok(res.data.records.length > 0);
  assert.ok(res.data.summary.workdays > 0);
  assert.equal(typeof res.data.summary.rate, 'number');
  assert.ok(Array.isArray(res.data.appeals));
  assert.ok(res.data.records.some((row) => row.status === '缺卡'));
});

test('打卡：必须带定位、上班/下班、重复下班被拒绝', async () => {
  const cookie = await chenCookie();
  const miss = await api('/api/employee/attendance/punch', { direction: 'out' }, cookie);
  assert.equal(miss.status, 400, JSON.stringify(miss.data));
  assert.equal(miss.data.error.field, 'location');

  const location = { lat: 31.230416, lng: 121.473701, place: '上海市黄浦区 · 智汇科技' };
  const inn = await api('/api/employee/attendance/punch', { direction: 'in', location }, cookie);
  assert.ok([200, 409].includes(inn.status), JSON.stringify(inn.data));
  if (inn.status === 200) {
    assert.equal(inn.data.record.inPlace, location.place);
    assert.equal(inn.data.record.inLat, location.lat);
  }

  const out = await api('/api/employee/attendance/punch', { direction: 'out', location }, cookie);
  assert.equal(out.status, 200, JSON.stringify(out.data));
  assert.ok(out.data.record.checkOut);
  assert.equal(out.data.record.outPlace, location.place);

  const again = await api('/api/employee/attendance/punch', { direction: 'out', location }, cookie);
  assert.equal(again.status, 409);
});

test('请假：申请、撤回、重叠拦截与余额不足', async () => {
  const cookie = await chenCookie();
  const date = futureWorkday(20);
  const created = await api(
    '/api/employee/leaves',
    { type: 'annual', startDate: date, endDate: date, reason: '家中事务，工作已交接' },
    cookie
  );
  assert.equal(created.status, 201, JSON.stringify(created.data));
  assert.equal(created.data.application.status, '待部门经理');
  assert.equal(created.data.application.records.length, 2);

  const overlap = await api(
    '/api/employee/leaves',
    { type: 'personal', startDate: date, endDate: date, reason: '冲突测试' },
    cookie
  );
  assert.equal(overlap.status, 409);

  const id = created.data.application.id;
  const withdrew = await api(`/api/employee/leaves/${id}/withdraw`, {}, cookie);
  assert.equal(withdrew.status, 200);
  const list = await api('/api/employee/leaves', undefined, cookie);
  const row = list.data.applications.find((item) => item.id === id);
  assert.equal(row.status, '已撤回');

  const far = futureWorkday(40);
  const tooMuch = await api(
    '/api/employee/leaves',
    { type: 'annual', startDate: far, endDate: futureWorkday(200), reason: '超额测试' },
    cookie
  );
  assert.equal(tooMuch.status, 400);
});

test('工资条：已发放可看明细，核算中不可见', async () => {
  const cookie = await chenCookie();
  const list = await api('/api/employee/salaries', undefined, cookie);
  assert.equal(list.status, 200);
  const paid = list.data.salaries.find((row) => row.status === '已发放');
  assert.ok(paid);
  const slip = await api(`/api/employee/salaries/${paid.month}`, undefined, cookie);
  assert.equal(slip.status, 200);
  assert.ok(slip.data.payslip.items.length >= 4);
  assert.ok(slip.data.payslip.net > 0);

  const draft = list.data.salaries.find((row) => row.status !== '已发放');
  if (draft) {
    const locked = await api(`/api/employee/salaries/${draft.month}`, undefined, cookie);
    assert.equal(locked.status, 403);
    assert.match(locked.data.error.message, /发放/);
  }
});

test('通知：未读计数、单条已读、全部已读', async () => {
  const cookie = await chenCookie();
  const list = await api('/api/notifications', undefined, cookie);
  assert.equal(list.status, 200);
  assert.ok(list.data.notifications.length >= 2);
  const unreadBefore = list.data.unread;
  const first = list.data.notifications.find((item) => !item.read);
  if (first) {
    const read = await api(`/api/notifications/${first.id}/read`, {}, cookie);
    assert.equal(read.status, 200);
    const after = await api('/api/notifications', undefined, cookie);
    assert.ok(after.data.unread <= unreadBefore);
  }
  const all = await api('/api/notifications/read-all', {}, cookie);
  assert.equal(all.status, 200);
  const cleared = await api('/api/notifications', undefined, cookie);
  assert.equal(cleared.data.unread, 0);
});

test('缺卡申诉：提交成功、重复提交冲突、未来日期拒绝', async () => {
  const cookie = await chenCookie();
  const att = await api('/api/employee/attendance', undefined, cookie);
  const missing = att.data.records.find((row) => row.status === '缺卡');
  assert.ok(missing);

  const first = await api(
    '/api/employee/attendance/appeals',
    { date: missing.date, reason: '忘记打下班卡，当天实际在岗' },
    cookie
  );
  assert.equal(first.status, 201, JSON.stringify(first.data));

  const again = await api(
    '/api/employee/attendance/appeals',
    { date: missing.date, reason: '重复提交测试' },
    cookie
  );
  assert.equal(again.status, 409);

  const future = await api(
    '/api/employee/attendance/appeals',
    { date: futureWorkday(5), reason: '未来日期测试' },
    cookie
  );
  assert.equal(future.status, 400);
});

test('修改密码：旧密码校验、新旧相同拒绝、改后生效', async () => {
  const cookie = await chenCookie();
  const wrong = await api('/api/auth/password', { currentPassword: 'Bad12345', newPassword: 'Newpass123' }, cookie);
  assert.equal(wrong.status, 400);

  const same = await api('/api/auth/password', { currentPassword: PASSWORD, newPassword: PASSWORD }, cookie);
  assert.equal(same.status, 400);

  const changed = await api('/api/auth/password', { currentPassword: PASSWORD, newPassword: 'Newpass123' }, cookie);
  assert.equal(changed.status, 200, JSON.stringify(changed.data));

  const oldLogin = await loginC('chen', PASSWORD);
  assert.equal(oldLogin.status, 401);
  const newLogin = await loginC('chen', 'Newpass123');
  assert.equal(newLogin.status, 200);

  const restore = await api(
    '/api/auth/password',
    { currentPassword: 'Newpass123', newPassword: PASSWORD },
    newLogin.cookie
  );
  assert.equal(restore.status, 200);
});

test('人事建号后自动生成员工档案', async () => {
  const hr = await loginC('hr');
  assert.equal(hr.status, 200);
  const codeRes = await api('/api/admin/accounts/code', { purpose: 'create' }, hr.cookie);
  assert.equal(codeRes.status, 200, JSON.stringify(codeRes.data));

  const created = await api(
    '/api/admin/accounts',
    { type: 'employee', username: 'tester1', name: '测试员工', password: 'Passw0rd1', code: codeRes.data.devCode },
    hr.cookie
  );
  assert.equal(created.status, 201, JSON.stringify(created.data));

  const login = await loginC('tester1', 'Passw0rd1');
  assert.equal(login.status, 200);
  const me = await api('/api/employee/me', undefined, login.cookie);
  assert.equal(me.status, 200);
  assert.equal(me.data.employee.deptName, '未分配');
});

test('员工端接口需要登录', async () => {
  const res = await api('/api/employee/me');
  assert.equal(res.status, 401);
});

test('员工只能修改自己的联系信息', async () => {
  const login = await loginC('chen');
  assert.equal(login.status, 200);
  const before = await api('/api/employee/me', undefined, login.cookie);
  assert.equal(before.status, 200);

  const updated = await api(
    '/api/employee/me',
    {
      phone: '13800002222',
      email: 'chen.personal@example.com',
      address: '杭州市西湖区文三路 90 号',
      emergencyName: '陈建国',
      emergencyRel: '父亲',
      emergencyPhone: '13900003333',
      deptName: '总经办',
      status: '离职',
      level: 'M5',
    },
    login.cookie,
    'PATCH'
  );
  assert.equal(updated.status, 200, JSON.stringify(updated.data));
  assert.equal(updated.data.employee.phone, '13800002222');
  assert.equal(updated.data.employee.email, 'chen.personal@example.com');
  assert.equal(updated.data.employee.emergency.name, '陈建国');
  assert.equal(updated.data.employee.deptName, before.data.employee.deptName);
  assert.equal(updated.data.employee.status, before.data.employee.status);
  assert.equal(updated.data.employee.level, before.data.employee.level);

  const bad = await api('/api/employee/me', { phone: '12345' }, login.cookie, 'PATCH');
  assert.equal(bad.status, 400);
  assert.equal(bad.data.error.field, 'phone');
});

