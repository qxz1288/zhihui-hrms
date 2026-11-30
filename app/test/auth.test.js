'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { loadConfig } = require('../server/config');
const { createApp } = require('../server/index');

const silent = { info() {}, warn() {}, error() {} };
const MAILBOX = 'office@zhihui.test';
const PASSWORD = 'Admin@123';

let app;
let base;

function start() {
  return new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
}

async function api(pathname, body, cookie) {
  const res = await fetch(base + pathname, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(cookie ? { cookie } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  const setCookie = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
  return {
    status: res.status,
    data,
    cookie: (setCookie[0] || '').split(';')[0],
    rawCookie: setCookie[0] || '',
  };
}

function defaultIdentity(username) {
  if (username === 'hr') return 'hr';
  if (username === 'admin') return 'ops';
  return 'employee';
}

function loginBody(username, extra) {
  return Object.assign(
    { channel: 'password', username, password: PASSWORD, identity: defaultIdentity(username) },
    extra
  );
}

async function login(username, extra) {
  return api('/api/auth/login', loginBody(username, extra));
}

async function hrCookie() {
  const res = await login('hr');
  assert.equal(res.status, 200);
  return res.cookie;
}

test.before(async () => {
  const config = loadConfig({ dbFile: ':memory:', devMode: true, port: 0 });
  config.secret = 'test-secret-0123456789abcdef0123456789abcdef';
  // 测试不读取本机真实 SMTP（.env 可能已配置），强制走演示通道
  config.smtp = { host: '' };
  config.companyMailbox = MAILBOX;
  config.operatorPassword = 'Ops@2026';
  app = createApp(config, silent);
  await start();
  base = `http://127.0.0.1:${app.server.address().port}`;
});

test.after(async () => {
  await app.close();
});

test('meta：演示模式、公司总邮箱、注册已关闭', async () => {
  const { status, data } = await api('/api/meta');
  assert.equal(status, 200);
  assert.equal(data.devMode, true);
  assert.equal(data.channels.email, false);
  assert.equal(data.companyMailbox, MAILBOX);
  assert.equal(data.registration, false);
});

test('用户名 + 密码登录四种角色', async () => {
  const chen = await login('chen');
  assert.equal(chen.status, 200);
  assert.equal(chen.data.user.role, 'EMPLOYEE');
  assert.equal(chen.data.user.username, 'chen');
  assert.equal(chen.data.user.email, undefined, 'publicUser 不应返回邮箱');
  assert.ok(chen.cookie.includes('zhihui_sid='));

  const manager = await login('manager');
  assert.equal(manager.status, 200);
  assert.equal(manager.data.user.role, 'MANAGER');

  const hr = await login('hr');
  assert.equal(hr.status, 200);
  assert.equal(hr.data.user.role, 'HR');

  const ops = await login('admin', { secondPassword: 'Ops@2026' });
  assert.equal(ops.status, 200);
  assert.equal(ops.data.user.role, 'ADMIN');
});

test('运维账号必须二次校验', async () => {
  const missing = await login('admin');
  assert.equal(missing.status, 428);
  assert.equal(missing.data.error.code, 'SECOND_PASSWORD_REQUIRED');
  assert.equal(missing.data.error.field, 'secondPassword');

  const wrong = await login('admin', { secondPassword: 'wrong-pass' });
  assert.equal(wrong.status, 401);
  assert.equal(wrong.data.error.field, 'secondPassword');

  const ok = await login('admin', { secondPassword: 'Ops@2026' });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.user.role, 'ADMIN');
  assert.ok(ok.cookie.includes('zhihui_sid='));
});

test('登录不再要求身份，账号角色自动决定工作台', async () => {
  const hr = await login('hr');
  assert.equal(hr.status, 200);
  assert.equal(hr.data.user.role, 'HR');

  const chen = await api('/api/auth/login', { channel: 'password', username: 'chen', password: PASSWORD });
  assert.equal(chen.status, 200);
  assert.equal(chen.data.user.role, 'EMPLOYEE');

  const manager = await login('manager');
  assert.equal(manager.status, 200);
  assert.equal(manager.data.user.role, 'MANAGER');
});

test('邮箱登录：仅人事/运维可用，且必须匹配公司总邮箱', async () => {
  const hr = await api('/api/auth/login', {
    channel: 'email',
    email: MAILBOX,
    username: 'hr',
    identity: 'hr',
    mode: 'password',
    password: PASSWORD,
  });
  assert.equal(hr.status, 200);
  assert.equal(hr.data.user.role, 'HR');

  const wrongMailbox = await api('/api/auth/login', {
    channel: 'email',
    email: 'someone@else.test',
    username: 'hr',
    identity: 'hr',
    mode: 'password',
    password: PASSWORD,
  });
  assert.equal(wrongMailbox.status, 400);
  assert.equal(wrongMailbox.data.error.field, 'email');

  const employee = await api('/api/auth/login', {
    channel: 'email',
    email: MAILBOX,
    username: 'chen',
    identity: 'employee',
    mode: 'password',
    password: PASSWORD,
  });
  assert.equal(employee.status, 403);
  assert.equal(employee.data.error.field, 'channel');
});

test('邮箱验证码登录：验证码发到公司总邮箱', async () => {
  const sent = await api('/api/auth/code', { purpose: 'login', username: 'hr' });
  assert.equal(sent.status, 200);
  assert.match(sent.data.devCode, /^\d{6}$/);
  assert.equal(sent.data.purpose, 'login');

  const loginRes = await api('/api/auth/login', {
    channel: 'email',
    email: MAILBOX,
    username: 'hr',
    identity: 'hr',
    mode: 'code',
    code: sent.data.devCode,
  });
  assert.equal(loginRes.status, 200);
  assert.equal(loginRes.data.user.username, 'hr');
});

test('普通员工不能申请邮箱验证码，也不能走邮箱入口验证码', async () => {
  const sent = await api('/api/auth/code', { purpose: 'login', username: 'chen' });
  assert.equal(sent.status, 403);
  assert.equal(sent.data.error.field, 'username');

  const loginRes = await api('/api/auth/login', {
    channel: 'email',
    email: MAILBOX,
    username: 'chen',
    identity: 'employee',
    mode: 'code',
    code: '123456',
  });
  assert.equal(loginRes.status, 403);
  assert.equal(loginRes.data.error.field, 'channel');
});

test('账号登录不允许验证码模式', async () => {
  const res = await api('/api/auth/login', {
    channel: 'password',
    username: 'chen',
    identity: 'employee',
    mode: 'code',
    code: '123456',
  });
  assert.equal(res.status, 400);
  assert.equal(res.data.error.field, 'channel');
});

test('密码错误累计后锁定', async () => {
  for (let i = 0; i < 5; i += 1) {
    const res = await login('manager', { password: 'WrongPass1' });
    assert.ok([401, 423].includes(res.status));
  }
  const locked = await login('manager');
  assert.equal(locked.status, 423);
  assert.ok(locked.data.error.retryAfter > 0);
});

test('不存在的登录名返回统一的 401', async () => {
  const res = await login('nobody');
  assert.equal(res.status, 401);
  assert.equal(res.data.error.message, '登录名或密码不正确');
});

test('人事创建账号：验证码 + 类型 + 登录名 + 密码', async () => {
  const cookie = await hrCookie();

  const sent = await api('/api/admin/accounts/code', { purpose: 'create' }, cookie);
  assert.equal(sent.status, 200);
  assert.match(sent.data.devCode, /^\d{6}$/);

  const created = await api(
    '/api/admin/accounts',
    { type: 'employee', username: 'alice', name: '爱丽丝', password: 'Passw0rd', code: sent.data.devCode },
    cookie
  );
  assert.equal(created.status, 201);
  assert.equal(created.data.user.username, 'alice');
  assert.equal(created.data.user.role, 'EMPLOYEE');

  const loginAlice = await login('alice', { password: 'Passw0rd' });
  assert.equal(loginAlice.status, 200);
  assert.equal(loginAlice.data.user.name, '爱丽丝');

  const list = await api('/api/admin/accounts', undefined, cookie);
  assert.equal(list.status, 200);
  assert.ok(list.data.accounts.some((user) => user.username === 'alice'));
});

test('重复登录名被拒绝（409，字段 username）', async () => {
  const cookie = await hrCookie();
  const res = await api(
    '/api/admin/accounts',
    { type: 'employee', username: 'alice', password: 'Passw0rd', code: '000000' },
    cookie
  );
  assert.equal(res.status, 409);
  assert.equal(res.data.error.field, 'username');
});

test('只有人事/运维能查看或创建账号', async () => {
  const chen = await login('chen');
  const list = await api('/api/admin/accounts', undefined, chen.cookie);
  assert.equal(list.status, 403);

  const create = await api(
    '/api/admin/accounts',
    { type: 'employee', username: 'bob', password: 'Passw0rd', code: '123456' },
    chen.cookie
  );
  assert.equal(create.status, 403);

  const anonymous = await api('/api/admin/accounts');
  assert.equal(anonymous.status, 401);

  const anonymousCode = await api('/api/admin/accounts/code', { purpose: 'create' });
  assert.equal(anonymousCode.status, 401);
});

test('人事不能创建运维账号（403，字段 type）', async () => {
  const cookie = await hrCookie();
  const res = await api(
    '/api/admin/accounts',
    { type: 'ops', username: 'ops2', password: 'Passw0rd', secondPassword: 'Ops@2026', code: '000000' },
    cookie
  );
  assert.equal(res.status, 403);
  assert.equal(res.data.error.field, 'type');
});

test('公开注册接口已关闭', async () => {
  const res = await api('/api/auth/register', { username: 'x', password: 'Passw0rd' });
  assert.equal(res.status, 403);
  assert.equal(res.data.error.code, 'REGISTRATION_CLOSED');
});

test('建号参数校验：登录名与密码', async () => {
  const cookie = await hrCookie();

  const badName = await api(
    '/api/admin/accounts',
    { type: 'employee', username: 'a@b', password: 'Passw0rd', code: '000000' },
    cookie
  );
  assert.equal(badName.status, 400);
  assert.equal(badName.data.error.field, 'username');

  const badPassword = await api(
    '/api/admin/accounts',
    { type: 'employee', username: 'bob', password: '12345678', code: '000000' },
    cookie
  );
  assert.equal(badPassword.status, 400);
  assert.equal(badPassword.data.error.field, 'password');
});

test('60 秒内重复获取建号验证码返回 429', async () => {
  const ops = await login('admin', { secondPassword: 'Ops@2026' });
  assert.equal(ops.status, 200);
  const cookie = ops.cookie;
  const first = await api('/api/admin/accounts/code', { purpose: 'create' }, cookie);
  assert.equal(first.status, 200);
  const second = await api('/api/admin/accounts/code', { purpose: 'create' }, cookie);
  assert.equal(second.status, 429);
  assert.ok(second.data.error.retryAfter > 0 && second.data.error.retryAfter <= 60);
});

test('退出登录后会话失效', async () => {
  const res = await login('chen');
  const out = await api('/api/auth/logout', {}, res.cookie);
  assert.equal(out.status, 200);
  assert.match(out.rawCookie, /Max-Age=0/);

  const me = await api('/api/auth/me', undefined, res.cookie);
  assert.equal(me.status, 401);
});

test('未登录访问 me 返回 401', async () => {
  const me = await api('/api/auth/me');
  assert.equal(me.status, 401);
  assert.equal(me.data.error.code, 'UNAUTHORIZED');
});
