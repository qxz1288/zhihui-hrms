'use strict';

/**
 * 公告：总经理发布 → 全公司账号可见、可读、可回执（已读）
 *  - 任何登录账号：GET /api/notices、POST /api/notices/:id/read、POST /api/notices/read-all
 *  - 总经理（GM）：GET/POST /api/gm/notices、PATCH、撤回、重新发布、置顶
 */

const { errors } = require('./errors');
const { logOperation } = require('./audit');

const CATEGORIES = {
  general: '公司动态',
  policy: '制度通知',
  event: '活动安排',
  welfare: '福利关怀',
  urgent: '紧急通知',
};

const TITLE_MAX = 60;
const BODY_MAX = 2000;
const BODY_MIN = 4;

function createNoticeApi({ db, clock, logger } = {}) {
  const log = logger || { info() {}, warn() {}, error() {} };
  const now = () => (clock ? clock() : new Date());
  const iso = () => now().toISOString();

  const stmts = {
    published: db.prepare(`
      SELECT n.*, (SELECT COUNT(*) FROM notice_reads r WHERE r.notice_id = n.id) AS readers
      FROM notices n WHERE n.status = 'published'
      ORDER BY n.pinned DESC, n.important DESC, n.published_at DESC, n.id DESC`),
    all: db.prepare(`
      SELECT n.*, (SELECT COUNT(*) FROM notice_reads r WHERE r.notice_id = n.id) AS readers
      FROM notices n
      ORDER BY n.status = 'published' DESC, n.pinned DESC, n.published_at DESC, n.id DESC`),
    one: db.prepare('SELECT * FROM notices WHERE id = ?'),
    mine: db.prepare('SELECT 1 AS ok FROM notice_reads WHERE notice_id = ? AND user_id = ?'),
    markRead: db.prepare('INSERT OR IGNORE INTO notice_reads (notice_id, user_id, read_at) VALUES (?, ?, ?)'),
    markAll: db.prepare(`
      INSERT OR IGNORE INTO notice_reads (notice_id, user_id, read_at)
      SELECT n.id, ?, ? FROM notices n WHERE n.status = 'published'`),
    create: db.prepare(`
      INSERT INTO notices (title, body, category, important, pinned, status, publisher_id, publisher_name, publisher_role, published_at, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 'published', ?, ?, ?, ?, ?, ?)`),
    update: db.prepare(`
      UPDATE notices SET title = ?, body = ?, category = ?, important = ?, pinned = ?, updated_at = ? WHERE id = ?`),
    setStatus: db.prepare('UPDATE notices SET status = ?, updated_at = ? WHERE id = ?'),
    setPinned: db.prepare('UPDATE notices SET pinned = ?, updated_at = ? WHERE id = ?'),
    setPublishedAt: db.prepare('UPDATE notices SET published_at = ?, updated_at = ? WHERE id = ?'),
    unread: db.prepare(`
      SELECT COUNT(*) AS n FROM notices n
      WHERE n.status = 'published' AND NOT EXISTS (SELECT 1 FROM notice_reads r WHERE r.notice_id = n.id AND r.user_id = ?)`),
    activeUsers: db.prepare("SELECT COUNT(*) AS n FROM users WHERE status = 'active'"),
    countPublished: db.prepare("SELECT COUNT(*) AS n FROM notices WHERE status = 'published'"),
    countPinned: db.prepare("SELECT COUNT(*) AS n FROM notices WHERE status = 'published' AND pinned = 1"),
    countImportant: db.prepare("SELECT COUNT(*) AS n FROM notices WHERE status = 'published' AND important = 1"),
    sumReaders: db.prepare('SELECT COUNT(*) AS n FROM notice_reads r JOIN notices n ON n.id = r.notice_id WHERE n.status = \'published\''),
  };

  function excerpt(text, len = 76) {
    const flat = String(text || '').replace(/\s+/g, ' ').trim();
    return flat.length > len ? flat.slice(0, len) + '…' : flat;
  }

  function view(row, userId, withBody) {
    const read = userId ? Boolean(stmts.mine.get(row.id, userId)) : false;
    const item = {
      id: row.id,
      title: row.title,
      excerpt: excerpt(row.body),
      category: row.category,
      categoryLabel: CATEGORIES[row.category] || CATEGORIES.general,
      important: Boolean(row.important),
      pinned: Boolean(row.pinned),
      status: row.status,
      publisher: row.publisher_name || '总经理',
      publisherRole: row.publisher_role || 'GM',
      publishedAt: row.published_at,
      updatedAt: row.updated_at,
      readers: Number(row.readers || 0),
      read,
    };
    if (withBody) item.body = row.body;
    return item;
  }

  function requireGm(user) {
    if (!user) throw errors.unauthorized('请先登录');
    if (user.role !== 'GM' && user.role !== 'ADMIN') {
      throw errors.forbidden('仅总经理可以发布或管理公告');
    }
  }

  function normalize(body, partial) {
    const out = {};
    if (!partial || body.title !== undefined) {
      const title = String(body.title || '').trim();
      if (title.length < 2) throw errors.badRequest('公告标题至少 2 个字', { field: 'title' });
      if (title.length > TITLE_MAX) throw errors.badRequest(`公告标题最多 ${TITLE_MAX} 个字`, { field: 'title' });
      out.title = title;
    }
    if (!partial || body.body !== undefined) {
      const text = String(body.body || '').trim();
      if (text.length < BODY_MIN) throw errors.badRequest('公告正文至少 4 个字', { field: 'body' });
      if (text.length > BODY_MAX) throw errors.badRequest(`公告正文最多 ${BODY_MAX} 个字`, { field: 'body' });
      out.body = text;
    }
    if (!partial || body.category !== undefined) {
      const category = String(body.category || 'general').trim();
      if (!CATEGORIES[category]) throw errors.badRequest('公告分类不正确', { field: 'category' });
      out.category = category;
    }
    if (!partial || body.important !== undefined) out.important = body.important ? 1 : 0;
    if (!partial || body.pinned !== undefined) out.pinned = body.pinned ? 1 : 0;
    return out;
  }

  /* ---------------- 所有账号：阅读 ---------------- */
  function listMine(user) {
    const rows = stmts.published.all();
    const items = rows.map((r) => view(r, user.id, false));
    return {
      ok: true,
      total: items.length,
      unread: items.filter((x) => !x.read).length,
      items,
    };
  }

  function readOne(user, id) {
    const row = stmts.one.get(Number(id));
    if (!row || row.status !== 'published') throw errors.notFound('公告不存在或已撤回');
    stmts.markRead.run(row.id, user.id, iso());
    return { ok: true, unread: Number(stmts.unread.get(user.id).n), notice: view(row, user.id, true) };
  }

  function readAll(user) {
    const res = stmts.markAll.run(user.id, iso());
    return { ok: true, marked: Number(res.changes || 0), unread: 0 };
  }

  /* ---------------- 总经理：发布与管理 ---------------- */
  function stats() {
    const active = Number(stmts.activeUsers.get().n) || 0;
    const published = Number(stmts.countPublished.get().n) || 0;
    const readers = Number(stmts.sumReaders.get().n) || 0;
    return {
      published,
      pinned: Number(stmts.countPinned.get().n) || 0,
      important: Number(stmts.countImportant.get().n) || 0,
      readers,
      activeUsers: active,
      readRate: published && active ? Math.round((readers / (published * active)) * 1000) / 10 : 0,
    };
  }

  function listAll() {
    const items = stmts.all.all().map((r) => view(r, null, true));
    return { ok: true, stats: stats(), categories: CATEGORIES, items };
  }

  function create(user, body, ip) {
    requireGm(user);
    const data = normalize(body, false);
    const at = iso();
    const res = stmts.create.run(
      data.title, data.body, data.category, data.important, data.pinned,
      user.id, user.name || '总经理', user.role, at, at, at
    );
    const row = stmts.one.get(Number(res.lastInsertRowid));
    logOperation(db, {
      actor: user, action: 'notice.publish', targetType: 'notice', targetId: String(row.id),
      detail: `${CATEGORIES[data.category]} · ${data.title}`, ip,
    });
    log.info(`[notice] ${user.name} 发布公告 #${row.id} ${data.title}`);
    return { ok: true, notice: view(row, user.id, true), stats: stats() };
  }

  function update(user, id, body, ip) {
    requireGm(user);
    const row = stmts.one.get(Number(id));
    if (!row) throw errors.notFound('公告不存在');
    const data = normalize(body, true);
    stmts.update.run(
      data.title !== undefined ? data.title : row.title,
      data.body !== undefined ? data.body : row.body,
      data.category !== undefined ? data.category : row.category,
      data.important !== undefined ? data.important : row.important,
      data.pinned !== undefined ? data.pinned : row.pinned,
      iso(), row.id
    );
    const next = stmts.one.get(row.id);
    logOperation(db, {
      actor: user, action: 'notice.update', targetType: 'notice', targetId: String(row.id),
      detail: next.title, ip,
    });
    return { ok: true, notice: view(next, user.id, true), stats: stats() };
  }

  function setStatus(user, id, status, ip) {
    requireGm(user);
    const row = stmts.one.get(Number(id));
    if (!row) throw errors.notFound('公告不存在');
    if (status !== 'published' && status !== 'withdrawn') {
      throw errors.badRequest('公告状态不正确', { field: 'status' });
    }
    if (row.status === status) {
      throw errors.conflict(status === 'published' ? '公告已经是发布状态' : '公告已经撤回');
    }
    const at = iso();
    stmts.setStatus.run(status, at, row.id);
    if (status === 'published') stmts.setPublishedAt.run(at, at, row.id);
    const next = stmts.one.get(row.id);
    logOperation(db, {
      actor: user, action: status === 'published' ? 'notice.republish' : 'notice.withdraw',
      targetType: 'notice', targetId: String(row.id), detail: next.title, ip,
    });
    return { ok: true, notice: view(next, user.id, true), stats: stats() };
  }

  function togglePin(user, id, ip) {
    requireGm(user);
    const row = stmts.one.get(Number(id));
    if (!row) throw errors.notFound('公告不存在');
    const pinned = row.pinned ? 0 : 1;
    stmts.setPinned.run(pinned, iso(), row.id);
    const next = stmts.one.get(row.id);
    logOperation(db, {
      actor: user, action: pinned ? 'notice.pin' : 'notice.unpin',
      targetType: 'notice', targetId: String(row.id), detail: next.title, ip,
    });
    return { ok: true, notice: view(next, user.id, true), stats: stats() };
  }

  /* ---------------- 路由分发 ---------------- */
  function handle({ user, method, pathname, body, ip }) {
    if (!user) throw errors.unauthorized('请先登录');

    if (pathname === '/api/notices' && method === 'GET') return { status: 200, body: listMine(user) };
    if (pathname === '/api/notices/read-all' && method === 'POST') return { status: 200, body: readAll(user) };

    let m = pathname.match(/^\/api\/notices\/(\d+)\/read$/);
    if (m && method === 'POST') return { status: 200, body: readOne(user, m[1]) };

    if (pathname === '/api/gm/notices' && method === 'GET') {
      requireGm(user);
      return { status: 200, body: listAll() };
    }
    if (pathname === '/api/gm/notices' && method === 'POST') {
      if (user.role !== 'GM' && user.role !== 'ADMIN') return { status: 403, body: { ok: false, error: { code: 'FORBIDDEN', message: '仅总经理可以发布或管理公告' } } };
      return { status: 201, body: create(user, body || {}, ip) };
    }

    m = pathname.match(/^\/api\/gm\/notices\/(\d+)$/);
    if (m && method === 'PATCH') return { status: 200, body: update(user, m[1], body || {}, ip) };

    m = pathname.match(/^\/api\/gm\/notices\/(\d+)\/(withdraw|republish|pin)$/);
    if (m && method === 'POST') {
      if (m[2] === 'pin') return { status: 200, body: togglePin(user, m[1], ip) };
      return { status: 200, body: setStatus(user, m[1], m[2] === 'republish' ? 'published' : 'withdrawn', ip) };
    }

    return null;
  }

  return { handle, listAll, listMine, stats };
}

