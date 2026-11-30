'use strict';

/* 运维视角的只读数据适配层：把 /api/ops/* 的结果整理成页面可直接使用的结构。
   只在 ADMIN 登录时加载；失败时 available=false，页面回退到演示数据。 */
(function () {
  const BASE = '';

  async function api(path, options) {
    const res = await fetch(BASE + path, {
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
      ...(options || {}),
    });
    if (res.status === 401) {
      location.replace('/login?next=%2Fapp');
      throw new Error('登录已过期');
    }
    let data = null;
    try { data = await res.json(); } catch (_) { /* ignore */ }
    if (!res.ok || !data || data.ok === false) {
      const err = new Error((data && data.error && data.error.message) || '请求失败');
      err.code = data && data.error && data.error.code;
      err.status = res.status;
      throw err;
    }
    return data;
  }

  function ts(ms) {
    if (!ms) return '—';
    const d = new Date(Number(ms));
    if (Number.isNaN(d.getTime())) return '—';
    const p = (n) => String(n).padStart(2, '0');
    return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }

  const ADM = {
    available: false,
    loading: false,
    overview: null,
    users: [],
    roles: [],
    menus: [],
    dicts: [],
    logs: { operation: { rows: [], total: 0 }, login: { rows: [], total: 0 } },
    loadedAt: 0,
    ts,
  };

  ADM.counts = function () {
    const c = { ADMIN: 0, HR: 0, MANAGER: 0, EMPLOYEE: 0 };
    ADM.users.forEach((u) => { if (c[u.role] != null) c[u.role] += 1; });
    return c;
  };

  ADM.load = async function () {
    const state = window.APPST;
    if (!state || state.role !== 'ADMIN') return false;
    if (ADM.loading) return ADM.available;
    ADM.loading = true;
    try {
      const [overview, users, roles, menus, dicts, opLogs, loginLogs] = await Promise.all([
        api('/api/ops/overview'),
        api('/api/ops/users'),
        api('/api/ops/roles'),
        api('/api/ops/menus'),
        api('/api/ops/dicts'),
        api('/api/ops/logs?kind=operation&page=1&pageSize=50'),
        api('/api/ops/logs?kind=login&page=1&pageSize=50'),
      ]);
      ADM.overview = overview;
      ADM.users = users.users || [];
      ADM.roles = roles.roles || [];
      ADM.menus = menus.menus || [];
      ADM.dicts = dicts.dicts || [];
      ADM.logs.operation = { rows: opLogs.rows || [], total: opLogs.total || 0 };
      ADM.logs.login = { rows: loginLogs.rows || [], total: loginLogs.total || 0 };
      ADM.loadedAt = Date.now();
      ADM.available = true;
    } catch (err) {
      ADM.available = false;
      if (window.console && console.warn) console.warn('[admin] 运维数据加载失败：', err.message);
    } finally {
      ADM.loading = false;
    }
    return ADM.available;
  };

  ADM.refresh = async function () {
    ADM.available = false;
    return ADM.load();
  };

  window.ADM = ADM;
})();
