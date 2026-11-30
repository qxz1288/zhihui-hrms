'use strict';

/**
 * 总经理端适配器：只读经营数据。
 * - /api/gm/overview 驾驶舱
 * - /api/gm/approvals 例外决策
 * - /api/gm/reports 人员与成本报表
 * - /api/gm/finance 经济报告（收入 / 支出 / 盈亏，按月与按年）
 */
(function () {
  const GM = {
    available: false,
    overview: null,
    approvals: null,
    reports: null,
    finance: null,
    year: null,
    error: '',
  };

  async function api(path) {
    const res = await fetch(path, { credentials: 'same-origin', headers: { Accept: 'application/json' } });
    if (res.status === 401) {
      location.replace('/login?next=%2Fapp');
      throw new Error('登录已过期');
    }
    const data = await res.json().catch(() => null);
    if (!res.ok || !data || data.ok === false) {
      const error = (data && data.error) || {};
      throw new Error(error.message || '经营数据加载失败');
    }
    return data;
  }

  GM.load = async function () {
    try {
      const [overview, approvals, reports, finance] = await Promise.all([
        api('/api/gm/overview'),
        api('/api/gm/approvals'),
        api('/api/gm/reports'),
        api('/api/gm/finance'),
      ]);
      GM.overview = overview;
      GM.approvals = approvals;
      GM.reports = reports;
      GM.finance = finance;
      GM.year = finance.year;
      GM.available = true;
      GM.error = '';
    } catch (err) {
      GM.available = false;
      GM.error = err.message || '经营数据加载失败';
      if (window.console && console.warn) console.warn('[gm]', GM.error);
    }
    return GM.available;
  };

  GM.refresh = async function () {
    await GM.load();
    return GM.available;
  };

  /** 切换经济报告的统计年份 */
  GM.setYear = async function (year) {
    const y = Number(year);
    if (!Number.isFinite(y)) return false;
    try {
      const finance = await api('/api/gm/finance?year=' + y);
      GM.finance = finance;
      GM.year = finance.year;
      return true;
    } catch (err) {
      GM.error = err.message || '经营数据加载失败';
      return false;
    }
  };

  window.GM = GM;
})();