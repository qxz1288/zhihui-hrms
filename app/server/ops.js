'use strict';

/* 运维端（ADMIN）接口：账号、角色、菜单、字典、操作日志、登录日志、薪资查看审计。 */
const { errors } = require('./errors');
const { logOperation } = require('./audit');
const { hashPassword, checkPassword } = require('./security');

const ROLES = [
  { key: 'GM', label: '总经理', scope: '全部数据（只读）', desc: '经营驾驶舱、组织人才、经营报表与例外审阅' },
  { key: 'ADMIN', label: '运维人员', scope: '全部数据', desc: '系统维护、账号、字典、日志与审计' },
  { key: 'HR', label: '人事专员', scope: '全部数据', desc: '员工全生命周期、考勤、请假终审、薪资与报表' },
  { key: 'MANAGER', label: '部门经理', scope: '本部门及以下', desc: '团队看板、请假一审、团队考勤' },
  { key: 'EMPLOYEE', label: '普通员工', scope: '仅本人', desc: '打卡、我的考勤、我的请假、工资条' },
];

const MENUS = [
  { group: '概览', items: [{ key: 'dashboard', name: '工作台', path: '/app', roles: ['GM', 'ADMIN', 'HR', 'MANAGER', 'EMPLOYEE'] }] },
  { group: '组织与人事', items: [
    { key: 'employees', name: '员工管理', path: '/app#employees', roles: ['ADMIN', 'HR'] },
    { key: 'org', name: '组织架构', path: '/app#org', roles: ['GM', 'ADMIN', 'HR', 'MANAGER', 'EMPLOYEE'] },
    { key: 'accounts', name: '账号管理', path: '/accounts', roles: ['ADMIN', 'HR'] },
  ] },
  { group: '时间与审批', items: [
    { key: 'attendance', name: '考勤管理', path: '/app#attendance', roles: ['ADMIN', 'HR', 'MANAGER'] },
    { key: 'leave', name: '请假审批', path: '/app#leave', roles: ['ADMIN', 'HR', 'MANAGER'] },
    { key: 'gm-approvals', name: '审批决策', path: '/app#gm-approvals', roles: ['GM', 'ADMIN'] },
    { key: 'my-attendance', name: '我的考勤', path: '/app#my-attendance', roles: ['EMPLOYEE', 'MANAGER'] },
    { key: 'my-leave', name: '我的请假', path: '/app#my-leave', roles: ['EMPLOYEE', 'MANAGER'] },
  ] },
  { group: '薪酬与洞察', items: [
    { key: 'salary', name: '薪资管理', path: '/app#salary', roles: ['ADMIN', 'HR'] },
    { key: 'reports', name: '统计报表', path: '/app#reports', roles: ['GM', 'ADMIN', 'HR', 'MANAGER'] },
    { key: 'my-salary', name: '我的薪资', path: '/app#my-salary', roles: ['EMPLOYEE', 'MANAGER'] },
  ] },
  { group: '系统', items: [{ key: 'settings', name: '系统设置', path: '/app#settings', roles: ['ADMIN'] }] },
];

const DICT_SEED = {
  leave_type: { name: '请假类型', remark: '员工请假可选的假别', items: ['年假', '事假', '病假', '调休', '婚假'] },
  employee_status: { name: '员工状态', remark: '员工在职状态', items: ['在职', '试用', '待离职', '离职'] },
  attendance_status: { name: '考勤状态', remark: '考勤记录状态', items: ['正常', '迟到', '早退', '缺卡', '请假', '休息'] },
  salary_status: { name: '薪资状态', remark: '月度工资核算状态', items: ['待核算', '核算中', '已发放'] },
  education: { name: '学历', remark: '员工最高学历', items: ['大专', '本科', '硕士', '博士'] },
};

