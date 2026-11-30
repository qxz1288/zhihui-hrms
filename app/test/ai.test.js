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
  return api('/api/auth/login', { channel: 'password', username, password: PASSWORD, identity });
}

async function ask(cookie, question) {
  return api('/api/ai/chat', { question }, cookie);
}

test.before(async () => {
  const config = loadConfig({ dbFile: ':memory:', devMode: true, port: 0 });
  config.secret = 'test-secret-ai-0123456789abcdef';
  config.smtp = { host: '' };
  config.companyMailbox = 'office@zhihui.test';
  config.operatorPassword = 'Ops@2026';
  app = createApp(config, silent);
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${app.server.address().port}`;
});

test.after(async () => {
  await new Promise((resolve) => app.server.close(resolve));
  if (typeof app.close === 'function') await app.close();
});

test('未登录不能使用助手', async () => {
  const res = await ask('', '我的年假余额');
  assert.equal(res.status, 401);
});

test('员工可以查询自己的年假余额', async () => {
  const session = await login('chen', 'employee');
  const res = await ask(session.cookie, '我的年假还剩多少');
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.ok, true);
  assert.equal(res.data.intent, 'leave_balance');
  assert.equal(res.data.tool, 'get_leave_balance');
  assert.ok(Array.isArray(res.data.columns) && res.data.columns.length >= 3);
  const annual = (res.data.rows || []).find((row) => row[0] === '年假');
  assert.ok(annual, '年假行应存在');
});

test('员工查询薪资被权限拒绝且不返回金额', async () => {
  const session = await login('chen', 'employee');
  const res = await ask(session.cookie, '公司工资总额是多少');
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.intent, 'salary_denied');
  assert.ok(!res.data.rows || res.data.rows.length === 0);
});

test('员工可以查询本月考勤统计', async () => {
  const session = await login('chen', 'employee');
  const res = await ask(session.cookie, '我这个月迟到几次');
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.intent, 'attendance_stat');
  assert.equal(res.data.tool, 'query_attendance_stat');
  assert.ok(Array.isArray(res.data.rows) && res.data.rows.length === 1);
  assert.equal(res.data.rows[0].length, 5);
});

test('人事查询薪资概览返回汇总金额', async () => {
  const session = await login('hr', 'hr');
  const res = await ask(session.cookie, '本月薪资概览');
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.intent, 'salary');
  assert.ok(Array.isArray(res.data.rows) && res.data.rows[0].length === 3);
  assert.match(res.data.rows[0][0], /¥/);
});

test('部门人数查询返回全部部门', async () => {
  const session = await login('chen', 'employee');
  const res = await ask(session.cookie, '各部门多少人');
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.intent, 'headcount');
  assert.ok(Array.isArray(res.data.rows) && res.data.rows.length >= 3);
  assert.equal(res.data.rows[0].length, 2);
});

test('空问题与超长问题被拒绝', async () => {
  const session = await login('chen', 'employee');
  const empty = await ask(session.cookie, '   ');
  assert.equal(empty.status, 400);
  const tooLong = await ask(session.cookie, '查'.repeat(301));
  assert.equal(tooLong.status, 400);
});

test('未识别的问题返回帮助而不是编造数据', async () => {
  const session = await login('chen', 'employee');
  const res = await ask(session.cookie, '帮我订一张去上海的机票');
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.intent, 'help');
  assert.ok(!res.data.rows || res.data.rows.length === 0);
});
