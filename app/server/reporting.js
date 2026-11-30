'use strict';

const { errors } = require('./errors');

const PASSWORD_COL = /password|hash|secret|token/i;

const SOURCES = {
  employees: {
    label: '员工花名册',
    sql: `SELECT e.emp_no AS empNo, e.name AS name, e.dept_name AS deptName, e.position AS position,
                 e.level AS level, e.status AS status, e.hire_date AS hireDate, e.phone AS phone,
                 e.email AS email, e.education AS education
          FROM employees e`,
    columns: {
      empNo: '工号', name: '姓名', deptName: '部门', position: '岗位', level: '职级',
      status: '状态', hireDate: '入职日期', phone: '手机号', email: '邮箱', education: '学历',
    },
    filters: { deptId: 'e.dept_id', status: 'e.status', keyword: 'e.name' },
    defaultColumns: ['empNo', 'name', 'deptName', 'position', 'status', 'hireDate'],
    defaultOrder: 'e.id DESC',
  },
  attendance: {
    label: '考勤明细',
    sql: `SELECT a.work_date AS workDate, e.emp_no AS empNo, e.name AS name, e.dept_name AS deptName,
                 a.status AS status, a.check_in AS checkIn, a.check_out AS checkOut, a.note AS note
          FROM attendance_records a JOIN employees e ON e.id = a.employee_id`,
    columns: {
      workDate: '日期', empNo: '工号', name: '姓名', deptName: '部门',
      status: '考勤状态', checkIn: '上班打卡', checkOut: '下班打卡', note: '备注',
    },
    filters: { deptId: 'e.dept_id', status: 'a.status', from: 'a.work_date', to: 'a.work_date' },
    defaultColumns: ['workDate', 'empNo', 'name', 'deptName', 'status', 'checkIn', 'checkOut'],
    defaultOrder: 'a.work_date DESC, a.id DESC',
  },
  payroll: {
    label: '薪资台账',
    sql: `SELECT s.month AS month, e.emp_no AS empNo, e.name AS name, e.dept_name AS deptName,
                 s.gross AS gross, s.tax AS tax, s.social AS social, s.net AS net, s.status AS status
          FROM salary_records s JOIN employees e ON e.id = s.employee_id`,
    columns: {
      month: '月份', empNo: '工号', name: '姓名', deptName: '部门',
      gross: '应发', tax: '个税', social: '社保公积金', net: '实发', status: '状态',
    },
    filters: { deptId: 'e.dept_id', status: 's.status', from: 's.month', to: 's.month' },
    defaultColumns: ['month', 'empNo', 'name', 'deptName', 'gross', 'net', 'status'],
    defaultOrder: 's.month DESC, s.id DESC',
  },
  recruitment: {
    label: '招聘需求',
    sql: `SELECT r.req_no AS reqNo, r.title AS title, r.dept_name AS deptName, r.headcount AS headcount,
                 r.filled AS filled, r.status AS status, r.priority AS priority, r.created_at AS createdAt
          FROM recruitment_requisitions r`,
    columns: {
      reqNo: '需求编号', title: '岗位', deptName: '部门', headcount: '编制',
      filled: '已到岗', status: '状态', priority: '优先级', createdAt: '创建时间',
    },
    filters: { deptId: 'r.dept_id', status: 'r.status' },
    defaultColumns: ['reqNo', 'title', 'deptName', 'headcount', 'filled', 'status'],
    defaultOrder: 'r.id DESC',
  },
  training: {
    label: '培训课程',
    sql: `SELECT c.title AS title, c.category AS category, c.hours AS hours, c.status AS status,
                 d.name AS deptName, c.created_at AS createdAt
          FROM training_courses c LEFT JOIN departments d ON d.id = c.dept_id`,
    columns: {
      title: '课程', category: '分类', hours: '学时', deptName: '所属部门',
      status: '状态', createdAt: '创建时间',
    },
    filters: { deptId: 'c.dept_id', status: 'c.status' },
    defaultColumns: ['title', 'category', 'hours', 'deptName', 'status'],
    defaultOrder: 'c.id DESC',
  },
};

function sourceOf(key) {
  const s = SOURCES[key];
  if (!s) throw errors.badRequest('不支持的报表数据源');
  return s;
}

function columnsOf(s, raw) {
  if (Array.isArray(raw) && raw.some((c) => PASSWORD_COL.test(String(c)))) {
    throw errors.badRequest('报表不能包含敏感字段');
  }
  const requested = Array.isArray(raw) ? raw.filter((c) => Object.prototype.hasOwnProperty.call(s.columns, c)) : [];
  const list = requested.length ? requested : s.defaultColumns.slice();
  return Array.from(new Set(list)).slice(0, 20);
}

function buildWhere(s, filters) {
  const where = [];
  const params = [];
  const f = filters && typeof filters === 'object' ? filters : {};
  if (f.deptId && s.filters.deptId) {
    where.push(`(${s.filters.deptId} = ? OR ${s.filters.deptId} IN (SELECT id FROM departments WHERE parent_id = ?))`);
    params.push(String(f.deptId), String(f.deptId));
  }
  if (f.status && s.filters.status) {
    where.push(`${s.filters.status} = ?`);
    params.push(String(f.status));
  }
  if (f.from && s.filters.from) {
    where.push(`${s.filters.from} >= ?`);
    params.push(String(f.from));
  }
  if (f.to && s.filters.to) {
    where.push(`${s.filters.to} <= ?`);
    params.push(String(f.to));
  }
  if (f.keyword && s.filters.keyword) {
    where.push(`${s.filters.keyword} LIKE ?`);
    params.push('%' + String(f.keyword).slice(0, 40) + '%');
  }
  return { where, params };
}

