'use strict';

const { errors } = require('./errors');
const { randomCode, hashCode, safeEqualHex } = require('./security');

function createCodes({ db, config, mailer, clock = Date.now }) {
  const selectLatest = db.prepare(
    `SELECT id, created_at FROM verification_codes
     WHERE channel = ? AND identifier = ? AND purpose = ?
     ORDER BY created_at DESC LIMIT 1`
  );
  const countRecent = db.prepare(
    `SELECT COUNT(*) AS n FROM verification_codes
     WHERE identifier = ? AND created_at > ?`
  );
  const countRecentByIp = db.prepare(
    `SELECT COUNT(*) AS n FROM verification_codes
     WHERE ip = ? AND created_at > ?`
  );
  const invalidate = db.prepare(
    `UPDATE verification_codes SET consumed_at = ?
     WHERE channel = ? AND identifier = ? AND purpose = ? AND consumed_at IS NULL`
  );
  const insert = db.prepare(
    `INSERT INTO verification_codes (channel, identifier, purpose, code_hash, expires_at, created_at, ip)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  );
  const findActive = db.prepare(
    `SELECT * FROM verification_codes
     WHERE channel = ? AND identifier = ? AND purpose = ?
       AND consumed_at IS NULL AND expires_at > ?
     ORDER BY created_at DESC LIMIT 1`
  );
  const bumpAttempts = db.prepare('UPDATE verification_codes SET attempts = attempts + 1 WHERE id = ?');
  const consume = db.prepare('UPDATE verification_codes SET consumed_at = ? WHERE id = ?');
  const auditStmt = db.prepare(
    `INSERT INTO auth_events (event, channel, identifier, user_id, ip, detail, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  );

  function audit(event, { channel, identifier, userId = null, ip = '', detail = '' } = {}) {
    try {
      auditStmt.run(event, channel || null, identifier || null, userId, ip || null, detail || null, clock());
    } catch (err) {
      // 审计不应阻断主流程
      console.error('[audit]', err.message);
    }
  }

  async function issue({ channel, identifier, to, purpose, ip = '' }) {
    const now = clock();
    const recipient = to || identifier;
    const latest = selectLatest.get(channel, identifier, purpose);
    if (latest) {
      const elapsed = now - Number(latest.created_at);
      const waitMs = config.resendSec * 1000 - elapsed;
      if (waitMs > 0) {
        const wait = Math.ceil(waitMs / 1000);
        throw errors.tooMany(`发送太频繁，请 ${wait} 秒后再试`, wait);
      }
    }

    const hourAgo = now - 60 * 60 * 1000;
    const perTarget = countRecent.get(identifier, hourAgo);
    if (Number(perTarget.n) >= config.maxCodesPerHour) {
      throw errors.tooMany('该账号今日获取验证码次数过多，请 1 小时后再试', 3600);
    }
    if (ip) {
      const perIp = countRecentByIp.get(ip, hourAgo);
      if (Number(perIp.n) >= config.maxCodesPerIpHour) {
        throw errors.tooMany('当前网络获取验证码过于频繁，请稍后再试', 3600);
      }
    }

    const minutes = Math.max(1, Math.round(config.codeTtlSec / 60));
    const code = randomCode();
    const expiresAt = now + config.codeTtlSec * 1000;

    invalidate.run(now, channel, identifier, purpose);
    const result = insert.run(channel, identifier, purpose, hashCode(code, config.secret), expiresAt, now, ip || null);
    const codeId = Number(result.lastInsertRowid);

    let sent;
    try {
      sent = await mailer.sendCode({ to: recipient, code, purpose, minutes });
    } catch (err) {
      consume.run(clock(), codeId);
      audit('code.failed', { channel, identifier, ip, detail: String(err.message || err).slice(0, 300) });
      throw errors.upstream('验证码邮件发送失败，请稍后重试或联系管理员检查邮箱通道');
    }

    audit('code.sent', { channel, identifier, ip, detail: sent.dev ? 'dev' : 'live' });

    return {
      ok: true,
      expiresIn: config.codeTtlSec,
      cooldown: config.resendSec,
      dev: Boolean(sent.dev),
      devCode: sent.dev && config.devMode ? code : undefined,
    };
  }

  function verify({ channel, identifier, purpose, code }) {
    const now = clock();
    if (typeof code !== 'string' || !/^\d{6}$/.test(code)) {
      throw errors.badRequest('请输入 6 位数字验证码', { field: 'code' });
    }

    const row = findActive.get(channel, identifier, purpose, now);
    if (!row) {
      throw errors.badRequest('验证码已过期或未发送，请重新获取', { field: 'code' });
    }

    if (Number(row.attempts) >= config.maxAttempts) {
      consume.run(now, row.id);
      throw errors.badRequest('尝试次数过多，请重新获取验证码', { field: 'code' });
    }

    bumpAttempts.run(row.id);

    if (!safeEqualHex(row.code_hash, hashCode(code, config.secret))) {
      audit('code.mismatch', { channel, identifier, detail: `code#${row.id}` });
      throw errors.badRequest('验证码不正确，请检查后重试', { field: 'code' });
    }

    consume.run(now, row.id);
    return true;
  }

  function cleanup() {
    const now = clock();
    db.prepare('DELETE FROM verification_codes WHERE expires_at < ? AND created_at < ?').run(now - 24 * 3600 * 1000, now - 24 * 3600 * 1000);
    db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(now);
  }

  return { issue, verify, audit, cleanup };
}

module.exports = { createCodes };
