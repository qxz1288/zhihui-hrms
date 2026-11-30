'use strict';

/**
 * 员工端业务：档案、打卡、考勤月视图、请假、工资条、通知、考勤申诉。
 *
 * 设计原则：
 * - 所有接口都以登录会话里的 user 为边界，只能读写"自己的"数据；
 * - 金额、天数的计算集中在服务端，前端只负责展示；
 * - 时间统一使用本机时区的 YYYY-MM-DD / HH:mm 字符串，避免 UTC 偏移。
 */

const { errors } = require('./errors');
const { parseIdentifier } = require('./security');
const { getRules } = require('./rules');

const LEAVE_TYPES = {
  annual: { label: '年假', paid: true, needBalance: true },
  personal: { label: '事假', paid: false, needBalance: true },
  sick: { label: '病假', paid: true, needBalance: false },
  comp: { label: '调休', paid: true, needBalance: true },
};

const ATTENDANCE_STATUS = {
  normal: '正常',
  late: '迟到',
  early: '早退',
  missing: '缺卡',
  leave: '请假',
};

function pad2(value) {
  return String(value).padStart(2, '0');
}

function dateToStr(date) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function parseDate(value) {
  const [year, month, day] = String(value).split('-').map(Number);
  return new Date(year, month - 1, day, 12, 0, 0, 0);
}

function todayStr() {
  return dateToStr(new Date());
}

function addDays(value, days) {
  const date = parseDate(value);
  date.setDate(date.getDate() + days);
  return dateToStr(date);
}

function weekdayOf(value) {
  return parseDate(value).getDay();
}

function isWeekend(value) {
  const day = weekdayOf(value);
  return day === 0 || day === 6;
}

function monthLastDay(month) {
  const [year, mon] = month.split('-').map(Number);
  return new Date(year, mon, 0, 12).getDate();
}

function shiftMonth(month, delta) {
  const [year, mon] = month.split('-').map(Number);
  const date = new Date(year, mon - 1 + delta, 1, 12);
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}`;
}

function workdaysBetween(start, end) {
  let cursor = start;
  let count = 0;
  let guard = 0;
  while (cursor <= end && guard < 400) {
    if (!isWeekend(cursor)) count += 1;
    cursor = addDays(cursor, 1);
    guard += 1;
  }
  return count;
}

function timeToMinutes(value) {
  const [hour, minute] = String(value || '').split(':').map(Number);
  if (Number.isNaN(hour) || Number.isNaN(minute)) return null;
  return hour * 60 + minute;
}

function minutesBetween(start, end) {
  const a = timeToMinutes(start);
  const b = timeToMinutes(end);
  if (a === null || b === null) return 0;
  return Math.max(0, b - a);
}

function nowTime() {
  const date = new Date();
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

function nowStamp() {
  const date = new Date();
  return `${dateToStr(date)} ${nowTime()}`;
}

function round2(value) {
  return Math.round(Number(value) * 100) / 100;
}

/** 月薪个税：简化七级累进，与演示口径一致 */
function incomeTax(taxable) {
  const brackets = [
    [3000, 0.03, 0],
    [12000, 0.1, 210],
    [25000, 0.2, 1410],
    [35000, 0.25, 2660],
    [55000, 0.3, 4410],
    [80000, 0.35, 7160],
    [Infinity, 0.45, 15160],
  ];
  if (taxable <= 0) return 0;
  for (const [limit, rate, deduct] of brackets) {
    if (taxable <= limit) return round2(taxable * rate - deduct);
  }
  return 0;
}

function salaryNumbers(record) {
  const gross = round2(
    record.base + record.post + record.perf + record.allowance + record.overtime -
      record.attendance_deduction - record.leave_deduction
  );
  const social = round2(gross * 0.105);
  const fund = round2(gross * 0.07);
  const tax = incomeTax(Math.max(0, gross - social - fund - 5000));
  const net = round2(gross - social - fund - tax);
  return { gross, social, fund, tax, net };
}

function nextEmpNo(db) {
  let n = Number(db.prepare('SELECT COUNT(*) AS n FROM employees').get().n) + 1;
  let empNo = '';
  do {
    empNo = `ZH${String(1000 + n).slice(-4)}`;
    n += 1;
  } while (db.prepare('SELECT 1 FROM employees WHERE emp_no = ?').get(empNo));
  return empNo;
}

/** 给一个账号补建员工档案；seed 用于演示账号的部门/职级/薪资 */
function ensureProfileForUser(db, user, seed = null) {
  // 总经理是只读的管理身份，不占编制，也不建立员工档案
  if (user && user.role === 'GM') return null;
  const existing = db.prepare('SELECT * FROM employees WHERE user_id = ?').get(user.id);
  if (existing) {
    if (seed && existing.dept_id === '0') {
      db.prepare(
        `UPDATE employees SET dept_id = ?, dept_name = ?, position = ?, level = ?, hire_date = ?,
           phone = ?, email = ?, base_salary = ?, post_salary = ?, allowance = ?
         WHERE id = ?`
      ).run(
        seed.dept_id, seed.dept_name, seed.position, seed.level, seed.hire_date,
        seed.phone, seed.email, seed.base, seed.post, seed.allowance, existing.id
      );
      return db.prepare('SELECT * FROM employees WHERE id = ?').get(existing.id);
    }
    return existing;
  }

  const empNo = seed && seed.emp_no && !db.prepare('SELECT 1 FROM employees WHERE emp_no = ?').get(seed.emp_no)
    ? seed.emp_no
    : nextEmpNo(db);
  const now = Date.now();
  db.prepare(
    `INSERT INTO employees (user_id, emp_no, name, dept_id, dept_name, position, level, status, hire_date,
       phone, email, base_salary, post_salary, allowance, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, '在职', ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    user.id,
    empNo,
    user.name,
    seed ? seed.dept_id : '0',
    seed ? seed.dept_name : '未分配',
    seed ? seed.position : '待分配',
    seed ? seed.level : null,
    seed ? seed.hire_date : todayStr(),
    seed ? seed.phone : null,
    seed ? seed.email : null,
    seed ? seed.base : 0,
    seed ? seed.post : 0,
    seed ? seed.allowance : 0,
    now
  );
  return db.prepare('SELECT * FROM employees WHERE user_id = ?').get(user.id);
}

