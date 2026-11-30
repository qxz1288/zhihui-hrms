'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { loadConfig } = require('../server/config');
const { createApp } = require('../server/index');
const { todayStr, addDays } = require('../server/employee');

const silent = { info() {}, warn() {}, error() {} };
const PASSWORD = 'Admin@123';

/** 从今天起第 n 个工作日（含今天为第 1 个），避免测试依赖固定日期 */
function futureWorkday(n) {
  let date = todayStr();
  let count = 0;
  let guard = 0;
  while (guard < 40) {
    const day = new Date(date + 'T00:00:00').getDay();
    if (day !== 0 && day !== 6) {
      count += 1;
      if (count === n) return date;
    }
    date = addDays(date, 1);
    guard += 1;
  }
  return todayStr();
}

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
  config.secret = 'test-secret-hr-0123456789abcdef';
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

async function roleCookie(username, identity) {
  const res = await login(username, identity);
  assert.equal(res.status, 200, JSON.stringify(res.data));
  return res.cookie;
}

test('人事概览返回人数、待审与薪资汇总', async () => {
  const cookie = await roleCookie('hr', 'hr');
  const res = await api('/api/hr/overview', undefined, cookie);
  assert.equal(res.status, 200);
  assert.ok(res.data.headcount >= 9);
  assert.ok(res.data.probation >= 0);
  assert.equal(typeof res.data.pending, 'number');
  assert.ok(res.data.payroll && typeof res.data.payroll.gross === 'number');
});

test('员工名录支持筛选分页，并返回薪资字段', async () => {
  const cookie = await roleCookie('hr', 'hr');
  const all = await api('/api/hr/employees?page=1&pageSize=5', undefined, cookie);
  assert.equal(all.status, 200);
  assert.equal(all.data.employees.length, 5);
  assert.ok(all.data.total >= 9);
  assert.ok(all.data.employees[0].empNo.startsWith('ZH'));
  assert.equal(typeof all.data.employees[0].baseSalary, 'number');

  const one = await api('/api/hr/employees?q=陈屿', undefined, cookie);
  assert.equal(one.data.total, 1);
  assert.equal(one.data.employees[0].name, '陈屿');

  const byStatus = await api('/api/hr/employees?status=试用', undefined, cookie);
  assert.ok(byStatus.data.employees.every((item) => item.status === '试用'));
});

test('员工详情包含考勤汇总与假期余额，未知员工 404', async () => {
  const cookie = await roleCookie('hr', 'hr');
  const list = await api('/api/hr/employees?q=陈屿', undefined, cookie);
  const id = list.data.employees[0].id;
  const detail = await api('/api/hr/employees/' + id, undefined, cookie);
  assert.equal(detail.status, 200);
  assert.equal(detail.data.employee.name, '陈屿');
  assert.ok(detail.data.attendance.workdays > 0);
  assert.ok(Array.isArray(detail.data.balances) && detail.data.balances.length >= 4);

  const missing = await api('/api/hr/employees/9999', undefined, cookie);
  assert.equal(missing.status, 404);
});

test('人事可修改员工岗位与联系方式，非法参数被拒绝', async () => {
  const cookie = await roleCookie('hr', 'hr');
  const list = await api('/api/hr/employees?q=陈屿', undefined, cookie);
  const id = list.data.employees[0].id;

  const bad = await api('/api/hr/employees/' + id, { level: 'X9' }, cookie, 'PATCH');
  assert.equal(bad.status, 400);
  assert.equal(bad.data.error.field, 'level');

  const badPhone = await api('/api/hr/employees/' + id, { phone: '123' }, cookie, 'PATCH');
  assert.equal(badPhone.status, 400);

  const ok = await api('/api/hr/employees/' + id, { position: '高级前端工程师', phone: '13800001111' }, cookie, 'PATCH');
  assert.equal(ok.status, 200);
  assert.equal(ok.data.employee.position, '高级前端工程师');
  assert.equal(ok.data.employee.phone, '13800001111');
});

