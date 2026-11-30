const BASE = 'http://127.0.0.1:5185';
let fails = 0;
function ok(cond, label, extra) {
  if (cond) console.log('  ok  ' + label);
  else { fails++; console.log('  FAIL ' + label + (extra !== undefined ? ' :: ' + JSON.stringify(extra) : '')); }
}
async function login(username, secondPassword) {
  const r = await fetch(BASE + '/api/auth/login', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ channel: 'password', mode: 'password', username, password: 'Admin@123', secondPassword }),
  });
  const body = await r.json().catch(() => ({}));
  const cookie = (r.headers.getSetCookie ? r.headers.getSetCookie() : [r.headers.get('set-cookie')]).join('; ').split(';')[0];
  return { status: r.status, body, cookie };
}
function client(cookie) {
  return async (method, path, body) => {
    const r = await fetch(BASE + path, {
      method, headers: { cookie, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await r.json().catch(() => ({}));
    return { status: r.status, data };
  };
}

const hr = await login('hr');
const mgr = await login('manager');
const market = await login('market');
const chen = await login('chen');
const gm = await login('gm', 'Ops@2026');
ok(hr.status === 200 && mgr.status === 200 && market.status === 200 && chen.status === 200 && gm.status === 200, 'all demo accounts login');
const H = client(hr.cookie), M = client(mgr.cookie), K = client(market.cookie), C = client(chen.cookie), G = client(gm.cookie);

// 1) manager accounts infer role from department
for (const [deptId, uname, name, expect] of [[5, 'finacct', '财务测试', 'FINANCE'], [3, 'rdacct', '研发测试', 'MANAGER'], [2, 'hracct', '人事测试', 'HR']]) {
  const r = await H('POST', '/api/admin/accounts', { username: uname, name, password: 'Admin@123', type: 'manager', deptId });
  ok(r.status === 201, `create manager in dept ${deptId}`, r);
  const list = await H('GET', '/api/people/accounts');
  const row = (list.data.list || []).find((x) => x.username === uname);
  ok(row && row.role === expect, `dept ${deptId} -> ${expect}`, row);
}
const newFin = await login('finacct');
ok(newFin.status === 200 && newFin.body.user && newFin.body.user.role === 'FINANCE', 'new finance account role is FINANCE', newFin.body);
const F = client(newFin.cookie);
ok((await F('GET', '/api/hr/attendance')).status === 200, 'FINANCE can read attendance');
ok((await F('GET', '/api/hr/contracts/templates')).status === 403, 'FINANCE cannot read contract templates');

// 2) training visibility
const course = await M('POST', '/api/people/training/courses', { title: '研发管理者训练营', category: '管理', hours: 2, description: 'verify' });
ok(course.status === 201, 'manager creates course', course);
const tr = await M('GET', '/api/people/training');
const newCourse = (tr.data.courses || []).find((c) => c.title === '研发管理者训练营');
ok(!!newCourse, 'course visible to manager');
const session = await M('POST', '/api/people/training/sessions', {
  courseId: newCourse && newCourse.id, startAt: '2026-12-20 14:00', endAt: '2026-12-20 16:00', trainer: '沈知远', location: '研发会议室', capacity: 20,
});
ok(session.status === 201, 'manager creates session', session);

const tr2 = await M('GET', '/api/people/training');
const sess = (tr2.data.sessions || []).find((s) => s.courseTitle === '研发管理者训练营');
ok(!!sess, 'session visible to dept manager');
ok((await M('POST', `/api/people/training/sessions/${sess.id}/enroll`, {})).status === 201, 'manager enrolls self');
ok((await C('POST', `/api/people/training/sessions/${sess.id}/enroll`, {})).status === 201, 'employee enrolls');

const tr3 = await M('GET', '/api/people/training');
const s3 = (tr3.data.sessions || []).find((s) => s.id === sess.id);
const names = (s3.roster || []).map((r) => r.name);
ok(!names.includes('沈知远'), 'manager cannot see manager-level roster', names);
ok(names.includes('陈屿'), 'manager sees employee roster', names);
const empRow = (s3.roster || []).find((r) => r.name === '陈屿');
ok(!!empRow && empRow.canComplete === true, 'employee row completable by dept manager');

const km = await K('GET', '/api/people/training');
ok(!(km.data.sessions || []).some((s) => s.id === sess.id), 'other dept manager cannot see dept-3 session');

const gmTr = await G('GET', '/api/people/training');
const gs = (gmTr.data.sessions || []).find((s) => s.id === sess.id);
const gmNames = (gs.roster || []).map((r) => r.name);
ok(gmNames.includes('沈知远') && gmNames.includes('陈屿'), 'GM sees both manager and employee enrollments', gmNames);
const mgrRow = (gs.roster || []).find((r) => r.name === '沈知远');
ok((await G('PATCH', `/api/people/training/enrollments/${mgrRow.id}/complete`, {})).status === 400, 'GM completing manager without score is rejected');
ok((await G('PATCH', `/api/people/training/enrollments/${mgrRow.id}/complete`, { score: 92 })).status === 200, 'GM completes manager with score');

ok((await M('PATCH', `/api/people/training/enrollments/${empRow.id}/complete`, { score: 80 })).status === 200, 'dept manager completes employee');
ok((await K('PATCH', `/api/people/training/enrollments/${empRow.id}/complete`, { score: 70 })).status === 403, 'other dept manager cannot complete');
ok((await C('PATCH', `/api/people/training/enrollments/${empRow.id}/complete`, { score: 70 })).status === 403, 'employee cannot complete');

// 3) recruitment dept scope
const req = await H('POST', '/api/hr/recruitment/requisitions', { title: '前端工程师（R2验证）', deptId: 3, headcount: 1, priority: '高', reason: 'verify' });
ok(req.status === 201, 'HR creates req dept 3', req);
const mgrReqs = await M('GET', '/api/hr/recruitment/requisitions');
ok((mgrReqs.data.list || []).some((x) => x.title === '前端工程师（R2验证）'), 'dept 3 manager sees req', mgrReqs.data.list);
const marketReqs = await K('GET', '/api/hr/recruitment/requisitions');
ok(!(marketReqs.data.list || []).some((x) => x.title === '前端工程师（R2验证）'), 'dept 4 manager does not see req');
const gmReqs = await G('GET', '/api/hr/recruitment/requisitions');
ok((gmReqs.data.list || []).some((x) => x.title === '前端工程师（R2验证）'), 'GM sees req');
const finReqs = await F('GET', '/api/hr/recruitment/requisitions');
ok(finReqs.status === 200 && (finReqs.data.list || []).every((x) => Number(x.deptId) === 5), 'FINANCE only sees own dept reqs', finReqs.data.list);
ok((await M('GET', '/api/hr/recruitment/summary')).status === 200, 'manager summary scoped');
const marketSummary = await K('GET', '/api/hr/recruitment/summary');
ok(marketSummary.status === 200 && marketSummary.data.openRequisitions === 0, 'market summary empty', marketSummary.data);

// 4) pages
ok((await fetch(BASE + '/forgot')).status === 200, 'GET /forgot serves page');
const forgotHtml = await (await fetch(BASE + '/forgot')).text();
ok(forgotHtml.includes('工号') && forgotHtml.includes('身份证'), 'forgot page has empNo/idCard fields');
const loginHtml = await (await fetch(BASE + '/login')).text();
ok(!loginHtml.includes('演示模式') && !loginHtml.includes('选择登录身份') && !loginHtml.includes('邮箱'), 'login page cleaned');
ok(loginHtml.includes('href="/forgot"'), 'login links to /forgot');

console.log(fails === 0 ? '\nALL PASS' : `\n${fails} FAILED`);
process.exit(fails ? 1 : 0);