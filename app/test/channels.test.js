'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');

const { loadConfig } = require('../server/config');
const { openDb } = require('../server/db');
const { createMailer } = require('../server/mailer');
const { createCodes } = require('../server/codes');

const silent = { info() {}, warn() {}, error() {} };

/** 最小 SMTP 服务器：只负责收信，用于证明 nodemailer 链路真实可发。 */
function createMockSmtp() {
  const messages = [];
  const server = net.createServer((socket) => {
    let buffer = '';
    let inData = false;
    let dataLines = [];
    socket.write('220 mock.smtp ESMTP\r\n');

    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      let index = buffer.indexOf('\r\n');
      while (index >= 0) {
        const line = buffer.slice(0, index);
        buffer = buffer.slice(index + 2);

        if (inData) {
          if (line === '.') {
            inData = false;
            messages.push(dataLines.join('\r\n'));
            dataLines = [];
            socket.write('250 2.0.0 queued\r\n');
          } else {
            dataLines.push(line.startsWith('..') ? line.slice(1) : line);
          }
        } else {
          const upper = line.toUpperCase();
          if (upper.startsWith('EHLO') || upper.startsWith('HELO')) {
            socket.write('250-mock.smtp\r\n250-8BITMIME\r\n250 SIZE 10485760\r\n');
          } else if (upper.startsWith('MAIL FROM') || upper.startsWith('RCPT TO')) {
            socket.write('250 2.1.0 OK\r\n');
          } else if (upper === 'DATA') {
            inData = true;
            socket.write('354 End data with <CR><LF>.<CR><LF>\r\n');
          } else if (upper === 'QUIT') {
            socket.write('221 2.0.0 Bye\r\n');
            socket.end();
          } else {
            socket.write('250 OK\r\n');
          }
        }
        index = buffer.indexOf('\r\n');
      }
    });
    socket.on('error', () => {});
  });

  return {
    messages,
    listen: () => new Promise((resolve) => server.listen(0, '127.0.0.1', resolve)),
    port: () => server.address().port,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

test('已配置 SMTP 时真正投递验证码邮件（mock SMTP 收到 6 位码）', async (t) => {
  const smtp = createMockSmtp();
  await smtp.listen();
  t.after(() => smtp.close());

  const config = loadConfig({
    devMode: false,
    smtp: {
      host: '127.0.0.1',
      port: smtp.port(),
      secure: false,
      ignoreTLS: true,
      from: '"智汇人事" <no-reply@zhihui.test>',
    },
  });
  const mailer = createMailer(config, silent);
  assert.equal(mailer.configured, true);

  await mailer.sendCode({ to: 'mail@example.com', code: '246810', purpose: 'login', minutes: 5 });

  assert.equal(smtp.messages.length, 1);
  const raw = smtp.messages[0];
  assert.match(raw, /To: mail@example\.com/i);
  assert.match(raw, /验证码|=\?UTF-8/);
  // nodemailer 对中文正文使用 quoted-printable，长行会插入 "=\r\n" 软换行，
  // 数字可能被拆到两行；解码软换行后再匹配。
  const decoded = raw.replace(/=\r\n/g, '').replace(/=3D/gi, '=');
  assert.match(decoded, /246810/);
});

test('正式模式且邮箱通道未配置时拒绝发送，而不是假装成功', async (t) => {
  const config = loadConfig({ dbFile: ':memory:', devMode: false, smtp: {} });
  config.smtp = { host: '' };
  const db = openDb(':memory:');
  const codes = createCodes({ db, config, mailer: createMailer(config, silent) });
  t.after(() => db.close());

  await assert.rejects(
    () =>
      codes.issue({
        channel: 'email',
        identifier: 'login:1',
        to: 'office@zhihui.test',
        purpose: 'login',
        ip: '127.0.0.1',
      }),
    (err) => {
      assert.equal(err.status, 502);
      assert.equal(err.code, 'CHANNEL_FAILED');
      assert.match(err.message, /发送失败/);
      return true;
    }
  );
});