test('离职流程把状态置为已离职', async () => {
  const cookie = await roleCookie('hr', 'hr');
  const list = await api('/api/hr/employees?q=温言', undefined, cookie);
  const id = list.data.employees[0].id;
  const res = await api('/api/hr/employees/' + id + '/terminate', { date: '2026-11-30' }, cookie);
  assert.equal(res.status, 200);
  assert.equal(res.data.employee.status, '已离职');
  const again = await api('/api/hr/employees/' + id + '/terminate', {}, cookie);
  assert.equal(again.status, 409);
});

test('两级审批走通：员工提交 → 经理通过 → 人事终审并扣减余额', async () => {
  const chen = await roleCookie('chen', 'employee');
  const before = await api('/api/employee/me', undefined, chen);
  const annualBefore = before.data.employee.balances.find((item) => item.type === 'annual').used;

  const submitted = await api('/api/employee/leaves', {
    type: 'annual', startDate: futureWorkday(1), endDate: futureWorkday(1), half: false,
    reason: '单元测试-人事终审链路',
  }, chen);
  assert.equal(submitted.status, 201, JSON.stringify(submitted.data));

  const manager = await roleCookie('manager', 'employee');
  const approved = await api('/api/manager/leaves/' + submitted.data.application.id + '/approve', { comment: '同意' }, manager);
  assert.equal(approved.status, 200, JSON.stringify(approved.data));

  const hr = await roleCookie('hr', 'hr');
  const pending = await api('/api/hr/leaves?status=待HR', undefined, hr);
  const target = pending.data.leaves.find((item) => item.id === submitted.data.application.id);
  assert.ok(target, '人事待审列表包含该申请');

  const final = await api('/api/hr/leaves/' + target.id + '/approve', { comment: '已核对余额' }, hr);
  assert.equal(final.status, 200);
  assert.equal(final.data.leave.status, '已通过');

  const after = await api('/api/employee/me', undefined, chen);
  const annualAfter = after.data.employee.balances.find((item) => item.type === 'annual').used;
  assert.equal(annualAfter, annualBefore + 1);

  const duplicate = await api('/api/hr/leaves/' + target.id + '/approve', {}, hr);
  assert.equal(duplicate.status, 409);
});

test('人事驳回必须填写原因', async () => {
  const chen = await roleCookie('chen', 'employee');
  const submitted = await api('/api/employee/leaves', {
    type: 'personal', startDate: futureWorkday(2), endDate: futureWorkday(2), half: false,
    reason: '单元测试-人事驳回',
  }, chen);
  assert.equal(submitted.status, 201);

  const manager = await roleCookie('manager', 'employee');
  await api('/api/manager/leaves/' + submitted.data.application.id + '/approve', { comment: '同意' }, manager);

  const hr = await roleCookie('hr', 'hr');
  const noReason = await api('/api/hr/leaves/' + submitted.data.application.id + '/reject', {}, hr);
  assert.equal(noReason.status, 400);
  assert.equal(noReason.data.error.field, 'comment');

  const rejected = await api('/api/hr/leaves/' + submitted.data.application.id + '/reject', { comment: '项目排期冲突' }, hr);
  assert.equal(rejected.status, 200);
  assert.equal(rejected.data.leave.status, '已驳回');
});

test('考勤管理返回员工汇总与异常清单', async () => {
  const cookie = await roleCookie('hr', 'hr');
  const res = await api('/api/hr/attendance?month=2026-11', undefined, cookie);
  assert.equal(res.status, 200);
  assert.ok(res.data.employees.length >= 9);
  assert.ok(res.data.summary.workdays > 0);
  assert.ok(Array.isArray(res.data.abnormal));
  assert.ok(res.data.abnormal.every((item) => ['迟到', '早退', '缺卡'].includes(item.status)));
});

test('人事补录考勤并可查询到记录，未来日期被拒绝', async () => {
  const cookie = await roleCookie('hr', 'hr');
  const list = await api('/api/hr/employees?q=陈屿', undefined, cookie);
  const id = list.data.employees[0].id;

  const future = await api('/api/hr/attendance/fix', {
    employeeId: id, date: '2999-01-01', status: '正常',
  }, cookie);
  assert.equal(future.status, 400);

  const fix = await api('/api/hr/attendance/fix', {
    employeeId: id, date: '2026-11-11', status: '迟到', checkIn: '09:20', checkOut: '18:30', note: '单元测试补录',
  }, cookie);
  assert.equal(fix.status, 200);

  const month = await api('/api/hr/attendance?month=2026-11', undefined, cookie);
  const row = month.data.abnormal.find((item) => item.date === '2026-11-11' && item.employeeId === id);
  assert.ok(row, '补录后异常列表可见');
  assert.equal(row.status, '迟到');
});

