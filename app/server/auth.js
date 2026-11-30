'use strict';

const crypto = require('node:crypto');
const { errors, HttpError } = require('./errors');
const {
  hashPassword,
  verifyPassword,
  newSessionToken,
  sha256,
  checkPassword,
  checkUsername,
  checkName,
  maskIdentifier,
} = require('./security');
const { createCodes } = require('./codes');

const PURPOSES = new Set(['login', 'create']);
const MAX_LOGIN_FAILURES = 5;
const LOCK_MINUTES = 15;
const PRIVILEGED_ROLES = new Set(['HR', 'ADMIN']);

/** 建号时选择的账号类型 → 系统角色 */
const ACCOUNT_TYPES = {
  employee: 'EMPLOYEE',
  manager: 'MANAGER',
  finance: 'FINANCE',
  hr: 'HR',
  ops: 'ADMIN',
  gm: 'GM',
};

const ACCOUNT_TYPE_LABELS = {
  employee: '普通员工',
  manager: '部门经理',
  finance: '财务经理',
  hr: '人事经理',
  ops: '运维专员',
  gm: '总经理',
};

/**
 * 「部门经理」是一个统一入口：人事部经理落 HR、财务部经理落 FINANCE，
 * 其他部门经理落 MANAGER。权限仍按角色区分，但建号时只需选部门。
 */
function managerRoleForDept(deptName) {
  const name = String(deptName || '');
  if (name.includes('人力资源')) return 'HR';
  if (name.includes('财务')) return 'FINANCE';
  return 'MANAGER';
}

function positionForAccount(type, dept) {
  if (type.key === 'manager' && dept) {
    if (String(dept.name || '').includes('人力资源')) return '人事经理';
    if (String(dept.name || '').includes('财务')) return '财务经理';
    return '部门经理';
  }
  return ACCOUNT_TYPE_LABELS[type.key] || '员工';
}

/** 只有运维可以创建的高权限账号类型 */
const OPS_ONLY_TYPES = new Set(['ops', 'gm']);

/** HR 可创建的业务账号类型 */
const HR_CREATABLE_TYPES = new Set(['employee', 'manager', 'finance', 'hr']);

/** 登录页选择的身份 → 允许登录的账号角色（经理按普通员工身份登录） */
const LOGIN_IDENTITIES = {
  employee: new Set(['EMPLOYEE', 'MANAGER', 'FINANCE']),
  hr: new Set(['HR']),
  ops: new Set(['ADMIN']),
  gm: new Set(['GM']),
};

function identityOf(raw) {
  const key = String(raw || '').trim().toLowerCase();
  if (!key) return ''; // 登录页已取消身份选择，由账号角色自动决定
  if (!Object.prototype.hasOwnProperty.call(LOGIN_IDENTITIES, key)) {
    throw errors.badRequest('登录身份不合法', { field: 'identity' });
  }
  return key;
}

