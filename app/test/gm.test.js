'use strict';

/**
 * 总经理端接口测试：只读经营数据 + 权限边界
 * 运行：node test/gm.test.js
 */

const test = require('node:test');
const assert = require('node:assert');

const { openDb } = require('../server/db');
const { loadConfig } = require('../server/config');
const { createApp } = require('../server/index');

const silent = { info() {}, warn() {}, error() {} };

let base = '';
let app = null;
let db = null;

async function api(path, body, cookie) {
  const res = await fetch(base + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'Content-Type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch (err) {
    data = null;
  }
  return { status: res.status, data, cookie: (res.headers.getSetCookie() || []).map((c) => c.split(';')[0]).join('; ') };
}

async function login(username, identity, secondPassword) {
  const res = await api('/api/auth/login', {
    channel: 'password',
    username,
    password: 'Admin@123',
    identity,
    secondPassword,
  });
  assert.equal(res.status, 200, `${username} 登录失败`);
  return res.cookie;
}

test.before(async () => {
  db = openDb(':memory:');
  const config = loadConfig({ dbFile: ':memory:', devMode: true, port: 0, host: '127.0.0.1' });
  config.smtp = { host: '' };
  config.companyMailbox = 'office@zhihui.test';
  config.operatorPassword = 'Ops@2026';
  config.authSecret = 'test-secret-gm';
  app = createApp(config, silent);
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${app.server.address().port}`;
});

test.after(() => {
  if (app && app.server) {
    app.server.closeAllConnections();
    app.server.close();
  }
});

test('总经理登录需要二级密码', async () => {
  const missing = await api('/api/auth/login', { channel: 'password', username: 'gm', password: 'Admin@123', identity: 'gm' });
  assert.equal(missing.status, 428);
  assert.equal(missing.data.error.field, 'secondPassword');

  const wrong = await api('/api/auth/login', {
    channel: 'password', username: 'gm', password: 'Admin@123', identity: 'gm', secondPassword: 'wrong',
  });
  assert.equal(wrong.status, 401);

  const ok = await api('/api/auth/login', {
    channel: 'password', username: 'gm', password: 'Admin@123', identity: 'gm', secondPassword: 'Ops@2026',
  });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.user.role, 'GM');
});

test('经营驾驶舱返回人数、成本、预算与风险', async () => {
  const cookie = await login('gm', 'gm', 'Ops@2026');
  const res = await api('/api/gm/overview', undefined, cookie);
  assert.equal(res.status, 200);
  const o = res.data;
  assert.ok(o.people.active > 0);
  assert.ok(o.people.plan > 0);
  assert.equal(typeof o.people.fillRate, 'number');
  assert.ok(o.cost.employer >= 0);
  assert.equal(typeof o.cost.budgetRate, 'number');
  assert.ok(Array.isArray(o.trend) && o.trend.length >= 1);
  assert.ok(Array.isArray(o.byDept) && o.byDept.length >= 1);
  assert.equal(typeof o.risks.total, 'number');
  // 驾驶舱不返回任何个人工资明细
  const raw = JSON.stringify(o);
  assert.ok(!raw.includes('identityCard'));
  assert.ok(!('payslips' in o));
});

test('审批决策只列规则外事项', async () => {
  const cookie = await login('gm', 'gm', 'Ops@2026');
  const res = await api('/api/gm/approvals', undefined, cookie);
  assert.equal(res.status, 200);
  assert.ok(res.data.rule.bigLeaveDays >= 1);
  assert.ok(res.data.rule.bigRaiseRate >= 1);
  assert.ok(Array.isArray(res.data.leaves.items));
  assert.ok(Array.isArray(res.data.raises.items));
  for (const item of res.data.leaves.items) assert.ok(item.days >= res.data.rule.bigLeaveDays);
});

test('经营报表含成本趋势与人员结构', async () => {
  const cookie = await login('gm', 'gm', 'Ops@2026');
  const res = await api('/api/gm/reports', undefined, cookie);
  assert.equal(res.status, 200);
  const data = res.data;
  assert.ok(Array.isArray(data.trend));
  assert.ok(data.structure && Array.isArray(data.structure.byLevel));
  assert.ok(data.structure && Array.isArray(data.structure.byTenure));
  assert.ok(data.cost && typeof data.cost.gross === 'number');
});

test('经济报告：月度收入/支出/盈亏与年度汇总', async () => {
  const gm = await login('gm', 'gm', 'Ops@2026');
  const cur = await api('/api/gm/finance', undefined, gm);
  assert.equal(cur.status, 200);
  const today = cur.data.today;
  assert.equal(cur.data.year, Number(String(today).slice(0, 4)));
  assert.ok(Array.isArray(cur.data.monthly) && cur.data.monthly.length >= 1);
  assert.ok(Array.isArray(cur.data.years) && cur.data.years.includes(2024));

  const m = cur.data.monthly[0];
  for (const k of ['month', 'revenue', 'laborCost', 'otherExpense', 'expense', 'profit', 'margin', 'status']) {
    assert.ok(k in m, '月度字段缺失 ' + k);
  }
  assert.equal(m.expense, Math.round((m.laborCost + m.otherExpense) * 100) / 100);
  assert.equal(m.profit, Math.round((m.revenue - m.expense) * 100) / 100);
  const s = cur.data.summary;
  assert.ok(s.months === cur.data.monthly.length);
  assert.ok(s.profitableMonths + s.lossMonths === s.months);
  assert.equal(s.status, s.profit >= 0 ? '盈利' : '亏损');
  assert.ok(Array.isArray(cur.data.yearly) && cur.data.yearly.length >= 1);

  // 驾驶舱同时带当月收支
  const overview = await api('/api/gm/overview', undefined, gm);
  assert.equal(overview.status, 200);
  assert.ok(overview.data.finance && overview.data.finance.month === String(today).slice(0, 7));
  assert.ok(overview.data.finance.ytd && typeof overview.data.finance.ytd.profit === 'number');

  // 历史年度：2024 全年 12 个月，且首年演示为亏损（含亏损月）
  const y2024 = await api('/api/gm/finance?year=2024', undefined, gm);
  assert.equal(y2024.status, 200);
  assert.equal(y2024.data.year, 2024);
  assert.equal(y2024.data.monthly.length, 12);
  assert.ok(y2024.data.monthly.some((x) => x.profit < 0), '2024 应含亏损月');
  assert.equal(y2024.data.summary.status, '亏损');

  // 权限
  const hr = await login('hr', 'hr');
  assert.equal((await api('/api/gm/finance', undefined, hr)).status, 403);
  assert.equal((await api('/api/gm/finance')).status, 401);
});

test('人事与员工不能访问经营数据', async () => {
  const hr = await login('hr', 'hr');
  assert.equal((await api('/api/gm/overview', undefined, hr)).status, 403);
  assert.equal((await api('/api/gm/approvals', undefined, hr)).status, 403);

  const chen = await login('chen', 'employee');
  assert.equal((await api('/api/gm/reports', undefined, chen)).status, 403);

  assert.equal((await api('/api/gm/overview')).status, 401);
});

test('总经理不能进入运维与人事写接口', async () => {
  const gm = await login('gm', 'gm', 'Ops@2026');
  assert.equal((await api('/api/ops/users', undefined, gm)).status, 403);
  assert.equal((await api('/api/hr/overview', undefined, gm)).status, 403);
  assert.equal((await api('/api/hr/payroll/run', { month: '2026-11' }, gm)).status, 403);
});

test('总经理不能建号，运维可以创建总经理账号', async () => {
  const gm = await login('gm', 'gm', 'Ops@2026');
  const codeForGm = await api('/api/admin/accounts/code', { purpose: 'create' }, gm);
  assert.equal(codeForGm.status, 403);

  const hr = await login('hr', 'hr');
  const codeHr = await api('/api/admin/accounts/code', { purpose: 'create' }, hr);
  assert.equal(codeHr.status, 200);
  const denied = await api('/api/admin/accounts', {
    type: 'gm',
    username: 'gmbyhr',
    password: 'Test@1234',
    confirmPassword: 'Test@1234',
    secondPassword: 'Gate@2026',
    code: codeHr.data.devCode,
  }, hr);
  assert.equal(denied.status, 403);
  assert.equal(denied.data.error.field, 'type');

  const ops = await login('admin', 'ops', 'Ops@2026');
  const codeOps = await api('/api/admin/accounts/code', { purpose: 'create' }, ops);
  assert.equal(codeOps.status, 200);
  const created = await api('/api/admin/accounts', {
    type: 'gm',
    username: 'gmboss',
    password: 'Test@1234',
    confirmPassword: 'Test@1234',
    secondPassword: 'Gate@2026',
    code: codeOps.data.devCode,
  }, ops);
  assert.equal(created.status, 201, JSON.stringify(created.data));
  assert.equal(created.data.user.role, 'GM');

  const newGm = await api('/api/auth/login', {
    channel: 'password', username: 'gmboss', password: 'Test@1234', identity: 'gm', secondPassword: 'Gate@2026',
  });
  assert.equal(newGm.status, 200);
  assert.equal((await api('/api/gm/overview', undefined, newGm.cookie)).status, 200);
  // 总经理是只读管理身份：不建员工档案，员工端接口应返回 403，且不会重复计入在职人数
  assert.equal((await api('/api/employee/me', undefined, newGm.cookie)).status, 403);
  const before = await api('/api/gm/overview', undefined, newGm.cookie);
  const hrOverview = await api('/api/hr/overview', undefined, hr);
  assert.equal(hrOverview.status, 200);
  assert.equal(before.data.people.active, hrOverview.data.headcount);
});

test('员工端与经理端仍按原角色工作', async () => {
  const chen = await login('chen', 'employee');
  assert.equal((await api('/api/employee/me', undefined, chen)).status, 200);

  const mgr = await login('manager', 'employee');
  const overview = await api('/api/manager/overview', undefined, mgr);
  assert.equal(overview.status, 200);
  assert.ok(overview.data.team.size > 0);
});