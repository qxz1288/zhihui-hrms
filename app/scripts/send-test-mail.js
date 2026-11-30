#!/usr/bin/env node
'use strict';

/**
 * 邮件通道自检：
 *   node scripts/send-test-mail.js you@example.com
 *
 * 读取 .env 中的 SMTP_* 配置，先 verify 连接，再发送一封真实的验证码邮件。
 * 用于在正式启用前确认 SMTP 账号、授权码与发件人域名都可用。
 */

const { loadConfig } = require('../server/config');
const { createMailer } = require('../server/mailer');

async function main() {
  const to = process.argv[2];
  if (!to) {
    console.error('用法：node scripts/send-test-mail.js <收件邮箱>');
    process.exitCode = 2;
    return;
  }

  const config = loadConfig();
  const mailer = createMailer(config, console);

  if (!mailer.configured) {
    console.error('未配置 SMTP_HOST，无法发送测试邮件。请先在 .env 中填写 SMTP_* 配置。');
    process.exitCode = 2;
    return;
  }

  const check = await mailer.verify();
  if (!check.ok) {
    console.error('SMTP 连接校验失败。');
    process.exitCode = 1;
    return;
  }

  const code = String(Math.floor(100000 + Math.random() * 900000));
  await mailer.sendCode({ to, code, purpose: 'login', minutes: 5 });
  console.log(`测试邮件已发送至 ${to}，验证码 ${code}（仅用于通道自检）。`);
}

main().catch((err) => {
  console.error('发送失败：', err && err.message ? err.message : err);
  process.exitCode = 1;
});