/* ---------------- 种子：两条总经理公告 ---------------- */
function ensureNoticeSeed(db, logger) {
  const count = Number(db.prepare('SELECT COUNT(*) AS n FROM notices').get().n);
  if (count > 0) return;
  const gm = db.prepare("SELECT id, name FROM users WHERE role = 'GM' LIMIT 1").get()
    || db.prepare("SELECT id, name FROM users WHERE role = 'ADMIN' LIMIT 1").get();
  if (!gm) return;
  const now = new Date();
  const day = (offset) => {
    const d = new Date(now.getTime() - offset * 86400000);
    return d.toISOString();
  };
  const seed = [
    {
      title: '关于 2026 年度绩效考核安排的通知',
      body: '各位同事：\n\n本年度绩效考核将于 12 月 1 日启动，12 月 15 日前完成自评与上级评估。请各部门负责人按《绩效管理办法》组织面谈，评估结果将作为年终奖与调薪依据。\n\n人力资源部将于 11 月 28 日（周五）15:00 组织线上说明会，会议室链接另行通知。\n\n请知悉并提前安排工作。',
      category: 'policy', important: 1, pinned: 1, at: day(2),
    },
    {
      title: '11 月员工关怀：健康体检预约开放',
      body: '公司年度健康体检已开放预约，覆盖入职满一年的在职员工。\n\n预约时间：11 月 20 日至 12 月 10 日\n体检机构：美年大健康（三店可选）\n携带材料：工牌或身份证\n\n请在「我的」-「福利」中登记，名额有限，先约先得。',
      category: 'welfare', important: 0, pinned: 0, at: day(6),
    },
  ];
  const insert = db.prepare(`
    INSERT INTO notices (title, body, category, important, pinned, status, publisher_id, publisher_name, publisher_role, published_at, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, 'published', ?, ?, 'GM', ?, ?, ?)`);
  for (const n of seed) insert.run(n.title, n.body, n.category, n.important, n.pinned, gm.id, gm.name || '总经理', n.at, n.at, n.at);
  if (logger) logger.info(`[notice] 已写入 ${seed.length} 条示例公告`);
}

module.exports = { createNoticeApi, ensureNoticeSeed, CATEGORIES };