'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { URL } = require('node:url');

const { loadConfig } = require('./config');
const { openDb } = require('./db');
const { createMailer } = require('./mailer');
const { createAuth } = require('./auth');
const { createEmployeeApi, ensureDemoData, syncDepartmentManagers } = require('./employee');
const { createManagerApi } = require('./manager');
const { createAiApi } = require('./ai');
const { createHrApi } = require('./hr');
const { createTalentApi } = require('./talent');
const { createReportingApi } = require('./reporting');
const { createPeopleApi } = require('./people');
const { createOpsApi } = require('./ops');
const { createOrgApi } = require('./org');
const { createGmApi } = require('./gm');
const { createNoticeApi, ensureNoticeSeed } = require('./notice');
const { logOperation } = require('./audit');
const { toHttpError, errors } = require('./errors');
const { hashPassword, clientIp } = require('./security');

const BODY_LIMIT = 16 * 1024;
/* HRMS 工作台使用内联 SVG 与 style="--av:…" 数据集色，只对 /app 放宽 style-src；脚本仍限同源。 */
const APP_CSP =
  "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; font-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

// 课程播放页需要嵌入 B 站 / YouTube / Vimeo 播放器，并允许外链视频
const LEARN_CSP =
  "default-src 'self'; img-src 'self' data: https:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; font-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; " +
  "frame-src 'self' https://player.bilibili.com https://www.youtube.com https://www.youtube-nocookie.com https://player.vimeo.com; media-src 'self' https: blob:";
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.ogv': 'video/ogg',
  '.ogg': 'video/ogg',
  '.mov': 'video/quicktime',
};

function securityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; font-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
  );
}

function sendJson(res, status, body, extraHeaders = {}) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(payload),
    ...extraHeaders,
  });
  res.end(payload);
}

function sendText(res, status, text) {
  res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(text);
}

function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(value);
    } catch {
      out[key] = value;
    }
  }
  return out;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > BODY_LIMIT) {
        const err = new Error('BODY_TOO_LARGE');
        err.code = 'BODY_TOO_LARGE';
        req.destroy();
        reject(err);
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function readJson(req) {
  const raw = await readBody(req);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object');
    return parsed;
  } catch {
    const err = new Error('INVALID_JSON');
    err.code = 'INVALID_JSON';
    throw err;
  }
}

function cookieFor(config, token, maxAgeSec) {
  const parts = [`${config.cookieName}=${encodeURIComponent(token)}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAgeSec}`];
  if (config.cookieSecure) parts.push('Secure');
  return parts.join('; ');
}