function notify(db, userId, type, title, body, link) {
  if (!userId) return;
  db.prepare(
    'INSERT INTO notifications (user_id, type, title, body, link, created_at) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(userId, type, title, body || null, link || null, Date.now());
}

function findApprover(db, role) {
  const row = db
    .prepare(
      `SELECT u.name FROM users u WHERE u.role = ? AND u.status = 'active' ORDER BY u.id LIMIT 1`
    )
    .get(role);
  return row ? row.name : role === 'HR' ? '人事专员' : '部门经理';
}

/** 演示数据：四类账号的员工档案 + 陈屿的考勤/请假/工资/通知 */
function ensureDemoData(db, config, logger) {
  if (!config.devMode) return;
  const users = db.prepare('SELECT id, username, name, role FROM users ORDER BY id').all();
  if (!users.length) return;

  const demo = {
    admin: {
      emp_no: 'ZH0001', dept_id: '1', dept_name: '总经办', position: '总经理', level: 'M5',
      hire_date: '2016-03-01', phone: '13800000001', email: 'guchengyu@zhihui.com',
      base: 42000, post: 12000, allowance: 2000,
    },
    hr: {
      emp_no: 'ZH0005', dept_id: '2', dept_name: '人力资源部', position: '人事专员', level: 'P5',
      hire_date: '2021-06-15', phone: '13800000005', email: 'linche@zhihui.com',
      base: 12000, post: 4000, allowance: 800,
    },
    manager: {
      emp_no: 'ZH0009', dept_id: '3', dept_name: '研发部', position: '研发经理', level: 'M3',
      hire_date: '2019-04-08', phone: '13800000009', email: 'shenzhiyuan@zhihui.com',
      base: 26000, post: 8000, allowance: 1500,
    },
    chen: {
      emp_no: 'ZH0012', dept_id: '31', dept_name: '研发部 · 前端组', position: '前端工程师', level: 'P5',
      hire_date: '2022-08-22', phone: '13800000012', email: 'chenyu@zhihui.com',
      base: 16000, post: 5000, allowance: 800,
    },
  };

  for (const user of users) {
    if (user.role === 'GM') continue;
    ensureProfileForUser(db, user, demo[user.username] || null);
  }

  // 陈屿的直属上级 = 研发经理
  const chen = db
    .prepare('SELECT e.* FROM employees e JOIN users u ON u.id = e.user_id WHERE u.username = ?')
    .get('chen');
  const manager = db
    .prepare('SELECT e.* FROM employees e JOIN users u ON u.id = e.user_id WHERE u.username = ?')
    .get('manager');
  if (chen && manager && !chen.manager_id) {
    db.prepare('UPDATE employees SET manager_id = ? WHERE id = ?').run(manager.id, chen.id);
  }
  if (!chen) return;

  seedAttendance(db, chen, logger);
  seedLeaves(db, chen, manager, logger);
  seedSalaries(db, chen, logger);
  seedNotifications(db, chen, logger);
  seedTeam(db, manager, logger);
  ensureTeamToday(db);
}

/* 让团队“今天”的考勤看起来像真实的一天：多数人已打上班卡，个别人迟到，一人未到 */
function ensureTeamToday(db) {
  const today = todayStr();
  if (isWeekend(today)) return;
  const team = db.prepare(
    "SELECT id, name FROM employees WHERE status <> '已离职' ORDER BY dept_id, id"
  ).all();
  const has = db.prepare('SELECT 1 FROM attendance_records WHERE employee_id = ? AND work_date = ?');
  const ins = db.prepare(
    `INSERT INTO attendance_records
      (employee_id, work_date, check_in, check_out, status, late_minutes, early_minutes, note, source)
     VALUES (?, ?, ?, NULL, ?, ?, 0, ?, 'seed')`
  );
  let index = 0;
  for (const e of team) {
    if (e.name === '温言') continue;
    if (has.get(e.id, today)) continue;
    index += 1;
    const late = index === 3;
    const inTime = late ? '09:17' : `08:${String(44 + (index % 9)).padStart(2, '0')}`;
    ins.run(e.id, today, inTime, late ? '迟到' : '正常', late ? 12 : 0, '今日上班打卡');
  }
}

function seedAttendance(db, chen, logger) {
  const today = todayStr();
  const month = today.slice(0, 7);
  const existing = db
    .prepare('SELECT COUNT(*) AS n FROM attendance_records WHERE employee_id = ? AND work_date LIKE ?')
    .get(chen.id, `${month}%`);
  if (Number(existing.n) > 0) return;

  const insert = db.prepare(
    `INSERT INTO attendance_records
      (employee_id, work_date, check_in, check_out, status, late_minutes, early_minutes, note, source)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const last = Number(today.slice(8, 10));
  let leaveDate = '';
  let workdayIndex = 0;
  for (let day = 1; day <= last; day += 1) {
    const date = `${month}-${pad2(day)}`;
    if (isWeekend(date)) continue;
    workdayIndex += 1;
    if (!leaveDate && day >= 10) leaveDate = date;

    let checkIn = '08:52';
    let checkOut = '18:06';
    let status = ATTENDANCE_STATUS.normal;
    let late = 0;
    let early = 0;
    let note = null;

    if (date === leaveDate) {
      checkIn = null;
      checkOut = null;
      status = ATTENDANCE_STATUS.leave;
      note = '年假';
    } else if (workdayIndex === 3) {
      checkIn = '09:12';
      status = ATTENDANCE_STATUS.late;
      late = 12;
    } else if (workdayIndex === 6) {
      checkOut = null;
      status = ATTENDANCE_STATUS.missing;
      note = '下班未打卡';
    }

    if (date === today) {
      checkOut = null;
      if (status === ATTENDANCE_STATUS.normal) checkIn = '08:47';
    }

    insert.run(chen.id, date, checkIn, checkOut, status, late, early, note, 'device');
  }
  logger.info(`[seed] 已生成 ${chen.name} 的 ${month} 考勤记录`);
}

function seedLeaves(db, chen, manager, logger) {
  const existing = db.prepare('SELECT COUNT(*) AS n FROM leave_applies WHERE employee_id = ?').get(chen.id);
  if (Number(existing.n) > 0) return;

  const today = todayStr();
  const year = Number(today.slice(0, 4));
  const month = today.slice(0, 7);

  // 已通过：本月 10 号之后的第一个工作日，年假 1 天
  let leaveDate = '';
  for (let day = 10; day <= 20; day += 1) {
    const date = `${month}-${pad2(day)}`;
    if (!isWeekend(date)) {
      leaveDate = date;
      break;
    }
  }
  if (!leaveDate) leaveDate = today;

  const hrName = findApprover(db, 'HR');
  const mgrName = manager ? manager.name : '部门经理';
  const approved = leaveDate <= today;

  const insertApproval = db.prepare(
    'INSERT INTO leave_approvals (apply_id, step, role, approver_name, action, comment, acted_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  );

  if (approved) {
    const approvedId = `LV${leaveDate.replace(/-/g, '')}0001`;
    db.prepare(
      `INSERT INTO leave_applies (id, employee_id, type, start_date, end_date, days, half, reason, status, applied_at, created_at)
       VALUES (?, ?, 'annual', ?, ?, 1, NULL, ?, '已通过', ?, ?)`
    ).run(approvedId, chen.id, leaveDate, leaveDate, '家中有事，工作已交接', `${addDays(leaveDate, -3)} 10:12`, Date.now() - 86400000 * 3);
    insertApproval.run(approvedId, 1, '部门经理', mgrName, '通过', '已确认排期', `${addDays(leaveDate, -2)} 09:30`);
    insertApproval.run(approvedId, 2, '人事专员', hrName, '通过', '余额充足', `${addDays(leaveDate, -1)} 15:20`);
  }

  // 待部门经理：下周两个工作日，事假 2 天
  let start = addDays(today, 7);
  while (isWeekend(start)) start = addDays(start, 1);
  let end = addDays(start, 1);
  while (isWeekend(end)) end = addDays(end, 1);
  const pendingId = `LV${start.replace(/-/g, '')}0002`;
  db.prepare(
    `INSERT INTO leave_applies (id, employee_id, type, start_date, end_date, days, half, reason, status, applied_at, created_at)
     VALUES (?, ?, 'personal', ?, ?, 2, NULL, ?, '待部门经理', ?, ?)`
  ).run(pendingId, chen.id, start, end, '办理证件，需要两个工作日', `${today} 09:05`, Date.now() - 3600000);
  insertApproval.run(pendingId, 1, '部门经理', mgrName, '待处理', null, null);
  insertApproval.run(pendingId, 2, '人事专员', hrName, '待处理', null, null);

  const balances = [
    ['annual', 5, approved ? 1 : 0],
    ['personal', 3, 0],
    ['sick', 8, 0],
    ['comp', 2, 0],
  ];
  const insertBalance = db.prepare(
    'INSERT INTO leave_balances (employee_id, year, type, total, used) VALUES (?, ?, ?, ?, ?)'
  );
  for (const [type, total, used] of balances) insertBalance.run(chen.id, year, type, total, used);

  if (manager && manager.user_id) {
    notify(
      db, manager.user_id, 'approval', '新的请假待审批',
      `${chen.name} 提交了事假申请（${start} 至 ${end}，共 2 天）`, '/app'
    );
  }
  logger.info('[seed] 已生成请假与假期余额');
}

function seedSalaries(db, chen, logger) {
  const existing = db.prepare('SELECT COUNT(*) AS n FROM salary_records WHERE employee_id = ?').get(chen.id);
  if (Number(existing.n) > 0) return;

  const current = todayStr().slice(0, 7);
  const months = [shiftMonth(current, -2), shiftMonth(current, -1), current];
  const perf = 3000;
  const insert = db.prepare(
    `INSERT INTO salary_records
      (employee_id, month, base, post, perf, allowance, overtime, attendance_deduction, leave_deduction,
       social, fund, tax, gross, net, status, paid_at)
     VALUES (?, ?, ?, ?, ?, ?, 0, 0, 0, ?, ?, ?, ?, ?, ?, ?)`
  );

  months.forEach((month, index) => {
    const base = Number(chen.base_salary);
    const post = Number(chen.post_salary);
    const allowance = Number(chen.allowance);
    const gross = round2(base + post + perf + allowance);
    const social = round2(gross * 0.105);
    const fund = round2(gross * 0.07);
    const tax = incomeTax(Math.max(0, gross - social - fund - 5000));
    const net = round2(gross - social - fund - tax);
    const paid = index < months.length - 1;
    insert.run(
      chen.id, month, base, post, perf, allowance, social, fund, tax, gross, net,
      paid ? '已发放' : '核算中',
      paid ? `${month}-10` : null
    );
  });
  logger.info('[seed] 已生成近三个月工资记录');
}

function seedNotifications(db, chen, logger) {  if (!chen.user_id) return;
  const existing = db.prepare('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ?').get(chen.user_id);
  if (Number(existing.n) > 0) return;

  const today = todayStr();
  const month = shiftMonth(today.slice(0, 7), -1);
  const salary = db
    .prepare('SELECT * FROM salary_records WHERE employee_id = ? AND month = ?')
    .get(chen.id, month);

  if (salary) {
    notify(db, chen.user_id, 'salary', `${month.slice(5)} 月工资条已发放`,
      `实发 ¥${Number(salary.net).toLocaleString('zh-CN')}，可在「我的薪资」查看明细`, '/app');
  }
  notify(db, chen.user_id, 'leave', '请假申请已通过', '年假 1 天已计入考勤，工作已交接', '/app');
  notify(db, chen.user_id, 'attendance', '考勤异常提醒', '本月有 1 次缺卡，可在「我的考勤」提交申诉', '/app');
  logger.info('[seed] 已生成通知');
}

/** 研发部团队成员：让经理端的团队考勤、审批、报表有真实数据可用 */
function seedTeam(db, manager, logger) {
  if (!manager) return;
  const existing = db.prepare("SELECT COUNT(*) AS n FROM employees WHERE emp_no LIKE 'ZH00%' AND id <> ?").get(manager.id);
  if (Number(existing.n) > 4) return;

  const members = [
    { emp_no: 'ZH0010', name: '谢云舟', dept_id: '32', dept_name: '研发部 · 后端组', position: '系统架构师', level: 'P7', hire_date: '2018-05-14', phone: '13800000010', base: 30000, post: 9000, allowance: 1500 },
    { emp_no: 'ZH0011', name: '韩青', dept_id: '31', dept_name: '研发部 · 前端组', position: '前端组长', level: 'P6', hire_date: '2020-03-02', phone: '13800000011', base: 24000, post: 7000, allowance: 1200 },
    { emp_no: 'ZH0013', name: '唐宁', dept_id: '31', dept_name: '研发部 · 前端组', position: '前端工程师', level: 'P5', hire_date: '2022-11-07', phone: '13800000013', base: 15000, post: 4500, allowance: 800 },
    { emp_no: 'ZH0014', name: '苏叶', dept_id: '31', dept_name: '研发部 · 前端组', position: '前端工程师', level: 'P4', hire_date: '2023-06-19', phone: '13800000014', base: 13000, post: 3800, allowance: 700 },
    { emp_no: 'ZH0015', name: '罗一鸣', dept_id: '32', dept_name: '研发部 · 后端组', position: '后端组长', level: 'P6', hire_date: '2020-09-01', phone: '13800000015', base: 25000, post: 7500, allowance: 1200 },
    { emp_no: 'ZH0017', name: '陆行舟', dept_id: '32', dept_name: '研发部 · 后端组', position: '后端工程师', level: 'P5', hire_date: '2023-02-13', phone: '13800000017', base: 17000, post: 5000, allowance: 800 },
    { emp_no: 'ZH0019', name: '顾小满', dept_id: '33', dept_name: '研发部 · 测试组', position: '测试工程师', level: 'P4', hire_date: '2024-04-08', phone: '13800000019', base: 12000, post: 3500, allowance: 600 },
    { emp_no: 'ZH0020', name: '温言', dept_id: '33', dept_name: '研发部 · 测试组', position: '测试工程师', level: 'P5', hire_date: '2022-07-25', phone: '13800000020', base: 14500, post: 4200, allowance: 700 },
  ];

  const insertEmp = db.prepare(
    `INSERT INTO employees (user_id, emp_no, name, dept_id, dept_name, position, level, status, hire_date,
       phone, email, manager_id, base_salary, post_salary, allowance, created_at)
     VALUES (NULL, ?, ?, ?, ?, ?, ?, '在职', ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const insertAttendance = db.prepare(
    `INSERT OR IGNORE INTO attendance_records
      (employee_id, work_date, check_in, check_out, status, late_minutes, early_minutes, note, source)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'device')`
  );
  const insertBalance = db.prepare(
    'INSERT OR IGNORE INTO leave_balances (employee_id, year, type, total, used) VALUES (?, ?, ?, ?, ?)'
  );
  const insertLeave = db.prepare(
    `INSERT OR IGNORE INTO leave_applies (id, employee_id, type, start_date, end_date, days, half, reason, status, applied_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const insertApproval = db.prepare(
    'INSERT INTO leave_approvals (apply_id, step, role, approver_name, action, comment, acted_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  );

  const today = todayStr();
  const month = today.slice(0, 7);
  const year = today.slice(0, 4);
  const last = Number(today.slice(8, 10));
  const mgrName = manager.name;
  const hrName = findApprover(db, 'HR');

  members.forEach((m, index) => {
    const now = Date.now();
    const info = insertEmp.run(
      m.emp_no, m.name, m.dept_id, m.dept_name, m.position, m.level, m.hire_date,
      m.phone, `${m.emp_no.toLowerCase()}@zhihui.com`, manager.id, m.base, m.post, m.allowance, now
    );
    const empId = Number(info.lastInsertRowid);

    for (const type of [['annual', 5, 0], ['personal', 3, 0], ['sick', 8, 0], ['comp', 2, 0]]) {
      insertBalance.run(empId, year, type[0], type[1], type[2]);
    }

    let workday = 0;
    for (let day = 1; day <= last; day += 1) {
      const date = `${month}-${pad2(day)}`;
      if (isWeekend(date)) continue;
      workday += 1;
      let checkIn = `08:${String(48 + ((index * 3 + day) % 7)).padStart(2, '0')}`;
      let checkOut = '18:05';
      let status = ATTENDANCE_STATUS.normal;
      let late = 0;
      let early = 0;
      let note = null;

      if (date === today) {
        checkOut = null;
      } else if (index === 2 && workday === 4) {
        checkIn = '09:18';
        status = ATTENDANCE_STATUS.late;
        late = 18;
      } else if (index === 7 && workday === 6) {
        checkOut = null;
        status = ATTENDANCE_STATUS.missing;
        note = '下班未打卡';
      } else if (index === 6 && workday === 3) {
        checkIn = null;
        checkOut = null;
        status = ATTENDANCE_STATUS.leave;
        note = '年假';
      }

      insertAttendance.run(empId, date, checkIn, checkOut, status, late, early, note);
    }
  });

  const byNo = (no) => db.prepare('SELECT * FROM employees WHERE emp_no = ?').get(no);
  const nextWorkday = (from, n) => {
    let date = from;
    let count = 0;
    while (count < n) {
      date = addDays(date, 1);
      if (!isWeekend(date)) count += 1;
    }
    return date;
  };

  const pending = [
    { emp: byNo('ZH0014'), type: 'personal', days: 1, reason: '家中临时有事，需要处理一天，工作已交接' },
    { emp: byNo('ZH0013'), type: 'annual', days: 1, reason: '年假一天，陪家人体检，已同步项目进度' },
  ];
  pending.forEach((p, i) => {
    if (!p.emp) return;
    const start = nextWorkday(today, 3 + i * 2);
    const id = `LV${start.replace(/-/g, '')}${String(700 + i)}`;
    const applied = `${today} ${i === 0 ? '10:26' : '11:08'}`;
    insertLeave.run(id, p.emp.id, p.type, start, start, p.days, null, p.reason, '待部门经理', applied, Date.now() - 7200000 + i * 600000);
    insertApproval.run(id, 1, '部门经理', mgrName, '待处理', null, null);
    insertApproval.run(id, 2, '人事专员', hrName, '待处理', null, null);
  });

  if (manager.user_id) {
    notify(db, manager.user_id, 'approval', '团队有 2 条请假待审批', '苏叶、唐宁提交了请假申请，请及时处理', '/app');
  }
  logger.info('[seed] 已生成研发部团队档案、考勤与请假');
}

function createEmployeeApi({ db, config, clock, logger }) {
  void config;
  void logger;

  const q = {
    profileByUser: db.prepare('SELECT * FROM employees WHERE user_id = ?'),
    profileById: db.prepare('SELECT * FROM employees WHERE id = ?'),
    updateProfile: db.prepare(
      `UPDATE employees
         SET phone = ?, email = ?, address = ?, emergency_name = ?, emergency_rel = ?, emergency_phone = ?
       WHERE id = ?`
    ),
    managerOf: db.prepare('SELECT * FROM employees WHERE id = ?'),
    attendanceRange: db.prepare(
      'SELECT * FROM attendance_records WHERE employee_id = ? AND work_date BETWEEN ? AND ? ORDER BY work_date'
    ),
    attendanceDay: db.prepare('SELECT * FROM attendance_records WHERE employee_id = ? AND work_date = ?'),
    insertAttendance: db.prepare(
      `INSERT INTO attendance_records
        (employee_id, work_date, check_in, check_out, status, late_minutes, early_minutes, note, source)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'app')`
    ),
    updateAttendance: db.prepare(
      'UPDATE attendance_records SET check_in = ?, check_out = ?, status = ?, late_minutes = ?, early_minutes = ?, note = ? WHERE id = ?'
    ),
    setInPlace: db.prepare('UPDATE attendance_records SET in_lat = ?, in_lng = ?, in_place = ? WHERE id = ?'),
    setOutPlace: db.prepare('UPDATE attendance_records SET out_lat = ?, out_lng = ?, out_place = ? WHERE id = ?'),
    leaveById: db.prepare('SELECT * FROM leave_applies WHERE id = ?'),
    leavesOf: db.prepare('SELECT * FROM leave_applies WHERE employee_id = ? ORDER BY created_at DESC'),
    insertLeave: db.prepare(
      `INSERT INTO leave_applies (id, employee_id, type, start_date, end_date, days, half, reason, status, applied_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ),
    approvalsOf: db.prepare('SELECT * FROM leave_approvals WHERE apply_id = ? ORDER BY step'),
    insertApproval: db.prepare(
      'INSERT INTO leave_approvals (apply_id, step, role, approver_name, action, comment, acted_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ),
    updateLeaveStatus: db.prepare('UPDATE leave_applies SET status = ? WHERE id = ?'),
    withdrawApprovals: db.prepare(
      "UPDATE leave_approvals SET action = '已撤回', acted_at = ? WHERE apply_id = ? AND action = '待处理'"
    ),
    balanceOf: db.prepare('SELECT * FROM leave_balances WHERE employee_id = ? AND year = ?'),
    balanceOne: db.prepare('SELECT * FROM leave_balances WHERE employee_id = ? AND year = ? AND type = ?'),
    addUsed: db.prepare('UPDATE leave_balances SET used = used + ? WHERE employee_id = ? AND year = ? AND type = ?'),
    overlapping: db.prepare(
      `SELECT * FROM leave_applies
       WHERE employee_id = ? AND status IN ('待部门经理', '待HR', '已通过')
         AND start_date <= ? AND end_date >= ?`
    ),
    pendingSum: db.prepare(
      `SELECT COALESCE(SUM(days), 0) AS days FROM leave_applies
       WHERE employee_id = ? AND type = ? AND substr(start_date, 1, 4) = ?
         AND status IN ('待部门经理', '待HR')`
    ),
    salariesOf: db.prepare('SELECT * FROM salary_records WHERE employee_id = ? ORDER BY month DESC'),
    salaryOne: db.prepare('SELECT * FROM salary_records WHERE employee_id = ? AND month = ?'),
    notificationsOf: db.prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 50'),
    unreadCount: db.prepare('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read_at IS NULL'),
    markRead: db.prepare('UPDATE notifications SET read_at = ? WHERE id = ? AND user_id = ?'),
    markAllRead: db.prepare('UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL'),
    appealByDate: db.prepare(
      "SELECT * FROM attendance_appeals WHERE employee_id = ? AND work_date = ? AND status = '待处理'"
    ),
    insertAppeal: db.prepare(
      'INSERT INTO attendance_appeals (employee_id, work_date, reason, status, created_at) VALUES (?, ?, ?, ?, ?)'
    ),
    appealsOf: db.prepare('SELECT * FROM attendance_appeals WHERE employee_id = ? ORDER BY created_at DESC'),
  };

  function requireProfile(user) {
    const profile = q.profileByUser.get(user.id);
    if (!profile) throw errors.forbidden('该账号还没有员工档案，请联系人事补录');
    return profile;
  }

  function typeLabel(type) {
    return LEAVE_TYPES[type] ? LEAVE_TYPES[type].label : type;
  }

  function leaveView(row) {
    const records = q.approvalsOf.all(row.id).map((item) => ({
      role: item.role,
      name: item.approver_name || '—',
      action: item.action,
      time: item.acted_at || '',
      comment: item.comment || '',
    }));
    return {
      id: row.id,
      type: row.type,
      typeLabel: typeLabel(row.type),
      startDate: row.start_date,
      endDate: row.end_date,
      days: Number(row.days),
      half: row.half || null,
      reason: row.reason,
      status: row.status,
      appliedAt: row.applied_at,
      canWithdraw: row.status === '待部门经理' || row.status === '待HR',
      records,
    };
  }

  function attendanceView(row) {
    return {
      date: row.work_date,
      checkIn: row.check_in || null,
      checkOut: row.check_out || null,
      status: row.status,
      lateMinutes: row.late_minutes,
      earlyMinutes: row.early_minutes,
      note: row.note || '',
      source: row.source,
      inPlace: row.in_place || '',
      outPlace: row.out_place || '',
      inLat: row.in_lat == null ? null : Number(row.in_lat),
      inLng: row.in_lng == null ? null : Number(row.in_lng),
      outLat: row.out_lat == null ? null : Number(row.out_lat),
      outLng: row.out_lng == null ? null : Number(row.out_lng),
    };
  }

  function readLocation(body) {
    const loc = body && typeof body.location === 'object' && body.location ? body.location : null;
    if (!loc) return null;
    const lat = Number(loc.lat);
    const lng = Number(loc.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
    const place = String(loc.place || '').trim().slice(0, 80);
    return {
      lat: Math.round(lat * 1e6) / 1e6,
      lng: Math.round(lng * 1e6) / 1e6,
      place: place || `${lat.toFixed(4)}, ${lng.toFixed(4)}`,
    };
  }

  function summaryOf(records, month) {
    const today = todayStr();
    const lastDay = monthLastDay(month);
    const monthStart = `${month}-01`;
    const monthEnd = `${month}-${pad2(lastDay)}`;
    const limit = month === today.slice(0, 7) ? today : monthEnd;
    const recordMap = new Map(records.map((row) => [row.work_date, row]));

    let workdays = 0;
    let normal = 0;
    let late = 0;
    let early = 0;
    let missing = 0;
    let leave = 0;
    let present = 0;

    let cursor = monthStart;
    while (cursor <= limit && cursor <= monthEnd) {
      if (!isWeekend(cursor)) {
        workdays += 1;
        const row = recordMap.get(cursor);
        if (row) {
          if (row.status === ATTENDANCE_STATUS.normal) normal += 1;
          else if (row.status === ATTENDANCE_STATUS.late) late += 1;
          else if (row.status === ATTENDANCE_STATUS.early) early += 1;
          else if (row.status === ATTENDANCE_STATUS.missing) missing += 1;
          else if (row.status === ATTENDANCE_STATUS.leave) leave += 1;
          if (row.check_in) present += 1;
        }
      }
      cursor = addDays(cursor, 1);
    }

    const rate = workdays ? Math.round((present / workdays) * 1000) / 10 : 0;
    return { workdays, normal, late, early, missing, leave, present, rate };
  }

  function salaryView(record) {
    return {
      month: record.month,
      status: record.status,
      paidAt: record.paid_at || null,
      gross: Number(record.gross),
      net: record.status === '已发放' ? Number(record.net) : null,
    };
  }

  function payslipOf(record) {
    const items = [
      { label: '基本工资', amount: Number(record.base) },
      { label: '岗位工资', amount: Number(record.post) },
      { label: '绩效工资', amount: Number(record.perf) },
      { label: '补贴', amount: Number(record.allowance) },
      { label: '加班费', amount: Number(record.overtime) },
      { label: '考勤扣款', amount: -Number(record.attendance_deduction) },
      { label: '请假扣款', amount: -Number(record.leave_deduction) },
      { label: '社保公积金个人部分', amount: -round2(Number(record.social) + Number(record.fund)) },
      { label: '个人所得税', amount: -Number(record.tax) },
    ].filter((item) => item.amount !== 0);

    return {
      month: record.month,
      status: record.status,
      paidAt: record.paid_at,
      items,
      gross: Number(record.gross),
      social: Number(record.social),
      fund: Number(record.fund),
      tax: Number(record.tax),
      net: Number(record.net),
    };
  }

  function profilePayload(profile) {
    const manager = profile.manager_id ? q.managerOf.get(profile.manager_id) : null;
    const year = Number(todayStr().slice(0, 4));
    const balanceRows = q.balanceOf.all(profile.id, year);
    return {
      id: profile.id,
      empNo: profile.emp_no,
      name: profile.name,
      deptId: profile.dept_id,
      deptName: profile.dept_name,
      position: profile.position,
      level: profile.level,
      status: profile.status,
      hireDate: profile.hire_date,
      phone: profile.phone,
      email: profile.email,
      address: profile.address || '',
      emergency: {
        name: profile.emergency_name || '',
        rel: profile.emergency_rel || '',
        phone: profile.emergency_phone || '',
      },
      managerName: manager ? manager.name : '',
      today: todayStr(),
      balances: balanceRows.map((row) => ({
        type: row.type,
        label: typeLabel(row.type),
        total: Number(row.total),
        used: Number(row.used),
        remaining: round2(Number(row.total) - Number(row.used)),
      })),
    };
  }

  function dayStatusFor(record, date) {
    if (!record) return null;
    if (record.status === ATTENDANCE_STATUS.leave) return 'leave';
    if (record.status === ATTENDANCE_STATUS.late) return 'late';
    if (record.status === ATTENDANCE_STATUS.early) return 'early';
    if (record.status === ATTENDANCE_STATUS.missing) return 'missing';
    return 'normal';
  }

  function handle({ method, pathname, body, user }) {
    if (!user) throw errors.unauthorized('请先登录');

    if (method === 'GET' && pathname === '/api/employee/me') {
      const profile = requireProfile(user);
      return { status: 200, body: { ok: true, employee: profilePayload(profile) } };
    }

    if (method === 'PATCH' && pathname === '/api/employee/me') {
      const profile = requireProfile(user);
      const pick = (key) => (typeof body[key] === 'string' ? body[key].trim() : '');

      const phoneRaw = pick('phone');
      const emailRaw = pick('email');
      let phone = null;
      let email = null;
      if (phoneRaw) {
        const parsed = parseIdentifier('phone', phoneRaw);
        if (!parsed.ok) throw errors.badRequest(parsed.message, { field: 'phone' });
        phone = parsed.value;
      }
      if (emailRaw) {
        const parsed = parseIdentifier('email', emailRaw);
        if (!parsed.ok) throw errors.badRequest(parsed.message, { field: 'email' });
        email = parsed.value;
      }

      const address = pick('address');
      if (address.length > 120) throw errors.badRequest('居住地址不能超过 120 个字符', { field: 'address' });

      const emergencyName = pick('emergencyName');
      const emergencyRel = pick('emergencyRel');
      const emergencyPhoneRaw = pick('emergencyPhone');
      if (emergencyName.length > 20) throw errors.badRequest('紧急联系人姓名不能超过 20 个字符', { field: 'emergencyName' });
      if (emergencyRel.length > 10) throw errors.badRequest('与本人关系不能超过 10 个字符', { field: 'emergencyRel' });
      let emergencyPhone = null;
      if (emergencyPhoneRaw) {
        const parsed = parseIdentifier('phone', emergencyPhoneRaw);
        if (!parsed.ok) throw errors.badRequest(parsed.message, { field: 'emergencyPhone' });
        emergencyPhone = parsed.value;
      }

      q.updateProfile.run(phone, email, address || null, emergencyName || null, emergencyRel || null, emergencyPhone, profile.id);
      const updated = q.profileById.get(profile.id);
      return { status: 200, body: { ok: true, employee: profilePayload(updated) } };
    }

    if (method === 'GET' && pathname === '/api/employee/attendance') {
      const profile = requireProfile(user);
      const month = String((body && body.month) || todayStr().slice(0, 7));
      if (!/^\d{4}-\d{2}$/.test(month)) throw errors.badRequest('月份格式应为 YYYY-MM');
      const start = `${month}-01`;
      const end = `${month}-${pad2(monthLastDay(month))}`;
      const rows = q.attendanceRange.all(profile.id, start, end);
      const today = todayStr();
      const todayRow = today.startsWith(month) ? q.attendanceDay.get(profile.id, today) : null;
      return {
        status: 200,
        body: {
          ok: true,
          month,
          today,
          todayRecord: todayRow ? attendanceView(todayRow) : null,
          records: rows.map(attendanceView),
          summary: summaryOf(rows, month),
          rules: getRules(db),
          appeals: q.appealsOf.all(profile.id).map((item) => ({
            id: item.id,
            date: item.work_date,
            reason: item.reason,
            status: item.status,
            result: item.result || '',
            createdAt: item.created_at,
          })),
        },
      };
    }

    if (method === 'POST' && pathname === '/api/employee/attendance/punch') {
      const profile = requireProfile(user);
      const direction = String(body.direction || '');
      if (!['in', 'out'].includes(direction)) throw errors.badRequest('打卡方向不正确');
      const location = readLocation(body);
      if (!location) throw errors.badRequest('打卡需要获取当前定位，请允许浏览器位置权限后重试', { field: 'location' });
      const today = todayStr();
      const time = nowTime();
      const existing = q.attendanceDay.get(profile.id, today);

      if (direction === 'in') {
        if (existing && existing.check_in) throw errors.conflict('今天已经打过上班卡了');
        const rules = getRules(db);
        const lateMinutes = Math.max(0, minutesBetween(rules.workStart, time) - rules.lateBuffer);
        const status = lateMinutes > 0 ? ATTENDANCE_STATUS.late : ATTENDANCE_STATUS.normal;
        if (existing) {
          q.updateAttendance.run(time, existing.check_out, status, lateMinutes, existing.early_minutes, existing.note, existing.id);
          q.setInPlace.run(location.lat, location.lng, location.place, existing.id);
        } else {
          const info = q.insertAttendance.run(profile.id, today, time, null, status, lateMinutes, 0, null);
          q.setInPlace.run(location.lat, location.lng, location.place, Number(info.lastInsertRowid));
        }
        return {
          status: 200,
          body: {
            ok: true,
            message: lateMinutes > 0 ? `上班打卡成功，迟到 ${lateMinutes} 分钟` : '上班打卡成功',
            record: attendanceView(q.attendanceDay.get(profile.id, today)),
          },
        };
      }

      if (!existing || !existing.check_in) throw errors.badRequest('还没有上班打卡记录，无法打下班卡');
      if (existing.check_out) throw errors.conflict('今天已经打过下班卡了');
      const rules = getRules(db);
      const earlyMinutes = Math.max(0, minutesBetween(time, rules.workEnd));
      let status = existing.status;
      if (status !== ATTENDANCE_STATUS.late) {
        status = earlyMinutes > 0 ? ATTENDANCE_STATUS.early : ATTENDANCE_STATUS.normal;
      }
      q.updateAttendance.run(existing.check_in, time, status, existing.late_minutes, earlyMinutes, existing.note, existing.id);
      q.setOutPlace.run(location.lat, location.lng, location.place, existing.id);
      return {
        status: 200,
        body: {
          ok: true,
          message: earlyMinutes > 0 ? `下班打卡成功，早退 ${earlyMinutes} 分钟` : '下班打卡成功',
          record: attendanceView(q.attendanceDay.get(profile.id, today)),
        },
      };
    }

    if (method === 'POST' && pathname === '/api/employee/attendance/appeals') {
      const profile = requireProfile(user);
      const date = String(body.date || '');
      const reason = String(body.reason || '').trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw errors.badRequest('请选择要申诉的日期', { field: 'date' });
      if (date > todayStr()) throw errors.badRequest('不能对未来日期提交申诉');
      if (reason.length < 5 || reason.length > 200) {
        throw errors.badRequest('申诉理由需 5–200 字', { field: 'reason' });
      }
      const record = q.attendanceDay.get(profile.id, date);
      const appealable = !record || ['缺卡', '迟到', '早退'].includes(record.status);
      if (!appealable) throw errors.badRequest('该日期没有可申诉的考勤异常');
      if (q.appealByDate.get(profile.id, date)) throw errors.conflict('该日期已有待处理的申诉');
      q.insertAppeal.run(profile.id, date, reason, '待处理', Date.now());
      return { status: 201, body: { ok: true, message: '申诉已提交，等待人事处理' } };
    }

    if (method === 'GET' && pathname === '/api/employee/leaves') {
      const profile = requireProfile(user);
      const year = Number(todayStr().slice(0, 4));
      const rows = q.balanceOf.all(profile.id, year);
      const leaveRows = q.leavesOf.all(profile.id);
      return {
        status: 200,
        body: {
          ok: true,
          year,
          types: Object.keys(LEAVE_TYPES).map((code) => ({
            code,
            label: LEAVE_TYPES[code].label,
            paid: LEAVE_TYPES[code].paid,
          })),
          balances: rows.map((row) => ({
            type: row.type,
            label: typeLabel(row.type),
            total: Number(row.total),
            used: Number(row.used),
            remaining: round2(Number(row.total) - Number(row.used)),
          })),
          applications: leaveRows.map(leaveView),
        },
      };
    }

    if (method === 'POST' && pathname === '/api/employee/leaves') {
      const profile = requireProfile(user);
      const type = String(body.type || '');
      if (!LEAVE_TYPES[type]) throw errors.badRequest('请选择请假类型', { field: 'type' });
      const start = String(body.startDate || '');
      const end = String(body.endDate || '');
      const half = body.half ? String(body.half) : null;
      const reason = String(body.reason || '').trim();

      if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) {
        throw errors.badRequest('请选择请假起止日期', { field: 'startDate' });
      }
      if (start > end) throw errors.badRequest('结束日期不能早于开始日期', { field: 'endDate' });
      if (start < todayStr()) throw errors.badRequest('不能申请过去的日期', { field: 'startDate' });
      if (half && start !== end) throw errors.badRequest('半天假只能选择一天', { field: 'half' });
      if (reason.length < 2 || reason.length > 200) {
        throw errors.badRequest('请假事由需 2–200 字', { field: 'reason' });
      }

      const days = half ? 0.5 : workdaysBetween(start, end);
      if (days <= 0) throw errors.badRequest('所选日期内没有工作日', { field: 'startDate' });

      const overlap = q.overlapping.get(profile.id, end, start);
      if (overlap) throw errors.conflict(`与已有请假单 ${overlap.id} 时间重叠`);

      const year = Number(start.slice(0, 4));
      if (LEAVE_TYPES[type].needBalance) {
        const balance = q.balanceOne.get(profile.id, year, type);
        const total = balance ? Number(balance.total) : 0;
        const used = balance ? Number(balance.used) : 0;
        const pendingRow = q.pendingSum.get(profile.id, type, String(year));
        const pending = pendingRow ? Number(pendingRow.days) : 0;
        if (round2(total - used - pending) < days) {
          throw errors.badRequest(`${LEAVE_TYPES[type].label}余额不足（剩余 ${round2(total - used - pending)} 天）`);
        }
      }

      let id = '';
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const stamp = nowStamp().replace(/[-: ]/g, '').slice(0, 12);
        id = `LV${stamp}${Math.floor(Math.random() * 90 + 10)}`;
        if (!q.leaveById.get(id)) break;
      }

      const manager = profile.manager_id ? q.managerOf.get(profile.manager_id) : null;
      const managerName = manager ? manager.name : '部门经理';
      const hrName = findApprover(db, 'HR');

      q.insertLeave.run(
        id, profile.id, type, start, end, days, half, reason, '待部门经理', nowStamp(), Date.now()
      );
      q.insertApproval.run(id, 1, '部门经理', managerName, '待处理', null, null);
      q.insertApproval.run(id, 2, '人事专员', hrName, '待处理', null, null);

      if (manager && manager.user_id) {
        notify(
          db, manager.user_id, 'approval', '新的请假待审批',
          `${profile.name} 提交了${typeLabel(type)}申请（${start} 至 ${end}，共 ${days} 天）`, '/app'
        );
      }

      const created = q.leaveById.get(id);
      return { status: 201, body: { ok: true, application: leaveView(created) } };
    }

    const withdrawMatch = /^\/api\/employee\/leaves\/([^/]+)\/withdraw$/.exec(pathname);
    if (method === 'POST' && withdrawMatch) {
      const profile = requireProfile(user);
      const row = q.leaveById.get(decodeURIComponent(withdrawMatch[1]));
      if (!row || row.employee_id !== profile.id) throw errors.notFound('请假单不存在');
      if (!['待部门经理', '待HR'].includes(row.status)) throw errors.badRequest('该状态的请假单不能撤回');
      q.updateLeaveStatus.run('已撤回', row.id);
      q.withdrawApprovals.run(nowStamp(), row.id);
      return { status: 200, body: { ok: true, message: '请假申请已撤回' } };
    }

    if (method === 'GET' && pathname === '/api/employee/salaries') {
      const profile = requireProfile(user);
      const rows = q.salariesOf.all(profile.id);
      return {
        status: 200,
        body: {
          ok: true,
          salaries: rows.map(salaryView),
          currentMonth: todayStr().slice(0, 7),
        },
      };
    }

    const salaryMatch = /^\/api\/employee\/salaries\/(\d{4}-\d{2})$/.exec(pathname);
    if (method === 'GET' && salaryMatch) {
      const profile = requireProfile(user);
      const month = salaryMatch[1];
      const row = q.salaryOne.get(profile.id, month);
      if (!row) throw errors.notFound('没有该月工资记录');
      if (row.status !== '已发放') {
        throw errors.forbidden('工资条会在发放后开放查看');
      }
      return { status: 200, body: { ok: true, payslip: payslipOf(row) } };
    }

    if (method === 'GET' && pathname === '/api/notifications') {
      const rows = q.notificationsOf.all(user.id);
      const unread = Number(q.unreadCount.get(user.id).n);
      return {
        status: 200,
        body: {
          ok: true,
          unread,
          notifications: rows.map((row) => ({
            id: row.id,
            type: row.type,
            title: row.title,
            body: row.body || '',
            link: row.link || '',
            read: Boolean(row.read_at),
            createdAt: row.created_at,
          })),
        },
      };
    }

    if (method === 'POST' && pathname === '/api/notifications/read-all') {
      q.markAllRead.run(nowStamp(), user.id);
      return { status: 200, body: { ok: true } };
    }

    const readMatch = /^\/api\/notifications\/(\d+)\/read$/.exec(pathname);
    if (method === 'POST' && readMatch) {
      q.markRead.run(nowStamp(), Number(readMatch[1]), user.id);
      return { status: 200, body: { ok: true } };
    }

    return null;
  }

  return { handle, ensureProfile: (user) => ensureProfileForUser(db, user) };
}

function syncDepartmentManagers(db) {
  const depts = db.prepare('SELECT id FROM departments').all();
  const byRole = db.prepare(
    "SELECT e.id FROM employees e JOIN users u ON u.id = e.user_id " +
    "WHERE u.role = ? AND e.dept_id = CAST(? AS TEXT) AND e.status <> '已离职' ORDER BY e.id LIMIT 1"
  );
  const byPosition = db.prepare(
    "SELECT id FROM employees WHERE dept_id = CAST(? AS TEXT) AND status <> '已离职' " +
    "AND (position LIKE '%组长%' OR position LIKE '%主管%' OR position LIKE '%总监%') ORDER BY id LIMIT 1"
  );
  const update = db.prepare('UPDATE departments SET manager_id = ? WHERE id = ?');
  for (const dept of depts) {
    const key = String(dept.id);
    let row = null;
    if (key === '1') row = byRole.get('ADMIN', key);
    else if (key === '2') row = byRole.get('HR', key);
    else row = byRole.get('MANAGER', key);
    if (!row) row = byPosition.get(key);
    if (row) update.run(String(row.id), dept.id);
  }
}

module.exports = {
  createEmployeeApi,
  ensureDemoData,
  ensureProfileForUser,
  syncDepartmentManagers,
  LEAVE_TYPES,
  todayStr,
  addDays,
  workdaysBetween,
  round2,
  incomeTax,
  salaryNumbers,
  notify,
  nextEmpNo,
};
