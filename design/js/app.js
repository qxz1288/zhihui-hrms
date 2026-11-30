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
    q: '', dept: 'all', status: 'all', pageNo: 1,
    tabAtt: 'record', tabLeave: 'pending', tabSalary: 'payroll', tabReport: 'people', tabSettings: 'users',
    attDate: DB.today, attStatus: 'all', attMonth: '2026-11', salaryMonth: '2026-11',
    orgDept: 3, calDay: DB.today,
    entered: false
  };
  window.APPST = state;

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
      if (use) use.setAttribute('href', collapsed ? '#i-chev-right' : '#i-panel');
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

  function renderShell() {
    const m = me();
    $('#side-name').textContent = m.name;
    $('#side-role').textContent = `${DB.users[state.role].roleLabel} · ${DB.users[state.role].roleTag}`;
    $('#side-avatar').textContent = m.initial;
    $('#side-avatar').style.setProperty('--av', 'rgba(224,174,106,.16)');
    $('#top-name').textContent = m.name;
    $('#top-role').textContent = DB.users[state.role].roleTag;
    $('#top-avatar').textContent = m.initial;
    $('#top-date').textContent = DB.todayLabel;
    $('#ai-scope').textContent = `以 ${m.name} 的身份执行 · 权限 ${DB.users[state.role].roleTag}`;
    $$('#tw-role button').forEach((b) => b.classList.toggle('is-on', b.dataset.role === state.role));
  }

  function render() {
    const meta = DB.PAGE_META[state.page] || DB.PAGE_META.dashboard;
    $('#crumb-parent').textContent = meta.parent;
    $('#crumb-current').textContent = meta.title;
    renderNav();
    renderShell();
    const view = $('#view');
    view.innerHTML = window.VIEWS.render(state);
    view.scrollTop = 0;
    if (window.AI) window.AI.setRole(state.role);
  }

  function go(page) {
    state.page = page;
    state.pageNo = 1;
    state.q = '';
    $('.app').classList.remove('is-nav-open');
    render();
  }

  function ensurePage() {
    const allowed = DB.navFor(state.role).some((g) => g.items.some((it) => it.key === state.page));
    if (!allowed) { state.page = 'dashboard'; state.pageNo = 1; }
  }

  /* ---------------- drawer / modal builders ---------------- */
  function openEmployee(id, tab) {
    const e = DB.byId(Number(id));
    if (!e) return;
    U.openDrawer({
      eyebrow: 'Employee file / 员工档案',
      title: `${e.name}`,
      sub: `${e.dept} · ${e.position} · ${e.empNo}`,
      actions: window.VIEWS.empDrawerActions(e),
      body: window.VIEWS.empDrawerBody(e, tab || 'basic'),
      foot: `<button class="btn" data-close="drawer">关闭</button><div class="grow"></div>
        <button class="btn" data-act="toast" data-msg="已发起调岗流程（演示）">${icon('refresh')}发起调岗</button>
        <button class="btn primary" data-act="edit-employee" data-id="${e.id}">${icon('edit')}编辑档案</button>`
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
        <button class="btn" data-act="toast" data-msg="工资条 PDF 已开始下载（演示）">${icon('download')}下载 PDF</button>
        <button class="btn primary" data-act="toast" data-msg="已发送至企业邮箱">${icon('mail')}发送邮件</button>`
    });
  }

  function modalNewEmployee() {
    const deptOpts = DB.depts.filter((d) => d.parentId === 0).map((d) => `<option value="${d.id}">${d.name}</option>`).join('');
    U.openModal({
      title: '新增员工', sub: '带 * 为必填项 · 工号将按部门前缀自动生成', wide: true,
      body: `<form id="emp-form" class="form-grid">
          <label class="field"><span>姓名 <em>*</em></span><div class="inp"><input name="name" placeholder="请输入真实姓名" autocomplete="off"></div><p class="form-err">请输入姓名</p></label>
          <label class="field"><span>手机号 <em>*</em></span><div class="inp"><input name="phone" placeholder="11 位手机号" maxlength="11"></div><p class="form-hint">格式 1[3-9] 开头，共 11 位</p></label>
          <label class="field"><span>部门 <em>*</em></span><div class="inp select-wrap"><select name="dept">${deptOpts}</select></div></label>
          <label class="field"><span>岗位 <em>*</em></span><div class="inp"><input name="position" placeholder="如：前端工程师"></div></label>
          <label class="field"><span>入职日期 <em>*</em></span><div class="inp"><input name="hireDate" type="date" value="2026-11-18"></div></label>
          <label class="field"><span>职级</span><div class="inp select-wrap"><select name="level">${['P3', 'P4', 'P5', 'P6', 'P7', 'M3', 'M4'].map((l) => `<option>${l}</option>`).join('')}</select></div></label>
          <label class="field"><span>学历</span><div class="inp select-wrap"><select name="edu"><option>本科</option><option>硕士</option><option>大专</option></select></div></label>
          <label class="field"><span>企业邮箱</span><div class="inp"><input name="email" placeholder="自动生成或手动填写"></div></label>
          <label class="field span-2"><span>备注</span><textarea class="ta" name="note" placeholder="入职来源、背调情况等（选填）"></textarea></label>
        </form>`,
      foot: `<span class="faint" style="font-size:11.5px">${icon('lock')} 保存后自动创建登录账号并发送入职通知</span><div class="grow"></div>
        <button class="btn" data-close="modal">取消</button><button class="btn primary" data-act="save-employee">${icon('check')}保存并建档</button>`
    });
  }

  function modalEditEmployee(id) {
    const e = DB.byId(Number(id));
    const deptOpts = DB.depts.map((d) => `<option value="${d.id}" ${d.id === e.deptId ? 'selected' : ''}>${d.name}</option>`).join('');
    U.openModal({
      title: `编辑档案 · ${e.name}`, sub: `${e.empNo} · 变更将记入操作日志`,
      body: `<form class="form-grid" id="edit-form">
          <label class="field"><span>姓名</span><div class="inp"><input name="name" value="${esc(e.name)}"></div></label>
          <label class="field"><span>手机号</span><div class="inp"><input name="phone" value="${e.phone}"></div></label>
          <label class="field"><span>部门</span><div class="inp select-wrap"><select name="dept">${deptOpts}</select></div></label>
          <label class="field"><span>岗位</span><div class="inp"><input name="position" value="${esc(e.position)}"></div></label>
          <label class="field"><span>职级</span><div class="inp select-wrap"><select name="level">${['P3', 'P4', 'P5', 'P6', 'P7', 'P8', 'M3', 'M4', 'M5'].map((l) => `<option ${l === e.level ? 'selected' : ''}>${l}</option>`).join('')}</select></div></label>
          <label class="field"><span>员工状态</span><div class="inp select-wrap"><select name="status">${['在职', '试用', '待离职', '离职'].map((s) => `<option ${s === e.status ? 'selected' : ''}>${s}</option>`).join('')}</select></div></label>
          <label class="field span-2"><span>备注</span><textarea class="ta" placeholder="变更原因（必填）">岗位职责调整</textarea></label>
        </form>`,
      foot: `<button class="btn" data-close="modal">取消</button><div class="grow"></div><button class="btn primary" data-act="save-edit" data-id="${e.id}">${icon('check')}保存变更</button>`
    });
  }

  function modalLeave() {
    const types = DB.leaveTypes.map((t) => `<option value="${t.key}">${t.label}</option>`).join('');
    const bal = DB.balanceOf(me().id);
    U.openModal({
      title: '发起请假申请', sub: '两级审批：部门经理 → 人事 · 提交后可在「我的请假」查看进度',
      body: `<form class="form-grid" id="leave-form">
          <label class="field"><span>请假类型 <em>*</em></span><div class="inp select-wrap"><select name="type">${types}</select></div></label>
          <label class="field"><span>时长（天） <em>*</em></span><div class="inp"><input name="days" value="1" inputmode="decimal"></div><p class="form-hint">年假余额 ${bal.annual.total - bal.annual.used} 天 · 最小单位 0.5 天</p></label>
          <label class="field"><span>开始日期 <em>*</em></span><div class="inp"><input name="start" type="date" value="2026-11-18"></div></label>
          <label class="field"><span>结束日期 <em>*</em></span><div class="inp"><input name="end" type="date" value="2026-11-18"></div></label>
          <label class="field span-2"><span>请假事由 <em>*</em></span><textarea class="ta" name="reason" placeholder="请说明请假原因与工作交接安排"></textarea><p class="form-err">请填写请假事由（至少 6 个字）</p></label>
          <label class="check span-2"><input type="checkbox" name="handover" checked><span>已完成工作交接，并同步直属上级</span></label>
        </form>`,
      foot: `<span class="faint" style="font-size:11.5px">${icon('alert')} 提交后将占用对应假期额度</span><div class="grow"></div>
        <button class="btn" data-close="modal">取消</button><button class="btn primary" data-act="submit-leave">${icon('send')}提交申请</button>`
    });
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
    U.openModal({
      title: '处理考勤异常', sub: `${e.name} · ${date} · ${rec.status}`,
      body: `<div class="modal-summary">
          <div><span>上班打卡</span><b class="mono">${rec.in}</b></div><div><span>下班打卡</span><b class="mono">${rec.out}</b></div>
          <div><span>异常说明</span><b>${rec.note || (rec.lateMin ? '迟到 ' + rec.lateMin + ' 分钟' : '—')}</b></div><div><span>部门</span><b>${e.dept}</b></div>
        </div>
        <label class="field" style="margin-top:14px"><span>处理方式</span><div class="inp select-wrap"><select id="abn-type"><option>补卡（视为正常）</option><option>记为迟到</option><option>记为事假 0.5 天</option><option>忽略本次异常</option></select></div></label>
        <label class="field"><span>处理说明</span><textarea class="ta" placeholder="如：地铁故障，已提供延误证明">系统故障导致下班未能打卡，已核实。</textarea></label>`,
      foot: `<button class="btn" data-close="modal">取消</button><div class="grow"></div><button class="btn primary" data-act="confirm-abnormal">${icon('check')}确认处理</button>`
    });
  }

  function modalImport() {
    U.openModal({
      title: '导入员工花名册', sub: '支持 .xlsx / .csv，单次最多 200 行',
      body: `<div class="dropzone" data-act="toast" data-msg="演示环境：请选择本地文件">
          ${icon('upload')}<b>点击选择文件，或拖拽到此处</b><small>模板包含：姓名、手机号、部门、岗位、入职日期、职级</small>
        </div>
        <div class="import-steps">
          <div><b>1</b><span>下载模板并填写</span></div><div><b>2</b><span>上传并校验字段</span></div><div><b>3</b><span>确认后批量建档</span></div>
        </div>
        <p class="mini-note">${icon('alert')} 工号重复、手机号格式错误将在校验阶段标红，不会写入数据库。</p>`,
      foot: `<button class="btn" data-act="toast" data-msg="模板已开始下载">${icon('download')}下载模板</button><div class="grow"></div>
        <button class="btn" data-close="modal">取消</button><button class="btn primary" data-act="toast" data-msg="已校验 0 条：请先选择文件">开始校验</button>`
    });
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
      case 'salary-month': state.salaryMonth = val; render(); break;
      case 'org-dept': state.orgDept = Number(el.dataset.id); render(); break;
      case 'cal-day': state.calDay = val; render(); break;
      case 'view-employee': openEmployee(el.dataset.id); break;
      case 'edit-employee': U.closeDrawer(); modalEditEmployee(el.dataset.id); break;
      case 'view-leave': openLeave(el.dataset.id); break;
      case 'view-payslip': openPayslip(el.dataset.id, el.dataset.month); break;
      case 'drawer-tab': openEmployee(el.dataset.id, val); break;
      case 'row-more': {
        const emp = DB.byId(Number(el.dataset.id));
        U.popover(el, `<div class="pop-menu-head"><b>${emp.name}</b><small>${emp.empNo} · ${emp.dept}</small></div>
          <button class="pop-item" data-act="view-employee" data-id="${emp.id}">${icon('file')}查看档案</button>
          <button class="pop-item" data-act="edit-employee" data-id="${emp.id}">${icon('edit')}编辑信息</button>
          <button class="pop-item" data-act="toast" data-msg="已发起调岗流程">${icon('refresh')}调岗 / 转正</button>
          <button class="pop-item" data-act="toast" data-msg="离职流程已发起，待部门经理确认">${icon('logout')}发起离职</button>
          <div class="pop-sep"></div>
          <button class="pop-item danger" data-act="toast" data-msg="演示环境：删除需二次授权">${icon('x')}删除档案</button>`);
        break;
      }
      case 'new-employee': modalNewEmployee(); break;
      case 'import': modalImport(); break;
      case 'export-report': toast('报表已生成，开始下载（演示环境不产生真实文件）'); break;
      case 'toast': toast(el.dataset.msg || '操作成功'); break;
      case 'open-ai': if (window.AI) window.AI.open(); break;
      case 'punch': toast('下班打卡成功 · 智汇科技-A座（演示）'); break;
      case 'new-leave': modalLeave(); break;
      case 'approve-leave': U.closeDrawer(); modalApprove(el.dataset.id); break;
      case 'reject-leave': U.closeDrawer(); modalReject(el.dataset.id); break;
      case 'handle-abnormal': modalAbnormal(el.dataset.id, el.dataset.date); break;
      case 'save-employee': saveEmployee(); break;
      case 'save-edit': saveEdit(el.dataset.id); break;
      case 'submit-leave': submitLeave(); break;
      case 'confirm-approve': confirmApprove(el.dataset.id); break;
      case 'confirm-reject': confirmReject(el.dataset.id); break;
      case 'confirm-abnormal': U.closeModal(); toast('异常已处理，考勤月汇总将同步更新'); render(); break;
      case 'toggle-nav': $('.app').classList.toggle('is-nav-open'); break;
      case 'logout': logout(); break;
      default: break;
    }
  }

  function saveEmployee() {
    const form = $('#emp-form');
    const name = form.name.value.trim();
    if (!name) { form.name.closest('.field').classList.add('is-invalid'); form.name.closest('.inp').classList.add('invalid'); return; }
    const deptId = Number(form.dept.value);
    const d = DB.deptOf(deptId);
    const id = Math.max(...DB.employees.map((x) => x.id)) + 1;
    const empNo = 'ZH' + String(id).padStart(4, '0');
    const e = {
      id, empNo, name, gender: '男', deptId, dept: d.name, position: form.position.value.trim() || '待定',
      level: form.level.value, status: '试用', hireDate: form.hireDate.value, birthday: '1999-01-01',
      phone: form.phone.value.trim() || '13800000000', phoneMask: '', email: form.email.value.trim() || 'new@zhihui-tech.com',
      account: 'new.' + id, edu: form.edu.value, school: '—', major: '—', idCard: '330106199901010000',
      address: '杭州市余杭区', emergency: { name: '—', rel: '—', phone: '—' },
      contract: { no: 'HT2026' + String(id).padStart(4, '0'), type: '固定期限', start: form.hireDate.value, end: '2029-12-31' },
      salary: { base: 12000, post: 2000, perf: 1500, allowance: 600 },
      managerId: d.managerId, avatar: '#0c6e5c', avatarBg: '#e4f1ec', initial: name.slice(0, 1)
    };
    DB.employees.push(e);
    U.closeModal();
    toast(`已为 ${name} 建档，账号 ${empNo} 已创建`);
    state.page = 'employees'; state.pageNo = 1; render();
  }

  function saveEdit(id) {
    const e = DB.byId(Number(id));
    const form = $('#edit-form');
    if (form) {
      e.name = form.name.value.trim() || e.name;
      e.phone = form.phone.value.trim() || e.phone;
      e.deptId = Number(form.dept.value);
      e.dept = DB.deptOf(e.deptId).name;
      e.position = form.position.value.trim() || e.position;
      e.level = form.level.value;
      e.status = form.status.value;
      e.initial = e.name.slice(0, 1);
    }
    U.closeModal();
    toast('档案已更新，变更已写入操作日志');
    render();
    openEmployee(e.id, 'basic');
  }

  function submitLeave() {
    const form = $('#leave-form');
    const reason = form.reason.value.trim();
    if (reason.length < 6) { form.reason.closest('.field').classList.add('is-invalid'); form.reason.classList.add('invalid'); return; }
    const type = form.type.value;
    const start = form.start.value, end = form.end.value;
    const lv = {
      id: 'LV' + start.replace(/-/g, '') + String(Math.floor(Math.random() * 9000 + 1000)),
      empId: me().id, type, start, end,
      days: Number(form.days.value) || 1, half: false, reason,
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

  function confirmApprove(id) {
    const l = DB.leaves.find((x) => x.id === id);
    const box = $('#approve-comment');
    const comment = ((box && box.value) || '同意。').trim();
    const managerStage = l.status === '待部门经理';
    const idx = l.records.findIndex((r) => r.action === '待处理');
    if (idx >= 0) l.records[idx] = Object.assign({}, l.records[idx], { action: '通过', time: '2026-11-12 18:36', comment });
    if (managerStage) {
      if (!l.records.some((r) => r.role === '人事专员')) l.records.push({ role: '人事专员', name: '林澈', action: '待处理', time: '', comment: '' });
      l.status = '待HR';
    } else {
      l.status = '已通过';
    }
    U.closeModal();
    toast(managerStage ? `已通过，${DB.byId(l.empId).name}的申请转人事终审` : `已通过 ${DB.byId(l.empId).name} 的${DB.leaveType(l.type).label}申请`);
    render();
  }

  function confirmReject(id) {
    const box = $('#reject-reason');
    const reason = (box.value || '').trim();
    if (!reason) { box.classList.add('invalid'); box.closest('.field').classList.add('is-invalid'); return; }
    const l = DB.leaves.find((x) => x.id === id);
    l.status = '已驳回';
    const idx = l.records.findIndex((r) => r.action === '待处理');
    if (idx >= 0) l.records[idx] = Object.assign({}, l.records[idx], { action: '驳回', time: '2026-11-12 18:36', comment: reason });
    U.closeModal();
    toast('已驳回申请，原因已同步给申请人', 'bad');
    render();
  }

  /* ---------------- login ---------------- */
  function login(role) {
    if (role && DB.users[role]) {
      state.role = role;
      savePrefs({ role });
    }
    state.entered = true;
    ensurePage();
    $('#login').hidden = true;
    const m = me();
    render();
    setTimeout(() => toast(`欢迎回来，${m.name} · ${DB.roles[state.role].label}`), 260);
    if (window.AI) window.AI.greet();
  }
  function logout() {
    U.closePop && U.closePop();
    if (window.AI) window.AI.close();
    state.entered = false;
    $('#login').hidden = false;
    $('#login').classList.remove('leaving');
  }

  /* ---------------- palette ---------------- */
  const palette = { open: false, items: [], index: 0 };
  function paletteData() {
    const nav = DB.navFor(state.role).flatMap((g) => g.items.map((it) => ({ type: '页面', label: it.label, sub: g.group, icon: it.icon, act: { page: it.key } })));
    const emps = window.VIEWS.scopeEmps(state.role).map((e) => ({ type: '员工', label: e.name, sub: `${e.dept} · ${e.position}`, icon: 'user', act: { emp: e.id } }));
    return [...emps.slice(0, 8).map((e) => e), ...nav, { type: '操作', label: '新增员工', sub: '员工管理', icon: 'plus', act: { do: 'new-employee' } }, { type: '操作', label: '发起请假申请', sub: '请假审批', icon: 'calendar', act: { do: 'new-leave' } }];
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
    U.popover(anchor, `<div class="pop-menu-head"><b>通知中心</b><small>4 条未读 · 仅显示近 7 天</small></div>
      <div class="notif-list">${DB.notifications.map((n) => `<button class="notif" data-act="${n.page ? 'goto' : 'toast'}" data-val="${n.page || ''}" data-msg="${n.title}">
        <span class="notif-ico ${n.type}">${icon(n.icon)}</span>
        <span><b>${n.title}</b><small>${n.desc} · ${n.time}</small></span>
      </button>`).join('')}</div>
      <div class="pop-sep"></div>
      <button class="pop-item" data-act="toast" data-msg="已全部标记为已读">${icon('check')}全部标为已读</button>`);
  }
  function showUserMenu(anchor) {
    const m = me();
    U.popover(anchor, `<div class="pop-menu-head"><b>${m.name}</b><small>${DB.users[state.role].account} · ${DB.roles[state.role].label}</small></div>
      <button class="pop-item" data-act="view-employee" data-id="${m.id}">${icon('user')}个人中心<span class="pop-kbd">⌘P</span></button>
      <button class="pop-item" data-act="toast" data-msg="演示环境：请通过右下角 Tweaks 切换角色">${icon('refresh')}切换演示角色</button>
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

    /* login */
    $('#login-form').addEventListener('submit', (e) => {
      e.preventDefault();
      login($('#login-form').dataset.role || state.role);
    });
    $$('#login [data-role]').forEach((b) => b.addEventListener('click', () => {
      $('#login-form').dataset.role = b.dataset.role;
      $$('#login [data-role]').forEach((x) => x.classList.remove('is-on'));
      b.classList.add('is-on');
      $('#login-user').value = DB.users[b.dataset.role].account;
      login(b.dataset.role);
    }));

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
    $('#tw-role').addEventListener('click', (e) => {
      const b = e.target.closest('[data-role]');
      if (!b) return;
      state.role = b.dataset.role;
      savePrefs({ role: state.role });
      ensurePage();
      render();
      toast('已切换为「' + DB.roles[state.role].label + '」视角 · 数据范围 ' + DB.roles[state.role].scope);
    });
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
  function boot() {
    applyPrefs();
    render();
    wire();
    if (window.AI) window.AI.init();
    $$('#login [data-role]').forEach((b) => { if (b.dataset.role === state.role) b.classList.add('is-on'); });
    $('#login-user').value = DB.users[state.role].account;
    $('#login').hidden = false;
  }

  document.addEventListener('DOMContentLoaded', boot);
  window.APP = { state, go, render, login, logout, openEmployee, openLeave };
})();
