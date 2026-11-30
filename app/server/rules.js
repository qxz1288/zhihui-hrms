'use strict';

/**
 * 考勤规则：单行配置（id=1），由人事/运维维护。
 * 打卡判定使用同一份规则，避免前端展示与后端计算不一致。
 */

const { errors } = require('./errors');

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

function asInt(value, fallback) {
  const n = Number(value);
  return Number.isInteger(n) ? n : fallback;
}

function getRules(db) {
  const row = db
    .prepare('SELECT work_start, work_end, late_buffer, missing_days, method, updated_at, updated_by FROM attendance_rules WHERE id = 1')
    .get();
  return {
    workStart: row ? row.work_start : '09:00',
    workEnd: row ? row.work_end : '18:00',
    lateBuffer: row ? row.late_buffer : 5,
    missingDays: row ? row.missing_days : 3,
    method: row ? row.method : 'Wi-Fi + GPS 双校验',
    updatedAt: row ? row.updated_at || null : null,
    updatedBy: row ? row.updated_by || null : null,
  };
}

function updateRules(db, body, actor) {
  const current = getRules(db);
  const workStart = String(body.workStart || current.workStart).trim();
  const workEnd = String(body.workEnd || current.workEnd).trim();
  const lateBuffer = asInt(body.lateBuffer, current.lateBuffer);
  const missingDays = asInt(body.missingDays, current.missingDays);
  const method = String(body.method || current.method).trim();

  if (!TIME_RE.test(workStart)) throw errors.badRequest('上班时间格式应为 HH:MM', { field: 'workStart' });
  if (!TIME_RE.test(workEnd)) throw errors.badRequest('下班时间格式应为 HH:MM', { field: 'workEnd' });
  if (workStart >= workEnd) throw errors.badRequest('上班时间必须早于下班时间', { field: 'workEnd' });
  if (lateBuffer < 0 || lateBuffer > 60) throw errors.badRequest('迟到缓冲需在 0–60 分钟之间', { field: 'lateBuffer' });
  if (missingDays < 1 || missingDays > 30) throw errors.badRequest('补卡期限需在 1–30 天之间', { field: 'missingDays' });
  if (!method || method.length > 40) throw errors.badRequest('打卡方式不能为空且不超过 40 字', { field: 'method' });

  db.prepare(
    'UPDATE attendance_rules SET work_start = ?, work_end = ?, late_buffer = ?, missing_days = ?, method = ?, updated_at = ?, updated_by = ? WHERE id = 1'
  ).run(workStart, workEnd, lateBuffer, missingDays, method, Date.now(), actor ? actor.id : null);

  return getRules(db);
}

module.exports = { getRules, updateRules };
