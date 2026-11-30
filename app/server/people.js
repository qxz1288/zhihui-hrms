'use strict';

/**
 * 部门经营模块：排班、目标绩效、培训。 *
 * 设计原则：
 * - 部门经理（MANAGER）与财务经理（FINANCE）只管理自己部门（含下级部门）；
 * - 普通员工只读写自己的数据；
 * - 总经理只读；运维可读全部并用于排障；
 * - 人事不再管理绩效与考勤薪资，只保留招聘、入职、账号。 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { errors, HttpError } = require('./errors');

const MANAGEMENT_ROLES = new Set(['MANAGER', 'FINANCE']);
const READ_ALL_ROLES = new Set(['ADMIN', 'GM']);
const SHIFTS = ['常白班', '早班', '晚班', '值班', '休息', '调休', '年假'];
const GOAL_STATUS = ['进行中', '已完成', '已延期', '已取消'];
const REVIEW_GRADES = ['S', 'A', 'B', 'C', 'D'];

function pad(n) {
  return String(n).padStart(2, '0');
}

function dateText(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function todayStr() {
  return dateText(new Date());
}

function addDaysText(base, days) {
  const d = new Date(`${base}T00:00:00`);
  d.setDate(d.getDate() + Number(days || 0));
  return dateText(d);
}

function monthOf(raw) {
  const text = String(raw || '').trim();
  if (/^\d{4}-\d{2}$/.test(text)) return text;
  return todayStr().slice(0, 7);
}

function daysOfMonth(month) {
  const [y, m] = month.split('-').map(Number);
  const last = new Date(y, m, 0).getDate();
  const out = [];
  for (let d = 1; d <= last; d += 1) {
    const date = `${month}-${pad(d)}`;
    const weekday = new Date(`${date}T00:00:00`).getDay();
    out.push({ date, day: d, weekday, weekend: weekday === 0 || weekday === 6 });
  }
  return out;
}

function num(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function pickText(body, key, label, opts = {}) {
  const value = String((body && body[key]) || '').trim();
  if (!value && opts.required) throw errors.badRequest(`请填写${label}`, { field: key });
  if (opts.max && value.length > opts.max) throw errors.badRequest(`${label}最大${opts.max} 个字`, { field: key });
  return value;
}

function pickUrl(body, key, label, uploadDir) {
  let value = String((body && body[key]) || '').trim();
  if (!value) return '';
  if (value.length > 500) throw errors.badRequest(`${label}过长`, { field: key });

  // 允许直接填本地绝对路径：仅当文件已在 uploads 目录时转为 /uploads/文件名
  if (/^file:\/\//i.test(value)) {
    try {
      const parsed = new URL(value);
      value = decodeURIComponent(parsed.pathname);
      if (/^\/[A-Za-z]:/.test(value)) value = value.slice(1);
    } catch (err) {
      throw errors.badRequest(`无法识别的本地文件地址`, { field: key });
    }
  }
  if (/^[A-Za-z]:[\\/]/.test(value) || /^\\\\/.test(value)) {
    const base = path.basename(value.replace(/\\/g, '/'));
    const dir = uploadDir || path.join(__dirname, '..', '..', 'uploads');
    if (!base || /\s/.test(base) || !fs.existsSync(path.join(dir, base))) {
      throw errors.badRequest(
        `本地文件不在 uploads 目录中：请先用「上传本地视频」选择文件，或把文件放到 ${dir} 后填写 /uploads/${base || '文件名'}`,
        { field: key }
      );
    }
    value = `/uploads/${base}`;
  }

  if (!/^https?:\/\//i.test(value) && !value.startsWith('/')) {
    throw errors.badRequest(
      `${label}需要 http(s):// 或 / 开头；本地文件请用「上传本地视频」，或把文件放到 uploads 目录后填 /uploads/文件名`,
      { field: key }
    );
  }
  if (/\s/.test(value)) throw errors.badRequest(`${label}不能包含空格`, { field: key });
  return value;
}

function contentKindOf(url) {
  const u = String(url || '').toLowerCase();
  if (!u) return '';
  if (/youtube\.com|youtu\.be|bilibili\.com|vimeo\.com|\.mp4($|\?)|\.webm($|\?)|\.m3u8($|\?)/.test(u)) return 'video';
  return 'link';
}

function createPeopleApi({ db, config, clock = Date.now, logger = console }) {
  const q = {
    user: db.prepare('SELECT * FROM users WHERE id = ?'),
    employeeOfUser: db.prepare(
      `SELECT e.*, d.name AS dept_name_full, d.manager_id AS dept_manager_id
       FROM employees e LEFT JOIN departments d ON d.id = e.dept_id
       WHERE e.user_id = ? ORDER BY e.id ASC LIMIT 1`
    ),
    employee: db.prepare('SELECT * FROM employees WHERE id = ?'),
    departments: db.prepare('SELECT id, name, parent_id, manager_id FROM departments ORDER BY sort ASC, id ASC'),
    dept: db.prepare('SELECT id, name, parent_id, manager_id FROM departments WHERE id = ?'),
    activeEmployees: db.prepare("SELECT * FROM employees WHERE status <> '已离职' ORDER BY dept_id ASC, id ASC"),
    deptEmployees: db.prepare(
      `SELECT * FROM employees WHERE dept_id IN (SELECT value FROM json_each(?)) AND status <> '已离职' ORDER BY id ASC`
    ),
    shifts: db.prepare('SELECT * FROM shift_schedules WHERE dept_id IN (SELECT value FROM json_each(?)) AND work_date LIKE ? ORDER BY work_date ASC'),
    myShifts: db.prepare('SELECT * FROM shift_schedules WHERE employee_id = ? AND work_date LIKE ? ORDER BY work_date ASC'),
    upsertShift: db.prepare(
      `INSERT INTO shift_schedules (employee_id, dept_id, work_date, shift, note, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(employee_id, work_date) DO UPDATE SET shift = excluded.shift, note = excluded.note, updated_at = excluded.updated_at`
    ),
    courses: db.prepare("SELECT * FROM training_courses WHERE status = '启用' ORDER BY id DESC"),
    course: db.prepare('SELECT * FROM training_courses WHERE id = ?'),
    insertCourse: db.prepare(
      `INSERT INTO training_courses (title, category, dept_id, description, content_url, content_kind, hours, status, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, '启用', ?, ?)`
    ),
    updateCourse: db.prepare(
      `UPDATE training_courses SET title = ?, category = ?, description = ?, content_url = ?, content_kind = ?, hours = ? WHERE id = ?`
    ),
    sessions: db.prepare('SELECT * FROM training_sessions ORDER BY start_at DESC'),
    session: db.prepare('SELECT * FROM training_sessions WHERE id = ?'),
    insertSession: db.prepare(
      `INSERT INTO training_sessions (course_id, dept_id, trainer, start_at, end_at, location, capacity, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, '待开始', ?)`
    ),
    enrollments: db.prepare('SELECT * FROM training_enrollments ORDER BY id DESC'),
    myEnrollments: db.prepare('SELECT * FROM training_enrollments WHERE employee_id = ? ORDER BY id DESC'),
    enroll: db.prepare(
      `INSERT INTO training_enrollments (session_id, employee_id, status, created_at)
       VALUES (?, ?, '已报名', ?)`
    ),
    enrollment: db.prepare('SELECT * FROM training_enrollments WHERE id = ?'),
    employeeUserRole: db.prepare(
      `SELECT u.role AS role FROM users u JOIN employees e ON e.user_id = u.id WHERE e.id = ? LIMIT 1`
    ),
    completeEnroll: db.prepare(
      "UPDATE training_enrollments SET status = '已完成', score = ?, completed_at = ? WHERE id = ?"
    ),
    cycles: db.prepare('SELECT * FROM perf_cycles ORDER BY id DESC'),
    activeCycle: db.prepare("SELECT * FROM perf_cycles WHERE status = '进行中' ORDER BY id DESC LIMIT 1"),
    goals: db.prepare('SELECT * FROM perf_goals ORDER BY id DESC'),
    deptGoals: db.prepare('SELECT * FROM perf_goals WHERE dept_id IN (SELECT value FROM json_each(?)) ORDER BY id DESC'),
    myGoals: db.prepare('SELECT * FROM perf_goals WHERE employee_id = ? ORDER BY id DESC'),
    goal: db.prepare('SELECT * FROM perf_goals WHERE id = ?'),
    insertGoal: db.prepare(
      `INSERT INTO perf_goals (cycle_id, employee_id, dept_id, title, target, weight, progress, status, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 0, '进行中', ?, ?, ?)`
    ),
    updateGoal: db.prepare('UPDATE perf_goals SET progress = ?, status = ?, updated_at = ? WHERE id = ?'),
    insertCheckin: db.prepare('INSERT INTO perf_checkins (goal_id, employee_id, progress, note, created_at) VALUES (?, ?, ?, ?, ?)'),
    checkins: db.prepare('SELECT * FROM perf_checkins WHERE goal_id = ? ORDER BY id DESC'),
    deptReviews: db.prepare('SELECT * FROM perf_reviews WHERE dept_id IN (SELECT value FROM json_each(?))'),
    myReview: db.prepare('SELECT * FROM perf_reviews WHERE employee_id = ? ORDER BY id DESC LIMIT 1'),
    reviewOf: db.prepare('SELECT * FROM perf_reviews WHERE employee_id = ? AND cycle_id = ?'),
    insertReview: db.prepare(
      `INSERT INTO perf_reviews (cycle_id, employee_id, dept_id, reviewer_id, score, grade, comment, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, '已提交', ?, ?)
       ON CONFLICT(cycle_id, employee_id) DO UPDATE SET score = excluded.score, grade = excluded.grade, comment = excluded.comment, reviewer_id = excluded.reviewer_id, updated_at = excluded.updated_at`
    ),
    countCycle: db.prepare('SELECT COUNT(*) AS n FROM perf_cycles'),
    countCourse: db.prepare('SELECT COUNT(*) AS n FROM training_courses'),
  };

  function roleOf(user) {
    return user && user.role ? user.role : 'EMPLOYEE';
  }

  function isManagement(user) {
    return MANAGEMENT_ROLES.has(roleOf(user));
  }

  function isOverseer(user) {
    return ['GM', 'ADMIN'].includes(roleOf(user));
  }

  /** 经理级（含人事/财务经理）的培训由总经理登记，部门经理不可见 */
  function isExecutiveRole(role) {
    return ['MANAGER', 'FINANCE', 'HR', 'ADMIN', 'GM'].includes(String(role || ''));
  }

  /** 培训数据范围：总经理/运维看全公司；部门经理（含人事/财务）看本部门及子部门 */
  function trainingDeptScope(user, employee) {
    if (isOverseer(user)) return null;
    if (isManagement(user) || roleOf(user) === 'HR') {
      return employee ? childDeptIds(employee.dept_id) : ['-1'];
    }
    return employee ? [String(employee.dept_id)] : ['-1'];
  }

  function meOf(user) {
    const employee = q.employeeOfUser.get(user.id);
    return { user, employee };
  }

  function requireLogin(user) {
    if (!user) throw errors.unauthorized('请先登录');
  }

  function requireManagement(user) {
    if (!isManagement(user) && roleOf(user) !== 'ADMIN') {
      throw errors.forbidden('只有部门经理可以执行该操作');
    }
  }

  /** 培训管理：部门经理（含人事/财务）、运维、总经理都可维护课程与场次 */
  function requireTrainingLead(user) {
    if (!isManagement(user) && !['HR', 'ADMIN', 'GM'].includes(roleOf(user))) {
      throw errors.forbidden('只有部门经理可以管理培训');
    }
  }

  function allDeptIds() {
    return q.departments.all().map((d) => String(d.id));
  }

  function childDeptIds(rootId) {
    const rows = q.departments.all();
    const out = new Set([String(rootId)]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const row of rows) {
        const id = String(row.id);
        const parent = String(row.parent_id || '');
        if (out.has(parent) && !out.has(id)) {
          out.add(id);
          changed = true;
        }
      }
    }
    return Array.from(out);
  }

  function ancestorDeptIds(deptId) {
    const rows = q.departments.all();
    const byId = {};
    rows.forEach((row) => {
      byId[String(row.id)] = String(row.parent_id || '');
    });
    const out = new Set();
    let cur = String(deptId);
    for (let i = 0; i < 12 && cur && !out.has(cur); i += 1) {
      out.add(cur);
      cur = byId[cur] || '';
    }
    return Array.from(out);
  }

  // 课程可见范围：全公司课 + 本部门课 + 上级部门课（研发子组可见研发部课程）
  function courseScopeIds(employee) {
    if (!employee) return ['0'];
    return Array.from(new Set(['0', ...ancestorDeptIds(employee.dept_id)]));
  }

  function scopeDeptIds(user, employee) {
    const role = roleOf(user);
    if (READ_ALL_ROLES.has(role) || role === 'HR') return allDeptIds();
    if (isManagement(user)) {
      if (!employee) return ['-1'];
      return childDeptIds(employee.dept_id);
    }
    return employee ? [String(employee.dept_id)] : ['-1'];
  }

  function deptOf(employee) {
    if (!employee) return null;
    const row = q.dept.get(String(employee.dept_id));
    return row || { id: String(employee.dept_id), name: employee.dept_name || '未分配', manager_id: null };
  }

  function employeeView(row, deptMap) {
    return {
      id: Number(row.id),
      empNo: row.emp_no,
      name: row.name,
      deptId: String(row.dept_id || '0'),
      deptName: (deptMap && deptMap[String(row.dept_id)]) || row.dept_name || '未分配',
      position: row.position || '',
      level: row.level || '',
      status: row.status,
      hireDate: row.hire_date,
      phone: row.phone,
    };
  }

  function deptMap() {
    const map = {};
    for (const d of q.departments.all()) map[String(d.id)] = d.name;
    return map;
  }

  function shiftOf(date) {
    const weekday = new Date(`${date}T00:00:00`).getDay();
    return weekday === 0 || weekday === 6 ? '休息' : '常白班';
  }

  function ensureSeed() {
    const now = clock();
    if (Number(q.countCycle.get().n) === 0) {
      db.prepare('INSERT INTO perf_cycles (name, start_date, end_date, status, created_at) VALUES (?, ?, ?, ?, ?)').run(
        '2026 年第四季度',
        '2026-10-01',
        '2026-12-31',
        '进行中',
        now
      );
      const cycle = q.activeCycle.get();
      const employees = q.activeEmployees.all();
      const insert = db.prepare(
        `INSERT INTO perf_goals (cycle_id, employee_id, dept_id, title, target, weight, progress, status, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, '进行中', NULL, ?, ?)`
      );
      employees.forEach((emp, index) => {
        const tpl = [
          ['交付本月部门关键任务', '按里程碑完成并复盘', 40],
          ['降低线上缺陷率', '缺陷率较上季度下降 20%', 30],
          ['能力提升与知识分享', '完成 2 次内部分享', 30],
        ][index % 3];
        insert.run(cycle.id, emp.id, String(emp.dept_id), tpl[0], tpl[1], tpl[2], (index * 13) % 70, now, now);
      });
    }
    if (Number(q.countCourse.get().n) === 0) {
      const now2 = clock();
      const course = db.prepare(
        `INSERT INTO training_courses (title, category, dept_id, description, hours, status, created_by, created_at)
         VALUES (?, ?, '0', ?, ?, '启用', NULL, ?)`
      );
      const session = db.prepare(
        `INSERT INTO training_sessions (course_id, dept_id, trainer, start_at, end_at, location, capacity, status, created_at)
         VALUES (?, '0', ?, ?, ?, ?, 40, '待开始', ?)`
      );
      const c1 = Number(course.run('新员工合规与信息安全', '合规', '入职必修：数据安全、保密与行为准则', 2, now2).lastInsertRowid);
      const c2 = Number(course.run('高效沟通与跨部门协作', '通用', '面向骨干员工的沟通工作坊', 3, now2).lastInsertRowid);
      const c3 = Number(course.run('管理者的一对一辅导', '管理', '部门经理带教与反馈技巧', 2, now2).lastInsertRowid);
      session.run(c1, '林澈', '2026-12-03 14:00', '2026-12-03 16:00', '总部 3F 培训室', now2);
      session.run(c2, '外部讲师', '2026-12-10 09:30', '2026-12-10 12:30', '线上会议', now2);
      session.run(c3, '顾承宇', '2026-12-17 14:00', '2026-12-17 16:00', '总部 5F 战略室', now2);
    }
    // 部门专属课程：让「我的培训」按部门呈现不同内容（子部门可见上级部门课程）
    const deptCourses = [
      ['研发效能与代码质量', '专业', '3', '面向研发序列：需求拆解、代码评审与质量门禁', 3, '沈知远', '2026-12-08 14:00', '2026-12-08 17:00', '总部 6F 研发培训室'],
      ['市场洞察与客户经理', '专业', '4', '市场部：行业洞察、客户分层与商机复盘', 2.5, '郑望', '2026-12-09 14:00', '2026-12-09 16:30', '总部 4F 市场会议室'],
      ['财务合规与预算编制', '专业', '5', '财务部：预算编制口径、费用审核与合规红线', 2, '苏晚晴', '2026-12-11 14:00', '2026-12-11 16:00', '总部 5F 财务会议室'],
      ['招聘面试官认证', '专业', '2', '人事部门：结构化面试、评分卡与雇主品牌', 2, '林澈', '2026-12-15 14:00', '2026-12-15 16:00', '总部 3F 培训室'],
    ];
    const findCourse = db.prepare('SELECT id FROM training_courses WHERE title = ?');
    const insertCourse = db.prepare(
      `INSERT INTO training_courses (title, category, dept_id, description, content_url, content_kind, hours, status, created_by, created_at)
       VALUES (?, ?, ?, ?, '', '', ?, '启用', NULL, ?)`
    );
    const insertSession = db.prepare(
      `INSERT INTO training_sessions (course_id, dept_id, trainer, start_at, end_at, location, capacity, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 40, '待开始', ?)`
    );
    deptCourses.forEach((item) => {
      const [title, category, deptId, description, hours, trainer, startAt, endAt, location] = item;
      if (findCourse.get(title)) return;
      const now4 = clock();
      const cid = Number(insertCourse.run(title, category, deptId, description, hours, now4).lastInsertRowid);
      insertSession.run(cid, deptId, trainer, startAt, endAt, location, now4);
    });
    // 系统种子课程补一个本地示例内容，方便直接演示“点课程 → 播放页”
    db.prepare(
      "UPDATE training_courses SET content_url = '/training/demo.html', content_kind = 'link' WHERE created_by IS NULL AND (content_url IS NULL OR content_url = '')"
    ).run();
    const month = todayStr().slice(0, 7);
    const has = db.prepare('SELECT COUNT(*) AS n FROM shift_schedules WHERE work_date LIKE ?').get(`${month}%`);
    if (Number(has.n) === 0) {
      const employees = q.activeEmployees.all();
      const upsert = q.upsertShift;
      const now3 = clock();
      const days = daysOfMonth(month).filter((d) => d.date <= todayStr());
      employees.forEach((emp) => {
        days.forEach((day) => {
          upsert.run(emp.id, String(emp.dept_id), day.date, day.weekend ? '休息' : '常白班', null, null, now3, now3);
        });
      });
    }
  }

  function sessionView(row, deptMapObj) {
    return {
      id: Number(row.id),
      courseId: Number(row.course_id),
      courseTitle: row.course_title || row.title || '',
      deptId: String(row.dept_id || '0'),
      deptName: deptMapObj[String(row.dept_id)] || '全公司',
      trainer: row.trainer || '',
      startAt: row.start_at,
      endAt: row.end_at || '',
      location: row.location || '',
      capacity: num(row.capacity, 30),
      enrolled: num(row.enrolled, 0),
      status: row.status,
    };
  }

  function summary(user) {
    requireLogin(user);
    const { employee } = meOf(user);
    const role = roleOf(user);
    const dept = deptOf(employee);
    const deptIds = scopeDeptIds(user, employee);
    const scope = JSON.stringify(deptIds);
    const members = q.deptEmployees.all(scope);
    const memberIds = new Set(members.map((m) => Number(m.id)));

    const shifts = q.shifts.all(scope, `${todayStr()}%`);
    const onShift = shifts.filter((s) => s.shift !== '休息' && s.shift !== '调休' && s.shift !== '年假');
    const mine = employee ? q.myShifts.get(employee.id, `${todayStr()}%`) : null;

    const allGoals = isManagement(user) || role === 'ADMIN' || role === 'GM' ? q.deptGoals.all(scope) : q.myGoals.all(employee ? employee.id : -1);
    const activeGoals = allGoals.filter((g) => g.status === '进行中');
    const goalAvg = activeGoals.length
      ? Math.round(activeGoals.reduce((sum, g) => sum + num(g.progress), 0) / activeGoals.length)
      : 0;

    const enrollments = q.enrollments.all().filter((e) => memberIds.has(Number(e.employee_id)));
    const completed = enrollments.filter((e) => e.status === '已完成').length;
    const trainingRate = enrollments.length ? Math.round((completed / enrollments.length) * 100) : 0;

    return {
      ok: true,
      role,
      dept,
      employee: employee ? employeeView(employee, deptMap()) : null,
      scopeLabel: READ_ALL_ROLES.has(role) || role === 'HR' ? '全公司' : dept ? dept.name : '未分配',
      teamSize: members.length,
      onDutyToday: onShift.length,
      leaveToday: Math.max(0, members.length - onShift.length),
      activeGoals: activeGoals.length,
      goalAvg,
      trainingRate,
      trainingHours: completed * 2,
      shiftToday: mine && mine.length ? mine[0].shift : shiftOf(todayStr()),
      canManage: isManagement(user),
      isLeader: isManagement(user),
      pendingLeave: 0,
    };
  }

  function team(user) {
    requireLogin(user);
    const { employee } = meOf(user);
    if (!isManagement(user) && !READ_ALL_ROLES.has(roleOf(user))) {
      throw errors.forbidden('只有部门经理可以查看团队');
    }
    const scope = isManagement(user) ? scopeDeptIds(user, employee) : allDeptIds();
    const map = deptMap();
    const list = q.deptEmployees.all(JSON.stringify(scope)).map((row) => employeeView(row, map));
    return { ok: true, list, dept: deptOf(employee), scopeLabel: isManagement(user) && employee ? (deptOf(employee) || {}).name : '全公司' };
  }

  function schedule(user, query) {
    requireLogin(user);
    const { employee } = meOf(user);
    const month = monthOf(query && query.month);
    const days = daysOfMonth(month);
    const role = roleOf(user);
    const deptIds = scopeDeptIds(user, employee);
    const dept = deptOf(employee);
    const map = deptMap();
    const canManage = isManagement(user);
    let members = [];
    let rows = [];
    if (canManage) {
      members = q.deptEmployees.all(JSON.stringify(deptIds)).map((r) => employeeView(r, map));
      rows = q.shifts.all(JSON.stringify(deptIds), `${month}%`);
    }
    const mineRows = employee ? q.myShifts.all(employee.id, `${month}%`) : [];
    const byDate = {};
    mineRows.forEach((r) => {
      byDate[r.work_date] = { shift: r.shift, note: r.note || '' };
    });
    return {
      ok: true,
      month,
      days,
      canManage,
      scopeLabel: canManage ? (dept ? dept.name : '未分配') : (employee ? employee.name : ''),
      members: members.map((m) => {
        const own = rows.filter((r) => Number(r.employee_id) === m.id);
        const cell = {};
        own.forEach((r) => {
          cell[r.work_date] = { shift: r.shift, note: r.note || '' };
        });
        return { employee: m, cells: cell };
      }),
      mine: employee ? { employee: employeeView(employee, map), cells: byDate } : null,
      shifts: SHIFTS,
      today: todayStr(),
    };
  }

  function setSchedule(user, body) {
    requireManagement(user);
    const { employee: actorEmp } = meOf(user);
    if (!actorEmp) throw errors.forbidden('当前账号未绑定员工档案');
    const employeeId = Number(body.employeeId);
    const target = q.employee.get(employeeId);
    if (!target) throw errors.notFound('员工不存在');
    const scope = scopeDeptIds(user, actorEmp);
    if (!scope.includes(String(target.dept_id))) throw errors.forbidden('只能排本部门员工的班');
    const workDate = String(body.workDate || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(workDate)) throw errors.badRequest('请选择排班日期', { field: 'workDate' });
    const shift = String(body.shift || '').trim();
    if (!SHIFTS.includes(shift)) throw errors.badRequest('请选择有效班次', { field: 'shift' });
    const note = String(body.note || '').trim().slice(0, 120);
    const now = clock();
    q.upsertShift.run(employeeId, String(target.dept_id), workDate, shift, note || null, user.id, now, now);
    return { ok: true, message: `${target.name} ${workDate} 已排班'{shift}` };
  }

  function batchSchedule(user, body) {
    requireManagement(user);
    const { employee: actorEmp } = meOf(user);
    if (!actorEmp) throw errors.forbidden('当前账号未绑定员工档案');
    const ids = Array.isArray(body.employeeIds) ? body.employeeIds.map(Number).filter(Boolean) : [];
    if (!ids.length) throw errors.badRequest('请选择员工', { field: 'employeeIds' });
    const workDate = String(body.workDate || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(workDate)) throw errors.badRequest('请选择日期', { field: 'workDate' });
    const shift = String(body.shift || '').trim();
    if (!SHIFTS.includes(shift)) throw errors.badRequest('请选择有效班次', { field: 'shift' });
    const scope = scopeDeptIds(user, actorEmp);
    const now = clock();
    let done = 0;
    for (const id of ids) {
      const target = q.employee.get(id);
      if (!target || !scope.includes(String(target.dept_id))) continue;
      q.upsertShift.run(id, String(target.dept_id), workDate, shift, null, user.id, now, now);
      done += 1;
    }
    return { ok: true, message: `已为 ${done} 人排班` };
  }

  function training(user) {
    requireLogin(user);
    const { employee } = meOf(user);
    const role = roleOf(user);
    const deptIds = scopeDeptIds(user, employee);
    const map = deptMap();
    const isLeader = isManagement(user);
    const overseer = isOverseer(user);
    const trainingLead = overseer || isLeader || role === 'HR';
    const trainingScope = trainingDeptScope(user, employee);
    const courses = q.courses.all();
    const sessions = q.sessions.all();
    const enrollments = q.enrollments.all();
    const myEnrolls = employee ? q.myEnrollments.all(employee.id) : [];
    const myBySession = {};
    myEnrolls.forEach((e) => {
      myBySession[Number(e.session_id)] = e;
    });

    const visibleCourses = courses.filter((c) => {
      if (READ_ALL_ROLES.has(role) || role === 'HR') return true;
      if (isLeader) {
        const scope = new Set(['0']);
        deptIds.forEach((d) => ancestorDeptIds(d).forEach((id) => scope.add(String(id))));
        return scope.has(String(c.dept_id));
      }
      return courseScopeIds(employee).includes(String(c.dept_id));
    });
    const courseMap = {};
    visibleCourses.forEach((c) => {
      courseMap[Number(c.id)] = c;
    });
    const visibleSessions = sessions
      .filter((s) => courseMap[Number(s.course_id)])
      .map((s) => {
        const list = enrollments.filter((e) => Number(e.session_id) === Number(s.id));
        const view = sessionView({ ...s, course_title: courseMap[Number(s.course_id)].title, enrolled: list.length }, map);
        if (trainingLead) {
          view.roster = list
            .map((e) => {
              const emp = q.employee.get(Number(e.employee_id));
              if (!emp) return null;
              const targetRole = (q.employeeUserRole.get(Number(emp.id)) || {}).role || 'EMPLOYEE';
              const executive = isExecutiveRole(targetRole);
              const inScope = overseer || (trainingScope || []).includes(String(emp.dept_id));
              const isSelf = employee && Number(emp.id) === Number(employee.id);
              const canComplete = overseer ? true : !executive && !isSelf && inScope;
              // 经理级报名只对总经理可见；普通员工报名只对本部门经理可见
              if (!overseer && (executive || !inScope || isSelf)) return null;
              return {
                id: Number(e.id),
                employeeId: Number(emp.id),
                name: emp.name,
                deptName: emp.dept_name || '',
                status: e.status,
                score: e.score,
                executive,
                canComplete,
              };
            })
            .filter(Boolean);
          view.rosterVisible = view.roster.length > 0;
        }
        return view;
      });

    const countScope = (overseer || role === 'HR') ? null : new Set(trainingScope || []);
    const courseStats = {};
    visibleCourses.forEach((c) => {
      courseStats[Number(c.id)] = { sessions: 0, capacity: 0, enrolled: 0 };
    });
    sessions.forEach((s) => {
      const stat = courseStats[Number(s.course_id)];
      if (!stat) return;
      stat.sessions += 1;
      stat.capacity += num(s.capacity, 30);
      enrollments.forEach((e) => {
        if (Number(e.session_id) !== Number(s.id)) return;
        if (!countScope) { stat.enrolled += 1; return; }
        const emp = q.employee.get(Number(e.employee_id));
        if (emp && countScope.has(String(emp.dept_id))) stat.enrolled += 1;
      });
    });

    const memberIds = new Set(q.deptEmployees.all(JSON.stringify(deptIds)).map((m) => Number(idOf(m))));
    const scopeEnrolls = enrollments.filter((e) => memberIds.has(Number(e.employee_id)));
    const completed = scopeEnrolls.filter((e) => e.status === '已完成').length;
    const stats = {
      courses: visibleCourses.length,
      sessions: visibleSessions.length,
      enrolled: scopeEnrolls.length,
      completed,
      rate: scopeEnrolls.length ? Math.round((completed / scopeEnrolls.length) * 100) : 0,
      hours: completed * 2,
    };
    return {
      ok: true,
      canManage: trainingLead,
      canOverseeTraining: overseer,
      dept: deptOf(employee),
      courses: visibleCourses.map((c) => ({
        id: Number(c.id),
        title: c.title,
        category: c.category,
        deptId: String(c.dept_id),
        deptName: map[String(c.dept_id)] || '全公司',
        description: c.description || '',
        hours: num(c.hours, 2),
        contentUrl: c.content_url || '',
        contentKind: c.content_kind || '',
        sessionCount: courseStats[Number(c.id)].sessions,
        enrolledCount: trainingLead ? courseStats[Number(c.id)].enrolled : undefined,
        capacity: trainingLead ? courseStats[Number(c.id)].capacity : undefined,
      })),
      sessions: visibleSessions.map((s) => ({ ...s, mine: myBySession[s.id] || null })),
      myEnrollments: myEnrolls.map((e) => {
        const s = sessions.find((x) => Number(x.id) === Number(e.session_id));
        return {
          id: Number(e.id),
          sessionId: Number(e.session_id),
          title: s ? s.course_title || '' : '',
          startAt: s ? s.start_at : '',
          status: e.status,
          score: e.score,
        };
      }),
      stats,
    };
  }

  function courseDetail(user, courseId) {
    requireLogin(user);
    const { employee } = meOf(user);
    const c = q.course.get(Number(courseId));
    if (!c || c.status !== '启用') throw errors.notFound('课程不存在或已下架');
    const role = roleOf(user);
    const allowed = READ_ALL_ROLES.has(role) || role === 'HR' || isManagement(user) || courseScopeIds(employee).includes(String(c.dept_id));
    if (!allowed) throw errors.forbidden('无权查看该课程');
    const map = deptMap();
    const sessions = q.sessions.all()
      .filter((s) => Number(s.course_id) === Number(c.id))
      .sort((a, b) => String(a.start_at).localeCompare(String(b.start_at)))
      .map((s) => {
        const list = q.enrollments.all().filter((e) => Number(e.session_id) === Number(s.id));
        return sessionView({ ...s, course_title: c.title, enrolled: list.length }, map);
      });
    return {
      ok: true,
      course: {
        id: Number(c.id),
        title: c.title,
        category: c.category,
        deptId: String(c.dept_id),
        deptName: map[String(c.dept_id)] || '全公司',
        description: c.description || '',
        hours: num(c.hours, 2),
        contentUrl: c.content_url || '',
        contentKind: c.content_kind || '',
      },
      sessions,
    };
  }

  function idOf(row) {
    return row.id;
  }

  function addCourse(user, body) {
    requireTrainingLead(user);
    const { employee } = meOf(user);
    const title = pickText(body, 'title', '课程名称', { required: true, max: 40 });
    const category = pickText(body, 'category', '课程分类', { max: 12 }) || '通用';
    const description = pickText(body, 'description', '课程说明', { max: 200 });
    const contentUrl = pickUrl(body, 'contentUrl', '课程链接', config.uploadDir);
    const contentKind = contentUrl ? (pickText(body, 'contentKind', '内容类型', { max: 10 }) || contentKindOf(contentUrl)) : '';
    const hours = Math.min(40, Math.max(0.5, num(body.hours, 2)));
    const deptId = String((employee && employee.dept_id) || 0);
    q.insertCourse.run(title, category, deptId, description, contentUrl, contentKind, hours, user.id, clock());
    return { status: 201, body: { ok: true, message: '课程已创建' } };
  }

  function updateCourse(user, courseId, body) {
    requireTrainingLead(user);
    const { employee } = meOf(user);
    const c = q.course.get(Number(courseId));
    if (!c) throw errors.notFound('课程不存在');
    if (!isOverseer(user) && roleOf(user) !== 'HR') {
      const scope = trainingDeptScope(user, employee) || [];
      if (!scope.includes(String(c.dept_id))) throw errors.forbidden('只能维护本部门课程');
    }
    const title = body.title === undefined ? c.title : pickText(body, 'title', '课程名称', { required: true, max: 40 });
    const category = body.category === undefined ? c.category : (pickText(body, 'category', '课程分类', { max: 12 }) || '通用');
    const description = body.description === undefined ? (c.description || '') : pickText(body, 'description', '课程说明', { max: 200 });
    const contentUrl = body.contentUrl === undefined ? (c.content_url || '') : pickUrl(body, 'contentUrl', '课程链接', config.uploadDir);
    const contentKind = contentUrl ? (pickText(body, 'contentKind', '内容类型', { max: 10 }) || contentKindOf(contentUrl)) : '';
    const hours = body.hours === undefined ? num(c.hours, 2) : Math.min(40, Math.max(0.5, num(body.hours, 2)));
    q.updateCourse.run(title, category, description, contentUrl, contentKind, hours, c.id);
    return { ok: true, message: '课程已更新' };
  }

  function addSession(user, body) {
    requireTrainingLead(user);
    const { employee } = meOf(user);
    const courseId = Number(body.courseId);
    const course = q.course.get(courseId);
    if (!course) throw errors.badRequest('请选择课程', { field: 'courseId' });
    const startAt = pickText(body, 'startAt', '开始时间', { required: true, max: 20 });
    if (!/^\d{4}-\d{2}-\d{2}/.test(startAt)) throw errors.badRequest('开始时间格式不正确', { field: 'startAt' });
    const endAt = pickText(body, 'endAt', '结束时间', { max: 20 });
    const trainer = pickText(body, 'trainer', '讲师', { max: 20 });
    const location = pickText(body, 'location', '地点', { max: 40 });
    const deptId = String((employee && employee.dept_id) || 0);
    q.insertSession.run(courseId, deptId, trainer, startAt, endAt, location, Math.max(1, num(body.capacity, 30)), clock());
    return { status: 201, body: { ok: true, message: '培训场次已创建' } };
  }

  function enroll(user, sessionId) {
    requireLogin(user);
    const { employee } = meOf(user);
    if (!employee) throw errors.forbidden('当前账号未绑定员工档案');
    const session = q.session.get(Number(sessionId));
    if (!session) throw errors.notFound('培训场次不存在');
    const exists = q.enrollments.all().find(
      (e) => Number(e.session_id) === Number(sessionId) && Number(e.employee_id) === Number(employee.id)
    );
    if (exists) throw errors.conflict('已报名该场次');
    q.enroll.run(Number(sessionId), employee.id, clock());
    return { status: 201, body: { ok: true, message: '报名成功' } };
  }

  function completeEnrollment(user, enrollmentId, body) {
    const { employee: actorEmp } = meOf(user);
    const row = q.enrollment.get(Number(enrollmentId));
    if (!row) throw errors.notFound('报名记录不存在');
    const target = q.employee.get(Number(row.employee_id));
    if (!target) throw errors.notFound('报名员工不存在');
    const targetRole = (q.employeeUserRole.get(Number(target.id)) || {}).role || 'EMPLOYEE';
    const executive = isExecutiveRole(targetRole);
    const overseer = isOverseer(user);

    if (!overseer) {
      if (!isManagement(user) && roleOf(user) !== 'HR') {
        throw errors.forbidden('只有部门经理可以登记本部门员工的培训');
      }
      if (!actorEmp) throw errors.forbidden('当前账号未绑定员工档案');
      const scope = childDeptIds(actorEmp.dept_id);
      if (!scope.includes(String(target.dept_id))) throw errors.forbidden('只能登记本部门员工的培训');
      if (executive) throw errors.forbidden('部门经理的培训由总经理登记');
      if (Number(target.id) === Number(actorEmp.id)) throw errors.forbidden('不能登记自己的培训');
    }

    const raw = body && body.score;
    let score = null;
    if (raw !== undefined && raw !== null && String(raw).trim() !== '') {
      score = Math.max(0, Math.min(100, num(raw, 0)));
    }
    if (executive && score === null) throw errors.badRequest('请填写成绩（0–100）', { field: 'score' });
    q.completeEnroll.run(score, clock(), row.id);
    return { ok: true, message: executive ? '已登记完成并记录成绩' : '已登记完成' };
  }

  function performance(user) {
    requireLogin(user);
    const { employee } = meOf(user);
    const role = roleOf(user);
    const isLeader = isManagement(user);
    const deptIds = scopeDeptIds(user, employee);
    const cycle = q.activeCycle.get() || q.cycles.get();
    const map = deptMap();
    const all = isLeader ? q.deptGoals.all(JSON.stringify(deptIds)) : (READ_ALL_ROLES.has(role) ? q.goals.all() : q.myGoals.all(employee ? employee.id : -1));
    const goals = all.map((g) => {
      const emp = q.employee.get(g.employee_id);
      const checkins = q.checkins.all(g.id);
      return {
        id: Number(g.id),
        cycleId: Number(g.cycle_id),
        employeeId: Number(g.employee_id),
        employeeName: emp ? emp.name : '—',
        empNo: emp ? emp.emp_no : '',
        deptId: String(g.dept_id),
        deptName: map[String(g.dept_id)] || '未分配',
        title: g.title,
        target: g.target || '',
        weight: num(g.weight, 0),
        progress: num(g.progress, 0),
        status: g.status,
        updatedAt: Number(g.updated_at),
        checkins: checkins.map((c) => ({ id: Number(c.id), progress: num(c.progress), note: c.note || '', createdAt: Number(c.created_at) })),
      };
    });
    const members = [];
    if (isLeader) {
      q.deptEmployees.all(JSON.stringify(deptIds)).forEach((row) => {
        const own = goals.filter((g) => Number(g.employeeId) === Number(row.id));
        const review = cycle ? q.reviewOf.get(row.id, cycle.id) : null;
        members.push({
          employee: employeeView(row, map),
          goalCount: own.length,
          avgProgress: own.length ? Math.round(own.reduce((s, g) => s + num(g.progress), 0) / own.length) : 0,
          review: review
            ? { id: Number(review.id), score: review.score, grade: review.grade, comment: review.comment || '', status: review.status }
            : null,
        });
      });
    }
    const active = goals.filter((g) => g.status === '进行中');
    return {
      ok: true,
      canManage: isLeader,
      cycle: cycle ? { id: Number(cycle.id), name: cycle.name, startDate: cycle.start_date, endDate: cycle.end_date, status: cycle.status } : null,
      goals,
      members,
      myReview: employee ? (() => {
        const r = q.myReview.get(employee.id);
        return r ? { score: r.score, grade: r.grade, comment: r.comment || '', status: r.status } : null;
      })() : null,
      stats: {
        goals: goals.length,
        active: active.length,
        avgProgress: active.length ? Math.round(active.reduce((s, g) => s + num(g.progress), 0) / active.length) : 0,
        reviewed: new Set(goals.filter((g) => members.some((m) => m.review)).map((g) => g.employeeId)).size,
      },
      grades: REVIEW_GRADES,
    };
  }

  function addGoal(user, body) {
    requireLogin(user);
    const { employee } = meOf(user);
    const role = roleOf(user);
    const targetId = Number(body.employeeId);
    const target = q.employee.get(targetId);
    if (!target) throw errors.badRequest('请选择员工', { field: 'employeeId' });
    if (!isManagement(user) && !READ_ALL_ROLES.has(role) && Number(employee && employee.id) !== targetId) {
      throw errors.forbidden('只能设置自己的目标');
    }
    if (isManagement(user)) {
      const scope = scopeDeptIds(user, employee);
      if (!scope.includes(String(target.dept_id))) throw errors.forbidden('只能给本部门员工设定目标');
    }
    const cycle = q.activeCycle.get();
    if (!cycle) throw errors.badRequest('当前没有进行中的绩效周期');
    const title = pickText(body, 'title', '目标名称', { required: true, max: 60 });
    const targetText = pickText(body, 'target', '衡量标准', { max: 120 });
    const weight = Math.max(1, Math.min(100, num(body.weight, 20)));
    const now = clock();
    q.insertGoal.run(cycle.id, targetId, String(target.dept_id), title, targetText, weight, user.id, now, now);
    return { status: 201, body: { ok: true, message: '目标已创建' } };
  }

  function patchGoal(user, goalId, body) {
    requireLogin(user);
    const { employee } = meOf(user);
    const goal = q.goal.get(Number(goalId));
    if (!goal) throw errors.notFound('目标不存在');
    const target = q.employee.get(goal.employee_id);
    const own = employee && Number(employee.id) === Number(goal.employee_id);
    if (!own && !isManagement(user) && !READ_ALL_ROLES.has(roleOf(user))) throw errors.forbidden('无权修改该目标');
    if (isManagement(user) && !own) {
      const scope = scopeDeptIds(user, employee);
      if (!target || !scope.includes(String(target.dept_id))) throw errors.forbidden('只能修改本部门目标');
    }
    const progress = body.progress === undefined ? num(goal.progress) : Math.max(0, Math.min(100, num(body.progress, 0)));
    let status = String(body.status || goal.status).trim();
    if (!GOAL_STATUS.includes(status)) status = goal.status;
    if (progress >= 100 && status === '进行中') status = '已完成';
    q.updateGoal.run(progress, status, clock(), goal.id);
    if (body.note || body.progress !== undefined) {
      q.insertCheckin.run(goal.id, goal.employee_id, progress, String(body.note || '').slice(0, 200), clock());
    }
    return { ok: true, message: '目标已更新' };
  }

  function review(user, body) {
    requireManagement(user);
    const { employee } = meOf(user);
    const target = q.employee.get(Number(body.employeeId));
    if (!target) throw errors.badRequest('请选择员工', { field: 'employeeId' });
    const scope = scopeDeptIds(user, employee);
    if (!scope.includes(String(target.dept_id))) throw errors.forbidden('只能评价本部门员工');
    const cycle = q.activeCycle.get();
    if (!cycle) throw errors.badRequest('当前没有进行中的绩效周期');
    const score = Math.max(0, Math.min(100, num(body.score, 0)));
    const grade = REVIEW_GRADES.includes(String(body.grade || '')) ? String(body.grade) : score >= 90 ? 'S' : score >= 80 ? 'A' : score >= 70 ? 'B' : score >= 60 ? 'C' : 'D';
    const comment = String(body.comment || '').slice(0, 300);
    const now = clock();
    q.insertReview.run(cycle.id, target.id, String(target.dept_id), user.id, score, grade, comment, now, now);
    return { ok: true, message: `${target.name} 的绩效评价已提交` };
  }

  function accounts(user) {
    requireLogin(user);
    if (!(roleOf(user) === 'HR' || roleOf(user) === 'ADMIN')) throw errors.forbidden('只有人事或运维可以查看账号');
    const rows = db
      .prepare(
        `SELECT u.id, u.username, u.name, u.role, u.status, u.created_at, u.last_login_at,
                e.emp_no, e.dept_id, e.dept_name
         FROM users u LEFT JOIN employees e ON e.user_id = u.id
         ORDER BY u.id ASC`
      )
      .all();
    const labels = { EMPLOYEE: '普通员工', MANAGER: '部门经理', FINANCE: '部门经理', HR: '部门经理', ADMIN: '运维专员', GM: '总经理' };
    const types = [
      { key: 'employee', label: '普通员工' },
      { key: 'manager', label: '部门经理（人事 / 财务 / 业务）' },
    ];
    if (roleOf(user) === 'ADMIN') {
      types.push({ key: 'ops', label: '运维专员' }, { key: 'gm', label: '总经理' });
    }
    return {
      ok: true,
      list: rows.map((r) => ({
        id: Number(r.id),
        username: r.username,
        name: r.name,
        role: r.role,
        roleLabel: labels[r.role] || r.role,
        roleDetail: r.role === 'HR' ? '人事' : r.role === 'FINANCE' ? '财务' : '',
        status: r.status,
        empNo: r.emp_no || '',
        deptId: r.dept_id === null || r.dept_id === undefined ? '' : String(r.dept_id),
        deptName: r.dept_name || '未分配',
        createdAt: Number(r.created_at),
        lastLoginAt: r.last_login_at ? Number(r.last_login_at) : null,
      })),
      departments: q.departments.all(),
      types,
    };
  }

  function taskCenter(user) {
    const { employee: me } = meOf(user);
    const role = roleOf(user);
    const staffScope = READ_ALL_ROLES.has(role) || role === 'HR' || isManagement(user);
    const deptIds = staffScope ? scopeDeptIds(user, me) : [];
    const items = [];
    const today = todayStr();
    const addDays = (date, n) => {
      const d = new Date(date + 'T00:00:00');
      d.setDate(d.getDate() + n);
      return d.toISOString().slice(0, 10);
    };

    const taskRows = db
      .prepare("SELECT * FROM hr_tasks WHERE status <> '已完成' ORDER BY due_date ASC")
      .all()
      .filter((t) => {
        if (['HR', 'ADMIN', 'GM'].includes(role)) return true;
        return Number(t.assignee_id) === Number(user.id);
      });
    taskRows.forEach((t) => {
      items.push({
        id: 'task-' + t.id,
        kind: 'task',
        kindLabel: '任务',
        title: t.title,
        meta: t.detail || '',
        dueDate: t.due_date || '',
        status: t.status,
        link: 'onboarding',
      });
    });

    if (me && deptIds.length) {
      const marks = deptIds.map(() => '?').join(',');
      db.prepare(
        `SELECT l.*, e.name AS emp_name, e.dept_name FROM leave_applies l
         JOIN employees e ON e.id = l.employee_id
         WHERE l.status IN ('审批中','待HR') AND e.dept_id IN (${marks})
         ORDER BY l.start_date ASC`
      )
        .all(...deptIds)
        .forEach((l) => {
          items.push({
            id: 'leave-' + l.id,
            kind: 'leave',
            kindLabel: '请假',
            title: `${l.emp_name} 申请${l.type}`,
            meta: `${l.start_date} 至 ${l.end_date} · ${l.days} 天`,
            dueDate: l.start_date,
            status: l.status,
            link: 'leave',
          });
        });
    }

    if (['HR', 'ADMIN', 'GM'].includes(role)) {
      db.prepare("SELECT a.*, e.name AS emp_name, e.dept_name FROM attendance_appeals a JOIN employees e ON e.id = a.employee_id WHERE a.status = '待处理' ORDER BY a.work_date ASC")
        .all()
        .forEach((a) => {
          items.push({
            id: 'appeal-' + a.id,
            kind: 'appeal',
            kindLabel: '考勤申诉',
            title: `${a.emp_name} · ${a.work_date} 申诉`,
            meta: a.reason,
            dueDate: a.work_date,
            status: a.status,
            link: 'attendance',
          });
        });
    }

    if (me && deptIds.length) {
      const marks = deptIds.map(() => '?').join(',');
      db.prepare(
        `SELECT c.*, e.name AS emp_name, e.dept_name FROM employee_contracts c
         JOIN employees e ON e.id = c.employee_id
         WHERE c.status = '生效中' AND c.end_date BETWEEN ? AND ? AND e.dept_id IN (${marks})
         ORDER BY c.end_date ASC`
      )
        .all(today, addDays(today, 30), ...deptIds)
        .forEach((c) => {
          items.push({
            id: 'contract-' + c.id,
            kind: 'contract',
            kindLabel: '合同到期',
            title: `${c.emp_name} 合同 ${c.end_date} 到期`,
            meta: `${c.contract_no} · ${c.type}`,
            dueDate: c.end_date,
            status: '待续签',
            link: 'onboarding',
          });
        });
    }

    if (me && deptIds.length) {
      const marks = deptIds.map(() => '?').join(',');
      db.prepare(
        `SELECT p.*, e.name AS emp_name, e.dept_name FROM probation_reviews p
         JOIN employees e ON e.id = p.employee_id
         WHERE p.status IN ('待自评','待上级','待HR') AND e.dept_id IN (${marks})
         ORDER BY p.due_date ASC`
      )
        .all(...deptIds)
        .forEach((p) => {
          items.push({
            id: 'probation-' + p.id,
            kind: 'probation',
            kindLabel: '试用期评估',
            title: `${p.emp_name} · ${p.stage} 天评估`,
            meta: `截止 ${p.due_date} · ${p.status}`,
            dueDate: p.due_date,
            status: p.status,
            link: 'onboarding',
          });
        });
    } else if (me) {
      db.prepare(
        `SELECT p.*, e.name AS emp_name, e.dept_name FROM probation_reviews p
         JOIN employees e ON e.id = p.employee_id
         WHERE p.employee_id = ? AND p.status = '待自评'
         ORDER BY p.due_date ASC`
      )
        .all(me.id)
        .forEach((p) => {
          items.push({
            id: 'probation-' + p.id,
            kind: 'probation',
            kindLabel: '试用期评估',
            title: `${p.emp_name} · ${p.stage} 天自评`,
            meta: `截止 ${p.due_date} · 待自评`,
            dueDate: p.due_date,
            status: p.status,
            link: 'onboarding',
          });
        });
    }

    items.sort((a, b) => String(a.dueDate || '9999').localeCompare(String(b.dueDate || '9999')));
    return {
      items,
      counts: items.reduce((acc, it) => {
        acc.all += 1;
        acc[it.kind] = (acc[it.kind] || 0) + 1;
        return acc;
      }, { all: 0 }),
    };
  }

  function handle({ method, pathname, body, user }) {
    if (!pathname.startsWith('/api/people/')) return null;
    if (!user) throw errors.unauthorized('请先登录');
    const path = pathname.slice('/api/people'.length);
    const query = body && typeof body === 'object' ? body : {};

    if (method === 'GET' && path === '/me') {
      const { employee } = meOf(user);
      return { ok: true, user: { id: user.id, username: user.username, name: user.name, role: user.role }, employee: employee ? employeeView(employee, deptMap()) : null, dept: deptOf(employee), canManage: isManagement(user) };
    }
    if (method === 'GET' && path === '/summary') return summary(user);
    if (method === 'GET' && path === '/tasks') return { ok: true, ...taskCenter(user) };
    if (method === 'GET' && path === '/team') return team(user);
    if (method === 'GET' && path === '/schedule') return schedule(user, query);
    if (method === 'POST' && path === '/schedule') return setSchedule(user, body);
    if (method === 'POST' && path === '/schedule/batch') return batchSchedule(user, body);
    if (method === 'GET' && path === '/training') return training(user);
    if (method === 'GET' && path.match(/^\/courses\/(\d+)$/)) return courseDetail(user, path.match(/\/(\d+)$/)[1]);
    if (method === 'POST' && path === '/training/courses') return addCourse(user, body);
    if (method === 'PATCH' && path.match(/^\/training\/courses\/(\d+)$/)) return updateCourse(user, path.match(/\/(\d+)$/)[1], body);
    if (method === 'POST' && path === '/training/sessions') return addSession(user, body);
    if ((method === 'POST' || method === 'PATCH') && (path.match(/^\/training\/sessions\/(\d+)\/enroll$/))) {
      return enroll(user, path.match(/\/(\d+)\/enroll$/)[1]);
    }
    if ((method === 'POST' || method === 'PATCH') && (path.match(/^\/training\/enrollments\/(\d+)\/complete$/))) {
      return completeEnrollment(user, path.match(/\/(\d+)\/complete$/)[1], body);
    }
    if (method === 'GET' && path === '/performance') return performance(user);
    if (method === 'POST' && path === '/performance/goals') return addGoal(user, body);
    if (method === 'PATCH' && path.match(/^\/performance\/goals\/(\d+)$/)) return patchGoal(user, path.match(/\/(\d+)$/)[1], body);
    if (method === 'POST' && path === '/performance/reviews') return review(user, body);
    if (method === 'GET' && path === '/accounts') return accounts(user);
    throw errors.notFound('接口不存在');
  }

  const VIDEO_EXT = new Set(['.mp4', '.webm', '.ogg', '.ogv', '.mov', '.m4v']);
  const UPLOAD_LIMIT = 500 * 1024 * 1024;

  /**
   * 流式接收课程视频：请求体就是文件本身，避免 base64/多部分解析。
   * POST /api/people/training/upload?name=原文件名
   */
  function uploadMedia(req, user) {
    requireTrainingLead(user);
    const uploadDir = config.uploadDir || path.join(config.root || path.join(__dirname, '..'), '..', 'uploads');
    let original = '';
    try {
      original = String(new URL(req.url, 'http://local').searchParams.get('name') || 'video.mp4');
    } catch (err) {
      original = 'video.mp4';
    }
    original = path.basename(original).slice(0, 120);
    let ext = path.extname(original).toLowerCase();
    if (!VIDEO_EXT.has(ext)) ext = '.mp4';

    const declared = Number(req.headers['content-length'] || 0);
    if (declared && declared > UPLOAD_LIMIT) {
      throw new HttpError(413, 'FILE_TOO_LARGE', '视频不能超过 500MB，请压缩后再上传');
    }

    fs.mkdirSync(uploadDir, { recursive: true });
    const saved = `${Date.now().toString(36)}-${crypto.randomBytes(5).toString('hex')}${ext}`;
    const target = path.join(uploadDir, saved);
    return new Promise((resolve, reject) => {
      const out = fs.createWriteStream(target);
      let size = 0;
      let settled = false;
      const abort = (err) => {
        if (settled) return;
        settled = true;
        out.destroy();
        fs.unlink(target, () => {});
        reject(err);
      };
      req.on('data', (chunk) => {
        size += chunk.length;
        if (size > UPLOAD_LIMIT) {
          req.unpipe(out);
          req.resume();
          abort(new HttpError(413, 'FILE_TOO_LARGE', '视频不能超过 500MB，请压缩后再上传'));
        }
      });
      req.on('aborted', () => abort(errors.badRequest('上传已中断，请重试')));
      req.on('error', (err) => abort(err));
      req.pipe(out);
      out.on('finish', () => {
        if (settled) return;
        settled = true;
        resolve({ url: `/uploads/${saved}`, name: original, size, kind: 'video' });
      });
      out.on('error', (err) => abort(err));
    });
  }

  return {
    handle,
    uploadMedia,
    ensureSeed,
    summary,
    matches: (pathname) => pathname.startsWith('/api/people/'),
  };
}

module.exports = { createPeopleApi, SHIFTS };