function createOpsApi({ db, clock = () => Date.now() }) {
  const now = () => Number(clock());

  const stmts = {
    userCount: db.prepare(`SELECT COUNT(*) AS total, SUM(status='active') AS active, SUM(status='disabled') AS disabled FROM users`),
    online: db.prepare(`SELECT COUNT(DISTINCT user_id) AS n FROM sessions WHERE expires_at > ?`),
    eventsToday: db.prepare(`SELECT event, COUNT(*) AS n FROM auth_events WHERE created_at >= ? GROUP BY event`),
    oplogToday: db.prepare(`SELECT COUNT(*) AS n FROM operation_logs WHERE created_at >= ?`),
    salaryViewCount: db.prepare(`SELECT COUNT(*) AS n FROM salary_access_logs`),
    users: db.prepare(`
      SELECT u.id, u.username, u.name, u.role, u.status, u.last_login_at, u.created_at,
             u.failed_attempts, u.locked_until,
             e.id AS employee_id, e.emp_no, e.dept_name, e.position
      FROM users u LEFT JOIN employees e ON e.user_id = u.id
      ORDER BY u.id ASC`),
    userById: db.prepare(`SELECT id, username, name, role, status, failed_attempts, locked_until FROM users WHERE id = ?`),
    updateStatus: db.prepare(`UPDATE users SET status = ?, updated_at = ? WHERE id = ?`),
    updatePassword: db.prepare(`UPDATE users SET password_hash = ?, failed_attempts = 0, locked_until = NULL, updated_at = ? WHERE id = ?`),
    clearLock: db.prepare(`UPDATE users SET failed_attempts = 0, locked_until = NULL, updated_at = ? WHERE id = ?`),
    updateUserRole: db.prepare(`UPDATE users SET role = ?, updated_at = ? WHERE id = ?`),
    countAdmins: db.prepare(`SELECT COUNT(*) AS n FROM users WHERE role = 'ADMIN' AND status = 'active'`),
    deleteSessions: db.prepare(`DELETE FROM sessions WHERE user_id = ?`),
    dictTypes: db.prepare(`SELECT code, name, remark FROM dict_types ORDER BY created_at ASC`),
    dictItems: db.prepare(`SELECT id, type_code, label, value, sort, status FROM dict_items ORDER BY type_code, sort, id`),
    dictTypeByCode: db.prepare(`SELECT code, name FROM dict_types WHERE code = ?`),
    insertDictType: db.prepare(`INSERT INTO dict_types (code, name, remark, created_at) VALUES (?, ?, ?, ?)`),
    insertDictItem: db.prepare(`INSERT INTO dict_items (type_code, label, value, sort, status, created_at) VALUES (?, ?, ?, ?, 'active', ?)`),
    dictItemById: db.prepare(`SELECT id, type_code, label, value FROM dict_items WHERE id = ?`),
    updateDictItem: db.prepare(`UPDATE dict_items SET status = ? WHERE id = ?`),
    oplogs: db.prepare(`SELECT * FROM operation_logs ORDER BY created_at DESC LIMIT ? OFFSET ?`),
    oplogsCount: db.prepare(`SELECT COUNT(*) AS n FROM operation_logs`),
    loginLogs: db.prepare(`SELECT id, event, channel, identifier, ip, detail, created_at FROM auth_events WHERE event LIKE 'login%' ORDER BY created_at DESC LIMIT ? OFFSET ?`),
    loginLogsCount: db.prepare(`SELECT COUNT(*) AS n FROM auth_events WHERE event LIKE 'login%'`),
    salaryLogs: db.prepare(`
      SELECT l.id, l.month, l.reason, l.created_at, u.name AS viewer_name, u.username AS viewer_username,
             e.name AS employee_name, e.emp_no
      FROM salary_access_logs l
      LEFT JOIN users u ON u.id = l.viewer_user_id
      LEFT JOIN employees e ON e.id = l.target_employee_id
      ORDER BY l.created_at DESC LIMIT 100`),
    employeeById: db.prepare(`SELECT id, emp_no, name, dept_name, position FROM employees WHERE id = ?`),
    salaryOf: db.prepare(`SELECT * FROM salary_records WHERE employee_id = ? AND month = ?`),
    insertSalaryLog: db.prepare(`INSERT INTO salary_access_logs (viewer_user_id, target_employee_id, month, reason, created_at) VALUES (?, ?, ?, ?, ?)`),
    roleList: db.prepare(`
      SELECT r.*, (SELECT COUNT(*) FROM users u WHERE u.role = r.key) AS user_count,
             (SELECT COUNT(*) FROM role_menus rm WHERE rm.role_key = r.key) AS menu_count
      FROM roles r ORDER BY r.sort ASC, r.key ASC`),
    roleByKey: db.prepare(`SELECT * FROM roles WHERE key = ?`),
    insertRole: db.prepare(`INSERT INTO roles (key, label, scope, description, builtin, status, sort, created_at, updated_at)
      VALUES (?, ?, ?, ?, 0, 'active', ?, ?, ?)`),
    updateRole: db.prepare(`UPDATE roles SET label = ?, scope = ?, description = ?, status = ?, sort = ?, updated_at = ? WHERE key = ?`),
    deleteRole: db.prepare(`DELETE FROM roles WHERE key = ?`),
    roleUserCount: db.prepare(`SELECT COUNT(*) AS n FROM users WHERE role = ?`),
    menuList: db.prepare(`
      SELECT m.*, (SELECT GROUP_CONCAT(rm.role_key) FROM role_menus rm WHERE rm.menu_key = m.key) AS role_keys
      FROM menus m ORDER BY m.group_sort ASC, m.sort ASC, m.key ASC`),
    menuByKey: db.prepare(`SELECT * FROM menus WHERE key = ?`),
    insertMenu: db.prepare(`INSERT INTO menus (key, group_name, group_sort, name, path, sort, status, builtin, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`),
    updateMenu: db.prepare(`UPDATE menus SET group_name = ?, group_sort = ?, name = ?, path = ?, sort = ?, status = ?, updated_at = ? WHERE key = ?`),
    deleteMenu: db.prepare(`DELETE FROM menus WHERE key = ?`),
    grantsByRole: db.prepare(`SELECT menu_key FROM role_menus WHERE role_key = ? ORDER BY menu_key`),
    grantInsert: db.prepare(`INSERT OR IGNORE INTO role_menus (role_key, menu_key) VALUES (?, ?)`),
    grantDeleteByRole: db.prepare(`DELETE FROM role_menus WHERE role_key = ?`),
  };

  seedDictionaries();
  seedAccess();

  function seedDictionaries() {
    const existing = new Set(stmts.dictTypes.all().map((row) => row.code));
    for (const [code, conf] of Object.entries(DICT_SEED)) {
      if (existing.has(code)) continue;
      stmts.insertDictType.run(code, conf.name, conf.remark, now());
      conf.items.forEach((label, index) => stmts.insertDictItem.run(code, label, label, index + 1, now()));
    }
  }

  /**
   * 首次启动把内置角色/菜单写入数据库并建立初始授权。
   * 只播种一次：管理员删除或改名的菜单不会在下次启动被重置。
   */
  function seedAccess() {
    const seeded = db.prepare("SELECT value FROM app_meta WHERE key = 'access_seed_v2'").get();
    if (seeded) return;
    const at = now();
    const insertRole = db.prepare(`INSERT OR IGNORE INTO roles
      (key, label, scope, description, builtin, status, sort, created_at, updated_at)
      VALUES (?, ?, ?, ?, 1, 'active', ?, ?, ?)`);
    const insertMenu = db.prepare(`INSERT OR IGNORE INTO menus
      (key, group_name, group_sort, name, path, sort, status, builtin, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 'active', 1, ?, ?)`);
    const grant = db.prepare('INSERT OR IGNORE INTO role_menus (role_key, menu_key) VALUES (?, ?)');
    ROLES.forEach((role, index) => insertRole.run(role.key, role.label, role.scope, role.desc, index + 1, at, at));
    MENUS.forEach((group, groupIndex) => {
      group.items.forEach((item, index) => {
        insertMenu.run(item.key, group.group, groupIndex + 1, item.name, item.path, index + 1, at, at);
        item.roles.forEach((roleKey) => grant.run(roleKey, item.key));
      });
    });
    db.prepare("INSERT OR IGNORE INTO app_meta (key, value) VALUES ('access_seed_v2', ?)").run(String(at));
  }

  function roleLabelOf(roleKey) {
    const row = stmts.roleByKey.get(String(roleKey || ''));
    return row ? row.label : roleKey;
  }

  function requireOps(user) {
    if (!user) throw errors.unauthorized('请先登录');
    if (user.role !== 'ADMIN') throw errors.forbidden('仅运维人员可以访问该功能');
  }

  function publicUser(row) {
    return {
      id: row.id,
      username: row.username,
      name: row.name,
      role: row.role,
      roleLabel: roleLabelOf(row.role),
      status: row.status,
      employeeId: row.employee_id || null,
      empNo: row.emp_no || null,
      deptName: row.dept_name || null,
      position: row.position || null,
      lastLoginAt: row.last_login_at == null ? null : Number(row.last_login_at),
      failedAttempts: Number(row.failed_attempts || 0),
      lockedUntil: row.locked_until == null ? null : Number(row.locked_until),
      locked: row.locked_until != null && Number(row.locked_until) > now(),
      createdAt: Number(row.created_at),
    };
  }

  function overview() {
    const start = new Date(now());
    start.setHours(0, 0, 0, 0);
    const users = stmts.userCount.get();
    const online = stmts.online.get(now()).n;
    const events = stmts.eventsToday.all(start.getTime());
    const stat = (name) => (events.find((row) => row.event === name) || { n: 0 }).n;
    const operations = stmts.oplogToday.get(start.getTime()).n;
    const salaryViews = stmts.salaryViewCount.get().n;
    return {
      users: { total: users.total || 0, active: users.active || 0, disabled: users.disabled || 0 },
      online,
      loginsToday: stat('login'),
      failedToday: stat('login.failed') + stat('login.identity_mismatch'),
      lockedToday: stat('login.locked'),
      operations,
      salaryViews,
    };
  }

  function listUsers() {
    return stmts.users.all().map(publicUser);
  }

  /* ---------- 角色 / 菜单 / 授权 ---------- */

  function readText(value, label, { min = 1, max = 60, field = 'name', required = true } = {}) {
    const text = String(value == null ? '' : value).trim();
    if (!text) {
      if (required) throw errors.badRequest(`请填写${label}`, { field });
      return '';
    }
    if (text.length < min) throw errors.badRequest(`${label}至少 ${min} 个字符`, { field });
    if (text.length > max) throw errors.badRequest(`${label}不能超过 ${max} 个字符`, { field });
    return text;
  }

  function readSort(value, { field = 'sort', fallback = 99 } = {}) {
    if (value == null || value === '') return fallback;
    const n = Number(value);
    if (!Number.isInteger(n) || n < 0 || n > 9999) throw errors.badRequest('排序应为 0–9999 的整数', { field });
    return n;
  }

  function readEnabledStatus(value, { field = 'status', fallback = 'active' } = {}) {
    if (value == null || value === '') return fallback;
    if (!['active', 'disabled'].includes(value)) throw errors.badRequest('状态不合法', { field });
    return value;
  }

  function roleView(row) {
    const menuKeys = row.key ? stmts.grantsByRole.all(row.key).map((item) => item.menu_key) : [];
    return {
      key: row.key,
      label: row.label,
      scope: row.scope,
      desc: row.description || '',
      description: row.description || '',
      builtin: Boolean(row.builtin),
      status: row.status,
      sort: Number(row.sort),
      userCount: row.user_count == null ? Number(stmts.roleUserCount.get(row.key).n) : Number(row.user_count),
      menuCount: menuKeys.length,
      menuKeys,
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at),
    };
  }

  function listRoles() {
    return stmts.roleList.all().map(roleView);
  }

  function findRole(key) {
    const row = stmts.roleByKey.get(String(key || '').toUpperCase());
    if (!row) throw errors.notFound('角色不存在');
    return row;
  }

  function createRole({ body, actor, ip }) {
    const key = String(body.key || '').trim().toUpperCase();
    if (!/^[A-Z][A-Z0-9_]{1,19}$/.test(key)) {
      throw errors.badRequest('角色标识须为 2–20 位大写字母、数字或下划线，且以字母开头', { field: 'key' });
    }
    if (stmts.roleByKey.get(key)) throw errors.conflict('角色标识已存在', { field: 'key' });
    const label = readText(body.label, '角色名称', { min: 2, max: 10, field: 'label' });
    const scope = readText(body.scope, '数据范围', { min: 2, max: 20, field: 'scope' });
    const description = readText(body.desc ?? body.description, '角色说明', { min: 0, max: 60, field: 'desc', required: false });
    const sort = readSort(body.sort);
    const at = now();
    stmts.insertRole.run(key, label, scope, description, sort, at, at);
    const role = roleView(stmts.roleByKey.get(key));
    logOperation(db, { actor, action: 'role.create', targetType: 'role', targetId: key, detail: { label, scope }, ip });
    return { role };
  }

  function updateRole({ key, body, actor, ip }) {
    const row = findRole(key);
    const label = body.label === undefined ? row.label : readText(body.label, '角色名称', { min: 2, max: 10, field: 'label' });
    const scope = body.scope === undefined ? row.scope : readText(body.scope, '数据范围', { min: 2, max: 20, field: 'scope' });
    const description = body.desc === undefined && body.description === undefined
      ? (row.description || '')
      : readText(body.desc ?? body.description, '角色说明', { min: 0, max: 60, field: 'desc', required: false });
    const status = readEnabledStatus(body.status, { fallback: row.status });
    const sort = body.sort === undefined ? Number(row.sort) : readSort(body.sort);
    stmts.updateRole.run(label, scope, description, status, sort, now(), row.key);
    const role = roleView(stmts.roleByKey.get(row.key));
    logOperation(db, { actor, action: 'role.update', targetType: 'role', targetId: row.key, detail: { label, status }, ip });
    return { role };
  }

  function deleteRole({ key, actor, ip }) {
    const row = findRole(key);
    if (row.builtin) throw errors.conflict('内置角色不能删除，只能编辑或停用', { field: 'key' });
    const used = stmts.roleUserCount.get(row.key).n;
    if (used > 0) throw errors.conflict(`该角色仍有 ${used} 个账号在使用，不能删除`, { field: 'key' });
    stmts.deleteRole.run(row.key);
    logOperation(db, { actor, action: 'role.delete', targetType: 'role', targetId: row.key, detail: { label: row.label }, ip });
    return { ok: true, deleted: row.key };
  }

  function menuView(row) {
    const roleKeys = String(row.role_keys || '').split(',').filter(Boolean);
    return {
      key: row.key,
      group: row.group_name,
      groupName: row.group_name,
      groupSort: Number(row.group_sort),
      name: row.name,
      path: row.path,
      sort: Number(row.sort),
      status: row.status,
      builtin: Boolean(row.builtin),
      roles: roleKeys,
      roleKeys,
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at),
    };
  }

  function listMenuRows() {
    return stmts.menuList.all().map(menuView);
  }

  function groupMenus(rows) {
    const groups = [];
    const index = new Map();
    for (const item of rows) {
      let group = index.get(item.group);
      if (!group) {
        group = { group: item.group, items: [] };
        index.set(item.group, group);
        groups.push(group);
      }
      group.items.push(item);
    }
    return groups;
  }

  function listMenus() {
    return groupMenus(listMenuRows());
  }

  function findMenu(key) {
    const row = stmts.menuByKey.get(String(key || ''));
    if (!row) throw errors.notFound('菜单不存在');
    return row;
  }

  function groupSortOf(groupName, fallback) {
    const row = db.prepare('SELECT MIN(group_sort) AS n FROM menus WHERE group_name = ?').get(groupName);
    if (row && row.n != null) return Number(row.n);
    return fallback;
  }

  function createMenu({ body, actor, ip }) {
    const key = String(body.key || '').trim().toLowerCase();
    if (!/^[a-z][a-z0-9-]{1,29}$/.test(key)) {
      throw errors.badRequest('菜单标识须为 2–30 位小写字母、数字或短横线，且以字母开头', { field: 'key' });
    }
    if (stmts.menuByKey.get(key)) throw errors.conflict('菜单标识已存在', { field: 'key' });
    const groupName = readText(body.group ?? body.groupName, '菜单分组', { min: 2, max: 20, field: 'group' });
    const name = readText(body.name, '菜单名称', { min: 2, max: 20, field: 'name' });
    const path = readText(body.path, '菜单路径', { min: 1, max: 120, field: 'path' });
    if (!path.startsWith('/')) throw errors.badRequest('菜单路径应以 / 开头', { field: 'path' });
    const sort = readSort(body.sort);
    const groupSort = readSort(body.groupSort, { field: 'groupSort', fallback: groupSortOf(groupName, 99) });
    const status = readEnabledStatus(body.status);
    const at = now();
    stmts.insertMenu.run(key, groupName, groupSort, name, path, sort, status, at, at);
    const menu = menuView(stmts.menuByKey.get(key));
    logOperation(db, { actor, action: 'menu.create', targetType: 'menu', targetId: key, detail: { group: groupName, name, path }, ip });
    return { menu };
  }

  function updateMenu({ key, body, actor, ip }) {
    const row = findMenu(key);
    const groupName = body.group === undefined && body.groupName === undefined
      ? row.group_name
      : readText(body.group ?? body.groupName, '菜单分组', { min: 2, max: 20, field: 'group' });
    const name = body.name === undefined ? row.name : readText(body.name, '菜单名称', { min: 2, max: 20, field: 'name' });
    const path = body.path === undefined ? row.path : readText(body.path, '菜单路径', { min: 1, max: 120, field: 'path' });
    if (!path.startsWith('/')) throw errors.badRequest('菜单路径应以 / 开头', { field: 'path' });
    const sort = body.sort === undefined ? Number(row.sort) : readSort(body.sort);
    const groupSort = body.groupSort === undefined
      ? (groupName === row.group_name ? Number(row.group_sort) : groupSortOf(groupName, 99))
      : readSort(body.groupSort, { field: 'groupSort' });
    const status = readEnabledStatus(body.status, { fallback: row.status });
    stmts.updateMenu.run(groupName, groupSort, name, path, sort, status, now(), row.key);
    const menu = menuView(stmts.menuByKey.get(row.key));
    logOperation(db, { actor, action: 'menu.update', targetType: 'menu', targetId: row.key, detail: { group: groupName, name, status }, ip });
    return { menu };
  }

  function deleteMenu({ key, actor, ip }) {
    const row = findMenu(key);
    stmts.deleteMenu.run(row.key);
    logOperation(db, { actor, action: 'menu.delete', targetType: 'menu', targetId: row.key, detail: { group: row.group_name, name: row.name }, ip });
    return { ok: true, deleted: row.key };
  }

  function setRoleMenus({ key, body, actor, ip }) {
    const role = findRole(key);
    if (!Array.isArray(body.menuKeys)) throw errors.badRequest('menuKeys 必须是菜单标识数组', { field: 'menuKeys' });
    const menuKeys = [...new Set(body.menuKeys.map((item) => String(item || '').trim()).filter(Boolean))];
    if (menuKeys.length > 200) throw errors.badRequest('一次最多授权 200 个菜单', { field: 'menuKeys' });
    const missing = menuKeys.filter((menuKey) => !stmts.menuByKey.get(menuKey));
    if (missing.length) {
      throw errors.badRequest(`菜单不存在：${missing.slice(0, 3).join('、')}`, { field: 'menuKeys' });
    }
    db.exec('BEGIN IMMEDIATE');
    try {
      stmts.grantDeleteByRole.run(role.key);
      for (const menuKey of menuKeys) stmts.grantInsert.run(role.key, menuKey);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
    logOperation(db, { actor, action: 'role.menus', targetType: 'role', targetId: role.key, detail: { menuKeys }, ip });
    return { role: roleView(stmts.roleByKey.get(role.key)) };
  }

  function accessOverview() {
    return { roles: listRoles(), menus: listMenus() };
  }

  function setUserStatus({ id, status, actor, ip }) {
    const target = stmts.userById.get(Number(id));
    if (!target) throw errors.notFound('账号不存在');
    if (!['active', 'disabled'].includes(status)) throw errors.badRequest('状态不合法', { field: 'status' });
    if (target.id === actor.id && status === 'disabled') throw errors.badRequest('不能停用当前登录账号');
    if (status === 'disabled' && target.role === 'ADMIN' && target.status === 'active' && stmts.countAdmins.get().n <= 1) {
      throw errors.conflict('至少需要保留一个启用状态的运维账号', { field: 'status' });
    }
    stmts.updateStatus.run(status, now(), target.id);
    if (status === 'disabled') stmts.deleteSessions.run(target.id);
    logOperation(db, {
      actor,
      action: status === 'disabled' ? 'user.disabled' : 'user.enabled',
      targetType: 'user',
      targetId: target.id,
      detail: { username: target.username, name: target.name },
      ip,
    });
    return { ok: true, user: publicUser({ ...target, status }) };
  }

  function targetUser(id) {
    const row = stmts.userById.get(Number(id));
    if (!row) throw errors.notFound('账号不存在');
    return row;
  }

  function generatedPassword(length = 10) {
    const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
    const digits = '23456789';
    const all = letters + digits;
    const bytes = require('node:crypto').randomBytes(length);
    let out = '';
    for (let i = 0; i < length; i += 1) out += all[bytes[i] % all.length];
    if (!/[A-Za-z]/.test(out)) out = letters[bytes[0] % letters.length] + out.slice(1);
    if (!/\d/.test(out)) out = out.slice(0, -1) + digits[bytes[1] % digits.length];
    return out;
  }

  function resetUserPassword({ id, body, actor, ip }) {
    const target = targetUser(id);
    const raw = String(body.password == null ? '' : body.password).trim();
    let password = raw;
    let generated = false;
    if (!password) {
      password = generatedPassword(10);
      generated = true;
    } else {
      const verdict = checkPassword(password);
      if (!verdict.ok) throw errors.badRequest(verdict.message || '密码强度不足', { field: 'password' });
    }
    stmts.updatePassword.run(hashPassword(password), now(), target.id);
    stmts.deleteSessions.run(target.id);
    logOperation(db, {
      actor, action: 'user.password.reset', targetType: 'user', targetId: target.id,
      detail: { username: target.username, generated }, ip,
    });
    return { ok: true, password, generated, user: publicUser({ ...target, failed_attempts: 0, locked_until: null }) };
  }

  function unlockUser({ id, actor, ip }) {
    const target = targetUser(id);
    stmts.clearLock.run(now(), target.id);
    logOperation(db, {
      actor, action: 'user.unlock', targetType: 'user', targetId: target.id,
      detail: { username: target.username }, ip,
    });
    return { ok: true, user: publicUser({ ...target, failed_attempts: 0, locked_until: null }) };
  }

  function changeUserRole({ id, body, actor, ip }) {
    const target = targetUser(id);
    const role = String(body.role || '').toUpperCase();
    if (!['ADMIN', 'HR', 'MANAGER', 'EMPLOYEE'].includes(role)) {
      throw errors.badRequest('角色不合法', { field: 'role' });
    }
    if (role === target.role) return { ok: true, user: publicUser(target) };
    if (target.role === 'ADMIN' && target.status === 'active' && stmts.countAdmins.get().n <= 1) {
      throw errors.conflict('至少需要保留一个启用状态的运维账号', { field: 'role' });
    }
    stmts.updateUserRole.run(role, now(), target.id);
    stmts.deleteSessions.run(target.id);
    logOperation(db, {
      actor, action: 'user.role.change', targetType: 'user', targetId: target.id,
      detail: { username: target.username, from: target.role, to: role }, ip,
    });
    return { ok: true, user: publicUser({ ...target, role }) };
  }

  function forceLogoutUser({ id, actor, ip }) {
    const target = targetUser(id);
    stmts.deleteSessions.run(target.id);
    logOperation(db, {
      actor, action: 'user.session.revoke', targetType: 'user', targetId: target.id,
      detail: { username: target.username }, ip,
    });
    return { ok: true };
  }

  function listDicts() {
    const types = stmts.dictTypes.all();
    const items = stmts.dictItems.all();
    return types.map((type) => ({
      code: type.code,
      name: type.name,
      remark: type.remark,
      items: items.filter((item) => item.type_code === type.code).map((item) => ({
        id: item.id, label: item.label, value: item.value, sort: item.sort, status: item.status,
      })),
    }));
  }

  function addDictItem({ code, body, actor, ip }) {
    const type = stmts.dictTypeByCode.get(String(code || ''));
    if (!type) throw errors.notFound('字典类型不存在');
    const label = String(body.label || '').trim();
    if (!label) throw errors.badRequest('请填写字典项名称', { field: 'label' });
    if (label.length > 20) throw errors.badRequest('字典项名称不能超过 20 个字符', { field: 'label' });
    const value = String(body.value || label).trim();
    const sort = Number(body.sort) || 99;
    try {
      const result = stmts.insertDictItem.run(type.code, label, value, sort, now());
      logOperation(db, { actor, action: 'dict.item.add', targetType: 'dict', targetId: `${type.code}:${value}`, detail: { label }, ip });
      return { id: Number(result.lastInsertRowid), typeCode: type.code, label, value, sort, status: 'active' };
    } catch (err) {
      if (/UNIQUE/i.test(String(err.message))) throw errors.conflict('该字典项已存在', { field: 'label' });
      throw err;
    }
  }

  function setDictItemStatus({ id, status, actor, ip }) {
    const item = stmts.dictItemById.get(Number(id));
    if (!item) throw errors.notFound('字典项不存在');
    if (!['active', 'disabled'].includes(status)) throw errors.badRequest('状态不合法', { field: 'status' });
    stmts.updateDictItem.run(status, item.id);
    logOperation(db, { actor, action: 'dict.item.status', targetType: 'dict', targetId: String(item.id), detail: { label: item.label, status }, ip });
    return { ok: true };
  }

  function logList({ kind, page, pageSize }) {
    const size = Math.min(100, Math.max(1, Number(pageSize) || 20));
    const current = Math.max(1, Number(page) || 1);
    const offset = (current - 1) * size;
    if (kind === 'login') {
      const total = stmts.loginLogsCount.get().n;
      return {
        total, page: current, pageSize: size,
        rows: stmts.loginLogs.all(size, offset).map((row) => ({
          id: row.id, event: row.event, channel: row.channel, identifier: row.identifier,
          ip: row.ip, detail: row.detail, at: Number(row.created_at),
        })),
      };
    }
    const total = stmts.oplogsCount.get().n;
    return {
      total, page: current, pageSize: size,
      rows: stmts.oplogs.all(size, offset).map((row) => ({
        id: row.id, actorName: row.actor_name, actorRole: row.actor_role, action: row.action,
        targetType: row.target_type, targetId: row.target_id, detail: row.detail, ip: row.ip, at: Number(row.created_at),
      })),
    };
  }

  function salaryView({ body, actor, ip }) {
    const employeeId = Number(body.employeeId);
    if (!employeeId) throw errors.badRequest('请选择员工', { field: 'employeeId' });
    const reason = String(body.reason || '').trim();
    if (reason.length < 6) throw errors.badRequest('查看原因至少 6 个字，用于审计记录', { field: 'reason' });
    const employee = stmts.employeeById.get(employeeId);
    if (!employee) throw errors.notFound('员工不存在');
    const month = String(body.month || new Date(now()).toISOString().slice(0, 7));
    const row = stmts.salaryOf.get(employeeId, month);
    if (!row) throw errors.notFound('该月工资条尚未生成');
    stmts.insertSalaryLog.run(actor.id, employeeId, month, reason, now());
    logOperation(db, {
      actor, action: 'salary.view', targetType: 'employee', targetId: String(employeeId),
      detail: { month, empNo: employee.emp_no, reason }, ip,
    });
    const items = [
      { label: '基本工资', amount: row.base },
      { label: '岗位工资', amount: row.post },
      { label: '绩效工资', amount: row.perf },
      { label: '补贴', amount: row.allowance },
      { label: '加班费', amount: row.overtime },
      { label: '考勤扣款', amount: -row.attendance_deduction },
      { label: '请假扣款', amount: -row.leave_deduction },
    ].filter((item) => Number(item.amount) !== 0);
    return {
      employee: { id: employee.id, empNo: employee.emp_no, name: employee.name, deptName: employee.dept_name, position: employee.position },
      payslip: {
        month,
        status: row.status,
        items,
        gross: row.gross,
        social: row.social,
        fund: row.fund,
        tax: row.tax,
        net: row.net,
      },
    };
  }

  function salaryAccessLogs() {
    return stmts.salaryLogs.all().map((row) => ({
      id: row.id, month: row.month, reason: row.reason, at: Number(row.created_at),
      viewer: row.viewer_name, viewerUsername: row.viewer_username,
      employee: row.employee_name, empNo: row.emp_no,
    }));
  }

  function handle({ method, pathname, body, user, ip }) {
    if (!pathname.startsWith('/api/ops/')) return null;
    requireOps(user);

    if (method === 'GET' && pathname === '/api/ops/overview') return { status: 200, body: { ok: true, ...overview() } };
    if (method === 'GET' && pathname === '/api/ops/users') return { status: 200, body: { ok: true, users: listUsers() } };
    if (method === 'GET' && pathname === '/api/ops/roles') return { status: 200, body: { ok: true, roles: listRoles(), users: countByRole() } };
    if (method === 'GET' && pathname === '/api/ops/menus') return { status: 200, body: { ok: true, menus: listMenus() } };
    if (method === 'GET' && pathname === '/api/ops/access') return { status: 200, body: { ok: true, ...accessOverview() } };
    if (method === 'POST' && pathname === '/api/ops/roles') return { status: 201, body: { ok: true, ...createRole({ body, actor: user, ip }) } };
    if (method === 'POST' && pathname === '/api/ops/menus') return { status: 201, body: { ok: true, ...createMenu({ body, actor: user, ip }) } };
    if (method === 'GET' && pathname === '/api/ops/dicts') return { status: 200, body: { ok: true, dicts: listDicts() } };
    if (method === 'GET' && pathname === '/api/ops/logs') return { status: 200, body: { ok: true, ...logList(body) } };
    if (method === 'GET' && pathname === '/api/ops/salary-access') return { status: 200, body: { ok: true, logs: salaryAccessLogs() } };
    if (method === 'POST' && pathname === '/api/ops/salary-view') return { status: 200, body: { ok: true, ...salaryView({ body, actor: user, ip }) } };

    const roleMenusMatch = pathname.match(/^\/api\/ops\/roles\/([A-Za-z0-9_]+)\/menus$/);
    if (method === 'PUT' && roleMenusMatch) {
      return { status: 200, body: { ok: true, ...setRoleMenus({ key: roleMenusMatch[1], body, actor: user, ip }) } };
    }

    const roleMatch = pathname.match(/^\/api\/ops\/roles\/([A-Za-z0-9_]+)$/);
    if (method === 'PATCH' && roleMatch) {
      return { status: 200, body: { ok: true, ...updateRole({ key: roleMatch[1], body, actor: user, ip }) } };
    }
    if (method === 'DELETE' && roleMatch) {
      return { status: 200, body: deleteRole({ key: roleMatch[1], actor: user, ip }) };
    }

    const menuMatch = pathname.match(/^\/api\/ops\/menus\/([A-Za-z0-9-]+)$/);
    if (method === 'PATCH' && menuMatch) {
      return { status: 200, body: { ok: true, ...updateMenu({ key: menuMatch[1], body, actor: user, ip }) } };
    }
    if (method === 'DELETE' && menuMatch) {
      return { status: 200, body: deleteMenu({ key: menuMatch[1], actor: user, ip }) };
    }

    const statusMatch = pathname.match(/^\/api\/ops\/users\/(\d+)\/status$/);
    if (method === 'POST' && statusMatch) {
      return { status: 200, body: setUserStatus({ id: statusMatch[1], status: body.status, actor: user, ip }) };
    }

    const userPasswordMatch = pathname.match(/^\/api\/ops\/users\/(\d+)\/password$/);
    if (method === 'POST' && userPasswordMatch) {
      return { status: 200, body: resetUserPassword({ id: userPasswordMatch[1], body, actor: user, ip }) };
    }
    const userUnlockMatch = pathname.match(/^\/api\/ops\/users\/(\d+)\/unlock$/);
    if (method === 'POST' && userUnlockMatch) {
      return { status: 200, body: unlockUser({ id: userUnlockMatch[1], actor: user, ip }) };
    }
    const userRoleMatch = pathname.match(/^\/api\/ops\/users\/(\d+)\/role$/);
    if (method === 'POST' && userRoleMatch) {
      return { status: 200, body: changeUserRole({ id: userRoleMatch[1], body, actor: user, ip }) };
    }
    const userSessionsMatch = pathname.match(/^\/api\/ops\/users\/(\d+)\/sessions$/);
    if (method === 'DELETE' && userSessionsMatch) {
      return { status: 200, body: forceLogoutUser({ id: userSessionsMatch[1], actor: user, ip }) };
    }

    const dictMatch = pathname.match(/^\/api\/ops\/dicts\/([\w-]+)\/items$/);
    if (method === 'POST' && dictMatch) {
      return { status: 201, body: addDictItem({ code: dictMatch[1], body, actor: user, ip }) };
    }

    const dictItemMatch = pathname.match(/^\/api\/ops\/dict-items\/(\d+)\/status$/);
    if (method === 'POST' && dictItemMatch) {
      return { status: 200, body: setDictItemStatus({ id: dictItemMatch[1], status: body.status, actor: user, ip }) };
    }

    return { status: 404, body: { ok: false, error: { code: 'NOT_FOUND', message: '接口不存在' } } };
  }

  function countByRole() {
    const out = {};
    for (const row of stmts.users.all()) out[row.role] = (out[row.role] || 0) + 1;
    return out;
  }

  return { handle };
}

module.exports = { createOpsApi, ROLES, MENUS };
