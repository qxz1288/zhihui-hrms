'use strict';

const dns = require('node:dns');
const net = require('node:net');
const nodemailer = require('nodemailer');

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderEmail({ appName, code, minutes, purpose }) {
  const action = purpose === 'create' ? '创建员工账号' : '登录账号';
  const safeApp = escapeHtml(appName);
  return `<!doctype html>
<html lang="zh-CN">
<body style="margin:0;padding:0;background:#f3f0e8;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f0e8;padding:32px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#fffdf8;border:1px solid #e2ddd0;border-radius:14px;overflow:hidden;font-family:-apple-system,'PingFang SC','Microsoft YaHei',sans-serif;">
          <tr>
            <td style="background:#0f1613;padding:26px 32px;">
              <div style="font-size:12px;letter-spacing:.18em;color:#8fb3a6;text-transform:uppercase;">${safeApp} · HRMS</div>
              <div style="margin-top:8px;font-size:20px;color:#f6f4ef;font-weight:600;">${safeApp}</div>
            </td>
          </tr>
          <tr>
            <td style="padding:34px 32px 10px;">
              <div style="font-size:15px;color:#1b2620;line-height:1.7;">你正在${action}，请在页面中输入以下验证码：</div>
              <div style="margin:22px 0 8px;padding:18px 0;border:1px dashed #cfc7b4;border-radius:10px;text-align:center;background:#faf7ef;">
                <span style="font-family:Georgia,'Times New Roman',serif;font-size:38px;letter-spacing:12px;color:#0c6e5c;font-weight:700;">${escapeHtml(code)}</span>
              </div>
              <div style="font-size:13px;color:#6f7a72;line-height:1.7;">验证码 ${minutes} 分钟内有效，仅可使用一次。请勿转发给他人。</div>
            </td>
          </tr>
          <tr>
            <td style="padding:22px 32px 30px;">
              <div style="border-top:1px solid #eee8da;padding-top:16px;font-size:12px;color:#9aa39c;line-height:1.7;">
                如果这不是你的操作，请忽略此邮件，你的账号不会有任何变化。
              </div>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

/**
 * 有些网络环境（公司代理 / 本地 DNS 劫持）会让 c-ares 的 resolve4 返回
 * 无法直连的假地址，而操作系统 getaddrinfo 是正常的。nodemailer 内部用
 * c-ares 解析主机名，因此这里先用 dns.lookup 拿到真实 IP，再带 SNI 连接。
 */
async function resolveHost(host) {
  if (net.isIP(host)) return host;
  try {
    const found = await dns.promises.lookup(host, { family: 4 });
    return found.address;
  } catch {
    const found = await dns.promises.lookup(host);
    return found.address;
  }
}

function createMailer(config, logger = console) {
  const smtp = config.smtp;
  let transporterPromise = null;

  async function buildTransporter() {
    const address = await resolveHost(smtp.host);
    const tls = {};
    if (!net.isIP(smtp.host)) tls.servername = smtp.host;
    if (smtp.allowInvalidCert) tls.rejectUnauthorized = false;
    logger.info(`[mail] SMTP ${smtp.host} → ${address}:${smtp.port}（${smtp.secure ? 'SSL' : 'STARTTLS'}）`);
    return nodemailer.createTransport({
      host: address,
      port: smtp.port,
      secure: smtp.secure,
      ignoreTLS: smtp.ignoreTLS,
      auth: smtp.user ? { user: smtp.user, pass: smtp.pass } : undefined,
      tls: Object.keys(tls).length ? tls : undefined,
      connectionTimeout: 12000,
      greetingTimeout: 12000,
      socketTimeout: 20000,
    });
  }

  function getTransporter() {
    if (!transporterPromise) {
      transporterPromise = buildTransporter().catch((err) => {
        transporterPromise = null;
        throw err;
      });
    }
    return transporterPromise;
  }

  const from = smtp.from || (smtp.user ? `"${config.appName}" <${smtp.user}>` : `"${config.appName}" <no-reply@localhost>`);

  async function sendCode({ to, code, purpose, minutes }) {
    if (!smtp.host) {
      if (!config.devMode) {
        throw new Error('SMTP 未配置：请设置 SMTP_HOST / SMTP_USER / SMTP_PASS / MAIL_FROM');
      }
      logger.info(`[mail:dev] ${purpose} → ${to} · 验证码 ${code}（${minutes} 分钟内有效）`);
      return { dev: true };
    }

    const transporter = await getTransporter();
    await transporter.sendMail({
      from,
      to,
      subject: `【${config.appName}】验证码 ${code}（${minutes} 分钟内有效）`,
      text: `你正在${purpose === 'create' ? '创建员工账号' : '登录账号'}，验证码：${code}。${minutes} 分钟内有效，请勿转发给他人。`,
      html: renderEmail({ appName: config.appName, code, minutes, purpose }),
    });
    return { dev: false };
  }

  async function sendPayslip({ to, name, month, record }) {
    if (!smtp.host) {
      throw new Error('SMTP 未配置：无法发送工资条邮件');
    }
    const money = (v) => '¥' + Number(v || 0).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const rows = [
      ['基本工资', record.base], ['岗位工资', record.post], ['绩效奖金', record.perf], ['交通 / 餐补', record.allowance],
      ['社会保险', -record.social], ['住房公积金', -record.fund], ['个人所得税', -record.tax]
    ].map(([label, value]) => `<tr><td style="padding:8px 0;color:#5d6a62;">${escapeHtml(label)}</td><td align="right" style="padding:8px 0;color:#1b2620;font-family:Georgia,serif;">${money(value)}</td></tr>`).join('');
    const html = `<!doctype html><html lang="zh-CN"><body style="margin:0;background:#f3f0e8;padding:28px 12px;font-family:-apple-system,'PingFang SC','Microsoft YaHei',sans-serif;">
      <table role="presentation" width="100%" style="max-width:520px;margin:0 auto;background:#fffdf8;border:1px solid #e2ddd0;border-radius:14px;overflow:hidden;">
        <tr><td style="background:#0f1613;padding:22px 28px;color:#f6f4ef;">
          <div style="font-size:11px;letter-spacing:.18em;color:#8fb3a6;">${escapeHtml(config.appName)} · PAYSLIP</div>
          <div style="margin-top:6px;font-size:19px;">${escapeHtml(month)} 工资条</div>
        </td></tr>
        <tr><td style="padding:24px 28px;">
          <p style="margin:0 0 14px;color:#1b2620;">${escapeHtml(name)}，你好。以下是你 ${escapeHtml(month)} 的工资明细：</p>
          <table role="presentation" width="100%" style="border-top:1px solid #eee8da;border-bottom:1px solid #eee8da;">${rows}</table>
          <p style="margin:18px 0 4px;color:#5d6a62;font-size:13px;">实发工资</p>
          <p style="margin:0;font-family:Georgia,serif;font-size:28px;color:#0c6e5c;">${money(record.net)}</p>
          <p style="margin:18px 0 0;font-size:12px;color:#9aa39c;line-height:1.7;">本邮件为工资条摘要，正式工资条以系统内 PDF 为准。如对金额有疑问，请在发放后 5 个工作日内联系人力资源部薪酬专员。</p>
        </td></tr>
      </table></body></html>`;
    const transporter = await getTransporter();
    await transporter.sendMail({
      from,
      to,
      subject: `【${config.appName}】${month} 工资条`,
      text: `${name} 你好，${month} 工资条：应发 ${record.gross}，实发 ${record.net}。请登录系统查看完整明细。`,
      html
    });
    return { ok: true };
  }

  async function verify() {
    if (!smtp.host) return { configured: false, ok: true };
    const transporter = await getTransporter();
    await transporter.verify();
    return { configured: true, ok: true };
  }

  return { sendCode, sendPayslip, verify, get configured() { return Boolean(smtp.host); } };
}

module.exports = { createMailer, renderEmail };
