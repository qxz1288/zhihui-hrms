/* 智汇人事 · 账户页 */
(function () {
  'use strict';

  var A = window.AuthClient;
  var $ = A.$;

  var els = {
    loading: $('#acct-loading'),
    card: $('#acct-card'),
    status: $('#acct-status'),
    avatar: $('#avatar'),
    name: $('#acct-name'),
    role: $('#acct-role'),
    roleText: $('#kv-role-text'),
    id: $('#acct-id'),
    username: $('#kv-username'),
    method: $('#kv-method'),
    userStatus: $('#kv-status'),
    created: $('#kv-created'),
    login: $('#kv-login'),
    alert: $('#acct-alert'),
    logout: $('#btn-logout'),
    accounts: $('#btn-accounts'),
    other: $('#btn-login-other'),
  };

  var STATUS_LABEL = {
    active: '正常',
    disabled: '已停用',
    pending: '待激活',
    locked: '已锁定',
  };

  function fill(user) {
    var name = user.name || '未命名';
    var privileged = user.role === 'HR' || user.role === 'ADMIN' || user.role === 'GM';
    document.title = name + ' · 我的账户';
    els.avatar.textContent = A.initials(name);
    els.name.textContent = name;
    els.role.textContent = A.roleLabel(user.role);
    els.roleText.textContent = A.roleLabel(user.role);
    els.id.textContent = 'ID ' + user.id;
    els.username.textContent = user.username || '—';
    els.method.textContent = privileged ? '公司总邮箱 / 登录名 + 密码' : '登录名 + 密码';
    els.userStatus.textContent = STATUS_LABEL[user.status] || user.status || '正常';
    els.created.textContent = A.formatTs(user.createdAt);
    els.login.textContent = user.lastLoginAt ? A.formatTs(user.lastLoginAt) : '本次为首次登录';
    els.status.textContent = '在线 · 会话有效';
    els.loading.hidden = true;
    els.card.hidden = false;
    if (privileged) els.accounts.hidden = false;
  }

  function fail(message) {
    els.loading.hidden = true;
    els.card.hidden = false;
    els.name.textContent = '无法读取账号';
    els.username.textContent = '—';
    els.method.textContent = '—';
    els.userStatus.textContent = '—';
    els.created.textContent = '—';
    els.login.textContent = '—';
    els.status.textContent = '会话异常';
    A.showAlert(els.alert, message, 'error');
  }

  async function logout() {
    els.logout.disabled = true;
    els.other.disabled = true;
    els.logout.textContent = '正在退出…';
    try {
      await A.logout();
    } catch (err) {
      /* 即使请求失败也回到登录页，服务端会在会话过期后清理 */
    }
    location.replace('/login');
  }

  function wire() {
    els.logout.addEventListener('click', logout);
    els.other.addEventListener('click', logout);
  }

  async function boot() {
    wire();
    try {
      var user = await A.me();
      if (!user) {
        location.replace('/login?next=/account');
        return;
      }
      fill(user);
    } catch (err) {
      fail(err.message || '无法连接认证服务，请稍后刷新重试。');
    }
  }

  boot();
})();
