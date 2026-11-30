'use strict';

const { errors } = require('./errors');

/* 组织架构：部门以 departments 表为准，成员来自员工档案。
   所有登录用户可读；只返回组织图需要的最小字段（不含手机号/薪资）。 */
function createOrgApi({ db }) {
  const rows = db.prepare(`
    SELECT e.id, e.emp_no, e.name, e.dept_id, e.dept_name, e.position, e.level,
           e.status, e.hire_date, e.manager_id, u.role
    FROM employees e
    LEFT JOIN users u ON u.id = e.user_id
    ORDER BY e.emp_no
  `);
  const deptRows = db.prepare(`
    SELECT d.id, d.name, d.parent_id, d.manager_id, e.name AS manager_name
    FROM departments d
    LEFT JOIN employees e ON e.id = d.manager_id
    ORDER BY d.sort, d.id
  `);

  function parentOf(id) {
    const n = Number(id);
    if (n === 31 || n === 32 || n === 33) return 3;
    return 0;
  }

  function handle({ user }) {
    if (!user) throw errors.unauthorized('请先登录');

    const list = rows.all().map((r) => ({
      id: r.id,
      empNo: r.emp_no,
      name: r.name,
      deptId: Number(r.dept_id) || 9999,
      deptName: r.dept_name || '未分配',
      position: r.position || '待分配',
      level: r.level || '',
      status: r.status || '在职',
      hireDate: r.hire_date || '',
      managerId: r.manager_id || null,
      role: r.role || null,
    }));

    const deptMap = new Map();
    for (const row of deptRows.all()) {
      deptMap.set(Number(row.id), {
        id: Number(row.id),
        name: row.name,
        parentId: Number(row.parent_id) || 0,
        managerId: row.manager_id == null ? null : Number(row.manager_id),
        managerName: row.manager_name || '—',
        headcount: 0,
      });
    }

    // 兼容历史数据：员工档案里存在、但部门表尚未收录的部门
    for (const m of list) {
      if (!deptMap.has(m.deptId)) {
        deptMap.set(m.deptId, {
          id: m.deptId,
          name: m.deptName,
          parentId: parentOf(m.deptId),
          managerId: null,
          managerName: '—',
          headcount: 0,
        });
      }
    }

    for (const m of list) {
      if (m.status === '已离职') continue;
      const dept = deptMap.get(m.deptId);
      if (dept) dept.headcount += 1;
    }

    const depts = Array.from(deptMap.values()).sort((a, b) => a.id - b.id);
    for (const d of depts) {
      if (!d.managerId) {
        const inDept = (m) => Number(m.deptId) === d.id && m.status !== '已离职';
        const leader = list.find((m) => m.role === 'MANAGER' && inDept(m))
          || list.find((m) => inDept(m) && /经理|主管|组长|总监/.test(m.position || ''))
          || (d.id === 1 ? list.find((m) => m.role === 'ADMIN' && inDept(m)) : null)
          || (d.id === 2 ? list.find((m) => m.role === 'HR' && inDept(m)) : null);
        if (leader) { d.managerId = leader.id; d.managerName = leader.name; }
      }
    }

    return {
      status: 200,
      body: {
        ok: true,
        depts,
        members: list.map(({ role, ...rest }) => ({ ...rest, isManager: role === 'MANAGER' })),
        total: list.filter((m) => m.status !== '已离职').length,
      },
    };
  }

  return { handle };
}

module.exports = { createOrgApi };
