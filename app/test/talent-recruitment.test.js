'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { loadConfig } = require('../server/config');
const { createApp } = require('../server/index');

const silent = { info() {}, warn() {}, error() {} };
const PASSWORD = 'Admin@123';
const TODAY = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const after = (days) => {
  const d = new Date(Date.now() + days * 86400000);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};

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
  const r = await api('/api/auth/login', { channel: 'password', username, password: PASSWORD, identity });
  assert.equal(r.status, 200, 'login ' + username + ': ' + JSON.stringify(r.data));
  return r.cookie;
}

test.before(async () => {
  const config = loadConfig({ dbFile: ':memory:', devMode: true, port: 0 });
  config.secret = 'test-secret-talent-recruitment-0123';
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

test('招聘：需求 → 面试 → Offer → 入职闭环', async () => {
  const hr = await login('hr', 'hr');

  const req = await api('/api/hr/recruitment/requisitions', {
    title: '高级前端工程师', deptId: '3', deptName: '研发部', headcount: 1,
    salaryMin: 20000, salaryMax: 30000, priority: '高', reason: '业务扩张',
  }, hr);
  assert.equal(req.status, 201, JSON.stringify(req.data));
  const reqId = req.data.item.id;

  const cand = await api('/api/hr/recruitment/candidates', {
    reqId, name: '林小满', phone: '13900001111', email: 'lin@example.com',
    source: '内推', expYears: 5, currentCompany: '某科技', expectedSalary: 28000,
  }, hr);
  assert.equal(cand.status, 201, JSON.stringify(cand.data));
  const candId = cand.data.item.id;

  assert.equal((await api('/api/hr/recruitment/candidates/' + candId + '/stage', { stage: '初筛' }, hr)).status, 200);
  assert.equal((await api('/api/hr/recruitment/candidates/' + candId + '/stage', { stage: '面试' }, hr)).status, 200);

  const interview = await api('/api/hr/recruitment/candidates/' + candId + '/interviews', {
    scheduledDate: TODAY, scheduledTime: '14:00', round: 1, mode: '现场', location: '3F 会议室',
  }, hr);
  assert.equal(interview.status, 201, JSON.stringify(interview.data));
  const interviewId = interview.data.item.id;
  assert.equal((await api('/api/hr/recruitment/interviews/' + interviewId, { result: '通过', score: 4.5, feedback: '基础扎实' }, hr)).status, 200);

  const offer = await api('/api/hr/recruitment/candidates/' + candId + '/offer', {
    position: '高级前端工程师', level: 'P6', salary: 26000, plannedDate: after(7),
  }, hr);
  assert.equal(offer.status, 201, JSON.stringify(offer.data));
  const offerId = offer.data.item.id;

  assert.equal((await api('/api/hr/recruitment/offers/' + offerId + '/approve', {}, hr)).status, 200);
  assert.equal((await api('/api/hr/recruitment/offers/' + offerId + '/send', {}, hr)).status, 200);
  assert.equal((await api('/api/hr/recruitment/offers/' + offerId + '/accept', {}, hr)).status, 200);

  // 接受 Offer 只生成「待入职」，候选人必须仍停留在 Offer 阶段；
  // 只有点击「办理入职」才会进入「已入职」。
  const afterAccept = await api('/api/hr/recruitment/candidates?reqId=' + reqId, undefined, hr);
  const accepted = afterAccept.data.list.find((c) => c.id === candId);
  assert.equal(accepted.stage, 'Offer', '接受 Offer 后候选人应仍在 Offer 阶段');
  assert.equal(accepted.offer.status, '已接受');
  const summaryAfterAccept = await api('/api/hr/recruitment/summary', undefined, hr);
  assert.equal(summaryAfterAccept.data.byStage['已入职'], 0, '未办理入职不应计入已入职');

  const onbs = await api('/api/hr/recruitment/onboardings', undefined, hr);
  const row = onbs.data.list.find((x) => x.candidateId === candId);
  assert.ok(row, '应生成待入职记录');

  const onboarded = await api('/api/hr/recruitment/onboardings/' + row.id + '/onboard', {
    hireDate: TODAY, deptId: '3',
  }, hr);
  assert.equal(onboarded.status, 200, JSON.stringify(onboarded.data));
  const empId = onboarded.data.employeeId;
  assert.ok(empId > 0);

  const emp = await api('/api/hr/employees/' + empId, undefined, hr);
  assert.equal(emp.data.employee.status, '试用');
  assert.ok(emp.data.employee.contract && emp.data.employee.contract.no.startsWith('HT-'), '入职应生成合同');
  assert.ok(emp.data.contracts.some((c) => c.status === '生效中'), '应有一条生效合同');

  const again = await api('/api/hr/recruitment/onboardings/' + row.id + '/onboard', { hireDate: TODAY }, hr);
  assert.equal(again.status, 200);
  assert.equal(again.data.alreadyOnboarded, true);

  const staff = await login('chen', 'employee');
  const denied = await api('/api/hr/recruitment/requisitions', { title: 'x', deptId: '3' }, staff);
  assert.equal(denied.status, 403);
  assert.equal((await api('/api/hr/recruitment/requisitions', undefined, staff)).status, 403);
});