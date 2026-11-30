'use strict';

/* 人事端真实数据适配器：把 /api/hr/* 的数据投影到工作台既有的 DB 结构上。
   只接管 HR 角色；员工端 / 经理端 / 运维端保持各自的数据源。 */
(function () {
  const A = window.AuthClient;
  const $ = (sel) => document.querySelector(sel);
  const stateOf = () => window.APPST;

  class HrError extends Error {
    constructor(message, field, code, status, rows) {
      super(message);
      this.field = field;
      this.code = code;
      this.status = status;
      this.rows = rows || null;
    }
  }

  async function api(path, options) {
    const res = await fetch(path, {
      method: (options && options.method) || 'GET',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: options && options.body ? JSON.stringify(options.body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (res.status === 401) location.replace('/login?next=%2Fapp');
      const error = (data && data.error) || {};
      throw new HrError(error.message || '请求失败', error.field, error.code, res.status, error.rows);
    }
    return data;
  }

  const COLORS = ['#0c6e5c', '#3a5e8c', '#a54434', '#7a6a3f', '#5b4b7a', '#2f6b57'];
  let raw = { employees: [], leaves: [], attendance: null, payroll: null, overview: null, rules: null, leaveTypes: [], adjustments: [], appeals: [] };
  let maps = { byReal: new Map(), byDemo: new Map(), records: new Map(), summaries: new Map(), salaries: new Map() };
  let installedRefs = null;

  function realIdOf(demoId) {
    const item = maps.byDemo.get(Number(demoId));
    return item ? item.realId : null;
  }

  function salaryShape(row, employee) {
    if (!row) {
      const base = (employee && employee.salary && employee.salary.base) || 0;
      const post = (employee && employee.salary && employee.salary.post) || 0;
      return {
        base, post, perf: Math.round(base * 0.15), allowance: 0,
        gross: base + post, social: 0, fund: 0, tax: 0, net: base + post,
        status: '待核算', realId: null, empId: employee ? employee.id : 0,
      };
    }
    return {
      ...row,
      empId: employee ? employee.id : row.employeeId,
      realId: row.employeeId,
    };
  }

  function buildEmployees(list, payrollRows) {
    const byRealId = new Map();
    const byDemoId = new Map();
    const result = list.map((row, index) => {
      const existing = DB.byNo(row.empNo);
      const demoId = existing ? existing.id : 1000 + row.id;
      const base = existing || {};
      const salaryRow = payrollRows.find((item) => item.employeeId === row.id);
      const employee = {
        ...base,
        id: demoId,
        no: row.empNo,
        empNo: row.empNo,
        name: row.name,
        deptId: Number(row.deptId) === 0 ? 9999 : (Number(row.deptId) || Number(base.deptId) || 1),
        dept: row.deptName || base.dept || '未分配',
        position: row.position || base.position || '待定',
        level: row.level || 'P4',
        status: row.status,
        hireDate: row.hireDate || '2024-01-01',
        phone: row.phone || '—',
        email: row.email || '—',
        account: base.account || row.empNo.toLowerCase(),
        initial: row.name.slice(0, 1),
        avatar: COLORS[index % COLORS.length],
        salary: {
          base: row.baseSalary,
          post: row.postSalary,
          perf: Math.round(row.baseSalary * 0.15),
          allowance: row.allowance,
        },
        realId: row.id,
        demo: false,
      };
      employee.gender = row.gender || '—';
      employee.birthday = row.birthday || '—';
      employee.edu = row.education || '—';
      employee.idCard = row.idCard || '—';
      employee.address = row.address || '—';
      employee.emergency = row.emergency && (row.emergency.name || row.emergency.phone)
        ? row.emergency
        : { name: '—', rel: '—', phone: '—' };
      employee.contract = row.contract
        ? {
            no: row.contract.no,
            type: row.contract.type || '固定期限',
            start: row.contract.start || '—',
            end: row.contract.end || '—',
            signed: row.contract.start || '—',
            status: row.contract.status || '生效中',
          }
        : { no: '未签订', type: '未签订', start: '—', end: '—', signed: '—', status: '未签订' };
      employee.managerId = row.managerId || null;
      byRealId.set(row.id, employee);
      byDemoId.set(demoId, employee);
      if (salaryRow) {
        maps.salaries.set(demoId, salaryShape(salaryRow, employee));
      }
      return employee;
    });

    // 修复 managerId 指向：按真实档案中的 manager 关系映射到演示 id
    for (const row of list) {
      if (!row.managerId) continue;
      const employee = byRealId.get(row.id);
      const manager = byRealId.get(row.managerId);
      if (employee && manager) employee.managerId = manager.id;
    }
    return { employees: result, byRealId, byDemoId };
  }

  function install() {
    if (installedRefs === DB.employees) return;

    DB.employees = raw.employees;
    DB.byId = (id) => DB.employees.find((item) => item.id === Number(id));
    DB.byNo = (no) => DB.employees.find((item) => item.no === no || item.empNo === no);
    DB.activeEmployees = () => DB.employees.filter((item) => item.status !== '已离职');
    DB.deptEmployees = (deptId) => DB.employees.filter((item) => item.deptId === Number(deptId));
    DB.headcount = (deptId) => {
      const ids = new Set([Number(deptId)]);
      for (const dept of DB.depts) {
        if (String(dept.id).startsWith(String(deptId) + '') && dept.id !== deptId) ids.add(dept.id);
      }
      return DB.employees.filter((item) => ids.has(item.deptId)).length;
    };

    DB.leaves = raw.leaves;
    DB.leaves.forEach((leave) => {
      leave.empId = maps.byReal.get(leave.employeeId) ? maps.byReal.get(leave.employeeId).id : leave.empId;
    });

    const summaryCache = maps.summaries;
    DB.attendanceSummary = (empId, year, month) => {
      const key = `${empId}:${year}-${String(month).padStart(2, '0')}`;
      return summaryCache.get(key) || { workdays: 0, normal: 0, late: 0, early: 0, missing: 0, leave: 0, lateMin: 0, present: 0, rate: 0 };
    };

    DB.attendanceOf = (empId, date) => {
      const record = maps.records.get(`${empId}:${date}`);
      if (record) {
        return {
          status: record.status, in: record.checkIn || '—', out: record.checkOut || '—',
          note: record.note || '', lateMin: record.lateMinutes || 0, earlyMin: record.earlyMinutes || 0,
        };
      }
      if (DB.isWeekend(date)) return { status: '休息', in: '—', out: '—', rest: true };
      if (date > DB.today) return { status: '未到', in: '—', out: '—', future: true };
      return { status: '缺卡', in: '—', out: '—', note: '无打卡记录' };
    };

    DB.monthAttendance = (empId, year, month) => {
      const prefix = `${year}-${String(month).padStart(2, '0')}`;
      return DB.monthWorkdays(year, month)
        .filter((date) => date <= DB.today)
        .map((date) => ({ date, ...DB.attendanceOf(empId, date) }))
        .filter(() => prefix.length === 7);
    };

    DB.salaryOf = (empId, month) => {
      const stored = maps.salaries.get(Number(empId));
      if (stored) {
        if (stored.month === month) return stored;
        if (month < stored.month) {
          return salaryShape(null, DB.byId(empId)) && { ...salaryShape(null, DB.byId(empId)), status: '已发放', month };
        }
        return { ...stored, status: '待核算', month };
      }
      return salaryShape(null, DB.byId(empId));
    };

    installedRefs = DB.employees;
  }

  async function load() {
    const state = stateOf();
    if (!state || (state.role !== 'HR' && state.role !== 'ADMIN' && state.role !== 'FINANCE')) return false;
    try {
      const [overview, employees, leaves, attendance, payroll, rules, leaveTypes, salaryAdjustments, appeals] = await Promise.all([
        api('/api/hr/overview'),
        api('/api/hr/employees?page=1&pageSize=200'),
        api('/api/hr/leaves'),
        api('/api/hr/attendance?month=' + DB.today.slice(0, 7)),
        api('/api/hr/payroll?month=' + DB.today.slice(0, 7)),
        api('/api/hr/attendance/rules'),
        api('/api/hr/leave-types'),
        api('/api/hr/salary-adjustments?limit=100'),
        api('/api/hr/attendance/appeals'),
      ]);
      raw.rules = rules.rules;
      raw.adjustments = salaryAdjustments.adjustments || [];
      raw.appeals = appeals.appeals || [];
      raw.leaveTypes = leaveTypes.types || [];
      raw.overview = overview;
      const mapped = buildEmployees(employees.employees, payroll.rows);
      if (mapped.employees.some((e) => e.deptId === 9999) && !DB.depts.some((d) => d.id === 9999)) {
        DB.depts.push({ id: 9999, name: '未分配', parentId: 0, managerId: null, code: 'DEPT-999', est: '', desc: '尚未分配部门的员工' });
      }
      raw.employees = mapped.employees;
      maps.byReal = mapped.byRealId;
      maps.byDemo = mapped.byDemoId;
      raw.leaves = leaves.leaves.map((leave) => ({
        id: leave.id,
        realId: leave.id,
        empId: 0,
        employeeId: leave.employeeId,
        type: leave.type,
        typeLabel: leave.typeLabel,
        start: leave.startDate,
        end: leave.endDate,
        days: leave.days,
        half: leave.half === '下午' || leave.half === '上午' ? leave.half : '',
        reason: leave.reason,
        status: leave.status,
        appliedAt: leave.appliedAt,
        records: (leave.records || []).map((item) => ({
          role: item.role, name: item.name, action: item.action, time: item.time || item.actedAt, comment: item.comment,
        })),
      }));
      raw.attendance = attendance;
      raw.payroll = payroll;

      maps.records = new Map();
      maps.summaries = new Map();
      maps.salaries = new Map();
      for (const row of attendance.records) {
        const employee = maps.byReal.get(row.employeeId);
        if (!employee) continue;
        maps.records.set(`${employee.id}:${row.date}`, row);
      }
      for (const row of attendance.employees) {
        const employee = maps.byReal.get(row.employeeId);
        if (!employee) continue;
        maps.summaries.set(`${employee.id}:${attendance.month}`, {
          workdays: row.workdays, normal: row.normal, late: row.late, early: row.early,
          missing: row.missing, leave: row.leave, lateMin: row.lateMinutes || 0,
          present: row.present, rate: row.rate,
        });
      }
      for (const row of payroll.rows) {
        const employee = maps.byReal.get(row.employeeId);
        if (employee) maps.salaries.set(employee.id, salaryShape(row, employee));
      }

      install();
      for (const leave of raw.leaves) {
        const employee = maps.byReal.get(leave.employeeId);
        leave.empId = employee ? employee.id : leave.empId;
      }
      DB.leaves = raw.leaves;
      return true;
    } catch (err) {
      window.__hrError = err && (err.stack || err.message);
      console.warn('[hr] 真实数据加载失败，回退演示数据：', err.message);
      return false;
    }
  }

  async function refresh() {
    const ok = await load();
    if (ok) window.dispatchEvent(new CustomEvent('hr:refreshed'));
    return ok;
  }

  async function decide(realId, action, comment) {
    await api(`/api/hr/leaves/${encodeURIComponent(realId)}/${action}`, {
      method: 'POST', body: { comment: comment || '' },
    });
    await refresh();
    return true;
  }

  async function pay(recordId) {
    await api(`/api/hr/payroll/${recordId}/pay`, { method: 'POST', body: {} });
    await refresh();
  }

  async function runPayroll(month) {
    const result = await api('/api/hr/payroll/run', { method: 'POST', body: { month } });
    await refresh();
    return result;
  }

  async function patch(realId, fields) {
    const result = await api(`/api/hr/employees/${realId}`, { method: 'PATCH', body: fields });
    await refresh();
    return result;
  }

  async function createEmployee(fields) {
    const result = await api('/api/hr/employees', { method: 'POST', body: fields });
    await refresh();
    return result.employee;
  }

  async function update(realId, fields) {
    return patch(realId, fields);
  }

  async function terminate(realId, fields) {
    const result = await api(`/api/hr/employees/${realId}/terminate`, { method: 'POST', body: fields });
    await refresh();
    return result;
  }

  async function detail(realId) {
    return api(`/api/hr/employees/${realId}`);
  }

  async function addContract(realId, fields) {
    const result = await api(`/api/hr/employees/${realId}/contracts`, { method: 'POST', body: fields });
    await refresh();
    return result;
  }

  async function decideAppeal(id, action, comment) {
    await api(`/api/hr/attendance/appeals/${id}/${action}`, { method: 'POST', body: { comment: comment || '' } });
    await refresh();
  }

  async function adjustSalary(realId, fields) {
    const result = await api(`/api/hr/employees/${realId}/salary-adjustments`, { method: 'POST', body: fields });
    await refresh();
    return result;
  }

  async function transfer(realId, fields) {
    const result = await api(`/api/hr/employees/${realId}/transfer`, { method: 'POST', body: fields });
    await refresh();
    return result;
  }

  async function importEmployees(rows, dryRun) {
    const result = await api('/api/hr/employees/import', { method: 'POST', body: { rows, dryRun: dryRun !== false } });
    if (!dryRun) await refresh();
    return result;
  }

  async function exportEmployees(filters) {
    const params = new URLSearchParams();
    Object.entries(filters || {}).forEach(([key, value]) => {
      if (value) params.set(key, value);
    });
    const query = params.toString();
    return api('/api/hr/employees/export' + (query ? '?' + query : ''));
  }

  async function fix(employeeRealId, payload) {
    await api('/api/hr/attendance/fix', {
      method: 'POST',
      body: { employeeId: employeeRealId, ...payload },
    });
    await refresh();
  }

  async function saveRules(payload) {
    const result = await api('/api/hr/attendance/rules', { method: 'PUT', body: payload });
    raw.rules = result.rules;
    return result.rules;
  }

  async function createLeaveType(fields) {
    const result = await api('/api/hr/leave-types', { method: 'POST', body: fields });
    raw.leaveTypes = (await api('/api/hr/leave-types')).types || [];
    return result.type;
  }

  async function updateLeaveType(code, fields) {
    const result = await api('/api/hr/leave-types/' + encodeURIComponent(code), { method: 'PATCH', body: fields });
    raw.leaveTypes = (await api('/api/hr/leave-types')).types || [];
    return result.type;
  }

  async function deleteLeaveType(code) {
    const result = await api('/api/hr/leave-types/' + encodeURIComponent(code), { method: 'DELETE' });
    raw.leaveTypes = (await api('/api/hr/leave-types')).types || [];
    return result;
  }

  async function balances(realId, year) {
    return api('/api/hr/employees/' + realId + '/balances?year=' + (year || ''));
  }

  async function adjustBalance(realId, fields) {
    return api('/api/hr/employees/' + realId + '/balances/adjust', { method: 'POST', body: fields });
  }

  async function remind(date) {
    return api('/api/hr/attendance/remind', { method: 'POST', body: { date } });
  }

  window.HR = {
    get available() { return !!raw.employees.length; },
    get overview() { return raw.overview; },
    get employees() { return raw.employees; },
    get payroll() { return raw.payroll; },
    get rules() { return raw.rules || null; },
    get adjustments() { return raw.adjustments || []; },
    get appeals() { return raw.appeals || []; },
    get leaveTypes() { return raw.leaveTypes || []; },
    load, refresh, decide, pay, runPayroll, patch, fix, saveRules, decideAppeal, remind,
    createEmployee, update, terminate, detail, addContract, adjustSalary, transfer, importEmployees, exportEmployees,
    createLeaveType, updateLeaveType, deleteLeaveType, balances, adjustBalance,
    realIdOf,
  };
})();
