/* 忘记密码：工号 + 身份证号验证 → 重设密码（独立页面） */
(function () {
  'use strict';

  var A = window.AuthClient;
  var state = { token: '', name: '' };

  function $(id) { return document.getElementById(id); }

  var els = {
    step1: $('step-1'),
    step2: $('step-2'),
    done: $('done'),
    tag1: $('step-tag-1'),
    tag2: $('step-tag-2'),
    verifyForm: $('verify-form'),
    empno: $('empno'),
    idcard: $('idcard'),
    verifyBtn: $('verify-btn'),
    verifyLabel: $('verify-label'),
    verifyAlert: $('verify-alert'),
    resetForm: $('reset-form'),
    password: $('password'),
    password2: $('password2'),
    resetBtn: $('reset-btn'),
    resetLabel: $('reset-label'),
    resetAlert: $('reset-alert'),
    whoLine: $('who-line'),
    backBtn: $('back-btn'),
  };

  function alert(el, message, type) {
    el.textContent = message;
    el.className = 'fg-alert is-' + (type || 'error');
    el.hidden = false;
  }

  function clearAlert(el) {
    el.hidden = true;
    el.textContent = '';
  }

  function showStep(n) {
    els.step1.hidden = n !== 1;
    els.step2.hidden = n !== 2;
    els.done.hidden = n !== 3;
    els.tag1.classList.toggle('is-on', n === 1);
    els.tag2.classList.toggle('is-on', n >= 2);
  }

  function busy(btn, label, text) {
    btn.disabled = !!text;
    label.textContent = text || label.dataset.idle || label.textContent;
  }

  async function verify(event) {
    event.preventDefault();
    clearAlert(els.verifyAlert);
    var empNo = els.empno.value.trim().toUpperCase();
    var idCard = els.idcard.value.trim().toUpperCase();
    if (!empNo) return alert(els.verifyAlert, '请输入工号');
    if (!idCard) return alert(els.verifyAlert, '请输入身份证号');

    els.verifyLabel.dataset.idle = '验证身份';
    busy(els.verifyBtn, els.verifyLabel, '正在验证…');
    try {
      var res = await A.api('/api/auth/forgot/verify', {
        method: 'POST',
        body: { empNo: empNo, idCard: idCard },
      });
      state.token = res.token || '';
      state.name = res.name || res.username || empNo;
      els.whoLine.textContent = '已确认「' + state.name + '」的身份，请设置新的登录密码（10 分钟内有效）。';
      els.password.value = '';
      els.password2.value = '';
      showStep(2);
      els.password.focus();
    } catch (err) {
      alert(els.verifyAlert, (err && err.message) || '验证失败，请核对工号与身份证号');
    } finally {
      busy(els.verifyBtn, els.verifyLabel, '');
    }
  }

  async function reset(event) {
    event.preventDefault();
    clearAlert(els.resetAlert);
    if (!state.token) {
      alert(els.resetAlert, '验证已失效，请重新验证身份');
      showStep(1);
      return;
    }
    var password = els.password.value;
    var confirm = els.password2.value;
    if (password.length < 8 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) {
      return alert(els.resetAlert, '密码至少 8 位，且同时包含字母和数字');
    }
    if (password !== confirm) return alert(els.resetAlert, '两次输入的密码不一致');

    els.resetLabel.dataset.idle = '保存新密码';
    busy(els.resetBtn, els.resetLabel, '正在保存…');
    try {
      await A.api('/api/auth/forgot/reset', {
        method: 'POST',
        body: { token: state.token, password: password },
      });
      state.token = '';
      els.password.value = '';
      els.password2.value = '';
      showStep(3);
    } catch (err) {
      alert(els.resetAlert, (err && err.message) || '重置失败，请重新验证身份');
    } finally {
      busy(els.resetBtn, els.resetLabel, '');
    }
  }

  function back() {
    state.token = '';
    clearAlert(els.resetAlert);
    showStep(1);
    els.empno.focus();
  }

  els.verifyForm.addEventListener('submit', verify);
  els.resetForm.addEventListener('submit', reset);
  els.backBtn.addEventListener('click', back);

  (async function boot() {
    try {
      var current = await A.me();
      if (current) {
        location.replace('/app');
        return;
      }
    } catch (err) {
      /* 未登录是正常情况 */
    }
    els.empno.focus();
  })();
})();