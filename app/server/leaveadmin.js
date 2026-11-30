'use strict';

/**
 * 智汇人事 · 假期配置与额度调整
 * - 假期类型：增删改查（code 不可变，已被引用的类型不能删除）
 * - 员工额度：按年度查询、人工调整并留痕
 * 路由 /api/hr/leave-types、/api/hr/employees/:id/balances*，由 hr.handle 鉴权后转交。
 */

const { errors } = require('./errors');

const LEAVE_SEED = [
  ['annual', '年假', 1, 5, 0.5, 0, 1],
  ['personal', '事假', 0, 3, 0.5, 0, 2],
  ['sick', '病假', 1, 8, 0.5, 1, 3],
  ['comp', '调休', 1, 2, 0.5, 0, 4],
  ['marriage', '婚假', 1, 10, 1, 1, 5],
];

function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

function boolOf(value, fallback) {
  if (value === undefined) return fallback;
  if (value === true || value === 1 || value === '1' || value === 'true') return 1;
  if (value === false || value === 0 || value === '0' || value === 'false') return 0;
  throw errors.badRequest('布尔字段取值不合法', { field: 'paid' });
}

function textOf(value, label, { min = 1, max = 30, required = true, field = 'name' } = {}) {
  const text = typeof value === 'string' ? value.trim() : value == null ? '' : String(value).trim();
  if (!text) {
    if (required) throw errors.badRequest(`请填写${label}`, { field });
    return '';
  }
  if (text.length < min) throw errors.badRequest(`${label}至少 ${min} 个字符`, { field });
  if (text.length > max) throw errors.badRequest(`${label}不能超过 ${max} 个字符`, { field });
  return text;
}

function numberOf(value, label, { min = 0, max = 365, field = 'annualDays' } = {}) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < min || n > max) {
    throw errors.badRequest(`${label}应为 ${min}–${max} 之间的数字`, { field });
  }
  if (Math.abs(n * 2 - Math.round(n * 2)) > 1e-9) {
    throw errors.badRequest(`${label}最小单位为 0.5`, { field });
  }
  return round2(n);
}

