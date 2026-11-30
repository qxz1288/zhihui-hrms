'use strict';

/**
 * 智汇人事 · 人事（HR）域接口
 * - 员工全生命周期：名录、档案、变更、离职
 * - 考勤管理：月度汇总、异常、补录
 * - 请假终审：待HR → 已通过 / 已驳回（通过时扣减余额）
 * - 薪资：月度核算、发放、工资条解锁
 * - 报表：人员结构、考勤、请假、成本
 */

const { errors } = require('./errors');
const { getRules, updateRules } = require('./rules');
const { createOrgAdminApi, deptNameOf, deptIdOfName } = require('./orgadmin');
const { createLeaveAdminApi } = require('./leaveadmin');
const {
  todayStr,
  addDays,
  workdaysBetween,
  round2,
  incomeTax,
  salaryNumbers,
  notify,
  nextEmpNo,
} = require('./employee');

const TYPE_LABELS = {
  annual: '年假',
  personal: '事假',
  sick: '病假',
  comp: '调休',
  marriage: '婚假',
};
const BALANCE_TYPES = ['annual', 'personal', 'sick', 'comp', 'marriage'];
const ATT_STATUS = ['正常', '迟到', '早退', '缺卡', '请假', '休息'];
const EMP_STATUS = ['在职', '试用', '待离职', '已离职'];
const STATUS_ALIAS = { 正式: '在职', 离职: '已离职' };
const CONTRACT_TYPES = ['固定期限', '无固定期限', '实习协议', '劳务协议'];
const DEPT_NAMES = {
  1: '总经办',
  2: '人力资源部',
  3: '研发部',
  31: '研发部 · 前端组',
  32: '研发部 · 后端组',
  33: '研发部 · 测试组',
  4: '市场部',
  5: '财务部',
  9999: '未分配',
};
const NEW_HIRE_BALANCES = [
  ['annual', 5],
  ['personal', 3],
  ['sick', 8],
  ['comp', 2],
];

/** 新员工额度：优先使用假期类型配置，旧库/未配置时回退到默认表 */
function entitlementsFor(db) {
  const rows = db
    .prepare("SELECT code, annual_days FROM leave_types WHERE status = 'active' ORDER BY sort, code")
    .all();
  return rows.length ? rows.map((row) => [row.code, row.annual_days]) : NEW_HIRE_BALANCES;
}

function pad(n) {
  return String(n).padStart(2, '0');
}

function ymd(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function parseDate(value) {
  return new Date(value + 'T00:00:00');
}

function monthOf(value) {
  const today = todayStr();
  if (!value) return today.slice(0, 7);
  if (!/^\d{4}-\d{2}$/.test(value)) throw errors.badRequest('月份格式应为 YYYY-MM', { field: 'month' });
  return value;
}

function monthRange(month) {
  const [year, m] = month.split('-').map(Number);
  const start = `${month}-01`;
  const end = ymd(new Date(year, m, 0));
  return { start, end };
}

function workdaysIn(month, today) {
  const { start, end } = monthRange(month);
  const from = start;
  const to = month === today.slice(0, 7) ? today : end;
  if (to < from) return 0;
  return workdaysBetween(from, to);
}

function requireHr(user, pathname = '', method = 'GET') {
  if (!user) throw errors.unauthorized('请先登录');
  if (user.role === 'HR' || user.role === 'ADMIN') return;
  // 财务经理接管考勤与薪资；不碰合同 / 异动 / 入转调离 / 组织 / 假期制度
  if (user.role === 'FINANCE') {
    const blocked = /^\/api\/hr\/(org\/|leave-types)/.test(pathname)
      || /^\/api\/hr\/employees\/\d+\/(contracts|changes|transfer|terminate)/.test(pathname)
      || /^\/api\/hr\/employees\/(import|export)/.test(pathname)
      || (method !== 'GET' && /^\/api\/hr\/employees/.test(pathname))
      || (method !== 'GET' && /^\/api\/hr\/leaves/.test(pathname))
      || (method !== 'GET' && /^\/api\/hr\/leave-types/.test(pathname));
    if (!blocked) return;
    throw errors.forbidden('财务经理只能处理考勤、薪资与报表');
  }
  throw errors.forbidden('仅人事、财务或运维可以执行该操作');
}

function employeeRow(row) {
  return {
    id: row.id,
    empNo: row.emp_no,
    name: row.name,
    deptId: row.dept_id,
    deptName: row.dept_name,
    position: row.position,
    level: row.level,
    status: row.status,
    hireDate: row.hire_date,
    phone: row.phone,
    email: row.email,
    baseSalary: row.base_salary,
    postSalary: row.post_salary,
    allowance: row.allowance,
    gender: row.gender || null,
    birthday: row.birthday || null,
    education: row.education || null,
    idCard: row.id_card || null,
    address: row.address || null,
    emergency: {
      name: row.emergency_name || null,
      rel: row.emergency_rel || null,
      phone: row.emergency_phone || null,
    },
    managerId: row.manager_id || null,
    leaveDate: row.leave_date || null,
    note: row.note || null,
    contract: row.contract_no
      ? {
        no: row.contract_no,
        type: row.contract_type || '固定期限',
        start: row.contract_start || null,
        end: row.contract_end || null,
        status: '生效中',
      }
      : null,
  };
}

function textOf(body, key, label, { min = 0, max = 30, required = false } = {}) {
  const value = String(body[key] == null ? '' : body[key]).trim();
  if (!value) {
    if (required) throw errors.badRequest(`请填写${label}`, { field: key });
    return null;
  }
  if (value.length < min) throw errors.badRequest(`${label}至少 ${min} 个字符`, { field: key });
  if (value.length > max) throw errors.badRequest(`${label}不能超过 ${max} 个字符`, { field: key });
  return value;
}

function dateOf(value, field, label, { required = false, allowFuture = false } = {}) {
  const raw = String(value == null ? '' : value).trim();
  if (!raw) {
    if (required) throw errors.badRequest(`请选择${label}`, { field });
    return null;
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw) || ymd(parseDate(raw)) !== raw) {
    throw errors.badRequest(`${label}格式应为 YYYY-MM-DD`, { field });
  }
  if (!allowFuture && raw > todayStr()) throw errors.badRequest(`${label}不能晚于今天`, { field });
  return raw;
}

function phoneOf(value, field = 'phone', { required = false } = {}) {
  const raw = String(value == null ? '' : value).trim();
  if (!raw) {
    if (required) throw errors.badRequest('请填写手机号', { field });
    return null;
  }
  if (!/^1[3-9]\d{9}$/.test(raw)) throw errors.badRequest('手机号格式不正确', { field });
  return raw;
}

function emailOf(value, field = 'email') {
  const raw = String(value == null ? '' : value).trim();
  if (!raw) return null;
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(raw) || raw.length > 60) {
    throw errors.badRequest('邮箱格式不正确', { field });
  }
  return raw;
}

function levelOf(value, field = 'level') {
  const raw = String(value == null ? '' : value).trim();
  if (!raw) return null;
  if (!/^[MP]\d$/.test(raw)) throw errors.badRequest('职级格式应为 M1–M5 或 P1–P8', { field });
  return raw;
}

function moneyOf(value, field, label) {
  if (value === '' || value == null) return 0;
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0 || number > 1000000) {
    throw errors.badRequest(`${label}不合法`, { field });
  }
  return round2(number);
}

function statusOf(value) {
  const raw = String(value == null ? '' : value).trim();
  const status = STATUS_ALIAS[raw] || raw;
  if (!EMP_STATUS.includes(status)) throw errors.badRequest('员工状态不合法', { field: 'status' });
  return status;
}

function csvCell(value) {
  const text = String(value == null ? '' : value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function withTransaction(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      /* ignore */
    }
    throw err;
  }
}