function runReport(db, source, columns, filters) {
  const s = sourceOf(source);
  const cols = columnsOf(s, columns);
  const { where, params } = buildWhere(s, filters);
  const sql = `${s.sql}${where.length ? ' WHERE ' + where.join(' AND ') : ''} ORDER BY ${s.defaultOrder} LIMIT 500`;
  const rows = db.prepare(sql).all(...params);
  return {
    source,
    sourceLabel: s.label,
    columns: cols.map((key) => ({ key, label: s.columns[key] })),
    rows: rows.map((row) => cols.map((key) => (row[key] == null ? '' : row[key]))),
    total: rows.length,
    limit: 500,
  };
}

function createReportingApi({ db, config, clock, logger }) {
  function requireReportRole(user, write) {
    const role = user && user.role;
    const allowed = write ? ['HR', 'ADMIN'] : ['HR', 'ADMIN', 'GM'];
    if (!allowed.includes(role)) throw errors.forbidden('没有权限执行该操作');
  }

  function list(user) {
    requireReportRole(user);
    const list = db
      .prepare('SELECT * FROM custom_reports ORDER BY id DESC')
      .all()
      .map((r) => ({
        id: r.id,
        name: r.name,
        source: r.source,
        sourceLabel: SOURCES[r.source] ? SOURCES[r.source].label : r.source,
        columns: JSON.parse(r.columns || '[]'),
        filters: JSON.parse(r.filters || '{}'),
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      }));
    return {
      list,
      sources: Object.keys(SOURCES).map((key) => ({
        key,
        label: SOURCES[key].label,
        columns: Object.keys(SOURCES[key].columns).map((c) => ({ key: c, label: SOURCES[key].columns[c] })),
        defaultColumns: SOURCES[key].defaultColumns,
      })),
    };
  }

  function save(user, id, body) {
    requireReportRole(user, true);
    const name = String(body.name || '').trim();
    if (name.length < 2 || name.length > 40) throw errors.badRequest('报表名称需为 2–40 个字符');
    const source = String(body.source || '');
    const s = sourceOf(source);
    const columns = columnsOf(s, body.columns);
    const filters = body.filters && typeof body.filters === 'object' ? body.filters : {};
    const now = clock ? clock() : Date.now();
    if (id) {
      const old = db.prepare('SELECT id FROM custom_reports WHERE id = ?').get(id);
      if (!old) throw errors.notFound('报表不存在');
      db.prepare('UPDATE custom_reports SET name=?, source=?, columns=?, filters=?, updated_at=? WHERE id=?').run(
        name, source, JSON.stringify(columns), JSON.stringify(filters), now, id
      );
      return { id };
    }
    const info = db
      .prepare('INSERT INTO custom_reports (name, source, columns, filters, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?)')
      .run(name, source, JSON.stringify(columns), JSON.stringify(filters), user.id, now, now);
    return { id: Number(info.lastInsertRowid) };
  }

  function remove(user, id) {
    requireReportRole(user, true);
    const old = db.prepare('SELECT id FROM custom_reports WHERE id = ?').get(id);
    if (!old) throw errors.notFound('报表不存在');
    db.prepare('DELETE FROM custom_reports WHERE id = ?').run(id);
    return { id };
  }

  function run(user, id, body) {
    requireReportRole(user);
    if (id) {
      const row = db.prepare('SELECT * FROM custom_reports WHERE id = ?').get(id);
      if (!row) throw errors.notFound('报表不存在');
      return runReport(db, row.source, JSON.parse(row.columns || '[]'), JSON.parse(row.filters || '{}'));
    }
    const source = String(body.source || '');
    return runReport(db, source, body.columns, body.filters);
  }

  function matches(pathname) {
    return pathname.startsWith('/api/hr/reports/custom');
  }

  function handle({ method, pathname, body, user }) {
    if (!matches(pathname)) return null;
    let m;
    if (method === 'GET' && pathname === '/api/hr/reports/custom') {
      return { status: 200, body: { ok: true, ...list(user) } };
    }
    if (method === 'POST' && pathname === '/api/hr/reports/custom') {
      return { status: 201, body: { ok: true, ...save(user, null, body) } };
    }
    if (method === 'POST' && pathname === '/api/hr/reports/custom/run') {
      return { status: 200, body: { ok: true, ...run(user, null, body) } };
    }
    m = pathname.match(/^\/api\/hr\/reports\/custom\/(\d+)$/);
    if (m && method === 'PATCH') return { status: 200, body: { ok: true, ...save(user, Number(m[1]), body) } };
    if (m && method === 'DELETE') return { status: 200, body: { ok: true, ...remove(user, Number(m[1])) } };
    m = pathname.match(/^\/api\/hr\/reports\/custom\/(\d+)\/run$/);
    if (m && method === 'POST') return { status: 200, body: { ok: true, ...run(user, Number(m[1]), body) } };
    throw errors.notFound('接口不存在');
  }

  return { handle, matches };
}

module.exports = { createReportingApi, SOURCES };