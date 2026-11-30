const BASE = process.env.BASE || 'http://127.0.0.1:5184';
let cookie = '';
const results = [];

async function req(path, opts = {}) {
  const headers = Object.assign({ Accept: 'application/json' }, opts.headers || {});
  if (cookie) headers.Cookie = cookie;
  let body = opts.body;
  if (body && typeof body !== 'string') { headers['Content-Type'] = 'application/json; charset=utf-8'; body = JSON.stringify(body); }
  const res = await fetch(BASE + path, { method: opts.method || 'GET', headers, body });
  const set = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
  const sid = set.map((x) => x.match(/zhihui_sid=[^;]+/)).filter(Boolean)[0];
  if (sid) cookie = sid[0];
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch (e) {}
  return { status: res.status, json, text };
}
async function login(username, password = 'Admin@123', extra = {}) {
  cookie = '';
  const r = await req('/api/auth/login', { method: 'POST', body: Object.assign({ channel: 'password', mode: 'password', username, password }, extra) });
  console.log('login', username, r.status, r.json && r.json.user ? r.json.user.role : (r.json && (r.json.message || r.json.error && r.json.error.message)) || '');
  return r;
}
function check(name, ok, extra = '') { results.push([name, ok, extra]); console.log(ok ? 'PASS' : 'FAIL', name, extra); }

(async () => {
  // 1 forgot password
  let r = await req('/api/auth/forgot/verify', { method: 'POST', body: { empNo: 'ZH0012', idCard: '110101199212120041' } });
  check('forgot verify', r.status === 200 && r.json.token, 'status=' + r.status);
  const token = r.json && r.json.token;
  r = await req('/api/auth/forgot/reset', { method: 'POST', body: { token, password: 'NewPass@123' } });
  check('forgot reset', r.status === 200, 'status=' + r.status);
  r = await login('chen', 'NewPass@123');
  check('login with new password', r.status === 200 && r.json.user.role === 'EMPLOYEE');

  // 2 manager schedule
  await login('manager');
  const today = '2026-12-01';
  r = await req('/api/people/schedule', { method: 'POST', body: { employeeId: 9, workDate: today, shift: '早班', note: '测试排班' } });
  check('manager set schedule', r.status === 200, 'status=' + r.status);
  r = await req('/api/people/schedule?month=2026-12');
  const cell = r.json.members && r.json.members.find((m) => Number(m.employee.id) === 9);
  check('schedule persisted', r.status === 200 && cell && cell.cells[today] && cell.cells[today].shift === '早班', 'shift=' + (cell && cell.cells[today] && cell.cells[today].shift));

  // 3 performance
  r = await req('/api/people/performance/goals', { method: 'POST', body: { employeeId: 9, title: '测试目标：交付率', target: '95%', weight: 30 } });
  check('create goal', r.status === 201 || r.status === 200, 'status=' + r.status);
  r = await req('/api/people/performance');
  const goal = r.json.goals && r.json.goals.find((g) => g.title === '测试目标：交付率');
  check('goal listed', Boolean(goal));
  if (goal) {
    r = await req('/api/people/performance/goals/' + goal.id, { method: 'PATCH', body: { progress: 60, note: '完成一半' } });
    check('patch goal', r.status === 200, 'status=' + r.status);
  }
  r = await req('/api/people/performance/reviews', { method: 'POST', body: { employeeId: 9, score: 88, grade: 'A', comment: '测试评价' } });
  check('review member', r.status === 200, 'status=' + r.status);

  // 4 training
  r = await req('/api/people/training/courses', { method: 'POST', body: { title: '测试课程：安全合规', category: '合规', hours: 2, description: '测试' } });
  check('create course', r.status === 201 || r.status === 200, 'status=' + r.status);
  r = await req('/api/people/training');
  const course = r.json.courses.find((c) => c.title === '测试课程：安全合规');
  check('course listed', Boolean(course));
  let sessionId = null;
  if (course) {
    r = await req('/api/people/training/sessions', { method: 'POST', body: { courseId: course.id, startAt: '2026-12-10 14:00', endAt: '2026-12-10 16:00', trainer: '沈知远', location: '研发会议室', capacity: 20 } });
    check('create session', r.status === 201 || r.status === 200, 'status=' + r.status);
    r = await req('/api/people/training');
    const session = r.json.sessions.find((s) => s.courseTitle === '测试课程：安全合规');
    sessionId = session && session.id;
    check('session listed', Boolean(session));
  }

  // 5 employee enroll + manager complete
  await login('chen', 'NewPass@123');
  if (sessionId) {
    r = await req('/api/people/training/sessions/' + sessionId + '/enroll', { method: 'POST', body: {} });
    check('employee enroll', r.status === 201 || r.status === 200, 'status=' + r.status);
  }
  r = await req('/api/people/schedule', { method: 'POST', body: { employeeId: 12, workDate: today, shift: '休息' } });
  check('employee schedule forbidden', r.status === 403, 'status=' + r.status);

  await login('manager');
  r = await req('/api/people/training');
  const s2 = r.json.sessions.find((s) => s.courseTitle === '测试课程：安全合规');
  const roster = s2 && s2.roster && s2.roster.find((x) => x.name === '陈屿');
  check('manager sees roster', Boolean(roster));
  if (roster) {
    r = await req('/api/people/training/enrollments/' + roster.id + '/complete', { method: 'PATCH', body: { score: 92 } });
    check('complete enrollment', r.status === 200, 'status=' + r.status);
  }

  // 6 HR create account + reset
  await login('hr');
  r = await req('/api/admin/accounts', { method: 'POST', body: { username: 'testuser1', name: '测试员工', password: 'Admin@123', type: 'employee', deptId: '3' } });
  check('hr create account', r.status === 201 || r.status === 200, 'status=' + r.status + ' ' + (r.json && (r.json.message || r.json.error && r.json.error.message)));
  const uid = r.json && (r.json.user ? r.json.user.id : (r.json.userId || r.json.id));
  if (uid) {
    r = await req('/api/admin/accounts/reset', { method: 'POST', body: { userId: uid, password: 'Reset@123' } });
    check('hr reset password', r.status === 200, 'status=' + r.status);
    r = await login('testuser1', 'Reset@123');
    check('new account login', r.status === 200 && r.json.user.role === 'EMPLOYEE');
  }

  // 7 finance permission
  await login('finance');
  r = await req('/api/hr/attendance?month=2026-11');
  check('finance attendance allowed', r.status === 200, 'status=' + r.status);
  r = await req('/api/hr/contracts/templates');
  check('finance contracts blocked', r.status === 403, 'status=' + r.status);

  const fails = results.filter((x) => !x[1]);
  console.log('\nSUMMARY', results.length - fails.length + '/' + results.length, fails.length ? 'FAILED: ' + fails.map((x) => x[0]).join(', ') : 'ALL PASS');
  process.exit(fails.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });