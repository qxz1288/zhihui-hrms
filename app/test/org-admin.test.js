'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { loadConfig } = require('../server/config');
const { createApp } = require('../server/index');

const silent = { info() {}, warn() {}, error() {} };
const PASSWORD = 'Admin@123';

let app;
let base;
let deptId;
let positionId;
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
  config.secret = 'test-secret-orgadmin-0123456789';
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
  const res = await api('/api/auth/login', {
    channel: 'password',
    username,
    password: PASSWORD,
    identity,
  });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  return res.cookie;
}

test('组织总览返回种子部门树与岗位', async () => {
  const cookie = await login('hr', 'hr');
  const res = await api('/api/hr/org', undefined, cookie);
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.ok(res.data.totals.departments >= 9);
  assert.equal(res.data.tree.length >= 1, true);
  const rnd = res.data.departments.find((d) => d.name === '研发部');
  assert.ok(rnd, '应包含研发部');
  assert.equal(rnd.parentId, '0');
  assert.equal(res.data.tree.length >= 4, true, '一级部门应至少包含总经办、人力资源部、研发部、市场部、财务部');
  assert.ok(Array.isArray(rnd.children));
});

test('可新增部门与岗位，同级重名返回 409', async () => {
  const cookie = await login('hr', 'hr');
  const created = await api('/api/hr/org/departments', { name: '质量保障部', parentId: '1', sort: 10 }, cookie);
  assert.equal(created.status, 201, JSON.stringify(created.data));
  deptId = created.data.department.id;
  assert.equal(created.data.department.parentId, '1');

  const duplicate = await api('/api/hr/org/departments', { name: '质量保障部', parentId: '1' }, cookie);
  assert.equal(duplicate.status, 409);

  const position = await api(
    '/api/hr/org/positions',
    { name: '质量工程师', deptId, level: 'P5', sort: 1 },
    cookie
  );
  assert.equal(position.status, 201, JSON.stringify(position.data));
  positionId = position.data.position.id;
  assert.equal(position.data.position.deptName, '质量保障部');

  const dupPos = await api('/api/hr/org/positions', { name: '质量工程师', deptId }, cookie);
  assert.equal(dupPos.status, 409);
});

test('部门改名联动员工 dept_name，岗位改名联动 position', async () => {
  const cookie = await login('hr', 'hr');
  const created = await api(
    '/api/hr/employees',
    {
      name: '组织测试员',
      phone: '13900004444',
      email: 'org-test@zhihui.com',
      deptId,
      position: '质量工程师',
      hireDate: '2026-04-01',
      status: '试用',
    },
    cookie
  );
  assert.equal(created.status, 201, JSON.stringify(created.data));
  employeeId = created.data.employee.id;
  assert.equal(created.data.employee.deptName, '质量保障部');

  const renamed = await api('/api/hr/org/departments/' + deptId, { name: '质量与效能部' }, cookie, 'PATCH');
  assert.equal(renamed.status, 200, JSON.stringify(renamed.data));

  const detail = await api('/api/hr/employees/' + employeeId, undefined, cookie);
  assert.equal(detail.data.employee.deptName, '质量与效能部');

  const posRenamed = await api('/api/hr/org/positions/' + positionId, { name: '效能工程师' }, cookie, 'PATCH');
  assert.equal(posRenamed.status, 200, JSON.stringify(posRenamed.data));
  const detail2 = await api('/api/hr/employees/' + employeeId, undefined, cookie);
  assert.equal(detail2.data.employee.position, '效能工程师');
});

test('部门不能移动到自己的后代，存在下级/岗位/员工时不能删除', async () => {
  const cookie = await login('hr', 'hr');
  const parent = await api('/api/hr/org/departments', { name: '一级项目部', parentId: '1' }, cookie);
  const child = await api(
    '/api/hr/org/departments',
    { name: '二级项目组', parentId: parent.data.department.id },
    cookie
  );
  assert.equal(child.status, 201, JSON.stringify(child.data));

  const cycle = await api(
    '/api/hr/org/departments/' + parent.data.department.id,
    { parentId: child.data.department.id },
    cookie,
    'PATCH'
  );
  assert.equal(cycle.status, 400);
  assert.equal(cycle.data.error.field, 'parentId');

  const delParent = await api('/api/hr/org/departments/' + parent.data.department.id, undefined, cookie, 'DELETE');
  assert.equal(delParent.status, 409);

  const delDept = await api('/api/hr/org/departments/' + deptId, undefined, cookie, 'DELETE');
  assert.equal(delDept.status, 409);

  const delPos = await api('/api/hr/org/positions/' + positionId, undefined, cookie, 'DELETE');
  assert.equal(delPos.status, 409);
});

test('空部门可创建后删除，员工无权访问组织维护接口', async () => {
  const cookie = await login('hr', 'hr');
  const empty = await api('/api/hr/org/departments', { name: '临时项目组', parentId: '1' }, cookie);
  assert.equal(empty.status, 201);
  const del = await api('/api/hr/org/departments/' + empty.data.department.id, undefined, cookie, 'DELETE');
  assert.equal(del.status, 200, JSON.stringify(del.data));

  const employee = await login('chen', 'employee');
  const forbidden = await api('/api/hr/org', undefined, employee);
  assert.equal(forbidden.status, 403);
});
