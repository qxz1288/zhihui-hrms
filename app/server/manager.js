'use strict';

/**
 * 部门经理端业务：团队概览、请假一审、团队考勤、部门报表。
 *
 * 边界（来自《角色功能清单》）：
 * - 只能看本部门及下属组；
 * - 不返回任何薪资字段；
 * - 请假只能处理"待部门经理"这一步，通过后转人事终审。
 */

const { errors } = require('./errors');

const LEAVE_LABEL = { annual: '年假', personal: '事假', sick: '病假', comp: '调休' };

function pad2(value) {
  return String(value).padStart(2, '0');
}

function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function shiftMonth(month, delta) {
  const [year, mon] = month.split('-').map(Number);
  const date = new Date(year, mon - 1 + delta, 1, 12);
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}`;
}

function monthRange(month) {
  const [year, mon] = month.split('-').map(Number);
  const last = new Date(year, mon, 0, 12).getDate();
  return { start: `${month}-01`, end: `${month}-${pad2(last)}` };
}

function maskPhone(value) {
  const text = String(value || '');
  return text.length >= 11 ? `${text.slice(0, 3)}****${text.slice(-4)}` : text;
}

function maskEmail(value) {
  const text = String(value || '');
  const at = text.indexOf('@');
  if (at <= 0) return text;
  return `${text.slice(0, 1)}***${text.slice(at)}`;
}

function timeText(value) {
  if (!value) return '';
  return String(value).replace('T', ' ').slice(0, 16);
}

function createManagerApi({ db, config, clock, logger }) {
  void config;
  void clock;
  void logger;

  const q = {
    employeeByUser: db.prepare('SELECT * FROM employees WHERE user_id = ?'),
    employeeById: db.prepare('SELECT * FROM employees WHERE id = ?'),
    team: db.prepare('SELECT * FROM employees WHERE dept_id LIKE ? AND id <> ? ORDER BY dept_id, emp_no'),
    leaveById: db.prepare('SELECT * FROM leave_applies WHERE id = ?'),
    approvalsOf: db.prepare('SELECT * FROM leave_approvals WHERE apply_id = ? ORDER BY step'),
    updateStatus: db.prepare('UPDATE leave_applies SET status = ? WHERE id = ?'),
    updateApproval: db.prepare(
      'UPDATE leave_approvals SET action = ?, comment = ?, acted_at = ? WHERE apply_id = ? AND step = 1'
    ),
    insertApproval: db.prepare(
      'INSERT INTO leave_approvals (apply_id, step, role, approver_name, action, comment, acted_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ),
    notify: db.prepare(
      'INSERT INTO notifications (user_id, type, title, body, link, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    ),
    hrUser: db.prepare("SELECT id, name FROM users WHERE role = 'HR' AND status = 'active' ORDER BY id LIMIT 1"),
  };

  function profileOf(user) {
    const profile = q.employeeByUser.get(user.id);
    if (!profile) throw errors.forbidden('当前账号没有员工档案，无法进入经理端');
    return profile;
  }

  function teamOf(profile) {
    const prefix = String(profile.dept_id || '').length <= 1 ? `${profile.dept_id}%` : String(profile.dept_id);
    return q.team.all(prefix, profile.id);
  }

  function ensureMember(profile, employeeId) {
    const member = q.employeeById.get(Number(employeeId));
    if (!member) throw errors.notFound('员工不存在');
    const prefix = String(profile.dept_id || '').length <= 1 ? `${profile.dept_id}%` : String(profile.dept_id);
    if (!String(member.dept_id || '').startsWith(prefix.replace('%', ''))) {
      throw errors.forbidden('只能查看本部门员工');
    }
    return member;
  }

  function notify(userId, type, title, body, link) {
    if (!userId) return;
    q.notify.run(userId, type, title, body, link || '/app', Date.now());
  }

  function leaveView(row, employee, records) {
    return {
      id: row.id,
      employeeId: employee.id,
      employeeName: employee.name,
      empNo: employee.emp_no,
      deptName: employee.dept_name,
      position: employee.position,
      type: row.type,
      typeLabel: LEAVE_LABEL[row.type] || row.type,
      startDate: row.start_date,
      endDate: row.end_date,
      days: Number(row.days || 0),
      half: Boolean(row.half),
      reason: row.reason,
      status: row.status,
      appliedAt: timeText(row.applied_at),
      records: records.map((r) => ({
        step: r.step,
        role: r.role,
        name: r.approver_name,
        action: r.action,
        time: timeText(r.acted_at),
        comment: r.comment || '',
      })),
    };
  }

  function overview(user) {
    const profile = profileOf(user);
    const team = teamOf(profile);
    const month = todayStr().slice(0, 7);
    const today = todayStr();
    const { start, end } = monthRange(month);
    const attendance = db.prepare(
      'SELECT * FROM attendance_records WHERE work_date BETWEEN ? AND ? AND work_date <= ?'
    ).all(start, end, today);
    const byEmp = new Map();
    for (const row of attendance) {
      if (!byEmp.has(row.employee_id)) byEmp.set(row.employee_id, []);
      byEmp.get(row.employee_id).push(row);
    }
    const teamIds = team.map((m) => m.id);
    const pending = db.prepare(
      "SELECT * FROM leave_applies WHERE status = '待部门经理'"
    ).all().filter((row) => teamIds.includes(row.employee_id));

    const members = team.map((member) => {
      const rows = byEmp.get(member.id) || [];
      const todayRow = rows.find((row) => row.work_date === today) || null;
      const present = rows.filter((row) => ['正常', '迟到', '早退', '缺卡'].includes(row.status)).length;
      const late = rows.filter((row) => row.status === '迟到').length;
      const missing = rows.filter((row) => row.status === '缺卡').length;
      const leave = rows.filter((row) => row.status === '请假').length;
      return {
        id: member.id,
        empNo: member.emp_no,
        name: member.name,
        deptId: member.dept_id,
        deptName: member.dept_name,
        position: member.position,
        level: member.level,
        status: member.status,
        hireDate: member.hire_date,
        today: todayRow
          ? { status: todayRow.status, checkIn: todayRow.check_in || '', checkOut: todayRow.check_out || '' }
          : { status: '未打卡', checkIn: '', checkOut: '' },
        month: { present, late, missing, leave },
      };
    });

    const todayRows = attendance.filter((row) => row.work_date === today);
    const lateToday = todayRows.filter((row) => row.status === '迟到').length;
    const missingToday = todayRows.filter((row) => row.status === '缺卡').length;
    const leaveToday = todayRows.filter((row) => row.status === '请假').length;
    const presentToday = todayRows.filter((row) => ['正常', '迟到', '早退', '缺卡'].includes(row.status)).length;
    const rate = team.length ? Math.round((presentToday / team.length) * 100) : 0;

    return {
      ok: true,
      month,
      today,
      team: {
        size: team.length,
        probation: team.filter((m) => m.status === '试用').length,
        lateToday,
        missingToday,
        leaveToday,
        presentToday,
        rate,
      },
      pendingCount: pending.length,
      members,
    };
  }

  function leaves(user, scope) {
    const profile = profileOf(user);
    const team = teamOf(profile);
    const ids = team.map((m) => m.id);
    const rows = db.prepare('SELECT * FROM leave_applies ORDER BY created_at DESC').all()
      .filter((row) => ids.includes(row.employee_id))
      .filter((row) => (scope === 'pending' ? row.status === '待部门经理' : true));
    const applications = rows.map((row) => {
      const employee = q.employeeById.get(row.employee_id);
      return leaveView(row, employee, q.approvalsOf.all(row.id));
    });
    return { ok: true, applications };
  }

  function decide(user, id, action, comment) {
    const profile = profileOf(user);
    const row = q.leaveById.get(String(id));
    if (!row) throw errors.notFound('请假申请不存在');
    const employee = ensureMember(profile, row.employee_id);
    if (row.status !== '待部门经理') throw errors.conflict('该申请已处理，不能重复审批');
    if (action === 'reject' && !String(comment || '').trim()) {
      throw errors.badRequest('请填写驳回原因', { field: 'comment' });
    }

    const now = timeText(new Date().toISOString());
    const nextStatus = action === 'approve' ? '待HR' : '已驳回';
    q.updateApproval.run(action === 'approve' ? '已通过' : '已驳回', comment || null, now, row.id);
    q.updateStatus.run(nextStatus, row.id);
    if (action === 'approve') {
      const hr = q.hrUser.get();
      q.insertApproval.run(row.id, 2, '人事专员', hr ? hr.name : '人事专员', '待处理', null, null);
      notify(hr && hr.id, 'approval', '请假申请待终审', `${employee.name} 的请假已由部门经理通过`, '/app');
    }
    notify(
      employee.user_id,
      'leave',
      action === 'approve' ? '请假已通过部门经理审批' : '请假申请被驳回',
      action === 'approve' ? '申请已转人事终审，请留意通知' : (comment || '请调整后重新提交'),
      '/app'
    );

    const updated = q.leaveById.get(row.id);
    return {
      ok: true,
      message: action === 'approve' ? '已通过，转人事终审' : '已驳回',
      application: leaveView(updated, employee, q.approvalsOf.all(row.id)),
    };
  }

  function attendance(user, date) {
    const profile = profileOf(user);
    const team = teamOf(profile);
    const day = /^\d{4}-\d{2}-\d{2}$/.test(String(date || '')) ? String(date) : todayStr();
    const ids = team.map((m) => m.id);
    const rows = db.prepare('SELECT * FROM attendance_records WHERE work_date = ?').all(day)
      .filter((row) => ids.includes(row.employee_id));
    const map = new Map(rows.map((row) => [row.employee_id, row]));
    const records = team.map((member) => {
      const row = map.get(member.id);
      return {
        employeeId: member.id,
        name: member.name,
        empNo: member.emp_no,
        deptName: member.dept_name,
        checkIn: row ? row.check_in || '' : '',
        checkOut: row ? row.check_out || '' : '',
        status: row ? row.status : '无记录',
        lateMinutes: row ? row.late_minutes : 0,
        earlyMinutes: row ? row.early_minutes : 0,
        note: row ? row.note || '' : '',
      };
    });
    return {
      ok: true,
      date: day,
      records,
      summary: {
        total: team.length,
        present: records.filter((r) => ['正常', '迟到', '早退'].includes(r.status)).length,
        late: records.filter((r) => r.status === '迟到').length,
        missing: records.filter((r) => r.status === '缺卡').length,
        leave: records.filter((r) => r.status === '请假').length,
      },
    };
  }

  function attendanceMonth(user, month) {
    const profile = profileOf(user);
    const team = teamOf(profile);
    const m = /^\d{4}-\d{2}$/.test(String(month || '')) ? String(month) : todayStr().slice(0, 7);
    const { start, end } = monthRange(m);
    const ids = team.map((member) => member.id);
    const rows = db.prepare('SELECT * FROM attendance_records WHERE work_date BETWEEN ? AND ?')
      .all(start, end)
      .filter((row) => ids.includes(row.employee_id));
    return {
      ok: true,
      month: m,
      records: rows.map((row) => ({
        employeeId: row.employee_id,
        date: row.work_date,
        checkIn: row.check_in || '',
        checkOut: row.check_out || '',
        status: row.status,
        lateMinutes: row.late_minutes || 0,
        earlyMinutes: row.early_minutes || 0,
        note: row.note || '',
      })),
    };
  }

  function report(user, month) {
    const profile = profileOf(user);
    const team = teamOf(profile);
    const m = /^\d{4}-\d{2}$/.test(String(month || '')) ? String(month) : todayStr().slice(0, 7);
    const { start, end } = monthRange(m);
    const ids = team.map((member) => member.id);
    const rows = db.prepare('SELECT * FROM attendance_records WHERE work_date BETWEEN ? AND ?')
      .all(start, end)
      .filter((row) => ids.includes(row.employee_id));
    const present = rows.filter((r) => ['正常', '迟到', '早退', '缺卡'].includes(r.status)).length;
    const workdays = new Set(rows.map((r) => r.work_date)).size;
    const leaves = db.prepare('SELECT * FROM leave_applies').all()
      .filter((row) => ids.includes(row.employee_id) && row.start_date >= start && row.start_date <= end);

    const group = (key) => {
      const map = new Map();
      for (const member of team) {
        const value = member[key] || '未设置';
        map.set(value, (map.get(value) || 0) + 1);
      }
      return [...map.entries()].map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value);
    };

    return {
      ok: true,
      month: m,
      structure: {
        total: team.length,
        byStatus: group('status'),
        byDept: group('dept_name'),
        byLevel: group('level'),
      },
      attendance: {
        workdays,
        present,
        late: rows.filter((r) => r.status === '迟到').length,
        missing: rows.filter((r) => r.status === '缺卡').length,
        leave: rows.filter((r) => r.status === '请假').length,
        rate: workdays && team.length ? Math.round((present / (workdays * team.length)) * 100) : 0,
      },
      leaves: {
        total: leaves.length,
        days: leaves.reduce((sum, row) => sum + Number(row.days || 0), 0),
        byType: Object.entries(
          leaves.reduce((acc, row) => {
            acc[row.type] = (acc[row.type] || 0) + 1;
            return acc;
          }, {})
        ).map(([key, value]) => ({ label: LEAVE_LABEL[key] || key, value })),
      },
    };
  }

  function member(user, id) {
    const profile = profileOf(user);
    const employee = ensureMember(profile, id);
    return {
      ok: true,
      member: {
        id: employee.id,
        empNo: employee.emp_no,
        name: employee.name,
        deptName: employee.dept_name,
        position: employee.position,
        level: employee.level,
        status: employee.status,
        hireDate: employee.hire_date,
        phone: maskPhone(employee.phone),
        email: maskEmail(employee.email),
        managerName: profile.name,
      },
      restricted: ['薪资、身份证号、银行卡等字段不对部门经理开放'],
    };
  }

  function handle(req, method, pathname, url, user) {
    if (!pathname.startsWith('/api/manager/')) return null;
    if (!user || (user.role !== 'MANAGER' && user.role !== 'FINANCE')) {
      throw errors.forbidden('仅部门经理可以访问');
    }
    if (method === 'GET' && pathname === '/api/manager/overview') {
      return { status: 200, body: overview(user) };
    }
    if (method === 'GET' && pathname === '/api/manager/leaves') {
      return { status: 200, body: leaves(user, url.searchParams.get('scope') || 'pending') };
    }
    if (method === 'GET' && pathname === '/api/manager/attendance') {
      const month = url.searchParams.get('month');
      return { status: 200, body: month ? attendanceMonth(user, month) : attendance(user, url.searchParams.get('date')) };
    }
    if (method === 'GET' && pathname === '/api/manager/report') {
      return { status: 200, body: report(user, url.searchParams.get('month')) };
    }
    const memberMatch = pathname.match(/^\/api\/manager\/members\/(\d+)$/);
    if (method === 'GET' && memberMatch) {
      return { status: 200, body: member(user, memberMatch[1]) };
    }
    const decision = pathname.match(/^\/api\/manager\/leaves\/([\w-]+)\/(approve|reject)$/);
    if (method === 'POST' && decision) {
      const action = decision[2] === 'approve' ? 'approve' : 'reject';
      return { status: 200, body: decide(user, decision[1], action, req.body && req.body.comment) };
    }
    throw errors.notFound('接口不存在');
  }

  return { handle, overview, leaves, decide, attendance, report, member };
}

module.exports = { createManagerApi, shiftMonth };
