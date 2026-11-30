'use strict';

/**
 * 选人与育人（P0）
 * - 招聘：需求 → 候选人 → 面试 → Offer → 待入职
 * - 试用期：30/60/90 天评估与转正决策
 * - 合同：模板渲染、续签、到期任务
 * - 任务中心：合同到期 / 试用期 / 入职办理统一落 hr_tasks（dedupe_key 幂等）
 */

const { errors } = require('./errors');
const {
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
} = require('./hr');
const { todayStr, addDays, notify } = require('./employee');

const STAGES = ['新简历', '初筛', '面试', 'Offer', '已入职', '已淘汰'];
  const REJECT_KEEP_DAYS = 2;
const REQ_STATUS = ['招聘中', '已暂停', '已关闭'];
const OFFER_STATUS = ['待审批', '已批准', '已发送', '已接受', '已拒绝', '已过期', '已入职'];
const INTERVIEW_RESULTS = ['待面试', '通过', '不通过', '已取消'];
const PROBATION_STATUS = ['待自评', '待上级', '待HR', '已完成'];
const RECOMMENDATIONS = ['通过', '延长', '不通过'];
const PRIORITIES = ['高', '中', '低'];
const CHECKLIST_DEFAULT = [
  { key: 'idcard', label: '身份证原件及复印件', done: false },
  { key: 'diploma', label: '学历 / 学位证明', done: false },
  { key: 'resign', label: '原单位离职证明', done: false },
  { key: 'bank', label: '银行卡信息', done: false },
  { key: 'photo', label: '一寸照片 2 张', done: false },
];

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function nowMs() {
  return Date.now();
}

function jsonParse(text, fallback) {
  if (!text) return fallback;
  try {
    return JSON.parse(text);
  } catch {
    return fallback;
  }
}

function dateStr(value, field, label, { required = false } = {}) {
  const text = String(value == null ? '' : value).trim();
  if (!text) {
    if (required) throw errors.badRequest(`请选择${label}`, { field });
    return null;
  }
  if (!DATE_RE.test(text)) throw errors.badRequest(`${label}格式应为 YYYY-MM-DD`, { field });
  const d = new Date(`${text}T00:00:00`);
  if (Number.isNaN(d.getTime())) throw errors.badRequest(`${label}不合法`, { field });
  return text;
}

function addDaysText(base, days) {
  const d = new Date(`${base}T00:00:00`);
  d.setDate(d.getDate() + Number(days || 0));
  return d.toISOString().slice(0, 10);
}

function daysBetween(from, to) {
  const a = new Date(`${from}T00:00:00`).getTime();
  const b = new Date(`${to}T00:00:00`).getTime();
  return Math.round((b - a) / 86400000);
}

function deptNameOfSafe(db, deptId, fallback) {
  return fallback || db.prepare('SELECT name FROM departments WHERE id = ?').get(String(deptId))?.name || '未分配';
}