function seedDemo(db, config, logger) {
  if (!config.devMode) return;
  const row = db.prepare('SELECT COUNT(*) AS n FROM users').get();
  const now = Date.now();
  const operatorHash = hashPassword(config.operatorPassword);

  if (Number(row.n) === 0) {
    const accounts = [
      ['admin', '顾承宇', 'ADMIN'],
      ['gm', '顾承宇', 'GM'],
      ['hr', '林澈', 'HR'],
      ['manager', '沈知远', 'MANAGER'],
      ['chen', '陈屿', 'EMPLOYEE'],
    ];
    const insert = db.prepare(
      `INSERT INTO users (username, name, role, password_hash, second_password_hash, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    );
    for (const [username, name, role] of accounts) {
      insert.run(
        username,
        name,
        role,
        hashPassword('Admin@123'),
        role === 'ADMIN' || role === 'GM' ? operatorHash : null,
        now,
        now
      );
    }
    logger.info('[seed] 演示账号 admin / gm / hr / manager / chen · 密码 Admin@123');
    if (config.devMode) {
      logger.info(`[seed] 运维与总经理二级密码：${config.operatorPassword}（可用 OPERATOR_PASS 覆盖）`);
    }
  } else {
    // 旧库补录：给还没有二级密码的 ADMIN 账号补一个，避免运营人员无法登录
    const updated = db
      .prepare(
        `UPDATE users SET second_password_hash = ?, updated_at = ?
         WHERE role = 'ADMIN' AND (second_password_hash IS NULL OR second_password_hash = '')`
      )
      .run(operatorHash, now);
    if (Number(updated.changes) > 0) {
      logger.info(`[seed] 已为 ${updated.changes} 个运营账号补录二级密码`);
    }

    // 旧库补录总经理账号
    const hasGm = db.prepare("SELECT id FROM users WHERE role = 'GM' LIMIT 1").get();
    if (!hasGm) {
      db.prepare(
        `INSERT OR IGNORE INTO users (username, name, role, password_hash, second_password_hash, created_at, updated_at)
         VALUES (?, ?, 'GM', ?, ?, ?, ?)`
      ).run('gm', '顾承宇', hashPassword('Admin@123'), operatorHash, now, now);
      logger.info('[seed] 已补录总经理账号 gm（密码 Admin@123，二级密码同运维）');
    }
  }
}

function ensureDepartmentAccounts(db, config, logger) {
  if (!config.devMode) return;
  const accounts = [
    { username: 'finance', name: '苏晚晴', role: 'FINANCE', deptId: '5', position: '财务经理' },
    { username: 'market', name: '郑望', role: 'MANAGER', deptId: '4', position: '市场经理' },
  ];
  const now = Date.now();
  const findUser = db.prepare('SELECT id FROM users WHERE username = ? COLLATE NOCASE');
  const findEmp = db.prepare('SELECT * FROM employees WHERE name = ? AND dept_id = ? LIMIT 1');
  const findEmpNo = db.prepare('SELECT 1 FROM employees WHERE emp_no = ?');
  const insertUser = db.prepare(
    `INSERT INTO users (username, name, role, password_hash, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'active', ?, ?)`
  );
  const insertEmp = db.prepare(
    `INSERT INTO employees (emp_no, name, dept_id, dept_name, position, level, status, hire_date, user_id, created_at)
     VALUES (?, ?, ?, ?, ?, 'M3', '在职', ?, ?, ?)`
  );
  const bind = db.prepare('UPDATE employees SET user_id = ? WHERE id = ?');
  const dept = db.prepare('SELECT name FROM departments WHERE id = ?');
  let created = 0;
  for (const item of accounts) {
    if (findUser.get(item.username)) continue;
    const deptRow = dept.get(item.deptId);
    if (!deptRow) continue;
    let emp = findEmp.get(item.name, item.deptId);
    if (!emp) {
      let empNo = 'ZH0091';
      let n = 91;
      while (findEmpNo.get(empNo)) {
        n += 1;
        empNo = `ZH${String(n).padStart(4, '0')}`;
      }
      const r = insertEmp.run(empNo, item.name, item.deptId, deptRow.name, item.position, '2024-03-01', null, now);
      emp = { id: Number(r.lastInsertRowid) };
    }
    const user = insertUser.run(
      item.username,
      item.name,
      item.role,
      hashPassword(config.demoPassword || 'Admin@123'),
      now,
      now
    );
    bind.run(Number(user.lastInsertRowid), emp.id);
    db.prepare('UPDATE departments SET manager_id = ? WHERE id = ?').run(emp.id, item.deptId);
    created += 1;
  }
  if (created > 0) logger.info(`[seed] 已创建 ${created} 个部门经理账号（finance / market，密码 Admin@123）`);
}

function ensureDemoIdCards(db, config) {
  if (!config.devMode) return;
  const cards = {
    ZH0001: '110101198001010019',
    ZH0005: '110101198505050026',
    ZH0009: '110101198809090033',
    ZH0012: '110101199212120041',
    ZH1005: '110101199505050058',
    ZH1006: '110101198606060065',
    ZH0091: '110101199007070071',
    ZH0092: '110101199108080088',
  };
  const upd = db.prepare("UPDATE employees SET id_card = ? WHERE emp_no = ? AND (id_card IS NULL OR id_card = '')");
  let n = 0;
  for (const [empNo, idCard] of Object.entries(cards)) n += Number(upd.run(idCard, empNo).changes || 0);
  return n;
}

function createApp(config, logger = console) {
  const db = openDb(config.dbFile);
  seedDemo(db, config, logger);
  ensureDemoData(db, config, logger);
  syncDepartmentManagers(db);
  ensureDepartmentAccounts(db, config, logger);
  const idCards = ensureDemoIdCards(db, config);
  if (idCards > 0) logger.info(`[seed] 已补充 ${idCards} 个演示账号的身份证号（用于忘记密码）`);

  const mailer = createMailer(config, logger);
  const auth = createAuth({ db, config, mailer });
  const employee = createEmployeeApi({ db, config, clock: () => Date.now(), logger });
  const manager = createManagerApi({ db, config, clock: () => Date.now(), logger });
  const ai = createAiApi({ db, clock: () => new Date() });
  const hr = createHrApi({ db, config, clock: () => Date.now(), logger });
  const talent = createTalentApi({ db, config, clock: () => Date.now(), logger });
  const reporting = createReportingApi({ db, config, clock: () => Date.now(), logger });
  const people = createPeopleApi({ db, config, clock: () => Date.now(), logger });
  people.ensureSeed();
  const ops = createOpsApi({ db, clock: () => Date.now() });
  const org = createOrgApi({ db });
  const gm = createGmApi({ db, clock: () => Date.now(), logger });
  gm.ensureSeed();
  const notices = createNoticeApi({ db, clock: () => new Date(), logger });
  if (config.devMode) ensureNoticeSeed(db, logger);

  const cleanupTimer = setInterval(() => {
    try {
      auth.cleanup();
    } catch (err) {
      logger.error('[cleanup]', err.message);
    }
  }, 10 * 60 * 1000);
  cleanupTimer.unref();

  function logHrAction(method, pathname, body, actor, ip) {
    let action = null;
    let targetType = 'employee';
    let targetId = null;
    let detail = null;
    let m;
    if ((m = pathname.match(/^\/api\/hr\/employees\/(\d+)\/terminate$/))) {
      action = 'employee.terminate'; targetId = m[1];
    } else if (method === 'POST' && pathname === '/api/hr/employees') {
      action = 'employee.create'; targetType = 'employee';
      detail = { name: body && body.name, deptName: body && body.deptName, position: body && body.position };
    } else if (method === 'POST' && pathname === '/api/hr/employees/import') {
      action = 'employee.import'; targetType = 'employee';
      detail = { rows: Array.isArray(body && body.rows) ? body.rows.length : 0, dryRun: !!(body && body.dryRun) };
    } else if (pathname === '/api/hr/employees/export' && method !== 'GET') {
      action = 'employee.export'; targetType = 'employee';
    } else if ((m = pathname.match(/^\/api\/hr\/employees\/(\d+)\/contracts$/)) && method === 'POST') {
      action = 'contract.create'; targetId = m[1];
      detail = { contractNo: body && body.contractNo, type: body && body.type };
    } else if ((m = pathname.match(/^\/api\/hr\/employees\/(\d+)\/salary-adjustments$/)) && method === 'POST') {
      action = 'salary.adjust'; targetId = m[1];
      detail = { base: body && body.base, post: body && body.post, allowance: body && body.allowance };
    } else if ((m = pathname.match(/^\/api\/hr\/employees\/(\d+)\/transfer$/)) && method === 'POST') {
      action = 'employee.transfer'; targetId = m[1];
      detail = { deptName: body && body.deptName, position: body && body.position, reason: body && body.reason };
    } else if ((m = pathname.match(/^\/api\/hr\/employees\/(\d+)\/balances\/adjust$/)) && method === 'POST') {
      action = 'leave.balance'; targetId = m[1];
      detail = { year: body && body.year, type: body && body.type, total: body && body.total, used: body && body.used };
    } else if ((m = pathname.match(/^\/api\/hr\/leave-types(?:\/([a-z0-9_]+))?$/))) {
      const code = m[1] || (body && body.code) || null;
      action = 'leave-type.' + (method === 'POST' && !m[1] ? 'create' : method === 'DELETE' ? 'delete' : 'update');
      targetType = 'leave-type'; targetId = code ? String(code) : null;
      detail = { name: body && body.name };
    } else if ((m = pathname.match(/^\/api\/hr\/org\/(departments|positions)(?:\/(\d+))?$/))) {
      const kind = m[1] === 'departments' ? 'department' : 'position';
      action = 'org.' + kind + '.' + (method === 'POST' && !m[2] ? 'create' : method === 'DELETE' ? 'delete' : 'update');
      targetType = 'org'; targetId = m[2] || null;
      detail = { name: body && body.name, deptId: body && body.deptId };
    } else if (method === 'PATCH' && (m = pathname.match(/^\/api\/hr\/employees\/(\d+)$/))) {
      action = 'employee.update'; targetId = m[1];
      detail = { fields: Object.keys(body || {}) };
    } else if ((m = pathname.match(/^\/api\/hr\/leaves\/(\d+)\/(approve|reject)$/))) {
      action = 'leave.' + m[2]; targetType = 'leave'; targetId = m[1];
      detail = { comment: body && body.comment ? String(body.comment).slice(0, 120) : '' };
    } else if ((m = pathname.match(/^\/api\/hr\/attendance\/appeals\/(\d+)\/(approve|reject)$/))) {
      action = 'attendance.appeal.' + m[2]; targetType = 'attendance'; targetId = m[1];
      detail = { comment: body && body.comment ? String(body.comment).slice(0, 120) : '' };
    } else if (pathname === '/api/hr/attendance/fix') {
      action = 'attendance.fix'; targetType = 'attendance';
      targetId = body && body.employeeId ? String(body.employeeId) : null;
      detail = { date: body && body.date, status: body && body.status };
    } else if (pathname === '/api/hr/attendance/remind') {
      action = 'attendance.remind'; targetType = 'attendance';
      detail = { date: body && body.date };
    } else if (pathname === '/api/hr/attendance/rules' && method !== 'GET') {
      action = 'attendance.rules'; targetType = 'attendance';
      detail = { workStart: body && body.workStart, workEnd: body && body.workEnd, lateBuffer: body && body.lateBuffer };
    } else if (pathname === '/api/hr/payroll/run') {
      action = 'payroll.run'; targetType = 'payroll'; detail = { month: body && body.month };
    } else if ((m = pathname.match(/^\/api\/hr\/payroll\/(\d+)\/pay$/))) {
      action = 'payroll.pay'; targetType = 'payroll'; targetId = m[1];
    } else {
      return;
    }
    logOperation(db, { actor, action, targetType, targetId, detail, ip });
  }

  function logTalentAction(method, pathname, body, actor, ip) {
    let action = null;
    let targetType = 'talent';
    let targetId = null;
    let detail = null;
    let m;
    if (method === 'POST' && pathname === '/api/hr/recruitment/requisitions') {
      action = 'recruitment.requisition.create';
      detail = { title: body && body.title, headcount: body && body.headcount, deptId: body && body.deptId };
    } else if ((m = pathname.match(/^\/api\/hr\/recruitment\/requisitions\/(\d+)$/)) && method === 'PATCH') {
      action = 'recruitment.requisition.update'; targetId = m[1];
      detail = { status: body && body.status };
    } else if (method === 'POST' && pathname === '/api/hr/recruitment/candidates') {
      action = 'recruitment.candidate.create';
      detail = { name: body && body.name, reqId: body && body.reqId };
    } else if ((m = pathname.match(/^\/api\/hr\/recruitment\/candidates\/(\d+)\/stage$/))) {
      action = 'recruitment.candidate.stage'; targetId = m[1];
      detail = { stage: body && body.stage };
    } else if (pathname === '/api/hr/recruitment/candidates' || pathname.endsWith('/interviews') || pathname.startsWith('/api/hr/recruitment/interviews/')) {
      action = 'recruitment.interview.' + (method === 'POST' ? 'save' : 'view');
    } else if ((m = pathname.match(/^\/api\/hr\/recruitment\/offers\/(\d+)\/(approve|send|accept|reject)$/))) {
      action = 'recruitment.offer.' + m[2]; targetId = m[1];
    } else if ((m = pathname.match(/^\/api\/hr\/recruitment\/onboardings\/(\d+)\/onboard$/))) {
      action = 'recruitment.onboard'; targetId = m[1];
      detail = { hireDate: body && body.hireDate, deptId: body && body.deptId };
    } else if ((m = pathname.match(/^\/api\/hr\/probation\/(\d+)\/reviews$/))) {
      action = 'probation.review'; targetId = m[1];
      detail = { stage: body && body.stage, status: body && body.status };
    } else if ((m = pathname.match(/^\/api\/hr\/probation\/(\d+)\/decision$/))) {
      action = 'probation.decision'; targetId = m[1];
      detail = { recommendation: body && body.recommendation };
    } else if (pathname === '/api/hr/contracts/templates' && method === 'POST') {
      action = 'contract.template.create';
      detail = { name: body && body.name };
    } else if ((m = pathname.match(/^\/api\/hr\/contracts\/templates\/(\d+)$/))) {
      action = 'contract.template.update'; targetId = m[1];
    } else if ((m = pathname.match(/^\/api\/hr\/contracts\/(\d+)\/render$/))) {
      action = 'contract.render'; targetId = m[1];
    } else if ((m = pathname.match(/^\/api\/hr\/contracts\/(\d+)\/renew$/))) {
      action = 'contract.renew'; targetId = m[1];
      detail = { startDate: body && body.startDate, endDate: body && body.endDate };
    } else if ((m = pathname.match(/^\/api\/hr\/tasks\/(\d+)\/done$/))) {
      action = 'task.done'; targetId = m[1]; targetType = 'task';
    } else {
      return;
    }
    logOperation(db, { actor, action, targetType, targetId, detail, ip });
  }

  async function handleApi(req, res, pathname, url) {
    if (req.method === 'POST') {
      const origin = req.headers.origin;
      if (origin) {
        const expected = config.origin || `http://${req.headers.host}`;
        if (origin !== expected) {
          sendJson(res, 403, { ok: false, error: { code: 'BAD_ORIGIN', message: '请求来源不合法' } });
          return;
        }
      }
    }

    const cookies = parseCookies(req.headers.cookie);
    const token = cookies[config.cookieName] || '';
    const ip = clientIp(req, config.trustProxy);
    const userAgent = req.headers['user-agent'] || '';

    if (req.method === 'GET' && pathname === '/api/meta') {
      sendJson(res, 200, {
        ok: true,
        appName: config.appName,
        devMode: config.devMode,
        companyMailbox: config.companyMailbox,
        registration: false,
        channels: { email: mailer.configured },
      });
      return;
    }

    const sessionUser = (() => {
      const found = auth.readSession(token);
      return found ? found.user : null;
    })();

    if (req.method === 'GET' && pathname === '/api/health') {
      sendJson(res, 200, { ok: true, uptime: Math.round(process.uptime()), devMode: config.devMode });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/auth/code') {
      const body = await readJson(req);
      const result = await auth.sendCode({ body, ip, actor: sessionUser });
      sendJson(res, result.status, result.body);
      return;
    }

    if (req.method === 'POST' && pathname === '/api/auth/register') {
      sendJson(res, 403, {
        ok: false,
        error: { code: 'REGISTRATION_CLOSED', message: '账号由人事统一创建，请联系人事专员开通' },
      });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/auth/forgot/verify') {
      const body = await readJson(req);
      const result = await auth.forgotVerify({ body });
      sendJson(res, result.status, result.body);
      return;
    }

    if (req.method === 'POST' && pathname === '/api/auth/forgot/reset') {
      const body = await readJson(req);
      const result = auth.forgotReset({ body });
      sendJson(res, result.status, result.body);
      return;
    }

    if (req.method === 'POST' && pathname === '/api/auth/login') {
      const body = await readJson(req);
      const result = await auth.login({ body, ip, userAgent });
      const { token: sessionToken, ...payload } = result.body;
      res.setHeader('Set-Cookie', cookieFor(config, sessionToken, config.sessionDays * 86400));
      sendJson(res, result.status, payload);
      return;
    }

    if (req.method === 'POST' && pathname === '/api/auth/logout') {
      auth.logout({ token });
      res.setHeader('Set-Cookie', cookieFor(config, '', 0));
      sendJson(res, 200, { ok: true });
      return;
    }

    if (req.method === 'GET' && pathname === '/api/auth/me') {
      const result = auth.me({ token });
      sendJson(res, result.status, result.body);
      return;
    }

    if (req.method === 'GET' && pathname === '/api/admin/accounts') {
      if (!sessionUser) throw errors.unauthorized('请先登录');
      const result = auth.listAccounts({ actor: sessionUser });
      sendJson(res, result.status, result.body);
      return;
    }

    if (req.method === 'POST' && pathname === '/api/admin/accounts/code') {
      if (!sessionUser) throw errors.unauthorized('请先登录');
      const body = await readJson(req);
      const result = await auth.sendCode({ body: { ...body, purpose: 'create' }, ip, actor: sessionUser });
      sendJson(res, result.status, result.body);
      return;
    }

    if (req.method === 'POST' && pathname === '/api/admin/accounts/reset') {
      if (!sessionUser) throw errors.unauthorized('请先登录');
      const body = await readJson(req);
      const result = auth.resetAccountPassword({ actor: sessionUser, body, ip });
      logOperation(db, {
        actor: sessionUser,
        action: 'account.password.reset',
        targetType: 'user',
        targetId: body.userId,
        detail: { by: sessionUser.username },
        ip,
      });
      sendJson(res, result.status, result.body);
      return;
    }

    if (req.method === 'POST' && pathname === '/api/admin/accounts') {
      if (!sessionUser) throw errors.unauthorized('请先登录');
      const body = await readJson(req);
      const result = await auth.createAccount({ body, actor: sessionUser, ip });
      try {
        employee.ensureProfile(result.body.user);
      } catch (err) {
        logger.error('[account] 员工档案创建失败', err.message);
      }
      logOperation(db, {
        actor: sessionUser,
        action: 'account.create',
        targetType: 'user',
        targetId: result.body.user && result.body.user.id,
        detail: { username: body.username, type: body.type, name: result.body.user && result.body.user.name },
        ip,
      });
      sendJson(res, result.status, result.body);
      return;
    }

    if (req.method === 'POST' && pathname === '/api/auth/password') {
      const body = await readJson(req);
      const result = auth.changePassword({ user: sessionUser, body });
      sendJson(res, result.status, result.body);
      return;
    }

    if (pathname === '/api/notices' || pathname.startsWith('/api/notices/') || pathname.startsWith('/api/gm/notices')) {
      if (!sessionUser) throw errors.unauthorized('请先登录');
      const body = req.method === 'GET' ? Object.fromEntries(url.searchParams) : await readJson(req);
      const result = notices.handle({ user: sessionUser, method: req.method, pathname, body, ip });
      if (result) {
        sendJson(res, result.status, result.body);
        return;
      }
    }

    if (pathname.startsWith('/api/gm/')) {
      if (!sessionUser) throw errors.unauthorized('请先登录');
      const body = req.method === 'GET' ? Object.fromEntries(url.searchParams) : await readJson(req);
      const result = gm.handle({ user: sessionUser, pathname, method: req.method, body });
      sendJson(res, result.status, result.body);
      return;
    }

    if (pathname === '/api/org') {
      if (!sessionUser) throw errors.unauthorized('请先登录');
      const result = org.handle({ user: sessionUser });
      sendJson(res, result.status, result.body);
      return;
    }

    if (pathname.startsWith('/api/manager/')) {
      if (!sessionUser) throw errors.unauthorized('请先登录');
      const body = req.method === 'GET' ? {} : await readJson(req);
      const result = manager.handle({ method: req.method, body }, req.method, pathname, url, sessionUser);
      if (result) {
        if (req.method === 'POST' && result.status < 300) {
          const m = pathname.match(/^\/api\/manager\/leaves\/(\d+)\/(approve|reject)$/);
          if (m) {
            logOperation(db, {
              actor: sessionUser, action: 'leave.' + m[2], targetType: 'leave', targetId: m[1],
              detail: { stage: 'manager', comment: body && body.comment ? String(body.comment).slice(0, 120) : '' }, ip,
            });
          }
        }
        sendJson(res, result.status, result.body);
        return;
      }
    }

    if (pathname.startsWith('/api/ops/')) {
      if (!sessionUser) throw errors.unauthorized('请先登录');
      const body = req.method === 'GET' ? Object.fromEntries(url.searchParams) : await readJson(req);
      const result = ops.handle({ method: req.method, pathname, body, user: sessionUser, ip });
      if (result) {
        sendJson(res, result.status, result.body);
        return;
      }
    }

    if (reporting.matches(pathname)) {
      if (!sessionUser) throw errors.unauthorized('请先登录');
      const body = req.method === 'GET' ? Object.fromEntries(url.searchParams) : await readJson(req);
      const result = reporting.handle({ method: req.method, pathname, body, user: sessionUser });
      if (result) {
        if (req.method !== 'GET' && result.status < 300) {
          logOperation(db, {
            actor: sessionUser,
            action: 'report.custom.' + (pathname.endsWith('/run') ? 'run' : req.method.toLowerCase()),
            targetType: 'report',
            targetId: (pathname.match(/(\d+)/) || [])[1] || null,
            detail: { name: body && body.name, source: body && body.source },
            ip
          });
        }
        sendJson(res, result.status, result.body);
        return;
      }
    }

    if (talent.matches(pathname)) {
      if (!sessionUser) throw errors.unauthorized('请先登录');
      const body = req.method === 'GET' ? Object.fromEntries(url.searchParams) : await readJson(req);
      const result = talent.handle({ method: req.method, pathname, body, user: sessionUser });
      if (result) {
        if (req.method !== 'GET' && result.status < 300) logTalentAction(req.method, pathname, body, sessionUser, ip);
        sendJson(res, result.status, result.body);
        return;
      }
    }

    if (pathname.startsWith('/api/people/')) {
      if (!sessionUser) throw errors.unauthorized('请先登录');
      if (req.method === 'POST' && pathname === '/api/people/training/upload') {
        const uploaded = await people.uploadMedia(req, sessionUser);
        logOperation(db, {
          actor: sessionUser,
          action: 'people.training.upload',
          targetType: 'course',
          targetId: null,
          detail: { name: uploaded.name, size: uploaded.size },
          ip,
        });
        sendJson(res, 201, uploaded);
        return;
      }
      const body = req.method === 'GET' ? Object.fromEntries(url.searchParams) : await readJson(req);
      const result = people.handle({ method: req.method, pathname, body, user: sessionUser });
      if (result) {
        if (req.method !== 'GET') {
          logOperation(db, {
            actor: sessionUser,
            action: 'people' + pathname.replace('/api/people', '').replace(/\//g, '.'),
            targetType: 'people',
            targetId: body && body.employeeId ? body.employeeId : null,
            detail: { path: pathname },
            ip,
          });
        }
        let status = 200;
        let payload = result;
        if (result && typeof result.status === 'number' && Object.prototype.hasOwnProperty.call(result, 'body')) {
          status = result.status;
          payload = result.body;
        }
        sendJson(res, status, payload);
        return;
      }
    }

    if (pathname.startsWith('/api/hr/')) {
      if (!sessionUser) throw errors.unauthorized('请先登录');
      const body = req.method === 'GET' ? Object.fromEntries(url.searchParams) : await readJson(req);
      const result = hr.handle({ method: req.method, pathname, body, user: sessionUser });
      if (result) {
        if (req.method !== 'GET' && result.status < 300) logHrAction(req.method, pathname, body, sessionUser, ip);
        sendJson(res, result.status, result.body);
        return;
      }
    }

    if (pathname === '/api/payslip/email') {
      if (req.method !== 'POST') throw errors.badRequest('请使用 POST');
      if (!sessionUser) throw errors.unauthorized('请先登录');
      const body = await readJson(req);
      const employeeId = Number(body.employeeId);
      const month = String(body.month || '');
      if (!employeeId || !/^\d{4}-\d{2}$/.test(month)) throw errors.badRequest('参数不完整');
      const target = db.prepare('SELECT id, user_id, name, email FROM employees WHERE id = ?').get(employeeId);
      if (!target) throw errors.notFound('员工不存在');
      const isSelf = target.user_id === sessionUser.id;
      if (!isSelf && !['HR', 'ADMIN'].includes(sessionUser.role)) {
        throw errors.forbidden('只能发送自己的工资条');
      }
      if (!target.email && !body.to) throw errors.badRequest('该员工未登记邮箱，请填写收件地址');
      const to = String(body.to || '').trim();
      if (to && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) throw errors.badRequest('收件邮箱格式不正确', { field: 'to' });
      const recipient = to || target.email;
      if (!to && /@zhihui\.com$/i.test(target.email)) {
        throw errors.badRequest('该员工登记的是演示邮箱，请在发送时填写真实收件地址');
      }
      const record = db.prepare('SELECT * FROM salary_records WHERE employee_id = ? AND month = ?').get(employeeId, month);
      if (!record) throw errors.notFound('工资条不存在');
      if (record.status !== '已发放') throw errors.forbidden('工资条发放后才能发送邮件');
      if (!mailer.configured) throw errors.upstream('邮箱通道未配置，无法发送工资条');
      await mailer.sendPayslip({ to: recipient, name: target.name, month, record });
      sendJson(res, 200, { ok: true, to: recipient.replace(/(.{2}).*(@.*)/, '$1***$2') });
      return;
    }

    if (pathname === '/api/ai/chat') {
      if (req.method !== 'POST') throw errors.badRequest('请使用 POST');
      if (!sessionUser) throw errors.unauthorized('请先登录');
      const aiBody = await readJson(req);
      const result = ai.handle({ user: sessionUser, body: aiBody });
      sendJson(res, result.status, result.body);
      return;
    }

    if (pathname.startsWith('/api/employee/') || pathname.startsWith('/api/notifications')) {
      if (!sessionUser) throw errors.unauthorized('请先登录');
      const body = req.method === 'GET' ? Object.fromEntries(url.searchParams) : await readJson(req);
      const result = employee.handle({ method: req.method, pathname, body, user: sessionUser });
      if (result) {
        sendJson(res, result.status, result.body);
        return;
      }
    }

    sendJson(res, 404, { ok: false, error: { code: 'NOT_FOUND', message: '接口不存在' } });
  }

  function serveStatic(req, res, pathname) {
    const alias = { '/': '/login.html', '/login': '/login.html', '/forgot': '/forgot.html', '/learn': '/learn.html', '/account': '/account.html', '/accounts': '/accounts.html' };
    let filePath = alias[pathname] || pathname;
    if (!filePath.startsWith('/')) filePath = `/${filePath}`;

    let decoded;
    try {
      decoded = decodeURIComponent(filePath);
    } catch {
      sendText(res, 400, 'Bad Request');
      return;
    }

    const target = path.normalize(path.join(config.publicDir, decoded));
    if (target !== config.publicDir && !target.startsWith(config.publicDir + path.sep)) {
      sendText(res, 403, 'Forbidden');
      return;
    }

    fs.stat(target, (err, stat) => {
      if (err || !stat.isFile()) {
        sendText(res, 404, '<!doctype html><meta charset="utf-8"><title>404</title><p>页面不存在，<a href="/login">返回登录</a></p>');
        return;
      }
      const ext = path.extname(target).toLowerCase();
      const type = MIME[ext] || 'application/octet-stream';
      const isHtml = ext === '.html';
      res.writeHead(200, {
        'Content-Type': type,
        'Content-Length': stat.size,
        'Cache-Control': isHtml ? 'no-store' : 'no-cache',
      });
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      fs.createReadStream(target).pipe(res);
    });
  }

  function serveUpload(req, res, pathname) {
    let name = '';
    try {
      name = decodeURIComponent(pathname.slice('/uploads/'.length));
    } catch {
      sendText(res, 400, 'Bad Request');
      return;
    }
    if (!name || name.includes('/') || name.includes('\\') || name.includes('..')) {
      sendText(res, 404, 'Not Found');
      return;
    }
    const target = path.join(config.uploadDir || path.join(config.root || path.join(__dirname, '..'), '..', 'uploads'), name);
    fs.stat(target, (err, stat) => {
      if (err || !stat.isFile()) {
        sendText(res, 404, 'Not Found');
        return;
      }
      const total = stat.size;
      const ext = path.extname(target).toLowerCase();
      const type = MIME[ext] || 'application/octet-stream';
      const base = {
        'Content-Type': type,
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'private, max-age=3600',
      };
      const range = String(req.headers.range || '');
      const match = range.match(/^bytes=(\d*)-(\d*)$/);
      if (match) {
        let start = match[1] === '' ? total - Number(match[2]) : Number(match[1]);
        let end = match[1] === '' || match[2] === '' ? total - 1 : Number(match[2]);
        start = Math.max(0, start);
        end = Math.min(total - 1, end);
        if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= total) {
          res.writeHead(416, { 'Content-Range': `bytes */${total}` });
          res.end();
          return;
        }
        res.writeHead(206, {
          ...base,
          'Content-Range': `bytes ${start}-${end}/${total}`,
          'Content-Length': end - start + 1,
        });
        if (req.method === 'HEAD') { res.end(); return; }
        fs.createReadStream(target, { start, end }).pipe(res);
        return;
      }
      res.writeHead(200, { ...base, 'Content-Length': total });
      if (req.method === 'HEAD') { res.end(); return; }
      fs.createReadStream(target).pipe(res);
    });
  }

  const server = http.createServer(async (req, res) => {
    securityHeaders(res);

    let url;
    try {
      url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    } catch {
      sendText(res, 400, 'Bad Request');
      return;
    }

    const pathname = url.pathname;
    if (pathname === '/learn' || pathname === '/learn.html') {
      res.setHeader('Content-Security-Policy', LEARN_CSP);
    }
    try {
      if (pathname.startsWith('/api/')) {
        await handleApi(req, res, pathname, url);
        return;
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        sendText(res, 405, 'Method Not Allowed');
        return;
      }

      /* 已登录访问根路径直接进工作台 */
      if (pathname === '/') {
        const token = parseCookies(req.headers.cookie)[config.cookieName] || '';
        if (auth.readSession(token)) {
          res.writeHead(302, { Location: '/app', 'Cache-Control': 'no-store' });
          res.end();
          return;
        }
      }

      /* 公开注册已关闭：账号统一由人事创建 */
      if (pathname === '/register' || pathname === '/register.html') {
        res.writeHead(302, { Location: '/login?notice=created-by-hr', 'Cache-Control': 'no-store' });
        res.end();
        return;
      }

      /* 账号管理页：人事 / 运维专用 */
      if (pathname === '/accounts' || pathname === '/accounts/') {
        const tokenForAccounts = parseCookies(req.headers.cookie)[config.cookieName] || '';
        const found = auth.readSession(tokenForAccounts);
        if (!found) {
          res.writeHead(302, { Location: '/login?next=%2Faccounts', 'Cache-Control': 'no-store' });
          res.end();
          return;
        }
        if (!['HR', 'ADMIN'].includes(found.user.role)) {
          res.writeHead(302, { Location: '/app', 'Cache-Control': 'no-store' });
          res.end();
          return;
        }
      }

      /* 运维控制台：仅运维人员 */
      if (pathname === '/ops' || pathname === '/ops/') {
        const tokenForOps = parseCookies(req.headers.cookie)[config.cookieName] || '';
        const foundOps = auth.readSession(tokenForOps);
        if (!foundOps) {
          res.writeHead(302, { Location: '/login?next=%2Fops', 'Cache-Control': 'no-store' });
          res.end();
          return;
        }
        if (foundOps.user.role !== 'ADMIN') {
          res.writeHead(302, { Location: '/app', 'Cache-Control': 'no-store' });
          res.end();
          return;
        }
        res.setHeader('Content-Security-Policy', APP_CSP);
        serveStatic(req, res, '/ops.html');
        return;
      }

      /* 工作台登录门禁：未登录跳登录页并带回跳地址 */
      if (pathname === '/app' || pathname === '/app/' || pathname === '/hrms/index.html') {
        const token = parseCookies(req.headers.cookie)[config.cookieName] || '';
        if (!auth.readSession(token)) {
          res.writeHead(302, { Location: '/login?next=%2Fapp', 'Cache-Control': 'no-store' });
          res.end();
          return;
        }
        res.setHeader('Content-Security-Policy', APP_CSP);
        serveStatic(req, res, '/hrms/index.html');
        return;
      }
      if (pathname === '/hrms' || pathname === '/hrms/') {
        res.writeHead(302, { Location: '/app', 'Cache-Control': 'no-store' });
        res.end();
        return;
      }

      if (pathname.startsWith('/uploads/')) {
        const tokenForMedia = parseCookies(req.headers.cookie)[config.cookieName] || '';
        if (!auth.readSession(tokenForMedia)) {
          sendText(res, 401, '请先登录后观看课程视频');
          return;
        }
        serveUpload(req, res, pathname);
        return;
      }

      serveStatic(req, res, pathname);
    } catch (err) {
      const httpErr = toHttpError(err);
      if (httpErr.status >= 500) logger.error('[error]', err && err.stack ? err.stack : err);
      if (res.headersSent) {
        res.end();
        return;
      }
      if (httpErr.extra && httpErr.extra.retryAfter) res.setHeader('Retry-After', String(httpErr.extra.retryAfter));
      const body = {
        ok: false,
        error: {
          code: httpErr.code || 'INTERNAL',
          message: httpErr.message,
          ...(httpErr.extra && httpErr.extra.field ? { field: httpErr.extra.field } : {}),
          ...(httpErr.extra && httpErr.extra.retryAfter ? { retryAfter: httpErr.extra.retryAfter } : {}),
          ...(httpErr.extra && Array.isArray(httpErr.extra.rows) ? { rows: httpErr.extra.rows } : {}),
        },
      };
      if (pathname.startsWith('/api/') || (req.headers.accept || '').includes('application/json')) {
        sendJson(res, httpErr.status || 500, body);
      } else {
        sendText(res, httpErr.status || 500, `<!doctype html><meta charset="utf-8"><p>${body.error.message}</p>`);
      }
    }
  });

  function close() {
    clearInterval(cleanupTimer);
    return new Promise((resolve) => {
      server.close(() => {
        try {
          db.close();
        } catch {
          /* already closed */
        }
        resolve();
      });
    });
  }

  return { server, db, auth, mailer, close };
}

if (require.main === module) {
  const config = loadConfig();
  const app = createApp(config);
  app.server.listen(config.port, config.host, () => {
    const base = `http://${config.host === '0.0.0.0' ? '127.0.0.1' : config.host}:${config.port}`;
    console.log(`\n  智汇人事 · 认证服务已启动`);
    console.log(`  ${base}/login`);
    console.log(`  模式：${config.devMode ? '演示数据（预留账号）' : '正式'}`);
    console.log(`  邮箱通道：${app.mailer.configured ? 'SMTP 真实发信' : config.devMode ? '未配置（验证码显示在页面 / 日志）' : '未配置（验证码发送会失败）'}\n`);
  });

  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, async () => {
      await app.close();
      process.exit(0);
    });
  }
}

module.exports = { createApp };
