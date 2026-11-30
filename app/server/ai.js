'use strict';

const { errors } = require('./errors');

function pad(n) { return String(n).padStart(2, '0'); }
function todayStr(clock) {
  const d = clock ? clock() : new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
function round(n, digits) {
  const p = Math.pow(10, digits == null ? 2 : digits);
  return Math.round((Number(n) + Number.EPSILON) * p) / p;
}
function money(n) { return '¥' + round(n, 0).toLocaleString('zh-CN'); }

const TOOL_LABEL = {
  get_leave_balance: 'get_leave_balance',
  query_attendance_stat: 'query_attendance_stat',
  get_pending_approvals: 'get_pending_approvals',
  count_dept_employees: 'count_dept_employees',
  query_salary_overview: 'query_salary_overview',
  submit_leave: 'submit_leave',
  export_report: 'export_report'
};

function createAiApi({ db, clock }) {
  const q = {
    profile: db.prepare('SELECT * FROM employees WHERE user_id = ?'),
    balances: db.prepare('SELECT type, total, used FROM leave_balances WHERE employee_id = ? AND year = ?'),
    ownSummary: db.prepare(
      `SELECT COUNT(*) AS workdays,
              SUM(CASE WHEN status = '正常' THEN 1 ELSE 0 END) AS normal,
              SUM(CASE WHEN status = '迟到' THEN 1 ELSE 0 END) AS late,
              SUM(CASE WHEN status = '早退' THEN 1 ELSE 0 END) AS early,
              SUM(CASE WHEN status = '缺卡' THEN 1 ELSE 0 END) AS missing,
              SUM(CASE WHEN status = '请假' THEN 1 ELSE 0 END) AS leave,
              COALESCE(SUM(late_minutes), 0) AS lateMin
         FROM attendance_records WHERE employee_id = ? AND work_date >= ? AND work_date <= ?`
    ),
    lateRank: db.prepare(
      `SELECT e.name, e.dept_name, COUNT(r.id) AS lateCount, COALESCE(SUM(r.late_minutes), 0) AS lateMin
         FROM attendance_records r JOIN employees e ON e.id = r.employee_id
        WHERE r.work_date >= ? AND r.work_date <= ? AND r.status = '迟到'
        GROUP BY r.employee_id ORDER BY lateCount DESC, lateMin DESC LIMIT 5`
    ),
    pendingManager: db.prepare(
      `SELECT COUNT(*) AS n FROM leave_applies la JOIN employees e ON e.id = la.employee_id
        WHERE la.status = '待部门经理' AND e.dept_id = ?`
    ),
    pendingHr: db.prepare("SELECT COUNT(*) AS n FROM leave_applies WHERE status = '待HR'"),
    deptCount: db.prepare(
      `SELECT COALESCE(dept_name, '未分配') AS dept, COUNT(*) AS n FROM employees
        WHERE status != '已离职' GROUP BY dept_name ORDER BY n DESC`
    ),
    total: db.prepare("SELECT COUNT(*) AS n FROM employees WHERE status != '已离职'"),
    payroll: db.prepare(
      `SELECT COUNT(*) AS n, COALESCE(SUM(gross), 0) AS gross, COALESCE(SUM(net), 0) AS net,
              SUM(CASE WHEN status = '已发放' THEN 1 ELSE 0 END) AS paid
         FROM salary_records WHERE month = ?`
    )
  };

  function summaryText(role, profile) {
    const month = todayStr(clock).slice(0, 7);
    return { month, role, name: profile ? profile.name : '' };
  }

  function answer(question, user) {
    const text = String(question || '').trim();
    if (!text) throw errors.badRequest('请输入要咨询的问题');
    if (text.length > 300) throw errors.badRequest('问题过长，请精简到 300 字以内');
    const today = todayStr(clock);
    const month = today.slice(0, 7);
    const year = Number(today.slice(0, 4));
    const profile = q.profile.get(user.id);
    const adminLike = user.role === 'HR' || user.role === 'ADMIN' || user.role === 'GM';
    const managerLike = user.role === 'MANAGER' || adminLike;
    const base = { role: user.role, today, tool: null };

    if (/(年假|余额|假期|调休|病假|事假)/.test(text) && /(还有|多少|剩余|余额|查)/.test(text)) {
      if (!profile) throw errors.notFound('未找到员工档案');
      const rows = q.balances.all(profile.id, year);
      const label = { annual: '年假', personal: '事假', sick: '病假', comp: '调休', marriage: '婚假' };
      base.tool = TOOL_LABEL.get_leave_balance;
      return {
        ...base,
        intent: 'leave_balance',
        title: '你的假期余额',
        text: `截至 ${today}，你在 ${year} 年的假期余额如下。`,
        columns: ['类型', '总额度', '已使用', '剩余'],
        rows: rows.map((r) => [label[r.type] || r.type, `${r.total} 天`, `${r.used} 天`, `${round(r.total - r.used, 1)} 天`]),
        note: '余额在请假审批通过后实时扣减。'
      };
    }

    if (/(迟到|考勤|出勤|缺卡|早退)/.test(text)) {
      base.tool = TOOL_LABEL.query_attendance_stat;
      if (managerLike) {
        const rows = q.lateRank.all(`${month}-01`, today);
        return {
          ...base,
          intent: 'attendance_stat',
          title: `${month} 迟到达人`,
          text: rows.length ? `本月（截至 ${today}）团队迟到次数排名如下。` : `本月（截至 ${today}）团队没有迟到记录。`,
          columns: ['员工', '部门', '迟到次数', '累计迟到'],
          rows: rows.map((r) => [r.name, r.dept_name || '—', `${r.lateCount} 次`, `${r.lateMin} 分钟`]),
          note: '统计口径：状态为「迟到」的打卡记录。'
        };
      }
      if (!profile) throw errors.notFound('未找到员工档案');
      const s = q.ownSummary.get(profile.id, `${month}-01`, today);
      return {
        ...base,
        intent: 'attendance_stat',
        title: '你的本月考勤',
        text: `本月（截至 ${today}）你的考勤汇总如下。`,
        columns: ['正常', '迟到', '早退', '缺卡', '请假'],
        rows: [[s.normal || 0, s.late || 0, s.early || 0, s.missing || 0, s.leave || 0]],
        note: `累计迟到 ${s.lateMin || 0} 分钟。`
      };
    }

    if (/(待办|审批|待审|要批)/.test(text)) {
      base.tool = TOOL_LABEL.get_pending_approvals;
      if (user.role === 'MANAGER') {
        const n = profile ? (q.pendingManager.get(profile.dept_id) || {}).n || 0 : 0;
        return { ...base, intent: 'pending', title: '你的待办审批', text: `当前有 ${n} 条请假申请等待你一审。`, note: '可在「请假审批」页面处理。' };
      }
      if (adminLike) {
        const n = (q.pendingHr.get() || {}).n || 0;
        return { ...base, intent: 'pending', title: '人事待终审', text: `当前有 ${n} 条请假申请等待人事终审。`, note: '可在「请假审批」页面处理。' };
      }
      return { ...base, intent: 'pending', title: '审批权限', text: '普通员工没有待办审批；请假申请会先到部门经理，再到人事。' };
    }

    if (/(多少人|人数|部门|组织|结构)/.test(text)) {
      base.tool = TOOL_LABEL.count_dept_employees;
      const rows = q.deptCount.all();
      const total = (q.total.get() || {}).n || 0;
      return {
        ...base,
        intent: 'headcount',
        title: '在职人员分布',
        text: `当前在职 ${total} 人，按部门分布如下。`,
        columns: ['部门', '人数'],
        rows: rows.map((r) => [r.dept, r.n]),
        note: '已离职人员不计入。'
      };
    }

    if (/(工资|薪资|薪酬|实发|人力成本)/.test(text)) {
      base.tool = TOOL_LABEL.query_salary_overview;
      if (!adminLike) {
        return { ...base, intent: 'salary_denied', title: '薪资数据受权限保护', text: '只有人事与运维可以查看薪资汇总；你的工资条可在「我的薪资」中查看。' };
      }
      const p = q.payroll.get(month) || {};
      return {
        ...base,
        intent: 'salary',
        title: `${month} 薪资概览`,
        text: `本月已生成 ${p.n || 0} 条工资记录，其中已发放 ${p.paid || 0} 条。`,
        columns: ['应发合计', '实发合计', '人均实发'],
        rows: [[money(p.gross || 0), money(p.net || 0), money(p.n ? p.net / p.n : 0)]],
        note: '明细与发放操作在「薪资管理」页面；单条工资查看需在运维控制台填写原因并留痕。'
      };
    }

    if (/(请假|怎么请|提交申请)/.test(text)) {
      base.tool = TOOL_LABEL.submit_leave;
      return {
        ...base,
        intent: 'leave_help',
        title: '发起请假',
        text: '请假需要填写类型、起止日期与事由；提交后先由部门经理一审，再由人事终审，余额在终审通过后扣减。',
        note: '点击下方按钮打开请假表单。',
        action: { label: '发起请假', act: 'new-leave' }
      };
    }

    if (/(报表|导出|统计)/.test(text)) {
      base.tool = TOOL_LABEL.export_report;
      return {
        ...base,
        intent: 'report_help',
        title: '报表与导出',
        text: '统计报表支持按当前数据范围导出 CSV 与 JSON；人事与运维可查看成本口径，经理只看到团队数据。',
        note: '前往「统计报表」页面导出。'
      };
    }

    return {
      ...base,
      intent: 'help',
      title: '我可以查这些',
      text: '试试问我：我的年假余额、本月谁迟到最多、还有多少待审批、各部门多少人、本月薪资概览。',
      note: '回答来自系统实时数据，不调用外部大模型。'
    };
  }

  function handle({ user, body }) {
    if (!user) throw errors.unauthorized('请先登录');
    const started = Date.now();
    const result = answer(body && body.question, user);
    return {
      status: 200,
      body: {
        ok: true,
        mode: 'local-data',
        tookMs: Date.now() - started,
        ...result
      }
    };
  }

  return { handle };
}

module.exports = { createAiApi, TOOL_LABEL };