function createTalentApi({ db, config, clock, logger } = {}) {
  const today = () => todayStr();

  /* ---------- 角色与范围 ---------- */
  function actorOf(user) {
    return { id: user.id, name: user.name || user.username || '系统' };
  }

  function meOf(user) {
    return (
      db.prepare('SELECT * FROM employees WHERE user_id = ?').get(user.id) ||
      db.prepare('SELECT * FROM employees WHERE id = ?').get(Number(user.employeeId || 0)) ||
      null
    );
  }

  function isHr(user) {
    return ['HR', 'ADMIN'].includes(user.role);
  }

  function isGm(user) {
    return user.role === 'GM';
  }

  function requireRole(user, roles) {
    if (!roles.includes(user.role)) throw errors.forbidden('没有权限执行该操作');
  }

  function canSeeAll(user) {
    return isHr(user) || isGm(user);
  }

  /** 部门编制占用：在职/试用/待离职 + 在招未招满人数（含子部门） */
  function establishmentOf(deptId) {
    const dept = db.prepare('SELECT id, name, plan_headcount FROM departments WHERE id = ?').get(String(deptId));
    if (!dept) throw errors.badRequest('用人部门不存在', { field: 'deptId' });
    const tree = deptTreeIds(dept.id);
    const ph = tree.map(() => '?').join(', ');
    const active = Number(
      db
        .prepare(`SELECT COUNT(*) AS n FROM employees WHERE dept_id IN (${ph}) AND status IN ('在职','试用','待离职')`)
        .get(...tree)?.n || 0
    );
    const open = Number(
      db
        .prepare(
          `SELECT COALESCE(SUM(CASE WHEN headcount > filled THEN headcount - filled ELSE 0 END), 0) AS n
             FROM recruitment_requisitions
            WHERE dept_id IN (${ph}) AND status IN ('招聘中','已暂停')`
        )
        .get(...tree)?.n || 0
    );
    const plan = Number(dept.plan_headcount) || 0;
    return {
      deptId: String(dept.id),
      deptName: dept.name,
      plan,
      active,
      open,
      occupied: active + open,
      available: plan > 0 ? plan - active - open : null,
    };
  }

  function establishmentList() {
    return db
      .prepare('SELECT id FROM departments WHERE status IS NULL OR status <> ? ORDER BY sort, id')
      .all('停用')
      .map((row) => establishmentOf(row.id));
  }

  /** 部门及其所有子部门，用于研发部经理查看前端/后端/测试组的招聘 */
  function deptTreeIds(rootId) {
    const rows = db.prepare('SELECT id, parent_id FROM departments').all();
    const out = new Set([String(rootId)]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const row of rows) {
        if (row.parent_id !== null && out.has(String(row.parent_id)) && !out.has(String(row.id))) {
          out.add(String(row.id));
          changed = true;
        }
      }
    }
    return [...out];
  }

  /**
   * 招聘可见范围：null = 全公司；数组 = 指定部门（含子部门）。
   * 人事/运维/总经理看全公司；部门经理（含财务）只看本部门树。
   */
  function recruitScope(user) {
    if (canSeeAll(user)) return null;
    if (user.role === 'MANAGER' || user.role === 'FINANCE') {
      const me = meOf(user);
      return me ? deptTreeIds(me.dept_id) : ['-1'];
    }
    return [];
  }

  function pushScope(where, params, scope, column) {
    if (scope === null) return;
    if (!scope.length) {
      where.push('1 = 0');
      return;
    }
    where.push(`${column} IN (${scope.map(() => '?').join(', ')})`);
    params.push(...scope);
  }

  function managerScope(user) {
    const me = meOf(user);
    if (!me) return [];
    return db
      .prepare('SELECT id FROM employees WHERE manager_id = ? AND status IN (?, ?, ?)')
      .all(me.id, '在职', '试用', '待离职')
      .map((row) => Number(row.id));
  }

  function assertManagerOwns(user, employeeId) {
    const me = meOf(user);
    if (!me) throw errors.forbidden('当前账号未绑定员工档案');
    const row = db.prepare('SELECT manager_id FROM employees WHERE id = ?').get(employeeId);
    if (!row || Number(row.manager_id) !== Number(me.id)) throw errors.forbidden('只能评价直属下级');
    return me;
  }

  /* ---------- 序列化 ---------- */
  function reqView(row) {
    if (!row) return null;
    return {
      id: row.id,
      reqNo: row.req_no,
      title: row.title,
      deptId: row.dept_id,
      deptName: row.dept_name,
      headcount: row.headcount,
      filled: row.filled,
      openCount: Math.max(0, row.headcount - row.filled),
      salaryMin: row.salary_min,
      salaryMax: row.salary_max,
      priority: row.priority,
      status: row.status,
      reason: row.reason,
      overPlan: !!row.over_plan,
      overrideReason: row.override_reason || '',
      ownerId: row.owner_id,
      createdAt: row.created_at,
      closedAt: row.closed_at,
      candidateCount: Number(
        db.prepare('SELECT COUNT(*) AS n FROM candidates WHERE req_id = ? AND stage <> ?').get(row.id, '已淘汰')?.n || 0
      ),
    };
  }

  function candidateView(row) {
    if (!row) return null;
    const req = db.prepare('SELECT req_no, title, dept_id, dept_name FROM recruitment_requisitions WHERE id = ?').get(row.req_id);
    return {
      id: row.id,
      reqId: row.req_id,
      reqNo: req?.req_no || '',
      reqTitle: req?.title || '',
      deptId: req?.dept_id || '',
      deptName: req?.dept_name || '',
      name: row.name,
      phone: row.phone,
      email: row.email,
      source: row.source,
      expYears: row.exp_years,
      currentCompany: row.current_company,
      expectedSalary: row.expected_salary,
      stage: row.stage,
      rating: row.rating,
      note: row.note,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      interviewCount: Number(
        db.prepare('SELECT COUNT(*) AS n FROM candidate_interviews WHERE candidate_id = ?').get(row.id)?.n || 0
      ),
      passedInterview: !!db
        .prepare("SELECT 1 FROM candidate_interviews WHERE candidate_id = ? AND result = '通过' LIMIT 1")
        .get(row.id),
      offer: offerView(db.prepare('SELECT * FROM offers WHERE candidate_id = ?').get(row.id), false),
    };
  }

  function interviewView(row) {
    return {
      id: row.id,
      candidateId: row.candidate_id,
      round: row.round,
      scheduledAt: row.scheduled_at,
      interviewerIds: jsonParse(row.interviewer_ids, []),
      mode: row.mode,
      location: row.location,
      result: row.result,
      score: row.score,
      feedback: row.feedback,
    };
  }

  function offerView(row, withCandidate = true) {
    if (!row) return null;
    const candidate = withCandidate ? db.prepare('SELECT * FROM candidates WHERE id = ?').get(row.candidate_id) : null;
    return {
      id: row.id,
      candidateId: row.candidate_id,
      candidateName: candidate?.name || '',
      reqId: row.req_id,
      position: row.position,
      level: row.level,
      salary: row.salary,
      plannedDate: row.planned_date,
      expiresAt: row.expires_at,
      status: row.status,
      approverId: row.approver_id,
      approvedAt: row.approved_at,
      remark: row.remark,
      createdAt: row.created_at,
      onboarding: onboardingView(
        db.prepare('SELECT * FROM hire_onboardings WHERE offer_id = ?').get(row.id)
      ),
    };
  }

  function onboardingView(row) {
    if (!row) return null;
    const candidate = db.prepare('SELECT * FROM candidates WHERE id = ?').get(row.candidate_id);
    const offer = db.prepare('SELECT * FROM offers WHERE id = ?').get(row.offer_id);
    const req = offer
      ? db.prepare('SELECT * FROM recruitment_requisitions WHERE id = ?').get(offer.req_id)
      : null;
    const checklist = jsonParse(row.checklist, []);
    return {
      id: row.id,
      offerId: row.offer_id,
      candidateId: row.candidate_id,
      employeeId: row.employee_id,
      name: candidate?.name || '',
      phone: candidate?.phone || '',
      email: candidate?.email || '',
      position: offer?.position || '',
      salary: offer?.salary || 0,
      deptId: req?.dept_id || '',
      deptName: req?.dept_name || '',
      reqTitle: req?.title || '',
      plannedDate: row.planned_date,
      status: row.status,
      checklist,
      checked: checklist.filter((x) => x.done).length,
      total: checklist.length,
      ownerId: row.owner_id,
      onboardedAt: row.onboarded_at,
    };
  }

  function probationView(row) {
    if (!row) return null;
    return {
      id: row.id,
      employeeId: row.employee_id,
      stage: row.stage,
      dueDate: row.due_date,
      selfSummary: row.self_summary,
      managerSummary: row.manager_summary,
      score: row.score,
      recommendation: row.recommendation,
      status: row.status,
      reviewerId: row.reviewer_id,
      submittedAt: row.submitted_at,
      decidedAt: row.decided_at,
    };
  }

  function taskView(row) {
    return {
      id: row.id,
      type: row.type,
      refType: row.ref_type,
      refId: row.ref_id,
      title: row.title,
      detail: row.detail,
      dueDate: row.due_date,
      assigneeRole: row.assignee_role,
      assigneeId: row.assignee_id,
      assigneeName: row.assignee_name || '',
      status: row.status,
      createdAt: row.created_at,
      doneAt: row.done_at,
      overdue: row.status === '待处理' && row.due_date && row.due_date < today(),
    };
  }

  /* ---------- 任务中心（幂等） ---------- */
  function insertTask(t) {
    try {
      const info = db.prepare(
        `INSERT OR IGNORE INTO hr_tasks
          (type, ref_type, ref_id, title, detail, due_date, assignee_role, assignee_id, status, dedupe_key, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, '待处理', ?, ?)`
      ).run(
        t.type,
        t.refType,
        t.refId == null ? null : t.refId,
        t.title,
        t.detail || null,
        t.dueDate || null,
        t.assigneeRole || 'HR',
        t.assigneeId == null ? null : t.assigneeId,
        t.dedupeKey,
        nowMs()
      );
      if (info.changes && t.assigneeId) {
        const owner = db.prepare('SELECT user_id FROM employees WHERE id = ?').get(t.assigneeId);
        if (owner && owner.user_id) {
          notify(db, owner.user_id, 'task', '新待办：' + t.title, t.detail || '', '/app?page=onboarding');
        }
      }
    } catch (err) {
      if (logger) logger.warn?.('[talent] task insert failed', err.message);
    }
  }

  function closeTask(dedupeKey) {
    db.prepare("UPDATE hr_tasks SET status = '已完成', done_at = ? WHERE dedupe_key = ? AND status = '待处理'").run(
      nowMs(),
      dedupeKey
    );
  }

  function ensureProbationData() {
    const rows = db
      .prepare("SELECT id, name, hire_date, manager_id, dept_id, position FROM employees WHERE status = '试用' AND hire_date IS NOT NULL")
      .all();
    const insert = db.prepare(
      `INSERT OR IGNORE INTO probation_reviews
        (employee_id, stage, due_date, status, created_at)
       VALUES (?, ?, ?, '待自评', ?)`
    );
    for (const emp of rows) {
      for (const stage of [30, 60, 90]) {
        insert.run(emp.id, stage, addDaysText(emp.hire_date, stage), nowMs());
      }
    }
    // 评估到期前 7 天生成任务
    const reviews = db
      .prepare(
        `SELECT r.*, e.name, e.manager_id, e.dept_id, e.position
           FROM probation_reviews r JOIN employees e ON e.id = r.employee_id
          WHERE r.status <> '已完成' AND e.status = '试用'`
      )
      .all();
    for (const r of reviews) {
      if (daysBetween(today(), r.due_date) > 7) continue;
      const managerUserId = r.manager_id
        ? db.prepare('SELECT user_id FROM employees WHERE id = ?').get(r.manager_id)?.user_id
        : null;
      insertTask({
        type: 'probation',
        refType: 'probation_review',
        refId: r.id,
        title: `试用期 ${r.stage} 天评估：${r.name}`,
        detail: `${r.position || ''} · 截止 ${r.due_date}`,
        dueDate: r.due_date,
        assigneeRole: managerUserId ? 'MANAGER' : 'HR',
        assigneeId: managerUserId ? r.manager_id : null,
        dedupeKey: `probation:${r.id}`,
      });
    }
  }

  function ensureContractTasks() {
    db.prepare(
      "UPDATE employee_contracts SET status = '已到期' WHERE status = '生效中' AND end_date IS NOT NULL AND end_date < ?"
    ).run(today());
    const rows = db
      .prepare(
        `SELECT c.*, e.name, e.dept_name FROM employee_contracts c
           JOIN employees e ON e.id = c.employee_id
          WHERE c.status = '生效中' AND c.end_date IS NOT NULL
            AND e.status IN ('在职','试用','待离职')`
      )
      .all();
    for (const c of rows) {
      for (const offset of [30, 15, 7]) {
        const windowStart = addDaysText(c.end_date, -offset);
        if (daysBetween(today(), windowStart) > 30) continue;
        insertTask({
          type: 'contract',
          refType: 'contract',
          refId: c.id,
          title: `合同到期提醒（${offset} 天）：${c.name}`,
          detail: `${c.contract_no} · 到期 ${c.end_date}`,
          dueDate: windowStart,
          assigneeRole: 'HR',
          dedupeKey: `contract:${c.id}:${offset}`,
        });
      }
    }
  }

  function ensureOnboardingTasks() {
    const rows = db
      .prepare(
        `SELECT o.*, c.name, c.phone, r.title AS req_title
           FROM hire_onboardings o
           JOIN candidates c ON c.id = o.candidate_id
           LEFT JOIN offers f ON f.id = o.offer_id
           LEFT JOIN recruitment_requisitions r ON r.id = f.req_id
          WHERE o.status = '待入职'`
      )
      .all();
    for (const o of rows) {
      if (o.planned_date && daysBetween(today(), o.planned_date) > 30) continue;
      insertTask({
        type: 'onboarding',
        refType: 'onboarding',
        refId: o.id,
        title: `入职办理：${o.name}`,
        detail: `${o.req_title || ''} · 计划 ${o.planned_date || '待定'}`,
        dueDate: o.planned_date,
        assigneeRole: 'HR',
        dedupeKey: `onboarding:${o.id}`,
      });
    }
  }

  function ensureAllTasks() {
    try {
      ensureProbationData();
      ensureContractTasks();
      ensureOnboardingTasks();
    } catch (err) {
      if (logger) logger.error?.('[talent] ensure tasks failed', err.message);
    }
  }

  /* ---------- 招聘：需求 ---------- */
  function nextReqNo() {
    const year = today().slice(0, 4);
    const prefix = `REQ-${year}-`;
    const row = db
      .prepare("SELECT req_no FROM recruitment_requisitions WHERE req_no LIKE ? ORDER BY req_no DESC LIMIT 1")
      .get(`${prefix}%`);
    let n = row ? Number(String(row.req_no).slice(prefix.length)) + 1 : 1;
    let no = `${prefix}${String(n).padStart(3, '0')}`;
    while (db.prepare('SELECT 1 FROM recruitment_requisitions WHERE req_no = ?').get(no)) {
      n += 1;
      no = `${prefix}${String(n).padStart(3, '0')}`;
    }
    return no;
  }

  function listRequisitions(user, body) {
    requireRole(user, ['HR', 'ADMIN', 'GM', 'MANAGER', 'FINANCE']);
    const params = [];
    let sql = 'SELECT * FROM recruitment_requisitions';
    const where = [];
    if (body.status && REQ_STATUS.includes(body.status)) {
      where.push('status = ?');
      params.push(body.status);
    }
    pushScope(where, params, recruitScope(user), 'dept_id');
    if (body.deptId) {
      where.push('dept_id = ?');
      params.push(String(body.deptId));
    }
    if (where.length) sql += ` WHERE ${where.join(' AND ')}`;
    sql += ' ORDER BY id DESC';
    return db.prepare(sql).all(...params).map(reqView);
  }

  function createRequisition(user, body) {
    requireRole(user, ['HR', 'ADMIN']);
    const title = textOf(body, 'title', '招聘岗位', { required: true, max: 40 });
    const deptId = String(body.deptId || '').trim();
    const deptName = deptNameOfSafe(db, deptId, String(body.deptName || '').trim());
    if (!deptId) throw errors.badRequest('请选择用人部门', { field: 'deptId' });
    const headcount = Math.max(1, Math.min(99, Number(body.headcount) || 1));
    const salaryMin = moneyOf(body.salaryMin, 'salaryMin', '薪资下限');
    const salaryMax = moneyOf(body.salaryMax, 'salaryMax', '薪资上限');
    if (salaryMax && salaryMin && salaryMax < salaryMin) throw errors.badRequest('薪资上限不能低于下限');
    const priority = PRIORITIES.includes(body.priority) ? body.priority : '中';
    const reason = textOf(body, 'reason', '招聘原因', { max: 200 });
    const est = establishmentOf(deptId);
    let overPlan = 0;
    let overrideReason = null;
    if (est.plan > 0 && est.occupied + headcount > est.plan) {
      if (!body.override) {
        throw errors.conflict(
          `编制不足：${est.deptName} 编制 ${est.plan} 人，已占 ${est.occupied} 人（在职 ${est.active} + 在招 ${est.open}），仅余 ${Math.max(0, est.available)} 人，本次需 ${headcount} 人。如确需超编，请填写超编原因后再次提交。`,
          { field: 'headcount', plan: est.plan, occupied: est.occupied, available: Math.max(0, est.available), needOverride: true }
        );
      }
      overrideReason = textOf(body, 'overrideReason', '超编原因', { required: true, min: 4, max: 120 });
      overPlan = 1;
    }
    const info = db
      .prepare(
        `INSERT INTO recruitment_requisitions
          (req_no, title, dept_id, dept_name, headcount, filled, salary_min, salary_max, priority, status, reason, over_plan, override_reason, owner_id, created_at)
         VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, '招聘中', ?, ?, ?, ?, ?)`
      )
      .run(nextReqNo(), title, deptId, deptName, headcount, salaryMin, salaryMax, priority, reason, overPlan, overrideReason, user.id, nowMs());
    return reqView(db.prepare('SELECT * FROM recruitment_requisitions WHERE id = ?').get(Number(info.lastInsertRowid)));
  }

  function updateRequisition(user, id, body) {
    requireRole(user, ['HR', 'ADMIN']);
    const req = db.prepare('SELECT * FROM recruitment_requisitions WHERE id = ?').get(id);
    if (!req) throw errors.notFound('招聘需求不存在');
    const status = body.status;
    if (!REQ_STATUS.includes(status)) throw errors.badRequest('需求状态不合法');
    if (req.status === '已关闭' && status !== '已关闭') throw errors.badRequest('已关闭的需求不能重新开启');
    db.prepare('UPDATE recruitment_requisitions SET status = ?, closed_at = ? WHERE id = ?').run(
      status,
      status === '已关闭' ? nowMs() : null,
      id
    );
    return reqView(db.prepare('SELECT * FROM recruitment_requisitions WHERE id = ?').get(id));
  }

  /* ---------- 招聘：候选人 / 面试 ---------- */
  function listCandidates(user, body) {
    requireRole(user, ['HR', 'ADMIN', 'GM', 'MANAGER', 'FINANCE']);
    const where = [];
    const params = [];
    if (body.reqId) {
      where.push('c.req_id = ?');
      params.push(Number(body.reqId));
    }
    if (body.stage && STAGES.includes(body.stage)) {
      where.push('c.stage = ?');
      params.push(body.stage);
    }
    pushScope(where, params, recruitScope(user), 'r.dept_id');
    // 已淘汰候选人只保留 2 天，过期记录不再出现在看板/列表
    where.push("(c.stage <> '已淘汰' OR c.updated_at >= ?)");
    params.push(Date.now() - REJECT_KEEP_DAYS * 86400000);
    let sql = `SELECT c.* FROM candidates c JOIN recruitment_requisitions r ON r.id = c.req_id`;
    if (where.length) sql += ` WHERE ${where.join(' AND ')}`;
    sql += ' ORDER BY c.id DESC';
    return db.prepare(sql).all(...params).map(candidateView);
  }

  function createCandidate(user, body) {
    requireRole(user, ['HR', 'ADMIN']);
    const reqId = Number(body.reqId);
    const req = db.prepare('SELECT * FROM recruitment_requisitions WHERE id = ?').get(reqId);
    if (!req) throw errors.badRequest('请选择有效的招聘需求', { field: 'reqId' });
    if (req.status === '已关闭') throw errors.badRequest('该需求已关闭，不能新增候选人');
    const name = textOf(body, 'name', '候选人姓名', { required: true, min: 2, max: 20 });
    const phone = phoneOf(body.phone, 'phone', { required: true });
    const email = emailOf(body.email);
    if (db.prepare('SELECT 1 FROM candidates WHERE req_id = ? AND phone = ?').get(reqId, phone)) {
      throw errors.conflict('该需求下已存在相同手机号的候选人', { field: 'phone' });
    }
    const source = textOf(body, 'source', '来源', { max: 20 }) || '内推';
    const expYears = Math.max(0, Math.min(50, Number(body.expYears) || 0));
    const expectedSalary = moneyOf(body.expectedSalary, 'expectedSalary', '期望薪资');
    const info = db
      .prepare(
        `INSERT INTO candidates
          (req_id, name, phone, email, source, exp_years, current_company, expected_salary, stage, rating, note, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, '新简历', ?, ?, ?, ?)`
      )
      .run(
        reqId,
        name,
        phone,
        email,
        source,
        expYears,
        textOf(body, 'currentCompany', '当前公司', { max: 40 }),
        expectedSalary,
        textOf(body, 'rating', '评级', { max: 4 }),
        textOf(body, 'note', '备注', { max: 300 }),
        nowMs(),
        nowMs()
      );
    return candidateView(db.prepare('SELECT * FROM candidates WHERE id = ?').get(Number(info.lastInsertRowid)));
  }

  function benefitView(row) {
    if (!row) return null;
    return {
      id: row.id,
      name: row.name,
      category: row.category,
      scope: row.scope,
      deptId: row.dept_id,
      deptName: row.dept_id ? deptNameOfSafe(row.dept_id) : '全公司',
      amount: row.amount,
      cycle: row.cycle,
      description: row.description || '',
      status: row.status,
      enrolled: row.enrolled || 0,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  function listBenefits(user) {
    const canManage = ['HR', 'ADMIN'].includes(user.role);
    const me = meOf(user);
    const rows = db
      .prepare(
        `SELECT p.*, (SELECT COUNT(*) FROM benefit_enrollments e WHERE e.plan_id = p.id AND e.status = '已加入') AS enrolled
         FROM benefit_plans p ORDER BY p.id DESC`
      )
      .all()
      .map(benefitView);
    if (canManage) {
      const people = db
        .prepare("SELECT COUNT(*) AS n FROM employees WHERE status IN ('在职','试用')")
        .get().n;
      return { list: rows, canManage: true, people };
    }
    const deptId = me ? String(me.dept_id || '') : '';
    const mine = new Map(
      db
        .prepare('SELECT plan_id, status FROM benefit_enrollments WHERE employee_id = ?')
        .all(me ? me.id : -1)
        .map((r) => [r.plan_id, r.status])
    );
    const list = rows
      .filter((p) => p.status === '启用' && (p.scope === '全员' || !p.deptId || p.deptId === deptId))
      .map((p) => ({ ...p, enrolled: undefined, myStatus: mine.get(p.id) || '未加入' }));
    return { list, canManage: false, people: 0 };
  }

  function saveBenefitPlan(user, body, id) {
    requireRole(user, ['HR', 'ADMIN']);
    const name = textOf(body, 'name', '福利名称', { required: true, max: 40 });
    const category = textOf(body, 'category', '福利类型', { required: true, max: 20 });
    const scope = body.scope === '部门' ? '部门' : '全员';
    const deptId = scope === '部门' ? String(body.deptId || '').trim() : null;
    if (scope === '部门' && !deptId) throw errors.badRequest('请选择适用部门');
    const cycle = ['月度', '年度', '一次性'].includes(body.cycle) ? body.cycle : '月度';
    const amount = moneyOf(body.amount, 'amount', '金额');
    const status = ['启用', '停用'].includes(body.status) ? body.status : '启用';
    if (id) {
      const row = db.prepare('SELECT * FROM benefit_plans WHERE id = ?').get(id);
      if (!row) throw errors.notFound('福利计划不存在');
      db.prepare(
        `UPDATE benefit_plans SET name=?, category=?, scope=?, dept_id=?, amount=?, cycle=?, description=?, status=?, updated_at=? WHERE id=?`
      ).run(name, category, scope, deptId, amount, cycle, textOf(body, 'description', '说明', { max: 300 }), status, nowMs(), id);
      return benefitView(db.prepare('SELECT * FROM benefit_plans WHERE id = ?').get(id));
    }
    const info = db
      .prepare(
        `INSERT INTO benefit_plans (name, category, scope, dept_id, amount, cycle, description, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(name, category, scope, deptId, amount, cycle, textOf(body, 'description', '说明', { max: 300 }), status, nowMs(), nowMs());
    return benefitView(db.prepare('SELECT * FROM benefit_plans WHERE id = ?').get(Number(info.lastInsertRowid)));
  }

  function enrollBenefit(user, planId, body) {
    requireRole(user, ['HR', 'ADMIN']);
    const plan = db.prepare('SELECT * FROM benefit_plans WHERE id = ?').get(planId);
    if (!plan) throw errors.notFound('福利计划不存在');
    if (plan.status !== '启用') throw errors.badRequest('该福利已停用');
    let ids = [];
    if (body.deptId) {
      const scope = deptTreeIds(String(body.deptId));
      if (!scope.length) throw errors.badRequest('部门不存在');
      const marks = scope.map(() => '?').join(',');
      ids = db
        .prepare(`SELECT id FROM employees WHERE dept_id IN (${marks}) AND status IN ('在职','试用')`)
        .all(...scope)
        .map((x) => x.id);
    } else if (Array.isArray(body.employeeIds)) {
      ids = body.employeeIds.map(Number).filter((x) => x > 0);
    }
    if (!ids.length) throw errors.badRequest('请选择参保员工或部门');
    const eff = dateStr(body.effectiveDate, 'effectiveDate', '生效日期');
    const info = db.prepare(
      `INSERT INTO benefit_enrollments (plan_id, employee_id, status, effective_date, created_at, updated_at)
       VALUES (?, ?, '已加入', ?, ?, ?)
       ON CONFLICT(plan_id, employee_id) DO UPDATE SET status='已加入', effective_date=excluded.effective_date, updated_at=excluded.updated_at`
    );
    let count = 0;
    withTransaction(db, () => {
      for (const employeeId of [...new Set(ids)]) {
        const emp = db.prepare("SELECT id FROM employees WHERE id = ? AND status IN ('在职','试用')").get(employeeId);
        if (!emp) continue;
        info.run(planId, employeeId, eff, nowMs(), nowMs());
        count += 1;
      }
    });
    return { planId, count };
  }

  function benefitRoster(user, planId) {
    requireRole(user, ['HR', 'ADMIN']);
    const plan = db.prepare('SELECT * FROM benefit_plans WHERE id = ?').get(planId);
    if (!plan) throw errors.notFound('福利计划不存在');
    const list = db
      .prepare(
        `SELECT e.*, emp.name, emp.emp_no, emp.dept_name, emp.position
         FROM benefit_enrollments e JOIN employees emp ON emp.id = e.employee_id
         WHERE e.plan_id = ? ORDER BY e.id DESC`
      )
      .all(planId)
      .map((r) => ({
        id: r.id,
        employeeId: r.employee_id,
        name: r.name,
        empNo: r.emp_no,
        deptName: r.dept_name,
        position: r.position,
        status: r.status,
        effectiveDate: r.effective_date,
        note: r.note || '',
      }));
    return { plan: benefitView(plan), list };
  }

  function exitBenefit(user, enrollmentId) {
    const row = db
      .prepare('SELECT e.*, p.name FROM benefit_enrollments e JOIN benefit_plans p ON p.id = e.plan_id WHERE e.id = ?')
      .get(enrollmentId);
    if (!row) throw errors.notFound('参保记录不存在');
    if (!['HR', 'ADMIN'].includes(user.role)) {
      const me = meOf(user);
      if (!me || Number(me.id) !== Number(row.employee_id)) throw errors.forbidden('只能退出本人的福利');
    }
    db.prepare("UPDATE benefit_enrollments SET status = '已退出', updated_at = ? WHERE id = ?").run(nowMs(), enrollmentId);
    return { ok: true };
  }

  function poolView(row) {
    if (!row) return null;
    return {
      id: row.id,
      name: row.name,
      phone: row.phone,
      email: row.email || '',
      position: row.position || '',
      expYears: row.exp_years || 0,
      currentCompany: row.current_company || '',
      expectedSalary: row.expected_salary,
      source: row.source || '',
      skills: row.skills || '',
      note: row.note || '',
      status: row.status,
      lastContactAt: row.last_contact_at,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  function recruitmentReport(user) {
    requireRole(user, ['HR', 'ADMIN', 'GM', 'MANAGER', 'FINANCE']);
    const where = [];
    const params = [];
    pushScope(where, params, recruitScope(user), 'r.dept_id');
    let sql = 'SELECT r.* FROM recruitment_requisitions r';
    if (where.length) sql += ` WHERE ${where.join(' AND ')}`;
    sql += ' ORDER BY r.id DESC';
    const reqs = db.prepare(sql).all(...params);
    const rows = reqs.map((r) => {
      const cand = db.prepare("SELECT COUNT(*) AS n FROM candidates WHERE req_id = ? AND stage <> '已淘汰'").get(r.id).n;
      const rejected = db.prepare("SELECT COUNT(*) AS n FROM candidates WHERE req_id = ? AND stage = '已淘汰'").get(r.id).n;
      const interviews = db
        .prepare('SELECT COUNT(*) AS n FROM candidate_interviews i JOIN candidates c ON c.id = i.candidate_id WHERE c.req_id = ?')
        .get(r.id).n;
      const passed = db
        .prepare("SELECT COUNT(*) AS n FROM candidate_interviews i JOIN candidates c ON c.id = i.candidate_id WHERE c.req_id = ? AND i.result = '通过'")
        .get(r.id).n;
      const offers = db.prepare('SELECT COUNT(*) AS n FROM offers WHERE req_id = ?').get(r.id).n;
      const accepted = db.prepare("SELECT COUNT(*) AS n FROM offers WHERE req_id = ? AND status IN ('已接受','已入职')").get(r.id).n;
      const hired = db
        .prepare("SELECT COUNT(*) AS n FROM candidates WHERE req_id = ? AND stage = '已入职'")
        .get(r.id).n;
      const avgDays = db
        .prepare(
          `SELECT AVG(julianday(o.onboarded_at) - julianday(datetime(r.created_at/1000,'unixepoch'))) AS d
           FROM hire_onboardings o
           JOIN offers f ON f.id = o.offer_id
           JOIN recruitment_requisitions r ON r.id = f.req_id
           WHERE f.req_id = ? AND o.status = '已入职' AND o.onboarded_at IS NOT NULL`
        )
        .get(r.id).d;
      return {
        id: r.id,
        reqNo: r.req_no,
        title: r.title,
        deptName: r.dept_name,
        status: r.status,
        headcount: r.headcount,
        filled: r.filled,
        candidates: cand,
        rejected,
        interviews,
        passed,
        offers,
        accepted,
        hired,
        interviewRate: cand ? Math.round((interviews / cand) * 100) : 0,
        offerRate: interviews ? Math.round((offers / interviews) * 100) : 0,
        acceptRate: offers ? Math.round((accepted / offers) * 100) : 0,
        hireRate: cand ? Math.round((hired / cand) * 100) : 0,
        avgDays: avgDays == null ? null : Math.round(avgDays * 10) / 10,
      };
    });
    const sum = rows.reduce(
      (a, x) => {
        a.candidates += x.candidates;
        a.interviews += x.interviews;
        a.offers += x.offers;
        a.accepted += x.accepted;
        a.hired += x.hired;
        a.rejected += x.rejected;
        return a;
      },
      { candidates: 0, interviews: 0, offers: 0, accepted: 0, hired: 0, rejected: 0 }
    );
    return {
      rows,
      summary: {
        ...sum,
        openRequisitions: rows.filter((x) => x.status === '招聘中').length,
        interviewRate: sum.candidates ? Math.round((sum.interviews / sum.candidates) * 100) : 0,
        offerRate: sum.interviews ? Math.round((sum.offers / sum.interviews) * 100) : 0,
        acceptRate: sum.offers ? Math.round((sum.accepted / sum.offers) * 100) : 0,
        hireRate: sum.candidates ? Math.round((sum.hired / sum.candidates) * 100) : 0,
      },
    };
  }

  function listTalentPool(user, body) {
    requireRole(user, ['HR', 'ADMIN']);
    const where = [];
    const params = [];
    const q = String(body.q || '').trim();
    if (q) {
      where.push('(name LIKE ? OR phone LIKE ? OR position LIKE ? OR skills LIKE ?)');
      const like = `%${q}%`;
      params.push(like, like, like, like);
    }
    if (body.status && ['可用', '已推荐', '已入职', '暂不联系'].includes(body.status)) {
      where.push('status = ?');
      params.push(body.status);
    }
    let sql = 'SELECT * FROM talent_pool';
    if (where.length) sql += ` WHERE ${where.join(' AND ')}`;
    sql += ' ORDER BY updated_at DESC, id DESC LIMIT 300';
    return db.prepare(sql).all(...params).map(poolView);
  }

  function saveTalentPool(user, body, id) {
    requireRole(user, ['HR', 'ADMIN']);
    const name = textOf(body, 'name', '姓名', { required: true, min: 2, max: 20 });
    const phone = phoneOf(body.phone, 'phone', { required: true });
    const dup = id
      ? db.prepare('SELECT id FROM talent_pool WHERE phone = ? AND id <> ?').get(phone, id)
      : db.prepare('SELECT id FROM talent_pool WHERE phone = ?').get(phone);
    if (dup) throw errors.conflict('人才库中已存在相同手机号', { field: 'phone' });
    const status = ['可用', '已推荐', '已入职', '暂不联系'].includes(body.status) ? body.status : '可用';
    const values = [
      name,
      phone,
      emailOf(body.email),
      textOf(body, 'position', '意向岗位', { max: 40 }),
      Math.max(0, Math.min(50, Number(body.expYears) || 0)),
      textOf(body, 'currentCompany', '当前公司', { max: 40 }),
      moneyOf(body.expectedSalary, 'expectedSalary', '期望薪资'),
      textOf(body, 'source', '来源', { max: 20 }) || '人才库',
      textOf(body, 'skills', '技能标签', { max: 120 }),
      textOf(body, 'note', '备注', { max: 300 }),
      status,
    ];
    if (id) {
      const row = db.prepare('SELECT * FROM talent_pool WHERE id = ?').get(id);
      if (!row) throw errors.notFound('人才库记录不存在');
      db.prepare(
        `UPDATE talent_pool SET name=?, phone=?, email=?, position=?, exp_years=?, current_company=?,
           expected_salary=?, source=?, skills=?, note=?, status=?, updated_at=? WHERE id=?`
      ).run(...values, nowMs(), id);
      return poolView(db.prepare('SELECT * FROM talent_pool WHERE id = ?').get(id));
    }
    const info = db
      .prepare(
        `INSERT INTO talent_pool
          (name, phone, email, position, exp_years, current_company, expected_salary, source, skills, note, status, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(...values, user.id || null, nowMs(), nowMs());
    return poolView(db.prepare('SELECT * FROM talent_pool WHERE id = ?').get(Number(info.lastInsertRowid)));
  }

  function inviteFromPool(user, poolId, body) {
    requireRole(user, ['HR', 'ADMIN']);
    const pool = db.prepare('SELECT * FROM talent_pool WHERE id = ?').get(poolId);
    if (!pool) throw errors.notFound('人才库记录不存在');
    const reqId = Number(body.reqId);
    const req = db.prepare('SELECT * FROM recruitment_requisitions WHERE id = ?').get(reqId);
    if (!req) throw errors.badRequest('请选择有效的招聘需求', { field: 'reqId' });
    if (req.status === '已关闭') throw errors.badRequest('该需求已关闭，不能推荐候选人');
    if (db.prepare('SELECT 1 FROM candidates WHERE req_id = ? AND phone = ?').get(reqId, pool.phone)) {
      throw errors.conflict('该需求下已存在相同手机号的候选人', { field: 'phone' });
    }
    const info = db
      .prepare(
        `INSERT INTO candidates
          (req_id, name, phone, email, source, exp_years, current_company, expected_salary, stage, note, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, '新简历', ?, ?, ?)`
      )
      .run(
        reqId,
        pool.name,
        pool.phone,
        pool.email,
        '人才库',
        pool.exp_years,
        pool.current_company,
        pool.expected_salary,
        pool.note,
        nowMs(),
        nowMs()
      );
    db.prepare("UPDATE talent_pool SET status = '已推荐', last_contact_at = ?, updated_at = ? WHERE id = ?").run(
      today(),
      nowMs(),
      poolId
    );
    return candidateView(db.prepare('SELECT * FROM candidates WHERE id = ?').get(Number(info.lastInsertRowid)));
  }

  function moveCandidate(user, id, body) {
    requireRole(user, ['HR', 'ADMIN']);
    const candidate = db.prepare('SELECT * FROM candidates WHERE id = ?').get(id);
    if (!candidate) throw errors.notFound('候选人不存在');
    const to = String(body.stage || '');
    if (!['初筛', '面试', '已淘汰'].includes(to)) {
      throw errors.badRequest('该阶段只能通过面试或 Offer 流程推进');
    }
    if (candidate.stage === '已入职') throw errors.badRequest('候选人已入职，不能变更阶段');
    if (to === '已淘汰' && ['Offer', '已入职'].includes(candidate.stage)) {
      throw errors.badRequest('已进入 Offer 的候选人请先关闭 Offer');
    }
    db.prepare('UPDATE candidates SET stage = ?, updated_at = ? WHERE id = ?').run(to, nowMs(), id);
    return candidateView(db.prepare('SELECT * FROM candidates WHERE id = ?').get(id));
  }

  function listInterviews(user, candidateId) {
    requireRole(user, ['HR', 'ADMIN', 'MANAGER']);
    return db
      .prepare('SELECT * FROM candidate_interviews WHERE candidate_id = ? ORDER BY round ASC, id ASC')
      .all(candidateId)
      .map(interviewView);
  }

  function scheduleInterview(user, candidateId, body) {
    requireRole(user, ['HR', 'ADMIN']);
    const candidate = db.prepare('SELECT * FROM candidates WHERE id = ?').get(candidateId);
    if (!candidate) throw errors.notFound('候选人不存在');
    if (['已入职', '已淘汰'].includes(candidate.stage)) throw errors.badRequest('该候选人已结束流程');
    const scheduledAt = dateStr(body.scheduledDate, 'scheduledDate', '面试日期', { required: true });
    const time = String(body.scheduledTime || '10:00').trim();
    if (!/^\d{2}:\d{2}$/.test(time)) throw errors.badRequest('面试时间格式应为 HH:MM');
    const round = Math.max(1, Number(body.round) || 1);
    const info = db
      .prepare(
        `INSERT INTO candidate_interviews
          (candidate_id, round, scheduled_at, interviewer_ids, mode, location, result, created_at)
         VALUES (?, ?, ?, ?, ?, ?, '待面试', ?)`
      )
      .run(
        candidateId,
        round,
        `${scheduledAt} ${time}`,
        JSON.stringify(Array.isArray(body.interviewerIds) ? body.interviewerIds : []),
        ['现场', '视频', '电话'].includes(body.mode) ? body.mode : '现场',
        textOf(body, 'location', '面试地点', { max: 80 }),
        nowMs()
      );
    if (['新简历', '初筛'].includes(candidate.stage)) {
      db.prepare("UPDATE candidates SET stage = '面试', updated_at = ? WHERE id = ?").run(nowMs(), candidateId);
    }
    return interviewView(db.prepare('SELECT * FROM candidate_interviews WHERE id = ?').get(Number(info.lastInsertRowid)));
  }

  function updateInterview(user, id, body) {
    requireRole(user, ['HR', 'ADMIN', 'MANAGER']);
    const row = db.prepare('SELECT * FROM candidate_interviews WHERE id = ?').get(id);
    if (!row) throw errors.notFound('面试记录不存在');
    if (user.role === 'MANAGER' || user.role === 'FINANCE') {
      const me = meOf(user);
      if (!me) throw errors.forbidden('当前账号未绑定员工档案');
      const req = db
        .prepare(
          'SELECT r.dept_id FROM candidates c JOIN recruitment_requisitions r ON r.id = c.req_id WHERE c.id = ?'
        )
        .get(row.candidate_id);
      if (!req || !deptTreeIds(me.dept_id).includes(String(req.dept_id))) {
        throw errors.forbidden('只能评价本部门候选人');
      }
    }
    const result = body.result;
    if (!INTERVIEW_RESULTS.includes(result)) throw errors.badRequest('面试结果不合法');
    const score = body.score == null || body.score === '' ? null : Math.max(0, Math.min(5, Number(body.score)));
    if (score != null && Number.isNaN(score)) throw errors.badRequest('面试评分应为 0-5');
    db.prepare('UPDATE candidate_interviews SET result = ?, score = ?, feedback = ? WHERE id = ?').run(
      result,
      score,
      textOf(body, 'feedback', '面试评价', { max: 1000 }),
      id
    );
    return interviewView(db.prepare('SELECT * FROM candidate_interviews WHERE id = ?').get(id));
  }

  /* ---------- 招聘：Offer / 入职 ---------- */
  function createOffer(user, candidateId, body) {
    requireRole(user, ['HR', 'ADMIN']);
    const candidate = db.prepare('SELECT * FROM candidates WHERE id = ?').get(candidateId);
    if (!candidate) throw errors.notFound('候选人不存在');
    if (candidate.stage !== '面试') throw errors.badRequest('候选人需处于「面试」阶段');
    if (db.prepare('SELECT 1 FROM offers WHERE candidate_id = ?').get(candidateId)) {
      throw errors.conflict('该候选人已有 Offer');
    }
    const req = db.prepare('SELECT * FROM recruitment_requisitions WHERE id = ?').get(candidate.req_id);
    const position = textOf(body, 'position', 'Offer 岗位', { required: true, max: 40 }) || req.title;
    const salary = moneyOf(body.salary, 'salary', 'Offer 薪资');
    if (!salary) throw errors.badRequest('请填写 Offer 薪资', { field: 'salary' });
    const level = levelOf(body.level);
    const plannedDate = dateStr(body.plannedDate, 'plannedDate', '计划入职日期');
    const expiresAt = dateStr(body.expiresAt, 'expiresAt', 'Offer 有效期');
    const info = db
      .prepare(
        `INSERT INTO offers
          (candidate_id, req_id, position, level, salary, planned_date, expires_at, status, remark, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, '待审批', ?, ?, ?)`
      )
      .run(
        candidateId,
        candidate.req_id,
        position,
        level,
        salary,
        plannedDate,
        expiresAt || (plannedDate ? addDaysText(today(), 7) : null),
        textOf(body, 'remark', '备注', { max: 300 }),
        nowMs(),
        nowMs()
      );
    db.prepare("UPDATE candidates SET stage = 'Offer', updated_at = ? WHERE id = ?").run(nowMs(), candidateId);
    return offerView(db.prepare('SELECT * FROM offers WHERE id = ?').get(Number(info.lastInsertRowid)));
  }

  function decideOffer(user, id, action, body) {
    requireRole(user, ['HR', 'ADMIN']);
    const offer = db.prepare('SELECT * FROM offers WHERE id = ?').get(id);
    if (!offer) throw errors.notFound('Offer 不存在');
    if (action === 'approve') {
      if (offer.status !== '待审批') throw errors.badRequest('只有待审批 Offer 可以批准');
      db.prepare("UPDATE offers SET status = '已批准', approver_id = ?, approved_at = ?, updated_at = ? WHERE id = ?").run(
        user.id,
        nowMs(),
        nowMs(),
        id
      );
    } else if (action === 'send') {
      if (offer.status !== '已批准') throw errors.badRequest('Offer 需先批准再发送');
      db.prepare("UPDATE offers SET status = '已发送', updated_at = ? WHERE id = ?").run(nowMs(), id);
    } else if (action === 'accept') {
      if (offer.status !== '已发送') throw errors.badRequest('只有已发送 Offer 可以确认接受');
      withTransaction(db, () => {
        db.prepare("UPDATE offers SET status = '已接受', updated_at = ? WHERE id = ?").run(nowMs(), id);
        const exists = db.prepare('SELECT 1 FROM hire_onboardings WHERE offer_id = ?').get(id);
        if (!exists) {
          db.prepare(
            `INSERT INTO hire_onboardings
              (offer_id, candidate_id, planned_date, status, checklist, owner_id, created_at)
             VALUES (?, ?, ?, '待入职', ?, ?, ?)`
          ).run(
            id,
            offer.candidate_id,
            offer.planned_date || addDaysText(today(), 14),
            JSON.stringify(CHECKLIST_DEFAULT),
            user.id,
            nowMs()
          );
        }
      });
      ensureOnboardingTasks();
    } else if (action === 'reject') {
      if (!['待审批', '已批准', '已发送'].includes(offer.status)) throw errors.badRequest('当前 Offer 不能拒绝');
      db.prepare("UPDATE offers SET status = '已拒绝', remark = ?, updated_at = ? WHERE id = ?").run(
        textOf(body, 'reason', '拒绝原因', { max: 200 }),
        nowMs(),
        id
      );
      db.prepare("UPDATE candidates SET stage = '已淘汰', updated_at = ? WHERE id = ?").run(nowMs(), offer.candidate_id);
    } else {
      throw errors.badRequest('未知操作');
    }
    return offerView(db.prepare('SELECT * FROM offers WHERE id = ?').get(id));
  }

  function listOnboardings(user, body) {
    const where = [];
    const params = [];
    if (body.status) {
      where.push('o.status = ?');
      params.push(body.status);
    }
    let sql = `SELECT o.* FROM hire_onboardings o`;
    const scope = recruitScope(user);
    if (scope !== null) {
      sql += ' JOIN offers f ON f.id = o.offer_id JOIN recruitment_requisitions r ON r.id = f.req_id';
      pushScope(where, params, scope, 'r.dept_id');
    }
    if (where.length) sql += ` WHERE ${where.join(' AND ')}`;
    sql += ' ORDER BY o.id DESC';
    return db.prepare(sql).all(...params).map(onboardingView);
  }

  function toggleChecklist(user, id, body) {
    requireRole(user, ['HR', 'ADMIN']);
    const row = db.prepare('SELECT * FROM hire_onboardings WHERE id = ?').get(id);
    if (!row) throw errors.notFound('入职记录不存在');
    const list = jsonParse(row.checklist, []).map((item) =>
      item.key === body.key ? { ...item, done: !!body.done } : item
    );
    db.prepare('UPDATE hire_onboardings SET checklist = ? WHERE id = ?').run(JSON.stringify(list), id);
    return onboardingView(db.prepare('SELECT * FROM hire_onboardings WHERE id = ?').get(id));
  }

  function onboard(user, id, body) {
    requireRole(user, ['HR', 'ADMIN']);
    const row = db.prepare('SELECT * FROM hire_onboardings WHERE id = ?').get(id);
    if (!row) throw errors.notFound('入职记录不存在');
    if (row.status === '已入职') return { employeeId: row.employee_id, alreadyOnboarded: true };
    const candidate = db.prepare('SELECT * FROM candidates WHERE id = ?').get(row.candidate_id);
    const offer = db.prepare('SELECT * FROM offers WHERE id = ?').get(row.offer_id);
    if (!candidate || !offer) throw errors.badRequest('入职信息不完整');
    const req = db.prepare('SELECT * FROM recruitment_requisitions WHERE id = ?').get(offer.req_id);
    const hireDate = dateStr(body.hireDate, 'hireDate', '入职日期', { required: true });
    const deptId = String(body.deptId || req.dept_id);
    const deptName = deptNameOfSafe(db, deptId, req.dept_name);
    const est = establishmentOf(deptId);
    if (est.plan > 0 && !req.over_plan && est.active + 1 > est.plan) {
      throw errors.conflict(
        `入职后将超编：${est.deptName} 编制 ${est.plan} 人，当前在职 ${est.active} 人。请先调整编制，或在需求上走超编特批。`,
        { field: 'deptId', plan: est.plan, active: est.active, needOverride: true }
      );
    }
    const baseSalary = Math.round(offer.salary * 0.7 * 100) / 100;
    const postSalary = Math.round(offer.salary * 0.3 * 100) / 100;
    const contractNo = `HT-${hireDate.slice(0, 4)}-${String(id).padStart(4, '0')}`;
    const values = normalizeNewEmployee(db, {
      name: candidate.name,
      phone: candidate.phone,
      email: candidate.email,
      position: offer.position,
      deptId,
      deptName,
      level: offer.level,
      hireDate,
      status: '试用',
      baseSalary,
      postSalary,
      contractNo,
      contractType: '固定期限',
      contractStart: hireDate,
      contractEnd: addDaysText(hireDate, 365 * 3 - 1),
      note: `来源：${candidate.source || '招聘'} · ${candidate.name}`,
    });
    let employeeId;
    withTransaction(db, () => {
      employeeId = persistNewEmployee(db, values, actorOf(user));
      const deptRow = db.prepare('SELECT manager_id FROM departments WHERE id = ?').get(deptId);
      if (deptRow && deptRow.manager_id) {
        db.prepare('UPDATE employees SET manager_id = ? WHERE id = ?').run(deptRow.manager_id, employeeId);
      }
      db.prepare("UPDATE hire_onboardings SET status = '已入职', employee_id = ?, onboarded_at = ? WHERE id = ?").run(
        employeeId,
        nowMs(),
        id
      );
      db.prepare("UPDATE candidates SET stage = '已入职', updated_at = ? WHERE id = ?").run(nowMs(), candidate.id);
      db.prepare("UPDATE offers SET status = '已入职', updated_at = ? WHERE id = ?").run(nowMs(), offer.id);
      db.prepare('UPDATE recruitment_requisitions SET filled = filled + 1 WHERE id = ?').run(req.id);
      const updated = db.prepare('SELECT filled, headcount FROM recruitment_requisitions WHERE id = ?').get(req.id);
      if (updated && updated.filled >= updated.headcount) {
        db.prepare("UPDATE recruitment_requisitions SET status = '已关闭', closed_at = ? WHERE id = ?").run(
          nowMs(),
          req.id
        );
      }
      for (const stage of [30, 60, 90]) {
        db.prepare(
          `INSERT OR IGNORE INTO probation_reviews (employee_id, stage, due_date, status, created_at)
           VALUES (?, ?, ?, '待自评', ?)`
        ).run(employeeId, stage, addDaysText(hireDate, stage), nowMs());
      }
      closeTask(`onboarding:${id}`);
      recordChange(db, employeeId, 'onboard', `通过招聘入职 ${deptName} · ${offer.position}`, {
        reason: 'Offer 已接受，办理入职',
        effectiveDate: hireDate,
        actor: actorOf(user),
        detail: { offerId: offer.id, candidateId: candidate.id },
      });
    });
    ensureAllTasks();
    return { employeeId, alreadyOnboarded: false };
  }

  /* ---------- 试用期 ---------- */
  function probationRows(user, body) {
    ensureProbationData();
    const where = [];
    const params = [];
    if (user.role === 'MANAGER') {
      const ids = managerScope(user);
      const me = meOf(user);
      const all = me ? [...ids, me.id] : ids;
      if (!all.length) return [];
      where.push(`e.id IN (${all.map(() => '?').join(',')})`);
      params.push(...all);
    } else if (user.role === 'EMPLOYEE') {
      const me = meOf(user);
      if (!me) return [];
      where.push('e.id = ?');
      params.push(me.id);
    }
    if (body.status) {
      where.push('r.status = ?');
      params.push(body.status);
    }
    let sql = `SELECT r.*, e.name, e.dept_name, e.position, e.hire_date, e.status AS employee_status, e.manager_id
                 FROM probation_reviews r JOIN employees e ON e.id = r.employee_id`;
    if (where.length) sql += ` WHERE ${where.join(' AND ')}`;
    sql += ' ORDER BY r.due_date ASC';
    return db
      .prepare(sql)
      .all(...params)
      .map((row) => ({
        ...probationView(row),
        name: row.name,
        deptName: row.dept_name,
        position: row.position,
        hireDate: row.hire_date,
        employeeStatus: row.employee_status,
        managerId: row.manager_id,
        daysLeft: daysBetween(today(), row.due_date),
      }));
  }

  function probationDetail(user, employeeId) {
    const emp = db.prepare('SELECT * FROM employees WHERE id = ?').get(employeeId);
    if (!emp) throw errors.notFound('员工不存在');
    if (!canSeeAll(user)) {
      const me = meOf(user);
      if (!me) throw errors.forbidden('当前账号未绑定员工档案');
      if (Number(me.id) !== Number(employeeId) && Number(emp.manager_id) !== Number(me.id)) {
        throw errors.forbidden('只能查看本人或直属下级');
      }
    }
    ensureProbationData();
    const reviews = db
      .prepare('SELECT * FROM probation_reviews WHERE employee_id = ? ORDER BY stage ASC')
      .all(employeeId)
      .map(probationView);
    return {
      employee: {
        id: emp.id,
        name: emp.name,
        deptName: emp.dept_name,
        position: emp.position,
        hireDate: emp.hire_date,
        status: emp.status,
        phone: emp.phone,
      },
      reviews,
      tasks: db
        .prepare("SELECT * FROM hr_tasks WHERE ref_type = 'probation_review' AND status = '待处理' AND ref_id IN (SELECT id FROM probation_reviews WHERE employee_id = ?)")
        .all(employeeId)
        .map(taskView),
    };
  }

  function saveReview(user, employeeId, body) {
    const emp = db.prepare('SELECT * FROM employees WHERE id = ?').get(employeeId);
    if (!emp) throw errors.notFound('员工不存在');
    const stage = Number(body.stage);
    if (![30, 60, 90].includes(stage)) throw errors.badRequest('评估阶段应为 30 / 60 / 90');
    const me = meOf(user);
    const isSelf = me && Number(me.id) === Number(employeeId);
    const isManager = me && Number(emp.manager_id) === Number(me.id);
    if (!isHr(user) && !isSelf && !isManager) throw errors.forbidden('没有权限填写该评估');
    ensureProbationData();
    const review = db.prepare('SELECT * FROM probation_reviews WHERE employee_id = ? AND stage = ?').get(employeeId, stage);
    if (!review) throw errors.notFound('评估记录不存在');
    if (review.status === '已完成') throw errors.badRequest('该阶段评估已完成');

    const selfSummary = body.selfSummary === undefined ? review.self_summary : textOf(body, 'selfSummary', '自评', { max: 2000 });
    const managerSummary =
      body.managerSummary === undefined ? review.manager_summary : textOf(body, 'managerSummary', '上级评价', { max: 2000 });
    const score =
      body.score == null || body.score === ''
        ? review.score
        : Math.max(0, Math.min(5, Number(body.score)));
    let recommendation = review.recommendation;
    if (body.recommendation !== undefined) {
      if (!RECOMMENDATIONS.includes(body.recommendation)) throw errors.badRequest('转正建议不合法');
      recommendation = body.recommendation;
    }
    let status = review.status;
    if (selfSummary) status = '待上级';
    if (managerSummary || recommendation) status = '待HR';
    if (isHr(user) && body.finalize) status = '已完成';
    db.prepare(
      `UPDATE probation_reviews
          SET self_summary = ?, manager_summary = ?, score = ?, recommendation = ?, status = ?,
              reviewer_id = ?, submitted_at = ?, decided_at = ?
        WHERE id = ?`
    ).run(
      selfSummary,
      managerSummary,
      score,
      recommendation,
      status,
      user.id,
      review.submitted_at || nowMs(),
      status === '已完成' ? nowMs() : review.decided_at,
      review.id
    );
    if (status !== '已完成') closeTask(`probation:${review.id}`);
    return probationView(db.prepare('SELECT * FROM probation_reviews WHERE id = ?').get(review.id));
  }

  function decideProbation(user, employeeId, body) {
    requireRole(user, ['HR', 'ADMIN']);
    const emp = db.prepare('SELECT * FROM employees WHERE id = ?').get(employeeId);
    if (!emp) throw errors.notFound('员工不存在');
    if (emp.status !== '试用') throw errors.badRequest('该员工当前不是试用状态');
    const recommendation = body.recommendation;
    if (!RECOMMENDATIONS.includes(recommendation)) throw errors.badRequest('请选择转正结论');
    const comment = textOf(body, 'comment', '评语', { max: 500 });
    withTransaction(db, () => {
      const now = nowMs();
      if (recommendation === '通过') {
        db.prepare("UPDATE employees SET status = '在职' WHERE id = ?").run(employeeId);
        db.prepare(
          "UPDATE probation_reviews SET status = '已完成', decided_at = ?, recommendation = ?, manager_summary = COALESCE(manager_summary, ?) WHERE employee_id = ? AND stage = 90"
        ).run(now, recommendation, comment, employeeId);
        recordChange(db, employeeId, 'regular', '试用期通过，转为正式员工', {
          reason: comment || '试用期评估通过',
          effectiveDate: today(),
          actor: actorOf(user),
        });
      } else if (recommendation === '延长') {
        recordChange(db, employeeId, 'probation-extend', '试用期延长 30 天', {
          reason: comment || '评估后决定延长',
          effectiveDate: today(),
          actor: actorOf(user),
        });
        insertTask({
          type: 'probation',
          refType: 'employee',
          refId: employeeId,
          title: `延长试用期复评：${emp.name}`,
          detail: comment,
          dueDate: addDaysText(today(), 30),
          assigneeRole: 'HR',
          dedupeKey: `probation-extend:${employeeId}:${today()}`,
        });
      } else {
        db.prepare("UPDATE employees SET status = '待离职' WHERE id = ?").run(employeeId);
        recordChange(db, employeeId, 'probation-fail', '试用期不通过，进入待离职', {
          reason: comment || '试用期评估不通过',
          effectiveDate: today(),
          actor: actorOf(user),
        });
      }
      db.prepare(
        "UPDATE probation_reviews SET decided_at = ?, recommendation = ?, status = '已完成' WHERE employee_id = ? AND stage = 90"
      ).run(now, recommendation, employeeId);
    });
    ensureAllTasks();
    return probationDetail(user, employeeId);
  }

  /* ---------- 合同模板 / 生成 / 续签 ---------- */
  function defaultTemplateBody() {
    return [
      '甲方（用人单位）：{{companyName}}',
      '乙方（员工）：{{employeeName}}',
      '',
      '根据《中华人民共和国劳动合同法》及有关法律法规，甲乙双方在平等自愿、协商一致的基础上，签订本劳动合同。',
      '',
      '第一条 合同期限',
      '本合同为{{contractType}}，期限自 {{startDate}} 起至 {{endDate}} 止。',
      '',
      '第二条 工作内容与地点',
      '乙方同意在 {{deptName}} 担任 {{position}} 岗位，工作地点为上海市。',
      '',
      '第三条 劳动报酬',
      '乙方月工资标准按公司薪酬制度执行，甲方于每月约定日期以货币形式支付。',
      '',
      '第四条 社会保险与福利',
      '甲方依法为乙方缴纳社会保险和住房公积金，乙方依法享受国家规定的福利待遇。',
      '',
      '第五条 其他',
      '本合同一式两份，甲乙双方各执一份，自双方签字（盖章）之日起生效。',
      '',
      '甲方（盖章）：{{companyName}}',
      '乙方（签字）：{{employeeName}}',
      '签订日期：{{today}}',
    ].join('\n');
  }

  function ensureTemplate() {
    const count = Number(db.prepare('SELECT COUNT(*) AS n FROM contract_templates').get()?.n || 0);
    if (count > 0) return;
    db.prepare(
      `INSERT INTO contract_templates (name, type, body, fields, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, '启用', ?, ?)`
    ).run(
      '标准劳动合同（固定期限）',
      '固定期限',
      defaultTemplateBody(),
      JSON.stringify(['companyName', 'employeeName', 'contractType', 'startDate', 'endDate', 'deptName', 'position', 'today']),
      nowMs(),
      nowMs()
    );
  }

  function listTemplates(user) {
    requireRole(user, ['HR', 'ADMIN']);
    ensureTemplate();
    return db
      .prepare('SELECT * FROM contract_templates ORDER BY id DESC')
      .all()
      .map((row) => ({
        id: row.id,
        name: row.name,
        type: row.type,
        body: row.body,
        fields: jsonParse(row.fields, []),
        status: row.status,
        updatedAt: row.updated_at,
      }));
  }

  function saveTemplate(user, body, id) {
    requireRole(user, ['HR', 'ADMIN']);
    const name = textOf(body, 'name', '模板名称', { required: true, max: 60 });
    const type = CONTRACT_TYPES.includes(body.type) ? body.type : '固定期限';
    const text = String(body.body || '').trim();
    if (text.length < 20) throw errors.badRequest('模板正文至少 20 个字符');
    const fields = [...new Set([...text.matchAll(/{{\s*([a-zA-Z0-9_]+)\s*}}/g)].map((m) => m[1]))];
    if (id) {
      const row = db.prepare('SELECT * FROM contract_templates WHERE id = ?').get(id);
      if (!row) throw errors.notFound('模板不存在');
      db.prepare('UPDATE contract_templates SET name = ?, type = ?, body = ?, fields = ?, updated_at = ? WHERE id = ?').run(
        name,
        type,
        text,
        JSON.stringify(fields),
        nowMs(),
        id
      );
      return { id };
    }
    const info = db
      .prepare(
        `INSERT INTO contract_templates (name, type, body, fields, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, '启用', ?, ?)`
      )
      .run(name, type, text, JSON.stringify(fields), nowMs(), nowMs());
    return { id: Number(info.lastInsertRowid) };
  }

  function renderContract(user, contractId, body) {
    requireRole(user, ['HR', 'ADMIN']);
    const contract = db.prepare('SELECT * FROM employee_contracts WHERE id = ?').get(contractId);
    if (!contract) throw errors.notFound('合同不存在');
    const emp = db.prepare('SELECT * FROM employees WHERE id = ?').get(contract.employee_id);
    if (!emp) throw errors.notFound('员工不存在');
    ensureTemplate();
    const template = body.templateId
      ? db.prepare('SELECT * FROM contract_templates WHERE id = ?').get(Number(body.templateId))
      : db.prepare("SELECT * FROM contract_templates WHERE status = '启用' ORDER BY id ASC LIMIT 1").get();
    if (!template) throw errors.badRequest('请先创建合同模板');
    const vars = {
      companyName: '星澜科技（上海）有限公司',
      employeeName: emp.name,
      deptName: emp.dept_name,
      position: emp.position,
      contractNo: contract.contract_no,
      contractType: contract.type,
      startDate: contract.start_date,
      endDate: contract.end_date || '无固定期限',
      today: today(),
      salary: String(emp.base_salary + emp.post_salary + emp.allowance),
    };
    const html = String(template.body).replace(/{{\s*([a-zA-Z0-9_]+)\s*}}/g, (m, key) =>
      Object.prototype.hasOwnProperty.call(vars, key) ? String(vars[key]) : m
    );
    const exists = db.prepare('SELECT id FROM contract_documents WHERE contract_id = ?').get(contractId);
    if (exists) {
      db.prepare("UPDATE contract_documents SET template_id = ?, rendered_body = ?, status = '已生成' WHERE contract_id = ?").run(
        template.id,
        html,
        contractId
      );
    } else {
      db.prepare(
        `INSERT INTO contract_documents (contract_id, template_id, rendered_body, status, created_at)
         VALUES (?, ?, ?, '已生成', ?)`
      ).run(contractId, template.id, html, nowMs());
    }
    return { contract: contractView(contract), templateName: template.name, html };
  }

  function getContractDocument(user, contractId) {
    const contract = db.prepare('SELECT * FROM employee_contracts WHERE id = ?').get(contractId);
    if (!contract) throw errors.notFound('合同不存在');
    if (!isHr(user)) {
      const me = meOf(user);
      if (!me || Number(me.id) !== Number(contract.employee_id)) throw errors.forbidden('只能查看本人合同');
    }
    const doc = db.prepare('SELECT * FROM contract_documents WHERE contract_id = ?').get(contractId);
    if (!doc) throw errors.notFound('该合同尚未生成文本');
    return { contract: contractView(contract), html: doc.rendered_body, status: doc.status };
  }

  function renewContract(user, contractId, body) {
    requireRole(user, ['HR', 'ADMIN']);
    const old = db.prepare('SELECT * FROM employee_contracts WHERE id = ?').get(contractId);
    if (!old) throw errors.notFound('合同不存在');
    if (old.status !== '生效中') throw errors.badRequest('只有生效中的合同可以续签');
    const type = CONTRACT_TYPES.includes(body.type) ? body.type : old.type;
    const startDate = dateStr(body.startDate, 'startDate', '新合同起始日期', { required: true });
    const endDate = dateStr(body.endDate, 'endDate', '新合同到期日期');
    if (endDate && endDate <= startDate) throw errors.badRequest('到期日期必须晚于起始日期');
    const contractNo = textOf(body, 'contractNo', '合同编号', { max: 40 }) || `${old.contract_no}-R`;
    if (db.prepare('SELECT 1 FROM employee_contracts WHERE contract_no = ?').get(contractNo)) {
      throw errors.conflict('合同编号已存在', { field: 'contractNo' });
    }
    const actor = actorOf(user);
    withTransaction(db, () => {
      db.prepare("UPDATE employee_contracts SET status = '已续签' WHERE id = ?").run(contractId);
      db.prepare(
        `INSERT INTO employee_contracts
          (employee_id, contract_no, type, start_date, end_date, status, signed_at, remark, created_at)
         VALUES (?, ?, ?, ?, ?, '生效中', ?, ?, ?)`
      ).run(old.employee_id, contractNo, type, startDate, endDate, null, '续签', nowMs());
      db.prepare(
        'UPDATE employees SET contract_no = ?, contract_type = ?, contract_start = ?, contract_end = ? WHERE id = ?'
      ).run(contractNo, type, startDate, endDate, old.employee_id);
      recordChange(db, old.employee_id, 'contract', `续签合同 ${contractNo}`, {
        reason: '合同续签',
        effectiveDate: startDate,
        actor,
        detail: { from: old.contract_no, to: contractNo },
      });
    });
    for (const offset of [30, 15, 7]) closeTask(`contract:${contractId}:${offset}`);
    ensureContractTasks();
    const row = db.prepare('SELECT * FROM employee_contracts WHERE contract_no = ?').get(contractNo);
    return contractView(row);
  }

  function batchContracts(user, body) {
    requireRole(user, ['HR', 'ADMIN']);
    const deptId = String(body.deptId || '').trim();
    if (!deptId) throw errors.badRequest('请选择部门');
    const type = CONTRACT_TYPES.includes(body.type) ? body.type : '固定期限';
    const startDate = dateStr(body.startDate, 'startDate', '合同起始日期', { required: true });
    const endDate = dateStr(body.endDate, 'endDate', '合同到期日期', { required: true });
    if (endDate <= startDate) throw errors.badRequest('到期日期必须晚于起始日期');
    const templateId = body.templateId ? Number(body.templateId) : 0;
    const template = templateId
      ? db.prepare('SELECT * FROM contract_templates WHERE id = ?').get(templateId)
      : db.prepare("SELECT * FROM contract_templates WHERE status = '启用' ORDER BY id ASC LIMIT 1").get();
    if (!template) throw errors.badRequest('请先创建合同模板');
    const scope = deptTreeIds(deptId);
    if (!scope.length) throw errors.badRequest('部门不存在');
    const marks = scope.map(() => '?').join(',');
    const emps = db
      .prepare(`SELECT * FROM employees WHERE dept_id IN (${marks}) AND status IN ('在职','试用') ORDER BY id ASC`)
      .all(...scope);
    const hasActive = db.prepare("SELECT 1 FROM employee_contracts WHERE employee_id = ? AND status = '生效中'");
    const existsNo = db.prepare('SELECT 1 FROM employee_contracts WHERE contract_no = ?');
    const actor = actorOf(user);
    const year = today().slice(0, 4);
    const stamp = today().replace(/-/g, '');
    const created = [];
    const skipped = [];
    let seq = 0;
    withTransaction(db, () => {
      for (const emp of emps) {
        if (created.length >= 100) {
          skipped.push({ employeeId: emp.id, name: emp.name, reason: '单次最多签署 100 人' });
          continue;
        }
        if (hasActive.get(emp.id)) {
          skipped.push({ employeeId: emp.id, name: emp.name, reason: '已有生效合同，请使用续签' });
          continue;
        }
        seq += 1;
        let contractNo = `HT-${year}-B${stamp}-${String(seq).padStart(3, '0')}`;
        let n = seq;
        while (existsNo.get(contractNo)) {
          n += 1;
          contractNo = `HT-${year}-B${stamp}-${String(n).padStart(3, '0')}`;
        }
        const info = db
          .prepare(
            `INSERT INTO employee_contracts
              (employee_id, contract_no, type, start_date, end_date, status, signed_at, remark, created_at)
             VALUES (?, ?, ?, ?, ?, '生效中', ?, ?, ?)`
          )
          .run(emp.id, contractNo, type, startDate, endDate, startDate, '批量签署', nowMs());
        const contractId = Number(info.lastInsertRowid);
        const vars = {
          companyName: '星澜科技（上海）有限公司',
          employeeName: emp.name,
          deptName: emp.dept_name,
          position: emp.position,
          contractNo,
          contractType: type,
          startDate,
          endDate,
          today: today(),
          salary: String((emp.base_salary || 0) + (emp.post_salary || 0) + (emp.allowance || 0)),
        };
        const html = String(template.body).replace(/{{\s*([a-zA-Z0-9_]+)\s*}}/g, (m, key) =>
          Object.prototype.hasOwnProperty.call(vars, key) ? String(vars[key]) : m
        );
        db.prepare(
          `INSERT INTO contract_documents (contract_id, template_id, rendered_body, status, created_at)
           VALUES (?, ?, ?, '已生成', ?)`
        ).run(contractId, template.id, html, nowMs());
        db.prepare(
          'UPDATE employees SET contract_no = ?, contract_type = ?, contract_start = ?, contract_end = ? WHERE id = ?'
        ).run(contractNo, type, startDate, endDate, emp.id);
        recordChange(db, emp.id, 'contract', `批量签署${type}合同 ${contractNo}`, {
          reason: '批量签署',
          effectiveDate: startDate,
          actor,
          detail: { contractNo, template: template.name },
        });
        created.push({ employeeId: emp.id, name: emp.name, contractNo });
      }
    });
    ensureContractTasks();
    return { created, skipped, count: created.length, total: emps.length, template: template.name };
  }

  /* ---------- 任务中心接口 ---------- */
  function listTasks(user, body) {
    ensureAllTasks();
    const where = [];
    const params = [];
    if (body.status === 'done') where.push("t.status = '已完成'");
    else if (body.status === 'all') {
      /* 不过滤 */
    } else where.push("t.status = '待处理'");
    if (user.role === 'MANAGER') {
      const me = meOf(user);
      where.push('(t.assignee_id = ? OR (t.assignee_role = ? AND t.assignee_id IS NULL))');
      params.push(me ? me.id : -1, 'MANAGER');
    } else if (user.role === 'EMPLOYEE') {
      const me = meOf(user);
      where.push('(t.assignee_id = ? OR t.assignee_role = ?)');
      params.push(me ? me.id : -1, 'EMPLOYEE');
    } else if (user.role === 'GM') {
      where.push("t.assignee_role IN ('HR','MANAGER')");
    }
    let sql = `SELECT t.*, e.name AS assignee_name FROM hr_tasks t LEFT JOIN employees e ON e.id = t.assignee_id`;
    if (where.length) sql += ` WHERE ${where.join(' AND ')}`;
    sql += ' ORDER BY CASE t.status WHEN \'待处理\' THEN 0 ELSE 1 END, t.due_date ASC, t.id DESC LIMIT 200';
    return db.prepare(sql).all(...params).map(taskView);
  }

  function completeTask(user, id) {
    const row = db.prepare('SELECT * FROM hr_tasks WHERE id = ?').get(id);
    if (!row) throw errors.notFound('任务不存在');
    if (!isHr(user)) {
      const me = meOf(user);
      if (!me || (row.assignee_id && Number(row.assignee_id) !== Number(me.id))) {
        throw errors.forbidden('只能完成分配给自己的任务');
      }
      if (!row.assignee_id && row.assignee_role !== user.role) throw errors.forbidden('只能完成分配给自己的任务');
    }
    db.prepare("UPDATE hr_tasks SET status = '已完成', done_at = ? WHERE id = ? AND status = '待处理'").run(nowMs(), id);
    return taskView(db.prepare('SELECT * FROM hr_tasks WHERE id = ?').get(id));
  }

  function summary(user) {
    ensureAllTasks();
    const scope = recruitScope(user);

    const marks = (list) => list.map(() => '?').join(', ');
    const reqCond = scope === null ? '' : scope.length ? ` AND dept_id IN (${marks(scope)})` : ' AND 1 = 0';
    const reqParams = scope === null ? [] : scope;
    const candJoin = scope === null ? '' : ' JOIN recruitment_requisitions r ON r.id = c.req_id';
    const candCond = scope === null ? '' : scope.length ? ` AND r.dept_id IN (${marks(scope)})` : ' AND 1 = 0';
    const candParams = scope === null ? [] : scope;
    const empCond = scope === null ? '' : scope.length ? ` AND e.dept_id IN (${marks(scope)})` : ' AND 1 = 0';
    const cutoff = Date.now() - REJECT_KEEP_DAYS * 86400000;

    const base = {
      openRequisitions: Number(
        db
          .prepare(`SELECT COUNT(*) AS n FROM recruitment_requisitions WHERE status = '招聘中'${reqCond}`)
          .get(...reqParams).n
      ),
      candidates: Number(
        db
          .prepare(
            `SELECT COUNT(*) AS n FROM candidates c${candJoin} WHERE (c.stage <> '已淘汰' OR c.updated_at >= ?)${candCond}`
          )
          .get(cutoff, ...candParams).n
      ),
      interviewing: Number(
        db
          .prepare(`SELECT COUNT(*) AS n FROM candidates c${candJoin} WHERE c.stage = '面试'${candCond}`)
          .get(...candParams).n
      ),
      pendingOffers: Number(
        db
          .prepare(
            `SELECT COUNT(*) AS n FROM offers o${
              scope === null ? '' : ' JOIN recruitment_requisitions r ON r.id = o.req_id'
            } WHERE o.status IN ('待审批','已批准','已发送')${candCond}`
          )
          .get(...candParams).n
      ),
      pendingOnboardings: Number(
        db
          .prepare(
            `SELECT COUNT(*) AS n FROM hire_onboardings o JOIN offers f ON f.id = o.offer_id${
              scope === null ? '' : ' JOIN recruitment_requisitions r ON r.id = f.req_id'
            } WHERE o.status = '待入职'${candCond}`
          )
          .get(...candParams).n
      ),
      probationDue: Number(
        db
          .prepare(
            `SELECT COUNT(*) AS n FROM probation_reviews r JOIN employees e ON e.id = r.employee_id
             WHERE r.status <> '已完成' AND e.status = '试用' AND r.due_date <= ?${empCond}`
          )
          .get(addDaysText(today(), 7), ...(scope === null ? [] : scope)).n
      ),
      contractsExpiring: Number(
        db
          .prepare(
            `SELECT COUNT(*) AS n FROM employee_contracts ct JOIN employees e ON e.id = ct.employee_id
             WHERE ct.status = '生效中' AND ct.end_date IS NOT NULL AND ct.end_date <= ?${empCond}`
          )
          .get(addDaysText(today(), 30), ...(scope === null ? [] : scope)).n
      ),
      openTasks:
        scope === null
          ? Number(db.prepare("SELECT COUNT(*) AS n FROM hr_tasks WHERE status = '待处理'").get().n)
          : Number(
              db
                .prepare("SELECT COUNT(*) AS n FROM hr_tasks WHERE status = '待处理' AND assignee_id = ?")
                .get(user.id).n
            ),
      byStage: {},
    };
    for (const stage of STAGES) {
      base.byStage[stage] = Number(
        stage === '已淘汰'
          ? db
              .prepare(
                `SELECT COUNT(*) AS n FROM candidates c${candJoin} WHERE c.stage = '已淘汰' AND c.updated_at >= ?${candCond}`
              )
              .get(cutoff, ...candParams).n
          : db
              .prepare(`SELECT COUNT(*) AS n FROM candidates c${candJoin} WHERE c.stage = ?${candCond}`)
              .get(stage, ...candParams).n
      );
    }
    return base;
  }

  /* ---------- 路由 ---------- */
  function handle({ method, pathname, body, user }) {
    if (!user) throw errors.unauthorized('请先登录');
    const payload = body || {};
    let m;

    if (method === 'GET' && pathname === '/api/hr/recruitment/summary') {
      return { status: 200, body: { ok: true, ...summary(user) } };
    }
    if (method === 'GET' && pathname === '/api/hr/recruitment/report') {
      return { status: 200, body: { ok: true, ...recruitmentReport(user) } };
    }

    if (method === 'GET' && pathname === '/api/hr/my/contracts') {
      const me = meOf(user);
      if (!me) throw errors.notFound('当前账号未绑定员工档案');
      const list = db
        .prepare('SELECT * FROM employee_contracts WHERE employee_id = ? ORDER BY start_date DESC')
        .all(me.id)
        .map(contractView);
      return { status: 200, body: { ok: true, list } };
    }

    if (method === 'GET' && pathname === '/api/hr/recruitment/establishment') {
      requireRole(user, ['HR', 'ADMIN']);
      return { status: 200, body: { ok: true, list: establishmentList() } };
    }

    if (pathname === '/api/hr/recruitment/requisitions') {
      if (method === 'GET') return { status: 200, body: { ok: true, list: listRequisitions(user, payload) } };
      if (method === 'POST') return { status: 201, body: { ok: true, item: createRequisition(user, payload) } };
    }
    m = pathname.match(/^\/api\/hr\/recruitment\/requisitions\/(\d+)$/);
    if (m && method === 'PATCH') {
      return { status: 200, body: { ok: true, item: updateRequisition(user, Number(m[1]), payload) } };
    }

    if (pathname === '/api/hr/recruitment/candidates') {
      if (method === 'GET') return { status: 200, body: { ok: true, list: listCandidates(user, payload) } };
      if (method === 'POST') return { status: 201, body: { ok: true, item: createCandidate(user, payload) } };
    }
    if (pathname === '/api/hr/talent-pool') {
      if (method === 'GET') return { status: 200, body: { ok: true, list: listTalentPool(user, payload) } };
      if (method === 'POST') return { status: 201, body: { ok: true, item: saveTalentPool(user, payload) } };
    }
    m = pathname.match(/^\/api\/hr\/talent-pool\/(\d+)$/);
    if (m && (method === 'PATCH' || method === 'POST')) {
      return { status: 200, body: { ok: true, item: saveTalentPool(user, payload, Number(m[1])) } };
    }
    m = pathname.match(/^\/api\/hr\/talent-pool\/(\d+)\/invite$/);
    if (m && method === 'POST') {
      return { status: 201, body: { ok: true, item: inviteFromPool(user, Number(m[1]), payload) } };
    }

    if (pathname === '/api/hr/benefits' && method === 'GET') {
      return { status: 200, body: { ok: true, ...listBenefits(user) } };
    }
    if (pathname === '/api/hr/benefits/plans' && method === 'POST') {
      return { status: 201, body: { ok: true, item: saveBenefitPlan(user, payload) } };
    }
    m = pathname.match(/^\/api\/hr\/benefits\/plans\/(\d+)$/);
    if (m && (method === 'PATCH' || method === 'POST')) {
      return { status: 200, body: { ok: true, item: saveBenefitPlan(user, payload, Number(m[1])) } };
    }
    m = pathname.match(/^\/api\/hr\/benefits\/plans\/(\d+)\/roster$/);
    if (m && method === 'GET') {
      return { status: 200, body: { ok: true, ...benefitRoster(user, Number(m[1])) } };
    }
    m = pathname.match(/^\/api\/hr\/benefits\/plans\/(\d+)\/enroll$/);
    if (m && method === 'POST') {
      return { status: 201, body: { ok: true, ...enrollBenefit(user, Number(m[1]), payload) } };
    }
    m = pathname.match(/^\/api\/hr\/benefits\/enrollments\/(\d+)\/exit$/);
    if (m && method === 'POST') {
      return { status: 200, body: { ok: true, ...exitBenefit(user, Number(m[1])) } };
    }
    m = pathname.match(/^\/api\/hr\/recruitment\/candidates\/(\d+)\/stage$/);
    if (m && method === 'POST') {
      return { status: 200, body: { ok: true, item: moveCandidate(user, Number(m[1]), payload) } };
    }
    m = pathname.match(/^\/api\/hr\/recruitment\/candidates\/(\d+)\/interviews$/);
    if (m) {
      if (method === 'GET') return { status: 200, body: { ok: true, list: listInterviews(user, Number(m[1])) } };
      if (method === 'POST') {
        return { status: 201, body: { ok: true, item: scheduleInterview(user, Number(m[1]), payload) } };
      }
    }
    m = pathname.match(/^\/api\/hr\/recruitment\/interviews\/(\d+)$/);
    if (m && (method === 'PATCH' || method === 'POST')) {
      return { status: 200, body: { ok: true, item: updateInterview(user, Number(m[1]), payload) } };
    }
    m = pathname.match(/^\/api\/hr\/recruitment\/candidates\/(\d+)\/offer$/);
    if (m && method === 'POST') {
      return { status: 201, body: { ok: true, item: createOffer(user, Number(m[1]), payload) } };
    }
    m = pathname.match(/^\/api\/hr\/recruitment\/offers\/(\d+)\/(approve|send|accept|reject)$/);
    if (m && method === 'POST') {
      return { status: 200, body: { ok: true, item: decideOffer(user, Number(m[1]), m[2], payload) } };
    }

    if (pathname === '/api/hr/recruitment/onboardings' && method === 'GET') {
      return { status: 200, body: { ok: true, list: listOnboardings(user, payload) } };
    }
    m = pathname.match(/^\/api\/hr\/recruitment\/onboardings\/(\d+)\/onboard$/);
    if (m && method === 'POST') {
      return { status: 200, body: { ok: true, ...onboard(user, Number(m[1]), payload) } };
    }
    m = pathname.match(/^\/api\/hr\/recruitment\/onboardings\/(\d+)\/checklist$/);
    if (m && method === 'POST') {
      return { status: 200, body: { ok: true, item: toggleChecklist(user, Number(m[1]), payload) } };
    }

    if (pathname === '/api/hr/probation' && method === 'GET') {
      return { status: 200, body: { ok: true, list: probationRows(user, payload) } };
    }
    m = pathname.match(/^\/api\/hr\/probation\/(\d+)$/);
    if (m && method === 'GET') {
      return { status: 200, body: { ok: true, ...probationDetail(user, Number(m[1])) } };
    }
    m = pathname.match(/^\/api\/hr\/probation\/(\d+)\/reviews$/);
    if (m && method === 'POST') {
      return { status: 200, body: { ok: true, item: saveReview(user, Number(m[1]), payload) } };
    }
    m = pathname.match(/^\/api\/hr\/probation\/(\d+)\/decision$/);
    if (m && method === 'POST') {
      return { status: 200, body: { ok: true, ...decideProbation(user, Number(m[1]), payload) } };
    }

    if (pathname === '/api/hr/contracts/batch' && method === 'POST') {
      return { status: 201, body: { ok: true, ...batchContracts(user, payload) } };
    }
    if (pathname === '/api/hr/contracts/templates') {
      if (method === 'GET') return { status: 200, body: { ok: true, list: listTemplates(user) } };
      if (method === 'POST') return { status: 201, body: { ok: true, ...saveTemplate(user, payload) } };
    }
    m = pathname.match(/^\/api\/hr\/contracts\/templates\/(\d+)$/);
    if (m && (method === 'PATCH' || method === 'POST')) {
      return { status: 200, body: { ok: true, ...saveTemplate(user, payload, Number(m[1])) } };
    }
    m = pathname.match(/^\/api\/hr\/contracts\/(\d+)\/render$/);
    if (m && method === 'POST') {
      return { status: 200, body: { ok: true, ...renderContract(user, Number(m[1]), payload) } };
    }
    m = pathname.match(/^\/api\/hr\/contracts\/(\d+)\/document$/);
    if (m && method === 'GET') {
      return { status: 200, body: { ok: true, ...getContractDocument(user, Number(m[1])) } };
    }
    m = pathname.match(/^\/api\/hr\/contracts\/(\d+)\/renew$/);
    if (m && method === 'POST') {
      return { status: 200, body: { ok: true, item: renewContract(user, Number(m[1]), payload) } };
    }

    if (pathname === '/api/hr/tasks' && method === 'GET') {
      return { status: 200, body: { ok: true, list: listTasks(user, payload) } };
    }
    m = pathname.match(/^\/api\/hr\/tasks\/(\d+)\/done$/);
    if (m && method === 'POST') {
      return { status: 200, body: { ok: true, item: completeTask(user, Number(m[1])) } };
    }

    return null;
  }

  function matches(pathname) {
    return (
      pathname.startsWith('/api/hr/recruitment') ||
      pathname.startsWith('/api/hr/talent-pool') ||
      pathname.startsWith('/api/hr/benefits') ||
      pathname.startsWith('/api/hr/probation') ||
      pathname.startsWith('/api/hr/contracts') ||
      pathname === '/api/hr/my/contracts' ||
      pathname === '/api/hr/tasks' ||
      pathname.startsWith('/api/hr/tasks/')
    );
  }

  return { handle, matches, ensureAllTasks, summary };
}

module.exports = { createTalentApi };