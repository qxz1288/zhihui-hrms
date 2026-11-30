(function () {
  'use strict';

  const UI = window.UI;
  const esc = (v) => UI.esc(v == null ? '' : String(v));
  const S = { data: null, loading: false, err: '', filter: 'all' };
  const KINDS = [
    { key: 'all', label: '全部' },
    { key: 'leave', label: '请假审批' },
    { key: 'task', label: '待办任务' },
    { key: 'probation', label: '试用期' },
    { key: 'contract', label: '合同到期' },
    { key: 'appeal', label: '考勤申诉' },
  ];

  async function load() {
    S.loading = true;
    try {
      const res = await fetch('/api/people/tasks', { credentials: 'same-origin' });
      if (!res.ok) throw new Error('加载失败');
      S.data = await res.json();
      S.err = '';
    } catch (e) {
      S.err = e.message;
      S.data = { items: [], counts: { all: 0 } };
    } finally {
      S.loading = false;
    }
  }

  function today() { return new Date().toISOString().slice(0, 10); }

  function render() {
    const d = S.data || { items: [], counts: { all: 0 } };
    const counts = d.counts || { all: 0 };
    const items = (d.items || []).filter((x) => S.filter === 'all' || x.kind === S.filter);
    const stats = `<div class="task-stats">
      <div class="task-stat"><span>待办总数</span><strong>${counts.all || 0}</strong></div>
      <div class="task-stat"><span>请假审批</span><strong>${counts.leave || 0}</strong></div>
      <div class="task-stat"><span>试用期</span><strong>${counts.probation || 0}</strong></div>
      <div class="task-stat"><span>合同到期</span><strong>${counts.contract || 0}</strong></div>
      <div class="task-stat"><span>考勤申诉</span><strong>${counts.appeal || 0}</strong></div>
    </div>`;
    const chips = KINDS.map((k) => `<button class="task-chip ${S.filter === k.key ? 'is-on' : ''}" data-task-filter="${k.key}">${k.label}${k.key === 'all' ? '' : ` ${counts[k.key] || 0}`}</button>`).join('');
    const rows = items.length
      ? items.map((x) => {
          const overdue = x.dueDate && x.dueDate < today();
          return `<div class="task-row ${overdue ? 'is-overdue' : ''}">
            <span class="task-kind k-${x.kind}">${esc(x.kindLabel)}</span>
            <div class="task-main"><b>${esc(x.title)}</b><span>${esc(x.meta || '')}</span></div>
            <div class="task-due">${esc(x.dueDate || '—')}${overdue ? '<em>已逾期</em>' : ''}</div>
            <button class="btn sm" data-task-go="${esc(x.link || 'dashboard')}">去处理</button>
          </div>`;
        }).join('')
      : `<div class="card"><div class="card-body"><div class="empty">当前没有待办，保持这个节奏。</div></div></div>`;
    return `<div class="page-head task-head">
        <div><div class="eyebrow">协同</div><h1>我的待办</h1><p>请假审批、试用期评估、合同到期与考勤申诉集中处理。</p></div>
        <div class="page-actions"><button class="btn" data-task-reload>${UI.icon('refresh')}刷新</button></div>
      </div>
      ${S.err ? `<div class="card"><div class="card-body"><div class="empty">${esc(S.err)}</div></div></div>` : `${stats}<div class="task-chips">${chips}</div>${rows}`}`;
  }

  document.addEventListener('click', (e) => {
    const chip = e.target.closest('[data-task-filter]');
    if (chip) {
      S.filter = chip.getAttribute('data-task-filter');
      window.APP.render();
      return;
    }
    const go = e.target.closest('[data-task-go]');
    if (go) {
      window.APP.go(go.getAttribute('data-task-go'));
      return;
    }
    if (e.target.closest('[data-task-reload]')) {
      S.data = null;
      load().then(() => window.APP.render());
    }
  });

  const baseRender = window.VIEWS.render;
  window.VIEWS.render = function (state) {
    if (state.page === 'tasks') {
      if (!S.data && !S.loading) load().then(() => { if (APP.state.page === 'tasks') APP.render(); });
      return render();
    }
    return baseRender(state);
  };
})();