function createLeaveAdminApi({ db, clock }) {
  const now = typeof clock === 'function' ? clock : () => Date.now();

  const seed = db.prepare(`
    INSERT OR IGNORE INTO leave_types (code, name, paid, annual_days, min_unit, requires_proof, status, sort, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)
  `);
  const stamp = now();
  LEAVE_SEED.forEach(([code, name, paid, days, unit, proof, sort]) => {
    seed.run(code, name, paid, days, unit, proof, sort, stamp, stamp);
  });

  const stmts = {
    allTypes: db.prepare('SELECT * FROM leave_types ORDER BY sort, code'),
    typeByCode: db.prepare('SELECT * FROM leave_types WHERE code = ?'),
    insertType: db.prepare(`
      INSERT INTO leave_types (code, name, paid, annual_days, min_unit, requires_proof, status, sort, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `),
    updateType: db.prepare(`
      UPDATE leave_types SET name = ?, paid = ?, annual_days = ?, min_unit = ?, requires_proof = ?,
        status = ?, sort = ?, updated_at = ? WHERE code = ?
    `),
    deleteType: db.prepare('DELETE FROM leave_types WHERE code = ?'),
    typeUsage: db.prepare(`
      SELECT (SELECT COUNT(*) FROM leave_balances WHERE type = ?) +
             (SELECT COUNT(*) FROM leave_applies WHERE type = ?) AS n
    `),
    balance: db.prepare('SELECT * FROM leave_balances WHERE employee_id = ? AND year = ? AND type = ?'),
    balances: db.prepare('SELECT * FROM leave_balances WHERE employee_id = ? AND year = ? ORDER BY type'),
    upsertBalance: db.prepare(`
      INSERT INTO leave_balances (employee_id, year, type, total, used) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(employee_id, year, type) DO UPDATE SET total = excluded.total, used = excluded.used
    `),
    insertLog: db.prepare(`
      INSERT INTO leave_balance_logs (employee_id, year, type, before_total, before_used, after_total, after_used,
        reason, operator_id, operator_name, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `),
    logs: db.prepare('SELECT * FROM leave_balance_logs WHERE employee_id = ? ORDER BY id DESC LIMIT 50'),
    employee: db.prepare('SELECT * FROM employees WHERE id = ?'),
  };

  function typeUsage(code) {
    return stmts.typeUsage.get(code, code).n;
  }

  function typeView(row, withUsage) {
    return {
      code: row.code,
      name: row.name,
      paid: !!row.paid,
      annualDays: row.annual_days,
      minUnit: row.min_unit,
      requiresProof: !!row.requires_proof,
      status: row.status,
      sort: row.sort,
      usage: withUsage ? typeUsage(row.code) : undefined,
    };
  }

  function listTypes() {
    return { types: stmts.allTypes.all().map((row) => typeView(row, true)) };
  }

  function createType(body) {
    const code = textOf(body.code, '类型编码', { min: 2, max: 20, field: 'code' });
    if (!/^[a-z][a-z0-9_]{1,19}$/.test(code)) {
      throw errors.badRequest('类型编码需以小写字母开头，仅含小写字母、数字、下划线', { field: 'code' });
    }
    if (stmts.typeByCode.get(code)) throw errors.conflict('该假期类型已存在', { field: 'code' });
    const name = textOf(body.name, '类型名称', { min: 2, max: 10 });
    const paid = boolOf(body.paid, 1);
    const annualDays = numberOf(body.annualDays === undefined ? 0 : body.annualDays, '年度额度', { max: 30 });
    const minUnit = numberOf(body.minUnit === undefined ? 0.5 : body.minUnit, '最小单位', { min: 0.5, max: 1, field: 'minUnit' });
    const requiresProof = boolOf(body.requiresProof, 0);
    const sort = body.sort === undefined || body.sort === '' ? 99 : numberOf(body.sort, '排序', { max: 9999, field: 'sort' });
    let status = 'active';
    if (body.status !== undefined) {
      status = String(body.status);
      if (!['active', 'inactive'].includes(status)) {
        throw errors.badRequest('状态只能为 active 或 inactive', { field: 'status' });
      }
    }
    const at = now();
    stmts.insertType.run(code, name, paid, annualDays, minUnit, requiresProof, status, sort, at, at);
    return { type: typeView(stmts.typeByCode.get(code), true) };
  }

  function updateType(code, body) {
    const current = stmts.typeByCode.get(code);
    if (!current) throw errors.notFound('假期类型不存在');
    const name = body.name === undefined ? current.name : textOf(body.name, '类型名称', { min: 2, max: 10 });
    const paid = body.paid === undefined ? current.paid : boolOf(body.paid, current.paid);
    const annualDays = body.annualDays === undefined ? current.annual_days
      : numberOf(body.annualDays, '年度额度', { max: 30 });
    const minUnit = body.minUnit === undefined ? current.min_unit
      : numberOf(body.minUnit, '最小单位', { min: 0.5, max: 1, field: 'minUnit' });
    const requiresProof = body.requiresProof === undefined ? current.requires_proof
      : boolOf(body.requiresProof, current.requires_proof);
    let status = current.status;
    if (body.status !== undefined) {
      status = String(body.status);
      if (!['active', 'inactive'].includes(status)) {
        throw errors.badRequest('状态只能为 active 或 inactive', { field: 'status' });
      }
    }
    const sort = body.sort === undefined ? current.sort : numberOf(body.sort, '排序', { max: 9999, field: 'sort' });
    stmts.updateType.run(name, paid, annualDays, minUnit, requiresProof, status, sort, now(), code);
    return { type: typeView(stmts.typeByCode.get(code), true) };
  }

  function deleteType(code) {
    const current = stmts.typeByCode.get(code);
    if (!current) throw errors.notFound('假期类型不存在');
    if (typeUsage(code) > 0) {
      throw errors.conflict('该类型已有余额或请假记录，不能删除，可改为停用', { field: 'code' });
    }
    stmts.deleteType.run(code);
    return { deleted: code };
  }

  function yearOf(value) {
    if (value === undefined || value === '') return Number(new Date().getFullYear());
    const year = Number(value);
    if (!Number.isInteger(year) || year < 2000 || year > 2100) {
      throw errors.badRequest('年度不合法', { field: 'year' });
    }
    return year;
  }

  function balanceList(employeeId, yearValue) {
    const employee = stmts.employee.get(employeeId);
    if (!employee) throw errors.notFound('员工不存在');
    const year = yearOf(yearValue);
    const rows = stmts.balances.all(employeeId, year);
    const allTypes = stmts.allTypes.all();
    const codes = new Set(allTypes.map((t) => t.code));
    const extra = rows.filter((row) => !codes.has(row.type)).map((row) => row.type);
    const merged = allTypes.map((t) => t.code).concat(extra);
    const balances = merged.map((code) => {
      const type = allTypes.find((t) => t.code === code);
      const row = rows.find((item) => item.type === code) || { total: 0, used: 0 };
      return {
        type: code,
        label: type ? type.name : code,
        total: round2(row.total),
        used: round2(row.used),
        remaining: round2(row.total - row.used),
        paid: type ? !!type.paid : false,
        minUnit: type ? type.min_unit : 0.5,
        status: type ? type.status : 'inactive',
      };
    });
    return { employeeId, year, balances, logs: stmts.logs.all(employeeId).map((row) => ({
      id: row.id,
      year: row.year,
      type: row.type,
      beforeTotal: row.before_total,
      beforeUsed: row.before_used,
      afterTotal: row.after_total,
      afterUsed: row.after_used,
      reason: row.reason,
      operatorName: row.operator_name,
      createdAt: row.created_at,
    })) };
  }

  function adjustBalance(employeeId, body, actor) {
    const employee = stmts.employee.get(employeeId);
    if (!employee) throw errors.notFound('员工不存在');
    const year = yearOf(body.year);
    const type = textOf(body.type, '假期类型', { min: 2, max: 20 });
    const leaveType = stmts.typeByCode.get(type);
    if (!leaveType) throw errors.badRequest('假期类型不存在', { field: 'type' });
    const reason = textOf(body.reason, '调整原因', { min: 4, max: 120, field: 'reason' });
    const current = stmts.balance.get(employeeId, year, type) || { total: 0, used: 0 };
    const hasTotal = body.total !== undefined && body.total !== '';
    const hasUsed = body.used !== undefined && body.used !== '';
    if (!hasTotal && !hasUsed) throw errors.badRequest('请填写调整后的额度或已用天数', { field: 'total' });

    const total = hasTotal ? numberOf(body.total, '额度', { max: 365, field: 'total' }) : round2(current.total);
    const used = hasUsed ? numberOf(body.used, '已用天数', { max: 365, field: 'used' }) : round2(current.used);
    if (used > total) throw errors.badRequest('已用天数不能大于额度', { field: 'used' });
    if (round2(total) === round2(current.total) && round2(used) === round2(current.used)) {
      throw errors.badRequest('额度没有变化', { field: 'total' });
    }

    const at = now();
    db.exec('BEGIN IMMEDIATE');
    try {
      stmts.upsertBalance.run(employeeId, year, type, total, used);
      stmts.insertLog.run(employeeId, year, type, current.total, current.used, total, used,
        reason, actor.id, actor.name, at);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
    return {
      balance: {
        type,
        label: leaveType.name,
        total,
        used,
        remaining: round2(total - used),
      },
    };
  }

  function handle({ method, pathname, body, actor }) {
    const payload = body || {};

    const typeMatch = pathname.match(/^\/api\/hr\/leave-types\/([a-z][a-z0-9_]{1,19})$/);
    if (pathname === '/api/hr/leave-types' && method === 'GET') {
      return { status: 200, body: { ok: true, ...listTypes() } };
    }
    if (pathname === '/api/hr/leave-types' && method === 'POST') {
      return { status: 201, body: { ok: true, ...createType(payload) } };
    }
    if (typeMatch && method === 'PATCH') {
      return { status: 200, body: { ok: true, ...updateType(typeMatch[1], payload) } };
    }
    if (typeMatch && method === 'DELETE') {
      return { status: 200, body: { ok: true, ...deleteType(typeMatch[1]) } };
    }

    let match = pathname.match(/^\/api\/hr\/employees\/(\d+)\/balances$/);
    if (match && method === 'GET') {
      return { status: 200, body: { ok: true, ...balanceList(Number(match[1]), payload.year) } };
    }
    match = pathname.match(/^\/api\/hr\/employees\/(\d+)\/balances\/adjust$/);
    if (match && method === 'POST') {
      return { status: 200, body: { ok: true, ...adjustBalance(Number(match[1]), payload, actor) } };
    }

    return null;
  }

  return { handle, listTypes };
}

module.exports = { createLeaveAdminApi };
