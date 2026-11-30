/* ============================================================
   P0 · 福利管理
   计划维护 / 按部门参保 / 名单 / 员工查看
   依赖：data.js、ui.js、views.js，需在 app.js 之前加载
   ============================================================ */
(function () {
  'use strict';

  const S = { loaded: false, loading: false, err: '', list: [], canManage: false, people: 0 };
  const role = () => (window.APP && APP.state.role) || 'EMPLOYEE';
  const isHr = () => ['HR', 'ADMIN'].includes(role());
  const esc = (v) => UI.esc(v == null ? '' : String(v));
  const money = (v) => (v == null || v === '' ? '—' : '¥' + Number(v).toLocaleString('zh-CN'));

  async function api(path, opts) {
    const o = opts || {};
    const res = await fetch('/api/hr/' + path, {
      method: o.method || 'GET',
      credentials: 'same-origin',
      headers: o.body ? { 'Content-Type': 'application/json; charset=utf-8' } : {},
      body: o.body ? JSON.stringify(o.body) : undefined,
    });
    if (res.status === 401) {
      const me = await fetch('/api/auth/me', { credentials: 'same-origin' }).catch(() => null);
      if (!me || me.status === 401) {
        location.replace('/login?next=%2Fapp');
        throw new Error('登录已失效');
      }
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error((data.error && data.error.message) || '请求失败');
    return data;
  }

  function toast(msg, type) { UI.toast(msg, type || 'ok'); }

  async function load() {
    if (S.loading) return;
    S.loading = true;
    S.err = '';
    try {
      const d = await api('benefits');
      S.list = d.list || [];
      S.canManage = !!d.canManage;
      S.people = d.people || 0;
      S.loaded = true;
    } catch (e) {
      S.err = e.message;
      S.loaded = true;
    } finally {
      S.loading = false;
      APP.render();
    }
  }

  function ensure() {
    if (!S.loaded && !S.loading) load();
  }

  function pageHead() {
    return `<div class="page-head"><div class="page-head-main">
      <p class="eyebrow">Benefits</p>
      <h1 class="page-title">${isHr() ? '福利管理' : '我的福利'}</h1>
      <p class="page-sub">${isHr() ? '维护福利计划、按部门参保，随时查看参保名单' : '查看公司福利计划与本人参保状态'}</p>
    </div><div class="page-actions">
      <button class="btn" data-benact="reload">${UI.icon('refresh')}刷新</button>
      ${isHr() ? `<button class="btn primary" data-benact="new-plan">${UI.icon('plus')}新建福利</button>` : ''}
    </div></div>`;
  }

  function statCard(label, value, unit, icon) {
    return `<div class="stat"><div class="stat-top"><span class="stat-label">${esc(label)}</span><span class="stat-icon">${UI.icon(icon)}</span></div>
      <div class="stat-value">${esc(value)}<span class="stat-unit">${esc(unit)}</span></div></div>`;
  }

  function planCard(p) {
    const enrolled = p.enrolled == null ? '' : `<span class="ben-count">已参保 ${p.enrolled} 人</span>`;
    return `<div class="ben-card">
      <div class="ben-top"><span class="ben-cat">${esc(p.category)}</span><span class="grow"></span>${UI.pill(p.status)}</div>
      <h3>${esc(p.name)}</h3>
      <p class="ben-desc">${esc(p.description || '—')}</p>
      <div class="ben-meta"><strong>${p.amount == null ? '—' : money(p.amount)}</strong><span>/ ${esc(p.cycle)}</span><span class="grow"></span>${enrolled}</div>
      <div class="ben-scope">${esc(p.deptName || '全公司')} · ${esc(p.scope)}</div>
      <div class="ben-foot">
        ${p.myStatus ? UI.pill(p.myStatus) : ''}
        ${isHr() ? `<button class="btn sm" data-benact="enroll" data-id="${p.id}">参保</button>
          <button class="btn sm" data-benact="roster" data-id="${p.id}">名单</button>
          <button class="btn sm" data-benact="edit" data-id="${p.id}">编辑</button>` : ''}
      </div>
    </div>`;
  }

  function render() {
    if (!S.loaded) {
      return pageHead() + `<div class="card"><div class="empty">${S.err ? '加载失败：' + esc(S.err) : '正在加载福利数据…'}</div></div>`;
    }
    const total = S.list.reduce((n, p) => n + (p.enrolled || 0), 0);
    return pageHead() + `
      <div class="ben-stats">
        ${statCard('福利计划', S.list.length, '个', 'gift')}
        ${statCard('参保人次', isHr() ? total : S.list.filter((p) => p.myStatus === '已加入').length, '人次', 'users')}
        ${statCard('覆盖员工', S.people || (isHr() ? '—' : '本人'), isHr() ? '人' : '', 'user')}
      </div>
      <div class="ben-grid">${S.list.map(planCard).join('') || `<div class="card"><div class="empty">暂无福利计划</div></div>`}</div>`;
  }

  function openPlanEditor(id) {
    const p = S.list.find((x) => x.id === Number(id)) || {};
    const deptOpts = DB.depts.map((d) => `<option value="${esc(d.id)}"${String(d.id) === String(p.deptId) ? ' selected' : ''}>${esc(d.name)}</option>`).join('');
    UI.openModal({
      title: id ? '编辑福利计划' : '新建福利计划',
      sub: '全员或按部门生效，员工登录后可在「我的福利」查看',
      wide: true,
      body: `<form id="ben-form" class="form-grid">
        <label class="field"><span>福利名称 <em>*</em></span><div class="inp"><input name="name" required value="${esc(p.name || '')}" placeholder="如：年度体检"></div></label>
        <label class="field"><span>类型 <em>*</em></span><div class="inp select-wrap"><select name="category">${['健康', '保险', '补贴', '假期', '其他'].map((x) => `<option${x === p.category ? ' selected' : ''}>${x}</option>`).join('')}</select></div></label>
        <label class="field"><span>适用范围</span><div class="inp select-wrap"><select name="scope" id="ben-scope"><option value="全员"${p.scope !== '部门' ? ' selected' : ''}>全员</option><option value="部门"${p.scope === '部门' ? ' selected' : ''}>指定部门</option></select></div></label>
        <label class="field"><span>适用部门</span><div class="inp select-wrap"><select name="deptId">${deptOpts}</select></div></label>
        <label class="field"><span>金额</span><div class="inp"><input name="amount" type="number" value="${p.amount == null ? '' : p.amount}" placeholder="如 800"></div></label>
        <label class="field"><span>周期</span><div class="inp select-wrap"><select name="cycle">${['月度', '年度', '一次性'].map((x) => `<option${x === p.cycle ? ' selected' : ''}>${x}</option>`).join('')}</select></div></label>
        <label class="field span-2"><span>说明</span><textarea class="ta" name="description" rows="3" placeholder="福利内容、领取方式等">${esc(p.description || '')}</textarea></label>
      </form>`,
      foot: `<button class="btn" data-close="modal">取消</button><div class="grow"></div><button class="btn primary" data-benact="save-plan" data-id="${id || ''}">保存</button>`
    });
  }

  async function savePlan(id) {
    const form = document.getElementById('ben-form');
    if (!form || !form.reportValidity()) return;
    const d = {};
    new FormData(form).forEach((v, k) => { d[k] = v; });
    try {
      await api('benefits/plans' + (id ? '/' + id : ''), { method: id ? 'PATCH' : 'POST', body: d });
      toast(id ? '福利计划已更新' : '福利计划已创建');
      UI.closeModal();
      S.loaded = false;
      await load();
    } catch (e) { toast(e.message, 'bad'); }
  }

  function openEnroll(id) {
    const p = S.list.find((x) => x.id === Number(id)) || {};
    UI.openModal({
      title: '为「' + (p.name || '') + '」办理参保',
      sub: '选择部门后，该部门在职/试用员工将批量加入；重复参保会自动跳过',
      body: `<form id="ben-enroll" class="form-grid">
        <label class="field span-2"><span>参保部门</span><div class="inp select-wrap"><select name="deptId">${DB.depts.map((d) => `<option value="${esc(d.id)}">${esc(d.name)}</option>`).join('')}</select></div></label>
        <label class="field span-2"><span>生效日期</span><div class="inp"><input name="effectiveDate" type="date" value="${(window.DB && DB.today) || ''}"></div></label>
      </form>`,
      foot: `<button class="btn" data-close="modal">取消</button><div class="grow"></div><button class="btn primary" data-benact="do-enroll" data-id="${id}">确认参保</button>`
    });
  }

  async function doEnroll(id) {
    const form = document.getElementById('ben-enroll');
    if (!form || !form.reportValidity()) return;
    const d = {};
    new FormData(form).forEach((v, k) => { d[k] = v; });
    try {
      const r = await api('benefits/plans/' + id + '/enroll', { method: 'POST', body: d });
      toast(`已办理 ${r.count || 0} 人`);
      UI.closeModal();
      S.loaded = false;
      await load();
    } catch (e) { toast(e.message, 'bad'); }
  }

  async function openRoster(id) {
    try {
      const r = await api('benefits/plans/' + id + '/roster');
      const rows = (r.list || []).map((x) => `<tr><td>${esc(x.name)}<span class="sub">${esc(x.empNo || '')}</span></td><td>${esc(x.deptName || '—')}</td><td>${esc(x.position || '—')}</td><td>${UI.pill(x.status)}</td><td>${esc(x.effectiveDate || '—')}</td></tr>`).join('');
      UI.openModal({
        title: (r.plan.name || '福利') + ' · 参保名单',
        sub: `共 ${(r.list || []).length} 人`,
        wide: true,
        body: rows ? `<table class="table"><thead><tr><th>员工</th><th>部门</th><th>岗位</th><th>状态</th><th>生效日期</th></tr></thead><tbody>${rows}</tbody></table>` : '<div class="empty">暂无参保记录</div>',
        foot: `<button class="btn" data-close="modal">关闭</button>`
      });
    } catch (e) { toast(e.message, 'bad'); }
  }

  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-benact]');
    if (!el) return;
    const act = el.getAttribute('data-benact');
    const id = el.getAttribute('data-id');
    if (act === 'reload') { S.loaded = false; load(); }
    else if (act === 'new-plan') openPlanEditor(null);
    else if (act === 'edit') openPlanEditor(id);
    else if (act === 'save-plan') savePlan(id ? Number(id) : null);
    else if (act === 'enroll') openEnroll(id);
    else if (act === 'do-enroll') doEnroll(Number(id));
    else if (act === 'roster') openRoster(Number(id));
  });

  if (window.VIEWS && typeof window.VIEWS.render === 'function') {
    const original = window.VIEWS.render;
    window.VIEWS.render = function (s) {
      if (s.page === 'benefits') { ensure(); return render(); }
      return original(s);
    };
  }

  window.BENEFITS = { load };
})();