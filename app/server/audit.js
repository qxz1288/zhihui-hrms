'use strict';

/* 操作审计：业务动作写入 operation_logs，供运维端查询。
   写入失败不影响主流程（审计不是业务前置条件）。 */
function logOperation(db, { actor, action, targetType, targetId, detail, ip } = {}) {
  if (!db || !action) return;
  try {
    db.prepare(
      `INSERT INTO operation_logs (actor_id, actor_name, actor_role, action, target_type, target_id, detail, ip, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      actor && actor.id != null ? Number(actor.id) : null,
      actor && actor.name ? String(actor.name) : null,
      actor && actor.role ? String(actor.role) : null,
      String(action),
      targetType ? String(targetType) : null,
      targetId != null ? String(targetId) : null,
      detail ? (typeof detail === 'string' ? detail : JSON.stringify(detail)) : null,
      ip || null,
      Date.now()
    );
  } catch (err) {
    /* 忽略审计写入失败 */
  }
}

module.exports = { logOperation };
