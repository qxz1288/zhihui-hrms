/* 账号管理：人事 / 运维创建账号 + 列表 */
(function () {
  'use strict';

  var A = window.AuthClient;
  var state = { me: null, type: 'employee', accounts: [] };

  var els = {};
  ['acct-list-body', 'acct-count', 'create-form', 'c-username', 'c-name', 'c-password', 'c-confirm',
    'c-second', 'c-second-field', 'c-code', 'c-mailbox', 'send-code', 'create-alert', 'create-submit', 'create-label',
    'dev-box', 'dev-code', 'fill-code', 'btn-logout', 'mailHint',
    'err-username', 'err-name', 'err-password', 'err-confirm', 'err-second', 'err-code', 'err-type'
  ].forEach(function (id) { els[id] = document.getElementById(id); });

  var USERNAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{1,19}$/;
  var TYPE_LABEL = { EMPLOYEE: '员工', MANAGER: '经理', HR: '人事', ADMIN: '运维', GM: '总经理' };
  var TYPE_CLASS = { EMPLOYEE: 'is-plain', MANAGER: 'is-info', HR: 'is-jade', ADMIN: 'is-plum', GM: 'is-jade' };

  function clearErrors() {
    A.clearFieldError(els['c-username'], els['err-username']);
    A.clearFieldError(els['c-name'], els['err-name']);
    A.clearFieldError(els['c-password'], els['err-password']);
    A.clearFieldError(els['c-confirm'], els['err-confirm']);
    A.clearFieldError(els['c-second'], els['err-second']);
    A.clearFieldError(els['c-code'], els['err-code']);
    A.hideAlert(els['create-alert']);
  }

  function showFieldError(field, message) {
    var map = {
      username: ['c-username', 'err-username'],
      name: ['c-name', 'err-name'],
      password: ['c-password', 'err-password'],
      secondPassword: ['c-second', 'err-second'],
      code: ['c-code', 'err-code'],
    };
    var pair = map[field];
    if (pair) return A.fieldError(els[pair[0]], els[pair[1]], message);
    A.showAlert(els['create-alert'], message, 'error');
  }

  function setType(type) {
    state.type = type;
    A.$$('.type-card').forEach(function (card) {
      var active = card.dataset.type === type;
      card.classList.toggle('is-active', active);
      card.setAttribute('aria-checked', String(active));
    });
    els['c-second-field'].hidden = !(type === 'ops' || type === 'gm');
    if (!(type === 'ops' || type === 'gm')) els['c-second'].value = '';
  }

  function typePill(role) {
    return '<span class="pill ' + (TYPE_CLASS[role] || 'is-plain') + '">' + (TYPE_LABEL[role] || role) + '</span>';
  }

  function renderList(accounts) {
    state.accounts = accounts;
    els['acct-count'].textContent = accounts.length + ' 个';
    if (!accounts.length) {
      els['acct-list-body'].innerHTML = '<tr><td colspan="5" class="table-empty">还没有账号</td></tr>';
      return;
    }
    els['acct-list-body'].innerHTML = accounts
      .map(function (user) {
        var status = user.status === 'active' ? '<span class="pill is-jade">正常</span>' : '<span class="pill is-plain">停用</span>';
        return (
          '<tr>' +
          '<td><span class="mono user-name">' + escapeHtml(user.username || '—') + '</span></td>' +
          '<td>' + escapeHtml(user.name || '—') + '</td>' +
          '<td>' + typePill(user.role) + '</td>' +
          '<td>' + status + '</td>' +
          '<td class="muted">' + (user.lastLoginAt ? A.formatTs(user.lastLoginAt) : '从未登录') + '</td>' +
          '</tr>'
        );
      })
      .join('');
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  async function loadList() {
    try {
      var data = await A.api('/api/admin/accounts');
      renderList(data.accounts || []);
    } catch (err) {
      A.showAlert(els['create-alert'], '账号列表读取失败：' + err.message, 'error');
    }
  }

  function validate() {
    clearErrors();
    var ok = true;
    var username = els['c-username'].value.trim();
    var password = els['c-password'].value;
    var confirm = els['c-confirm'].value;

    if (!username) {
      A.fieldError(els['c-username'], els['err-username'], '请输入登录名');
      ok = false;
    } else if (!USERNAME_RE.test(username)) {
      A.fieldError(els['c-username'], els['err-username'], '2–20 位，以字母或数字开头，只能包含字母、数字、点、下划线、短横线');
      ok = false;
    }

    if (password.length < 8 || password.length > 32 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) {
      A.fieldError(els['c-password'], els['err-password'], '密码需 8–32 位，同时包含字母和数字');
      ok = false;
    }
    if (confirm !== password) {
      A.fieldError(els['c-confirm'], els['err-confirm'], '两次输入的密码不一致');
      ok = false;
    }

    if (state.type === 'ops' || state.type === 'gm') {
      var second = els['c-second'].value;
      if (!second) {
        A.fieldError(els['c-second'], els['err-second'], (state.type === 'gm' ? '总经理' : '运维') + '账号必须设置二级密码');
        ok = false;
      } else if (second === password) {
        A.fieldError(els['c-second'], els['err-second'], '二级密码不能与登录密码相同');
        ok = false;
      }
    }

    if (!/^\d{6}$/.test(els['c-code'].value.trim())) {
      A.fieldError(els['c-code'], els['err-code'], '请输入公司总邮箱收到的 6 位验证码');
      ok = false;
    }

    return ok;
  }

  async function sendCode() {
    clearErrors();
    els['send-code'].disabled = true;
    els['send-code'].textContent = '发送中…';
    try {
      var res = await A.api('/api/admin/accounts/code', { method: 'POST', body: { purpose: 'create' } });
      els['send-code'].textContent = '获取验证码';
      A.showAlert(els['create-alert'], '验证码已发送至 ' + (res.masked || '公司总邮箱') + '，5 分钟内有效', 'success');
      if (res.devCode) {
        els['dev-code'].textContent = res.devCode;
        els['dev-box'].hidden = false;
      }
      els['send-code'].dataset.cooling = '1';
      A.countdown(els['send-code'], res.cooldown || 60);
      window.setTimeout(function () { els['send-code'].dataset.cooling = ''; }, (res.cooldown || 60) * 1000);
    } catch (err) {
      els['send-code'].disabled = false;
      els['send-code'].textContent = '获取验证码';
      A.showAlert(els['create-alert'], err.message, 'error');
    }
  }

  async function submit(event) {
    event.preventDefault();
    if (!validate()) return;

    var body = {
      type: state.type,
      username: els['c-username'].value.trim(),
      name: els['c-name'].value.trim(),
      password: els['c-password'].value,
      code: els['c-code'].value.trim(),
    };
    if (state.type === 'ops' || state.type === 'gm') body.secondPassword = els['c-second'].value;

    els['create-submit'].disabled = true;
    els['create-label'].textContent = '正在创建…';
    try {
      var data = await A.api('/api/admin/accounts', { method: 'POST', body: body });
      A.showAlert(els['create-alert'], '账号 ' + data.user.username + ' 创建成功，请把登录名和初始密码交给本人。', 'success');
      els['create-form'].reset();
      els['dev-box'].hidden = true;
      setType('employee');
      await loadList();
      els['c-username'].focus();
    } catch (err) {
      if (err.field) showFieldError(err.field, err.message);
      else A.showAlert(els['create-alert'], err.message, 'error');
    } finally {
      els['create-submit'].disabled = false;
      els['create-label'].textContent = '创建账号';
    }
  }

  async function logout() {
    try { await A.logout(); } catch (err) { /* ignore */ }
    location.replace('/login');
  }

  function bind() {
    A.$$('.type-card').forEach(function (card) {
      card.addEventListener('click', function () { setType(card.dataset.type); });
    });
    els['send-code'].addEventListener('click', sendCode);
    els['create-form'].addEventListener('submit', submit);
    els['btn-logout'].addEventListener('click', logout);
    els['fill-code'].addEventListener('click', function () {
      if (els['dev-code'].textContent) {
        els['c-code'].value = els['dev-code'].textContent;
        els['c-code'].focus();
      }
    });
  }

  async function boot() {
    bind();
    try {
      var meta = await A.api('/api/meta');
      els['c-mailbox'].value = meta.companyMailbox || '';
      els.mailHint.textContent = meta.companyMailbox
        ? '验证码会发送到公司总邮箱，由人事专员保管。'
        : '尚未配置公司总邮箱（COMPANY_MAILBOX），验证码无法发送。';
    } catch (err) { /* 列表与创建会给出更具体的错误 */ }

    try {
      var user = await A.me();
      if (!user) {
        location.replace('/login?next=%2Faccounts');
        return;
      }
      if (user.role !== 'HR' && user.role !== 'ADMIN') {
        location.replace('/app');
        return;
      }
      state.me = user;
      if (user.role !== 'ADMIN') {
        ['ops', 'gm'].forEach(function (t) {
          var card = document.querySelector('.type-card[data-type="' + t + '"]');
          if (card) card.hidden = true;
        });
        if (state.type === 'ops' || state.type === 'gm') setType('employee');
      }
    } catch (err) {
      location.replace('/login?next=%2Faccounts');
      return;
    }

    await loadList();
  }

  boot();
})();
