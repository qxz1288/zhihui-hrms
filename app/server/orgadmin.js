'use strict';

/**
 * 智汇人事 · 组织架构维护
 * - 部门：树形结构、负责人、编制人数，支持新增/改名/调整上级/删除
 * - 岗位：按部门维护岗位名称与职级，支持新增/改名/删除
 * 路由统一挂在 /api/hr/org/*，由 hr.handle 完成 HR/ADMIN 鉴权后转交。
 */

const { errors } = require('./errors');

const MAX_DEPTH = 20;

function nowMs(clock) {
  return typeof clock === 'function' ? clock() : Date.now();
}

function textOf(value, label, { min = 1, max = 30, required = true } = {}) {
  const text = typeof value === 'string' ? value.trim() : value == null ? '' : String(value).trim();
  if (!text) {
    if (required) throw errors.badRequest(`请填写${label}`, { field: 'name' });
    return '';
  }
  if (text.length < min) throw errors.badRequest(`${label}至少 ${min} 个字符`, { field: 'name' });
  if (text.length > max) throw errors.badRequest(`${label}不能超过 ${max} 个字符`, { field: 'name' });
  return text;
}

function intOf(value, label, { min = 0, max = 9999 } = {}) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw errors.badRequest(`${label}应为 ${min}–${max} 的整数`, { field: 'sort' });
  }
  return n;
}

function deptNameOf(db, id) {
  const row = db.prepare('SELECT name FROM departments WHERE id = ?').get(Number(id));
  return row ? row.name : '';
}

function deptIdOfName(db, name) {
  const row = db.prepare('SELECT id FROM departments WHERE name = ? ORDER BY id LIMIT 1').get(String(name || '').trim());
  return row ? String(row.id) : '';
}

function seedPositions(db) {
  const now = Date.now();
  const rows = db
    .prepare(
      "SELECT DISTINCT dept_id, position FROM employees WHERE position IS NOT NULL AND position NOT IN ('', '待分配', '待定')"
    )
    .all();
  const insert = db.prepare(
    'INSERT OR IGNORE INTO positions (name, dept_id, status, sort, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
  );
  rows.forEach((row, index) => insert.run(row.position, row.dept_id || '0', 'active', index, now, now));
}

