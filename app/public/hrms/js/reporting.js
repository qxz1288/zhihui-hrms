(function () {
  'use strict';

  const UI = window.UI;
  const esc = (v) => UI.esc(v == null ? '' : String(v));
  const S = { list: [], sources: [], loaded: false, loading: false, err: '', preview: null };

  async function api(path, opts) {
    const res = await fetch('/api/hr/reports/custom' + path, {
      method: (opts && opts.method) || 'GET',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: opts && opts.body ? JSON.stringify(opts.body) : undefined,
    });
    if (res.status === 401) {
      const me = await fetch('/api/auth/me', { credentials: 'same-origin' });
      if (me.status === 401) {
        location.replace('/login?next=%2Fapp');
        throw new Error('登录已过期');
      }
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error((data.error && data.error.message) || '请求失败');
    return data;
  }

  async function load() {
    S.loading = true;
    S.err = '';
    try {
      const d = await api('');
      S.list = d.list || [];
      S.sources = d.sources || [];
      S.loaded = true;
    } catch (e) {
      S.err = e.message;
      S.loaded = true;
    } finally {
      S.loading = false;
    }
  }

  function pageHead(actions) {
    return `<div class="page-head rpt-head">
      <div><div class="eyebrow">报表中心</div><h1>自定义报表</h1>
      <p>选择数据源与字段，保存后可随时运行、导出。</p></div>
      <div class="page-actions">${actions || ''}</div>
    </div>`;
  }

  function statusPill() {
    return '';
  }

  function renderPage() {
    if (S.err) {
      return pageHead(`<button class="btn" data-rpt="reload">重试</button>`) +
        `<div class="card"><div class="card-body"><div class="empty">${esc(S.err)}</div></div></div>`;
    }
    if (!S.loaded) return pageHead('') + '<div class="card"><div class="card-body"><div class="empty">加载中…</div></div></div>';
    const cards = S.list.length
      ? S.list.map((r) => `<div class="rpt-card">
          <div class="rpt-card-top"><span class="rpt-tag">${esc(r.sourceLabel)}</span><span class="grow"></span><span class="rpt-count">${(r.columns || []).length} 列</span></div>
          <h3>${esc(r.name)}</h3>
          <p>${esc(Object.keys(r.filters || {}).filter((k) => r.filters[k]).map((k) => k + '=' + r.filters[k]).join(' · ') || '无筛选条件')}</p>
          <div class="rpt-foot">
            <button class="btn sm primary" data-rpt="run" data-id="${r.id}">运行</button>
            <button class="btn sm" data-rpt="edit" data-id="${r.id}">编辑</button>
            <button class="btn sm ghost" data-rpt="del" data-id="${r.id}">删除</button>
          </div>
        </div>`).join('')
      : `<div class="card"><div class="card-body"><div class="empty">
          <div>还没有自定义报表</div>
          <div class="empty-actions"><button class="btn primary" data-rpt="new">新建第一张报表</button></div>
        </div></div></div>`;
    return pageHead(`<button class="btn primary" data-rpt="new">${UI.icon('plus')}新建报表</button>
      <button class="btn" data-rpt="reload">${UI.icon('refresh')}刷新</button>`) +
      `<div class="rpt-grid">${cards}</div>`;
  }

  function deptOptions(value) {
    const list = (window.DB && DB.depts) || [];
    return `<option value="">全部部门</option>` + list.map((d) => `<option value="${esc(d.id)}" ${String(d.id) === String(value) ? 'selected' : ''}>${esc(d.name)}</option>`).join('');
  }

  function builderModal(r) {
    const editing = !!r;
    const source = r ? r.source : S.sources[0] && S.sources[0].key;
    const src = S.sources.find((s) => s.key === source) || S.sources[0];
    const cols = r ? r.columns : (src ? src.defaultColumns : []);
    const filters = (r && r.filters) || {};
    UI.openModal({
      title: editing ? '编辑报表' : '新建报表',
      sub: '选择数据源、字段与筛选条件',
      wide: true,
      body: `<div class="ppl-form">
        <label>报表名称<input class="inp" id="rpt-name" maxlength="40" value="${esc(r ? r.name : '')}" placeholder="如：研发部在职花名册"></label>
        <label>数据源<select class="inp" id="rpt-source">${S.sources.map((s) => `<option value="${s.key}" ${s.key === source ? 'selected' : ''}>${esc(s.label)}</option>`).join('')}</select></label>
        <div class="rpt-cols" id="rpt-cols">${(src ? Object.keys(src.columns).map((k) => `<label class="rpt-check"><input type="checkbox" value="${k}" ${cols.includes(k) ? 'checked' : ''}> ${esc(src.columns[k])}</label>`).join('') : '<span class="sub">请选择数据源</span>')}</div>
        <div class="rpt-filter-grid">
          <label>部门<select class="inp" id="rpt-dept">${deptOptions(filters.deptId)}</select></label>
          <label>状态<input class="inp" id="rpt-status" value="${esc(filters.status || '')}" placeholder="可选"></label>
          <label>开始日期<input class="inp" type="date" id="rpt-from" value="${esc(filters.from || '')}"></label>
          <label>结束日期<input class="inp" type="date" id="rpt-to" value="${esc(filters.to || '')}"></label>
          <label>关键词<input class="inp" id="rpt-keyword" value="${esc(filters.keyword || '')}" placeholder="姓名 / 岗位"></label>
        </div>
      </div>`,
      foot: `<button class="btn" data-rpt="close">取消</button>
        <button class="btn" data-rpt="preview">预览</button>
        <button class="btn primary" data-rpt="save" data-id="${r ? r.id : ''}">保存</button>`,
      onMount: () => {
        const sel = document.getElementById('rpt-source');
        if (sel) {
          sel.addEventListener('change', () => {
            const s = S.sources.find((x) => x.key === sel.value);
            const box = document.getElementById('rpt-cols');
            if (!s || !box) return;
            box.innerHTML = Object.keys(s.columns).map((k) => `<label class="rpt-check"><input type="checkbox" value="${k}" ${s.defaultColumns.includes(k) ? 'checked' : ''}> ${esc(s.columns[k])}</label>`).join('');
          });
        }
      },
    });
  }

  function formData() {
    const cols = Array.from(document.querySelectorAll('#rpt-cols input:checked')).map((x) => x.value);
    return {
      name: (document.getElementById('rpt-name') || {}).value || '',
      source: (document.getElementById('rpt-source') || {}).value || '',
      columns: cols,
      filters: {
        deptId: (document.getElementById('rpt-dept') || {}).value || '',
        status: (document.getElementById('rpt-status') || {}).value || '',
        from: (document.getElementById('rpt-from') || {}).value || '',
        to: (document.getElementById('rpt-to') || {}).value || '',
        keyword: (document.getElementById('rpt-keyword') || {}).value || '',
      },
    };
  }

  async function preview() {
    const payload = formData();
    try {
      const d = await api('/run', { method: 'POST', body: payload });
      showPreview(d);
    } catch (e) {
      UI.toast(e.message, 'bad');
    }
  }

  function showPreview(d) {
    const head = d.columns.map((c) => `<th>${esc(c.label)}</th>`).join('');
    const body = (d.rows || []).length
      ? d.rows.map((row) => `<tr>${row.map((v) => `<td>${esc(v)}</td>`).join('')}</tr>`).join('')
      : `<tr><td colspan="${d.columns.length}" class="empty">没有符合条件的数据</td></tr>`;
    UI.openModal({
      title: '报表预览',
      sub: `${d.sourceLabel} · ${d.total} 行（最多显示 500 行）`,
      wide: true,
      body: `<div class="rpt-preview"><table class="table"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`,
      foot: `<button class="btn" data-rpt="close">关闭</button>
        <button class="btn primary" data-rpt="export" data-preview="1">导出 CSV</button>`,
      onMount: () => { S.preview = d; },
    });
  }

  function exportCsv() {
    const d = S.preview;
    if (!d) return;
    const esc2 = (v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
    const lines = [d.columns.map((c) => esc2(c.label)).join(',')];
    d.rows.forEach((r) => lines.push(r.map(esc2).join(',')));
    const blob = new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = '自定义报表-' + new Date().toISOString().slice(0, 10) + '.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  async function save(id) {
    const payload = formData();
    if (!payload.name.trim()) { UI.toast('请填写报表名称', 'bad'); return; }
    try {
      await api(id ? '/' + id : '', { method: id ? 'PATCH' : 'POST', body: payload });
      UI.closeModal();
      UI.toast('报表已保存', 'ok');
      await load();
      window.APP.render();
    } catch (e) {
      UI.toast(e.message, 'bad');
    }
  }

  async function run(id) {
    try {
      const d = await api('/' + id + '/run', { method: 'POST', body: {} });
      showPreview(d);
    } catch (e) {
      UI.toast(e.message, 'bad');
    }
  }

  async function remove(id) {
    if (!window.confirm('删除这张报表？')) return;
    try {
      await api('/' + id, { method: 'DELETE' });
      UI.toast('已删除', 'ok');
      await load();
      window.APP.render();
    } catch (e) {
      UI.toast(e.message, 'bad');
    }
  }

  document.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-rpt]');
    if (!btn) return;
    e.preventDefault();
    const act = btn.getAttribute('data-rpt');
    const id = Number(btn.getAttribute('data-id') || 0);
    if (act === 'new') builderModal(null);
    else if (act === 'edit') builderModal(S.list.find((x) => x.id === id));
    else if (act === 'close') UI.closeModal();
    else if (act === 'preview') preview();
    else if (act === 'save') save(id || null);
    else if (act === 'run') run(id);
    else if (act === 'del') remove(id);
    else if (act === 'reload') { S.loaded = false; load().then(() => window.APP.render()); }
    else if (act === 'export') exportCsv();
  });

  const baseRender = window.VIEWS.render;
  window.VIEWS.render = function (state) {
    if (state.page === 'custom-reports') {
      if (!S.loaded && !S.loading) load().then(() => { if (window.APP && APP.state.page === 'custom-reports') APP.render(); });
      return renderPage();
    }
    return baseRender(state);
  };

  window.REPORTING = { load };
})();