function recordChange(db, employeeId, kind, summary, meta = {}) {
  db.prepare(
    `INSERT INTO employee_changes
      (employee_id, kind, summary, detail, reason, effective_date, operator_id, operator_name, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    employeeId,
    kind,
    summary,
    meta.detail ? JSON.stringify(meta.detail) : null,
    meta.reason || null,
    meta.effectiveDate || null,
    meta.actor ? meta.actor.id : null,
    meta.actor ? meta.actor.name : null,
    meta.at || Date.now()
  );
}

function contractView(row) {
  return {
    id: row.id,
    employeeId: row.employee_id,
    contractNo: row.contract_no,
    type: row.type,
    startDate: row.start_date,
    endDate: row.end_date,
    status: row.status,
    signedAt: row.signed_at,
    remark: row.remark,
    createdAt: row.created_at,
  };
}

/**
 * 校验并归一化"新增员工"入参。返回可直接入库的字段集合。
 * ctx.index 用于批量导入时标记行号；ctx.seenPhones 用于批内查重。
 */
function normalizeNewEmployee(db, body, ctx = {}) {
  const index = ctx.index || 0;
  const wrap = (fn) => {
    try {
      return fn();
    } catch (err) {
      if (err && err.name === 'HttpError' && index) {
        err.message = `第 ${index} 行：${err.message}`;
        err.extra = { ...(err.extra || {}), row: index };
      }
      throw err;
    }
  };

  return wrap(() => {
    const name = textOf(body, 'name', '姓名', { min: 2, max: 20, required: true });
    const phone = phoneOf(body.phone, 'phone', { required: true });
    const position = textOf(body, 'position', '岗位', { required: true, max: 30 });

    const seen = ctx.seenPhones || new Set();
    if (seen.has(phone) || db.prepare('SELECT 1 FROM employees WHERE phone = ?').get(phone)) {
      throw errors.conflict('该手机号已存在员工档案', { field: 'phone' });
    }
    seen.add(phone);

    const email = emailOf(body.email);
    if (email && db.prepare('SELECT 1 FROM employees WHERE email = ?').get(email)) {
      throw errors.conflict('该邮箱已被其他员工使用', { field: 'email' });
    }

    const hireDate = dateOf(body.hireDate, 'hireDate', '入职日期', { required: true });
    const level = levelOf(body.level);
    const status = body.status === undefined || body.status === ''
      ? '试用'
      : statusOf(body.status);
    if (status === '已离职') throw errors.badRequest('新增员工不能直接设为已离职', { field: 'status' });

    // 部门：优先 deptName，其次按 deptId 映射；未知 id 必须同时给名称
    let deptName = textOf(body, 'deptName', '部门', { max: 30 });
    let deptId = body.deptId == null ? '' : String(body.deptId).trim();
    if (deptId && !deptName) {
      deptName = deptNameOf(db, deptId) || DEPT_NAMES[deptId] || '';
      if (!deptName) throw errors.badRequest('部门不存在', { field: 'deptId' });
    }
    if (!deptId && deptName) {
      deptId = deptIdOfName(db, deptName) || Object.keys(DEPT_NAMES).find((key) => DEPT_NAMES[key] === deptName) || '';
      if (!deptId) throw errors.badRequest('部门不存在', { field: 'deptName' });
    }
    if (!deptName) {
      deptId = '0';
      deptName = '未分配';
    }
    if (!/^\d{1,6}$/.test(deptId)) throw errors.badRequest('部门 ID 不合法', { field: 'deptId' });

    const gender = textOf(body, 'gender', '性别', { max: 4 });
    if (gender && !['男', '女', '其他'].includes(gender)) {
      throw errors.badRequest('性别只能为男、女或其他', { field: 'gender' });
    }
    const birthday = dateOf(body.birthday, 'birthday', '出生日期');
    if (birthday && birthday < '1940-01-01') throw errors.badRequest('出生日期不合法', { field: 'birthday' });
    const education = textOf(body, 'education', '学历', { max: 20 });
    let idCard = textOf(body, 'idCard', '身份证号', { max: 18 });
    if (idCard) {
      idCard = idCard.toUpperCase();
      if (!/^\d{17}[\dX]$/.test(idCard)) throw errors.badRequest('身份证号应为 18 位', { field: 'idCard' });
    }

    const address = textOf(body, 'address', '居住地址', { max: 120 });
    const emergencyName = textOf(body, 'emergencyName', '紧急联系人', { max: 20 });
    const emergencyRel = textOf(body, 'emergencyRel', '与本人关系', { max: 10 });
    const emergencyPhone = phoneOf(body.emergencyPhone, 'emergencyPhone');
    if (emergencyPhone && !emergencyName) {
      throw errors.badRequest('填写紧急联系人电话时需同时填写联系人', { field: 'emergencyName' });
    }

    const baseSalary = moneyOf(body.baseSalary == null ? body.base : body.baseSalary, 'baseSalary', '基本工资');
    const postSalary = moneyOf(body.postSalary == null ? body.post : body.postSalary, 'postSalary', '岗位工资');
    const allowance = moneyOf(body.allowance, 'allowance', '补贴');

    let contract = null;
    const contractNo = textOf(body, 'contractNo', '合同编号', { max: 40 });
    const contractType = textOf(body, 'contractType', '合同类型', { max: 20 }) || '固定期限';
    const contractStart = dateOf(body.contractStart, 'contractStart', '合同起始日期');
    const contractEnd = dateOf(body.contractEnd, 'contractEnd', '合同到期日期', { allowFuture: true });
    if (contractNo || contractStart || contractEnd) {
      if (!contractNo) throw errors.badRequest('请填写合同编号', { field: 'contractNo' });
      if (!contractStart) throw errors.badRequest('请选择合同起始日期', { field: 'contractStart' });
      if (!CONTRACT_TYPES.includes(contractType)) {
        throw errors.badRequest('合同类型不合法', { field: 'contractType' });
      }
      if (contractEnd && contractEnd <= contractStart) {
        throw errors.badRequest('合同到期日期必须晚于起始日期', { field: 'contractEnd' });
      }
      contract = { no: contractNo, type: contractType, start: contractStart, end: contractEnd };
    }

    return {
      name,
      phone,
      email,
      position,
      level,
      status,
      hireDate,
      deptId,
      deptName,
      gender,
      birthday,
      education,
      idCard,
      address,
      emergencyName,
      emergencyRel,
      emergencyPhone,
      baseSalary,
      postSalary,
      allowance,
      contract,
      note: textOf(body, 'note', '备注', { max: 200 }),
    };
  });
}

/** 入库：员工档案 + 当年假期额度 + 首份合同 + 入职异动。调用方负责事务。 */
function persistNewEmployee(db, values, actor) {
  const empNo = nextEmpNo(db);
  const now = Date.now();
  const info = db.prepare(
    `INSERT INTO employees (user_id, emp_no, name, dept_id, dept_name, position, level, status, hire_date,
       phone, email, address, emergency_name, emergency_rel, emergency_phone,
       gender, birthday, education, id_card, contract_no, contract_type, contract_start, contract_end,
       base_salary, post_salary, allowance, note, created_at)
     VALUES (NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    empNo, values.name, values.deptId, values.deptName, values.position, values.level, values.status,
    values.hireDate, values.phone, values.email, values.address, values.emergencyName,
    values.emergencyRel, values.emergencyPhone, values.gender, values.birthday, values.education,
    values.idCard, values.contract ? values.contract.no : null,
    values.contract ? values.contract.type : null,
    values.contract ? values.contract.start : null,
    values.contract ? values.contract.end : null,
    values.baseSalary, values.postSalary, values.allowance, values.note, now
  );
  const employeeId = Number(info.lastInsertRowid);
  const year = todayStr().slice(0, 4);
  const insertBalance = db.prepare(
    'INSERT OR IGNORE INTO leave_balances (employee_id, year, type, total, used) VALUES (?, ?, ?, ?, 0)'
  );
  for (const [type, total] of entitlementsFor(db)) insertBalance.run(employeeId, year, type, total);

  if (values.contract) {
    db.prepare(
      `INSERT INTO employee_contracts
        (employee_id, contract_no, type, start_date, end_date, status, signed_at, remark, created_at)
       VALUES (?, ?, ?, ?, ?, '生效中', ?, ?, ?)`
    ).run(
      employeeId, values.contract.no, values.contract.type, values.contract.start,
      values.contract.end, values.hireDate, null, now
    );
  }
  recordChange(db, employeeId, 'onboard', `入职 ${values.deptName} · ${values.position}`, {
    reason: '新员工建档',
    effectiveDate: values.hireDate,
    actor,
    at: now,
    detail: { empNo, deptName: values.deptName, position: values.position, status: values.status },
  });
  return employeeId;
}

function needBalance(type) {
  return type === 'annual' || type === 'personal' || type === 'comp';
}

function minuteOf(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

function lateMinutes(checkIn) {
  if (!checkIn) return 0;
  const diff = minuteOf(checkIn) - 9 * 60;
  return diff > 5 ? diff : 0;
}

function earlyMinutes(checkOut) {
  if (!checkOut) return 0;
  const diff = 18 * 60 - minuteOf(checkOut);
  return diff > 0 ? diff : 0;
}

function createHrApi({ db, config, clock, logger }) {
  const now = clock || (() => Date.now());
  const orgAdmin = createOrgAdminApi({ db, clock: now });
  const leaveAdmin = createLeaveAdminApi({ db, clock: now });

  const q = {
    activeEmployees: db.prepare("SELECT * FROM employees WHERE status <> '已离职' ORDER BY hire_date, id"),
    employee: db.prepare('SELECT * FROM employees WHERE id = ?'),
    employeeByUser: db.prepare('SELECT * FROM employees WHERE user_id = ?'),
    pendingLeaves: db.prepare("SELECT COUNT(*) AS n FROM leave_applies WHERE status = '待HR'"),
    leave: db.prepare('SELECT * FROM leave_applies WHERE id = ?'),
    approvals: db.prepare('SELECT * FROM leave_approvals WHERE apply_id = ? ORDER BY step, id'),
    balance: db.prepare('SELECT * FROM leave_balances WHERE employee_id = ? AND year = ? ORDER BY type'),
    balanceOne: db.prepare('SELECT * FROM leave_balances WHERE employee_id = ? AND year = ? AND type = ?'),
    bumpBalance: db.prepare('UPDATE leave_balances SET used = used + ? WHERE employee_id = ? AND year = ? AND type = ?'),
    records: db.prepare('SELECT * FROM attendance_records WHERE employee_id = ? AND work_date BETWEEN ? AND ? ORDER BY work_date'),
    monthRecords: db.prepare('SELECT * FROM attendance_records WHERE work_date BETWEEN ? AND ? ORDER BY work_date'),
    record: db.prepare('SELECT * FROM attendance_records WHERE employee_id = ? AND work_date = ?'),
    upsertRecord: db.prepare(`
      INSERT INTO attendance_records (employee_id, work_date, check_in, check_out, status, late_minutes, early_minutes, note, source)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'manual')
      ON CONFLICT(employee_id, work_date) DO UPDATE SET
        check_in = excluded.check_in, check_out = excluded.check_out, status = excluded.status,
        late_minutes = excluded.late_minutes, early_minutes = excluded.early_minutes,
        note = excluded.note, source = 'manual'
    `),
    salaries: db.prepare('SELECT * FROM salary_records WHERE month = ? ORDER BY employee_id'),
    salary: db.prepare('SELECT * FROM salary_records WHERE id = ?'),
    salaryOf: db.prepare('SELECT * FROM salary_records WHERE employee_id = ? AND month = ?'),
    insertSalary: db.prepare(`
      INSERT INTO salary_records (employee_id, month, base, post, perf, allowance, overtime,
        attendance_deduction, leave_deduction, social, fund, tax, gross, net, status, paid_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `),
    updateSalaryStatus: db.prepare('UPDATE salary_records SET status = ?, paid_at = ? WHERE id = ?'),
    userOf: db.prepare('SELECT id, name FROM users WHERE id = ?'),
    appeals: db.prepare(`
      SELECT a.*, e.emp_no, e.name AS employee_name, e.dept_name, e.user_id
        FROM attendance_appeals a
        JOIN employees e ON e.id = a.employee_id
       WHERE (? = '' OR a.status = ?)
       ORDER BY a.created_at DESC
       LIMIT 100
    `),
    appeal: db.prepare('SELECT * FROM attendance_appeals WHERE id = ?'),
    decideAppeal: db.prepare('UPDATE attendance_appeals SET status = ?, handled_by = ?, handled_at = ?, result = ? WHERE id = ?'),
    settleRecord: db.prepare(`UPDATE attendance_records
       SET status = '正常', late_minutes = 0, early_minutes = 0,
           note = COALESCE(note || ' · ', '') || ?
     WHERE employee_id = ? AND work_date = ?`),
  };

  function attendanceSummaryOf(employeeId, month, today) {
    const { start, end } = monthRange(month);
    const to = month === today.slice(0, 7) ? today : end;
    const rows = q.records.all(employeeId, start, to);
    const workdays = workdaysIn(month, today);
    const summary = { workdays, normal: 0, late: 0, early: 0, missing: 0, leave: 0, present: 0, rate: 0 };
    for (const row of rows) {
      if (row.status === '正常') summary.normal += 1;
      else if (row.status === '迟到') summary.late += 1;
      else if (row.status === '早退') summary.early += 1;
      else if (row.status === '缺卡') summary.missing += 1;
      else if (row.status === '请假') summary.leave += 1;
    }
    summary.present = summary.normal + summary.late + summary.early + summary.missing;
    summary.rate = summary.workdays ? Math.round((summary.present / summary.workdays) * 1000) / 10 : 0;
    return summary;
  }

  function balancesOf(employeeId, year) {
    const rows = q.balance.all(employeeId, year);
    const configured = db.prepare('SELECT code, name FROM leave_types ORDER BY sort, code').all();
    const types = configured.length
      ? configured.map((row) => ({ code: row.code, label: row.name }))
      : BALANCE_TYPES.map((type) => ({ code: type, label: TYPE_LABELS[type] }));
    const known = new Set(types.map((item) => item.code));
    for (const row of rows) {
      if (!known.has(row.type)) {
        known.add(row.type);
        types.push({ code: row.type, label: TYPE_LABELS[row.type] || row.type });
      }
    }
    return types.map(({ code, label }) => {
      const row = rows.find((item) => item.type === code) || { total: 0, used: 0 };
      return {
        type: code,
        label,
        total: row.total,
        used: row.used,
        remaining: round2(row.total - row.used),
      };
    });
  }

  function leaveView(row) {
    const employee = q.employee.get(row.employee_id);
    const records = q.approvals.all(row.id).map((item) => ({
      step: item.step,
      role: item.role,
      name: item.approver_name,
      action: item.action,
      time: item.acted_at,
      comment: item.comment,
    }));
    return {
      id: row.id,
      employeeId: row.employee_id,
      empNo: employee ? employee.emp_no : '',
      name: employee ? employee.name : '',
      deptName: employee ? employee.dept_name : '',
      type: row.type,
      typeLabel: TYPE_LABELS[row.type] || row.type,
      startDate: row.start_date,
      endDate: row.end_date,
      days: row.days,
      half: row.half,
      reason: row.reason,
      status: row.status,
      appliedAt: row.applied_at,
      records,
    };
  }

  function payrollRow(employee, month, record) {
    if (record) {
      return {
        id: record.id,
        employeeId: employee.id,
        empNo: employee.emp_no,
        name: employee.name,
        deptName: employee.dept_name,
        month,
        base: record.base,
        post: record.post,
        perf: record.perf,
        allowance: record.allowance,
        gross: record.gross,
        social: record.social,
        fund: record.fund,
        tax: record.tax,
        net: record.net,
        status: record.status,
        paidAt: record.paid_at,
      };
    }
    const summary = attendanceSummaryOf(employee.id, month, todayStr());
    const base = employee.base_salary;
    const post = employee.post_salary;
    const allowance = employee.allowance;
    const perf = round2(base * 0.15);
    const attendanceDeduction = round2(summary.late * 50 + summary.missing * 120);
    const daily = round2((base + post) / 21.75);
    const leaveDeduction = round2(summary.leave * daily);
    const gross = round2(base + post + perf + allowance - attendanceDeduction - leaveDeduction);
    const social = round2((base + post) * 0.105);
    const fund = round2((base + post) * 0.07);
    const tax = round2(incomeTax(Math.max(0, gross - social - fund - 5000)));
    return {
      id: null,
      employeeId: employee.id,
      empNo: employee.emp_no,
      name: employee.name,
      deptName: employee.dept_name,
      month,
      base,
      post,
      perf,
      allowance,
      gross,
      social,
      fund,
      tax,
      net: round2(gross - social - fund - tax),
      status: '待核算',
      paidAt: null,
    };
  }

  function overview() {
    const today = todayStr();
    const list = q.activeEmployees.all();
    const records = q.monthRecords.all(today, today);
    const present = records.filter((row) => ['正常', '迟到', '早退'].includes(row.status)).length;
    const month = today.slice(0, 7);
    const salaryRows = q.salaries.all(month);
    const paid = salaryRows.filter((row) => row.status === '已发放');
    const deadline = new Date(new Date(today + 'T00:00:00Z').getTime() + 60 * 86400000)
      .toISOString()
      .slice(0, 10);
    const expiring = db
      .prepare(`SELECT id, emp_no, name, dept_name, contract_no, contract_type, contract_end
        FROM employees
        WHERE status <> '已离职' AND contract_end IS NOT NULL AND contract_end <> ''
          AND contract_end >= ? AND contract_end <= ?
        ORDER BY contract_end, id`)
      .all(today, deadline);
    return {
      headcount: list.length,
      probation: list.filter((row) => row.status === '试用').length,
      deptCount: new Set(list.map((row) => row.dept_id)).size,
      present,
      rate: list.length ? Math.round((present / list.length) * 1000) / 10 : 0,
      late: records.filter((row) => row.status === '迟到').length,
      missing: records.filter((row) => row.status === '缺卡').length,
      leave: records.filter((row) => row.status === '请假').length,
      pending: q.pendingLeaves.get().n,
      payroll: {
        gross: round2(salaryRows.reduce((sum, row) => sum + row.gross, 0)),
        net: round2(salaryRows.reduce((sum, row) => sum + row.net, 0)),
        runs: salaryRows.length,
        paid: paid.length,
        status: !salaryRows.length ? '未开始' : paid.length === salaryRows.length ? '已发放' : '核算中',
      },
      month,
      today,
      contractsExpiring: expiring.length,
      contractReminders: expiring.slice(0, 5).map((row) => ({
        employeeId: row.id,
        empNo: row.emp_no,
        name: row.name,
        deptName: row.dept_name,
        contractNo: row.contract_no,
        type: row.contract_type,
        endDate: row.contract_end,
        daysLeft: Math.ceil((new Date(row.contract_end + 'T00:00:00Z') - new Date(today + 'T00:00:00Z')) / 86400000),
      })),
    };
  }

  function listEmployees(body) {
    const keyword = String(body.q || '').trim();
    const dept = String(body.dept || '').trim();
    const status = String(body.status || '').trim();
    const page = Math.max(1, Number(body.page) || 1);
    const pageSize = Math.min(50, Math.max(1, Number(body.pageSize) || 10));

    let sql = 'SELECT * FROM employees WHERE 1 = 1';
    const params = [];
    if (keyword) {
      sql += ' AND (name LIKE ? OR emp_no LIKE ? OR phone LIKE ?)';
      params.push(`%${keyword}%`, `%${keyword}%`, `%${keyword}%`);
    }
    if (dept) {
      sql += ' AND dept_name LIKE ?';
      params.push(`%${dept}%`);
    }
    if (status) {
      sql += ' AND status = ?';
      params.push(status);
    }
    sql += ' ORDER BY hire_date, id';
    const rows = db.prepare(sql).all(...params);
    const total = rows.length;
    const employees = rows.slice((page - 1) * pageSize, page * pageSize).map(employeeRow);
    return {
      employees,
      total,
      page,
      pageSize,
      stats: {
        total,
        active: rows.filter((row) => row.status !== '已离职').length,
        probation: rows.filter((row) => row.status === '试用').length,
        departed: rows.filter((row) => row.status === '已离职').length,
      },
    };
  }

  function employeeDetail(id) {
    const employee = q.employee.get(id);
    if (!employee) throw errors.notFound('员工不存在');
    const month = todayStr().slice(0, 7);
    const contracts = db
      .prepare('SELECT * FROM employee_contracts WHERE employee_id = ? ORDER BY start_date DESC, id DESC')
      .all(id);
    return {
      employee: {
        ...employeeRow(employee),
        managerName: employee.manager_id ? (q.employee.get(employee.manager_id) || {}).name || '' : '',
      },
      attendance: attendanceSummaryOf(employee.id, month, todayStr()),
      balances: balancesOf(employee.id, Number(todayStr().slice(0, 4))),
      contracts: contracts.map(contractView),
      changes: listChanges(id).changes,
      salaryHistory: salaryStandardOf(id).history,
    };
  }

  function createEmployee(body, actor) {
    const values = normalizeNewEmployee(db, body, {});
    const id = withTransaction(db, () => persistNewEmployee(db, values, actor));
    return { employee: employeeRow(q.employee.get(id)) };
  }

  function managerChainError(employeeId, managerId) {
    if (!managerId) return null;
    if (managerId === employeeId) return '直属上级不能是本人';
    let cursor = managerId;
    for (let depth = 0; depth < 20 && cursor; depth += 1) {
      if (cursor === employeeId) return '直属上级不能形成循环';
      const row = q.employee.get(cursor);
      cursor = row ? row.manager_id : null;
    }
    return null;
  }

  function patchEmployee(id, body, actor) {
    const employee = q.employee.get(id);
    if (!employee) throw errors.notFound('员工不存在');

    const changes = [];
    const columns = new Map();

    const set = (column, value, label, before) => {
      columns.set(column, value);
      const oldValue = before === undefined ? employee[column] : before;
      if (String(oldValue == null ? '' : oldValue) !== String(value == null ? '' : value)) {
        changes.push({ column, label, before: oldValue, after: value });
      }
    };

    if ('name' in body) {
      set('name', textOf(body, 'name', '姓名', { min: 2, max: 20, required: true }), '姓名');
    }
    if ('phone' in body) {
      const phone = phoneOf(body.phone);
      if (phone && q.employee.get(id) && db.prepare('SELECT 1 FROM employees WHERE phone = ? AND id <> ?').get(phone, id)) {
        throw errors.conflict('该手机号已存在员工档案', { field: 'phone' });
      }
      set('phone', phone, '手机号');
    }
    if ('email' in body) {
      const email = emailOf(body.email);
      if (email && db.prepare('SELECT 1 FROM employees WHERE email = ? AND id <> ?').get(email, id)) {
        throw errors.conflict('该邮箱已被其他员工使用', { field: 'email' });
      }
      set('email', email, '邮箱');
    }
    if ('position' in body) {
      set('position', textOf(body, 'position', '岗位', { required: true, max: 30 }), '岗位');
    }
    if ('level' in body) set('level', levelOf(body.level), '职级');
    if ('status' in body) {
      const status = statusOf(body.status);
      set('status', status, '员工状态');
      if (status === '已离职') {
        set('leave_date', dateOf(body.leaveDate, 'leaveDate', '离职日期', { allowFuture: true }) || todayStr(), '离职日期');
      } else if (employee.status === '已离职') {
        set('leave_date', null, '离职日期');
      }
    }
    if ('hireDate' in body) {
      set('hire_date', dateOf(body.hireDate, 'hireDate', '入职日期', { required: true }), '入职日期');
    }
    if ('deptId' in body || 'deptName' in body) {
      const hasDeptId = 'deptId' in body;
      const explicitName = textOf(body, 'deptName', '部门', { max: 30 });
      let deptId = hasDeptId ? String(body.deptId == null ? '' : body.deptId).trim() : employee.dept_id;
      if (!/^\d{1,6}$/.test(deptId)) throw errors.badRequest('部门 ID 不合法', { field: 'deptId' });
      let deptName = explicitName;
      if (!deptName) deptName = deptNameOf(db, deptId) || DEPT_NAMES[deptId] || '';
      if (!deptName && deptId === employee.dept_id) deptName = employee.dept_name;
      if (!deptName) throw errors.badRequest('请选择部门或填写部门名称', { field: 'deptId' });
      if (!hasDeptId && explicitName) {
        deptId = deptIdOfName(db, explicitName) || Object.keys(DEPT_NAMES).find((key) => DEPT_NAMES[key] === explicitName) || '0';
      }
      set('dept_id', deptId, '部门', employee.dept_id);
      set('dept_name', deptName, '部门', employee.dept_name);
    }
    if ('gender' in body) {
      const gender = textOf(body, 'gender', '性别', { max: 4 });
      if (gender && !['男', '女', '其他'].includes(gender)) {
        throw errors.badRequest('性别只能为男、女或其他', { field: 'gender' });
      }
      set('gender', gender, '性别');
    }
    if ('birthday' in body) {
      set('birthday', dateOf(body.birthday, 'birthday', '出生日期'), '出生日期');
    }
    if ('education' in body) set('education', textOf(body, 'education', '学历', { max: 20 }), '学历');
    if ('idCard' in body) {
      let idCard = textOf(body, 'idCard', '身份证号', { max: 18 });
      if (idCard) {
        idCard = idCard.toUpperCase();
        if (!/^\d{17}[\dX]$/.test(idCard)) throw errors.badRequest('身份证号应为 18 位', { field: 'idCard' });
      }
      set('id_card', idCard, '身份证号');
    }
    if ('address' in body) set('address', textOf(body, 'address', '居住地址', { max: 120 }), '居住地址');
    if ('emergencyName' in body) {
      set('emergency_name', textOf(body, 'emergencyName', '紧急联系人', { max: 20 }), '紧急联系人');
    }
    if ('emergencyRel' in body) {
      set('emergency_rel', textOf(body, 'emergencyRel', '与本人关系', { max: 10 }), '紧急联系人关系');
    }
    if ('emergencyPhone' in body) {
      set('emergency_phone', phoneOf(body.emergencyPhone, 'emergencyPhone'), '紧急联系人电话');
    }
    if ('baseSalary' in body) set('base_salary', moneyOf(body.baseSalary, 'baseSalary', '基本工资'), '基本工资');
    if ('postSalary' in body) set('post_salary', moneyOf(body.postSalary, 'postSalary', '岗位工资'), '岗位工资');
    if ('allowance' in body) set('allowance', moneyOf(body.allowance, 'allowance', '补贴'), '补贴');
    if ('note' in body) set('note', textOf(body, 'note', '备注', { max: 200 }), '备注');
    if ('managerId' in body) {
      const raw = body.managerId;
      const managerId = raw === '' || raw == null || Number(raw) === 0 ? null : Number(raw);
      if (managerId != null && !Number.isInteger(managerId)) {
        throw errors.badRequest('直属上级不合法', { field: 'managerId' });
      }
      if (managerId != null && !q.employee.get(managerId)) {
        throw errors.badRequest('直属上级不存在', { field: 'managerId' });
      }
      const chainError = managerChainError(id, managerId);
      if (chainError) throw errors.badRequest(chainError, { field: 'managerId' });
      set('manager_id', managerId, '直属上级');
    }

    if (!columns.size) throw errors.badRequest('没有需要更新的字段');
    if (!changes.length) {
      return { employee: employeeRow(employee), changed: [] };
    }

    const reason = textOf(body, 'reason', '变更原因', { max: 120 });
    const effectiveDate = dateOf(body.effectiveDate, 'effectiveDate', '生效日期', { allowFuture: true }) || todayStr();
    const salaryChanged = changes.some((item) => ['base_salary', 'post_salary', 'allowance'].includes(item.column));
    const statusChanged = changes.find((item) => item.column === 'status');
    const orgChanged = changes.some((item) => ['dept_id', 'dept_name', 'position', 'level'].includes(item.column));
    let kind = 'update';
    if (statusChanged && statusChanged.after === '已离职') kind = 'offboard';
    else if (orgChanged) kind = 'transfer';
    else if (salaryChanged) kind = 'salary';

    const summary = changes
      .filter((item, index, list) => list.findIndex((other) => other.label === item.label) === index)
      .map((item) => {
        const before = item.before == null || item.before === '' ? '空' : String(item.before);
        const after = item.after == null || item.after === '' ? '空' : String(item.after);
        return `${item.label}：${before} → ${after}`;
      })
      .join('；')
      .slice(0, 300);

    const assignments = [...columns.keys()].map((column) => `${column} = ?`);
    withTransaction(db, () => {
      db.prepare(`UPDATE employees SET ${assignments.join(', ')} WHERE id = ?`).run(...columns.values(), id);
      recordChange(db, id, kind, summary, {
        reason,
        effectiveDate,
        actor,
        detail: {
          before: Object.fromEntries(changes.map((item) => [item.column, item.before])),
          after: Object.fromEntries(changes.map((item) => [item.column, item.after])),
        },
      });
      if (kind === 'offboard' && employee.user_id) {
        notify(
          db,
          employee.user_id,
          'system',
          '离职流程已办理',
          `${employee.name}，你的离职手续已于${effectiveDate}办理完成。`,
          '/app'
        );
      }
    });
    return { employee: employeeRow(q.employee.get(id)), changed: changes.map((item) => item.label) };
  }

  function transferEmployee(id, body, actor) {
    if (!textOf(body, 'reason', '异动原因', { required: true, max: 120 })) {
      throw errors.badRequest('请填写异动原因', { field: 'reason' });
    }
    if (!('deptId' in body) && !('deptName' in body) && !('position' in body) && !('level' in body)) {
      throw errors.badRequest('请提供调整后的部门、岗位或职级', { field: 'deptId' });
    }
    return patchEmployee(id, body, actor);
  }

  function listContracts(id) {
    const employee = q.employee.get(id);
    if (!employee) throw errors.notFound('员工不存在');
    const rows = db
      .prepare('SELECT * FROM employee_contracts WHERE employee_id = ? ORDER BY start_date DESC, id DESC')
      .all(id);
    return { contracts: rows.map(contractView), current: rows.length ? contractView(rows[0]) : null };
  }

  function addContract(id, body, actor) {
    const employee = q.employee.get(id);
    if (!employee) throw errors.notFound('员工不存在');

    const contractNo = textOf(body, 'contractNo', '合同编号', { required: true, max: 40 });
    const type = textOf(body, 'contractType', '合同类型', { max: 20 }) || '固定期限';
    if (!CONTRACT_TYPES.includes(type)) throw errors.badRequest('合同类型不合法', { field: 'contractType' });
    const startDate = dateOf(body.startDate, 'startDate', '合同起始日期', { required: true, allowFuture: true });
    const endDate = dateOf(body.endDate, 'endDate', '合同到期日期', { allowFuture: true });
    if (endDate && endDate <= startDate) {
      throw errors.badRequest('合同到期日期必须晚于起始日期', { field: 'endDate' });
    }
    const status = textOf(body, 'status', '合同状态', { max: 10 }) || '生效中';
    if (!['生效中', '已到期', '已解除', '已续签'].includes(status)) {
      throw errors.badRequest('合同状态不合法', { field: 'status' });
    }
    if (db.prepare('SELECT 1 FROM employee_contracts WHERE contract_no = ?').get(contractNo)) {
      throw errors.conflict('合同编号已存在', { field: 'contractNo' });
    }

    const signedAt = dateOf(body.signedAt, 'signedAt', '签订日期') || todayStr();
    const remark = textOf(body, 'remark', '备注', { max: 120 });
    withTransaction(db, () => {
      if (status === '生效中') {
        db.prepare(
          "UPDATE employee_contracts SET status = '已续签' WHERE employee_id = ? AND status = '生效中'"
        ).run(id);
      }
      db.prepare(
        `INSERT INTO employee_contracts
          (employee_id, contract_no, type, start_date, end_date, status, signed_at, remark, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(id, contractNo, type, startDate, endDate, status, signedAt, remark, Date.now());
      if (status === '生效中') {
        db.prepare(
          'UPDATE employees SET contract_no = ?, contract_type = ?, contract_start = ?, contract_end = ? WHERE id = ?'
        ).run(contractNo, type, startDate, endDate, id);
      }
      recordChange(db, id, 'contract', `合同 ${contractNo} · ${type} · ${startDate} 起`, {
        reason: remark || '新签/续签劳动合同',
        effectiveDate: startDate,
        actor,
        detail: { contractNo, type, startDate, endDate, status },
      });
    });
    return listContracts(id);
  }

  function listChanges(id) {
    const employee = q.employee.get(id);
    if (!employee) throw errors.notFound('员工不存在');
    const rows = db
      .prepare('SELECT * FROM employee_changes WHERE employee_id = ? ORDER BY created_at DESC, id DESC LIMIT 50')
      .all(id);
    return {
      changes: rows.map((row) => ({
        id: row.id,
        kind: row.kind,
        summary: row.summary,
        detail: row.detail ? JSON.parse(row.detail) : null,
        reason: row.reason,
        effectiveDate: row.effective_date,
        operatorName: row.operator_name,
        createdAt: row.created_at,
      })),
    };
  }

  function salaryStandardOf(id) {
    const employee = q.employee.get(id);
    if (!employee) throw errors.notFound('员工不存在');
    const rows = db
      .prepare('SELECT * FROM salary_adjustments WHERE employee_id = ? ORDER BY effective_date DESC, id DESC')
      .all(id);
    return {
      employeeId: employee.id,
      standard: {
        base: employee.base_salary,
        post: employee.post_salary,
        allowance: employee.allowance,
        total: round2(employee.base_salary + employee.post_salary + employee.allowance),
      },
      history: rows.map((row) => ({
        id: row.id,
        before: { base: row.before_base, post: row.before_post, allowance: row.before_allowance },
        after: { base: row.base, post: row.post, allowance: row.allowance },
        reason: row.reason,
        effectiveDate: row.effective_date,
        operatorName: row.operator_name,
        createdAt: row.created_at,
      })),
    };
  }

  function listSalaryAdjustments(limit) {
    const rows = db
      .prepare(
        `SELECT a.*, e.emp_no, e.name AS employee_name, e.position, e.dept_name
           FROM salary_adjustments a
           JOIN employees e ON e.id = a.employee_id
          ORDER BY a.effective_date DESC, a.id DESC
          LIMIT ?`
      )
      .all(Math.min(Math.max(Number(limit) || 50, 1), 200));
    return {
      adjustments: rows.map((row) => {
        const before = round2(row.before_base + row.before_post + row.before_allowance);
        const after = round2(row.base + row.post + row.allowance);
        return {
          id: row.id,
          employeeId: row.employee_id,
          empNo: row.emp_no,
          name: row.employee_name,
          position: row.position,
          deptName: row.dept_name,
          before: { base: row.before_base, post: row.before_post, allowance: row.before_allowance, total: before },
          after: { base: row.base, post: row.post, allowance: row.allowance, total: after },
          delta: round2(after - before),
          deltaRate: before ? Math.round(((after - before) / before) * 1000) / 10 : 0,
          reason: row.reason,
          effectiveDate: row.effective_date,
          operatorName: row.operator_name,
          createdAt: row.created_at,
        };
      }),
    };
  }

  function listAppeals(status) {
    const filter = status && status !== 'all' ? status : '';
    return {
      appeals: q.appeals.all(filter, filter).map((row) => ({
        id: row.id,
        employeeId: row.employee_id,
        empNo: row.emp_no,
        name: row.employee_name,
        deptName: row.dept_name,
        date: row.work_date,
        reason: row.reason,
        status: row.status,
        result: row.result,
        handledBy: row.handled_by,
        handledAt: row.handled_at,
        createdAt: row.created_at,
      })),
    };
  }

  function decideAppeal(id, action, payload, actor) {
    const appeal = q.appeal.get(Number(id));
    if (!appeal) throw errors.notFound('申诉记录不存在');
    if (appeal.status !== '待处理') throw errors.conflict('该申诉已处理，请勿重复操作');
    const comment = textOf(payload, 'comment', '处理意见', { max: 160 }) || '';
    if (action === 'reject' && comment.length < 2) {
      throw errors.badRequest('驳回申诉需要填写原因', { field: 'comment' });
    }
    const now = Date.now();
    withTransaction(db, () => {
      if (action === 'approve') {
        q.settleRecord.run('申诉通过：' + (comment || '考勤异常经核实属实'), appeal.employee_id, appeal.work_date);
        q.decideAppeal.run('已通过', actor.name, now, comment || '申诉通过，已修正考勤记录', appeal.id);
      } else {
        q.decideAppeal.run('已驳回', actor.name, now, comment, appeal.id);
      }
    });
    const employee = q.employee.get(appeal.employee_id);
    if (employee && employee.user_id) {
      notify(
        db, employee.user_id,
        action === 'approve' ? '考勤申诉通过' : '考勤申诉驳回',
        `${appeal.work_date} 的申诉${action === 'approve' ? '已通过，考勤记录已修正' : '未通过：' + comment}`,
        '/app'
      );
    }
    return { appeal: listAppeals('all').appeals.find((item) => item.id === appeal.id) };
  }

  function adjustSalary(id, body, actor) {
    const employee = q.employee.get(id);
    if (!employee) throw errors.notFound('员工不存在');
    if (!['base', 'post', 'allowance'].some((key) => key in body)) {
      throw errors.badRequest('请提供调整后的薪资项', { field: 'base' });
    }
    const base = 'base' in body ? moneyOf(body.base, 'base', '基本工资') : employee.base_salary;
    const post = 'post' in body ? moneyOf(body.post, 'post', '岗位工资') : employee.post_salary;
    const allowance = 'allowance' in body ? moneyOf(body.allowance, 'allowance', '补贴') : employee.allowance;
    if (base === employee.base_salary && post === employee.post_salary && allowance === employee.allowance) {
      throw errors.badRequest('薪资标准没有变化', { field: 'base' });
    }
    const reason = textOf(body, 'reason', '调薪原因', { required: true, min: 4, max: 120 });
    const effectiveDate = dateOf(body.effectiveDate, 'effectiveDate', '生效日期', { allowFuture: true }) || todayStr();
    withTransaction(db, () => {
      db.prepare(
        `INSERT INTO salary_adjustments
          (employee_id, before_base, before_post, before_allowance, base, post, allowance,
           reason, effective_date, operator_id, operator_name, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        id, employee.base_salary, employee.post_salary, employee.allowance,
        base, post, allowance, reason, effectiveDate,
        actor ? actor.id : null, actor ? actor.name : null, Date.now()
      );
      db.prepare('UPDATE employees SET base_salary = ?, post_salary = ?, allowance = ? WHERE id = ?')
        .run(base, post, allowance, id);
      recordChange(
        db, id, 'salary',
        `调薪：${employee.base_salary + employee.post_salary + employee.allowance} → ${base + post + allowance}`,
        {
          reason,
          effectiveDate,
          actor,
          detail: {
            before: { base: employee.base_salary, post: employee.post_salary, allowance: employee.allowance },
            after: { base, post, allowance },
          },
        }
      );
    });
    return { employee: employeeRow(q.employee.get(id)), ...salaryStandardOf(id) };
  }

  function importEmployees(body, actor) {
    const rows = Array.isArray(body.rows) ? body.rows : Array.isArray(body.employees) ? body.employees : null;
    if (!rows || !rows.length) throw errors.badRequest('请提供要导入的员工数据', { field: 'rows' });
    if (rows.length > 200) throw errors.badRequest('单次最多导入 200 行', { field: 'rows' });

    const prepared = [];
    const rowErrors = [];
    const seenPhones = new Set();
    rows.forEach((row, index) => {
      try {
        prepared.push(normalizeNewEmployee(db, row || {}, { index: index + 1, seenPhones }));
      } catch (err) {
        if (err && err.name === 'HttpError' && err.status === 400) {
          rowErrors.push({ row: index + 1, message: err.message, field: (err.extra || {}).field || null });
        } else if (err && err.name === 'HttpError' && err.status === 409) {
          rowErrors.push({ row: index + 1, message: err.message, field: (err.extra || {}).field || null });
        } else {
          throw err;
        }
      }
    });

    if (rowErrors.length) {
      throw errors.badRequest(`有 ${rowErrors.length} 行未通过校验，请修正后重试`, { rows: rowErrors });
    }
    const dryRun = body.dryRun === true;
    if (dryRun) return { dryRun: true, valid: prepared.length, created: 0, employees: [] };

    const employees = withTransaction(db, () => prepared.map((values) => {
      const id = persistNewEmployee(db, values, actor);
      return employeeRow(q.employee.get(id));
    }));
    return { dryRun: false, valid: prepared.length, created: employees.length, employees };
  }

  function exportEmployees(body) {
    const keyword = String(body.q || '').trim();
    const dept = String(body.dept || '').trim();
    const status = String(body.status || '').trim();
    let sql = 'SELECT * FROM employees WHERE 1 = 1';
    const params = [];
    if (keyword) {
      sql += ' AND (name LIKE ? OR emp_no LIKE ? OR phone LIKE ?)';
      params.push(`%${keyword}%`, `%${keyword}%`, `%${keyword}%`);
    }
    if (dept) {
      sql += ' AND dept_name LIKE ?';
      params.push(`%${dept}%`);
    }
    if (status) {
      sql += ' AND status = ?';
      params.push(status);
    }
    sql += ' ORDER BY hire_date, id';
    const rows = db.prepare(sql).all(...params);
    const header = ['工号', '姓名', '部门', '岗位', '职级', '状态', '入职日期', '手机号', '邮箱', '合同编号', '合同类型', '合同起始', '合同到期'];
    const csv = [header]
      .concat(rows.map((row) => [
        row.emp_no, row.name, row.dept_name, row.position, row.level, row.status, row.hire_date,
        row.phone, row.email, row.contract_no, row.contract_type, row.contract_start, row.contract_end,
      ]))
      .map((line) => line.map(csvCell).join(','))
      .join('\r\n');
    return { filename: `员工名单-${todayStr()}.csv`, count: rows.length, csv };
  }

  function terminate(id, body, actor) {
    const employee = q.employee.get(id);
    if (!employee) throw errors.notFound('员工不存在');
    if (employee.status === '已离职') throw errors.conflict('该员工已离职');
    const leaveDate = dateOf(body.date, 'date', '离职日期', { allowFuture: true }) || todayStr();
    const reason = textOf(body, 'reason', '离职原因', { max: 120 }) || '离职流程办理';
    withTransaction(db, () => {
      db.prepare("UPDATE employees SET status = '已离职', leave_date = ? WHERE id = ?").run(leaveDate, id);
      recordChange(db, id, 'offboard', `离职：${leaveDate}`, {
        reason,
        effectiveDate: leaveDate,
        actor,
        detail: { status: '已离职', leaveDate },
      });
      if (employee.user_id) {
        notify(db, employee.user_id, 'system', '离职流程已办理', `${employee.name}，你的离职手续已于${leaveDate}办理完成。`, '/app');
      }
    });
    return { employee: employeeRow(q.employee.get(id)) };
  }

  function listLeaves(status) {
    let rows;
    if (status) {
      rows = db.prepare('SELECT * FROM leave_applies WHERE status = ? ORDER BY applied_at DESC, created_at DESC').all(status);
    } else {
      rows = db.prepare('SELECT * FROM leave_applies ORDER BY applied_at DESC, created_at DESC').all();
    }
    return { leaves: rows.map(leaveView), pending: q.pendingLeaves.get().n };
  }

  function decideLeave(id, action, body) {
    const leave = q.leave.get(id);
    if (!leave) throw errors.notFound('请假申请不存在');
    if (leave.status !== '待HR') throw errors.conflict('该申请不在人事终审阶段');
    const comment = String(body.comment || '').trim();
    if (action === 'reject' && !comment) throw errors.badRequest('请填写驳回原因', { field: 'comment' });

    const approver = q.employeeByUser.get(body.userId) || { name: '人事专员' };
    const stamp = todayStr() + ' 09:00';
    db.prepare(
      "UPDATE leave_approvals SET action = ?, comment = ?, acted_at = ? WHERE apply_id = ? AND step = 2 AND action = '待处理'",
    ).run(action === 'approve' ? '已通过' : '已驳回', comment || (action === 'approve' ? '同意' : ''), stamp, id);
    db.prepare('UPDATE leave_applies SET status = ? WHERE id = ?').run(action === 'approve' ? '已通过' : '已驳回', id);

    if (action === 'approve' && needBalance(leave.type)) {
      const year = Number(leave.start_date.slice(0, 4));
      q.bumpBalance.run(leave.days, leave.employee_id, year, leave.type);
    }

    const employee = q.employee.get(leave.employee_id);
    if (employee && employee.user_id) {
      notify(
        db,
        employee.user_id,
        'leave',
        action === 'approve' ? '请假已通过' : '请假被驳回',
        `${TYPE_LABELS[leave.type] || leave.type} ${leave.start_date} 至 ${leave.end_date}（${leave.days} 天）${action === 'approve' ? '已完成审批' : '被驳回：' + comment}`,
        '/app',
      );
    }
    return { leave: leaveView(q.leave.get(id)), approver: approver.name };
  }

  function attendanceMonth(body) {
    const month = monthOf(body.month);
    const today = todayStr();
    const employees = q.activeEmployees.all().map((employee) => {
      const summary = attendanceSummaryOf(employee.id, month, today);
      return {
        employeeId: employee.id,
        empNo: employee.emp_no,
        name: employee.name,
        deptName: employee.dept_name,
        ...summary,
      };
    });
    const { start, end } = monthRange(month);
    const records = q.monthRecords.all(start, end).map((row) => {
      const employee = q.employee.get(row.employee_id) || {};
      return {
        employeeId: row.employee_id,
        empNo: employee.emp_no || '',
        name: employee.name || '',
        deptName: employee.dept_name || '',
        date: row.work_date,
        status: row.status,
        checkIn: row.check_in,
        checkOut: row.check_out,
        lateMinutes: row.late_minutes,
        earlyMinutes: row.early_minutes,
        note: row.note,
      };
    });
    const abnormal = records.filter((row) => ['迟到', '早退', '缺卡'].includes(row.status));
    const workdays = workdaysIn(month, today);
    const present = employees.reduce((sum, row) => sum + row.present, 0);
    return {
      month,
      employees,
      records,
      abnormal,
      summary: {
        workdays,
        headcount: employees.length,
        present,
        late: abnormal.filter((row) => row.status === '迟到').length,
        early: abnormal.filter((row) => row.status === '早退').length,
        missing: abnormal.filter((row) => row.status === '缺卡').length,
      },
    };
  }

  function fixAttendance(body) {
    const id = Number(body.employeeId);
    const employee = q.employee.get(id);
    if (!employee) throw errors.notFound('员工不存在');
    const date = String(body.date || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw errors.badRequest('日期格式应为 YYYY-MM-DD', { field: 'date' });
    if (date > todayStr()) throw errors.badRequest('不能补录未来日期', { field: 'date' });
    const status = String(body.status || '正常').trim();
    if (!ATT_STATUS.includes(status)) throw errors.badRequest('考勤状态不合法', { field: 'status' });
    const checkIn = body.checkIn ? String(body.checkIn).trim() : null;
    const checkOut = body.checkOut ? String(body.checkOut).trim() : null;
    for (const [value, field] of [[checkIn, 'checkIn'], [checkOut, 'checkOut']]) {
      if (value && !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) {
        throw errors.badRequest('时间格式应为 HH:MM', { field });
      }
    }
    q.upsertRecord.run(
      id,
      date,
      checkIn,
      checkOut,
      status,
      lateMinutes(checkIn),
      earlyMinutes(checkOut),
      String(body.note || '').trim() || '人事补录',
    );
    if (employee.user_id) {
      notify(db, employee.user_id, 'attendance', '考勤记录已补录', `${date} 的考勤已由人事补录为「${status}」。`, '/app');
    }
    return { record: q.record.get(id, date) };
  }

  function remindAttendance(body) {
    const date = /^\d{4}-\d{2}-\d{2}$/.test(String(body.date || '').trim())
      ? String(body.date).trim()
      : todayStr();
    const rows = q.monthRecords.all(date, date).filter((row) => ['迟到', '早退', '缺卡'].includes(row.status));
    const seen = new Set();
    let count = 0;
    for (const row of rows) {
      if (seen.has(row.employee_id)) continue;
      seen.add(row.employee_id);
      const employee = q.employee.get(row.employee_id);
      if (!employee || !employee.user_id) continue;
      notify(db, employee.user_id, 'attendance', '考勤异常提醒', `${date} 的考勤记录为「${row.status}」，请及时处理或提交申诉。`, '/app');
      count += 1;
    }
    return { ok: true, date, count };
  }

  function payroll(month) {
    const rows = q.salaries.all(month);
    const employees = q.activeEmployees.all();
    const list = employees.map((employee) => payrollRow(employee, month, rows.find((row) => row.employee_id === employee.id)));
    return {
      month,
      rows: list,
      summary: {
        count: list.length,
        generated: list.filter((row) => row.id).length,
        paid: list.filter((row) => row.status === '已发放').length,
        gross: round2(list.reduce((sum, row) => sum + row.gross, 0)),
        net: round2(list.reduce((sum, row) => sum + row.net, 0)),
      },
    };
  }

  function runPayroll(month) {
    const employees = q.activeEmployees.all();
    let created = 0;
    const today = todayStr();
    for (const employee of employees) {
      if (q.salaryOf.get(employee.id, month)) continue;
      const summary = attendanceSummaryOf(employee.id, month, today);
      const base = employee.base_salary;
      const post = employee.post_salary;
      const allowance = employee.allowance;
      const perf = round2(base * 0.15);
      const attendanceDeduction = round2(summary.late * 50 + summary.missing * 120);
      const daily = round2((base + post) / 21.75);
      const leaveDeduction = round2(summary.leave * daily);
      const numbers = salaryNumbers({
        base,
        post,
        perf,
        allowance,
        overtime: 0,
        attendance_deduction: attendanceDeduction,
        leave_deduction: leaveDeduction,
      });
      q.insertSalary.run(
        employee.id,
        month,
        base,
        post,
        perf,
        allowance,
        0,
        attendanceDeduction,
        leaveDeduction,
        numbers.social,
        numbers.fund,
        numbers.tax,
        numbers.gross,
        numbers.net,
        '核算中',
        null,
      );
      created += 1;
    }
    return { month, created };
  }

  function paySalary(id) {
    const record = q.salary.get(id);
    if (!record) throw errors.notFound('工资记录不存在');
    if (record.status === '已发放') throw errors.conflict('该工资条已发放');
    if (record.status !== '核算中') throw errors.conflict('请先完成核算再发放');
    const paidAt = todayStr();
    q.updateSalaryStatus.run('已发放', paidAt, id);
    const employee = q.employee.get(record.employee_id);
    if (employee && employee.user_id) {
      notify(db, employee.user_id, 'salary', '工资条已发放', `${record.month} 月工资条已发放，实发 ¥${record.net.toLocaleString('zh-CN')}。`, '/app');
    }
    return { record: { ...q.salary.get(id), status: '已发放' } };
  }

  function report(month) {
    const employees = q.activeEmployees.all();
    const byDept = {};
    const byStatus = {};
    const byLevel = {};
    for (const employee of employees) {
      byDept[employee.dept_name] = (byDept[employee.dept_name] || 0) + 1;
      byStatus[employee.status] = (byStatus[employee.status] || 0) + 1;
      const level = employee.level || '未定级';
      byLevel[level] = (byLevel[level] || 0) + 1;
    }
    const monthData = attendanceMonth({ month });
    const leaves = db
      .prepare('SELECT type, COUNT(*) AS n, SUM(days) AS days FROM leave_applies WHERE start_date LIKE ? GROUP BY type')
      .all(month + '%');
    const salaryRows = q.salaries.all(month);
    const costByDept = {};
    for (const row of salaryRows) {
      const employee = q.employee.get(row.employee_id);
      if (!employee) continue;
      const bucket = costByDept[employee.dept_name] || { deptName: employee.dept_name, gross: 0, net: 0 };
      bucket.gross = round2(bucket.gross + row.gross);
      bucket.net = round2(bucket.net + row.net);
      costByDept[employee.dept_name] = bucket;
    }
    return {
      month,
      structure: {
        total: employees.length,
        byDept: Object.entries(byDept).map(([deptName, count]) => ({ deptName, count })),
        byStatus: Object.entries(byStatus).map(([status, count]) => ({ status, count })),
        byLevel: Object.entries(byLevel).map(([level, count]) => ({ level, count })),
      },
      attendance: monthData.summary,
      leaves: {
        total: leaves.reduce((sum, row) => sum + row.n, 0),
        days: round2(leaves.reduce((sum, row) => sum + (row.days || 0), 0)),
        byType: leaves.map((row) => ({ type: row.type, typeLabel: TYPE_LABELS[row.type] || row.type, count: row.n, days: row.days || 0 })),
      },
      cost: {
        gross: round2(salaryRows.reduce((sum, row) => sum + row.gross, 0)),
        net: round2(salaryRows.reduce((sum, row) => sum + row.net, 0)),
        byDept: Object.values(costByDept),
      },
    };
  }

  function handle({ method, pathname, body, user }) {
    if (!pathname.startsWith('/api/hr/')) return null;
    requireHr(user, pathname, method);
    const payload = body || {};
    const actor = { id: user.id, name: user.name || user.username };

    const orgResult = orgAdmin.handle({ method, pathname, body: payload });
    if (orgResult) return orgResult;

    const leaveResult = leaveAdmin.handle({ method, pathname, body: payload, actor });
    if (leaveResult) return leaveResult;

    if (pathname === '/api/hr/overview' && method === 'GET') {
      return { status: 200, body: { ok: true, ...overview() } };
    }

    if (pathname === '/api/hr/employees' && method === 'GET') {
      return { status: 200, body: { ok: true, ...listEmployees(payload) } };
    }

    if (pathname === '/api/hr/employees' && method === 'POST') {
      return { status: 201, body: { ok: true, ...createEmployee(payload, actor) } };
    }

    if (pathname === '/api/hr/employees/import' && method === 'POST') {
      return { status: 200, body: { ok: true, ...importEmployees(payload, actor) } };
    }

    if (pathname === '/api/hr/employees/export' && (method === 'GET' || method === 'POST')) {
      return { status: 200, body: { ok: true, ...exportEmployees(payload) } };
    }

    if (pathname === '/api/hr/leaves' && method === 'GET') {
      return { status: 200, body: { ok: true, ...listLeaves(payload.status ? String(payload.status) : '') } };
    }

    if (pathname === '/api/hr/attendance' && method === 'GET') {
      return { status: 200, body: { ok: true, ...attendanceMonth(payload) } };
    }

    if (pathname === '/api/hr/attendance/appeals' && method === 'GET') {
      return { status: 200, body: { ok: true, ...listAppeals(payload.status) } };
    }

    const appealRoute = pathname.match(/^\/api\/hr\/attendance\/appeals\/(\d+)\/(approve|reject)$/);
    if (appealRoute && method === 'POST') {
      return { status: 200, body: { ok: true, ...decideAppeal(Number(appealRoute[1]), appealRoute[2], payload, actor) } };
    }

    if (pathname === '/api/hr/attendance/fix' && method === 'POST') {
      return { status: 200, body: { ok: true, ...fixAttendance(payload) } };
    }

    if (pathname === '/api/hr/attendance/remind' && method === 'POST') {
      return { status: 200, body: { ok: true, ...remindAttendance(payload) } };
    }

    if (pathname === '/api/hr/attendance/rules' && method === 'GET') {
      return { status: 200, body: { ok: true, rules: getRules(db) } };
    }

    if (pathname === '/api/hr/attendance/rules' && (method === 'PUT' || method === 'POST')) {
      return { status: 200, body: { ok: true, rules: updateRules(db, payload, user) } };
    }

    if (pathname === '/api/hr/payroll' && method === 'GET') {
      return { status: 200, body: { ok: true, ...payroll(monthOf(payload.month)) } };
    }

    if (pathname === '/api/hr/payroll/run' && method === 'POST') {
      return { status: 200, body: { ok: true, ...runPayroll(monthOf(payload.month)) } };
    }

    if (pathname === '/api/hr/report' && method === 'GET') {
      return { status: 200, body: { ok: true, ...report(monthOf(payload.month)) } };
    }

    let match = pathname.match(/^\/api\/hr\/employees\/(\d+)$/);
    if (match && method === 'GET') {
      return { status: 200, body: { ok: true, ...employeeDetail(Number(match[1])) } };
    }
    if (match && method === 'PATCH') {
      return { status: 200, body: { ok: true, ...patchEmployee(Number(match[1]), payload, actor) } };
    }

    match = pathname.match(/^\/api\/hr\/employees\/(\d+)\/contracts$/);
    if (match && method === 'GET') {
      return { status: 200, body: { ok: true, ...listContracts(Number(match[1])) } };
    }
    if (match && method === 'POST') {
      return { status: 201, body: { ok: true, ...addContract(Number(match[1]), payload, actor) } };
    }

    match = pathname.match(/^\/api\/hr\/employees\/(\d+)\/changes$/);
    if (match && method === 'GET') {
      return { status: 200, body: { ok: true, ...listChanges(Number(match[1])) } };
    }

    match = pathname.match(/^\/api\/hr\/employees\/(\d+)\/salary-standard$/);
    if (match && method === 'GET') {
      return { status: 200, body: { ok: true, ...salaryStandardOf(Number(match[1])) } };
    }

    if (pathname === '/api/hr/salary-adjustments' && method === 'GET') {
      return { status: 200, body: { ok: true, ...listSalaryAdjustments(payload.limit || 50) } };
    }

    match = pathname.match(/^\/api\/hr\/employees\/(\d+)\/salary-adjustments$/);
    if (match && method === 'POST') {
      return { status: 201, body: { ok: true, ...adjustSalary(Number(match[1]), payload, actor) } };
    }

    match = pathname.match(/^\/api\/hr\/employees\/(\d+)\/transfer$/);
    if (match && method === 'POST') {
      return { status: 200, body: { ok: true, ...transferEmployee(Number(match[1]), payload, actor) } };
    }

    match = pathname.match(/^\/api\/hr\/employees\/(\d+)\/terminate$/);
    if (match && method === 'POST') {
      return { status: 200, body: { ok: true, ...terminate(Number(match[1]), payload, actor) } };
    }

    match = pathname.match(/^\/api\/hr\/leaves\/([^/]+)\/(approve|reject)$/);
    if (match && method === 'POST') {
      const result = decideLeave(decodeURIComponent(match[1]), match[2], { ...payload, userId: user.id });
      return { status: 200, body: { ok: true, ...result } };
    }

    match = pathname.match(/^\/api\/hr\/payroll\/(\d+)\/pay$/);
    if (match && method === 'POST') {
      return { status: 200, body: { ok: true, ...paySalary(Number(match[1])) } };
    }

    throw errors.notFound('接口不存在');
  }

  return { handle };
}

module.exports = {
  createHrApi,
  // 供 talent 域复用：新增员工、异动留痕与通用校验
  normalizeNewEmployee,
  persistNewEmployee,
  withTransaction,
  recordChange,
  textOf,
  dateOf,
  phoneOf,
  emailOf,
  levelOf,
  moneyOf,
  contractView,
  CONTRACT_TYPES,
  EMP_STATUS,
};