test('薪资核算、发放与工资条可见性联动', async () => {
  const hr = await roleCookie('hr', 'hr');
  const run = await api('/api/hr/payroll/run', { month: '2026-11' }, hr);
  assert.equal(run.status, 200);
  assert.ok(run.data.created >= 9);

  const list = await api('/api/hr/payroll?month=2026-11', undefined, hr);
  assert.equal(list.status, 200);
  assert.ok(list.data.rows.length >= 9);
  const row = list.data.rows.find((item) => item.name === '陈屿');
  assert.ok(row && row.id);
  assert.equal(row.status, '核算中');

  const chen = await roleCookie('chen', 'employee');
  const before = await api('/api/employee/salaries/2026-11', undefined, chen);
  assert.equal(before.status, 403, '未发放前工资条不可见');

  const paid = await api('/api/hr/payroll/' + row.id + '/pay', {}, hr);
  assert.equal(paid.status, 200);

  const after = await api('/api/employee/salaries/2026-11', undefined, chen);
  assert.equal(after.status, 200);
  assert.ok(after.data.payslip.net > 0);

  const twice = await api('/api/hr/payroll/' + row.id + '/pay', {}, hr);
  assert.equal(twice.status, 409);
});

test('薪资标准可查询、调薪写入历史与记录列表', async () => {
  const hr = await roleCookie('hr', 'hr');
  const list = await api('/api/hr/employees?q=唐宁', undefined, hr);
  const emp = list.data.employees[0];
  assert.ok(emp && emp.id);

  const standard = await api('/api/hr/employees/' + emp.id + '/salary-standard', undefined, hr);
  assert.equal(standard.status, 200);
  assert.equal(typeof standard.data.standard.base, 'number');

  const bad = await api('/api/hr/employees/' + emp.id + '/salary-adjustments', {
    base: emp.baseSalary + 500, reason: '涨', effectiveDate: '2026-12-01',
  }, hr);
  assert.equal(bad.status, 400, '调薪原因过短应被拒绝');

  const before = standard.data.standard.base;
  const ok = await api('/api/hr/employees/' + emp.id + '/salary-adjustments', {
    base: before + 800, post: standard.data.standard.post, allowance: standard.data.standard.allowance,
    reason: '年度绩效调薪，职责范围扩大', effectiveDate: '2026-12-01',
  }, hr);
  assert.equal(ok.status, 201, JSON.stringify(ok.data));
  assert.equal(ok.data.history[0].after.base, before + 800);

  const after = await api('/api/hr/employees/' + emp.id + '/salary-standard', undefined, hr);
  assert.equal(after.data.standard.base, before + 800);

  const records = await api('/api/hr/salary-adjustments?limit=20', undefined, hr);
  assert.equal(records.status, 200);
  const row = records.data.adjustments.find((item) => item.employeeId === emp.id);
  assert.ok(row, '调薪记录应出现在列表中');
  assert.equal(row.after.base, before + 800);
  assert.equal(row.reason, '年度绩效调薪，职责范围扩大');
});

