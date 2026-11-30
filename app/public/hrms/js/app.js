/* =========================================================
   app.js — 状态、路由、交互、登录、Tweaks、命令面板
   ========================================================= */
(function () {
  'use strict';

  const DB = window.DB;
  const U = window.UI;
  const { icon, av, esc, toast } = U;

  const saved = (() => { try { return JSON.parse(localStorage.getItem('hrms.prefs.v1') || '{}'); } catch (e) { return {}; } })();

  const state = {
    role: saved.role && DB.users[saved.role] ? saved.role : 'HR',
    page: 'dashboard',
    q: '', dept: 'all', status: 'all', pageNo: 1, empSel: [],
    tabAtt: 'record', tabLeave: 'pending', tabSalary: 'payroll', tabReport: 'people', tabSettings: 'users',
    noticeTab: 'all',
    attDate: DB.today, attStatus: 'all', attMonth: '2026-11', salaryMonth: '2026-11',
    orgDept: 3, calDay: DB.today,
    entered: false
  };
  window.APPST = state;

  /* 登录会话（由 /api/auth/me 提供）；演示数据仍来自 DB，仅把当前账号的身份写回演示档案 */
  let sessionUser = null;
  let abnormalCtx = null;

  const me = () => DB.byId(DB.users[state.role].empId);
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => Array.from(document.querySelectorAll(s));

  /* ---------------- prefs ---------------- */
  function setCollapsed(collapsed, persist) {
    const app = $('.app');
    if (!app) return;
    app.classList.toggle('is-collapsed', !!collapsed);
    const btn = $('#btn-collapse');
    if (btn) {
      btn.title = collapsed ? '展开侧边栏' : '收起侧边栏';
      btn.setAttribute('aria-label', btn.title);
      btn.setAttribute('aria-expanded', String(!collapsed));
      const use = btn.querySelector('use');
      if (use) use.setAttribute('href', collapsed ? '#i-chev-right' : '#i-chev-left');
    }
    if (persist) savePrefs({ collapsed: !!collapsed });
  }
  function applyPrefs() {
    const html = document.documentElement;
    html.dataset.accent = saved.accent || 'jade';
    html.dataset.density = saved.density || 'standard';
    html.dataset.sidebar = saved.sidebar || 'dark';
    html.dataset.motion = saved.motion === false ? 'off' : 'on';
    $$('.sw').forEach((b) => b.classList.toggle('is-on', b.dataset.accent === html.dataset.accent));
    $$('#tw-density button').forEach((b) => b.classList.toggle('is-on', b.dataset.val === html.dataset.density));
    $$('#tw-sidebar button').forEach((b) => b.classList.toggle('is-on', b.dataset.val === html.dataset.sidebar));
    const tm = $('#tw-motion');
    if (tm) tm.checked = html.dataset.motion !== 'off';
    setCollapsed(saved.collapsed === true, false);
  }
  function savePrefs(patch) {
    Object.assign(saved, patch);
    try { localStorage.setItem('hrms.prefs.v1', JSON.stringify(saved)); } catch (e) { /* noop */ }
    applyPrefs();
  }

  /* ---------------- shell ---------------- */
  function renderNav() {
    const nav = DB.navFor(state.role);
    const pending = window.VIEWS.pendingFor(state.role).length;
    const html = nav.map((g) => `<div class="nav-group">
        <p class="nav-label">${g.group}</p>
        ${g.items.map((it) => {
          const badge = it.key === 'leave' ? pending : it.badge;
          return `<button class="nav-item ${state.page === it.key ? 'is-active' : ''}" data-act="goto" data-val="${it.key}" title="${it.label}" aria-label="${it.label}">
            ${icon(it.icon)}<span>${it.label}</span>${badge ? `<em class="nav-badge">${badge}</em>` : ''}
          </button>`;
        }).join('')}
      </div>`).join('');
    $('#nav').innerHTML = html;
  }

  /* 总经理端的面包屑与人事/运维不同 */
  const GM_META = {
    dashboard: { parent: '经营', title: '经营驾驶舱' },
    org: { parent: '组织与人才', title: '组织与人才' },
    'gm-approvals': { parent: '决策', title: '审批决策' },
    reports: { parent: '洞察', title: '经济报告' },
    notices: { parent: '公告', title: '公告管理' }
  };

  function renderShell() {
    const m = me();
    const name = sessionUser && sessionUser.name ? sessionUser.name : m.name;
    const roleInfo = DB.roles[state.role];
    $('#side-name').textContent = name;
    $('#side-role').textContent = `${roleInfo.label} · ${roleInfo.scope}`;
    $('#side-avatar').textContent = name.slice(0, 1);
    $('#side-avatar').style.setProperty('--av', 'rgba(224,174,106,.16)');
    $('#top-name').textContent = name;
    $('#top-role').textContent = roleInfo.label;
    $('#top-avatar').textContent = name.slice(0, 1);
    $('#top-date').textContent = DB.todayLabel;
    $('#ai-scope').textContent = `以 ${name} 的身份执行 · 权限 ${roleInfo.scope}`;
    const roleNow = $('#tw-role-now');
    if (roleNow) roleNow.textContent = `${name} · ${roleInfo.label} · ${roleInfo.scope}`;
  }

  function render() {
    const meta = (state.role === 'GM' && GM_META[state.page]) || DB.PAGE_META[state.page] || DB.PAGE_META.dashboard;
    $('#crumb-parent').textContent = meta.parent;
    $('#crumb-current').textContent = meta.title;
    renderNav();
    renderShell();
    const view = $('#view');
    view.innerHTML = window.VIEWS.render(state);
    view.scrollTop = 0;
    if (window.AI) window.AI.setRole(state.role);
    if (window.TALENT && typeof window.TALENT.mount === 'function') window.TALENT.mount(state);
    if (window.PEOPLE && typeof window.PEOPLE.mount === 'function') window.PEOPLE.mount(state);
  }

  function go(page) {
    state.page = page;
    state.pageNo = 1;
    state.q = '';
    $('.app').classList.remove('is-nav-open');
    render();
    /* 进入请假页时拉一次最新数据，避免员工刚提交的申请看不到 */
    if (page === 'leave') {
      let sync = null;
      if (state.role === 'MANAGER' && window.MGR && MGR.available) sync = MGR.refresh();
      else if ((state.role === 'HR' || state.role === 'ADMIN') && window.HR && HR.available) sync = HR.refresh();
      if (sync) Promise.resolve(sync).then(() => render()).catch(() => {});
    }
    /* 总经理回到驾驶舱时，把年度口径复位到当前年，避免沿用报表页选的年份 */
    if (page === 'dashboard' && state.role === 'GM' && window.GM && GM.available && GM.finance) {
      const curYear = Number(String(DB.today).slice(0, 4));
      if (Number(GM.finance.year) !== curYear) {
        Promise.resolve(GM.setYear(curYear)).then(() => render()).catch(() => {});
      }
    }
  }

  function ensurePage() {
    const allowed = DB.navFor(state.role).some((g) => g.items.some((it) => it.key === state.page));
    if (!allowed) { state.page = 'dashboard'; state.pageNo = 1; }
  }

  /* ---------------- drawer / modal builders ---------------- */
  async function openEmployee(id, tab) {
    const e = DB.byId(Number(id));
    if (!e) return;
    if (HR.available && e.realId && !e.detail) {
      try {
        e.detail = await HR.detail(e.realId);
      } catch (err) {
        e.detail = null;
      }
    }
    const canFullEdit = state.role === 'HR' || state.role === 'ADMIN';
    const isSelfEmployee = e.id === me().id && !canFullEdit;
    const foot = isSelfEmployee
      ? `<button class="btn" data-close="drawer">关闭</button><div class="grow"></div>
        <button class="btn primary" data-act="edit-employee" data-id="${e.id}">${icon('edit')}编辑个人信息</button>`
      : canFullEdit
        ? `<button class="btn" data-close="drawer">关闭</button><div class="grow"></div>
        <button class="btn" data-act="transfer-employee" data-id="${e.id}">${icon('refresh')}发起调岗</button>
        <button class="btn primary" data-act="edit-employee" data-id="${e.id}">${icon('edit')}编辑档案</button>`
        : `<button class="btn" data-close="drawer">关闭</button><div class="grow"></div>`;
    U.openDrawer({
      eyebrow: 'Employee file / 员工档案',
      title: `${e.name}`,
      sub: `${e.dept} · ${e.position} · ${e.empNo}`,
      actions: window.VIEWS.empDrawerActions(e),
      body: window.VIEWS.empDrawerBody(e, tab || 'basic'),
      foot
    });
  }

  function openLeave(id) {
    const l = DB.leaves.find((x) => x.id === id);
    if (!l) return;
    const e = DB.byId(l.empId);
    U.openDrawer({
      eyebrow: 'Leave request / 请假单',
      title: l.id,
      sub: `${e.name} · ${DB.leaveType(l.type).label} ${l.days} 天`,
      body: window.VIEWS.leaveDetailBody(l),
      foot: `<button class="btn" data-close="drawer">关闭</button><div class="grow"></div>
        <button class="btn" data-act="toast" data-msg="已复制审批链接">${icon('file')}复制链接</button>`
    });
  }

  function openPayslip(empId, month) {
    const e = DB.byId(Number(empId));
    U.openDrawer({
      eyebrow: 'Payslip / 工资条',
      title: `${e.name} · ${month.replace('-', ' 年 ')} 月`,
      sub: `${e.dept} · ${e.position} · ${e.empNo}`,
      body: window.VIEWS.payslipBody(e, month),
      foot: `<button class="btn" data-close="drawer">关闭</button><div class="grow"></div>
        <button class="btn" data-act="payslip-pdf" data-id="${e.id}" data-month="${month}">${icon('download')}下载 PDF</button>
        <button class="btn primary" data-act="payslip-email" data-id="${e.id}" data-month="${month}">${icon('mail')}发送邮件</button>`
    });
  }

  function printThemeStyle(extra) {
    const cs = getComputedStyle(document.documentElement);
    const v = (n, fb) => (cs.getPropertyValue(n).trim() || fb);
    return `<style>
      :root{
        --accent:${v('--accent', '#0c6e5c')}; --accent-deep:${v('--accent-deep', '#084d40')};
        --accent-tint:${v('--accent-tint', '#e6f1ee')}; --accent-line:${v('--accent-line', '#c4ddd6')};
        --ink:${v('--ink', '#0f1613')}; --ok:${v('--ok', '#2f7d5c')}; --warn:${v('--warn', '#b07a1e')};
        --bad:${v('--bad', '#a54434')}; --text:${v('--text', '#16201b')}; --muted:${v('--muted', '#5b645f')};
        --paper:#fff; --paper-2:#faf8f2; --surface:#fff; color-scheme:light;
      }
      *{ -webkit-print-color-adjust:exact !important; print-color-adjust:exact !important; }
      @page{ size:A4; margin:12mm; }
      body{ background:#fff !important; color:#16201b; }
      ${extra || ''}
    </style>`;
  }

  function printPayslip(empId, month) {
    const e = DB.byId(Number(empId));
    const w = window.open('', '_blank', 'width=860,height=1000');
    if (!w) { toast('请允许浏览器弹出窗口后再下载 PDF', 'bad'); return; }
    w.document.write(`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
      <title>${e.name} · ${month} 工资条</title>
      <link rel="stylesheet" href="/hrms/css/base.css"><link rel="stylesheet" href="/hrms/css/views.css">
      ${printThemeStyle('body{padding:26px;} .payslip{box-shadow:none;border:1px solid #e3ded2;} .drawer-note{margin-top:14px}')}
      </head><body>${window.VIEWS.payslipBody(e, month)}</body></html>`);
    w.document.close();
    w.focus();
    setTimeout(() => w.print(), 500);
  }

  function printEmployee(empId) {
    const e = DB.byId(Number(empId));
    if (!e) { toast('未找到员工档案', 'bad'); return; }
    const w = window.open('', '_blank', 'width=900,height=1020');
    if (!w) { toast('请允许浏览器弹出窗口后再导出档案', 'bad'); return; }
    w.document.write(`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
      <title>${e.name} · ${e.empNo} 员工档案</title>
      <link rel="stylesheet" href="/hrms/css/base.css"><link rel="stylesheet" href="/hrms/css/views.css">
      ${printThemeStyle('body{padding:26px;max-width:860px;margin:0 auto;} .tabs{display:none}.drawer-content{padding:0}.def-grid{gap:10px 18px}')}
      </head><body>${window.VIEWS.empDrawerBody(e, 'basic')}</body></html>`);
    w.document.close();
    w.focus();
    setTimeout(() => w.print(), 500);
  }

  function printOrg() {
    const node = document.querySelector('.org-chart-card') || document.querySelector('.org-layout');
    if (!node) { toast('组织图尚未加载', 'bad'); return; }
    const w = window.open('', '_blank', 'width=1200,height=900');
    if (!w) { toast('请允许浏览器弹出窗口后再导出组织图', 'bad'); return; }
    w.document.write(`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
      <title>智汇科技 · 组织架构图</title>
      <link rel="stylesheet" href="/hrms/css/base.css"><link rel="stylesheet" href="/hrms/css/views.css">
      ${printThemeStyle('body{padding:24px;} .card-head .btn,.org-side{display:none} .org-layout{grid-template-columns:1fr}')}
      </head><body>${node.outerHTML}</body></html>`);
    w.document.close();
    w.focus();
    setTimeout(() => w.print(), 600);
  }

  function emailPayslip(empId, month) {
    const demo = DB.byId(Number(empId));
    const name = demo ? demo.name : '员工';
    const def = demo && demo.email && !/@zhihui\.com$/i.test(demo.email) ? demo.email : '';
    UI.openModal({
      title: '发送工资条摘要',
      sub: `${name} · ${month} · 邮件只含应发/代扣/实发，不含银行卡号`,
      body: `<form id="payslip-mail-form" class="form-grid" novalidate>
        <label class="field span-2"><span>收件邮箱</span>
          <input class="inp" type="email" name="to" value="${def}" placeholder="name@example.com" autocomplete="email">
          <small class="form-hint">演示账号登记的 @zhihui.com 邮箱不可用，请填写真实地址。</small>
        </label>
      </form>`,
      foot: `<button class="btn" data-act="close-modal">取消</button>
        <button class="btn primary" data-act="submit-payslip-mail" data-id="${empId}" data-month="${month}">${icon('send')}发送</button>`
    });
  }

  async function submitPayslipMail(empId, month) {
    const form = document.getElementById('payslip-mail-form');
    const to = form ? form.querySelector('[name="to"]').value.trim() : '';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) { toast('请填写有效的收件邮箱', 'bad'); return; }
    const demo = DB.byId(Number(empId));
    const realId = (demo && demo.realId) || Number(empId);
    try {
      const res = await fetch('/api/payslip/email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ employeeId: realId, month, to })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error((data.error && data.error.message) || '发送失败');
      UI.closeModal();
      toast(`工资条摘要已发送至 ${data.to}`);
    } catch (err) {
      toast(err.message || '发送失败', 'bad');
    }
  }

  function modalNewEmployee() {
    const depthOf = (dept) => {
      let depth = 0;
      let cursor = dept;
      while (cursor && cursor.parentId) {
        cursor = DB.depts.find((d) => d.id === cursor.parentId);
        depth += 1;
        if (depth > 5) break;
      }
      return depth;
    };
    const deptOpts = DB.depts.map((d) => `<option value="${d.id}">${'　'.repeat(depthOf(d))}${d.name}</option>`).join('');
    U.openModal({
      title: '新增员工', sub: '带 * 为必填项 · 工号由人事系统自动生成',
      wide: true,
      body: `<form id="emp-form" class="form-grid">
          <label class="field"><span>姓名 <em>*</em></span><div class="inp"><input name="name" placeholder="请输入真实姓名" autocomplete="off"></div><p class="form-err">请输入姓名</p></label>
          <label class="field"><span>手机号 <em>*</em></span><div class="inp"><input name="phone" placeholder="11 位手机号" maxlength="11"></div><p class="form-hint">格式 1[3-9] 开头，共 11 位</p></label>
          <label class="field"><span>部门 <em>*</em></span><div class="inp select-wrap"><select name="dept">${deptOpts}</select></div></label>
          <label class="field"><span>岗位 <em>*</em></span><div class="inp"><input name="position" placeholder="如：前端工程师"></div></label>
          <label class="field"><span>入职日期 <em>*</em></span><div class="inp"><input name="hireDate" type="date" value="${DB.today}"></div></label>
          <label class="field"><span>职级</span><div class="inp select-wrap"><select name="level">${['P3', 'P4', 'P5', 'P6', 'P7', 'M3', 'M4'].map((l) => `<option>${l}</option>`).join('')}</select></div></label>
          <label class="field"><span>学历</span><div class="inp select-wrap"><select name="edu"><option>本科</option><option>硕士</option><option>大专</option></select></div></label>
          <label class="field"><span>企业邮箱</span><div class="inp"><input name="email" placeholder="name@zhihui.com"></div></label>
          <label class="field span-2"><span>备注</span><textarea class="ta" name="note" placeholder="入职来源、背调情况等（选填）"></textarea></label>
        </form>`,
      foot: `<span class="faint" style="font-size:11.5px">${icon('info')} 保存后仅建立员工档案；登录账号请在「账号管理」单独创建</span><div class="grow"></div>
        <button class="btn" data-close="modal">取消</button><button class="btn primary" data-act="save-employee">${icon('check')}保存并建档</button>`
    });
  }

  function modalEditEmployee(id) {
    const e = DB.byId(Number(id));
    const selfEmployee = state.role !== 'HR' && state.role !== 'ADMIN' && e.id === me().id;
    const em = e.emergency || {};

    if (selfEmployee) {
      U.openModal({
        title: '编辑个人信息', sub: `${e.empNo} · 部门、职级与员工状态由人事维护，员工不可自行修改`,
        body: `<form class="form-grid" id="edit-form">
            <label class="field"><span>姓名</span><div class="inp"><input value="${esc(e.name)}" readonly></div></label>
            <label class="field"><span>部门 / 岗位</span><div class="inp"><input value="${esc(e.dept + ' · ' + e.position)}" readonly></div></label>
            <label class="field"><span>手机号</span><div class="inp"><input name="phone" value="${esc(e.phone || '')}" maxlength="11" placeholder="11 位手机号"></div><p class="form-err">请填写正确的 11 位手机号</p></label>
            <label class="field"><span>邮箱</span><div class="inp"><input name="email" value="${esc(e.email || '')}" placeholder="you@company.com"></div><p class="form-err">邮箱格式不正确</p></label>
            <label class="field span-2"><span>居住地址</span><div class="inp"><input name="address" value="${esc(e.address || '')}" maxlength="120" placeholder="用于合同与紧急联络"></div></label>
            <label class="field"><span>紧急联系人</span><div class="inp"><input name="emergencyName" value="${esc(em.name || '')}" maxlength="20"></div></label>
            <label class="field"><span>与本人关系</span><div class="inp"><input name="emergencyRel" value="${esc(em.rel || '')}" maxlength="10" placeholder="如：父亲"></div></label>
            <label class="field span-2"><span>紧急联系人电话</span><div class="inp"><input name="emergencyPhone" value="${esc(em.phone || '')}" maxlength="11"></div><p class="form-err">请填写正确的 11 位手机号</p></label>
          </form>`,
        foot: `<button class="btn" data-close="modal">取消</button><div class="grow"></div><button class="btn primary" data-act="save-edit" data-id="${e.id}">${icon('check')}保存个人信息</button>`
      });
      return;
    }

    const deptOpts = DB.depts.map((d) => `<option value="${d.id}" ${d.id === e.deptId ? 'selected' : ''}>${d.name}</option>`).join('');
    U.openModal({
      title: `编辑档案 · ${e.name}`, sub: `${e.empNo} · 变更将记入操作日志`,
      body: `<form class="form-grid" id="edit-form">
          <label class="field"><span>姓名</span><div class="inp"><input name="name" value="${esc(e.name)}"></div></label>
          <label class="field"><span>手机号</span><div class="inp"><input name="phone" value="${esc(e.phone === '—' ? '' : e.phone)}"></div></label>
          <label class="field"><span>企业邮箱</span><div class="inp"><input name="email" value="${esc(e.email === '—' ? '' : e.email)}"></div></label>
          <label class="field"><span>部门</span><div class="inp select-wrap"><select name="dept">${deptOpts}</select></div></label>
          <label class="field"><span>岗位</span><div class="inp"><input name="position" value="${esc(e.position === '待定' ? '' : e.position)}"></div></label>
          <label class="field"><span>职级</span><div class="inp select-wrap"><select name="level">${['P3', 'P4', 'P5', 'P6', 'P7', 'P8', 'M3', 'M4', 'M5'].map((l) => `<option ${l === e.level ? 'selected' : ''}>${l}</option>`).join('')}</select></div></label>
          <label class="field"><span>员工状态</span><div class="inp select-wrap"><select name="status">${['在职', '试用', '待离职', '已离职'].map((s) => `<option ${s === e.status ? 'selected' : ''}>${s}</option>`).join('')}</select></div></label>
          <label class="field span-2"><span>变更原因</span><textarea class="ta" name="reason" placeholder="变更原因（建议填写，将记入异动历史）"></textarea></label>
        </form>`,
      foot: `<button class="btn" data-close="modal">取消</button><div class="grow"></div><button class="btn primary" data-act="save-edit" data-id="${e.id}">${icon('check')}保存变更</button>`
    });
  }

  function modalLeave() {
    const types = DB.leaveTypes.map((t) => `<option value="${t.key}">${t.label}</option>`).join('');
    const bal = DB.balanceOf(me().id);
    const leftOf = (k) => { const b = bal[k] || { total: 0, used: 0 }; return Math.max(0, b.total - b.used); };
    let start = DB.addDays(DB.today, 1);
    while (DB.isWeekend(start)) start = DB.addDays(start, 1);
    U.openModal({
      title: '发起请假申请', sub: '两级审批：部门经理 → 人事 · 提交后可在「我的请假」查看进度',
      body: `<form class="form-grid" id="leave-form">
          <label class="field"><span>请假类型 <em>*</em></span><div class="inp select-wrap"><select name="type">${types}</select></div></label>
          <label class="field"><span>时长说明</span><div class="inp"><input value="按工作日自动计算" readonly></div><p class="form-hint" id="leave-balance-hint">年假余额 ${leftOf('annual')} 天 · 最小单位 0.5 天</p></label>
          <label class="field"><span>开始日期 <em>*</em></span><div class="inp"><input name="start" type="date" value="${start}"></div></label>
          <label class="field"><span>结束日期 <em>*</em></span><div class="inp"><input name="end" type="date" value="${start}"></div></label>
          <label class="field span-2"><span>请假事由 <em>*</em></span><textarea class="ta" name="reason" placeholder="请说明请假原因与工作交接安排"></textarea><p class="form-err">请填写请假事由（至少 6 个字）</p></label>
          <label class="check span-2"><input type="checkbox" name="half"><span>仅请半天（开始与结束为同一天时有效）</span></label>
          <label class="check span-2"><input type="checkbox" name="handover" checked><span>已完成工作交接，并同步直属上级</span></label>
        </form>`,
      foot: `<span class="faint" style="font-size:11.5px">${icon('alert')} 提交后将占用对应假期额度</span><div class="grow"></div>
        <button class="btn" data-close="modal">取消</button><button class="btn primary" data-act="submit-leave">${icon('send')}提交申请</button>`
    });
    const form = $('#leave-form');
    if (!form) return;
    const sel = form.querySelector('[name="type"]');
    const hint = $('#leave-balance-hint');
    const sync = () => {
      const k = sel.value;
      const t = DB.leaveType(k);
      hint.textContent = `${t.label}余额 ${leftOf(k)} 天 · 最小单位 0.5 天`;
    };
    sel.addEventListener('change', sync);
  }

  function modalLeaveRules() {
    const bal = DB.balanceOf(me().id);
    const rows = DB.leaveTypes.map((t) => {
      const b = bal[t.key] || { total: 0, used: 0 };
      return `<tr><td class="td-main"><span class="dict-dot" style="background:${t.color}"></span>${t.label}</td>
        <td>${t.paid ? '带薪' : '不带薪'}</td>
        <td class="mono">${b.total} 天</td><td class="mono">${b.used} 天</td>
        <td><b class="num">${Math.max(0, b.total - b.used)} 天</b></td>
        <td class="faint">${t.key === 'sick' ? '2 天以上需上传就诊证明' : '按工作日计算，最小 0.5 天'}</td></tr>`;
    }).join('');
    U.openModal({
      title: '请假制度与余额', sub: '额度以人事核定的当年额度为准，审批通过后自动扣减',
      wide: true,
      body: `<div class="table-wrap"><table class="table">
          <thead><tr><th>假期类型</th><th>带薪</th><th>年度额度</th><th>已使用</th><th>剩余</th><th>规则</th></tr></thead>
          <tbody>${rows}</tbody></table></div>
        <div class="modal-summary">
          <div><span>审批流程</span><b>本人提交 → 部门经理一审 → 人事终审</b></div>
          <div><span>撤回规则</span><b>待部门经理/待人事阶段可撤回；已通过不可撤回</b></div>
          <div><span>额度占用</span><b>提交即预占，驳回或撤回后释放；跨年不结转</b></div>
          <div><span>证明材料</span><b>病假 ≥2 天、婚假、产假需在人事处补交证明</b></div>
        </div>`,
      foot: `<button class="btn" data-close="modal">知道了</button><button class="btn primary" data-act="new-leave">${icon('plus')}发起申请</button>`
    });
  }

  function csvCell(v) {
    const s = String(v == null ? '' : v);
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  function downloadCsv(filename, header, rows) {
    const text = [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n');
    const blob = new Blob(['\uFEFF' + text], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 0);
  }

  function syncEmpSelUI() {
    const table = document.querySelector('.emp-table');
    if (!table) return;
    const rows = Array.from(table.querySelectorAll('tbody tr[data-act="select-emp"]'));
    rows.forEach((tr) => {
      const on = state.empSel.includes(Number(tr.dataset.id));
      tr.classList.toggle('is-selected', on);
      const cb = tr.querySelector('input[type="checkbox"]');
      if (cb) cb.checked = on;
    });
    const head = document.querySelector('[data-act="select-all-emp"]');
    if (head) head.checked = rows.length > 0 && rows.every((tr) => state.empSel.includes(Number(tr.dataset.id)));

    const card = table.closest('.card');
    if (!card) return;
    let bar = card.querySelector('.bulk-bar');
    if (!state.empSel.length) { if (bar) bar.remove(); return; }
    if (!bar) {
      bar = document.createElement('div');
      bar.className = 'bulk-bar';
      card.insertBefore(bar, card.querySelector('.table-wrap'));
    }
    bar.innerHTML = `<span>已选 <b class="num">${state.empSel.length}</b> 人</span>
      <button class="btn sm" data-act="export-selected">${U.icon('download')}导出所选</button>
      <button class="btn ghost sm" data-act="clear-emp-sel">取消选择</button>`;
  }

  function toggleEmpSel(id) {
    const n = Number(id);
    const i = state.empSel.indexOf(n);
    if (i >= 0) state.empSel.splice(i, 1); else state.empSel.push(n);
    syncEmpSelUI();
  }

  function selectAllEmps() {
    const ids = Array.from(document.querySelectorAll('.emp-table tbody tr[data-act="select-emp"]')).map((tr) => Number(tr.dataset.id));
    if (!ids.length) return;
    const allOn = ids.every((id) => state.empSel.includes(id));
    if (allOn) state.empSel = state.empSel.filter((id) => !ids.includes(id));
    else ids.forEach((id) => { if (!state.empSel.includes(id)) state.empSel.push(id); });
    syncEmpSelUI();
  }

  function exportSelected() {
    const list = state.empSel.map((id) => DB.byId(id)).filter(Boolean);
    if (!list.length) return;
    downloadCsv(`员工名单-${state.empSel.length}人-${DB.today}.csv`,
      ['工号', '姓名', '部门', '岗位', '职级', '状态', '入职日期', '手机号', '邮箱'],
      list.map((e) => [e.empNo, e.name, e.dept, e.position, e.level, e.status, e.hireDate, e.phone, e.email]));
    toast(`已导出所选 ${list.length} 名员工`);
  }

  async function exportEmployees() {
    if (window.HR && HR.available && (state.role === 'HR' || state.role === 'ADMIN')) {
      try {
        const result = await HR.exportEmployees({});
        const blob = new Blob(['\uFEFF' + result.csv], { type: 'text/csv;charset=utf-8' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = result.filename;
        document.body.appendChild(a);
        a.click();
        setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 0);
        toast(`已导出 ${result.count} 名员工`);
      } catch (err) {
        toast(err.message || '导出失败', 'bad');
      }
      return;
    }
    const list = VIEWS.scopeEmps(state.role).slice().sort((a, b) => a.empNo.localeCompare(b.empNo));
    downloadCsv(`员工名单-${DB.today}.csv`,
      ['工号', '姓名', '部门', '岗位', '职级', '状态', '入职日期', '手机', '邮箱'],
      list.map((e) => [e.empNo, e.name, e.dept, e.position, e.level, e.status, e.hireDate, e.phone, e.email]));
    toast(`已导出 ${list.length} 名员工`);
  }

  function exportOrg() {
    if (!window.ORG || !ORG.available) { toast('组织数据未加载', 'bad'); return; }
    const deptName = (id) => (ORG.dept(id) || {}).name || '';
    downloadCsv(`组织架构-${DB.today}.csv`,
      ['部门', '上级部门', '负责人', '工号', '姓名', '岗位', '职级', '状态', '入职日期'],
      ORG.members.map((m) => {
        const d = ORG.dept(m.deptId) || {};
        return [d.name || m.deptName, d.parentId ? deptName(d.parentId) : '', d.managerName || '', m.empNo, m.name, m.position, m.level, m.status, m.hireDate];
      }));
    toast(`已导出 ${ORG.members.length} 条组织记录`);
  }

  function exportAttendance() {
    const [y, m] = DB.today.split('-').map(Number);
    const month = DB.today.slice(0, 7);
    const list = VIEWS.scopeEmps(state.role).slice().sort((a, b) => a.empNo.localeCompare(b.empNo));
    downloadCsv(`考勤月报-${month}.csv`,
      ['工号', '姓名', '部门', '应出勤', '正常', '迟到', '早退', '缺卡', '请假', '出勤率'],
      list.map((e) => {
        const s = DB.attendanceSummary(e.id, y, m);
        const actual = (s.normal || 0) + (s.late || 0) + (s.early || 0) + (s.missing || 0);
        return [e.empNo, e.name, e.dept, s.workdays, s.normal, s.late, s.early, s.missing, s.leave,
          (s.workdays ? Math.round(actual / s.workdays * 1000) / 10 : 0) + '%'];
      }));
    toast(`已导出 ${list.length} 人的考勤月报`);
  }

  function exportPayroll() {
    const month = state.salaryMonth || DB.today.slice(0, 7);
    const list = VIEWS.scopeEmps(state.role).slice().sort((a, b) => a.empNo.localeCompare(b.empNo));
    downloadCsv(`工资表-${month}.csv`,
      ['工号', '姓名', '部门', '基本工资', '岗位工资', '绩效', '补贴', '应发', '社保', '公积金', '个税', '实发', '状态'],
      list.map((e) => {
        const s = DB.salaryOf(e.id, month) || {};
        return [e.empNo, e.name, e.dept, s.base, s.post, s.perf, s.allowance, s.gross, s.social, s.fund, s.tax, s.net, s.status || '待核算'];
      }));
    toast(`已导出 ${list.length} 人的工资表`);
  }

  function reportData() {
    const month = DB.today.slice(0, 7);
    const list = VIEWS.scopeEmps(state.role);
    const byDept = new Map();
    list.forEach((e) => {
      const key = e.dept || '未分配';
      const row = byDept.get(key) || { n: 0, salary: 0 };
      row.n += 1;
      const s = DB.salaryOf(e.id, month) || {};
      row.salary += Number(s.net) || 0;
      byDept.set(key, row);
    });
    return {
      month,
      scope: DB.roles[state.role].scope,
      rows: Array.from(byDept.entries()).map(([dept, v]) => [dept, v.n, v.salary]),
      headcount: list.length
    };
  }

  function exportReport() {
    const { month, rows } = reportData();
    downloadCsv(`人员与成本报表-${month}.csv`, ['部门', '在职人数', '本月实发合计'], rows);
    toast(`已导出 ${rows.length} 个部门的报表`);
  }

  /* ---------------- 总经理端 ---------------- */
  async function refreshGm() {
    if (!window.GM) return;
    toast('正在刷新经营数据…');
    const ok = await GM.refresh();
    render();
    toast(ok ? '经营数据已更新' : (GM.error || '刷新失败，请稍后再试'), ok ? 'ok' : 'bad');
  }

  function exportGmReport() {
    if (!window.GM || !GM.available) return toast('经营数据尚未加载', 'bad');
    const o = GM.overview;
    const rep = GM.reports || {};
    const lines = [];
    lines.push(['总经理经营报表', o.month]);
    lines.push(['统计区间', `${o.month}-01 ~ ${o.today}`]);
    lines.push([]);
    lines.push(['指标', '数值']);
    lines.push(['在职人数', o.people.active]);
    lines.push(['编制人数', o.people.plan]);
    lines.push(['满编率', o.people.fillRate + '%']);
    lines.push(['应发合计', o.cost.gross]);
    lines.push(['公司承担', o.cost.employer]);
    lines.push(['预算', o.cost.budget]);
    lines.push(['预算执行率', o.cost.budgetRate + '%']);
    lines.push(['人均成本', o.cost.perCapita]);
    lines.push(['出勤率', o.attendance.rate + '%']);
    lines.push(['迟到人次', o.attendance.late]);
    lines.push(['缺卡人次', o.attendance.missing]);
    lines.push(['滚动 12 月离职率', o.turnover.rate + '%']);
    lines.push([]);
    lines.push(['部门', '在职', '编制', '满编率%', '人力成本', '人均成本']);
    for (const d of o.byDept) {
      lines.push([d.dept, d.headcount, d.plan, d.fillRate, d.gross, d.perCapita]);
    }
    lines.push([]);
    lines.push(['月份', '实际成本', '预算', '执行率%']);
    for (const t of o.trend) lines.push([t.month, t.employer, t.budget, t.rate]);
    const fin = GM.finance;
    if (fin && fin.summary) {
      const s = fin.summary;
      lines.push([]);
      lines.push([`经营收支（${fin.year} 年）`, '金额']);
      lines.push(['营业收入', s.revenue]);
      lines.push(['人力成本', s.laborCost]);
      lines.push(['其他支出', s.otherExpense]);
      lines.push(['总支出', s.expense]);
      lines.push(['盈亏', s.profit]);
      lines.push(['净利率%', s.margin]);
      lines.push(['结论', s.status]);
      lines.push(['盈利月数', s.profitableMonths]);
      lines.push(['亏损月数', s.lossMonths]);
      lines.push([]);
      lines.push(['月份', '营业收入', '人力成本', '其他支出', '总支出', '盈亏', '净利率%', '结论']);
      for (const m of fin.monthly) lines.push([m.month, m.revenue, m.laborCost, m.otherExpense, m.expense, m.profit, m.margin, m.status]);
      lines.push([]);
      lines.push(['年度', '营业收入', '总支出', '盈亏', '净利率%', '结论']);
      for (const y of fin.yearly) lines.push([y.year, y.revenue, y.expense, y.profit, y.margin, y.status]);
    }
    if (rep.structure) {
      lines.push([]);
      lines.push(['结构维度', '分组', '人数']);
      for (const x of rep.structure.byLevel || []) lines.push(['职级', x.label, x.count]);
      for (const x of rep.structure.byTenure || []) lines.push(['司龄', x.label, x.count]);
      for (const x of rep.structure.byEducation || []) lines.push(['学历', x.label, x.count]);
    }
    const csv = lines.map((row) => row.map((cell) => {
      const s = cell === undefined || cell === null ? '' : String(cell);
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    }).join(',')).join('\r\n');
    const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `经营报表-${o.month}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    toast('已导出经营报表 CSV');
  }

  function exportReportJson() {
    const { month, scope, rows, headcount } = reportData();
    const payload = {
      generatedAt: new Date().toISOString(),
      period: { month, from: `${month}-01`, to: DB.today },
      scope,
      headcount,
      departments: rows.map(([dept, n, salary]) => ({ dept, headcount: n, netTotal: salary })),
      totalNet: rows.reduce((sum, item) => sum + Number(item[2] || 0), 0)
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `人员与成本报表-${month}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    toast(`已导出 JSON 报表 · ${rows.length} 个部门`);
  }

  function exportLeaves() {
    const rows = (DB.leaves || []).map((l) => {
      const e = DB.byId(l.empId);
      return [l.id, e ? e.empNo : '', e ? e.name : l.name || '', l.type, l.start, l.end, l.days, l.status];
    });
    downloadCsv(`请假记录-${DB.today}.csv`,
      ['单号', '工号', '姓名', '类型', '开始', '结束', '天数', '状态'], rows);
    toast(`已导出 ${rows.length} 条请假记录`);
  }

  async function saveRules() {
    if (!(window.HR && HR.available)) { toast('演示模式：接入人事接口后可保存规则', 'warn'); return; }
    const value = (id) => {
      const el = document.getElementById(id);
      return el ? el.value.trim() : '';
    };
    try {
      const rules = await HR.saveRules({
        workStart: value('rule-start'),
        workEnd: value('rule-end'),
        lateBuffer: Number(value('rule-buffer')),
        missingDays: Number(value('rule-missing')),
        method: value('rule-method'),
      });
      toast(`考勤规则已保存 · ${rules.workStart}–${rules.workEnd} · 迟到缓冲 ${rules.lateBuffer} 分钟`);
      render();
    } catch (err) {
      toast(err.message || '规则保存失败', 'bad');
    }
  }

  function getPosition() {
    return new Promise((resolve, reject) => {
      if (!navigator.geolocation) { reject(new Error('当前浏览器不支持定位，请更换浏览器')); return; }
      navigator.geolocation.getCurrentPosition(
        (pos) => resolve({
          lat: Math.round(pos.coords.latitude * 1e6) / 1e6,
          lng: Math.round(pos.coords.longitude * 1e6) / 1e6,
          accuracy: Math.round(pos.coords.accuracy || 0)
        }),
        (err) => reject(new Error(err && err.code === 1
          ? '需要允许浏览器获取位置后才能打卡'
          : '定位失败，请检查系统定位服务后重试')),
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 }
      );
    });
  }

  async function reversePlace(lat, lng) {
    const fallback = `纬度 ${lat.toFixed(4)}，经度 ${lng.toFixed(4)}`;
    try {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 4000);
      const res = await fetch(`https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat}&longitude=${lng}&localityLanguage=zh`, { signal: ctl.signal });
      clearTimeout(timer);
      if (!res.ok) return fallback;
      const data = await res.json();
      const city = data.city || data.locality || '';
      const region = data.principalSubdivision || '';
      const label = [region, city].filter(Boolean).join(' · ');
      return label ? `${label}（${lat.toFixed(4)}, ${lng.toFixed(4)}）` : fallback;
    } catch (err) {
      return fallback;
    }
  }

  function updateDemoBadge() {
    const badge = $('#demo-badge');
    if (!badge) return;
    const live = (window.LIVE && LIVE.available)
      || (state.role === 'GM' && window.GM && GM.available)
      || (state.role === 'MANAGER' && window.MGR && MGR.available)
      || ((state.role === 'HR' || state.role === 'ADMIN') && window.HR && HR.available)
      || (state.role === 'ADMIN' && window.ADM && ADM.available);
    badge.hidden = Boolean(live);
  }

  async function doPunch() {
    if (!window.LIVE || !LIVE.available) { toast('演示模式：打卡成功 · 智汇科技-A座'); return; }
    const btn = document.querySelector('[data-act="punch"]');
    if (btn && btn.disabled) return;
    const today = DB.attendanceOf(me().id, DB.today);
    const direction = (today.status === '未打卡' || today.status === '未到' || today.in === '—') ? 'in' : 'out';
    const original = btn ? btn.innerHTML : '';
    if (btn) { btn.disabled = true; btn.innerHTML = '正在定位…'; }
    toast('正在获取当前位置…', 'info');
    let pos;
    try {
      pos = await getPosition();
    } catch (err) {
      if (btn) { btn.disabled = false; btn.innerHTML = original; }
      toast(err.message || '定位失败，无法打卡', 'bad');
      return;
    }
    const place = await reversePlace(pos.lat, pos.lng);
    try {
      const res = await LIVE.punch(direction, { lat: pos.lat, lng: pos.lng, place });
      const record = res.record || {};
      const time = direction === 'in' ? record.checkIn : record.checkOut;
      state.lastPunch = { direction, time, place, at: new Date().toLocaleTimeString('zh-CN', { hour12: false }) };
      toast(`${res.message || (direction === 'in' ? '上班打卡成功' : '下班打卡成功')}${time ? ' · ' + time : ''} · ${place}`);
      render();
    } catch (err) {
      if (btn) { btn.disabled = false; btn.innerHTML = original; }
      toast(err.message || '打卡失败', 'bad');
    }
  }

  async function doWithdraw(id) {
    if (!id) return;
    if (!window.LIVE || !LIVE.available) { toast('演示模式：撤回成功'); return; }
    try {
      await LIVE.withdrawLeave(id);
      toast('申请已撤回');
      render();
    } catch (err) {
      toast(err.message || '撤回失败', 'bad');
    }
  }

  function modalAppeal(date) {
    if (!date) { toast('请先在日历中选择需要申诉的日期'); return; }
    const rec = DB.attendanceOf(me().id, date);
    U.openModal({
      title: '考勤申诉', sub: `${date} · 当前状态：${rec.status}`,
      body: `<div class="modal-summary">
          <div><span>上班打卡</span><b class="mono">${rec.in}</b></div>
          <div><span>下班打卡</span><b class="mono">${rec.out}</b></div>
          <div><span>当前状态</span><b>${rec.status}</b></div>
          <div><span>提交人</span><b>${me().name}</b></div>
        </div>
        <label class="field" style="margin-top:14px"><span>申诉说明 <em>*</em></span><textarea class="ta" id="appeal-reason" placeholder="请说明当天实际情况，例如：忘记打下班卡，当天实际在岗"></textarea></label>`,
      foot: `<button class="btn" data-close="modal">取消</button><div class="grow"></div><button class="btn primary" data-act="submit-appeal" data-date="${date}">${icon('send')}提交申诉</button>`
    });
  }

  async function doAppeal(date) {
    const box = $('#appeal-reason');
    const reason = (box && box.value || '').trim();
    if (reason.length < 6) { toast('请填写至少 6 个字的申诉说明', 'bad'); return; }
    if (!window.LIVE || !LIVE.available) { toast('演示模式：申诉已提交'); U.closeModal(); return; }
    try {
      await LIVE.appeal(date, reason);
      U.closeModal();
      toast('申诉已提交，HR 将在一个工作日内处理');
      render();
    } catch (err) {
      toast(err.message || '申诉提交失败', 'bad');
    }
  }

  function modalPassword() {
    U.openModal({
      title: '修改登录密码', sub: '修改后当前会话保持登录，其他设备需重新登录',
      body: `<form class="form-grid" id="password-form">
        <label class="field span-2"><span>当前密码 <em>*</em></span><div class="inp"><input type="password" name="current" autocomplete="current-password"></div></label>
        <label class="field"><span>新密码 <em>*</em></span><div class="inp"><input type="password" name="next" autocomplete="new-password"></div><p class="form-hint">8–32 位，需同时包含字母与数字</p></label>
        <label class="field"><span>确认新密码 <em>*</em></span><div class="inp"><input type="password" name="confirm" autocomplete="new-password"></div></label>
      </form>`,
      foot: `<button class="btn" data-close="modal">取消</button><div class="grow"></div><button class="btn primary" data-act="save-password">${icon('lock')}确认修改</button>`
    });
  }

  async function savePassword() {
    const form = $('#password-form');
    if (!form) return;
    const current = form.current.value;
    const next = form.next.value;
    const confirm = form.confirm.value;
    if (!current) { toast('请输入当前密码', 'bad'); return; }
    if (next !== confirm) { toast('两次输入的新密码不一致', 'bad'); return; }
    if (!window.LIVE || !LIVE.available) { toast('演示模式：密码已更新'); U.closeModal(); return; }
    try {
      await LIVE.changePassword(current, next);
      U.closeModal();
      toast('密码已更新，请使用新密码登录其他设备');
    } catch (err) {
      toast(err.message || '密码修改失败', 'bad');
    }
  }

  async function doReadAll() {
    if (!window.LIVE || !LIVE.available) { notifStore.list.forEach((n) => { n.read = true; }); notifStore.unread = 0; setBadge(); U.closePop(); toast('已全部标记为已读'); return; }
    try {
      await LIVE.readAllNotifications();
      await loadNotifications();
      U.closePop();
      toast('通知已全部标记为已读');
    } catch (err) {
      toast(err.message || '操作失败', 'bad');
    }
  }

  async function doReadNotification(id) {
    if (!id) return;
    if (!window.LIVE || !LIVE.available) { const item = notifStore.list.find((n) => n.id === Number(id)); if (item) { item.read = true; notifStore.unread = Math.max(0, notifStore.unread - 1); setBadge(); } return; }
    try { await LIVE.readNotification(id); await loadNotifications(); } catch (err) { /* 静默 */ }
  }

  const NOTIF_ICON = { leave: 'calendar', attendance: 'clock', salary: 'yuan', system: 'bell', appeal: 'alert', account: 'user' };
  const notifStore = { list: [], unread: 0, loaded: false };

  /* ---------------- 公司公告 ---------------- */
  function noticeBodyHtml(text) {
    return String(text || '')
      .split(/\n+/)
      .map((p) => p.trim())
      .filter(Boolean)
      .map((p) => `<p>${U.esc(p)}</p>`)
      .join('');
  }

  function noticeMeta(n) {
    const bits = [n.categoryLabel || '公司公告'];
    if (n.publisher) bits.push(n.publisher);
    bits.push(n.publishedAt ? U.fmt.dateFull ? U.fmt.dateFull(n.publishedAt) : String(n.publishedAt).slice(0, 10) : '');
    return bits.filter(Boolean).join(' · ');
  }

  async function openNotice(id) {
    if (!id) return;
    U.closePop();
    let notice = window.NOTICE ? NOTICE.find(id) : null;
    if (window.NOTICE && NOTICE.available) {
      try {
        notice = await NOTICE.open(id);
      } catch (err) {
        toast(err.message || '公告加载失败', 'bad');
        return;
      }
    }
    if (!notice) { toast('公告不存在或已撤回', 'bad'); return; }
    U.openDrawer({
      eyebrow: 'Notice',
      title: notice.title,
      sub: noticeMeta(notice),
      body: `<div class="notice-read">
        <div class="notice-flags">
          ${notice.pinned ? '<span class="pill warn">置顶</span>' : ''}
          ${notice.important ? '<span class="pill bad">重要</span>' : ''}
          <span class="pill soft">${U.esc(notice.categoryLabel || '公司公告')}</span>
          ${typeof notice.readers === 'number' ? `<span class="notice-readers">${notice.readers} 人已读</span>` : ''}
        </div>
        <div class="notice-body">${noticeBodyHtml(notice.body || notice.excerpt)}</div>
        <p class="notice-sign">—— ${U.esc(notice.publisher || '公司管理层')}${notice.publisherRole ? `（${U.esc(notice.publisherRole)}）` : ''}</p>
      </div>`,
      foot: `<span class="notice-foot-note">阅读回执已记录，总经理可在公告管理中查看</span>
        <button class="btn ghost" data-act="close-drawer">关闭</button>`
    });
    if (window.NOTICE && NOTICE.available) {
      render();
      if (window.NOTICE.isManager()) NOTICE.loadManage().then(() => { if (state.page === 'notices') render(); });
    }
  }

  async function markAllNotices() {
    if (!window.NOTICE || !NOTICE.available) { toast('演示数据不支持批量已读'); return; }
    try {
      await NOTICE.markAll();
      render();
      toast('公告已全部标记为已读');
    } catch (err) {
      toast(err.message || '操作失败', 'bad');
    }
  }

  function modalNotice(id) {
    if (!window.NOTICE || !NOTICE.available) { toast('公告服务不可用'); return; }
    const cats = NOTICE.categories();
    const editing = id ? NOTICE.findManaged(id) : null;
    const cur = (editing && editing.category) || 'general';
    const catBtns = Object.keys(cats).map((k) => `<button type="button" class="seg-btn${k === cur ? ' is-on' : ''}" data-act="notice-cat" data-cat="${k}">${U.esc(cats[k])}</button>`).join('');
    U.openModal({
      title: editing ? '编辑公告' : '发布公告',
      sub: '发布后全公司所有账号都能看到；重要与置顶会立刻出现在各角色工作台。',
      wide: true,
      body: `<form id="notice-form" class="notice-form" data-id="${editing ? editing.id : ''}">
        <div class="field span-2">
          <span class="field-label">公告分类</span>
          <div class="seg seg-wrap" id="notice-cats" role="group">${catBtns}</div>
        </div>
        <div class="field span-2">
          <label for="n-title">标题 <span class="label-note">4–60 字</span></label>
          <input class="inp" id="n-title" name="title" maxlength="60" value="${editing ? U.esc(editing.title) : ''}" placeholder="例如：关于 12 月团建安排的通知" />
        </div>
        <div class="field span-2">
          <label for="n-body">正文 <span class="label-note">至少 4 字，建议分段落</span></label>
          <textarea class="ta" id="n-body" name="body" rows="9" maxlength="2000" placeholder="写清楚时间、地点、需要谁做什么。">${editing ? U.esc(editing.body || '') : ''}</textarea>
        </div>
        <div class="field span-2 notice-options">
          <label class="check"><input type="checkbox" id="n-important" name="important" ${editing && editing.important ? 'checked' : ''} /><span>标记为重要（工作台高亮）</span></label>
          <label class="check"><input type="checkbox" id="n-pinned" name="pinned" ${editing && editing.pinned ? 'checked' : ''} /><span>置顶（列表最前）</span></label>
        </div>
      </form>`,
      foot: `<button class="btn ghost" data-act="close-modal">取消</button>
        <button class="btn primary" data-act="save-notice" data-id="${editing ? editing.id : ''}">${editing ? '保存修改' : '发布公告'}</button>`
    });
  }

  async function saveNotice(id) {
    const form = $('#notice-form');
    if (!form) return;
    const q = (name) => form.querySelector(`[name="${name}"]`);
    const catEl = $('#notice-cats .seg-btn.is-on');
    const payload = {
      title: (q('title').value || '').trim(),
      body: (q('body').value || '').trim(),
      category: catEl ? catEl.dataset.cat : 'general',
      important: !!q('important').checked,
      pinned: !!q('pinned').checked
    };
    if (payload.title.length < 4) { toast('标题至少 4 个字', 'bad'); q('title').focus(); return; }
    if (payload.body.length < 4) { toast('正文至少 4 个字', 'bad'); q('body').focus(); return; }
    if (!window.NOTICE || !NOTICE.available) { toast('公告服务不可用', 'bad'); return; }
    const btn = $('[data-act="save-notice"]');
    if (btn) { btn.disabled = true; btn.textContent = '提交中…'; }
    try {
      await NOTICE.save(payload, id || '');
      U.closeModal();
      render();
      toast(id ? '公告已更新' : '公告已发布，全公司可见');
    } catch (err) {
      toast(err.message || '保存失败', 'bad');
      if (btn) { btn.disabled = false; btn.textContent = id ? '保存修改' : '发布公告'; }
    }
  }

  async function toggleNoticePin(id) {
    if (!window.NOTICE || !NOTICE.available) return;
    const item = NOTICE.findManaged(id);
    try {
      await NOTICE.action(id, 'pin');
      render();
      toast(item && item.pinned ? '已取消置顶' : '已置顶');
    } catch (err) {
      toast(err.message || '操作失败', 'bad');
    }
  }

  function modalNoticeWithdraw(id) {
    const item = window.NOTICE && NOTICE.findManaged(id);
    U.openModal({
      title: '撤回公告',
      sub: '撤回后全公司立即不可见，但阅读回执会保留；之后可以重新发布。',
      body: `<p class="modal-summary">即将撤回：<b>${U.esc(item ? item.title : '该公告')}</b></p>
        <p class="muted">已读 ${item ? item.readers : 0} 人。撤回不会删除历史记录，重新发布后回到列表顶部。</p>`,
      foot: `<button class="btn ghost" data-act="close-modal">取消</button>
        <button class="btn danger" data-act="confirm-notice-withdraw" data-id="${id}">确认撤回</button>`
    });
  }

  async function confirmNoticeWithdraw(id) {
    try {
      await NOTICE.action(id, 'withdraw');
      U.closeModal();
      render();
      toast('公告已撤回');
    } catch (err) {
      toast(err.message || '撤回失败', 'bad');
    }
  }

  async function republishNotice(id) {
    try {
      await NOTICE.action(id, 'republish');
      render();
      toast('公告已重新发布');
    } catch (err) {
      toast(err.message || '发布失败', 'bad');
    }
  }

  function setBadge() {
    const bell = $('#btn-bell');
    if (!bell) return;
    const dot = bell.querySelector('.dot-mark');
    if (dot) dot.style.display = notifStore.unread > 0 ? '' : 'none';
    bell.classList.toggle('has-dot', notifStore.unread > 0);
  }

  async function loadNotifications() {
    try {
      const res = await fetch('/api/notifications', { credentials: 'same-origin', headers: { Accept: 'application/json' } });
      if (!res.ok) return false;
      const data = await res.json();
      notifStore.list = (data.notifications || []).map((n) => ({
        id: n.id,
        type: n.type || 'system',
        icon: NOTIF_ICON[n.type] || 'bell',
        title: n.title,
        desc: n.body || '',
        link: n.link || '',
        read: Boolean(n.read),
        time: window.LIVE && LIVE.relTime ? LIVE.relTime(n.createdAt) : ''
      }));
      notifStore.unread = Number(data.unread || 0);
      notifStore.loaded = true;
      setBadge();
      return true;
    } catch (err) {
      return false;
    }
  }

  function modalApprove(id) {
    const l = DB.leaves.find((x) => x.id === id);
    const e = DB.byId(l.empId), t = DB.leaveType(l.type);
    U.openModal({
      title: '通过审批', sub: `${e.name} · ${t.label} ${l.days} 天 · ${l.start} → ${l.end}`,
      body: `<div class="modal-summary">
          <div><span>申请人</span><b>${e.name}（${e.dept}）</b></div>
          <div><span>请假类型</span><b>${t.label}</b></div>
          <div><span>剩余额度</span><b>${(() => { const b = DB.balanceOf(e.id)[l.type]; return b ? (b.total - b.used) + ' 天' : '—'; })()}</b></div>
          <div><span>当前节点</span><b>${l.status}</b></div>
        </div>
        <label class="field" style="margin-top:14px"><span>审批意见</span><textarea class="ta" id="approve-comment">情况属实，同意请假，请做好工作交接。</textarea></label>`,
      foot: `<button class="btn" data-close="modal">取消</button><div class="grow"></div><button class="btn primary" data-act="confirm-approve" data-id="${l.id}">${icon('check')}确认通过</button>`
    });
  }

  function modalReject(id) {
    const l = DB.leaves.find((x) => x.id === id);
    const e = DB.byId(l.empId);
    U.openModal({
      title: '驳回申请', sub: `${e.name} · ${l.start} → ${l.end} · 驳回后申请人可修改重提`,
      body: `<label class="field"><span>驳回原因 <em>*</em></span><textarea class="ta" id="reject-reason" placeholder="请说明驳回原因，将同步给申请人"></textarea><p class="form-err">驳回原因不能为空</p></label>
        <p class="mini-note">${icon('alert')} 连续两次因排期冲突被驳回的申请，系统会提示 HR 介入协调。</p>`,
      foot: `<button class="btn" data-close="modal">取消</button><div class="grow"></div><button class="btn danger" data-act="confirm-reject" data-id="${l.id}">确认驳回</button>`
    });
  }

  function modalAbnormal(empId, date) {
    const e = DB.byId(Number(empId));
    const rec = DB.attendanceOf(e.id, date);
    abnormalCtx = { realId: window.HR && HR.available ? HR.realIdOf(e.id) : null, date };
    U.openModal({
      title: '处理考勤异常', sub: `${e.name} · ${date} · ${rec.status}`,
      body: `<div class="modal-summary">
          <div><span>上班打卡</span><b class="mono">${rec.in}</b></div><div><span>下班打卡</span><b class="mono">${rec.out}</b></div>
          <div><span>异常说明</span><b>${rec.note || (rec.lateMin ? '迟到 ' + rec.lateMin + ' 分钟' : '—')}</b></div><div><span>部门</span><b>${e.dept}</b></div>
        </div>
        <label class="field" style="margin-top:14px"><span>处理方式</span><div class="inp select-wrap"><select id="abn-type"><option>补卡（视为正常）</option><option>记为迟到</option><option>记为事假 0.5 天</option></select></div></label>
        <label class="field"><span>处理说明</span><textarea class="ta" placeholder="如：地铁故障，已提供延误证明">系统故障导致下班未能打卡，已核实。</textarea></label>`,
      foot: `<button class="btn" data-close="modal">取消</button><div class="grow"></div><button class="btn primary" data-act="confirm-abnormal">${icon('check')}确认处理</button>`
    });
  }

  async function doHrAbnormal() {
    const type = ($('#abn-type') || {}).value || '补卡（视为正常）';
    const note = (document.querySelector('#modal-root textarea') || {}).value || '';
    const status = type.startsWith('补卡') ? '正常' : type.startsWith('记为迟到') ? '迟到' : type.startsWith('记为事假') ? '请假' : null;
    if (!status) { U.closeModal(); toast('已忽略本次异常'); return; }
    if (abnormalCtx && abnormalCtx.realId && window.HR && HR.available) {
      try {
        await HR.fix(abnormalCtx.realId, { date: abnormalCtx.date, status, note });
      } catch (err) {
        toast(err.message || '处理失败，请稍后重试', 'bad');
        return;
      }
      U.closeModal();
      abnormalCtx = null;
      toast('考勤异常已处理，月汇总已更新');
      render();
      return;
    }
    U.closeModal();
    toast('异常已处理，考勤月汇总将同步更新');
    render();
  }

  async function doRemindAbnormal(date) {
    if (!(window.HR && HR.available)) {
      toast('演示模式：接入人事接口后可批量提醒', 'bad');
      return;
    }
    try {
      const result = await HR.remind(date);
      toast(`已提醒 ${result.count} 名考勤异常员工`);
    } catch (err) {
      toast(err.message || '提醒失败，请稍后重试', 'bad');
    }
  }

  async function doRunPayroll() {
    if (window.HR && HR.available) {
      try {
        const result = await HR.runPayroll(state.salaryMonth);
        toast(`已生成 ${result.created} 条工资记录，状态为核算中`);
        render();
      } catch (err) {
        toast(err.message || '核算失败', 'bad');
      }
      return;
    }
    toast('核算任务已提交，预计 30 秒完成');
  }

  async function doPaySalary(id) {
    if (window.HR && HR.available) {
      try {
        await HR.pay(Number(id));
        toast('工资条已发放，员工端现在可以查看');
        render();
      } catch (err) {
        toast(err.message || '发放失败', 'bad');
      }
      return;
    }
    toast('已提交发放审批');
  }

  let batchPayRows = null;

  function pendingPayroll() {
    const month = state.salaryMonth || DB.today.slice(0, 7);
    return VIEWS.scopeEmps(state.role)
      .map((e) => ({ e, s: DB.salaryOf(e.id, month) }))
      .filter((x) => x.s && x.s.realId && x.s.status !== '已发放');
  }

  function doBatchPay() {
    if (!(window.HR && HR.available)) { toast('当前为演示数据，无法发放工资', 'bad'); return; }
    batchPayRows = pendingPayroll();
    if (!batchPayRows.length) { toast('没有待发放的工资记录'); return; }
    const total = batchPayRows.reduce((a, x) => a + x.s.net, 0);
    U.openModal({
      title: '批量发放工资',
      sub: `${state.salaryMonth} · ${batchPayRows.length} 人 · 实发合计 ¥${U.fmt.num(total)}`,
      body: `<p class="pretty">发放后员工端立即可查看工资条，并写入站内通知与审计日志。是否继续？</p>
        <div class="modal-summary"><span>待发放</span><b>${batchPayRows.length} 人</b><span>实发合计</span><b>¥ ${U.fmt.num(total)}</b></div>`,
      foot: `<button class="btn" data-close="modal">取消</button><button class="btn primary" data-act="confirm-batch-pay">${icon('check')}确认发放</button>`
    });
  }

  async function confirmBatchPay() {
    if (!batchPayRows || !batchPayRows.length) { U.closeModal(); return; }
    let ok = 0;
    for (const row of batchPayRows) {
      try {
        await HR.pay(row.s.realId);
        ok += 1;
      } catch (err) {
        toast(`${row.e.name} 发放失败：${err.message || '请稍后重试'}`, 'bad');
      }
    }
    batchPayRows = null;
    U.closeModal();
    toast(`已发放 ${ok} 份工资条`);
    render();
  }

  function modalAdjustSalary(demoId) {
    const list = VIEWS.scopeEmps(state.role);
    const current = demoId ? DB.byId(Number(demoId)) : list[0];
    if (!current) { toast('没有可调整的员工', 'bad'); return; }
    const options = list.map((e) => `<option value="${e.id}" ${e.id === current.id ? 'selected' : ''}>${esc(e.name)} · ${esc(e.empNo)} · ${esc(e.dept)}</option>`).join('');
    const sal = current.salary || { base: 0, post: 0, allowance: 0 };
    U.openModal({
      title: '调整薪资标准',
      sub: '调薪会写入员工异动记录，并从下个核算周期生效',
      body: `<form id="salary-form" class="form-grid" novalidate>
        <label class="field span-2"><span>员工</span><select class="inp" name="empId">${options}</select></label>
        <label class="field"><span>基本工资</span><input class="inp" name="base" type="number" min="0" step="100" value="${sal.base}"><small class="form-hint">税前月基本工资</small></label>
        <label class="field"><span>岗位工资</span><input class="inp" name="post" type="number" min="0" step="100" value="${sal.post}"></label>
        <label class="field"><span>补贴</span><input class="inp" name="allowance" type="number" min="0" step="50" value="${sal.allowance || 0}"></label>
        <label class="field"><span>生效日期</span><input class="inp" name="effectiveDate" type="date" value="${DB.today}"></label>
        <label class="field span-2"><span>调薪原因</span><textarea class="ta" name="reason" rows="2" maxlength="120" placeholder="例如：年度绩效调薪，职责范围扩大"></textarea></label>
        <div class="form-err span-2" id="salary-err" hidden></div>
      </form>`,
      foot: `<button class="btn" data-close="modal">取消</button><button class="btn primary" data-act="save-adjust-salary">${icon('check')}保存调薪</button>`
    });
    const form = $('#salary-form');
    if (form) {
      form.addEventListener('change', (ev) => {
        if (ev.target.name !== 'empId') return;
        const emp = DB.byId(Number(ev.target.value));
        if (!emp) return;
        const s = emp.salary || { base: 0, post: 0, allowance: 0 };
        form.base.value = s.base;
        form.post.value = s.post;
        form.allowance.value = s.allowance || 0;
      });
    }
  }

  async function saveAdjustSalary() {
    if (!(window.HR && HR.available)) { toast('当前为演示数据，无法保存调薪', 'bad'); return; }
    const form = $('#salary-form');
    if (!form) return;
    const val = (name) => form.querySelector('[name="' + name + '"]').value.trim();
    const demoId = Number(val('empId'));
    const realId = HR.realIdOf(demoId);
    const reason = val('reason');
    const err = $('#salary-err');
    const show = (msg) => { err.hidden = false; err.textContent = msg; };
    if (!realId) return show('找不到该员工的真实档案');
    if (reason.length < 4) return show('请填写至少 4 个字的调薪原因');
    const payload = {
      base: Number(val('base')),
      post: Number(val('post')),
      allowance: Number(val('allowance')),
      reason,
      effectiveDate: val('effectiveDate') || DB.today,
    };
    if ([payload.base, payload.post, payload.allowance].some((n) => !Number.isFinite(n) || n < 0)) {
      return show('薪资金额必须是非负数字');
    }
    const empName = DB.byId(demoId).name;
    try {
      await HR.adjustSalary(realId, payload);
    } catch (e) {
      return show(e.message || '调薪失败');
    }
    U.closeModal();
    toast(`${empName} 的薪资标准已更新，并写入异动记录`);
    render();
  }

  function modalAppeal(id, action) {
    if (!(window.HR && HR.available)) { toast('当前为演示数据，无法处理申诉', 'bad'); return; }
    const appeal = HR.appeals.find((item) => String(item.id) === String(id));
    if (!appeal) { toast('申诉记录不存在', 'bad'); return; }
    const approve = action === 'approve';
    U.openModal({
      title: approve ? '通过考勤申诉' : '驳回考勤申诉',
      sub: `${appeal.name} · ${appeal.date} · ${appeal.reason}`,
      body: `<label class="field"><span>处理意见${approve ? '（可选）' : '（必填）'}</span>
        <textarea class="ta" id="appeal-comment" rows="3" maxlength="160" placeholder="${approve ? '例如：已核实为外勤打卡，予以修正' : '请说明驳回原因'}"></textarea>
        <small class="form-hint">${approve ? '通过后该日考勤记录会改为「正常」，并通知员工。' : '驳回后员工可在考勤日历看到结果。'}</small></label>
        <div class="form-err" id="appeal-err" hidden></div>`,
      foot: `<button class="btn" data-close="modal">取消</button><button class="btn ${approve ? 'primary' : 'danger'}" data-act="confirm-appeal" data-id="${appeal.id}" data-action="${action}">${icon(approve ? 'check' : 'x')}${approve ? '确认通过' : '确认驳回'}</button>`
    });
  }

  async function confirmAppeal(id, action) {
    const box = $('#appeal-comment');
    const comment = box ? box.value.trim() : '';
    const err = $('#appeal-err');
    if (action === 'reject' && comment.length < 2) {
      err.hidden = false; err.textContent = '驳回申诉需要填写至少 2 个字的原因';
      return;
    }
    try {
      await HR.decideAppeal(Number(id), action, comment);
    } catch (e) {
      toast(e.message || '处理失败', 'bad');
      return;
    }
    U.closeModal();
    toast(action === 'approve' ? '申诉已通过，考勤记录已修正' : '申诉已驳回，并已通知员工');
    render();
  }

  function exportBank() {
    const month = state.salaryMonth || DB.today.slice(0, 7);
    const list = VIEWS.scopeEmps(state.role).map((e) => ({ e, s: DB.salaryOf(e.id, month) }))
      .filter((x) => x.s && x.s.net > 0);
    if (!list.length) { toast('没有可导出的工资数据', 'bad'); return; }
    const total = list.reduce((a, x) => a + x.s.net, 0);
    downloadCsv(`银行代发盘-${month}.csv`,
      ['序号', '户名', '账号', '开户行', '金额', '摘要', '状态'],
      list.map((x, i) => [
        i + 1, x.e.name, '6225********' + String(1000 + x.e.id).slice(-4),
        '招商银行', x.s.net.toFixed(2), `${month} 工资`, x.s.status === '已发放' ? '已发放' : '待发放',
      ]).concat([['合计', '', '', '', total.toFixed(2), '', '']]));
    toast(`已导出银行代发盘，共 ${list.length} 人 · ¥${U.fmt.num(total)}`);
  }

  const IMPORT_COLUMNS = {
    姓名: 'name', 手机号: 'phone', 手机: 'phone', 部门: 'deptName', 岗位: 'position',
    入职日期: 'hireDate', 职级: 'level', 邮箱: 'email', 学历: 'education', 性别: 'gender',
    身份证号: 'idCard', 基本工资: 'baseSalary', 岗位工资: 'postSalary', 补贴: 'allowance', 备注: 'note',
  };
  let pendingImportRows = null;

  function parseCsv(text) {
    const rows = [];
    let row = [];
    let cell = '';
    let quoted = false;
    const source = String(text || '').replace(/^\uFEFF/, '');
    for (let i = 0; i < source.length; i += 1) {
      const ch = source[i];
      if (quoted) {
        if (ch === '"') {
          if (source[i + 1] === '"') { cell += '"'; i += 1; } else { quoted = false; }
        } else {
          cell += ch;
        }
      } else if (ch === '"') {
        quoted = true;
      } else if (ch === ',') {
        row.push(cell); cell = '';
      } else if (ch === '\n') {
        row.push(cell); rows.push(row); row = []; cell = '';
      } else if (ch !== '\r') {
        cell += ch;
      }
    }
    if (cell || row.length) { row.push(cell); rows.push(row); }
    return rows.filter((item) => item.some((value) => String(value).trim()));
  }

  function normalizeDate(value) {
    const s = String(value == null ? '' : value).trim();
    if (!s) return '';
    let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
    if (m) return `${m[1]}-${String(m[2]).padStart(2, '0')}-${String(m[3]).padStart(2, '0')}`;
    m = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
    if (m) return `${m[3]}-${String(m[1]).padStart(2, '0')}-${String(m[2]).padStart(2, '0')}`;
    const d = new Date(s);
    if (!Number.isNaN(d.getTime())) return d.toISOString().slice(0, 10);
    return s;
  }

  function tableToEmployeeRows(table) {
    if (!table || table.length < 2) throw new Error('文件至少需要表头和一行数据');
    const header = table[0].map((item) => String(item == null ? '' : item).trim());
    const keys = header.map((title) => IMPORT_COLUMNS[title] || null);
    if (!keys.includes('name') || !keys.includes('phone')) throw new Error('表头必须包含「姓名」和「手机号」');
    return table.slice(1).filter((line) => line.some((v) => String(v == null ? '' : v).trim() !== '')).map((line) => {
      const row = {};
      keys.forEach((key, index) => {
        if (!key) return;
        let value = String(line[index] == null ? '' : line[index]).trim();
        if (key === 'hireDate') value = normalizeDate(value);
        if (value !== '') row[key] = value;
      });
      return row;
    });
  }

  function csvToEmployeeRows(text) {
    return tableToEmployeeRows(parseCsv(text));
  }

  async function parseImportFile(file) {
    if (/\.(xlsx|xls)$/i.test(file.name)) {
      if (!window.XLSX) throw new Error('Excel 解析组件未加载，请刷新页面或改用 CSV');
      const buf = await readFileBuffer(file);
      const wb = XLSX.read(new Uint8Array(buf), { type: 'array', cellDates: true });
      const sheet = wb.Sheets[wb.SheetNames[0]];
      if (!sheet) throw new Error('Excel 中没有工作表');
      const table = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: false, dateNF: 'yyyy-mm-dd', defval: '' });
      return tableToEmployeeRows(table);
    }
    return csvToEmployeeRows(await readFileText(file));
  }

  function readFileBuffer(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error('文件读取失败'));
      reader.readAsArrayBuffer(file);
    });
  }

  function readFileText(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('文件读取失败'));
      reader.readAsText(file, 'utf-8');
    });
  }

  function setImportMessage(text, bad) {
    const box = document.getElementById('import-result');
    if (!box) return;
    box.textContent = text;
    box.classList.toggle('is-bad', Boolean(bad));
  }

  async function validateImport() {
    if (!(window.HR && HR.available)) { toast('演示模式：接入人事接口后可导入', 'warn'); return; }
    const input = document.getElementById('import-file');
    const file = input && input.files && input.files[0];
    if (!file) { setImportMessage('请先选择 CSV 文件', true); return; }
    try {
      const rows = await parseImportFile(file);
      const result = await HR.importEmployees(rows, true);
      pendingImportRows = rows;
      setImportMessage(`校验通过：共 ${result.valid} 行，确认后写入员工档案`);
      const btn = document.querySelector('[data-act="confirm-import"]');
      if (btn) btn.disabled = false;
    } catch (err) {
      pendingImportRows = null;
      const lines = (err.rows || []).slice(0, 8).map((item) => `第 ${item.row} 行：${item.message}`);
      setImportMessage(lines.length ? `${err.message}\n${lines.join('\n')}` : (err.message || '校验失败'), true);
      const btn = document.querySelector('[data-act="confirm-import"]');
      if (btn) btn.disabled = true;
    }
  }

  async function confirmImport() {
    if (!pendingImportRows) { setImportMessage('请先完成校验', true); return; }
    try {
      const result = await HR.importEmployees(pendingImportRows, false);
      pendingImportRows = null;
      U.closeModal();
      toast(`已导入 ${result.created} 名员工`);
      state.page = 'employees'; state.pageNo = 1; render();
    } catch (err) {
      setImportMessage(err.message || '导入失败', true);
    }
  }

  function modalImport() {
    pendingImportRows = null;
    U.openModal({
      title: '导入员工花名册', sub: '支持 .csv / .xlsx（Excel），单次最多 200 行',
      wide: true,
      body: `<div class="dropzone" style="cursor:default">
          ${icon('upload')}<b>选择 CSV 或 Excel 文件</b><small>必需列：姓名、手机号；建议列：部门、岗位、入职日期、职级、邮箱、学历、性别、基本工资、岗位工资、补贴。部门请填写系统中已有全名，如「研发部 · 后端组」。</small>
          <input type="file" id="import-file" accept=".csv,.xlsx,.xls,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel" style="margin-top:10px">
        </div>
        <div class="import-steps">
          <div><b>1</b><span>下载模板并填写</span></div><div><b>2</b><span>上传并校验字段</span></div><div><b>3</b><span>确认后批量建档</span></div>
        </div>
        <pre id="import-result" class="mini-note" style="white-space:pre-wrap;margin:8px 0 0">选择文件后点击「校验数据」</pre>
        <p class="mini-note">${icon('alert')} 手机号重复、格式错误、日期不合法会在校验阶段标出行号，不会写入数据库。</p>`,
      foot: `<button class="btn" data-act="import-template">${icon('download')}CSV 模板</button>
        <button class="btn" data-act="import-template-xlsx">${icon('download')}Excel 模板</button><div class="grow"></div>
        <button class="btn" data-close="modal">取消</button>
        <button class="btn" data-act="validate-import">校验数据</button>
        <button class="btn primary" data-act="confirm-import" disabled>确认导入</button>`
    });
  }

  function downloadImportTemplate() {
    downloadCsv('员工导入模板.csv',
      ['姓名', '手机号', '部门', '岗位', '入职日期', '职级', '邮箱', '学历', '性别', '基本工资', '岗位工资', '补贴'],
      [['张三', '13900001234', '研发部 · 后端组', '后端工程师', DB.today, 'P5', 'zhangsan@zhihui.com', '本科', '男', 15000, 4000, 600],
       ['李四', '13900005678', '研发部 · 前端组', '前端工程师', DB.today, 'P5', 'lisi@zhihui.com', '本科', '女', 14000, 4000, 600]]);
    toast('CSV 模板已下载');
  }

  function downloadImportTemplateXlsx() {
    if (!window.XLSX) { toast('Excel 组件未加载，请刷新页面', 'bad'); return; }
    const aoa = [
      ['姓名', '手机号', '部门', '岗位', '入职日期', '职级', '邮箱', '学历', '性别', '基本工资', '岗位工资', '补贴'],
      ['张三', '13900001234', '研发部 · 后端组', '后端工程师', DB.today, 'P5', 'zhangsan@zhihui.com', '本科', '男', 15000, 4000, 600],
      ['李四', '13900005678', '研发部 · 前端组', '前端工程师', DB.today, 'P5', 'lisi@zhihui.com', '本科', '女', 14000, 4000, 600]
    ];
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws['!cols'] = aoa[0].map(() => ({ wch: 16 }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, '员工导入');
    XLSX.writeFile(wb, '员工导入模板.xlsx');
    toast('Excel 模板已下载');
  }

  function modalTransfer(id) {
    const e = DB.byId(Number(id));
    if (!e) return;
    const deptOpts = DB.depts.map((d) => `<option value="${d.id}" ${d.id === e.deptId ? 'selected' : ''}>${d.name}</option>`).join('');
    U.openModal({
      title: `调岗 / 转正 · ${e.name}`, sub: `${e.empNo} · 变更将写入异动历史`,
      body: `<form class="form-grid" id="transfer-form">
          <label class="field"><span>调整后部门</span><div class="inp select-wrap"><select name="dept">${deptOpts}</select></div></label>
          <label class="field"><span>调整后岗位</span><div class="inp"><input name="position" value="${esc(e.position === '待定' ? '' : e.position)}"></div></label>
          <label class="field"><span>调整后职级</span><div class="inp select-wrap"><select name="level">${['P3', 'P4', 'P5', 'P6', 'P7', 'P8', 'M3', 'M4', 'M5'].map((l) => `<option ${l === e.level ? 'selected' : ''}>${l}</option>`).join('')}</select></div></label>
          <label class="field"><span>员工状态</span><div class="inp select-wrap"><select name="status">${['在职', '试用', '待离职'].map((s) => `<option ${s === e.status ? 'selected' : ''}>${s}</option>`).join('')}</select></div></label>
          <label class="field span-2"><span>异动原因 <em>*</em></span><textarea class="ta" name="reason" placeholder="如：组织架构调整、晋升转正"></textarea></label>
        </form>`,
      foot: `<button class="btn" data-close="modal">取消</button><div class="grow"></div>
        <button class="btn primary" data-act="confirm-transfer" data-id="${e.id}">${icon('check')}确认异动</button>`
    });
  }

  async function confirmTransfer(id) {
    const e = DB.byId(Number(id));
    const form = $('#transfer-form');
    if (!e || !form) return;
    const read = (name) => {
      const el = form.querySelector(`[name="${name}"]`);
      return el ? el.value.trim() : '';
    };
    const reason = read('reason');
    if (reason.length < 2) { toast('请填写异动原因', 'bad'); return; }
    const dept = DB.deptOf(Number(read('dept')));
    try {
      await HR.transfer(e.realId, {
        deptId: read('dept'),
        deptName: dept ? dept.name : '',
        position: read('position'),
        level: read('level'),
        status: read('status'),
        reason,
        effectiveDate: DB.today,
      });
      U.closeModal();
      toast('异动已生效，变更已写入员工档案');
      render();
    } catch (err) {
      toast(err.message || '异动失败', 'bad');
    }
  }

  function modalOffboard(id) {
    const e = DB.byId(Number(id));
    if (!e) return;
    U.openModal({
      title: `发起离职 · ${e.name}`, sub: `${e.empNo} · 办理后该员工将无法登录员工端`,
      body: `<form class="form-grid" id="offboard-form">
          <label class="field"><span>离职日期 <em>*</em></span><div class="inp"><input type="date" name="leaveDate" value="${DB.today}"></div></label>
          <label class="field span-2"><span>离职原因</span><textarea class="ta" name="reason" placeholder="如：个人原因、合同到期"></textarea></label>
        </form>`,
      foot: `<button class="btn" data-close="modal">取消</button><div class="grow"></div>
        <button class="btn danger" data-act="confirm-offboard" data-id="${e.id}">${icon('logout')}确认办理离职</button>`
    });
  }

  async function confirmOffboard(id) {
    const e = DB.byId(Number(id));
    const form = $('#offboard-form');
    if (!e || !form) return;
    const leaveDate = form.querySelector('[name="leaveDate"]').value;
    const reason = form.querySelector('[name="reason"]').value.trim();
    if (!leaveDate) { toast('请选择离职日期', 'bad'); return; }
    try {
      if (HR.available && e.realId) {
        await HR.terminate(e.realId, { date: leaveDate, reason: reason || '离职流程办理' });
      } else {
        await HR.update(e.realId, { status: '已离职', leaveDate, reason: reason || '离职流程办理' });
      }
      U.closeModal();
      toast(`${e.name} 的离职手续已办理`);
      render();
    } catch (err) {
      toast(err.message || '离职办理失败', 'bad');
    }
  }

  /* ---------------- 合同新签 / 续签 ---------------- */
  function modalContract(id) {
    const e = DB.byId(Number(id));
    if (!e) return;
    const nextNo = 'HT-' + DB.today.replace(/-/g, '') + '-' + String(e.id).padStart(3, '0');
    U.openModal({
      title: `新签 / 续签合同 · ${e.name}`, sub: `${e.empNo} · 当前生效合同将自动标记为已续签`,
      body: `<form class="form-grid" id="contract-form">
          <label class="field"><span>合同编号 <em>*</em></span><div class="inp"><input name="contractNo" value="${nextNo}" maxlength="40"></div></label>
          <label class="field"><span>合同类型</span><div class="inp select-wrap"><select name="contractType">${['固定期限', '无固定期限', '实习协议', '劳务协议'].map((t) => `<option>${t}</option>`).join('')}</select></div></label>
          <label class="field"><span>起始日期 <em>*</em></span><div class="inp"><input type="date" name="startDate" value="${DB.today}"></div></label>
          <label class="field"><span>到期日期</span><div class="inp"><input type="date" name="endDate" value="${DB.addDays(DB.today, 365 * 3)}"></div></label>
          <label class="field"><span>签订日期</span><div class="inp"><input type="date" name="signedAt" value="${DB.today}"></div></label>
          <label class="field span-2"><span>备注</span><textarea class="ta" name="remark" placeholder="如：第三次续签、岗位调整同步重签"></textarea></label>
          <p class="form-hint span-2">无固定期限合同可留空到期日期；保存后旧合同状态变为「已续签」，员工档案同步最新合同。</p>
        </form>`,
      foot: `<button class="btn" data-close="modal">取消</button><div class="grow"></div>
        <button class="btn dark" data-act="save-contract" data-id="${e.id}">${icon('check')}保存合同</button>`
    });
  }

  async function saveContract(id) {
    const e = DB.byId(Number(id));
    const form = $('#contract-form');
    if (!e || !form) return;
    const q = (name) => form.querySelector(`[name="${name}"]`);
    const payload = {
      contractNo: q('contractNo').value.trim(),
      contractType: q('contractType').value,
      startDate: q('startDate').value,
      endDate: q('endDate').value || null,
      signedAt: q('signedAt').value || DB.today,
      status: '生效中',
      remark: q('remark').value.trim()
    };
    if (!payload.contractNo) { toast('请填写合同编号', 'bad'); q('contractNo').focus(); return; }
    if (!payload.startDate) { toast('请选择合同起始日期', 'bad'); q('startDate').focus(); return; }
    if (!HR.available || !e.realId) { toast('演示模式：接入人事接口后可保存合同', 'info'); return; }
    const btn = $('[data-act="save-contract"]');
    if (btn) { btn.disabled = true; btn.textContent = '保存中…'; }
    try {
      await HR.addContract(e.realId, payload);
      U.closeModal();
      toast(`合同 ${payload.contractNo} 已保存`);
      render();
      openEmployee(e.id, 'contract');
    } catch (err) {
      toast(err.message || '合同保存失败', 'bad');
      if (btn) { btn.disabled = false; btn.textContent = '保存合同'; }
    }
  }

  /* ---------------- 组织架构维护 ---------------- */
  function deptOptions(selected, excludeId) {
    return ORG.depts
      .filter((d) => d.id !== excludeId)
      .map((d) => `<option value="${d.id}" ${Number(selected) === d.id ? 'selected' : ''}>${esc(d.name)}</option>`)
      .join('');
  }

  function managerOptions(selected) {
    return `<option value="">未指定</option>` + ORG.members
      .filter((m) => m.status !== '离职')
      .map((m) => `<option value="${m.id}" ${Number(selected) === m.id ? 'selected' : ''}>${esc(m.name)} · ${esc(m.position)}</option>`)
      .join('');
  }

  function modalDept(id) {
    const dept = id ? ORG.dept(Number(id)) : null;
    U.openModal({
      title: dept ? `编辑部门 · ${dept.name}` : '新建部门',
      sub: '部门名称在同一上级下不可重复；负责人从在职员工中选择',
      body: `<form class="form-grid" id="dept-form">
          <label class="field"><span>部门名称 <em>*</em></span><div class="inp"><input name="name" maxlength="30" value="${dept ? esc(dept.name) : ''}" placeholder="如：质量保障部"></div></label>
          <label class="field"><span>上级部门</span><div class="inp select-wrap"><select name="parentId"><option value="0" ${!dept || dept.parentId === 0 ? 'selected' : ''}>无（一级部门）</option>${deptOptions(dept ? dept.parentId : 0, dept ? dept.id : null)}</select></div></label>
          <label class="field"><span>负责人</span><div class="inp select-wrap"><select name="managerId">${managerOptions(dept ? dept.managerId : null)}</select></div></label>
          <label class="field"><span>排序</span><div class="inp"><input type="number" name="sort" min="0" max="9999" value="${dept ? dept.sort : 99}"></div></label>
        </form>`,
      foot: `<button class="btn" data-close="modal">取消</button><div class="grow"></div>
        <button class="btn primary" data-act="confirm-save-dept" data-id="${dept ? dept.id : ''}">${dept ? '保存修改' : '创建部门'}</button>`
    });
  }

  async function saveDept(id) {
    const form = $('#dept-form');
    if (!form) return;
    if (form.querySelector('[name="name"]').value.trim().length < 2) { toast('部门名称至少 2 个字符', 'bad'); return; }
    try {
      if (id) await ORG.updateDept(Number(id), form);
      else await ORG.createDept(form);
      U.closeModal();
      await ORG.refresh();
      toast(id ? '部门信息已更新' : '部门已创建');
      render();
    } catch (err) {
      toast(err.message || '保存失败', 'bad');
    }
  }

  function modalDeleteDept(id) {
    const dept = ORG.dept(Number(id));
    if (!dept) return;
    U.openModal({
      title: `删除部门 · ${dept.name}`,
      sub: '仅空部门可删除：无下级部门、无员工档案、无岗位',
      body: `<p class="mini-note">${icon('alert')} 删除后不可恢复。若部门下有在职员工，请先在员工管理中调整部门。</p>`,
      foot: `<button class="btn" data-close="modal">取消</button><div class="grow"></div>
        <button class="btn danger" data-act="confirm-delete-dept" data-id="${dept.id}">${icon('x')}确认删除</button>`
    });
  }

  async function confirmDeleteDept(id) {
    try {
      await ORG.deleteDept(Number(id));
      U.closeModal();
      if (Number(state.orgDept) === Number(id)) state.orgDept = 0;
      await ORG.refresh();
      toast('部门已删除');
      render();
    } catch (err) {
      toast(err.message || '删除失败', 'bad');
    }
  }

  function modalPosition(deptId, id) {
    const pos = id ? ORG.positions.find((p) => Number(p.id) === Number(id)) : null;
    U.openModal({
      title: pos ? `编辑岗位 · ${pos.name}` : '新建岗位',
      sub: '岗位按部门维护；仍有员工使用的岗位不能变更部门或删除',
      body: `<form class="form-grid" id="position-form">
          <label class="field"><span>岗位名称 <em>*</em></span><div class="inp"><input name="name" maxlength="30" value="${pos ? esc(pos.name) : ''}" placeholder="如：质量工程师"></div></label>
          <label class="field"><span>所属部门 <em>*</em></span><div class="inp select-wrap"><select name="deptId">${deptOptions(pos ? pos.deptId : deptId)}</select></div></label>
          <label class="field"><span>职级</span><div class="inp"><input name="level" maxlength="10" value="${pos ? esc(pos.level || '') : ''}" placeholder="如：P5 / M3"></div></label>
          <label class="field"><span>排序</span><div class="inp"><input type="number" name="sort" min="0" max="9999" value="${pos ? pos.sort : 99}"></div></label>
        </form>`,
      foot: `<button class="btn" data-close="modal">取消</button><div class="grow"></div>
        <button class="btn primary" data-act="confirm-save-position" data-id="${pos ? pos.id : ''}">${pos ? '保存修改' : '创建岗位'}</button>`
    });
  }

  async function savePosition(id) {
    const form = $('#position-form');
    if (!form) return;
    if (form.querySelector('[name="name"]').value.trim().length < 2) { toast('岗位名称至少 2 个字符', 'bad'); return; }
    try {
      if (id) await ORG.updatePosition(Number(id), form);
      else await ORG.createPosition(form);
      U.closeModal();
      await ORG.refresh();
      toast(id ? '岗位信息已更新' : '岗位已创建');
      render();
    } catch (err) {
      toast(err.message || '保存失败', 'bad');
    }
  }

  function modalDeletePosition(id) {
    const pos = ORG.positions.find((p) => Number(p.id) === Number(id));
    if (!pos) return;
    U.openModal({
      title: `删除岗位 · ${pos.name}`,
      sub: '岗位下仍有员工档案时不可删除',
      body: `<p class="mini-note">${icon('alert')} 删除后不可恢复。</p>`,
      foot: `<button class="btn" data-close="modal">取消</button><div class="grow"></div>
        <button class="btn danger" data-act="confirm-delete-position" data-id="${pos.id}">${icon('x')}确认删除</button>`
    });
  }

  async function confirmDeletePosition(id) {
    try {
      await ORG.deletePosition(Number(id));
      U.closeModal();
      await ORG.refresh();
      toast('岗位已删除');
      render();
    } catch (err) {
      toast(err.message || '删除失败', 'bad');
    }
  }

  function modalLeaveType(code) {
    const types = (window.HR && HR.leaveTypes) || [];
    const t = code ? types.find((item) => item.code === code) : null;
    U.openModal({
      title: t ? `编辑假期类型 · ${t.name}` : '新建假期类型',
      sub: '编码创建后不可修改；已被余额或请假记录引用的类型不能删除，可停用',
      body: `<form class="form-grid" id="leave-type-form">
          <label class="field"><span>编码 <em>*</em></span><div class="inp"><input name="code" maxlength="20" value="${t ? esc(t.code) : ''}" ${t ? 'disabled' : ''} placeholder="如 study"></div></label>
          <label class="field"><span>名称 <em>*</em></span><div class="inp"><input name="name" maxlength="10" value="${t ? esc(t.name) : ''}" placeholder="如：学习假"></div></label>
          <label class="field"><span>年度额度（天）</span><div class="inp"><input type="number" name="annualDays" min="0" max="30" step="0.5" value="${t ? t.annualDays : 0}"></div></label>
          <label class="field"><span>最小单位</span><div class="inp select-wrap"><select name="minUnit"><option value="0.5" ${!t || Number(t.minUnit) === 0.5 ? 'selected' : ''}>0.5 天</option><option value="1" ${t && Number(t.minUnit) === 1 ? 'selected' : ''}>1 天</option></select></div></label>
          <label class="field"><span>排序</span><div class="inp"><input type="number" name="sort" min="0" max="9999" value="${t ? t.sort : 99}"></div></label>
          <label class="field"><span>状态</span><div class="inp select-wrap"><select name="status"><option value="active" ${!t || t.status === 'active' ? 'selected' : ''}>启用</option><option value="inactive" ${t && t.status === 'inactive' ? 'selected' : ''}>停用</option></select></div></label>
          <label class="check" style="grid-column:1/-1"><input type="checkbox" name="paid" ${!t || t.paid ? 'checked' : ''}><span>带薪假期</span></label>
          <label class="check" style="grid-column:1/-1"><input type="checkbox" name="requiresProof" ${t && t.requiresProof ? 'checked' : ''}><span>需要证明材料</span></label>
        </form>`,
      foot: `<button class="btn" data-close="modal">取消</button><div class="grow"></div>
        <button class="btn primary" data-act="confirm-save-leave-type" data-val="${t ? t.code : ''}">${t ? '保存修改' : '创建类型'}</button>`
    });
  }

  async function saveLeaveType(code) {
    const form = $('#leave-type-form');
    if (!form) return;
    const get = (name) => form.querySelector(`[name="${name}"]`);
    const payload = {
      name: get('name').value.trim(),
      annualDays: Number(get('annualDays').value),
      minUnit: Number(get('minUnit').value),
      sort: Number(get('sort').value),
      status: get('status').value,
      paid: get('paid').checked,
      requiresProof: get('requiresProof').checked,
    };
    if (!code) payload.code = get('code').value.trim();
    if (payload.name.length < 2) { toast('假期名称至少 2 个字符', 'bad'); return; }
    if (!code && !/^[a-z][a-z0-9_]{1,19}$/.test(payload.code)) { toast('编码需以小写字母开头，仅含小写字母、数字和下划线', 'bad'); return; }
    try {
      if (code) await HR.updateLeaveType(code, payload);
      else await HR.createLeaveType(payload);
      U.closeModal();
      toast(code ? '假期类型已更新' : '假期类型已创建');
      render();
    } catch (err) {
      toast(err.message || '保存失败', 'bad');
    }
  }

  function modalDeleteLeaveType(code) {
    const t = ((window.HR && HR.leaveTypes) || []).find((item) => item.code === code);
    if (!t) return;
    U.openModal({
      title: `删除假期类型 · ${t.name}`,
      sub: '仅未被引用的类型可删除；已有余额或请假记录时请改为停用',
      body: `<p class="mini-note">${icon('alert')} 删除后不可恢复；当前已有 ${t.usage || 0} 名员工引用。</p>`,
      foot: `<button class="btn" data-close="modal">取消</button><div class="grow"></div>
        <button class="btn danger" data-act="confirm-delete-leave-type" data-val="${t.code}">${icon('x')}确认删除</button>`
    });
  }

  async function confirmDeleteLeaveType(code) {
    try {
      await HR.deleteLeaveType(code);
      U.closeModal();
      toast('假期类型已删除');
      render();
    } catch (err) {
      toast(err.message || '删除失败', 'bad');
    }
  }

  async function modalAdjustBalance(demoId) {
    const e = DB.byId(Number(demoId));
    if (!e) return;
    if (!(window.HR && HR.available) || !e.realId) { toast('演示模式：接入人事接口后可调整额度', 'warn'); return; }
    const year = Number(DB.today.slice(0, 4));
    try {
      const data = await HR.balances(e.realId, year);
      const list = data.balances || [];
      if (!list.length) { toast('该员工暂无额度记录', 'warn'); return; }
      const first = list[0];
      U.openModal({
        title: `调整假期额度 · ${e.name}`,
        sub: `${year} 年度 · 调整后写入日志，记录前后数值与经办人`,
        body: `<form class="form-grid" id="balance-form" data-year="${year}">
            <label class="field"><span>假期类型 <em>*</em></span><div class="inp select-wrap"><select name="type">${list.map((b) => `<option value="${b.type}" data-total="${b.total}" data-used="${b.used}">${esc(b.label)}（总额 ${b.total} / 已用 ${b.used}）</option>`).join('')}</select></div></label>
            <label class="field"><span>年度额度（天）</span><div class="inp"><input type="number" name="total" min="0" max="365" step="0.5" value="${first.total}"></div></label>
            <label class="field"><span>已使用（天）</span><div class="inp"><input type="number" name="used" min="0" max="365" step="0.5" value="${first.used}"></div></label>
            <label class="field" style="grid-column:1/-1"><span>调整原因 <em>*</em></span><div class="inp"><textarea name="reason" rows="3" maxlength="120" placeholder="如：司龄折算补发年假 / 历史数据迁移"></textarea></div></label>
          </form>`,
        foot: `<button class="btn" data-close="modal">取消</button><div class="grow"></div>
          <button class="btn primary" data-act="confirm-adjust-balance" data-id="${e.id}">保存调整</button>`
      });
      const select = $('#balance-form [name="type"]');
      if (select) {
        select.addEventListener('change', () => {
          const opt = select.options[select.selectedIndex];
          $('#balance-form [name="total"]').value = opt.dataset.total;
          $('#balance-form [name="used"]').value = opt.dataset.used;
        });
      }
    } catch (err) {
      toast(err.message || '加载额度失败', 'bad');
    }
  }

  async function saveBalanceAdjust(demoId) {
    const e = DB.byId(Number(demoId));
    const form = $('#balance-form');
    if (!e || !form) return;
    const get = (name) => form.querySelector(`[name="${name}"]`);
    const reason = get('reason').value.trim();
    if (reason.length < 4) { toast('调整原因至少 4 个字符', 'bad'); return; }
    try {
      await HR.adjustBalance(e.realId, {
        year: Number(form.dataset.year),
        type: get('type').value,
        total: Number(get('total').value),
        used: Number(get('used').value),
        reason,
      });
      e.detail = null;
      U.closeModal();
      toast('假期额度已调整并留痕');
      await openEmployee(e.id, 'balance');
    } catch (err) {
      toast(err.message || '调整失败', 'bad');
    }
  }

  /* ---------------- actions ---------------- */
  function handleAct(el, e) {
    const act = el.dataset.act;
    const val = el.dataset.val;
    switch (act) {
      case 'goto': go(val); break;
      case 'tab': state[el.dataset.group] = val; render(); break;
      case 'page': {
        const n = Number(val);
        if (n >= 1) { state.pageNo = n; render(); }
        break;
      }
      case 'att-month': state.attMonth = val; render(); break;
      case 'gm-year': {
        const y = Number(val);
        if (window.GM && GM.available && GM.setYear) {
          GM.setYear(y).then(() => render()).catch((err) => { toast(err.message || '切换年度失败', 'bad'); render(); });
        } else render();
        break;
      }
      case 'salary-month': state.salaryMonth = val; render(); break;
      case 'org-dept': state.orgDept = Number(el.dataset.id); render(); break;
      case 'new-dept': modalDept(); break;
      case 'edit-dept': modalDept(el.dataset.id); break;
      case 'delete-dept': modalDeleteDept(el.dataset.id); break;
      case 'confirm-save-dept': saveDept(el.dataset.id); break;
      case 'confirm-delete-dept': confirmDeleteDept(el.dataset.id); break;
      case 'new-position': modalPosition(Number(el.dataset.id)); break;
      case 'edit-position': {
        const pos = ORG.positions.find((p) => Number(p.id) === Number(el.dataset.id));
        if (pos) modalPosition(pos.deptId, pos.id);
        break;
      }
      case 'delete-position': modalDeletePosition(el.dataset.id); break;
      case 'confirm-save-position': savePosition(el.dataset.id); break;
      case 'confirm-delete-position': confirmDeletePosition(el.dataset.id); break;
      case 'cal-day': state.calDay = val; render(); break;
      case 'view-employee': openEmployee(el.dataset.id); break;
      case 'select-emp': toggleEmpSel(el.dataset.id); break;
      case 'select-all-emp': selectAllEmps(); break;
      case 'clear-emp-sel': state.empSel = []; syncEmpSelUI(); break;
      case 'export-selected': exportSelected(); break;
      case 'edit-employee': U.closeDrawer(); modalEditEmployee(el.dataset.id); break;
      case 'transfer-employee': U.closeDrawer(); modalTransfer(el.dataset.id); break;
      case 'offboard-employee': U.closeDrawer(); modalOffboard(el.dataset.id); break;
      case 'new-contract': modalContract(el.dataset.id); break;
      case 'save-contract': saveContract(el.dataset.id); break;
      case 'confirm-transfer': confirmTransfer(el.dataset.id); break;
      case 'confirm-offboard': confirmOffboard(el.dataset.id); break;
      case 'view-leave': openLeave(el.dataset.id); break;
      case 'view-payslip': openPayslip(el.dataset.id, el.dataset.month); break;
    case 'payslip-pdf': printPayslip(el.dataset.id, el.dataset.month); break;
    case 'payslip-email': emailPayslip(el.dataset.id, el.dataset.month); break;
    case 'submit-payslip-mail': submitPayslipMail(el.dataset.id, el.dataset.month); break;
    case 'employee-pdf': printEmployee(el.dataset.id); break;
    case 'org-print': printOrg(); break;
      case 'drawer-tab': openEmployee(el.dataset.id, val); break;
      case 'row-more': {
        const emp = DB.byId(Number(el.dataset.id));
        U.popover(el, `<div class="pop-menu-head"><b>${emp.name}</b><small>${emp.empNo} · ${emp.dept}</small></div>
          <button class="pop-item" data-act="view-employee" data-id="${emp.id}">${icon('file')}查看档案</button>
          <button class="pop-item" data-act="edit-employee" data-id="${emp.id}">${icon('edit')}编辑信息</button>
          <button class="pop-item" data-act="transfer-employee" data-id="${emp.id}">${icon('refresh')}调岗 / 转正</button>
          <button class="pop-item" data-act="offboard-employee" data-id="${emp.id}">${icon('logout')}发起离职</button>
          <div class="pop-sep"></div>
          <button class="pop-item danger" data-act="toast" data-msg="演示环境：删除需二次授权">${icon('x')}删除档案</button>`);
        break;
      }
      case 'new-employee': modalNewEmployee(); break;
      case 'import': modalImport(); break;
      case 'import-template': downloadImportTemplate(); break;
      case 'import-template-xlsx': downloadImportTemplateXlsx(); break;
      case 'validate-import': validateImport(); break;
      case 'confirm-import': confirmImport(); break;
      case 'export-employees': exportEmployees(); break;
      case 'export-org': exportOrg(); break;
      case 'export-attendance': exportAttendance(); break;
      case 'export-payroll': exportPayroll(); break;
      case 'export-report': exportReport(); break;
      case 'export-report-json': exportReportJson(); break;
      case 'gm-refresh': refreshGm(); break;
      case 'export-gm-report': exportGmReport(); break;
      case 'export-leaves': exportLeaves(); break;
      case 'save-rules': saveRules(); break;
      case 'new-leave-type': modalLeaveType(); break;
      case 'edit-leave-type': modalLeaveType(val); break;
      case 'delete-leave-type': modalDeleteLeaveType(val); break;
      case 'confirm-save-leave-type': saveLeaveType(val || ''); break;
      case 'confirm-delete-leave-type': confirmDeleteLeaveType(val); break;
      case 'adjust-balance': modalAdjustBalance(el.dataset.id); break;
      case 'confirm-adjust-balance': saveBalanceAdjust(el.dataset.id); break;
      case 'admin-refresh':
      if (window.ADM) {
        ADM.refresh().then((ok) => {
          render();
          toast(ok ? '运维数据已刷新' : '刷新失败，已回退到演示数据');
        });
      }
      break;
      case 'toast': toast(el.dataset.msg || '操作成功'); break;
      case 'open-ai': if (window.AI) window.AI.open(); break;
      case 'punch': doPunch(); break;
      case 'new-leave': modalLeave(); break;
    case 'open-leave-rules': modalLeaveRules(); break;
      case 'withdraw-leave': doWithdraw(el.dataset.id); break;
      case 'appeal': modalAppeal(el.dataset.date); break;
      case 'submit-appeal': doAppeal(el.dataset.date); break;
      case 'change-password': modalPassword(); break;
      case 'save-password': savePassword(); break;
      case 'read-all-notif': doReadAll(); break;
      case 'read-notif': doReadNotification(el.dataset.id); break;
      case 'view-notice': openNotice(el.dataset.id); break;
      case 'notices-read-all': markAllNotices(); break;
      case 'new-notice': modalNotice(); break;
      case 'edit-notice': modalNotice(el.dataset.id); break;
      case 'save-notice': saveNotice(el.dataset.id || ''); break;
      case 'notice-pin': toggleNoticePin(el.dataset.id); break;
      case 'notice-withdraw': modalNoticeWithdraw(el.dataset.id); break;
      case 'confirm-notice-withdraw': confirmNoticeWithdraw(el.dataset.id); break;
      case 'notice-republish': republishNotice(el.dataset.id); break;
      case 'approve-leave': U.closeDrawer(); modalApprove(el.dataset.id); break;
      case 'reject-leave': U.closeDrawer(); modalReject(el.dataset.id); break;
      case 'handle-abnormal': modalAbnormal(el.dataset.id, el.dataset.date); break;
    case 'remind-abnormal': doRemindAbnormal(el.dataset.date); break;
      case 'save-employee': saveEmployee(); break;
      case 'save-edit': saveEdit(el.dataset.id); break;
      case 'submit-leave': submitLeave(); break;
      case 'confirm-approve': confirmApprove(el.dataset.id); break;
      case 'confirm-reject': confirmReject(el.dataset.id); break;
      case 'confirm-abnormal': doHrAbnormal(); break;
      case 'run-payroll': doRunPayroll(); break;
      case 'pay-salary': doPaySalary(el.dataset.id); break;
      case 'pay-batch': doBatchPay(); break;
      case 'confirm-batch-pay': confirmBatchPay(); break;
      case 'adjust-salary': modalAdjustSalary(el.dataset.id); break;
      case 'save-adjust-salary': saveAdjustSalary(); break;
      case 'export-bank': exportBank(); break;
      case 'appeal-approve': modalAppeal(el.dataset.id, 'approve'); break;
      case 'appeal-reject': modalAppeal(el.dataset.id, 'reject'); break;
      case 'confirm-appeal': confirmAppeal(el.dataset.id, el.dataset.action); break;
      case 'notice-cat': {
        const cat = el.dataset.cat;
        $$('#notice-cats .seg-btn').forEach((b) => b.classList.toggle('is-on', b.dataset.cat === cat));
        break;
      }
      case 'close-drawer': U.closeDrawer(); break;
      case 'close-modal': U.closeModal(); break;
      case 'toggle-nav': $('.app').classList.toggle('is-nav-open'); break;
      case 'logout': logout(); break;
      default: break;
    }
  }

  async function saveEmployee() {
    const form = $('#emp-form');
    if (!form) return;
    const read = (name) => {
      const el = form.querySelector(`[name="${name}"]`);
      return el ? el.value.trim() : '';
    };
    const name = read('name');
    const phone = read('phone');
    const position = read('position');
    const hireDate = read('hireDate');
    const invalid = (field, message) => {
      const el = form.querySelector(`[name="${field}"]`);
      if (el) {
        el.classList.add('invalid');
        el.closest('.field').classList.add('is-invalid');
      }
      toast(message, 'bad');
    };
    if (name.length < 2) { invalid('name', '请输入至少 2 个字的姓名'); return; }
    if (!/^1[3-9]\d{9}$/.test(phone)) { invalid('phone', '请填写正确的 11 位手机号'); return; }
    if (!position) { invalid('position', '请填写岗位'); return; }
    if (!hireDate) { invalid('hireDate', '请选择入职日期'); return; }

    const deptId = Number(read('dept'));
    const dept = DB.deptOf(deptId);
    const payload = {
      name,
      phone,
      deptId: String(deptId),
      deptName: dept ? dept.name : '',
      position,
      hireDate,
      level: read('level'),
      education: read('edu'),
      email: read('email') || null,
      note: read('note'),
      status: '试用',
    };

    if (window.HR && HR.available && (state.role === 'HR' || state.role === 'ADMIN')) {
      const btn = document.querySelector('[data-act="save-employee"]');
      if (btn) { btn.disabled = true; btn.classList.add('is-loading'); }
      try {
        const employee = await HR.createEmployee(payload);
        U.closeModal();
        toast(`已为 ${employee.name} 建档，工号 ${employee.empNo}`);
        state.page = 'employees';
        state.pageNo = 1;
        render();
      } catch (err) {
        toast(err.message || '建档失败', 'bad');
        if (err.field) {
          const el = form.querySelector(`[name="${err.field}"]`);
          if (el) { el.classList.add('invalid'); el.closest('.field').classList.add('is-invalid'); }
        }
      } finally {
        if (btn) { btn.disabled = false; btn.classList.remove('is-loading'); }
      }
      return;
    }

    const id = Math.max(0, ...DB.employees.map((x) => x.id)) + 1;
    const empNo = 'ZH' + String(id).padStart(4, '0');
    const e = {
      id, empNo, name, gender: '男', deptId, dept: dept ? dept.name : '未分配', position,
      level: payload.level, status: '试用', hireDate, birthday: '—',
      phone, email: payload.email || '—', edu: payload.education || '—',
      idCard: '—', address: '—', emergency: { name: '—', rel: '—', phone: '—' },
      contract: { no: '未签订', type: '未签订', start: '—', end: '—', status: '未签订' },
      salary: { base: 0, post: 0, perf: 0, allowance: 0 },
      managerId: dept ? dept.managerId : null, avatar: '#0c6e5c', initial: name.slice(0, 1),
    };
    DB.employees.push(e);
    U.closeModal();
    toast(`已为 ${name} 建档（演示数据，刷新后丢失），工号 ${empNo}`);
    state.page = 'employees'; state.pageNo = 1; render();
  }

  async function saveEdit(id) {
    const e = DB.byId(Number(id));
    const form = $('#edit-form');
    const readField = (name) => {
      const el = form ? form.querySelector(`[name="${name}"]`) : null;
      return el ? el.value.trim() : '';
    };

    if (form && state.role !== 'HR' && state.role !== 'ADMIN' && e.id === me().id) {
      const phone = readField('phone');
      const email = readField('email');
      const emergencyPhone = readField('emergencyPhone');
      if (phone && !/^1[3-9]\d{9}$/.test(phone)) { toast('请填写正确的 11 位手机号', 'bad'); return; }
      if (email && !/^[^\s@]+@[^\s@]+\.[A-Za-z]{2,}$/.test(email)) { toast('邮箱格式不正确', 'bad'); return; }
      if (emergencyPhone && !/^1[3-9]\d{9}$/.test(emergencyPhone)) { toast('紧急联系人电话格式不正确', 'bad'); return; }

      const payload = {
        phone, email,
        address: readField('address'),
        emergencyName: readField('emergencyName'),
        emergencyRel: readField('emergencyRel'),
        emergencyPhone,
      };
      if (window.LIVE && LIVE.available) {
        try {
          const updated = await LIVE.updateProfile(payload);
          U.closeModal();
          toast('个人信息已保存');
          render();
          openEmployee(e.id, 'basic');
          return updated;
        } catch (err) {
          toast(err.message || '保存失败', 'bad');
          return;
        }
      }
      e.phone = payload.phone || e.phone;
      e.email = payload.email || e.email;
      e.address = payload.address;
      e.emergency = { name: payload.emergencyName, rel: payload.emergencyRel, phone: payload.emergencyPhone };
      U.closeModal();
      toast('个人信息已保存');
      render();
      openEmployee(e.id, 'basic');
      return;
    }

    if (form && window.HR && HR.available && e.realId) {
      const deptId = readField('dept');
      const dept = DB.deptOf(Number(deptId));
      const payload = {
        name: readField('name'),
        phone: readField('phone') || null,
        email: readField('email') || null,
        deptId,
        deptName: dept ? dept.name : '',
        position: readField('position'),
        level: readField('level'),
        status: readField('status'),
        reason: readField('reason'),
      };
      try {
        await HR.update(e.realId, payload);
      } catch (err) {
        toast(err.message || '保存失败', 'bad');
        if (err.field) {
          const el = form.querySelector(`[name="${err.field}"]`);
          if (el) { el.classList.add('invalid'); el.closest('.field').classList.add('is-invalid'); }
        }
        return;
      }
      U.closeModal();
      toast('档案已更新，变更已同步到员工档案');
      render();
      openEmployee(e.id, 'basic');
      return;
    }
    if (form) {
      e.name = readField('name') || e.name;
      e.phone = readField('phone') || e.phone;
      e.deptId = Number(readField('dept'));
      e.dept = DB.deptOf(e.deptId).name;
      e.position = readField('position') || e.position;
      e.level = readField('level');
      e.status = readField('status');
      e.initial = e.name.slice(0, 1);
    }
    U.closeModal();
    toast('档案已更新，变更已写入操作日志');
    render();
    openEmployee(e.id, 'basic');
  }

  async function submitLeave() {
    const form = $('#leave-form');
    const q = (name) => form.querySelector(`[name="${name}"]`);
    const reasonEl = q('reason');
    const reason = reasonEl.value.trim();
    if (reason.length < 6) { reasonEl.closest('.field').classList.add('is-invalid'); reasonEl.classList.add('invalid'); return; }
    const type = q('type').value;
    const start = q('start').value, end = q('end').value;
    if (!start || !end) { toast('请选择请假起止日期', 'bad'); return; }
    if (end < start) { toast('结束日期不能早于开始日期', 'bad'); return; }
    const halfEl = q('half');
    const half = Boolean(halfEl && halfEl.checked) && start === end;

    if (window.LIVE && LIVE.available) {
      try {
        await LIVE.applyLeave({ type, startDate: start, endDate: end, half, reason });
        U.closeModal();
        toast('请假申请已提交，等待部门经理审批');
        if (state.role === 'EMPLOYEE') { state.page = 'my-leave'; }
        else { state.page = 'leave'; state.tabLeave = 'mine'; }
        render();
      } catch (err) {
        toast(err.message || '提交失败，请稍后重试', 'bad');
      }
      return;
    }

    const lv = {
      id: 'LV' + start.replace(/-/g, '') + String(Math.floor(Math.random() * 9000 + 1000)),
      empId: me().id, type, start, end,
      days: Number(form.days && form.days.value) || 1, half, reason,
      status: '待部门经理', appliedAt: '2026-11-12 18:40',
      records: [{ role: '部门经理', name: DB.byId(me().managerId === me().id ? 1 : me().managerId).name, action: '待处理', time: '', comment: '' }]
    };
    DB.leaves.unshift(lv);
    U.closeModal();
    toast('请假申请已提交，等待部门经理审批');
    if (state.role === 'EMPLOYEE') { state.page = 'my-leave'; }
    else { state.page = 'leave'; state.tabLeave = 'mine'; }
    render();
  }

  async function confirmApprove(id) {
    const l = DB.leaves.find((x) => x.id === id);
    if (!l) return;
    const box = $('#approve-comment');
    const comment = ((box && box.value) || '同意。').trim();
    const managerStage = l.status === '待部门经理';
    const empName = (DB.byId(l.empId) || {}).name || '该员工';
    if (window.HR && HR.available && l.status === '待HR' && l.realId) {
      try {
        await HR.decide(l.realId, 'approve', comment);
      } catch (err) {
        toast(err.message || '审批失败，请稍后重试', 'bad');
        return;
      }
      U.closeModal();
      toast(`已通过 ${empName} 的请假申请，余额已扣减`);
      render();
      return;
    }
    if (window.MGR && MGR.available && l.realId) {
      try {
        await MGR.decide(l.realId, 'approve', comment);
      } catch (err) {
        toast(err.message || '审批失败，请稍后重试', 'bad');
        return;
      }
      U.closeModal();
      toast(managerStage ? `已通过，${empName}的申请转人事终审` : `已通过 ${empName} 的申请`);
      render();
      return;
    }
    const idx = l.records.findIndex((r) => r.action === '待处理');
    if (idx >= 0) l.records[idx] = Object.assign({}, l.records[idx], { action: '通过', time: '2026-11-12 18:36', comment });
    if (managerStage) {
      if (!l.records.some((r) => r.role === '人事专员')) l.records.push({ role: '人事专员', name: '林澈', action: '待处理', time: '', comment: '' });
      l.status = '待HR';
    } else {
      l.status = '已通过';
    }
    U.closeModal();
    toast(managerStage ? `已通过，${empName}的申请转人事终审` : `已通过 ${empName} 的申请`);
    render();
  }

  async function confirmReject(id) {
    const box = $('#reject-reason');
    const reason = (box.value || '').trim();
    if (!reason) { box.classList.add('invalid'); box.closest('.field').classList.add('is-invalid'); return; }
    const l = DB.leaves.find((x) => x.id === id);
    if (!l) return;
    if (window.HR && HR.available && l.status === '待HR' && l.realId) {
      try {
        await HR.decide(l.realId, 'reject', reason);
      } catch (err) {
        toast(err.message || '驳回失败，请稍后重试', 'bad');
        return;
      }
      U.closeModal();
      toast('已驳回申请，原因已同步给申请人', 'bad');
      render();
      return;
    }
    if (window.MGR && MGR.available && l.realId) {
      try {
        await MGR.decide(l.realId, 'reject', reason);
      } catch (err) {
        toast(err.message || '驳回失败，请稍后重试', 'bad');
        return;
      }
      U.closeModal();
      toast('已驳回申请，原因已同步给申请人', 'bad');
      render();
      return;
    }
    l.status = '已驳回';
    const idx = l.records.findIndex((r) => r.action === '待处理');
    if (idx >= 0) l.records[idx] = Object.assign({}, l.records[idx], { action: '驳回', time: '2026-11-12 18:36', comment: reason });
    U.closeModal();
    toast('已驳回申请，原因已同步给申请人', 'bad');
    render();
  }

  /* ---------------- session ---------------- */
  function applySessionUser(user) {
    sessionUser = user;
    const role = DB.users[user.role] ? user.role : 'EMPLOYEE';
    state.role = role;
    const persona = DB.users[role];
    const emp = DB.byId(persona.empId);
    if (emp && user.name) {
      emp.name = user.name;
      emp.initial = user.name.slice(0, 1);
      if (user.email) emp.email = user.email;
      if (user.phone) emp.phone = user.phone;
    }
    if (user.name) persona.name = user.name;
    if (user.email || user.phone) persona.account = user.email || user.phone;
  }

  async function logout() {
    U.closePop && U.closePop();
    if (window.AI) window.AI.close();
    try {
      await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin', headers: { Accept: 'application/json' } });
    } catch (e) { /* 网络失败也回登录页 */ }
    location.replace('/login');
  }

  /* ---------------- palette ---------------- */
  const palette = { open: false, items: [], index: 0 };
  function paletteData() {
    const nav = DB.navFor(state.role).flatMap((g) => g.items.map((it) => ({ type: '页面', label: it.label, sub: g.group, icon: it.icon, act: { page: it.key } })));
    const canManage = state.role === 'HR' || state.role === 'ADMIN';
    const canSeeTeam = state.role === 'MANAGER';
    const visible = window.VIEWS.scopeEmps(state.role).filter((e) => canManage || canSeeTeam || e.id === me().id);
    const emps = visible.map((e) => ({ type: '员工', label: e.name, sub: `${e.dept} · ${e.position}`, icon: 'user', act: { emp: e.id } }));
    const actions = [];
    if (canManage) actions.push({ type: '操作', label: '新增员工', sub: '员工管理', icon: 'plus', act: { do: 'new-employee' } });
    actions.push({ type: '操作', label: '发起请假申请', sub: '请假审批', icon: 'calendar', act: { do: 'new-leave' } });
    return [...emps.slice(0, 8), ...nav, ...actions];
  }
  function openPalette() {
    palette.items = paletteData();
    palette.index = 0;
    palette.open = true;
    $('#palette').hidden = false;
    renderPalette('');
    setTimeout(() => $('#palette-input').focus(), 20);
  }
  function closePalette() {
    palette.open = false;
    $('#palette').hidden = true;
    $('#palette-input').value = '';
  }
  function renderPalette(q) {
    const list = palette.items.filter((i) => !q || (i.label + i.sub + i.type).toLowerCase().includes(q.toLowerCase()));
    palette.filtered = list;
    palette.index = Math.min(palette.index, Math.max(0, list.length - 1));
    let lastType = '';
    $('#palette-body').innerHTML = list.length ? list.map((i, idx) => {
      const head = i.type !== lastType ? `<p class="palette-group">${i.type}</p>` : '';
      lastType = i.type;
      return head + `<button class="palette-item ${idx === palette.index ? 'is-sel' : ''}" data-idx="${idx}">
        <span class="pi-ico">${icon(i.icon)}</span>
        <span><b>${i.label}</b><small>${i.sub}</small></span>
        <span class="pi-meta">${i.type === '员工' ? '打开档案' : '前往'}</span>
      </button>`;
    }).join('') : `${U.empty('没有找到匹配项', '试试员工姓名、工号或页面名称')}`;
  }
  function choosePalette(idx) {
    const item = palette.filtered[idx];
    if (!item) return;
    closePalette();
    if (item.act.page) go(item.act.page);
    else if (item.act.emp) openEmployee(item.act.emp);
    else if (item.act.do) handleAct({ dataset: { act: item.act.do } }, null);
  }

  /* ---------------- popovers ---------------- */
  function showNotifications(anchor) {
    const live = notifStore.loaded;
    const list = live ? notifStore.list : (DB.notifications || []);
    const unread = live ? notifStore.unread : list.filter((n) => !n.read).length;
    U.popover(anchor, `<div class="pop-menu-head"><b>通知中心</b><small>${unread} 条未读 · 仅显示最近 50 条</small></div>
      <div class="notif-list">${list.length ? list.map((n) => `<button class="notif ${n.read ? 'is-read' : ''}" data-act="${live ? 'read-notif' : (n.page ? 'goto' : 'toast')}" data-id="${n.id || ''}" data-val="${n.page || ''}" data-msg="${n.title}">
        <span class="notif-ico ${n.type}">${icon(n.icon || 'bell')}</span>
        <span><b>${n.title}</b><small>${n.desc || ''}${n.time ? ' · ' + n.time : ''}</small></span>
      </button>`).join('') : `<div class="notif-empty">暂无新通知</div>`}</div>
      <div class="pop-sep"></div>
      <button class="pop-item" data-act="read-all-notif">${icon('check')}全部标为已读</button>`);
  }
  function showUserMenu(anchor) {
    const m = me();
    const account = (sessionUser && (sessionUser.username || sessionUser.email || sessionUser.phone)) || DB.users[state.role].account;
    U.popover(anchor, `<div class="pop-menu-head"><b>${m.name}</b><small>${account} · ${DB.roles[state.role].label}</small></div>
      <button class="pop-item" data-act="view-employee" data-id="${m.id}">${icon('user')}个人中心<span class="pop-kbd">⌘P</span></button>
      <a class="pop-item" href="/account">${icon('shield')}账号与安全</a>
      <button class="pop-item" data-act="change-password">${icon('lock')}修改密码</button>
      <button class="pop-item" data-act="toast" data-msg="已打开偏好设置">${icon('sliders')}偏好设置</button>
      <div class="pop-sep"></div>
      <button class="pop-item danger" data-act="logout">${icon('logout')}退出登录</button>`);
  }

  /* ---------------- wiring ---------------- */
  function wire() {
    document.addEventListener('click', (e) => {
      const closeEl = e.target.closest('[data-close]');
      if (closeEl) {
        if (closeEl.dataset.close === 'modal') U.closeModal();
        if (closeEl.dataset.close === 'drawer') U.closeDrawer();
        return;
      }
      if (e.target.classList.contains('scrim')) {
        U.closeDrawer();
        $('.app').classList.remove('is-nav-open');
        return;
      }
      // 移动端抽屉导航：点内容区（含遮罩）或顶栏其它控件即收起
      if ($('.app').classList.contains('is-nav-open') &&
          !e.target.closest('.sidebar') && !e.target.closest('#btn-nav')) {
        $('.app').classList.remove('is-nav-open');
      }
      const el = e.target.closest('[data-act]');
      if (el) { handleAct(el, e); return; }

      if (e.target.closest('#btn-collapse')) { setCollapsed(!$('.app').classList.contains('is-collapsed'), true); return; }
      if (e.target.closest('#btn-nav')) { $('.app').classList.toggle('is-nav-open'); return; }
      if (e.target.closest('#btn-bell')) { showNotifications($('#btn-bell')); return; }
      if (e.target.closest('#btn-user') || e.target.closest('#btn-user-top')) { showUserMenu(e.target.closest('#btn-user') || e.target.closest('#btn-user-top')); return; }
      if (e.target.closest('#btn-search')) { openPalette(); return; }
      if (e.target.closest('#btn-ai')) { window.AI && window.AI.toggle(); return; }
      if (e.target.closest('#btn-ai-entry')) { window.AI && window.AI.open(); return; }
      if (e.target.closest('#ai-close')) { window.AI && window.AI.close(); return; }
      if (e.target.closest('#ai-new')) { window.AI && window.AI.reset(); return; }
    });

    document.addEventListener('change', (e) => {
      const sel = e.target.closest('[data-filter]');
      if (!sel) return;
      const key = sel.dataset.filter;
      if (key === 'dept') { state.dept = sel.value; state.pageNo = 1; render(); }
      if (key === 'status') { state.status = sel.value; state.pageNo = 1; render(); }
      if (key === 'attDate') { state.attDate = sel.value; render(); }
      if (key === 'attStatus') { state.attStatus = sel.value; render(); }
      if (key === 'leaveStatus') { state.leaveStatus = sel.value; render(); }
    });

    const onSearch = U.debounce((v) => {
      state.q = v; state.pageNo = 1;
      render();
      const input = $('#emp-q');
      if (input) { input.focus(); input.setSelectionRange(input.value.length, input.value.length); }
    }, 260);
    document.addEventListener('input', (e) => {
      if (e.target.id === 'emp-q') onSearch(e.target.value);
    });

    document.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); palette.open ? closePalette() : openPalette(); return; }
      if (e.key === 'Escape') {
        if (palette.open) closePalette();
        else if ($('#modal-root').classList.contains('is-on')) U.closeModal();
        else if ($('#drawer').classList.contains('is-open')) U.closeDrawer();
        else { U.closePop(); $('.app').classList.remove('is-nav-open'); }
      }
      if (palette.open) {
        if (e.key === 'ArrowDown') { e.preventDefault(); palette.index = Math.min(palette.index + 1, palette.filtered.length - 1); renderPalette($('#palette-input').value); }
        if (e.key === 'ArrowUp') { e.preventDefault(); palette.index = Math.max(palette.index - 1, 0); renderPalette($('#palette-input').value); }
        if (e.key === 'Enter') { e.preventDefault(); choosePalette(palette.index); }
      }
    });

    document.addEventListener('input', (e) => {
      if (e.target.id === 'palette-input') { palette.index = 0; renderPalette(e.target.value); }
    });
    document.addEventListener('click', (e) => {
      const item = e.target.closest('.palette-item');
      if (item && palette.open) { choosePalette(Number(item.dataset.idx)); return; }
      if (e.target.classList.contains('palette-scrim')) closePalette();
    });

    /* tweaks */
    $('#tweaks-trigger').addEventListener('click', () => $('#tweaks').classList.toggle('is-open'));
    $('#tweaks-close').addEventListener('click', () => $('#tweaks').classList.remove('is-open'));
    $('#tw-accent').addEventListener('click', (e) => {
      const b = e.target.closest('[data-accent]');
      if (!b) return;
      savePrefs({ accent: b.dataset.accent });
      toast('主色已切换为 ' + b.querySelector('span').textContent);
    });
    $('#tw-density').addEventListener('click', (e) => {
      const b = e.target.closest('[data-val]');
      if (!b) return;
      savePrefs({ density: b.dataset.val });
    });
    $('#tw-sidebar').addEventListener('click', (e) => {
      const b = e.target.closest('[data-val]');
      if (!b) return;
      savePrefs({ sidebar: b.dataset.val });
    });
    /* tweaks */
    $('#tw-motion').addEventListener('change', (e) => savePrefs({ motion: e.target.checked }));

    /* ai form */
    const aiForm = $('#ai-form');
    aiForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const t = $('#ai-text');
      const v = t.value.trim();
      if (!v) return;
      window.AI && window.AI.send(v);
      t.value = '';
      t.style.height = 'auto';
    });
    $('#ai-text').addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); aiForm.requestSubmit(); }
    });
    $('#ai-text').addEventListener('input', (e) => {
      e.target.style.height = 'auto';
      e.target.style.height = Math.min(e.target.scrollHeight, 110) + 'px';
    });

    window.addEventListener('resize', () => U.closePop());
  }

  /* ---------------- boot ---------------- */
  async function boot() {
    let user = null;
    try {
      const res = await fetch('/api/auth/me', { credentials: 'same-origin', headers: { Accept: 'application/json' } });
      if (res.ok) user = (await res.json()).user;
    } catch (e) {
      /* 网络异常按未登录处理 */
    }
    if (!user) {
      location.replace('/login?next=' + encodeURIComponent('/app'));
      return;
    }
    applySessionUser(user);
    const wantPage = new URLSearchParams(location.search).get('page');
    if (wantPage && DB.navFor(state.role).some((g) => g.items.some((it) => it.key === wantPage))) {
      state.page = wantPage;
      state.pageNo = 1;
      try { history.replaceState(null, '', '/app'); } catch (err) { /* ignore */ }
    }
    if (window.LIVE && state.role !== 'GM') {
      try { await LIVE.load(); } catch (err) { /* 接口异常时退回演示数据 */ }
      if (window.LIVE.available) LIVE.refreshBadge();
    }
    if (window.MGR && state.role === 'MANAGER') {
      try { await MGR.load(); } catch (err) { /* 经理数据异常时退回演示数据 */ }
    }
    if (window.HR && (state.role === 'HR' || state.role === 'ADMIN' || state.role === 'FINANCE')) {
      try { await HR.load(); } catch (err) { /* 人事数据异常时退回演示数据 */ }
    }
    if (window.ADM && state.role === 'ADMIN') {
      try { await ADM.load(); } catch (err) { /* 运维数据异常时退回演示数据 */ }
    }
    if (window.GM && state.role === 'GM') {
      try { await GM.load(); } catch (err) { /* 经营数据异常时页面给出重试 */ }
    }
    if (window.ORG) {
      try {
        await ORG.load();
        if (state.role === 'HR' || state.role === 'ADMIN') await ORG.loadAdmin();
      } catch (err) { /* 组织数据异常时退回演示数据 */ }
    }
    applyPrefs();
    ensurePage();
    if (window.NOTICE) {
      try {
        await NOTICE.load();
        if (NOTICE.isManager()) await NOTICE.loadManage();
      } catch (err) { /* 公告异常时退回演示数据 */ }
    }
    await loadNotifications();
    updateDemoBadge();
    state.entered = true;
    render();
    wire();
    if (window.AI) window.AI.init();
    const loginEl = $('#login');
    if (loginEl) loginEl.hidden = true;
    setTimeout(() => toast(`欢迎回来，${user.name} · ${DB.roles[state.role].label}`), 320);
    if (window.AI) window.AI.greet();
  }

  document.addEventListener('DOMContentLoaded', boot);
  window.APP = { state, go, render, logout, openEmployee, openLeave };
})();
