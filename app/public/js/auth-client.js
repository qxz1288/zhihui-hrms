/* 智汇人事 · 认证前端公共层
 * 统一封装 fetch、错误呈现、验证码倒计时与安全跳转。
 * 无内联脚本、无第三方依赖，符合服务端 CSP（script-src 'self'）。 */
(function () {
  'use strict';

  var ROLE_LABEL = {
    GM: '总经理',
    ADMIN: '运维人员',
    HR: '人事专员',
    MANAGER: '部门经理',
    EMPLOYEE: '员工',
  };

  function ApiError(message, options) {
    var opts = options || {};
    this.name = 'ApiError';
    this.message = message || '请求失败，请稍后再试';
    this.status = opts.status || 0;
    this.code = opts.code || '';
    this.field = opts.field || '';
    this.retryAfter = opts.retryAfter || 0;
    if (Error.captureStackTrace) Error.captureStackTrace(this, ApiError);
  }
  ApiError.prototype = Object.create(Error.prototype);
  ApiError.prototype.constructor = ApiError;

  async function request(path, options) {
    var opts = options || {};
    var method = opts.method || 'GET';
    var body = opts.body;
    var timeout = opts.timeout || 15000;
    var controller = new AbortController();
    var timer = setTimeout(function () { controller.abort(); }, timeout);

    try {
      var res = await fetch(path, {
        method: method,
        credentials: 'same-origin',
        headers: body ? { 'Content-Type': 'application/json' } : {},
        body: body ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });
      var data = null;
      try { data = await res.json(); } catch (e) { data = null; }
      if (!res.ok || !data || data.ok === false) {
        var payload = (data && data.error) || {};
        throw new ApiError(payload.message || '请求失败，请稍后再试', {
          status: res.status,
          code: payload.code,
          field: payload.field,
          retryAfter: payload.retryAfter,
        });
      }
      return data;
    } catch (err) {
      if (err instanceof ApiError) throw err;
      if (err && err.name === 'AbortError') throw new ApiError('请求超时，请检查网络后重试', { code: 'TIMEOUT' });
      throw new ApiError('无法连接认证服务，请稍后再试', { code: 'NETWORK' });
    } finally {
      clearTimeout(timer);
    }
  }

  function $(selector, root) {
    return (root || document).querySelector(selector);
  }

  function $$(selector, root) {
    return Array.prototype.slice.call((root || document).querySelectorAll(selector));
  }

  function showAlert(el, message, tone) {
    if (!el) return;
    el.className = 'alert is-' + (tone || 'error');
    el.textContent = message;
    el.hidden = false;
  }

  function hideAlert(el) {
    if (!el) return;
    el.hidden = true;
    el.textContent = '';
  }

  function fieldError(input, errEl, message) {
    if (input) input.setAttribute('aria-invalid', 'true');
    if (errEl) {
      errEl.textContent = message;
      errEl.hidden = false;
    }
  }

  function clearFieldError(input, errEl) {
    if (input) input.removeAttribute('aria-invalid');
    if (errEl) {
      errEl.textContent = '';
      errEl.hidden = true;
    }
  }

  function countdown(btn, seconds) {
    if (!btn) return function () {};
    var original = btn.dataset.label || btn.textContent;
    btn.dataset.label = original;
    var left = Math.max(1, Number(seconds) || 60);
    btn.disabled = true;

    function paint() {
      btn.textContent = left > 0 ? left + ' 秒后重试' : original;
    }
    paint();
    var timer = setInterval(function () {
      left -= 1;
      if (left <= 0) {
        clearInterval(timer);
        btn.disabled = false;
        btn.textContent = original;
        return;
      }
      paint();
    }, 1000);

    return function cancel() {
      clearInterval(timer);
      btn.disabled = false;
      btn.textContent = original;
    };
  }

  function safeNext() {
    var raw = new URLSearchParams(location.search).get('next') || '';
    if (!raw || raw.charAt(0) !== '/' || raw.charAt(1) === '/' || raw.indexOf('\\') >= 0) return '';
    try {
      var url = new URL(raw, location.origin);
      if (url.origin !== location.origin) return '';
      return url.pathname + url.search + url.hash;
    } catch (e) {
      return '';
    }
  }

  async function me() {
    try {
      var data = await request('/api/auth/me');
      return data.user || null;
    } catch (err) {
      if (err.status === 401) return null;
      throw err;
    }
  }

  async function logout() {
    await request('/api/auth/logout', { method: 'POST', body: {} });
  }

  function passwordScore(pw) {
    if (!pw) return 0;
    var hasLetter = /[A-Za-z]/.test(pw);
    var hasDigit = /\d/.test(pw);
    var hasSymbol = /[^A-Za-z0-9]/.test(pw);
    var mixedCase = /[a-z]/.test(pw) && /[A-Z]/.test(pw);
    if (pw.length < 8 || !hasLetter || !hasDigit) return 1;
    if (pw.length >= 12 && (hasSymbol || mixedCase)) return 3;
    return 2;
  }

  function scoreLabel(score) {
    return ['未填写', '偏弱', '尚可', '较强'][score] || '未填写';
  }

  function formatTs(ts) {
    if (!ts) return '—';
    var date = new Date(Number(ts));
    if (Number.isNaN(date.getTime())) return '—';
    var pad = function (n) { return String(n).padStart(2, '0'); };
    return date.getFullYear() + '/' + pad(date.getMonth() + 1) + '/' + pad(date.getDate()) + ' ' + pad(date.getHours()) + ':' + pad(date.getMinutes());
  }

  function initials(name) {
    var text = String(name || '').trim();
    return text ? text.slice(0, 1).toUpperCase() : '·';
  }

  function roleLabel(role) {
    return ROLE_LABEL[role] || role || '—';
  }

  window.AuthClient = {
    api: request,
    ApiError: ApiError,
    $: $,
    $$: $$,
    showAlert: showAlert,
    hideAlert: hideAlert,
    fieldError: fieldError,
    clearFieldError: clearFieldError,
    countdown: countdown,
    safeNext: safeNext,
    me: me,
    logout: logout,
    passwordScore: passwordScore,
    scoreLabel: scoreLabel,
    formatTs: formatTs,
    initials: initials,
    roleLabel: roleLabel,
  };
})();
