/* 登录页：账号 + 密码自动识别身份；忘记密码为独立页面 /forgot */
(function () {
  'use strict';

  var A = window.AuthClient;

  var els = {};
  ['login-form', 'username', 'err-username', 'password', 'err-password', 'peek', 'peek-icon',
    'second-password', 'second-field', 'err-secondPassword', 'form-alert', 'submit', 'submit-label'
  ].forEach(function (id) {
    els[id] = document.getElementById(id);
  });

  var USERNAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{1,19}$/;

  function clearLoginErrors() {
    A.clearFieldError(els.username, els['err-username']);
    A.clearFieldError(els.password, els['err-password']);
    A.clearFieldError(els['second-password'], els['err-secondPassword']);
    A.hideAlert(els['form-alert']);
  }

  function showLoginError(err) {
    if (err && err.field === 'username') return A.fieldError(els.username, els['err-username'], err.message);
    if (err && err.field === 'password') return A.fieldError(els.password, els['err-password'], err.message);
    if (err && err.field === 'secondPassword') {
      els['second-field'].hidden = false;
      return A.fieldError(els['second-password'], els['err-secondPassword'], err.message);
    }
    A.showAlert(els['form-alert'], (err && err.message) || '登录失败，请稍后重试', 'error');
  }

  function setBusy(busy, label) {
    els.submit.disabled = busy;
    els['submit-label'].textContent = busy ? (label || '正在登录…') : '登录';
  }

  function needSecondPassword(err) {
    if (!err) return false;
    var byCode = err.code === 'SECOND_PASSWORD_REQUIRED';
    var byStatus = err.status === 428 || err.statusCode === 428;
    return byCode || byStatus || err.field === 'secondPassword';
  }

  async function submit(event) {
    event.preventDefault();
    clearLoginErrors();

    var username = els.username.value.trim();
    var password = els.password.value;
    var ok = true;
    if (!username) {
      A.fieldError(els.username, els['err-username'], '请输入账号');
      ok = false;
    } else if (!USERNAME_RE.test(username)) {
      A.fieldError(els.username, els['err-username'], '账号需 2–20 位，只能包含字母、数字、点、下划线、短横线');
      ok = false;
    }
    if (!password) {
      A.fieldError(els.password, els['err-password'], '请输入密码');
      ok = false;
    }
    if (!ok) return;

    var payload = {
      channel: 'password',
      mode: 'password',
      username: username,
      password: password,
    };
    var second = els['second-password'].value;
    if (second) payload.secondPassword = second;

    setBusy(true);
    try {
      await A.api('/api/auth/login', { method: 'POST', body: payload });
      A.showAlert(els['form-alert'], '登录成功，正在进入工作台…', 'success');
      location.replace(A.safeNext() || '/app');
    } catch (err) {
      if (needSecondPassword(err)) {
        els['second-field'].hidden = false;
        A.showAlert(els['form-alert'], '该账号需要二级密码，请补充后再次登录。', 'info');
        els['second-password'].focus();
      } else {
        showLoginError(err);
      }
      setBusy(false);
    }
  }

  function bind() {
    els['login-form'].addEventListener('submit', submit);

    els.peek.addEventListener('click', function () {
      var show = els.password.type === 'password';
      els.password.type = show ? 'text' : 'password';
      els.peek.setAttribute('aria-pressed', String(show));
      els.peek.setAttribute('aria-label', show ? '隐藏密码' : '显示密码');
      els['peek-icon'].querySelector('use').setAttribute('href', show ? '#i-eye-off' : '#i-eye');
    });
  }

  async function boot() {
    bind();
    var params = new URLSearchParams(location.search);
    if (params.get('notice') === 'created-by-hr') {
      A.showAlert(els['form-alert'], '账号已创建，请向人事经理索取初始密码。', 'info');
    }
    if (params.get('notice') === 'password-reset') {
      A.showAlert(els['form-alert'], '密码已重置，请用新密码登录。', 'success');
    }

    var current = await A.me().catch(function () { return null; });
    if (current) {
      location.replace(A.safeNext() || '/app');
      return;
    }

    els.username.focus();
  }

  document.addEventListener('DOMContentLoaded', boot);
})();