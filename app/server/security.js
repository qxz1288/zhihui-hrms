'use strict';

const crypto = require('node:crypto');

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const KEY_LEN = 64;

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, KEY_LEN, { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P });
  return ['scrypt', SCRYPT_N, SCRYPT_R, SCRYPT_P, salt.toString('base64'), hash.toString('base64')].join('$');
}

function verifyPassword(password, stored) {
  try {
    const parts = String(stored).split('$');
    if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
    const [, n, r, p, saltB64, hashB64] = parts;
    const expected = Buffer.from(hashB64, 'base64');
    const actual = crypto.scryptSync(password, Buffer.from(saltB64, 'base64'), expected.length, {
      N: Number(n),
      r: Number(r),
      p: Number(p),
    });
    return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

function randomCode() {
  return String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
}

function hashCode(code, secret) {
  return crypto.createHmac('sha256', secret).update(String(code)).digest('hex');
}

function safeEqualHex(a, b) {
  const ba = Buffer.from(String(a), 'utf8');
  const bb = Buffer.from(String(b), 'utf8');
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

function newSessionToken() {
  return crypto.randomBytes(32).toString('base64url');
}

function sha256(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[A-Za-z]{2,}$/;

function parseIdentifier(channel, raw) {
  const value = typeof raw === 'string' ? raw.trim() : '';
  if (!value) {
    return { ok: false, message: channel === 'email' ? '请输入邮箱地址' : '请输入手机号' };
  }

  if (channel === 'email') {
    if (value.length > 254 || !EMAIL_RE.test(value)) {
      return { ok: false, message: '邮箱格式不正确，请检查后重试' };
    }
    return { ok: true, value: value.toLowerCase() };
  }

  if (channel === 'phone') {
    let digits = value.replace(/[\s-]/g, '');
    if (digits.startsWith('+86')) digits = digits.slice(3);
    else if (digits.startsWith('86') && digits.length === 13) digits = digits.slice(2);
    if (!/^1[3-9]\d{9}$/.test(digits)) {
      return { ok: false, message: '请输入 11 位中国大陆手机号' };
    }
    return { ok: true, value: digits };
  }

  return { ok: false, message: '不支持的账号类型' };
}

function checkPassword(password) {
  if (typeof password !== 'string' || password.length < 8 || password.length > 32) {
    return { ok: false, message: '密码需为 8–32 个字符' };
  }
  if (/\s/.test(password)) {
    return { ok: false, message: '密码不能包含空格' };
  }
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    return { ok: false, message: '密码需同时包含字母和数字' };
  }
  return { ok: true };
}

const USERNAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{1,19}$/;

function checkUsername(raw) {
  const value = typeof raw === 'string' ? raw.trim() : '';
  if (!value) return { ok: false, message: '请输入登录名' };
  if (!USERNAME_RE.test(value)) {
    return { ok: false, message: '登录名需 2–20 位，以字母或数字开头，只能包含字母、数字、点、下划线、短横线' };
  }
  return { ok: true, value };
}

function checkName(name) {
  const value = typeof name === 'string' ? name.trim() : '';
  if (value.length < 2 || value.length > 20) {
    return { ok: false, message: '姓名需为 2–20 个字符' };
  }
  if (!/^[\u4e00-\u9fa5A-Za-z][\u4e00-\u9fa5A-Za-z·.\s]*$/.test(value)) {
    return { ok: false, message: '姓名只能包含中英文字母、空格和间隔号' };
  }
  return { ok: true, value };
}

function maskIdentifier(channel, value) {
  if (channel === 'email') {
    const [local, domain] = String(value).split('@');
    const head = local.slice(0, 1);
    return `${head}${'*'.repeat(Math.max(2, Math.min(6, local.length - 1)))}@${domain}`;
  }
  return `${String(value).slice(0, 3)}****${String(value).slice(-4)}`;
}

function defaultName(channel, value) {
  if (channel === 'phone') return `用户${String(value).slice(-4)}`;
  return String(value).split('@')[0].slice(0, 20);
}

function clientIp(req, trustProxy) {
  if (trustProxy) {
    const forwarded = req.headers['x-forwarded-for'];
    if (typeof forwarded === 'string' && forwarded.trim()) {
      return forwarded.split(',')[0].trim().replace(/^::ffff:/, '');
    }
  }
  const remote = (req.socket && req.socket.remoteAddress) || '';
  return remote.replace(/^::ffff:/, '');
}

module.exports = {
  hashPassword,
  verifyPassword,
  randomCode,
  hashCode,
  safeEqualHex,
  newSessionToken,
  sha256,
  parseIdentifier,
  checkPassword,
  checkUsername,
  checkName,
  maskIdentifier,
  defaultName,
  clientIp,
};
