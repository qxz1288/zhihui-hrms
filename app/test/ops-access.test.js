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

test.before(async () => {
  const config = loadConfig({ dbFile: ':memory:', devMode: true, port: 0 });
  config.secret = 'test-secret-ops-access-0123456789abcdef';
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

test('访问控制台返回数据库中的角色、菜单与初始授权', async () => {
  const cookie = await opsCookie();
  const res = await api('/api/ops/access', undefined, cookie);
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.roles.length, 5);
  const gm = res.data.roles.find((role) => role.key === 'GM');
  assert.ok(gm, '角色表包含总经理');
  assert.ok(gm.menuKeys.includes('reports'));
  const admin = res.data.roles.find((role) => role.key === 'ADMIN');
  assert.ok(admin.builtin);
  assert.ok(admin.menuKeys.includes('settings'));
  assert.ok(admin.menuKeys.includes('employees'));
  const employee = res.data.roles.find((role) => role.key === 'EMPLOYEE');
  assert.equal(employee.menuKeys.includes('employees'), false);
  assert.ok(res.data.menus.length >= 4);
  const overview = res.data.menus.find((group) => group.group === '概览');
  assert.ok(overview.items.some((item) => item.key === 'dashboard'));
});

test('角色可以新增、编辑并查询，重复标识返回 409', async () => {
  const cookie = await opsCookie();
  const created = await api('/api/ops/roles', {
    key: 'auditor', label: '审计员', scope: '只读全部数据', desc: '查看操作日志与薪资审计', sort: 50,
  }, cookie);
  assert.equal(created.status, 201, JSON.stringify(created.data));
  assert.equal(created.data.role.key, 'AUDITOR');
  assert.equal(created.data.role.builtin, false);
  assert.equal(created.data.role.label, '审计员');

  const duplicate = await api('/api/ops/roles', { key: 'AUDITOR', label: '重复角色', scope: '仅本人' }, cookie);
  assert.equal(duplicate.status, 409);

  const invalid = await api('/api/ops/roles', { key: '9bad', label: '非法角色', scope: '仅本人' }, cookie);
  assert.equal(invalid.status, 400);
  assert.equal(invalid.data.error.field, 'key');

  const updated = await api('/api/ops/roles/AUDITOR', { label: '合规审计', status: 'disabled' }, cookie, 'PATCH');
  assert.equal(updated.status, 200, JSON.stringify(updated.data));
  assert.equal(updated.data.role.label, '合规审计');
  assert.equal(updated.data.role.status, 'disabled');

  const access = await api('/api/ops/access', undefined, cookie);
  const role = access.data.roles.find((item) => item.key === 'AUDITOR');
  assert.equal(role.label, '合规审计');
  assert.equal(role.status, 'disabled');
});

test('角色授权可整体替换，非法菜单整批拒绝', async () => {
  const cookie = await opsCookie();
  const granted = await api('/api/ops/roles/AUDITOR/menus', { menuKeys: ['dashboard', 'settings', 'salary'] }, cookie, 'PUT');
  assert.equal(granted.status, 200, JSON.stringify(granted.data));
  assert.deepEqual(granted.data.role.menuKeys.sort(), ['dashboard', 'salary', 'settings']);

  const empty = await api('/api/ops/roles/AUDITOR/menus', { menuKeys: [] }, cookie, 'PUT');
  assert.equal(empty.status, 200);
  assert.deepEqual(empty.data.role.menuKeys, []);

  const bad = await api('/api/ops/roles/AUDITOR/menus', { menuKeys: ['dashboard', 'not-a-menu'] }, cookie, 'PUT');
  assert.equal(bad.status, 400);
  assert.equal(bad.data.error.field, 'menuKeys');

  const stillEmpty = await api('/api/ops/roles/AUDITOR/menus', { menuKeys: ['dashboard'] }, cookie, 'PUT');
  assert.equal(stillEmpty.status, 200);
});

test('菜单可以新增、编辑、删除，重复标识返回 409', async () => {
  const cookie = await opsCookie();
  const created = await api('/api/ops/menus', {
    key: 'audit-center', group: '系统', name: '审计中心', path: '/app#audit', sort: 20,
  }, cookie);
  assert.equal(created.status, 201, JSON.stringify(created.data));
  assert.equal(created.data.menu.key, 'audit-center');
  assert.equal(created.data.menu.group, '系统');

  const duplicate = await api('/api/ops/menus', {
    key: 'audit-center', group: '系统', name: '重复菜单', path: '/app#dup',
  }, cookie);
  assert.equal(duplicate.status, 409);

  const badPath = await api('/api/ops/menus', {
    key: 'bad-path', group: '系统', name: '坏路径', path: 'app#x',
  }, cookie);
  assert.equal(badPath.status, 400);
  assert.equal(badPath.data.error.field, 'path');

  const updated = await api('/api/ops/menus/audit-center', {
    name: '合规中心', path: '/app#compliance', status: 'disabled',
  }, cookie, 'PATCH');
  assert.equal(updated.status, 200, JSON.stringify(updated.data));
  assert.equal(updated.data.menu.name, '合规中心');
  assert.equal(updated.data.menu.path, '/app#compliance');
  assert.equal(updated.data.menu.status, 'disabled');

  const menus = await api('/api/ops/menus', undefined, cookie);
  const system = menus.data.menus.find((group) => group.group === '系统');
  assert.ok(system.items.some((item) => item.key === 'audit-center' && item.name === '合规中心'));
});

test('删除菜单会一并清理角色授权，内置角色与在用角色不可删除', async () => {
  const cookie = await opsCookie();
  await api('/api/ops/menus', { key: 'temp-menu', group: '系统', name: '临时菜单', path: '/app#temp' }, cookie);
  await api('/api/ops/roles/AUDITOR/menus', { menuKeys: ['temp-menu', 'dashboard'] }, cookie, 'PUT');

  const removed = await api('/api/ops/menus/temp-menu', undefined, cookie, 'DELETE');
  assert.equal(removed.status, 200, JSON.stringify(removed.data));
  const role = (await api('/api/ops/access', undefined, cookie)).data.roles.find((item) => item.key === 'AUDITOR');
  assert.deepEqual(role.menuKeys, ['dashboard']);

  const builtin = await api('/api/ops/roles/HR', undefined, cookie, 'DELETE');
  assert.equal(builtin.status, 409);
  assert.match(builtin.data.error.message, /内置角色/);

  const inUse = await api('/api/ops/roles/auditor', undefined, cookie, 'DELETE');
  assert.equal(inUse.status, 200, JSON.stringify(inUse.data));
});

test('角色与菜单变更写入操作日志', async () => {
  const cookie = await opsCookie();
  await api('/api/ops/roles', { key: 'LOGGER', label: '日志员', scope: '仅本人' }, cookie);
  await api('/api/ops/menus', { key: 'log-view', group: '系统', name: '日志查看', path: '/app#log' }, cookie);
  const logs = await api('/api/ops/logs?kind=operation&page=1&pageSize=50', undefined, cookie);
  assert.equal(logs.status, 200);
  const actions = logs.data.rows.map((row) => row.action);
  assert.ok(actions.includes('role.create'));
  assert.ok(actions.includes('menu.create'));
  assert.ok(actions.includes('role.menus'));
  assert.ok(actions.includes('menu.delete'));
});
