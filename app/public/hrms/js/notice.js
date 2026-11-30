'use strict';

/**
 * 公告适配器：总经理发布，全公司所有账号可见。
 * - GET  /api/notices                列表（含已读状态）
 * - POST /api/notices/:id/read       阅读并标记已读（返回正文）
 * - POST /api/notices/read-all       全部标记已读
 * - GET  /api/gm/notices             管理视图（全部状态 + 统计）
 * - POST /api/gm/notices             发布
 * - PATCH /api/gm/notices/:id        编辑
 * - POST /api/gm/notices/:id/(withdraw|republish|pin)
 */
(function () {
  const NOTICE = {
    available: false,
    loaded: false,
    items: [],
    total: 0,
    unread: 0,
    manage: null,
    error: '',
  };

  async function call(path, options) {
    const opts = options || {};
    const res = await fetch(path, {
      method: opts.method || 'GET',
      credentials: 'same-origin',
      headers: {
        Accept: 'application/json',
        ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
    if (res.status === 401) {
      location.replace('/login?next=%2Fapp');
      throw new Error('登录已过期');
    }
    const data = await res.json().catch(() => null);
    if (!res.ok || !data || data.ok === false) {
      const error = (data && data.error) || {};
      const err = new Error(error.message || '公告操作失败');
      err.field = error.field || '';
      err.code = error.code || '';
      throw err;
    }
    return data;
  }

  function install() {
    // 工作台与旧视图读 DB.announcements，这里用真实公告覆盖，保持其他调用点不变。
    if (!window.DB) return;
    DB.announcements = NOTICE.items.map((n) => ({
      id: n.id,
      title: n.title,
      tag: n.categoryLabel,
      category: n.category,
      important: !!n.important,
      pinned: !!n.pinned,
      date: (n.publishedAt || '').slice(0, 10),
      desc: n.excerpt,
      read: !!n.read,
      readers: n.readers,
      publisher: n.publisher,
    }));
    DB.notices = NOTICE.items;
  }

  NOTICE.load = async function () {
    try {
      const data = await call('/api/notices');
      NOTICE.items = data.items || [];
      NOTICE.total = data.total || NOTICE.items.length;
      NOTICE.unread = data.unread || 0;
      NOTICE.available = true;
      NOTICE.loaded = true;
      NOTICE.error = '';
      install();
    } catch (err) {
      NOTICE.available = false;
      NOTICE.error = err.message || '公告加载失败';
      if (window.console && console.warn) console.warn('[notice]', NOTICE.error);
    }
    return NOTICE.available;
  };

  NOTICE.refresh = async function () {
    await NOTICE.load();
    if (NOTICE.isManager()) await NOTICE.loadManage();
    return NOTICE.available;
  };

  NOTICE.isManager = function () {
    const role = window.APPST && window.APPST.role;
    return role === 'GM' || role === 'ADMIN';
  };

  NOTICE.find = function (id) {
    return NOTICE.items.find((n) => Number(n.id) === Number(id)) || null;
  };

  /** 阅读单条：标记已读并返回带正文的公告；同时把列表同步为已读。 */
  NOTICE.open = async function (id) {
    const data = await call(`/api/notices/${id}/read`, { method: 'POST', body: {} });
    const notice = data.notice;
    const hit = NOTICE.find(id);
    if (hit) hit.read = true;
    if (typeof data.unread === 'number') NOTICE.unread = data.unread;
    install();
    return notice;
  };

  NOTICE.markAll = async function () {
    const data = await call('/api/notices/read-all', { method: 'POST', body: {} });
    NOTICE.items.forEach((n) => { n.read = true; });
    NOTICE.unread = data.unread || 0;
    install();
    return NOTICE.unread;
  };

  NOTICE.loadManage = async function () {
    const data = await call('/api/gm/notices');
    NOTICE.manage = {
      items: data.items || [],
      stats: data.stats || {},
      categories: data.categories || {},
    };
    return NOTICE.manage;
  };

  NOTICE.categories = function () {
    if (NOTICE.manage && NOTICE.manage.categories) return NOTICE.manage.categories;
    return {
      general: '公司动态',
      policy: '制度通知',
      event: '活动安排',
      welfare: '福利关怀',
      urgent: '紧急通知',
    };
  };

  NOTICE.findManaged = function (id) {
    const list = (NOTICE.manage && NOTICE.manage.items) || [];
    return list.find((n) => Number(n.id) === Number(id)) || null;
  };

  NOTICE.save = async function (payload, id) {
    const body = {
      title: payload.title,
      body: payload.body,
      category: payload.category,
      important: !!payload.important,
      pinned: !!payload.pinned,
    };
    const data = id
      ? await call(`/api/gm/notices/${id}`, { method: 'PATCH', body })
      : await call('/api/gm/notices', { method: 'POST', body });
    await NOTICE.refresh();
    return data.notice;
  };

  NOTICE.action = async function (id, action) {
    const data = await call(`/api/gm/notices/${id}/${action}`, { method: 'POST', body: {} });
    await NOTICE.refresh();
    return data.notice;
  };

  /** 相对时间，列表与抽屉共用。 */
  NOTICE.relTime = function (iso) {
    if (!iso) return '';
    const t = new Date(iso.replace(' ', 'T'));
    if (Number.isNaN(t.getTime())) return String(iso).slice(0, 16);
    const diff = Date.now() - t.getTime();
    if (diff < 60 * 1000) return '刚刚';
    if (diff < 60 * 60 * 1000) return `${Math.floor(diff / 60000)} 分钟前`;
    if (diff < 24 * 60 * 60 * 1000) return `${Math.floor(diff / 3600000)} 小时前`;
    if (diff < 7 * 24 * 60 * 60 * 1000) return `${Math.floor(diff / 86400000)} 天前`;
    return iso.slice(0, 10);
  };

  window.NOTICE = NOTICE;
})();