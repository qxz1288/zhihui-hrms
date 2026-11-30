/* ============================================================
   P0 · 选人与育人
   招聘（需求 / 候选人 / 面试 / Offer / 入职）
   入职与试用期（待入职 / 30-60-90 评估 / 合同任务 / 模板）
   依赖：data.js、ui.js、views.js，需在 app.js 之前加载
   ============================================================ */
(function () {
  'use strict';

  const TODAY = (window.DB && DB.today) || new Date().toISOString().slice(0, 10);
  const STAGES = ['新简历', '初筛', '面试', 'Offer', '已入职'];
  const NODE_STAGES = [...STAGES, '已淘汰'];
  const REJECT_KEEP_DAYS = 2;
  const S = {
    recLoaded: false, recLoading: false,
    reqs: [], reqId: null, cands: [], summary: null, recError: '', stage: null, est: [],
    onbLoaded: false, onbLoading: false, onbError: '',
    tab: null, tasks: [], onbs: [], probation: [], templates: [], myContracts: [],
    onSubmit: null
  };

  const A = () => window.APP.state;
  const role = () => (window.APP && APP.state.role) || 'EMPLOYEE';
  const isHr = () => ['HR', 'ADMIN'].includes(role());
  const esc = (v) => UI.esc(v == null ? '' : String(v));
  const money = (v) => (v == null || v === '' ? '—' : '¥' + Number(v).toLocaleString('zh-CN'));
  const short = (v) => (v == null ? '—' : String(v).slice(5).replace('-', '/'));
  const initials = (n) => esc(String(n || '?').slice(0, 1));
  const dateText = (v) => {
    if (v == null || v === '') return '—';
    const n = Number(v);
    const d = Number.isFinite(n) && n > 1e11 ? new Date(n) : new Date(String(v));
    return Number.isNaN(d.getTime()) ? '—' : d.toISOString().slice(0, 10);
  };
  const rejectDaysLeft = (v) => {
    const n = Number(v);
    const at = Number.isFinite(n) && n > 1e11 ? n : Date.parse(String(v));
    if (!Number.isFinite(at)) return 0;
    return Math.max(0, REJECT_KEEP_DAYS - Math.floor((Date.now() - at) / 86400000));
  };

  function toast(msg, type) { UI.toast(msg, type || 'ok'); }

  async function api(path, opts) {
    const o = opts || {};
    const res = await fetch('/api/hr/' + path, {
      method: o.method || 'GET',
      credentials: 'same-origin',
      headers: o.body ? { 'Content-Type': 'application/json; charset=utf-8' } : {},
      body: o.body ? JSON.stringify(o.body) : undefined
    });
    let data = {};
    try { data = await res.json(); } catch (e) { /* ignore */ }
    if (!res.ok || data.ok === false) {
      const msg = (data.error && data.error.message) || ('请求失败（' + res.status + '）');
      throw new Error(msg);
    }
    return data;
  }

  const PILL = {
    招聘中: 'ok', 已暂停: 'warn', 已关闭: 'outline',
    待审批: 'warn', 已批准: 'info', 已发送: 'info', 已接受: 'ok', 已入职: 'soft', 已拒绝: 'bad', 已过期: 'outline',
    待自评: 'warn', 待上级: 'info', 待HR: 'info', 已完成: 'ok',
    待处理: 'warn', 已处理: 'ok', 已入职2: 'ok', 已放弃: 'outline',
    待入职: 'soft'
  };
  function pill(text) {
    const cls = PILL[text] || 'outline';
    return '<span class="pill ' + cls + '">' + esc(text) + '</span>';
  }

  function stat(o) {
    return `<div class="stat">
      <div class="stat-top"><span class="stat-label">${esc(o.label)}</span>${o.icon ? `<span class="stat-ico">${UI.icon(o.icon)}</span>` : ''}</div>
      <div class="stat-val"><span class="num">${o.value}</span>${o.unit ? `<em>${o.unit}</em>` : ''}</div>
      <div class="stat-foot"><span>${o.foot || ''}</span></div>
    </div>`;
  }

  function field(label, name, opts) {
    const o = opts || {};
    const id = 'f_' + name;
    let control;
    if (o.options) {
      control = `<div class="inp select-wrap"><select id="${id}" name="${name}">${o.options.map((x) => `<option value="${esc(x.value)}"${String(x.value) === String(o.value) ? ' selected' : ''}>${esc(x.label)}</option>`).join('')}</select></div>`;
    } else if (o.textarea) {
      control = `<textarea class="ta" id="${id}" name="${name}" rows="${o.rows || 4}" placeholder="${esc(o.placeholder || '')}">${esc(o.value || '')}</textarea>`;
    } else {
      control = `<div class="inp"><input id="${id}" name="${name}" type="${o.type || 'text'}" value="${esc(o.value == null ? '' : o.value)}" placeholder="${esc(o.placeholder || '')}"${o.required ? ' required' : ''}${o.step ? ` step="${o.step}"` : ''}></div>`;
    }
    return `<label class="field${o.span2 ? ' span-2' : ''}"><span>${esc(label)}${o.required ? ' <em>*</em>' : ''}</span>${control}${o.hint ? `<p class="form-hint">${esc(o.hint)}</p>` : ''}</label>`;
  }

  function openForm(opt) {
    S.onSubmit = opt.onSubmit;
    UI.openModal({
      title: opt.title,
      sub: opt.sub || '',
      wide: true,
      body: `<form id="tal-form" class="form-grid">${opt.fields}</form>`,
      foot: `<button class="btn" data-close="modal">取消</button><div class="grow"></div><button class="btn primary" data-tact="form-submit">${UI.icon('check')}${esc(opt.submit || '保存')}</button>`
    });
  }

  async function submitForm() {
    const form = document.getElementById('tal-form');
    if (!form) return;
    if (!form.reportValidity()) return;
    const data = {};
    new FormData(form).forEach((v, k) => { data[k] = v; });
    const btn = document.querySelector('[data-tact="form-submit"]');
    if (btn) btn.classList.add('is-disabled');
    try {
      await S.onSubmit(data);
      UI.closeModal();
      await refresh();
      APP.render();
    } catch (e) {
      toast(e.message, 'bad');
    } finally {
      if (btn) btn.classList.remove('is-disabled');
    }
  }

  async function refresh() {
    S.recLoaded = false;
    S.onbLoaded = false;
    await loadRec();
    await loadOnb();
  }

  /* ------------------------------------------------------------
     招聘
     ------------------------------------------------------------ */

  async function loadRec() {
    if (S.recLoading) return;
    S.recLoading = true;
    S.recError = '';
    try {
      const [sum, reqs] = await Promise.all([
        api('recruitment/summary'),
        api('recruitment/requisitions')
      ]);
      S.summary = sum;
      S.reqs = reqs.list || [];
      if (isHr()) {
        try {
          S.est = (await api('recruitment/establishment')).list || [];
        } catch (e) {
          S.est = [];
        }
      }
      if (!S.reqId || !S.reqs.some((r) => r.id === S.reqId)) {
        const open = S.reqs.find((r) => r.status === '招聘中');
        S.reqId = open ? open.id : (S.reqs[0] ? S.reqs[0].id : null);
      }
      if (S.reqId) {
        const cs = await api('recruitment/candidates?reqId=' + encodeURIComponent(S.reqId));
        S.cands = cs.list || [];
      } else {
        S.cands = [];
      }
      S.recLoaded = true;
    } catch (e) {
      S.recError = e.message;
    } finally {
      S.recLoading = false;
    }
  }

  function ensureRec() {
    if (S.recLoaded || S.recLoading) return;
    loadRec().then(() => APP.render());
  }

  function recruitmentHTML() {
    const actions = isHr()
      ? `<button class="btn" data-tact="talent-pool">人才库</button>
         <button class="btn" data-tact="rec-report">招聘报表</button>
         <button class="btn" data-tact="reload">${UI.icon('refresh')}刷新</button>
         <button class="btn primary" data-tact="new-req">${UI.icon('plus')}新建需求</button>`
      : `<button class="btn" data-tact="rec-report">招聘报表</button>
         <button class="btn" data-tact="reload">${UI.icon('refresh')}刷新</button>`;
    if (!S.recLoaded) {
      return pageHead(actions) + (S.recError
        ? `<div class="card"><div class="tal-empty">加载失败：${esc(S.recError)}<br><span class="faint">请确认服务已更新并重启后刷新页面</span></div></div>`
        : `<div class="card"><div class="tal-empty">正在加载招聘数据…</div></div>`);
    }
    const sum = S.summary || {};
    const req = S.reqs.find((r) => r.id === S.reqId) || null;
    const list = S.cands;
    if (S.stage) return stageHTML(req);
    const nodes = NODE_STAGES.map((st) => {
      const items = list.filter((c) => c.stage === st);
      const names = items.slice(0, 3).map((c) => esc(c.name)).join('、');
      return `<button class="tal-node${st === '已入职' ? ' is-done' : ''}${st === '已淘汰' ? ' is-reject' : ''}" data-tact="stage-view" data-stage="${st}">
        <div class="tal-node-top"><span class="dot"></span><span class="tal-node-name">${st}</span><span class="n">${items.length}</span></div>
        <div class="tal-node-list">${items.length ? names + (items.length > 3 ? ' 等 ' + items.length + ' 人' : '') : '暂无候选人'}</div>
        <div class="tal-node-foot"><span>${st === '已淘汰' ? '仅保留 ' + REJECT_KEEP_DAYS + ' 天' : st === '已入职' ? '办理入职后进入' : '查看阶段'}</span><span class="tal-node-go">→</span></div>
      </button>`;
    }).join('');
    return pageHead(actions) + `
      <div class="tal-stats">
        ${stat({ label: '在招需求', value: sum.openRequisitions || 0, unit: '个', icon: 'briefcase', foot: '共 ' + S.reqs.length + ' 个需求' })}
        ${stat({ label: '候选人', value: sum.candidates || 0, unit: '人', icon: 'users', foot: '面试中 ' + (sum.interviewing || 0) + ' 人' })}
        ${stat({ label: '待推进 Offer', value: sum.pendingOffers || 0, unit: '个', icon: 'file', foot: '含待审批 / 待发送' })}
        ${stat({ label: '待入职', value: sum.pendingOnboardings || 0, unit: '人', icon: 'user', foot: '入职后自动建档案' })}
      </div>
      <div class="tal-bar">
        <div class="tal-req-strip">
          ${S.reqs.map((r) => `<button class="tal-req${r.id === S.reqId ? ' is-on' : ''}" data-tact="req" data-id="${r.id}">
            <div class="tal-req-no">${esc(r.reqNo)}</div>
            <div class="tal-req-title">${esc(r.title)}</div>
            <div class="tal-req-meta">${esc(r.deptName || '—')} · ${pill(r.status)}<span class="grow"></span><span>${r.filled}/${r.headcount}</span></div>
            <div class="tal-req-prog"><i style="width:${Math.min(100, Math.round((r.filled / Math.max(1, r.headcount)) * 100))}%"></i></div>
          </button>`).join('') || '<div class="tal-empty" style="flex:1">还没有招聘需求，先新建一个</div>'}
        </div>
      </div>
      <div class="tal-bar">
        <strong style="font-size:13px">${req ? esc(req.title) + ' · 招聘流程' : '招聘流程'}</strong>
        <span class="faint" style="font-size:11.5px">${req ? '编制 ' + req.filled + '/' + req.headcount + ' · ' + (req.salaryMin ? money(req.salaryMin) + '–' + money(req.salaryMax) : '薪资面议') : ''}</span>
        <span class="grow"></span>
        ${isHr() && req ? `<button class="btn sm" data-tact="new-cand" data-req="${req.id}">${UI.icon('plus')}新增候选人</button>` : ''}
      </div>
      <div class="tal-flow">${nodes}</div>`;
  }

  function stageHTML(req) {
    const st = S.stage;
    const items = S.cands.filter((c) => c.stage === st);
    const back = `<button class="btn" data-tact="back-board">← 返回招聘流程</button>`;
    return pageHead(back) + `
      <div class="tal-bar">
        <strong style="font-size:15px">${st} · ${items.length} 人</strong>
        <span class="faint" style="font-size:11.5px">${req ? esc(req.title) + ' · ' + esc(req.reqNo) : ''}${st === '已淘汰' ? ' · 淘汰记录仅保留 ' + REJECT_KEEP_DAYS + ' 天' : ''}</span>
        <span class="grow"></span>
        ${isHr() && req && st !== '已淘汰' ? `<button class="btn sm" data-tact="new-cand" data-req="${req.id}">${UI.icon('plus')}新增候选人</button>` : ''}
      </div>
      <div class="tal-stage-grid">
        ${items.length ? items.map((c) => `<div class="tal-scard">${candCard(c)}${st === '已淘汰' ? `<div class="tal-scard-note">${dateText(c.updatedAt)} 淘汰 · 剩余 ${rejectDaysLeft(c.updatedAt)} 天</div>` : ''}</div>`).join('') : '<div class="card"><div class="tal-empty">该阶段暂无候选人</div></div>'}
      </div>`;
  }

  function candCard(c) {
    const o = c.offer;
    return `<button class="cand" data-tact="cand" data-id="${c.id}">
      <div class="cand-top">
        <span class="cand-av">${initials(c.name)}</span>
        <div style="min-width:0"><div class="cand-name">${esc(c.name)}</div><div class="cand-sub">${esc(c.currentCompany || '—')} · ${esc(c.expYears || 0)} 年</div></div>
      </div>
      <div class="cand-meta">
        <span class="pill outline">${esc(c.source || '内推')}</span>
        ${c.interviewCount ? `<span>面 ${c.interviewCount} 轮</span>` : ''}
        ${o ? pill(o.status) : ''}
        <span class="salary">${money(c.expectedSalary)}</span>
      </div>
    </button>`;
  }

  function openCandidate(id) {
    const c = S.cands.find((x) => x.id === Number(id));
    if (!c) return;
    const o = c.offer;
    let actions = '';
    if (isHr()) {
      if (c.stage === '新简历') actions = `<button class="btn primary" data-tact="stage" data-id="${c.id}" data-stage="初筛">进入初筛</button>`;
      if (c.stage === '初筛') actions = `<button class="btn primary" data-tact="interview" data-id="${c.id}">${UI.icon('calendar')}安排面试</button>`;
      if (c.stage === '面试') {
        actions = `<button class="btn" data-tact="interview" data-id="${c.id}">${UI.icon('calendar')}安排面试</button>
          <button class="btn" data-tact="interview-result" data-id="${c.id}">记录面试结果</button>
          <button class="btn primary" data-tact="offer" data-id="${c.id}">${UI.icon('file')}发起 Offer</button>`;
      }
      if (o) {
        if (o.status === '待审批') actions += `<button class="btn primary" data-tact="offer-act" data-id="${o.id}" data-op="approve">审批通过</button>`;
        if (o.status === '已批准') actions += `<button class="btn primary" data-tact="offer-act" data-id="${o.id}" data-op="send">发送 Offer</button>`;
        if (o.status === '已发送') actions += `<button class="btn primary" data-tact="offer-act" data-id="${o.id}" data-op="accept">登记已接受</button>`;
      }
      if (!['已入职', '已淘汰'].includes(c.stage)) {
        actions += `<button class="btn danger" data-tact="reject" data-id="${c.id}">淘汰</button>`;
      }
    } else if (role() === 'MANAGER' && c.stage === '面试') {
      actions = `<button class="btn" data-tact="interview-result" data-id="${c.id}">记录面试结果</button>`;
    }
    UI.openDrawer({
      eyebrow: c.reqNo + ' · ' + c.reqTitle,
      title: c.name,
      sub: `${c.currentCompany || '—'} · ${c.expYears || 0} 年经验 · 期望 ${money(c.expectedSalary)}`,
      body: `
        <div class="tal-note">${esc(c.note || '暂无备注')}</div>
        <div class="kv-grid">
          <div><span class="faint">手机号</span><strong>${esc(c.phone)}</strong></div>
          <div><span class="faint">邮箱</span><strong>${esc(c.email || '—')}</strong></div>
          <div><span class="faint">来源</span><strong>${esc(c.source || '—')}</strong></div>
          <div><span class="faint">当前阶段</span><strong>${pill(c.stage)}</strong></div>
        </div>
        ${o ? `<section class="card" style="margin-top:14px"><div class="card-head"><div><h2 class="card-title">Offer</h2><p class="card-sub">${esc(o.position)} · ${esc(o.level)} · ${money(o.salary)}</p></div>${pill(o.status)}</div>
          <div class="kv-grid"><div><span class="faint">计划入职</span><strong>${esc(o.plannedDate || '—')}</strong></div><div><span class="faint">有效期至</span><strong>${esc(o.expiresAt || '—')}</strong></div></div></section>` : ''}
        <div id="tal-interviews" class="card" style="margin-top:14px"><div class="tal-empty">加载面试记录…</div></div>`,
      actions: actions,
      foot: `<button class="btn" data-close="drawer">关闭</button>`
    });
    api('recruitment/candidates/' + c.id + '/interviews').then((r) => {
      const box = document.getElementById('tal-interviews');
      if (!box) return;
      const list = r.list || [];
      box.innerHTML = `<div class="card-head"><div><h2 class="card-title">面试记录</h2><p class="card-sub">共 ${list.length} 轮</p></div></div>` +
        (list.length ? `<table class="table"><thead><tr><th>轮次</th><th>时间</th><th>方式</th><th>结果</th><th>评分</th></tr></thead><tbody>
          ${list.map((i) => `<tr><td>第 ${i.round} 轮</td><td>${esc(i.scheduledAt || '')}</td><td>${esc(i.mode || '—')}</td><td>${pill(i.result)}</td><td>${i.score == null ? '—' : i.score}</td></tr>`).join('')}
        </tbody></table>` : '<div class="tal-empty">尚未安排面试</div>');
    }).catch(() => {});
  }

  function openReqModal() {
    const estOf = (id) => (S.est || []).find((x) => String(x.deptId) === String(id));
    const deptOptions = DB.depts.map((d) => {
      const e = estOf(d.id);
      const tag = e ? ` · 编制${e.plan || '未设'} / 余${e.available == null ? '—' : e.available}` : '';
      return { value: d.id, label: d.name + tag };
    });
    openForm({
      title: '新建招聘需求',
      sub: '需求编号自动生成，招满后自动关闭；超出部门编制需填写超编原因',
      submit: '创建需求',
      fields: [
        field('招聘岗位', 'title', { required: true, placeholder: '如：资深前端工程师' }),
        field('用人部门', 'deptId', {
          required: true,
          options: deptOptions
        }),
        field('招聘人数', 'headcount', { type: 'number', value: 1, required: true }),
        field('优先级', 'priority', { options: [{ value: '高', label: '高' }, { value: '中', label: '中' }, { value: '低', label: '低' }], value: '中' }),
        field('薪资下限', 'salaryMin', { type: 'number', placeholder: '如 25000' }),
        field('薪资上限', 'salaryMax', { type: 'number', placeholder: '如 35000' }),
        field('招聘原因', 'reason', { textarea: true, span2: true, placeholder: '编制补充 / 离职替补 / 业务扩张' }),
        field('超编原因', 'overrideReason', {
          textarea: true,
          span2: true,
          placeholder: '仅当部门编制不足时填写，例如：新业务线立项，编制尚未调整'
        })
      ].join(''),
      onSubmit: (d) => api('recruitment/requisitions', {
        method: 'POST',
        body: { ...d, override: Boolean(String(d.overrideReason || '').trim()) }
      }).then(() => toast('需求已创建'))
    });
  }

  function openCandModal(reqId) {
    openForm({
      title: '新增候选人',
      sub: '手机号在同一需求下唯一',
      submit: '加入候选人',
      fields: [
        field('姓名', 'name', { required: true }),
        field('手机号', 'phone', { required: true }),
        field('邮箱', 'email', {}),
        field('来源', 'source', { options: [{ value: '内推', label: '内推' }, { value: '招聘网站', label: '招聘网站' }, { value: '猎头', label: '猎头' }, { value: '主动投递', label: '主动投递' }] }),
        field('工作年限', 'expYears', { type: 'number', value: 3 }),
        field('当前公司', 'currentCompany', {}),
        field('期望薪资', 'expectedSalary', { type: 'number' }),
        field('备注', 'note', { textarea: true, span2: true })
      ].join(''),
      onSubmit: (d) => api('recruitment/candidates', { method: 'POST', body: { ...d, reqId } }).then(() => toast('候选人已加入看板'))
    });
  }

  function openInterviewModal(id) {
    openForm({
      title: '安排面试',
      submit: '保存并通知',
      fields: [
        field('面试日期', 'scheduledDate', { type: 'date', value: TODAY, required: true }),
        field('面试时间', 'scheduledTime', { type: 'time', value: '10:00', required: true }),
        field('轮次', 'round', { type: 'number', value: 1 }),
        field('方式', 'mode', { options: [{ value: '现场', label: '现场' }, { value: '视频', label: '视频' }, { value: '电话', label: '电话' }] }),
        field('地点 / 链接', 'location', { span2: true, placeholder: '会议室 A / 腾讯会议链接' })
      ].join(''),
      onSubmit: (d) => api('recruitment/candidates/' + id + '/interviews', { method: 'POST', body: d }).then(() => toast('面试已安排'))
    });
  }

  function openInterviewResult(id) {
    openForm({
      title: '记录面试结果',
      submit: '保存结果',
      fields: [
        field('轮次', 'round', { type: 'number', value: 1 }),
        field('结果', 'result', { options: [{ value: '通过', label: '通过' }, { value: '不通过', label: '不通过' }, { value: '已取消', label: '已取消' }] }),
        field('评分', 'score', { type: 'number', value: 4, step: '0.5' }),
        field('评价', 'feedback', { textarea: true, span2: true, placeholder: '技术深度、沟通、匹配度…' })
      ].join(''),
      onSubmit: (d) => api('recruitment/interviews/' + id, { method: 'PATCH', body: d }).then(() => toast('面试结果已记录'))
    });
  }

  function openOfferModal(id) {
    const c = S.cands.find((x) => x.id === Number(id));
    openForm({
      title: '发起 Offer',
      sub: '提交后需 HR / 管理员审批，通过后才能发送',
      submit: '提交审批',
      fields: [
        field('Offer 岗位', 'position', { required: true, value: c ? c.reqTitle : '' }),
        field('职级', 'level', { options: [{ value: 'P4', label: 'P4' }, { value: 'P5', label: 'P5' }, { value: 'P6', label: 'P6' }, { value: 'P7', label: 'P7' }, { value: 'M3', label: 'M3' }], value: 'P5' }),
        field('月薪', 'salary', { type: 'number', required: true, value: c ? c.expectedSalary : '' }),
        field('计划入职日期', 'plannedDate', { type: 'date', value: TODAY, required: true }),
        field('Offer 有效期', 'expiresAt', { type: 'date', value: TODAY }),
        field('备注', 'remark', { textarea: true, span2: true })
      ].join(''),
      onSubmit: (d) => api('recruitment/candidates/' + id + '/offer', { method: 'POST', body: d }).then(() => toast('Offer 已提交审批'))
    });
  }

  async function offerAct(offerId, op) {
    try {
      await api('recruitment/offers/' + offerId + '/' + op, { method: 'POST', body: {} });
      toast(op === 'approve' ? 'Offer 已批准' : op === 'send' ? 'Offer 已发送' : '已登记接受，候选人仍在 Offer 阶段；办理入职后才进入「已入职」');
      UI.closeDrawer();
      await refresh();
      APP.render();
    } catch (e) { toast(e.message, 'bad'); }
  }

  async function moveStage(id, stage) {
    try {
      await api('recruitment/candidates/' + id + '/stage', { method: 'POST', body: { stage } });
      toast('已推进到「' + stage + '」');
      UI.closeDrawer();
      await refresh();
      APP.render();
    } catch (e) { toast(e.message, 'bad'); }
  }

  /* ------------------------------------------------------------
     入职 / 试用期 / 合同
     ------------------------------------------------------------ */

  function tabsForRole() {
    if (isHr()) return [
      { key: 'onboard', label: '待入职' },
      { key: 'probation', label: '试用期评估' },
      { key: 'contracts', label: '合同与到期任务' },
      { key: 'templates', label: '合同模板' }
    ];
    if (role() === 'MANAGER') return [{ key: 'probation', label: '团队试用期' }];
    if (role() === 'EMPLOYEE') return [{ key: 'probation', label: '我的试用期' }, { key: 'contracts', label: '我的合同' }];
    return [{ key: 'probation', label: '试用期概览' }];
  }

  async function loadOnb() {
    if (S.onbLoading) return;
    S.onbLoading = true;
    S.onbError = '';
    const tabs = tabsForRole();
    if (!S.tab || !tabs.some((t) => t.key === S.tab)) S.tab = tabs[0].key;
    try {
      const jobs = [api('probation')];
      if (isHr()) {
        jobs.push(api('recruitment/onboardings'));
        jobs.push(api('contracts/templates'));
      }
      if (role() === 'EMPLOYEE') jobs.push(api('my/contracts'));
      const out = await Promise.allSettled(jobs);
      const val = (i) => (out[i].status === 'fulfilled' ? out[i].value : { list: [] });
      S.probation = val(0).list || [];
      if (isHr()) {
        S.onbs = val(1).list || [];
        S.templates = val(2).list || [];
      }
      if (role() === 'EMPLOYEE') S.myContracts = val(1).list || [];
      const t = await api('tasks');
      S.tasks = t.list || [];
      S.onbLoaded = true;
    } catch (e) {
      S.onbError = e.message;
    } finally {
      S.onbLoading = false;
    }
  }

  function ensureOnb() {
    if (S.onbLoaded || S.onbLoading) return;
    loadOnb().then(() => APP.render());
  }

  function onboardingHTML() {
    const tabs = tabsForRole();
    if (!S.onbLoaded) {
      return pageHead() + `<div class="card"><div class="tal-empty">${S.onbError ? '加载失败：' + esc(S.onbError) : '正在加载…'}</div></div>`;
    }
    const bar = `<div class="tabs tal-tabs" role="tablist">${tabs.map((t) => {
      const n = t.key === 'onboard' ? S.onbs.filter((o) => o.status === '待入职').length
        : t.key === 'probation' ? S.probation.filter((r) => r.status !== '已完成').length
        : t.key === 'contracts' ? S.tasks.filter((x) => x.type === 'contract' && x.status === '待处理').length
        : S.templates.length;
      return `<button role="tab" class="tab ${t.key === S.tab ? 'is-on' : ''}" data-tact="tab" data-tab="${t.key}">${esc(t.label)}<span class="tab-count">${n}</span></button>`;
    }).join('')}</div>`;
    const body = S.tab === 'onboard' ? onboardTab()
      : S.tab === 'probation' ? probationTab()
      : S.tab === 'contracts' ? contractsTab()
      : templatesTab();
    return pageHead() + bar + body;
  }

  function onboardTab() {
    const list = S.onbs;
    return `<div class="card">
      <div class="card-head"><div><p class="eyebrow">Onboarding</p><h2 class="card-title">待入职清单</h2><p class="card-sub">Offer 接受后自动生成，办理入职即建立员工档案</p></div></div>
      ${list.length ? `<table class="table"><thead><tr><th>候选人</th><th>岗位 / 部门</th><th>计划入职</th><th>清单</th><th>状态</th><th></th></tr></thead><tbody>
        ${list.map((o) => {
          const ck = Array.isArray(o.checklist) ? o.checklist : [];
          const done = ck.filter((x) => x.done).length;
          return `<tr>
            <td><strong>${esc(o.name)}</strong><span class="sub">${esc(o.phone || '')}</span></td>
            <td>${esc(o.position)}<span class="sub">${esc(o.deptName || '—')}</span></td>
            <td class="num">${esc(o.plannedDate || '—')}</td>
            <td>${done}/${ck.length}</td>
            <td>${pill(o.status)}</td>
            <td><button class="btn sm" data-tact="checklist" data-id="${o.id}">清单</button>${o.status === '待入职' ? ` <button class="btn sm primary" data-tact="onboard" data-id="${o.id}">办理入职</button>` : ''}</td>
          </tr>`;
        }).join('')}
      </tbody></table>` : '<div class="tal-empty">暂无待入职人员。招聘看板中 Offer 被接受后会自动出现在这里。</div>'}
    </div>`;
  }

  function probationTab() {
    const list = S.probation;
    const pending = list.filter((r) => r.status !== '已完成');
    const done = list.filter((r) => r.status === '已完成');
    return `<div class="card">
      <div class="card-head"><div><p class="eyebrow">Probation</p><h2 class="card-title">30 / 60 / 90 天评估</h2><p class="card-sub">到期前 7 天自动生成待办；通过后员工转为正式</p></div></div>
      ${pending.length ? `<table class="table"><thead><tr><th>员工</th><th>部门 / 岗位</th><th>入职日期</th><th>阶段</th><th>截止</th><th>状态</th><th></th></tr></thead><tbody>
        ${pending.map((r) => `<tr class="${r.dueDate && r.dueDate < TODAY ? 'is-overdue' : ''}">
          <td><strong>${esc(r.name)}</strong><span class="sub">${esc(r.position)}</span></td>
          <td>${esc(r.deptName || '—')}</td>
          <td class="num">${esc(r.hireDate || '—')}</td>
          <td>第 ${r.stage} 天</td>
          <td class="num">${esc(r.dueDate || '—')}</td>
          <td>${pill(r.status)}</td>
          <td>${probationActions(r)}</td>
        </tr>`).join('')}
      </tbody></table>` : '<div class="tal-empty">暂无待处理的试用期评估。</div>'}
      ${done.length ? `<div class="card-head" style="margin-top:10px"><div><h2 class="card-title" style="font-size:13px">已完成 ${done.length} 条</h2></div></div>` : ''}
    </div>`;
  }

  function probationActions(r) {
    const meRole = role();
    if (r.status === '待自评' && meRole === 'EMPLOYEE') return `<button class="btn sm primary" data-tact="self" data-emp="${r.employeeId}" data-stage="${r.stage}">填写自评</button>`;
    if (r.status === '待自评' && isHr()) return `<button class="btn sm" data-tact="self" data-emp="${r.employeeId}" data-stage="${r.stage}">代填自评</button>`;
    if (r.status === '待上级') return `<button class="btn sm primary" data-tact="manager" data-emp="${r.employeeId}" data-stage="${r.stage}">上级评价</button>`;
    if (r.status === '待HR' && isHr()) return `<button class="btn sm primary" data-tact="decide" data-emp="${r.employeeId}">转正决策</button>`;
    return '<span class="faint">—</span>';
  }

  function contractsTab() {
    if (role() === 'EMPLOYEE') {
      return `<div class="card"><div class="card-head"><div><h2 class="card-title">我的合同</h2><p class="card-sub">仅展示本人合同</p></div></div>
        ${S.myContracts.length ? `<table class="table"><thead><tr><th>合同编号</th><th>类型</th><th>期限</th><th>状态</th></tr></thead><tbody>
          ${S.myContracts.map((c) => `<tr><td class="num">${esc(c.contractNo)}</td><td>${esc(c.type)}</td><td>${esc(c.startDate)} → ${esc(c.endDate || '—')}</td><td>${pill(c.status)}</td></tr>`).join('')}
        </tbody></table>` : '<div class="tal-empty">暂无合同记录</div>'}</div>`;
    }
    const list = S.tasks.filter((t) => t.type === 'contract');
    return `<div class="card">
      <div class="card-head"><div><p class="eyebrow">Contract tasks</p><h2 class="card-title">合同到期任务</h2><p class="card-sub">到期前 30 / 15 / 7 天各生成一条待办，幂等去重</p></div>
      <div style="display:flex;gap:8px">${isHr() ? '<button class="btn primary sm" data-tact="batch-contracts">批量签署</button>' : ''}<button class="btn sm" data-tact="renew-help">${UI.icon('refresh')}刷新</button></div></div>
      ${list.length ? `<table class="table"><thead><tr><th>任务</th><th>到期日</th><th>负责人</th><th>状态</th><th></th></tr></thead><tbody>
        ${list.map((t) => `<tr class="${t.overdue ? 'is-overdue' : ''}">
          <td>${esc(t.title)}<span class="sub">#${t.id} · ${esc(t.type)}</span></td>
          <td class="num">${esc(t.dueDate || '—')}</td>
          <td>${esc(t.assigneeRole || '—')}</td>
          <td>${pill(t.status)}</td>
          <td>${t.status === '待处理' ? `<button class="btn sm" data-tact="renew" data-id="${t.refId}">续签</button>` : ''}${t.refId ? ` <button class="btn sm" data-tact="view-contract" data-id="${t.refId}">查看</button>` : ''}</td>
        </tr>`).join('')}
      </tbody></table>` : '<div class="tal-empty">暂无合同到期任务。新增合同时会根据到期日自动生成。</div>'}
      <div class="tal-note" style="margin-top:14px">合同正文由模板 + 员工字段渲染，确认后可在浏览器直接打印 / 另存 PDF；系统不引入第三方 PDF 依赖。</div>
    </div>`;
  }

  function templatesTab() {
    return `<div class="tpl-grid">
      ${S.templates.map((t) => `<div class="tpl-card">
        <div style="display:flex;align-items:center;gap:8px"><h3>${esc(t.name)}</h3><span class="grow"></span>${pill(t.status || '生效中')}</div>
        <p>${esc(t.type)} · 更新于 ${esc(dateText(t.updatedAt))}</p>
        <div class="mono">占位符：${(t.fields || []).join('、') || '—'}</div>
        <div class="tpl-actions"><button class="btn sm" data-tact="tpl-edit" data-id="${t.id}">编辑</button><button class="btn sm" data-tact="tpl-new">新建模板</button></div>
      </div>`).join('')}
    </div>`;
  }

  function openChecklist(id) {
    const o = S.onbs.find((x) => x.id === Number(id));
    if (!o) return;
    const ck = Array.isArray(o.checklist) ? o.checklist : [];
    UI.openDrawer({
      eyebrow: 'Onboarding checklist',
      title: o.name + ' · 入职清单',
      sub: o.position + ' · 计划 ' + (o.plannedDate || '—'),
      body: `<div class="checklist">${ck.map((x) => `<label class="check-item${x.done ? ' is-done' : ''}"><input type="checkbox" data-tcheck="${o.id}" data-key="${esc(x.key)}"${x.done ? ' checked' : ''}><span>${esc(x.label || x.key)}</span></label>`).join('')}</div>`,
      foot: `<button class="btn" data-close="drawer">关闭</button><div class="grow"></div>${o.status === '待入职' ? `<button class="btn primary" data-tact="onboard" data-id="${o.id}">办理入职</button>` : ''}`
    });
  }

  function openOnboardConfirm(id) {
    const o = S.onbs.find((x) => x.id === Number(id));
    if (!o) return;
    openForm({
      title: '办理入职 · ' + o.name,
      sub: '将建立员工档案（试用）、生成合同与 30/60/90 评估',
      submit: '确认入职',
      fields: [
        field('入职日期', 'hireDate', { type: 'date', value: TODAY, required: true }),
        field('入职部门', 'deptId', { options: DB.depts.map((d) => ({ value: d.id, label: d.name })), value: o.deptId || DB.depts[0].id }),
        field('说明', 'note', { textarea: true, span2: true, placeholder: '入职材料、背调等（选填）' })
      ].join(''),
      onSubmit: (d) => api('recruitment/onboardings/' + id + '/onboard', { method: 'POST', body: d }).then((r) => toast('已入职，员工编号已生成' + (r.employeeId ? '（#' + r.employeeId + '）' : '')))
    });
  }

  function openSelfReview(empId, stage) {
    openForm({
      title: '试用期自评 · 第 ' + stage + ' 天',
      submit: '提交自评',
      fields: [field('自评总结', 'selfSummary', { textarea: true, span2: true, rows: 6, placeholder: '目标完成情况、成长与需要的支持…' })].join(''),
      onSubmit: (d) => api('probation/' + empId + '/reviews', { method: 'POST', body: { stage, selfSummary: d.selfSummary } }).then(() => toast('自评已提交'))
    });
  }

  function openManagerReview(empId, stage) {
    openForm({
      title: '上级评价 · 第 ' + stage + ' 天',
      submit: '提交评价',
      fields: [
        field('评价', 'managerSummary', { textarea: true, span2: true, rows: 5 }),
        field('评分', 'score', { type: 'number', value: 4, step: '0.5' }),
        field('建议', 'recommendation', { options: [{ value: '通过', label: '通过，建议转正' }, { value: '延长', label: '延长试用' }, { value: '不通过', label: '不通过' }] })
      ].join(''),
      onSubmit: (d) => api('probation/' + empId + '/reviews', { method: 'POST', body: { stage, managerSummary: d.managerSummary, score: d.score, recommendation: d.recommendation } }).then(() => toast('评价已提交'))
    });
  }

  function openDecision(empId) {
    openForm({
      title: '转正决策',
      sub: '通过后员工状态变为「在职」，并写入异动记录',
      submit: '提交决策',
      fields: [
        field('结论', 'recommendation', { options: [{ value: '通过', label: '通过，转为正式员工' }, { value: '延长', label: '延长试用期' }, { value: '不通过', label: '不通过' }] }),
        field('评语', 'comment', { textarea: true, span2: true })
      ].join(''),
      onSubmit: (d) => api('probation/' + empId + '/decision', { method: 'POST', body: d }).then(() => toast('决策已提交'))
    });
  }

  function openBatchContracts() {
    const next = new Date(TODAY); next.setFullYear(next.getFullYear() + 3);
    const tpls = (S.templates || []).map((t) => ({ value: t.id, label: t.name + '（' + t.type + '）' }));
    openForm({
      title: '批量签署合同',
      sub: '按部门为在职/试用且无生效合同的员工批量生成合同；已有生效合同的员工会自动跳过',
      submit: '批量签署',
      fields: [
        field('签署部门', 'deptId', {
          required: true,
          options: DB.depts.map((d) => ({ value: d.id, label: d.name }))
        }),
        field('合同模板', 'templateId', { options: tpls, required: true }),
        field('合同类型', 'type', { options: ['固定期限', '无固定期限', '实习协议', '劳务协议'].map((x) => ({ value: x, label: x })), value: '固定期限' }),
        field('起始日期', 'startDate', { type: 'date', value: TODAY, required: true }),
        field('到期日期', 'endDate', { type: 'date', value: next.toISOString().slice(0, 10), required: true }),
        field('说明', 'note', { span2: true, hint: '单次最多 100 人；已有生效合同的员工不会重复签署。', placeholder: '如：2026 年统一劳动合同签署' })
      ].join(''),
      onSubmit: (d) => api('contracts/batch', { method: 'POST', body: d }).then((r) => {
        const skip = (r.skipped || []).length;
        toast(`已签署 ${r.count || 0} 份` + (skip ? `，跳过 ${skip} 人（已有生效合同）` : ''));
      })
    });
  }

  async function openRecReport() {
    const d = await api('recruitment/report');
    const s = d.summary || {};
    const rows = (d.rows || [])
      .map(
        (r) => `<tr>
          <td>${esc(r.title)}<span class="sub">${esc(r.reqNo || '')} · ${esc(r.deptName || '—')}</span></td>
          <td class="num">${r.headcount}</td>
          <td class="num">${r.candidates}</td>
          <td class="num">${r.interviews}</td>
          <td class="num">${r.offers}</td>
          <td class="num">${r.accepted}</td>
          <td class="num">${r.hired}</td>
          <td class="num">${r.hireRate}%</td>
          <td class="num">${r.avgDays == null ? '—' : r.avgDays + ' 天'}</td>
        </tr>`
      )
      .join('');
    UI.openModal({
      title: '招聘报表',
      sub: '按需求统计候选人转化与到岗周期，数据实时汇总',
      wide: true,
      body: `<div class="tal-stats">
          ${stat({ label: '在招需求', value: s.openRequisitions || 0, unit: '个', icon: 'briefcase' })}
          ${stat({ label: '候选人', value: s.candidates || 0, unit: '人', icon: 'users' })}
          ${stat({ label: '面试', value: s.interviews || 0, unit: '场', icon: 'calendar' })}
          ${stat({ label: 'Offer', value: s.offers || 0, unit: '个', icon: 'file' })}
          ${stat({ label: '入职', value: s.hired || 0, unit: '人', icon: 'users' })}
          ${stat({ label: '面试→Offer', value: s.offerRate || 0, unit: '%', icon: 'chart' })}
        </div>
        <table class="table">
          <thead><tr><th>需求</th><th>编制</th><th>候选</th><th>面试</th><th>Offer</th><th>接受</th><th>入职</th><th>到岗率</th><th>平均周期</th></tr></thead>
          <tbody>${rows || '<tr><td colspan="9" class="tal-empty">暂无招聘数据</td></tr>'}</tbody>
        </table>`,
      foot: `<button class="btn" data-tact="close-report">关闭</button>`
    });
  }

  async function openPool(q) {
    let list = [];
    try {
      list = (await api('talent-pool' + (q ? '?q=' + encodeURIComponent(q) : ''))).list || [];
    } catch (e) {
      toast(e.message, 'bad');
      return;
    }
    const rows = list.map((p) => `<tr>
      <td><strong>${esc(p.name)}</strong><span class="sub">${esc(p.phone)}</span></td>
      <td>${esc(p.position || '—')}<span class="sub">${esc(p.currentCompany || '')}${p.expYears ? ' · ' + p.expYears + ' 年' : ''}</span></td>
      <td class="num">${p.expectedSalary == null ? '—' : money(p.expectedSalary)}</td>
      <td>${esc(p.source || '—')}<span class="sub">${esc(p.skills || '')}</span></td>
      <td>${pill(p.status)}</td>
      <td>${isHr() ? `<button class="btn sm" data-tact="pool-invite" data-id="${p.id}"${S.reqId ? '' : ' disabled'}>推荐到当前需求</button>` : ''}</td>
    </tr>`).join('');
    UI.openModal({
      title: '人才库',
      sub: '沉淀未入职/历史候选人，可按岗位与技能检索，一键推荐到当前招聘需求',
      wide: true,
      body: `<div style="display:flex;gap:8px;margin-bottom:12px">
        <input class="inp" id="pool-q" placeholder="搜索姓名 / 手机 / 岗位 / 技能" value="${esc(q || '')}" style="flex:1">
        <button class="btn" data-tact="pool-search">搜索</button>
        <button class="btn primary" data-tact="pool-new">${UI.icon('plus')}新增人才</button>
      </div>
      ${rows ? `<table class="table"><thead><tr><th>姓名</th><th>意向岗位</th><th>期望薪资</th><th>来源 / 技能</th><th>状态</th><th></th></tr></thead><tbody>${rows}</tbody></table>` : '<div class="tal-empty">人才库为空，先把历史候选人沉淀进来。</div>'}
      <p class="form-hint" style="margin-top:10px">${S.reqId ? '推荐目标：当前选中的招聘需求' : '请先在招聘页选择一个需求，再点击「推荐到当前需求」'}</p>`,
      foot: `<button class="btn" data-close="modal">关闭</button>`
    });
  }

  function openPoolNew() {
    openForm({
      title: '新增人才',
      sub: '录入候选人信息，后续可一键推荐到招聘需求',
      submit: '保存到人才库',
      fields: [
        field('姓名', 'name', { required: true }),
        field('手机号', 'phone', { required: true }),
        field('意向岗位', 'position', { placeholder: '如：前端工程师' }),
        field('工作年限', 'expYears', { type: 'number', value: 3 }),
        field('当前公司', 'currentCompany'),
        field('期望薪资', 'expectedSalary', { type: 'number' }),
        field('来源', 'source', { placeholder: '内推 / 猎头 / 官网' }),
        field('技能标签', 'skills', { span2: true, placeholder: 'Vue、TypeScript、可视化' }),
        field('备注', 'note', { textarea: true, span2: true })
      ].join(''),
      onSubmit: (d) => api('talent-pool', { method: 'POST', body: d }).then(() => toast('已加入人才库'))
    });
  }

  async function invitePool(id) {
    if (!S.reqId) return toast('请先选择招聘需求', 'bad');
    try {
      await api('talent-pool/' + id + '/invite', { method: 'POST', body: { reqId: S.reqId } });
      toast('已推荐到当前需求，候选人进入「新简历」');
      UI.closeModal();
      await refresh();
      APP.render();
    } catch (e) {
      toast(e.message, 'bad');
    }
  }

  function openRenew(contractId) {
    const next = new Date(TODAY); next.setFullYear(next.getFullYear() + 3);
    openForm({
      title: '续签合同',
      submit: '生成新合同',
      fields: [
        field('新合同起始', 'startDate', { type: 'date', value: TODAY, required: true }),
        field('新合同到期', 'endDate', { type: 'date', value: next.toISOString().slice(0, 10), required: true }),
        field('合同类型', 'type', { options: [{ value: '固定期限', label: '固定期限' }, { value: '无固定期限', label: '无固定期限' }, { value: '实习协议', label: '实习协议' }, { value: '劳务协议', label: '劳务协议' }] }),
        field('合同编号', 'contractNo', { placeholder: '留空自动生成 -R 编号' })
      ].join(''),
      onSubmit: (d) => api('contracts/' + contractId + '/renew', { method: 'POST', body: d }).then(() => toast('续签完成，旧合同标记为已续签'))
    });
  }

  function openTemplateEditor(id) {
    const t = S.templates.find((x) => x.id === Number(id)) || { name: '', type: '固定期限', body: '', status: '生效中' };
    openForm({
      title: id ? '编辑合同模板' : '新建合同模板',
      sub: '占位符格式 {{employeeName}}、{{contractNo}}，保存后自动提取字段',
      submit: '保存模板',
      fields: [
        field('模板名称', 'name', { required: true, value: t.name }),
        field('合同类型', 'type', { options: ['固定期限', '无固定期限', '实习协议', '劳务协议'].map((x) => ({ value: x, label: x })), value: t.type }),
        field('正文', 'body', { textarea: true, span2: true, rows: 10, value: t.body, required: true })
      ].join(''),
      onSubmit: (d) => api('contracts/templates' + (id ? '/' + id : ''), { method: id ? 'PATCH' : 'POST', body: d }).then(() => toast('模板已保存'))
    });
  }

  async function viewContract(contractId) {
    try {
      const r = await api('contracts/' + contractId + '/document');
      UI.openModal({
        title: '合同预览',
        wide: true,
        body: `<div class="doc-preview">${r.html || r.renderedBody || '<p>暂无正文</p>'}</div>`,
        foot: `<button class="btn" data-close="modal">关闭</button><div class="grow"></div><button class="btn" data-tact="print">${UI.icon('download')}打印 / 另存 PDF</button>`
      });
      S.printHtml = r.html || r.renderedBody || '';
    } catch (e) { toast(e.message, 'bad'); }
  }

  function printContract() {
    const w = window.open('', '_blank', 'width=820,height=900');
    if (!w) return toast('浏览器拦截了新窗口', 'bad');
    w.document.write('<!doctype html><html><head><meta charset="utf-8"><title>合同</title><style>body{font:14px/1.9 "Microsoft YaHei",sans-serif;padding:48px;color:#222}h1{text-align:center;font-size:20px}</style></head><body>' + (S.printHtml || '') + '</body></html>');
    w.document.close();
    w.focus();
    setTimeout(() => w.print(), 300);
  }

  /* ------------------------------------------------------------
     事件
     ------------------------------------------------------------ */

  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-tact]');
    if (!el) return;
    const act = el.getAttribute('data-tact');
    const id = el.getAttribute('data-id');
    if (act === 'tab') {
      S.tab = el.getAttribute('data-tab');
      APP.render();
    } else if (act === 'req') {
      S.reqId = Number(id);
      S.stage = null;
      S.recLoaded = false;
      loadRec().then(() => APP.render());
    } else if (act === 'reload') {
      S.recLoaded = false; S.onbLoaded = false; S.stage = null;
      refresh().then(() => APP.render());
    } else if (act === 'stage-view') {
      S.stage = el.getAttribute('data-stage');
      APP.render();
    } else if (act === 'back-board') {
      S.stage = null;
      APP.render();
    } else if (act === 'new-req') openReqModal();
    else if (act === 'new-cand') openCandModal(Number(el.getAttribute('data-req')));
    else if (act === 'cand') openCandidate(id);
    else if (act === 'stage') moveStage(Number(id), el.getAttribute('data-stage'));
    else if (act === 'reject') moveStage(Number(id), '已淘汰');
    else if (act === 'interview') openInterviewModal(Number(id));
    else if (act === 'interview-result') openInterviewResult(Number(id));
    else if (act === 'offer') openOfferModal(Number(id));
    else if (act === 'offer-act') offerAct(Number(id), el.getAttribute('data-op'));
    else if (act === 'checklist') openChecklist(id);
    else if (act === 'onboard') openOnboardConfirm(id);
    else if (act === 'self') openSelfReview(Number(el.getAttribute('data-emp')), Number(el.getAttribute('data-stage')));
    else if (act === 'manager') openManagerReview(Number(el.getAttribute('data-emp')), Number(el.getAttribute('data-stage')));
    else if (act === 'decide') openDecision(Number(el.getAttribute('data-emp')));
    else if (act === 'renew') openRenew(Number(id));
    else if (act === 'view-contract') viewContract(Number(id));
    else if (act === 'tpl-edit') openTemplateEditor(Number(id));
    else if (act === 'tpl-new') openTemplateEditor(null);
    else if (act === 'print') printContract();
    else if (act === 'renew-help') { S.onbLoaded = false; loadOnb().then(() => APP.render()); }
    else if (act === 'batch-contracts') openBatchContracts();
    else if (act === 'rec-report') openRecReport();
    else if (act === 'close-report') UI.closeModal();
    else if (act === 'talent-pool') openPool();
    else if (act === 'pool-new') openPoolNew();
    else if (act === 'pool-search') openPool((document.getElementById('pool-q') || {}).value || '');
    else if (act === 'pool-invite') invitePool(Number(id));
    else if (act === 'form-submit') { e.preventDefault(); submitForm(); }
  });

  document.addEventListener('change', async (e) => {
    const box = e.target.closest('[data-tcheck]');
    if (!box) return;
    try {
      const r = await api('recruitment/onboardings/' + box.getAttribute('data-tcheck') + '/checklist', {
        method: 'POST',
        body: { key: box.getAttribute('data-key'), done: box.checked }
      });
      const row = S.onbs.find((x) => x.id === Number(box.getAttribute('data-tcheck')));
      if (row && r.item) row.checklist = r.item.checklist;
      box.closest('.check-item').classList.toggle('is-done', box.checked);
    } catch (err) {
      box.checked = !box.checked;
      toast(err.message, 'bad');
    }
  });

  function pageHead(actions) {
    const s = A();
    const rec = s.page === 'recruitment';
    return `<div class="page-head tal-page-head"><div class="page-head-main">
      <p class="eyebrow">${rec ? 'Talent acquisition' : 'People operations'}</p>
      <h1 class="page-title">${rec ? '招聘管理' : '入职与试用'}</h1>
      <p class="page-sub">${rec ? '需求 → 候选人 → 面试 → Offer → 入职，一条链路打通选人' : '待入职、试用期评估与合同到期任务，统一在一个待办中心闭环'}</p>
    </div><div class="page-actions">${actions || `<button class="btn" data-tact="reload">${UI.icon('refresh')}刷新</button>`}</div></div>`;
  }

  function mount() { /* 数据在 render 包装器中按需加载 */ }

  /* 包装 VIEWS.render：接管两个新页面 */
  if (window.VIEWS && typeof window.VIEWS.render === 'function') {
    const original = window.VIEWS.render;
    window.VIEWS.render = function (s) {
      if (s.page === 'recruitment') { ensureRec(); return recruitmentHTML(); }
      if (s.page === 'onboarding') { ensureOnb(); return onboardingHTML(); }
      return original(s);
    };
  }

  window.TALENT = { mount: mount, refresh: refresh, state: S };
})();