function createAuth({ db, config, mailer, clock = Date.now }) {
  const codes = createCodes({ db, config, mailer, clock });
  const dummyHash = hashPassword('placeholder-password-1');

  const findUserByUsername = db.prepare('SELECT * FROM users WHERE username = ? COLLATE NOCASE');
  const findUserById = db.prepare('SELECT * FROM users WHERE id = ?');
  const insertUser = db.prepare(
    `INSERT INTO users (username, email, phone, name, role, password_hash, second_password_hash, status, created_at, updated_at)
     VALUES (?, NULL, NULL, ?, ?, ?, ?, 'active', ?, ?)`
  );
  const listUsers = db.prepare(
    `SELECT id, username, name, role, status, created_at, last_login_at
     FROM users ORDER BY id ASC`
  );
  const touchLogin = db.prepare(
    'UPDATE users SET last_login_at = ?, failed_attempts = 0, locked_until = NULL, updated_at = ? WHERE id = ?'
  );
  const recordFailure = db.prepare(
    'UPDATE users SET failed_attempts = ?, locked_until = ?, updated_at = ? WHERE id = ?'
  );
  const insertSession = db.prepare(
    'INSERT INTO sessions (token_hash, user_id, created_at, expires_at, ip, user_agent) VALUES (?, ?, ?, ?, ?, ?)'
  );
  const findSession = db.prepare('SELECT * FROM sessions WHERE token_hash = ?');
  const deleteSession = db.prepare('DELETE FROM sessions WHERE token_hash = ?');
  const updatePassword = db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?');
  const deleteUser = db.prepare('DELETE FROM users WHERE id = ?');
  const deleteEmployee = db.prepare('DELETE FROM employees WHERE id = ?');
  const findDeptById = db.prepare('SELECT id, name FROM departments WHERE id = ?');
  const findEmployeeByNo = db.prepare('SELECT * FROM employees WHERE emp_no = ? COLLATE NOCASE');
  const bindEmployee = db.prepare('UPDATE employees SET user_id = ? WHERE id = ?');
  const updateEmployeeDept = db.prepare('UPDATE employees SET dept_id = ?, dept_name = ? WHERE id = ?');
  const insertEmployee = db.prepare(
    `INSERT INTO employees (emp_no, name, dept_id, dept_name, position, level, status, hire_date, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const lastEmp = db.prepare('SELECT emp_no FROM employees ORDER BY id DESC LIMIT 1');
  const insertReset = db.prepare(
    'INSERT INTO password_reset_tokens (user_id, token_hash, expires_at, used_at, created_at) VALUES (?, ?, ?, NULL, ?)'
  );
  const findReset = db.prepare('SELECT * FROM password_reset_tokens WHERE token_hash = ?');
  const useReset = db.prepare('UPDATE password_reset_tokens SET used_at = ? WHERE id = ?');
  const clearResets = db.prepare('UPDATE password_reset_tokens SET used_at = ? WHERE user_id = ? AND used_at IS NULL');
  const deleteSessionsOf = db.prepare('DELETE FROM sessions WHERE user_id = ?');
  const findEmployeeByUser = db.prepare(
    `SELECT e.*, d.name AS dept_name2 FROM employees e LEFT JOIN departments d ON d.id = e.dept_id WHERE e.user_id = ?`
  );

  function todayText() {
    const d = new Date(clock());
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  function nextEmpNo() {
    let n = 1000;
    const row = lastEmp.get();
    if (row && row.emp_no) {
      const m = /^ZH(\d+)$/i.exec(String(row.emp_no));
      if (m) n = Math.max(n, Number(m[1]));
    }
    for (let i = 0; i < 10000; i += 1) {
      n += 1;
      const no = `ZH${String(n).padStart(4, '0')}`;
      if (!findEmployeeByNo.get(no)) return no;
    }
    throw errors.internal('工号生成失败');
  }

  function publicUser(row) {
    return {
      id: Number(row.id),
      username: row.username,
      name: row.name,
      role: row.role,
      status: row.status,
      createdAt: Number(row.created_at),
      lastLoginAt: row.last_login_at ? Number(row.last_login_at) : null,
    };
  }

  function isPrivileged(user) {
    return Boolean(user && PRIVILEGED_ROLES.has(user.role));
  }

  function companyMailbox() {
    return String(config.companyMailbox || '').trim().toLowerCase();
  }

  function assertMailboxConfigured() {
    if (!companyMailbox()) {
      throw errors.badRequest('尚未配置公司总邮箱（COMPANY_MAILBOX），无法发送验证码');
    }
  }

  function createSession(userId, { ip = '', userAgent = '' } = {}) {
    const token = newSessionToken();
    const now = clock();
    const expiresAt = now + config.sessionDays * 24 * 60 * 60 * 1000;
    insertSession.run(sha256(token), userId, now, expiresAt, ip || null, String(userAgent).slice(0, 255));
    return { token, expiresAt };
  }

  function readSession(token) {
    if (!token) return null;
    const row = findSession.get(sha256(token));
    if (!row) return null;
    if (Number(row.expires_at) <= clock()) {
      deleteSession.run(row.token_hash);
      return null;
    }
    const user = findUserById.get(row.user_id);
    if (!user) {
      deleteSession.run(row.token_hash);
      return null;
    }
    return { session: row, user };
  }

  function destroySession(token) {
    if (!token) return;
    deleteSession.run(sha256(token));
  }

  function purposeOf(raw) {
    if (!PURPOSES.has(raw)) throw errors.badRequest('验证码用途不合法', { field: 'purpose' });
    return raw;
  }

  function typeOf(raw) {
    const key = String(raw || '').trim().toLowerCase();
    if (!Object.prototype.hasOwnProperty.call(ACCOUNT_TYPES, key)) {
      throw errors.badRequest('请选择账号类型', { field: 'type' });
    }
    return { key, role: ACCOUNT_TYPES[key] };
  }

  /**
   * 发送验证码：
   * - purpose=login：只有人事 / 运维账号可以申请，验证码发到公司总邮箱
   * - purpose=create：只有已登录的人事 / 运维可以申请，用于给新员工建号
   */
  async function sendCode({ body, ip = '', actor = null }) {
    const purpose = purposeOf(body.purpose || 'login');
    assertMailboxConfigured();

    let identifier;
    let masked;
    if (purpose === 'login') {
      const usernameCheck = checkUsername(body.username);
      if (!usernameCheck.ok) throw errors.badRequest(usernameCheck.message, { field: 'username' });
      const user = findUserByUsername.get(usernameCheck.value);
      if (!user || !isPrivileged(user)) {
        throw errors.forbidden('仅人事或运维账号可使用邮箱验证码登录', { field: 'username' });
      }
      identifier = `login:${user.id}`;
      masked = user.username;
    } else {
      if (!actor || !isPrivileged(actor)) {
        throw errors.forbidden('只有人事或运维账号可以创建账号');
      }
      identifier = `create:${actor.id}`;
      masked = companyMailbox();
    }

    const result = await codes.issue({
      channel: 'email',
      identifier,
      to: companyMailbox(),
      purpose,
      ip,
    });

    return {
      status: 200,
      body: {
        ok: true,
        channel: 'email',
        purpose,
        masked: maskIdentifier('email', masked),
        expiresIn: result.expiresIn,
        cooldown: result.cooldown,
        dev: result.dev,
        devCode: result.devCode,
      },
    };
  }

  function bumpFailure(user, now, event, detail) {
    const attempts = Number(user.failed_attempts) + 1;
    const lockedUntil = attempts >= MAX_LOGIN_FAILURES ? now + LOCK_MINUTES * 60 * 1000 : null;
    recordFailure.run(attempts, lockedUntil, now, user.id);
    codes.audit(event, { channel: 'password', identifier: user.username, userId: user.id, detail });
    if (lockedUntil) {
      throw errors.locked(`连续 ${MAX_LOGIN_FAILURES} 次凭证错误，账号已锁定 ${LOCK_MINUTES} 分钟`, LOCK_MINUTES * 60);
    }
    return attempts;
  }

  /**
   * 登录：
   * - channel=password：登录名 + 密码（所有角色）
   * - channel=email：公司总邮箱 + 登录名 + 密码/验证码（仅人事 / 运维）
   * 运维（ADMIN）无论走哪个入口都要二级密码。
   */
  async function login({ body, ip = '', userAgent = '' }) {
    const identity = identityOf(body.identity);
    const channel = body.channel === 'email' ? 'email' : 'password';
    const mode = body.mode === 'code' ? 'code' : 'password';
    const now = clock();

    const usernameCheck = checkUsername(body.username);
    if (!usernameCheck.ok) throw errors.badRequest(usernameCheck.message, { field: 'username' });

    if (identity === 'employee' && channel === 'email') {
      throw errors.forbidden('普通员工仅支持登录名 + 密码登录', { field: 'channel' });
    }

    if (channel === 'email') {
      assertMailboxConfigured();
      const email = String(body.email || '').trim().toLowerCase();
      if (!email) throw errors.badRequest('请输入公司总邮箱', { field: 'email' });
      if (email !== companyMailbox()) {
        throw errors.badRequest('公司总邮箱不正确，请向人事确认', { field: 'email' });
      }
      if (mode === 'code') {
        // 验证码登录只对人事 / 运维开放，下面找到账号后再做角色校验
      }
    } else if (mode === 'code') {
      throw errors.badRequest('普通账号请使用登录名和密码登录', { field: 'channel' });
    }

    const user = findUserByUsername.get(usernameCheck.value);
    if (!user) {
      if (mode === 'password') verifyPassword(String(body.password || ''), dummyHash);
      throw errors.unauthorized('登录名或密码不正确');
    }

    if (user.locked_until && Number(user.locked_until) > now) {
      const wait = Math.ceil((Number(user.locked_until) - now) / 1000);
      throw errors.locked(`登录失败次数过多，请 ${Math.ceil(wait / 60)} 分钟后再试`, wait);
    }

    if (user.status === 'disabled') {
      throw errors.forbidden('该账号已停用，请联系运维人员');
    }

    if (identity && !LOGIN_IDENTITIES[identity].has(user.role)) {
      throw errors.forbidden('该账号与所选身份不符，请重新选择身份', { field: 'identity' });
    }

    if (mode === 'code') {
      codes.verify({
        channel: 'email',
        identifier: `login:${user.id}`,
        purpose: 'login',
        code: String(body.code || '').trim(),
      });
    } else {
      const password = String(body.password || '');
      if (!password || !verifyPassword(password, user.password_hash)) {
        const attempts = bumpFailure(user, now, 'login.failed', 'password');
        throw errors.unauthorized(`登录名或密码不正确，还可尝试 ${MAX_LOGIN_FAILURES - attempts} 次`, { field: 'password' });
      }
    }

    if (user.role === 'ADMIN' || user.role === 'GM') {
      const secondPassword = String(body.secondPassword || '');
      if (!secondPassword) {
        // 428 让前端按需展示二级密码输入框，而不是当作登录失败
        throw new HttpError(428, 'SECOND_PASSWORD_REQUIRED', '该账号需要输入二级密码', { field: 'secondPassword' });
      }
      if (!user.second_password_hash || !verifyPassword(secondPassword, user.second_password_hash)) {
        const attempts = bumpFailure(user, now, 'login.second_failed', 'second');
        throw errors.unauthorized(`二级密码不正确，还可尝试 ${MAX_LOGIN_FAILURES - attempts} 次`, {
          field: 'secondPassword',
        });
      }
    }

    touchLogin.run(now, now, user.id);
    const session = createSession(user.id, { ip, userAgent });
    codes.audit('login', { channel, identifier: user.username, userId: user.id, ip, detail: mode });
    const fresh = findUserById.get(user.id);
    return {
      status: 200,
      body: { ok: true, user: publicUser(fresh), token: session.token },
      session,
    };
  }

  /** 人事给员工/部门经理/财务经理创建账号：类型 + 登录名 + 密码 + 部门（可绑定工号） */
  async function createAccount({ body, actor, ip = '' }) {
    if (!actor || !isPrivileged(actor)) {
      throw errors.forbidden('只有人事或运维账号可以创建账号');
    }

    const type = typeOf(body.type);
    if (OPS_ONLY_TYPES.has(type.key) && actor.role !== 'ADMIN') {
      throw errors.forbidden(`只有运维账号可以创建${type.key === 'gm' ? '总经理' : '运维'}账号`, { field: 'type' });
    }
    if (actor.role === 'HR' && !HR_CREATABLE_TYPES.has(type.key)) {
      throw errors.forbidden('人事只能创建员工或部门经理账号', { field: 'type' });
    }
    const usernameCheck = checkUsername(body.username);
    if (!usernameCheck.ok) throw errors.badRequest(usernameCheck.message, { field: 'username' });

    const passwordCheck = checkPassword(body.password);
    if (!passwordCheck.ok) throw errors.badRequest(passwordCheck.message, { field: 'password' });

    let name = usernameCheck.value;
    if (body.name !== undefined && String(body.name).trim() !== '') {
      const nameCheck = checkName(body.name);
      if (!nameCheck.ok) throw errors.badRequest(nameCheck.message, { field: 'name' });
      name = nameCheck.value;
    }

    let secondHash = null;
    if (type.role === 'ADMIN' || type.role === 'GM') {
      const second = String(body.secondPassword || '');
      const label = type.role === 'GM' ? '总经理' : '运维';
      if (!second) throw errors.badRequest(`${label}账号需要设置二级密码`, { field: 'secondPassword' });
      if (second === body.password) {
        throw errors.badRequest('二级密码不能与登录密码相同', { field: 'secondPassword' });
      }
      const secondCheck = checkPassword(second);
      if (!secondCheck.ok) {
        throw errors.badRequest(`二级密码：${secondCheck.message}`, { field: 'secondPassword' });
      }
      secondHash = hashPassword(second);
    }

    if (findUserByUsername.get(usernameCheck.value)) {
      throw errors.conflict('该登录名已被占用，请换一个', { field: 'username' });
    }

    const deptId = String(body.deptId === undefined || body.deptId === null || body.deptId === '' ? '' : body.deptId).trim();
    let dept = null;
    if (deptId) {
      dept = findDeptById.get(deptId);
      if (!dept) throw errors.badRequest('所选部门不存在', { field: 'deptId' });
    }

    // 部门经理按部门自动落到 HR / FINANCE / MANAGER，避免人事与财务经理被建成普通经理
    const effectiveRole = type.key === 'manager' && dept ? managerRoleForDept(dept.name) : type.role;

    const empNoRaw = String(body.empNo || '').trim();
    let employee = null;
    if (empNoRaw) {
      if (['ops', 'gm'].includes(type.key)) {
        throw errors.badRequest('运维/总经理是管理身份，不绑定员工档案', { field: 'empNo' });
      }
      employee = findEmployeeByNo.get(empNoRaw.toUpperCase());
      if (!employee) throw errors.notFound('工号不存在，请先在员工档案中建档');
      if (employee.user_id) throw errors.conflict('该员工已绑定登录账号', { field: 'empNo' });
    }

    const now = clock();
    let userId;
    let createdEmployeeId = null;
    try {
      const result = insertUser.run(
        usernameCheck.value,
        name,
        effectiveRole,
        hashPassword(body.password),
        secondHash,
        now,
        now
      );
      userId = Number(result.lastInsertRowid);

      if (employee) {
        bindEmployee.run(userId, employee.id);
        if (dept) updateEmployeeDept.run(dept.id, dept.name, employee.id);
      } else if (!['ops', 'gm'].includes(type.key)) {
        const targetDeptId = dept ? String(dept.id) : '9999';
        const targetDeptName = dept ? dept.name : '未分配';
        const nextNo = nextEmpNo();
        const hireDate = todayText();
        const insert = insertEmployee.run(
          nextNo,
          name,
          targetDeptId,
          targetDeptName,
          positionForAccount(type, dept),
          'P4',
          '在职',
          hireDate,
          now
        );
        createdEmployeeId = Number(insert.lastInsertRowid);
        bindEmployee.run(userId, createdEmployeeId);
      }
    } catch (err) {
      if (userId) deleteUser.run(userId);
      if (createdEmployeeId) deleteEmployee.run(createdEmployeeId);
      if (/UNIQUE constraint failed/i.test(String(err.message))) {
        throw errors.conflict('该登录名或工号已被占用，请换一个', { field: 'username' });
      }
      throw err;
    }

    codes.audit('account.created', {
      channel: 'password',
      identifier: usernameCheck.value,
      userId: actor.id,
      ip,
      detail: effectiveRole,
    });

    const user = findUserById.get(userId);
    return {
      status: 201,
      body: { ok: true, user: publicUser(user), employeeId: createdEmployeeId || (employee && employee.id) || null },
    };
  }

  function listAccounts({ actor }) {
    if (!actor || !isPrivileged(actor)) {
      throw errors.forbidden('只有人事或运维账号可以查看账号列表');
    }
    return {
      status: 200,
      body: { ok: true, accounts: listUsers.all().map(publicUser) },
    };
  }

  function me({ token }) {
    const found = readSession(token);
    if (!found) throw errors.unauthorized('登录状态已失效，请重新登录');
    return { status: 200, body: { ok: true, user: publicUser(found.user) } };
  }

  /** 修改登录密码：校验旧密码，新密码需满足强度要求 */
  function changePassword({ user, body }) {
    if (!user) throw errors.unauthorized('请先登录');
    const row = findUserById.get(user.id);
    if (!row) throw errors.unauthorized('账号不存在');
    const currentPassword = String(body.currentPassword || '');
    const newPassword = String(body.newPassword || '');

    if (!verifyPassword(currentPassword, row.password_hash)) {
      throw errors.badRequest('当前密码不正确', { field: 'currentPassword' });
    }
    if (newPassword === currentPassword) {
      throw errors.badRequest('新密码不能与当前密码相同', { field: 'newPassword' });
    }
    const check = checkPassword(newPassword);
    if (!check.ok) throw errors.badRequest(check.message, { field: 'newPassword' });

    updatePassword.run(hashPassword(newPassword), Date.now(), user.id);
    codes.audit('password.changed', { channel: 'password', identifier: row.username, userId: user.id });
    return { status: 200, body: { ok: true, message: '密码已更新' } };
  }

  function logout({ token }) {
    destroySession(token);
    return { status: 200, body: { ok: true } };
  }

  /** 忘记密码第一步：工号 + 身份证号核验 */
  async function forgotVerify({ body }) {
    const empNo = String(body.empNo || '').trim().toUpperCase();
    const idCard = String(body.idCard || '').trim().toUpperCase();
    if (!empNo) throw errors.badRequest('请输入工号', { field: 'empNo' });
    if (!idCard) throw errors.badRequest('请输入身份证号', { field: 'idCard' });

    const employee = findEmployeeByNo.get(empNo);
    const user = employee && employee.user_id ? findUserById.get(employee.user_id) : null;
    const idOnFile = String((employee && employee.id_card) || '').trim().toUpperCase();
    if (!employee || !user || !idOnFile || idOnFile !== idCard) {
      throw errors.badRequest('工号与身份证号不匹配，请核对后重试');
    }
    if (user.status !== 'active') throw errors.forbidden('该账号已停用，请联系运维人员');

    const now = clock();
    const token = crypto.randomBytes(24).toString('hex');
    clearResets.run(now, user.id);
    insertReset.run(user.id, sha256(token), now + 10 * 60 * 1000, now);
    codes.audit('password.reset.verify', { channel: 'password', identifier: empNo, userId: user.id });
    return {
      status: 200,
      body: { ok: true, token, name: user.name, username: user.username, expiresIn: 600 },
    };
  }

  /** 忘记密码第二步：凭一次性 token 重置密码 */
  function forgotReset({ body }) {
    const token = String(body.token || '').trim();
    const password = String(body.password || '');
    if (!token) throw errors.badRequest('重置凭证无效，请重新验证', { field: 'token' });
    const check = checkPassword(password);
    if (!check.ok) throw errors.badRequest(check.message, { field: 'password' });

    const row = findReset.get(sha256(token));
    const now = clock();
    if (!row || row.used_at || Number(row.expires_at) <= now) {
      throw errors.badRequest('重置凭证已失效，请重新验证', { field: 'token' });
    }
    updatePassword.run(hashPassword(password), now, row.user_id);
    useReset.run(now, row.id);
    deleteSessionsOf.run(row.user_id);
    codes.audit('password.reset', { channel: 'password', identifier: String(row.user_id), userId: row.user_id });
    return { status: 200, body: { ok: true, message: '密码已重置，请使用新密码登录' } };
  }

  /** 人事 / 运维重置账号密码（无需旧密码） */
  function resetAccountPassword({ actor, body, ip = '' }) {
    if (!actor || !isPrivileged(actor)) throw errors.forbidden('只有人事或运维可以重置密码');
    const userId = Number(body.userId);
    const password = String(body.password || '');
    const row = findUserById.get(userId);
    if (!row) throw errors.notFound('账号不存在');
    if (actor.role === 'HR' && (row.role === 'ADMIN' || row.role === 'GM')) {
      throw errors.forbidden('人事不能重置运维或总经理账号');
    }
    const check = checkPassword(password);
    if (!check.ok) throw errors.badRequest(check.message, { field: 'password' });
    updatePassword.run(hashPassword(password), clock(), userId);
    deleteSessionsOf.run(userId);
    codes.audit('password.reset.admin', { channel: 'password', identifier: row.username, userId: actor.id, ip });
    return { status: 200, body: { ok: true, message: '密码已重置' } };
  }

  return {
    sendCode,
    login,
    createAccount,
    listAccounts,
    changePassword,
    resetAccountPassword,
    forgotVerify,
    forgotReset,
    me,
    logout,
    readSession,
    destroySession,
    cleanup: codes.cleanup,
  };
}

module.exports = { createAuth, ACCOUNT_TYPES };