function createOrgAdminApi({ db, clock }) {
  seedPositions(db);

  const stmts = {
    deptById: db.prepare('SELECT * FROM departments WHERE id = ?'),
    deptByName: db.prepare('SELECT * FROM departments WHERE name = ? AND parent_id = ? AND id <> ?'),
    deptList: db.prepare(`
      SELECT d.*, e.name AS manager_name,
        (SELECT COUNT(*) FROM employees x
          WHERE x.dept_id = CAST(d.id AS TEXT) AND x.status <> '已离职') AS headcount,
        (SELECT COUNT(*) FROM positions p WHERE p.dept_id = CAST(d.id AS TEXT)) AS position_count
      FROM departments d
      LEFT JOIN employees e ON e.id = d.manager_id
      ORDER BY d.sort, d.id
    `),
    deptInsert: db.prepare(`
      INSERT INTO departments (name, parent_id, manager_id, sort, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, 'active', ?, ?)
    `),
    deptUpdate: db.prepare(
      'UPDATE departments SET name = ?, parent_id = ?, manager_id = ?, sort = ?, updated_at = ? WHERE id = ?'
    ),
    deptDelete: db.prepare('DELETE FROM departments WHERE id = ?'),
    deptRenameEmployees: db.prepare('UPDATE employees SET dept_name = ? WHERE dept_id = ?'),
    deptChildren: db.prepare('SELECT COUNT(*) AS n FROM departments WHERE parent_id = ?'),
    deptEmployees: db.prepare('SELECT COUNT(*) AS n FROM employees WHERE dept_id = ?'),
    deptPositions: db.prepare('SELECT COUNT(*) AS n FROM positions WHERE dept_id = ?'),
    childIds: db.prepare('SELECT id FROM departments WHERE parent_id = ?'),

    posById: db.prepare('SELECT * FROM positions WHERE id = ?'),
    posViewById: db.prepare(`
      SELECT p.*, d.name AS dept_name,
        (SELECT COUNT(*) FROM employees x
          WHERE x.dept_id = p.dept_id AND x.position = p.name AND x.status <> '已离职') AS headcount
      FROM positions p LEFT JOIN departments d ON CAST(d.id AS TEXT) = p.dept_id
      WHERE p.id = ?
    `),
    posList: db.prepare(`
      SELECT p.*, d.name AS dept_name,
        (SELECT COUNT(*) FROM employees x
          WHERE x.dept_id = p.dept_id AND x.position = p.name AND x.status <> '已离职') AS headcount
      FROM positions p LEFT JOIN departments d ON CAST(d.id AS TEXT) = p.dept_id
      ORDER BY p.dept_id, p.sort, p.id
    `),
    posDuplicate: db.prepare('SELECT id FROM positions WHERE name = ? AND dept_id = ? AND id <> ?'),
    posInsert: db.prepare(
      'INSERT INTO positions (name, dept_id, level, status, sort, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ),
    posUpdate: db.prepare('UPDATE positions SET name = ?, dept_id = ?, level = ?, sort = ?, updated_at = ? WHERE id = ?'),
    posDelete: db.prepare('DELETE FROM positions WHERE id = ?'),
    posEmployees: db.prepare('SELECT COUNT(*) AS n FROM employees WHERE dept_id = ? AND position = ?'),
    posRenameEmployees: db.prepare('UPDATE employees SET position = ? WHERE dept_id = ? AND position = ?'),
  };

  function deptView(row) {
    return {
      id: String(row.id),
      name: row.name,
      parentId: String(row.parent_id),
      managerId: row.manager_id == null ? null : String(row.manager_id),
      managerName: row.manager_name || '',
      headcount: row.headcount || 0,
      positionCount: row.position_count || 0,
      sort: row.sort || 0,
      status: row.status || 'active',
      children: [],
    };
  }

  function listDepartments() {
    const nodes = stmts.deptList.all().map(deptView);
    const map = new Map(nodes.map((n) => [n.id, n]));
    const roots = [];
    for (const node of nodes) {
      const parent = node.parentId && node.parentId !== '0' ? map.get(node.parentId) : null;
      if (parent && parent.id !== node.id) parent.children.push(node);
      else roots.push(node);
    }
    return { departments: nodes, tree: roots, total: nodes.length };
  }

  function assertParent(parentId, selfId) {
    if (parentId === '0') return;
    const parent = stmts.deptById.get(Number(parentId));
    if (!parent) throw errors.badRequest('上级部门不存在', { field: 'parentId' });
    if (selfId != null && Number(parentId) === Number(selfId)) {
      throw errors.badRequest('部门不能以自己为上级', { field: 'parentId' });
    }
    // 防止把部门挂到自己的后代下面
    let cursor = parent;
    for (let depth = 0; cursor && depth < MAX_DEPTH; depth += 1) {
      if (selfId != null && Number(cursor.id) === Number(selfId)) {
        throw errors.badRequest('不能把部门移动到自己的下级部门', { field: 'parentId' });
      }
      if (!cursor.parent_id || cursor.parent_id === '0') break;
      cursor = stmts.deptById.get(Number(cursor.parent_id));
    }
  }

  function managerOf(value) {
    if (value == null || value === '') return null;
    const id = Number(value);
    const employee = Number.isInteger(id) ? db.prepare('SELECT * FROM employees WHERE id = ?').get(id) : null;
    if (!employee || employee.status === '已离职') {
      throw errors.badRequest('负责人不存在或已离职', { field: 'managerId' });
    }
    return id;
  }

  function createDepartment(body) {
    const name = textOf(body.name, '部门名称', { min: 2, max: 30 });
    const parentId = body.parentId == null || body.parentId === '' ? '0' : String(body.parentId);
    assertParent(parentId);
    if (stmts.deptByName.get(name, parentId, -1)) {
      throw errors.conflict('同级下已存在同名部门', { field: 'name' });
    }
    const managerId = managerOf(body.managerId);
    const sort = body.sort == null || body.sort === '' ? 99 : intOf(body.sort, '排序');
    const now = nowMs(clock);
    const result = stmts.deptInsert.run(name, parentId, managerId, sort, now, now);
    const row = stmts.deptById.get(Number(result.lastInsertRowid));
    return { department: deptView(row) };
  }

  function updateDepartment(id, body) {
    const current = stmts.deptById.get(id);
    if (!current) throw errors.notFound('部门不存在');
    const name = body.name == null ? current.name : textOf(body.name, '部门名称', { min: 2, max: 30 });
    const parentId = body.parentId == null ? String(current.parent_id) : String(body.parentId);
    assertParent(parentId, id);
    if (stmts.deptByName.get(name, parentId, id)) {
      throw errors.conflict('同级下已存在同名部门', { field: 'name' });
    }
    const managerId = body.managerId === undefined ? current.manager_id : managerOf(body.managerId);
    const sort = body.sort == null ? current.sort : intOf(body.sort, '排序');
    const now = nowMs(clock);
    db.exec('BEGIN IMMEDIATE');
    try {
      stmts.deptUpdate.run(name, parentId, managerId, sort, now, id);
      if (name !== current.name) stmts.deptRenameEmployees.run(name, String(id));
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
    return { department: deptView(stmts.deptById.get(id)) };
  }

  function deleteDepartment(id) {
    const current = stmts.deptById.get(id);
    if (!current) throw errors.notFound('部门不存在');
    if (stmts.deptChildren.get(String(id)).n > 0) {
      throw errors.conflict('请先处理下级部门', { field: 'id' });
    }
    if (stmts.deptEmployees.get(String(id)).n > 0) {
      throw errors.conflict('部门下仍有在职员工，不能删除', { field: 'id' });
    }
    if (stmts.deptPositions.get(String(id)).n > 0) {
      throw errors.conflict('部门下仍有岗位，请先删除岗位', { field: 'id' });
    }
    stmts.deptDelete.run(id);
    return { deleted: String(id) };
  }

  function posView(row) {
    return {
      id: String(row.id),
      name: row.name,
      deptId: String(row.dept_id),
      deptName: row.dept_name || '未分配',
      level: row.level || '',
      headcount: row.headcount || 0,
      sort: row.sort || 0,
      status: row.status || 'active',
    };
  }

  function listPositions(body = {}) {
    const deptId = body.deptId == null || body.deptId === '' ? '' : String(body.deptId);
    const rows = stmts.posList
      .all()
      .map(posView)
      .filter((row) => !deptId || row.deptId === deptId);
    return { positions: rows, total: rows.length };
  }

  function assertDept(deptId) {
    if (!deptId || deptId === '0') throw errors.badRequest('请选择所属部门', { field: 'deptId' });
    if (!stmts.deptById.get(Number(deptId))) throw errors.badRequest('所属部门不存在', { field: 'deptId' });
  }

  function createPosition(body) {
    const name = textOf(body.name, '岗位名称', { min: 2, max: 30 });
    const deptId = body.deptId == null ? '' : String(body.deptId);
    assertDept(deptId);
    if (stmts.posDuplicate.get(name, deptId, -1)) {
      throw errors.conflict('该部门下已存在同名岗位', { field: 'name' });
    }
    const level = textOf(body.level, '职级', { min: 0, max: 10, required: false });
    const sort = body.sort == null || body.sort === '' ? 99 : intOf(body.sort, '排序');
    const now = nowMs(clock);
    const result = stmts.posInsert.run(name, deptId, level || null, 'active', sort, now, now);
    return { position: posView(stmts.posViewById.get(Number(result.lastInsertRowid))) };
  }

  function updatePosition(id, body) {
    const current = stmts.posById.get(id);
    if (!current) throw errors.notFound('岗位不存在');
    const name = body.name == null ? current.name : textOf(body.name, '岗位名称', { min: 2, max: 30 });
    const deptId = body.deptId == null ? String(current.dept_id) : String(body.deptId);
    assertDept(deptId);
    if (stmts.posDuplicate.get(name, deptId, id)) {
      throw errors.conflict('该部门下已存在同名岗位', { field: 'name' });
    }
    const level = body.level === undefined ? current.level : textOf(body.level, '职级', { min: 0, max: 10, required: false }) || null;
    const sort = body.sort == null ? current.sort : intOf(body.sort, '排序');
    const inUse = stmts.posEmployees.get(String(current.dept_id), current.name).n;
    if (deptId !== String(current.dept_id) && inUse > 0) {
      throw errors.conflict('岗位仍有员工使用，不能变更所属部门', { field: 'deptId' });
    }
    const now = nowMs(clock);
    db.exec('BEGIN IMMEDIATE');
    try {
      stmts.posUpdate.run(name, deptId, level, sort, now, id);
      if (name !== current.name) {
        stmts.posRenameEmployees.run(name, String(current.dept_id), current.name);
      }
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
    return { position: posView(stmts.posViewById.get(id)) };
  }

  function deletePosition(id) {
    const current = stmts.posById.get(id);
    if (!current) throw errors.notFound('岗位不存在');
    if (stmts.posEmployees.get(String(current.dept_id), current.name).n > 0) {
      throw errors.conflict('岗位下仍有在职员工，不能删除', { field: 'id' });
    }
    stmts.posDelete.run(id);
    return { deleted: String(id) };
  }

  function overview() {
    const depts = listDepartments();
    const positions = listPositions().positions;
    return {
      totals: {
        departments: depts.total,
        positions: positions.length,
        headcount: depts.departments.reduce((sum, d) => sum + d.headcount, 0),
      },
      departments: depts.departments,
      tree: depts.tree,
      positions,
    };
  }

  function handle({ method, pathname, body }) {
    if (!pathname.startsWith('/api/hr/org')) return null;
    const payload = body || {};

    if (pathname === '/api/hr/org' && method === 'GET') {
      return { status: 200, body: { ok: true, ...overview() } };
    }

    if (pathname === '/api/hr/org/departments' && method === 'GET') {
      return { status: 200, body: { ok: true, ...listDepartments() } };
    }
    if (pathname === '/api/hr/org/departments' && method === 'POST') {
      return { status: 201, body: { ok: true, ...createDepartment(payload) } };
    }

    let match = pathname.match(/^\/api\/hr\/org\/departments\/(\d+)$/);
    if (match && method === 'PATCH') {
      return { status: 200, body: { ok: true, ...updateDepartment(Number(match[1]), payload) } };
    }
    if (match && method === 'DELETE') {
      return { status: 200, body: { ok: true, ...deleteDepartment(Number(match[1])) } };
    }

    if (pathname === '/api/hr/org/positions' && method === 'GET') {
      return { status: 200, body: { ok: true, ...listPositions(payload) } };
    }
    if (pathname === '/api/hr/org/positions' && method === 'POST') {
      return { status: 201, body: { ok: true, ...createPosition(payload) } };
    }

    match = pathname.match(/^\/api\/hr\/org\/positions\/(\d+)$/);
    if (match && method === 'PATCH') {
      return { status: 200, body: { ok: true, ...updatePosition(Number(match[1]), payload) } };
    }
    if (match && method === 'DELETE') {
      return { status: 200, body: { ok: true, ...deletePosition(Number(match[1])) } };
    }

    return null;
  }

  return { handle, overview };
}

module.exports = { createOrgAdminApi, deptNameOf, deptIdOfName, seedPositions };
