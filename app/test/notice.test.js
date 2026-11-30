'use strict';

/**
 * 公告测试：总经理发布 → 全公司可见 → 已读回执 → 置顶/编辑/撤回
 * 运行：node test/notice.test.js
 */

const test = require('node:test');
const assert = require('node:assert');

const { openDb } = require('../server/db');
const { loadConfig } = require('../server/config');
const { createApp } = require('../server/index');

const silent = { info() {}, warn() {}, error() {} };

let base = '';
let app = null;

async function api(path, body, cookie, method) {
  const res = await fetch(base + path, {
    method: method || (body === undefined ? 'GET' : 'POST'),
    headers: { 'Content-Type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (err) { data = null; }
  return { status: res.status, data };
}

async function cookieOf(username, identity, secondPassword) {
  const res = await fetch(base + '/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ channel: 'password', username, password: 'Admin@123', identity, secondPassword }),
  });
  assert.equal(res.status, 200, `${username} 登录失败`);
  return (res.headers.getSetCookie() || []).map((c) => c.split(';')[0]).join('; ');
}

test.before(async () => {
  const db = openDb(':memory:');
  const config = loadConfig({ dbFile: ':memory:', devMode: true, port: 0, host: '127.0.0.1' });
  config.smtp = { host: '' };
  config.companyMailbox = 'office@zhihui.test';
  config.operatorPassword = 'Ops@2026';
  config.authSecret = 'test-secret-notice';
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

test('未登录不能读公告', async () => {
  const res = await api('/api/notices');
  assert.equal(res.status, 401);
});

test('总经理发布公告，校验标题与正文', async () => {
  const gm = await cookieOf('gm', 'gm', 'Ops@2026');

  const noTitle = await api('/api/gm/notices', { title: '短', body: '正文内容足够长', category: 'policy' }, gm);
  assert.equal(noTitle.status, 400);
  assert.equal(noTitle.data.error.field, 'title');

  const noBody = await api('/api/gm/notices', { title: '一条公告', body: '', category: 'policy' }, gm);
  assert.equal(noBody.status, 400);
  assert.equal(noBody.data.error.field, 'body');

  const badCat = await api('/api/gm/notices', { title: '一条公告', body: '正文内容足够长', category: 'nope' }, gm);
  assert.equal(badCat.status, 400);
  assert.equal(badCat.data.error.field, 'category');

  const created = await api('/api/gm/notices', {
    title: '关于年会安排的通知',
    body: '年会定于 12 月 20 日举行，请各部门提前安排工作。',
    category: 'event',
    important: true,
    pinned: true,
  }, gm);
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const n = created.data.notice;
  assert.equal(n.title, '关于年会安排的通知');
  assert.equal(n.categoryLabel, '活动安排');
  assert.equal(n.important, true);
  assert.equal(n.pinned, true);
  assert.equal(n.readers, 0);
  assert.equal(n.status, 'published');
  assert.ok(n.publisher);
  global.NOTICE_ID = n.id;
});

test('所有账号都能看到公告，并携带已读状态', async () => {
  const id = global.NOTICE_ID;
  for (const [username, identity] of [['chen', 'employee'], ['manager', 'employee'], ['hr', 'hr']]) {
    const cookie = await cookieOf(username, identity);
    const res = await api('/api/notices', undefined, cookie);
    assert.equal(res.status, 200);
    const hit = res.data.items.find((x) => x.id === id);
    assert.ok(hit, `${username} 看不到公告`);
    assert.equal(hit.read, false);
    assert.ok(res.data.unread >= 1);
    assert.ok(typeof hit.excerpt === 'string' && hit.excerpt.length > 0);
  }
});

test('标记已读与全部已读，总经理看到阅读回执', async () => {
  const id = global.NOTICE_ID;
  const chen = await cookieOf('chen', 'employee');
  const before = await api('/api/notices', undefined, chen);
  const unreadBefore = before.data.unread;

  const read = await api(`/api/notices/${id}/read`, undefined, chen, 'POST');
  assert.equal(read.status, 200);
  assert.equal(read.data.notice.read, true);
  assert.ok(typeof read.data.notice.body === 'string' && read.data.notice.body.length > 0);
  assert.equal(read.data.unread, unreadBefore - 1);

  const chen2 = await cookieOf('chen', 'employee');
  const again = await api('/api/notices', undefined, chen2);
  assert.equal(again.status, 200);
  const hit = again.data.items.find((x) => x.id === id);
  assert.equal(hit.read, true);

  const gm = await cookieOf('gm', 'gm', 'Ops@2026');
  const list = await api('/api/gm/notices', undefined, gm);
  assert.equal(list.status, 200);
  const mine = list.data.items.find((x) => x.id === id);
  assert.equal(mine.readers, 1);
  assert.ok(list.data.stats.activeUsers >= 3);

  const all = await api('/api/notices/read-all', {}, chen, 'POST');
  assert.equal(all.status, 200);
  assert.equal(all.data.unread, 0);
  const after = await api('/api/notices', undefined, chen);
  assert.equal(after.data.unread, 0);
});

test('置顶排序、编辑内容与撤回后不可见', async () => {
  const id = global.NOTICE_ID;
  const gm = await cookieOf('gm', 'gm', 'Ops@2026');

  const unpin = await api(`/api/gm/notices/${id}/pin`, {}, gm, 'POST');
  assert.equal(unpin.status, 200);
  assert.equal(unpin.data.notice.pinned, false);
  const pin = await api(`/api/gm/notices/${id}/pin`, {}, gm, 'POST');
  assert.equal(pin.status, 200);
  assert.equal(pin.data.notice.pinned, true);

  const chen = await cookieOf('chen', 'employee');
  const list = await api('/api/notices', undefined, chen);
  const pinned = list.data.items.filter((x) => x.pinned);
  assert.ok(pinned.length >= 1);
  assert.equal(list.data.items[0].pinned, true, '置顶公告应排在最前');

  const edited = await api(`/api/gm/notices/${id}`, { title: '关于年会安排的通知（更新）' }, gm, 'PATCH');
  assert.equal(edited.status, 200);
  const chen2 = await cookieOf('chen', 'employee');
  const afterEdit = await api('/api/notices', undefined, chen2);
  assert.ok(afterEdit.data.items.some((x) => x.title === '关于年会安排的通知（更新）'));

  const withdraw = await api(`/api/gm/notices/${id}/withdraw`, {}, gm, 'POST');
  assert.equal(withdraw.status, 200);
  assert.equal(withdraw.data.notice.status, 'withdrawn');

  const chen3 = await cookieOf('chen', 'employee');
  const hidden = await api('/api/notices', undefined, chen3);
  assert.ok(!hidden.data.items.some((x) => x.id === id), '撤回后员工不应再看到');

  const again = await api(`/api/gm/notices/${id}/withdraw`, {}, gm, 'POST');
  assert.equal(again.status, 409);

  const readWithdrawn = await api(`/api/notices/${id}/read`, undefined, chen3, 'POST');
  assert.equal(readWithdrawn.status, 404);

  const repub = await api(`/api/gm/notices/${id}/republish`, {}, gm, 'POST');
  assert.equal(repub.status, 200);
  const chen4 = await cookieOf('chen', 'employee');
  const back = await api('/api/notices', undefined, chen4);
  assert.ok(back.data.items.some((x) => x.id === id));
});

test('只有总经理能发布与管理公告', async () => {
  for (const [username, identity] of [['hr', 'hr'], ['chen', 'employee'], ['manager', 'employee']]) {
    const cookie = await cookieOf(username, identity);
    const create = await api('/api/gm/notices', { title: '越权公告', body: '不该成功的内容' }, cookie);
    assert.equal(create.status, 403, `${username} 不应能发布公告`);
    const list = await api('/api/gm/notices', undefined, cookie);
    assert.equal(list.status, 403);
    const patch = await api(`/api/gm/notices/${global.NOTICE_ID}`, { title: '改名' }, cookie, 'PATCH');
    assert.equal(patch.status, 403);
  }
  const anon = await api('/api/gm/notices', { title: '匿名公告', body: '不该成功的内容' });
  assert.equal(anon.status, 401);
});