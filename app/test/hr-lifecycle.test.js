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

test.before(async () => {
  const config = loadConfig({ dbFile: ':memory:', devMode: true, port: 0 });
  config.secret = 'test-secret-lifecycle-0123456789';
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

async function hrCookie() {
  const res = await api('/api/auth/login', { channel: 'password', username: 'hr', password: PASSWORD, identity: 'hr' });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  return res.cookie;
}

const NEW_EMPLOYEE = {
  name: '测试新人',
  phone: '13900002222',
  email: 'newbie@zhihui.com',
  deptName: '研发部 · 后端组',
  position: '后端工程师',
  level: 'P4',
  status: '试用',
  hireDate: '2026-03-01',
  gender: '男',
  birthday: '1996-05-12',
  education: '本科',
  idCard: '110101199605120011',
  address: '北京市海淀区',
  emergencyName: '测试家属',
  emergencyRel: '配偶',
  emergencyPhone: '13900003333',
  baseSalary: 15000,
  postSalary: 4000,
  allowance: 600,
  note: '生命周期接口测试',
};

test('人事可新增员工，工号自动生成并初始化假期与入职异动', async () => {
  const cookie = await hrCookie();
  const created = await api('/api/hr/employees', NEW_EMPLOYEE, cookie);
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const employee = created.data.employee;
  assert.match(employee.empNo, /^[A-Z]{2}\d{4,6}$/);
  assert.equal(employee.name, '测试新人');
  assert.equal(employee.deptId, '32');
  assert.equal(employee.deptName, '研发部 · 后端组');
  assert.equal(employee.status, '试用');

  const detail = await api('/api/hr/employees/' + employee.id, undefined, cookie);
  assert.equal(detail.status, 200);
  assert.equal(detail.data.balances.length, 5);
  assert.equal(detail.data.changes[0].kind, 'onboard');
  assert.ok(detail.data.contracts.length >= 0);

  const duplicated = await api('/api/hr/employees', { ...NEW_EMPLOYEE, email: 'other@zhihui.com' }, cookie);
  assert.equal(duplicated.status, 409);
  assert.equal(duplicated.data.error.field, 'phone');

  const future = await api('/api/hr/employees', { ...NEW_EMPLOYEE, phone: '13900004444', email: 'future@zhihui.com', hireDate: '2099-01-01' }, cookie);
  assert.equal(future.status, 400);
  assert.equal(future.data.error.field, 'hireDate');

  const badIdentity = await api('/api/hr/employees', { ...NEW_EMPLOYEE, phone: '13900004445', email: 'identity@zhihui.com', idCard: '123' }, cookie);
  assert.equal(badIdentity.status, 400);
  assert.equal(badIdentity.data.error.field, 'idCard');
});

test('人事可全字段编辑、异动、调薪并记录变更历史', async () => {
  const cookie = await hrCookie();
  const created = await api('/api/hr/employees', { ...NEW_EMPLOYEE, phone: '13900005555', email: 'flow@zhihui.com' }, cookie);
  const id = created.data.employee.id;

  const patched = await api('/api/hr/employees/' + id, {
    name: '测试改名',
    position: '高级后端工程师',
    level: 'P5',
    deptId: '31',
    deptName: '研发部 · 前端组',
    phone: '13900005556',
    email: 'flow2@zhihui.com',
    address: '上海市浦东新区',
    emergencyName: '新联系人',
    emergencyPhone: '13900006666',
    baseSalary: 18000,
    note: '全字段更新',
    reason: '组织调整与晋升',
  }, cookie, 'PATCH');
  assert.equal(patched.status, 200, JSON.stringify(patched.data));
  assert.equal(patched.data.employee.name, '测试改名');
  assert.equal(patched.data.employee.deptId, '31');
  assert.equal(patched.data.employee.baseSalary, 18000);
  assert.ok(patched.data.changed.includes('姓名'));

  const transfer = await api('/api/hr/employees/' + id + '/transfer', {
    deptName: '市场部',
    position: '市场专员',
    reason: '内部转岗',
  }, cookie);
  assert.equal(transfer.status, 200, JSON.stringify(transfer.data));
  assert.equal(transfer.data.employee.deptId, '4');

  const noReason = await api('/api/hr/employees/' + id + '/transfer', { deptName: '财务部' }, cookie);
  assert.equal(noReason.status, 400);

  const adjusted = await api('/api/hr/employees/' + id + '/salary-adjustments', {
    base: 20000,
    post: 5000,
    reason: '年度调薪',
    effectiveDate: '2026-12-01',
  }, cookie);
  assert.equal(adjusted.status, 201, JSON.stringify(adjusted.data));
  assert.equal(adjusted.data.employee.baseSalary, 20000);
  assert.equal(adjusted.data.standard.total, 25600);
  assert.equal(adjusted.data.history.length, 1);

  const same = await api('/api/hr/employees/' + id + '/salary-adjustments', {
    base: 20000, post: 5000, allowance: 600, reason: '无变化',
  }, cookie);
  assert.equal(same.status, 400);

  const changes = await api('/api/hr/employees/' + id + '/changes', undefined, cookie);
  assert.equal(changes.status, 200);
  const kinds = changes.data.changes.map((item) => item.kind);
  assert.ok(kinds.includes('transfer'));
  assert.ok(kinds.includes('salary'));
});

test('合同可新增、续签并同步员工当前合同', async () => {
  const cookie = await hrCookie();
  const created = await api('/api/hr/employees', { ...NEW_EMPLOYEE, phone: '13900007777', email: 'contract@zhihui.com' }, cookie);
  const id = created.data.employee.id;

  const first = await api('/api/hr/employees/' + id + '/contracts', {
    contractNo: 'HT-2026-0001',
    contractType: '固定期限',
    startDate: '2026-03-01',
    endDate: '2029-02-28',
  }, cookie);
  assert.equal(first.status, 201, JSON.stringify(first.data));
  assert.equal(first.data.current.contractNo, 'HT-2026-0001');

  const renewed = await api('/api/hr/employees/' + id + '/contracts', {
    contractNo: 'HT-2029-0001',
    contractType: '固定期限',
    startDate: '2029-03-01',
    endDate: '2032-02-29',
  }, cookie);
  assert.equal(renewed.status, 201);
  assert.equal(renewed.data.contracts.length, 2);
  assert.equal(renewed.data.contracts[1].status, '已续签');

  const detail = await api('/api/hr/employees/' + id, undefined, cookie);
  assert.equal(detail.data.employee.contract.no, 'HT-2029-0001');

  const duplicate = await api('/api/hr/employees/' + id + '/contracts', {
    contractNo: 'HT-2029-0001', startDate: '2032-03-01', endDate: '2035-02-28',
  }, cookie);
  assert.equal(duplicate.status, 409);

  const reversed = await api('/api/hr/employees/' + id + '/contracts', {
    contractNo: 'HT-BAD', startDate: '2030-01-01', endDate: '2029-01-01',
  }, cookie);
  assert.equal(reversed.status, 400);
  assert.equal(reversed.data.error.field, 'endDate');
});

test('批量导入可预检与入库，错误返回行号；导出返回 CSV', async () => {
  const cookie = await hrCookie();
  const rows = [
    { ...NEW_EMPLOYEE, name: '导入甲', phone: '13900008881', email: 'import-a@zhihui.com' },
    { ...NEW_EMPLOYEE, name: '导入乙', phone: '13900008882', email: 'import-b@zhihui.com' },
  ];
  const dry = await api('/api/hr/employees/import', { rows, dryRun: true }, cookie);
  assert.equal(dry.status, 200);
  assert.equal(dry.data.valid, 2);
  assert.equal(dry.data.created, 0);

  const before = await api('/api/hr/employees?q=导入甲', undefined, cookie);
  assert.equal(before.data.total, 0);

  const bad = await api('/api/hr/employees/import', {
    rows: [rows[0], { ...rows[1], phone: '123' }],
  }, cookie);
  assert.equal(bad.status, 400);
  assert.equal(bad.data.error.rows.length, 1);
  assert.equal(bad.data.error.rows[0].row, 2);
  assert.equal(bad.data.error.rows[0].field, 'phone');

  const dupInBatch = await api('/api/hr/employees/import', {
    rows: [rows[0], { ...rows[1], phone: rows[0].phone }],
  }, cookie);
  assert.equal(dupInBatch.status, 400);
  assert.equal(dupInBatch.data.error.rows.length, 1);

  const imported = await api('/api/hr/employees/import', { rows }, cookie);
  assert.equal(imported.status, 200, JSON.stringify(imported.data));
  assert.equal(imported.data.created, 2);

  const exported = await api('/api/hr/employees/export?dept=后端组', undefined, cookie);
  assert.equal(exported.status, 200);
  assert.ok(exported.data.filename.endsWith('.csv'));
  assert.ok(exported.data.count >= 2);
  assert.ok(exported.data.csv.split('\r\n')[0].includes('工号'));
  assert.ok(exported.data.csv.includes('导入甲'));
});

test('离职接口写入离职日期并产生离职异动', async () => {
  const cookie = await hrCookie();
  const created = await api('/api/hr/employees', { ...NEW_EMPLOYEE, phone: '13900009991', email: 'leave@zhihui.com' }, cookie);
  const id = created.data.employee.id;

  const res = await api('/api/hr/employees/' + id + '/terminate', {
    date: '2026-12-31',
    reason: '个人原因',
  }, cookie);
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.employee.status, '已离职');
  assert.equal(res.data.employee.leaveDate, '2026-12-31');

  const changes = await api('/api/hr/employees/' + id + '/changes', undefined, cookie);
  assert.equal(changes.data.changes[0].kind, 'offboard');

  const again = await api('/api/hr/employees/' + id + '/terminate', {}, cookie);
  assert.equal(again.status, 409);
});
