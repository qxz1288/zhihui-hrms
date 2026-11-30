'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = path.join(__dirname, '..');

function readEnvFile(file) {
  try {
    process.loadEnvFile(file);
  } catch (err) {
    if (err && err.code !== 'ENOENT') throw err;
  }
}

function bool(value, fallback) {
  if (value === undefined || value === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(value).toLowerCase());
}

function int(value, fallback) {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) ? n : fallback;
}

function ensureSecret(dataDir) {
  const fromEnv = (process.env.AUTH_SECRET || '').trim();
  if (fromEnv.length >= 32) return fromEnv;

  const file = path.join(dataDir, '.secret');
  try {
    const saved = fs.readFileSync(file, 'utf8').trim();
    if (saved.length >= 32) return saved;
  } catch {
    /* first run */
  }
  const generated = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(file, generated + '\n', { mode: 0o600 });
  return generated;
}

/**
 * 读取配置：优先真实环境变量 / .env，其余给出可运行的默认值。
 * 测试可以传入 overrides 覆盖任意字段。
 */
function loadConfig(overrides = {}) {
  readEnvFile(path.join(ROOT, '.env'));

  const dataDir = path.join(ROOT, 'data');
  fs.mkdirSync(dataDir, { recursive: true });

  const devMode = bool(process.env.AUTH_DEV_MODE, true);
  const port = int(process.env.PORT, 5180);
  const host = process.env.HOST || '127.0.0.1';

  const config = {
    root: ROOT,
    publicDir: path.join(ROOT, 'public'),
    dataDir,
    /* 课程视频等本地媒体：默认放在项目外层的 uploads/，避免混进静态代码目录 */
    uploadDir: process.env.UPLOAD_DIR || path.join(ROOT, '..', 'uploads'),
    dbFile: process.env.DB_FILE || path.join(dataDir, 'auth.db'),
    host,
    port,
    appName: '智汇人事',
    devMode,
    secret: ensureSecret(dataDir),
    codeTtlSec: int(process.env.CODE_TTL_SEC, 300),
    resendSec: int(process.env.CODE_RESEND_SEC, 60),
    maxAttempts: int(process.env.CODE_MAX_ATTEMPTS, 5),
    maxCodesPerHour: int(process.env.CODE_MAX_PER_HOUR, 5),
    maxCodesPerIpHour: int(process.env.CODE_MAX_PER_IP_HOUR, 30),
    sessionDays: int(process.env.SESSION_DAYS, 7),
    operatorPassword: process.env.OPERATOR_PASS || 'Ops@2026',
    /* 公司总邮箱：只用于收发验证码与“邮箱登录”的身份校验，缺省复用 SMTP 发件地址 */
    companyMailbox: String(process.env.COMPANY_MAILBOX || process.env.SMTP_USER || '')
      .trim()
      .toLowerCase(),
    cookieName: 'zhihui_sid',
    cookieSecure: bool(process.env.COOKIE_SECURE, false),
    trustProxy: bool(process.env.TRUST_PROXY, false),
    origin: process.env.APP_ORIGIN || '',
    smtp: {
      host: process.env.SMTP_HOST || '',
      port: int(process.env.SMTP_PORT, 465),
      secure: bool(process.env.SMTP_SECURE, true),
      user: process.env.SMTP_USER || '',
      pass: process.env.SMTP_PASS || '',
      from: process.env.MAIL_FROM || '',
      ignoreTLS: bool(process.env.SMTP_IGNORE_TLS, false),
      allowInvalidCert: bool(process.env.SMTP_ALLOW_INVALID_CERT, false),
    },
  };

  // 深合并 smtp，便于测试注入
  for (const [key, value] of Object.entries(overrides)) {
    if (value && typeof value === 'object' && !Array.isArray(value) && config[key] && typeof config[key] === 'object') {
      config[key] = { ...config[key], ...value };
    } else {
      config[key] = value;
    }
  }

  return config;
}

module.exports = { loadConfig, ROOT };
