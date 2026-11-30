'use strict';

/**
 * 总经理（GM）域接口：只读的经营视角。
 * 与人事的区别：看“面和趋势”，不看“点和明细”；不做日常事务，只处理规则外例外。
 */

const { errors } = require('./errors');
const { todayStr, addDays, round2, salaryNumbers } = require('./employee');

const PLAN_BY_DEPT = { 1: 3, 2: 5, 3: 14, 31: 5, 32: 4, 33: 3, 4: 6, 5: 4 };
const DEFAULT_BUDGET = 470000;
const CONTRACT_WARN_DAYS = 30;
const PROBATION_WARN_DAYS = 15;
const BIG_LEAVE_DAYS = 3;
const BIG_RAISE_RATE = 0.15;

function monthOf(date) {
  return String(date).slice(0, 7);
}

function shiftMonth(month, delta) {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function daysBetween(from, to) {
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return 0;
  return Math.round((b - a) / 86400000);
}

/** 演示数据：编制与预算（仅补齐空值，不覆盖已有配置） */
function ensureGmSeed(db, logger) {
  const depts = db.prepare('SELECT id, name, plan_headcount FROM departments').all();
  const setPlan = db.prepare('UPDATE departments SET plan_headcount = ? WHERE id = ?');
  let planned = 0;
  for (const dept of depts) {
    if (Number(dept.plan_headcount) > 0) continue;
    const plan = PLAN_BY_DEPT[Number(dept.id)];
    if (plan) {
      setPlan.run(plan, dept.id);
      planned += 1;
    }
  }

  const month = monthOf(todayStr());
  const has = db.prepare('SELECT COUNT(*) AS n FROM budgets').get();
  if (Number(has.n) === 0) {
    const insert = db.prepare('INSERT OR IGNORE INTO budgets (month, amount, note, updated_at) VALUES (?, ?, ?, ?)');
    for (let i = 0; i < 6; i += 1) {
      const m = shiftMonth(month, -i);
      insert.run(m, DEFAULT_BUDGET, '月度人力预算（演示）', Date.now());
    }
  } else {
    db.prepare("UPDATE budgets SET amount = ? WHERE note = '月度人力预算（演示）' AND amount <> ?").run(DEFAULT_BUDGET, DEFAULT_BUDGET);
  }
  if (planned && logger) logger.info(`[gm] 已补 ${planned} 个部门的编制人数`);

  backfillSalaries(db, month, logger);
  fillEducation(db, logger);
  seedDecisions(db, logger);
  ensureFinanceSeed(db, logger);
}

/** 补两条“规则外”演示事项：一条超长请假、一条大额调薪，让审批决策页不为空 */
function seedDecisions(db, logger) {
  const hasBigLeave = db.prepare('SELECT COUNT(*) AS n FROM leave_applies WHERE days >= ?').get(BIG_LEAVE_DAYS);
  if (Number(hasBigLeave.n) === 0) {
    const emp = db
      .prepare("SELECT * FROM employees WHERE emp_no = 'ZH0013' AND status <> '已离职' LIMIT 1")
      .get() || db.prepare("SELECT * FROM employees WHERE status <> '已离职' ORDER BY id LIMIT 1 OFFSET 3").get();
    if (emp) {
      const start = addDays(todayStr(), 7);
      const id = `LV${todayStr().replace(/-/g, '')}900`;
      db.prepare(
        `INSERT OR IGNORE INTO leave_applies
          (id, employee_id, type, start_date, end_date, days, half, reason, status, applied_at, created_at)
         VALUES (?, ?, '年假', ?, ?, 5, 0, ?, '待HR', ?, ?)`
      ).run(
        id,
        emp.id,
        start,
        addDays(start, 6),
        '家里长辈住院需要陪护，已与团队对齐排期，假期内保持手机畅通。',
        `${todayStr()} 09:12`,
        Date.now()
      );
      const records = [
        ['部门经理', findApproverName(db, 'MANAGER'), '已通过', `${todayStr()} 10:05`, '排期已确认，同意。'],
        ['人事专员', findApproverName(db, 'HR'), '待处理', null, null],
      ];
      const insert = db.prepare(
        'INSERT INTO leave_approvals (apply_id, step, role, approver_name, action, comment, acted_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
      );
      records.forEach((r, i) => insert.run(id, i + 1, r[0], r[1], r[2], r[3], r[4]));
      if (logger) logger.info('[gm] 已补 1 条规则外请假（5 天，待人事终审）');
    }
  }

  const hasBigRaise = db.prepare('SELECT COUNT(*) AS n FROM salary_adjustments').get();
  if (Number(hasBigRaise.n) === 0) {
    const emp = db
      .prepare("SELECT * FROM employees WHERE position LIKE '%组长%' AND status <> '已离职' ORDER BY id LIMIT 1")
      .get();
    if (emp) {
      const beforeBase = Number(emp.base_salary || 0);
      const beforePost = Number(emp.post_salary || 0);
      const beforeAllow = Number(emp.allowance || 0);
      const afterBase = round2(beforeBase * 1.25);
      db.prepare(
        `INSERT INTO salary_adjustments
          (employee_id, before_base, before_post, before_allowance, base, post, allowance,
           reason, effective_date, operator_id, operator_name, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`
      ).run(
        emp.id,
        beforeBase,
        beforePost,
        beforeAllow,
        afterBase,
        beforePost,
        beforeAllow,
        '晋升为组长，职责范围扩大到 5 人团队，薪酬同步上调 25%。',
        shiftMonth(monthOf(todayStr()), 1) + '-01',
        findApproverName(db, 'HR'),
        Date.now()
      );
      if (logger) logger.info('[gm] 已补 1 条大额调薪记录（+20%）');
    }
  }
}

function findApproverName(db, role) {
  const row = db.prepare("SELECT name FROM users WHERE role = ? AND status = 'active' ORDER BY id LIMIT 1").get(role);
  return row ? row.name : role === 'HR' ? '人事专员' : '部门经理';
}

/** 补齐学历字段（演示数据），否则经营报表的“学历分布”整块显示未填写 */
function fillEducation(db, logger) {
  const rows = db.prepare("SELECT id FROM employees WHERE status <> '已离职' AND (education IS NULL OR education = '')").all();
  if (!rows.length) return;
  const pool = ['本科', '硕士', '本科', '本科', '大专', '硕士'];
  const update = db.prepare('UPDATE employees SET education = ? WHERE id = ?');
  for (const row of rows) update.run(pool[Number(row.id) % pool.length], row.id);
  if (logger) logger.info(`[gm] 已补 ${rows.length} 名员工的学历字段（演示数据）`);
}

/** 补历史月份工资记录（演示用）：让“近几个月成本趋势”有真实数据而不是空白 */
function backfillSalaries(db, month, logger) {
  const active = db.prepare("SELECT * FROM employees WHERE status <> '已离职'").all();
  const insert = db.prepare(
    `INSERT OR IGNORE INTO salary_records
      (employee_id, month, base, post, perf, allowance, overtime,
       attendance_deduction, leave_deduction, social, fund, tax, gross, net, status, paid_at)
     VALUES (?, ?, ?, ?, ?, ?, 0, 0, 0, ?, ?, ?, ?, ?, '已发放', ?)`
  );
  const has = db.prepare('SELECT COUNT(*) AS n FROM salary_records WHERE employee_id = ? AND month = ?');
  let added = 0;
  for (let i = 2; i >= 1; i -= 1) {
    const m = shiftMonth(month, -i);
    const paidAt = `${m}-28 10:00`;
    for (const e of active) {
      if (Number(has.get(e.id, m).n) > 0) continue;
      const base = Number(e.base_salary || 0);
      const post = Number(e.post_salary || 0);
      const allowance = Number(e.allowance || 0);
      if (!base) continue;
      const perf = round2(base * 0.15);
      const numbers = salaryNumbers({ base, post, perf, allowance, overtime: 0, attendance_deduction: 0, leave_deduction: 0 });
      insert.run(e.id, m, base, post, perf, allowance, numbers.social, numbers.fund, numbers.tax, numbers.gross, numbers.net, paidAt);
      added += 1;
    }
  }
  if (added && logger) logger.info(`[gm] 已补 ${added} 条历史工资记录（近两月）`);
}

/* ---------------- 经营收支（经济报告） ---------------- */

const FINANCE_START = '2024-01';
// 营收 / 人力 / 其他 的年度基准，配合月度季节性，形成“2024 亏损→2025 持平→2026 盈利”的演示曲线
const FINANCE_BASE = {
  2024: { revenue: 358000, labor: 296000, other: 86000 },
  2025: { revenue: 466000, labor: 346000, other: 91000 },
  2026: { revenue: 556000, labor: 402000, other: 95000 },
};
const SEASON = { 1: 0.96, 2: 0.82, 3: 1.0, 4: 1.02, 5: 1.03, 6: 1.05, 7: 0.94, 8: 0.96, 9: 1.06, 10: 1.04, 11: 1.05, 12: 1.12 };

function laborOfSalaryRows(rows) {
  const gross = rows.reduce((s, r) => s + Number(r.gross || 0), 0);
  const social = rows.reduce((s, r) => s + Number(r.social || 0), 0);
  const fund = rows.reduce((s, r) => s + Number(r.fund || 0), 0);
  return round2(gross + social + fund);
}

/** 演示数据：2024-01 至当月的经营收支，幂等 */
function ensureFinanceSeed(db, logger) {
  const current = monthOf(todayStr());
  const has = db.prepare('SELECT COUNT(*) AS n FROM finance_monthly').get();
  if (Number(has.n) > 0) return;
  const insert = db.prepare(
    'INSERT OR IGNORE INTO finance_monthly (month, revenue, labor_cost, other_expense, note, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
  );
  let added = 0;
  let m = FINANCE_START;
  while (m <= current) {
    const [year, mon] = m.split('-').map(Number);
    const base = FINANCE_BASE[year] || FINANCE_BASE[2026];
    const idx = mon - 1;
    const season = SEASON[mon] || 1;
    const revenue = round2(base.revenue * season * (1 + idx * 0.006));
    let labor = round2(base.labor * (1 + idx * 0.007));
    // 有真实工资记录的月份用真实人力成本，保证与驾驶舱的成本口径一致
    const salaryRows = db.prepare('SELECT * FROM salary_records WHERE month = ?').all(m);
    if (salaryRows.length) labor = laborOfSalaryRows(salaryRows);
    const other = round2(base.other * (1 + idx * 0.004));
    insert.run(m, revenue, labor, other, '经营数据（演示）', Date.now());
    added += 1;
    m = shiftMonth(m, 1);
  }
  if (added && logger) logger.info(`[gm] 已补 ${added} 个月的经营收支数据`);
}

function createGmApi({ db, clock, logger }) {
  const now = () => (clock ? clock() : new Date());
  const today = () => todayStr();

  function requireGm(user) {
    if (!user) throw errors.unauthorized('请先登录');
    if (!['GM', 'ADMIN'].includes(user.role)) throw errors.forbidden('仅总经理可以访问经营数据');
  }

  const stmts = {
    active: db.prepare("SELECT * FROM employees WHERE status <> '已离职' ORDER BY dept_id, id"),
    all: db.prepare('SELECT * FROM employees ORDER BY dept_id, id'),
    depts: db.prepare('SELECT * FROM departments ORDER BY sort, id'),
    salaryMonth: db.prepare('SELECT * FROM salary_records WHERE month = ?'),
    salaryRange: db.prepare('SELECT month, SUM(gross) AS gross, COUNT(*) AS n FROM salary_records WHERE month >= ? GROUP BY month ORDER BY month'),
    budgets: db.prepare('SELECT * FROM budgets ORDER BY month'),
    contracts: db.prepare(
      "SELECT c.*, e.name, e.emp_no, e.dept_name FROM employee_contracts c JOIN employees e ON e.id = c.employee_id " +
      "WHERE e.status <> '已离职' AND c.end_date IS NOT NULL ORDER BY c.end_date"
    ),
    pendingLeaves: db.prepare("SELECT * FROM leave_applies WHERE status LIKE '待%' ORDER BY applied_at"),
    bigLeaves: db.prepare('SELECT * FROM leave_applies WHERE days >= ? ORDER BY applied_at DESC LIMIT 20'),
    raises: db.prepare(
      'SELECT a.*, e.name, e.emp_no, e.dept_name FROM salary_adjustments a JOIN employees e ON e.id = a.employee_id ' +
      'ORDER BY a.created_at DESC LIMIT 20'
    ),
    monthAttendance: db.prepare('SELECT * FROM attendance_records WHERE work_date LIKE ?'),
  };

  function employeeMap() {
    const map = new Map();
    for (const e of stmts.all.all()) map.set(e.id, e);
    return map;
  }

  function deptChildren(rows, id) {
    return rows.filter((d) => String(d.parent_id) === String(id));
  }

  function subtreeIds(depts, id) {
    const out = [Number(id)];
    for (const child of deptChildren(depts, id)) out.push(...subtreeIds(depts, child.id));
    return out;
  }

  function costOfMonth(month) {
    const rows = stmts.salaryMonth.all(month);
    const gross = round2(rows.reduce((s, r) => s + (r.gross || 0), 0));
    const social = round2(rows.reduce((s, r) => s + (r.social || 0), 0));
    const fund = round2(rows.reduce((s, r) => s + (r.fund || 0), 0));
    return { rows, gross, social, fund, employer: round2(gross + social + fund) };
  }

  function topDepts(depts) {
    return depts.filter((d) => String(d.parent_id) === '0' && Number(d.id) !== 9999);
  }

  function attendanceOfMonth(month, active) {
    const rows = stmts.monthAttendance.all(`${month}%`);
    const todayIso = today();
    const counts = { normal: 0, late: 0, early: 0, missing: 0, leave: 0, present: 0, absent: 0 };
    const dates = new Set();
    const people = new Set();
    for (const row of rows) {
      if (row.work_date > todayIso) continue;
      dates.add(row.work_date);
      people.add(row.employee_id);
      if (row.status === '正常') counts.normal += 1;
      else if (row.status === '迟到') counts.late += 1;
      else if (row.status === '早退') counts.early += 1;
      else if (row.status === '缺卡') counts.missing += 1;
      else if (row.status === '请假') counts.leave += 1;
    }
    counts.present = counts.normal + counts.late + counts.early;
    const recorded = counts.normal + counts.late + counts.early + counts.missing + counts.leave;
    const workdays = dates.size;
    const expected = Math.max(1, workdays * Math.max(1, people.size));
    return {
      ...counts,
      workdays,
      expected,
      recorded,
      rate: round2((counts.present / Math.max(1, recorded)) * 100),
      missingRate: round2(((counts.missing + counts.absent) / Math.max(1, recorded)) * 100),
    };
  }

  function risks(active, depts) {
    const iso = today();
    const limit30 = addDays(iso, CONTRACT_WARN_DAYS);
    const limit15 = addDays(iso, PROBATION_WARN_DAYS);

    const contracts = stmts.contracts
      .all()
      .filter((c) => c.end_date && c.end_date >= iso && c.end_date <= limit30)
      .map((c) => ({
        id: c.id,
        employeeId: c.employee_id,
        name: c.name,
        empNo: c.emp_no,
        deptName: c.dept_name,
        endDate: c.end_date,
        days: daysBetween(iso, c.end_date),
      }));

    const probation = active
      .filter((e) => e.status === '试用' && e.hire_date)
      .map((e) => ({ id: e.id, name: e.name, empNo: e.emp_no, deptName: e.dept_name, hireDate: e.hire_date, days: daysBetween(e.hire_date, iso) }))
      .filter((e) => e.days >= 60)
      .map((e) => ({ ...e, overdue: e.days > 90 }));

    const emptyDepts = topDepts(depts)
      .filter((d) => !d.manager_id)
      .map((d) => ({ id: Number(d.id), name: d.name, headcount: active.filter((e) => Number(e.dept_id) === Number(d.id)).length }));

    const abnormal = active
      .map((e) => {
        const rows = db
          .prepare("SELECT * FROM attendance_records WHERE employee_id = ? AND work_date LIKE ? AND status IN ('迟到','缺卡','早退')")
          .all(e.id, `${monthOf(iso)}%`);
        return { id: e.id, name: e.name, empNo: e.emp_no, deptName: e.dept_name, count: rows.length };
      })
      .filter((e) => e.count >= 2)
      .sort((a, b) => b.count - a.count)
      .slice(0, 8);

    const month = monthOf(iso);
    const cost = costOfMonth(month);
    const budgetRow = db.prepare('SELECT * FROM budgets WHERE month = ?').get(month);
    const budget = budgetRow ? budgetRow.amount : 0;
    const budgetOver = budget > 0 && cost.employer > budget;

    return {
      contracts: { count: contracts.length, items: contracts },
      probation: { count: probation.length, items: probation },
      emptyDepts: { count: emptyDepts.length, items: emptyDepts },
      abnormal: { count: abnormal.length, items: abnormal },
      budget: { count: budgetOver ? 1 : 0, budget, actual: cost.employer, rate: budget ? round2((cost.employer / budget) * 100) : 0 },
      total: contracts.length + probation.length + emptyDepts.length + (abnormal.length ? 1 : 0) + (budgetOver ? 1 : 0),
    };
  }

  function overview() {
    const iso = today();
    const month = monthOf(iso);
    const all = stmts.all.all();
    const active = all.filter((e) => e.status !== '已离职');
    const probation = active.filter((e) => e.status === '试用');
    const pendingLeave = active.filter((e) => e.status === '待离职');
    const depts = stmts.depts.all();

    const plan = topDepts(depts).reduce((s, d) => s + Number(d.plan_headcount || 0), 0);
    const openings = Math.max(0, plan - active.length);

    const cost = costOfMonth(month);
    const budgetRow = db.prepare('SELECT * FROM budgets WHERE month = ?').get(month);
    const budget = budgetRow ? budgetRow.amount : 0;

    const trend = [];
    for (let i = 5; i >= 0; i -= 1) {
      const m = shiftMonth(month, -i);
      const c = costOfMonth(m);
      const b = db.prepare('SELECT * FROM budgets WHERE month = ?').get(m);
      if (!c.rows.length) continue;
      trend.push({
        month: m,
        gross: c.gross,
        employer: c.employer,
        budget: b ? b.amount : 0,
        headcount: c.rows.length,
        rate: b && b.amount ? round2((c.employer / b.amount) * 100) : 0,
      });
    }

    const byDept = topDepts(depts)
      .map((d) => {
        const ids = subtreeIds(depts, d.id);
        const people = active.filter((e) => ids.includes(Number(e.dept_id)));
        const rows = cost.rows.filter((r) => people.some((p) => p.id === r.employee_id));
        const gross = round2(rows.reduce((s, r) => s + (r.gross || 0), 0));
        return {
          deptId: Number(d.id),
          dept: d.name,
          parentId: Number(d.parent_id),
          headcount: people.length,
          plan: Number(d.plan_headcount || 0),
          fillRate: Number(d.plan_headcount) ? round2((people.length / Number(d.plan_headcount)) * 100) : 0,
          gross,
          perCapita: people.length ? round2(gross / people.length) : 0,
        };
      })
      .sort((a, b) => b.gross - a.gross);

    const joined = all.filter((e) => e.hire_date && e.hire_date >= addDays(iso, -365));
    const left = all.filter((e) => e.status === '已离职' && e.leave_date && e.leave_date >= addDays(iso, -365));
    const avgHeadcount = Math.max(1, Math.round((active.length + (active.length + left.length)) / 2));
    const turnoverRate = round2((left.length / avgHeadcount) * 100);
    const attendance = attendanceOfMonth(month, active);

    return {
      month,
      today: iso,
      people: {
        active: active.length,
        probation: probation.length,
        pendingLeave: pendingLeave.length,
        plan,
        openings,
        fillRate: plan ? round2((active.length / plan) * 100) : 0,
        managers: topDepts(depts).filter((d) => d.manager_id).length,
        deptCount: topDepts(depts).length,
      },
      cost: {
        gross: cost.gross,
        employer: cost.employer,
        budget,
        budgetRate: budget ? round2((cost.employer / budget) * 100) : 0,
        remaining: round2(budget - cost.employer),
        perCapita: active.length ? round2(cost.employer / active.length) : 0,
        runs: cost.rows.length,
      },
      attendance,
      turnover: { joined: joined.length, left: left.length, rate: turnoverRate },
      trend,
      byDept,
      risks: risks(active, depts),
      finance: financeSummary(month),
    };
  }

  function reports(payload) {
    const month = String(payload.month || monthOf(today()));
    const data = overview();
    return {
      month,
      period: { from: `${month}-01`, to: month === monthOf(today()) ? today() : `${month}-31` },
      cost: data.cost,
      trend: data.trend,
      byDept: data.byDept,
      structure: {
        byStatus: countBy(stmts.all.all(), (e) => e.status),
        byLevel: countBy(stmts.active.all(), (e) => (e.level ? String(e.level).charAt(0) : '未定级')),
        byTenure: countBy(stmts.active.all(), (e) => {
          const years = e.hire_date ? -daysBetween(today(), e.hire_date) / 365 : 0;
          if (years < 1) return '不满 1 年';
          if (years < 3) return '1–3 年';
          if (years < 5) return '3–5 年';
          return '5 年以上';
        }),
        byEducation: countBy(stmts.active.all(), (e) => e.education || '未填写'),
      },
      headcount: data.people,
      attendance: data.attendance,
      turnover: data.turnover,
      finance: data.finance,
    };
  }

  /* ---------------- 经济报告：收入 / 支出 / 盈亏 ---------------- */

  function shapeFinance(row) {
    const revenue = round2(Number(row.revenue || 0));
    const laborCost = round2(Number(row.labor_cost || 0));
    const otherExpense = round2(Number(row.other_expense || 0));
    const expense = round2(laborCost + otherExpense);
    const profit = round2(revenue - expense);
    return {
      month: row.month,
      revenue,
      laborCost,
      otherExpense,
      expense,
      profit,
      margin: revenue ? round2((profit / revenue) * 100) : 0,
      status: profit >= 0 ? '盈利' : '亏损',
    };
  }

  function financeTotals(list) {
    const sum = (k) => round2(list.reduce((s, x) => s + x[k], 0));
    const revenue = sum('revenue');
    const laborCost = sum('laborCost');
    const otherExpense = sum('otherExpense');
    const expense = sum('expense');
    const profit = sum('profit');
    const best = list.reduce((a, b) => (!a || b.profit > a.profit ? b : a), null);
    const worst = list.reduce((a, b) => (!a || b.profit < a.profit ? b : a), null);
    return {
      months: list.length,
      revenue,
      laborCost,
      otherExpense,
      expense,
      profit,
      margin: revenue ? round2((profit / revenue) * 100) : 0,
      status: profit >= 0 ? '盈利' : '亏损',
      profitableMonths: list.filter((x) => x.profit >= 0).length,
      lossMonths: list.filter((x) => x.profit < 0).length,
      best: best ? { month: best.month, profit: best.profit } : null,
      worst: worst ? { month: worst.month, profit: worst.profit } : null,
    };
  }

  function financeRows(year, ceil) {
    return db
      .prepare('SELECT * FROM finance_monthly WHERE month LIKE ? AND month <= ? ORDER BY month')
      .all(`${year}-%`, ceil)
      .map(shapeFinance);
  }

  function finance(payload) {
    const current = monthOf(today());
    const years = db
      .prepare('SELECT DISTINCT substr(month, 1, 4) AS y FROM finance_monthly ORDER BY y')
      .all()
      .map((r) => Number(r.y));
    const thisYear = Number(current.slice(0, 4));
    const wanted = Number(payload.year);
    const year = years.includes(wanted) ? wanted : years.includes(thisYear) ? thisYear : years[years.length - 1] || thisYear;

    const monthly = financeRows(year, current);
    const summary = financeTotals(monthly);
    const yearly = years.map((y) => ({ year: y, ...financeTotals(financeRows(y, current)) }));

    // 同比：与上一年相同月份数对比
    const prevList = financeRows(year - 1, current).slice(0, monthly.length);
    const prev = financeTotals(prevList);
    const yoy = prev.months
      ? {
          revenue: prev.revenue ? round2(((summary.revenue - prev.revenue) / prev.revenue) * 100) : 0,
          expense: prev.expense ? round2(((summary.expense - prev.expense) / prev.expense) * 100) : 0,
          profit: prev.profit ? round2(((summary.profit - prev.profit) / Math.abs(prev.profit)) * 100) : 0,
        }
      : null;

    return {
      year,
      years,
      today: current,
      monthly,
      summary,
      yearly,
      yoy,
      prev: prev.months ? { year: year - 1, ...prev } : null,
    };
  }

  function financeSummary(month) {
    const row = db.prepare('SELECT * FROM finance_monthly WHERE month = ?').get(month);
    if (!row) return null;
    const cur = shapeFinance(row);
    const ytd = financeRows(month.slice(0, 4), month);
    return { ...cur, ytd: financeTotals(ytd) };
  }

  function countBy(rows, keyOf) {
    const out = {};
    for (const row of rows) {
      const k = keyOf(row);
      out[k] = (out[k] || 0) + 1;
    }
    return Object.entries(out).map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count);
  }

  function approvals() {
    const iso = today();
    const leaves = stmts.bigLeaves.all(BIG_LEAVE_DAYS).map((row) => {
      const e = db.prepare('SELECT name, emp_no, dept_name, position FROM employees WHERE id = ?').get(row.employee_id) || {};
      return {
        id: row.id,
        kind: 'leave',
        title: `${e.name || '员工'} · ${row.type}`,
        sub: `${e.dept_name || ''} · ${row.start_date} → ${row.end_date} · ${row.days} 天`,
        reason: row.reason,
        status: row.status,
        days: row.days,
        appliedAt: row.applied_at,
        overdue: /^待/.test(row.status) && row.start_date < iso,
      };
    });

    const raises = stmts.raises.all().map((row) => {
      const before = Number(row.before_base || 0) + Number(row.before_post || 0) + Number(row.before_allowance || 0);
      const after = Number(row.base || 0) + Number(row.post || 0) + Number(row.allowance || 0);
      const rate = before ? round2(((after - before) / before) * 100) : 0;
      return {
        id: row.id,
        kind: 'raise',
        title: `${row.name || '员工'} · 调薪`,
        sub: `${row.dept_name || ''} · 生效 ${row.effective_date}`,
        reason: row.reason,
        status: '已生效',
        before,
        after,
        rate,
        big: Math.abs(rate) >= BIG_RAISE_RATE * 100,
        appliedAt: row.created_at ? new Date(row.created_at).toISOString().slice(0, 10) : '',
      };
    }).filter((r) => r.big);

    return {
      leaves: { count: leaves.length, items: leaves },
      raises: { count: raises.length, items: raises },
      total: leaves.length + raises.length,
      rule: { bigLeaveDays: BIG_LEAVE_DAYS, bigRaiseRate: BIG_RAISE_RATE * 100 },
    };
  }

  function handle({ user, pathname, method, body }) {
    requireGm(user);
    if (method !== 'GET' && method !== 'POST') throw errors.badRequest('不支持的请求方法');

    if (pathname === '/api/gm/overview') return { status: 200, body: { ok: true, ...overview() } };
    if (pathname === '/api/gm/risks') return { status: 200, body: { ok: true, ...overview().risks } };
    if (pathname === '/api/gm/approvals') return { status: 200, body: { ok: true, ...approvals() } };
    if (pathname === '/api/gm/reports') return { status: 200, body: { ok: true, ...reports(body || {}) } };
    if (pathname === '/api/gm/finance') return { status: 200, body: { ok: true, ...finance(body || {}) } };

    throw errors.notFound('接口不存在');
  }

  return { handle, ensureSeed: () => ensureGmSeed(db, logger) };
}

module.exports = { createGmApi, ensureGmSeed };