test('人事可查看并处理员工考勤申诉', async () => {
  const chen = await roleCookie('chen', 'employee');
  const att = await api('/api/employee/attendance?month=2026-11', undefined, chen);
  const abnormal = att.data.records.find((r) => ['缺卡', '迟到', '早退'].includes(r.status));
  assert.ok(abnormal, '演示数据应包含可申诉的异常记录');

  const created = await api('/api/employee/attendance/appeals', { date: abnormal.date, reason: '外勤打卡未记录，请核实' }, chen);
  assert.equal(created.status, 201, JSON.stringify(created.data));

  const hr = await roleCookie('hr', 'hr');
  const list = await api('/api/hr/attendance/appeals', undefined, hr);
  assert.equal(list.status, 200);
  const item = list.data.appeals.find((a) => a.date === abnormal.date && a.name === '陈屿');
  assert.ok(item && item.status === '待处理');

  const empty = await api('/api/hr/attendance/appeals/' + item.id + '/reject', { comment: '' }, hr);
  assert.equal(empty.status, 400, '驳回必须填写原因');

  const approved = await api('/api/hr/attendance/appeals/' + item.id + '/approve', { comment: '已核实外勤打卡' }, hr);
  assert.equal(approved.status, 200, JSON.stringify(approved.data));
  assert.equal(approved.data.appeal.status, '已通过');

  const again = await api('/api/hr/attendance/appeals/' + item.id + '/approve', {}, hr);
  assert.equal(again.status, 409);

  const after = await api('/api/employee/attendance?month=2026-11', undefined, chen);
  const fixed = after.data.records.find((r) => r.date === abnormal.date);
  assert.equal(fixed.status, '正常', '通过申诉后该日应改为正常');
});

test('人事报表包含结构、考勤、请假与成本', async () => {
  const cookie = await roleCookie('hr', 'hr');
  const res = await api('/api/hr/report?month=2026-11', undefined, cookie);
  assert.equal(res.status, 200);
  assert.ok(res.data.structure.total >= 9);
  assert.ok(res.data.structure.byDept.length > 0);
  assert.ok(res.data.attendance.workdays > 0);
  assert.ok(res.data.cost.gross > 0);
});

test('合同新签写入合同表并同步员工档案', async () => {
  const hr = await roleCookie('hr', 'hr');
  const list = await api('/api/hr/employees?q=唐宁', undefined, hr);
  const emp = list.data.employees[0];
  const contractNo = 'HT-TEST-' + Date.now();
  const created = await api('/api/hr/employees/' + emp.id + '/contracts', {
    contractNo,
    contractType: '固定期限',
    startDate: '2026-12-01',
    endDate: '2029-11-30',
    signedAt: '2026-11-23',
    remark: '单元测试续签',
  }, hr);
  assert.equal(created.status, 201);
  assert.equal(created.data.current.contractNo, contractNo);
  assert.equal(created.data.current.status, '生效中');

  const detail = await api('/api/hr/employees/' + emp.id, undefined, hr);
  assert.equal(detail.data.contracts[0].contractNo, contractNo);

  const dup = await api('/api/hr/employees/' + emp.id + '/contracts', {
    contractNo, contractType: '固定期限', startDate: '2026-12-01',
  }, hr);
  assert.equal(dup.status, 409);
  assert.equal(dup.data.error.field, 'contractNo');
});

test('离职办理走 terminate 并写入离职日期', async () => {
  const hr = await roleCookie('hr', 'hr');
  const list = await api('/api/hr/employees?q=陆行舟', undefined, hr);
  const emp = list.data.employees[0];
  const res = await api('/api/hr/employees/' + emp.id + '/terminate', {
    date: '2026-11-30', reason: '单元测试离职',
  }, hr);
  assert.equal(res.status, 200);
  assert.equal(res.data.employee.status, '已离职');

  const twice = await api('/api/hr/employees/' + emp.id + '/terminate', { date: '2026-11-30' }, hr);
  assert.equal(twice.status, 409);
});

test('人事可以批量提醒考勤异常员工', async () => {
  const hr = await roleCookie('hr', 'hr');
  const res = await api('/api/hr/attendance/remind', { date: new Date().toISOString().slice(0, 10) }, hr);
  assert.equal(res.status, 200);
  assert.equal(typeof res.data.count, 'number');

  const chen = await roleCookie('chen', 'employee');
  const denied = await api('/api/hr/attendance/remind', {}, chen);
  assert.equal(denied.status, 403);
});

test('员工与匿名用户不能访问人事接口', async () => {
  const anon = await api('/api/hr/overview');
  assert.equal(anon.status, 401);
  const chen = await roleCookie('chen', 'employee');
  const denied = await api('/api/hr/overview', undefined, chen);
  assert.equal(denied.status, 403);
});
