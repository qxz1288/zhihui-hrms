'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { loadConfig } = require('../server/config');
const { createApp } = require('../server/index');

const silent = { info() {}, warn() {}, error: (...a) => console.error('TEST-ERR', ...a) };
const PASSWORD = 'Admin@123';

let app;
let base;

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

async function login(username) {
  const r = await api('/api/auth/login', { channel: 'password', username, password: PASSWORD });
  assert.equal(r.status, 200, 'login ' + username + ': ' + JSON.stringify(r.data));
  return r.cookie;
}

test.before(async () => {
  const config = loadConfig({ dbFile: ':memory:', devMode: true, port: 0 });
  config.secret = 'test-secret-talent-report-0123';
  config.smtp = { host: '' };
  config.companyMailbox = 'office@zhihui.test';
  config.operatorPassword = 'Ops@2026';
  app = createApp(config, silent);
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${app.server.address().port}`;
});

test.after(async () => {
  await new Promise((resolve) => app.server.close(resolve));
});

test('招聘报表：按需求汇总转化率并做部门范围', async () => {
  const hr = await login('hr');
  const today = new Date().toISOString().slice(0, 10);

  const req = await api('/api/hr/recruitment/requisitions', {
    title: '报表测试岗',
    deptId: 3,
    deptName: '研发部',
    headcount: 1,
    reason: '报表测试',
  }, hr);
  assert.equal(req.status, 201, JSON.stringify(req.data));
  const reqId = req.data.item.id;

  const cand = await api('/api/hr/recruitment/candidates', {
    reqId,
    name: '报表候选人',
    phone: '13800009001',
    source: '内推',
  }, hr);
  assert.equal(cand.status, 201, JSON.stringify(cand.data));
  const candId = cand.data.item.id;

  const stage = await api(`/api/hr/recruitment/candidates/${candId}/stage`, { stage: '面试' }, hr);
  assert.equal(stage.status, 200, JSON.stringify(stage.data));

  const iv = await api(`/api/hr/recruitment/candidates/${candId}/interviews`, {
    scheduledDate: today,
    scheduledTime: '10:00',
    round: 1,
    mode: '现场',
    location: '5F 会议室',
  }, hr);
  assert.equal(iv.status, 201, JSON.stringify(iv.data));

  const ivResult = await api(`/api/hr/recruitment/interviews/${iv.data.item.id}`, { result: '通过', score: 92 }, hr, 'PATCH');
  assert.equal(ivResult.status, 200, JSON.stringify(ivResult.data));

  const offer = await api(`/api/hr/recruitment/candidates/${candId}/offer`, {
    position: '前端工程师',
    level: 'P6',
    salary: 26000,
    plannedDate: today,
  }, hr);
  assert.equal(offer.status, 201, JSON.stringify(offer.data));
  const offerId = offer.data.item.id;

  assert.equal((await api(`/api/hr/recruitment/offers/${offerId}/approve`, {}, hr)).status, 200);
  assert.equal((await api(`/api/hr/recruitment/offers/${offerId}/send`, {}, hr)).status, 200);
  assert.equal((await api(`/api/hr/recruitment/offers/${offerId}/accept`, {}, hr)).status, 200);

  const report = await api('/api/hr/recruitment/report', undefined, hr);
  assert.equal(report.status, 200, JSON.stringify(report.data));
  const row = (report.data.rows || []).find((x) => x.id === reqId);
  assert.ok(row, '报表应包含新建需求');
  assert.equal(row.candidates, 1);
  assert.equal(row.interviews, 1);
  assert.equal(row.offers, 1);
  assert.equal(row.accepted, 1);
  assert.equal(row.offerRate, 100);
  assert.equal(row.acceptRate, 100);

  const mgr = await login('manager');
  const scoped = await api('/api/hr/recruitment/report', undefined, mgr);
  assert.equal(scoped.status, 200, JSON.stringify(scoped.data));
  assert.ok((scoped.data.rows || []).some((x) => x.id === reqId), '研发经理应看到本部门需求');

  const chen = await login('chen');
  const denied = await api('/api/hr/recruitment/report', undefined, chen);
  assert.equal(denied.status, 403, JSON.stringify(denied.data));
});