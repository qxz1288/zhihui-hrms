'use strict';

(function () {
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  const TITLES = {
    overview: ['SYSTEM CONSOLE / OVERVIEW', '系统概览'],
    users: ['SYSTEM CONSOLE / ACCOUNTS', '账号管理'],
    roles: ['SYSTEM CONSOLE / ACCESS', '角色与菜单'],
    dicts: ['SYSTEM CONSOLE / DICTIONARY', '数据字典'],
    logs: ['SYSTEM CONSOLE / AUDIT TRAIL', '日志中心'],
    salary: ['SYSTEM CONSOLE / PAYROLL AUDIT', '薪资审计'],
  };

  const ROLE_LABEL = { ADMIN: '运维人员', HR: '人事专员', MANAGER: '部门经理', EMPLOYEE: '普通员工' };
  const ROLE_TONE = { ADMIN: 'info', HR: 'ok', MANAGER: 'warn', EMPLOYEE: 'plain' };

  const state = {
    tab: 'overview',
    me: null,
    users: [],
    dicts: [],
    roles: [],
    menus: [],
    overview: null,
    logsKind: 'login',
    memberFilter: '',
  };

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[ch]));
  }

  function money(value) {
    const n = Number(value) || 0;
    return n.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function ts(value) {
    if (!value) return '—';
    const d = new Date(Number(value));
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function initials(name) {
    return String(name || '?').trim().slice(0, 1);
  }

  async function api(path, options = {}) {
    const res = await fetch(path, {
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      ...options,
    });
    let data = {};
    try { data = await res.json(); } catch (err) { data = {}; }
    if (!res.ok || data.ok === false) {
      const err = new Error((data.error && data.error.message) || `请求失败（${res.status}）`);
      err.code = data.error && data.error.code;
      err.field = data.error && data.error.field;
      err.status = res.status;
      throw err;
    }
    return data;
  }

  let toastTimer = null;
  function toast(message, tone) {
    const el = $('#ops-toast');
    el.textContent = message;
    el.className = 'ops-toast is-on' + (tone === 'bad' ? ' is-bad' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.className = 'ops-toast'; }, 2600);
  }

  function openModal({ title, body, foot }) {
    $('#ops-modal-title').textContent = title;
    $('#ops-modal-body').innerHTML = body;
    $('#ops-modal-foot').innerHTML = foot || '<button type="button" class="ops-btn" data-close="1">关闭</button>';
    $('#ops-modal').hidden = false;
    const focusable = $('#ops-modal').querySelector('button, input, select');
    if (focusable) focusable.focus();
  }

  function closeModal() {
    $('#ops-modal').hidden = true;
  }

  const views = {
    overview() {
      const o = state.overview;
      if (!o) return '<div class="ops-empty">暂无数据</div>';
      return `
        <div class="ops-grid cols-4">
          <article class="ops-card ops-stat"><small>Accounts</small><b>${o.users.total}</b><span>启用 ${o.users.active} · 停用 ${o.users.disabled}</span></article>
          <article class="ops-card ops-stat is-ink"><small>Online</small><b>${o.online}</b><span>当前有效会话人数</span></article>
          <article class="ops-card ops-stat is-amber"><small>Sign-in today</small><b>${o.loginsToday}</b><span>失败 ${o.failedToday} · 锁定 ${o.lockedToday}</span></article>
          <article class="ops-card ops-stat is-plum"><small>Audit today</small><b>${o.operations}</b><span>薪资查看 ${o.salaryViews} 次（累计）</span></article>
        </div>

        <div class="ops-grid split">
          <section class="ops-card">
            <header class="ops-card-head"><h2>最近操作</h2><small>OPERATION LOG</small></header>
            <div class="ops-card-body flush" id="ov-ops">${loadingRow()}</div>
          </section>
          <section class="ops-card">
            <header class="ops-card-head"><h2>薪资查看审计</h2><small>SALARY ACCESS</small></header>
            <div class="ops-card-body flush" id="ov-salary">${loadingRow()}</div>
          </section>
        </div>

        <section class="ops-card">
          <header class="ops-card-head"><h2>今日登录动态</h2><small>LIVE SIGN-IN</small></header>
          <div class="ops-card-body flush" id="ov-login">${loadingRow()}</div>
        </section>
      `;
    },

    users() {
      return `
        <section class="ops-card">
          <header class="ops-card-head">
            <h2>全部账号 <span class="ops-pill plain">${state.users.length}</span></h2>
            <div class="ops-form">
              <input class="ops-inp" id="user-q" placeholder="搜索登录名 / 姓名 / 工号" value="${esc(state.memberFilter)}" autocomplete="off">
            </div>
          </header>
          <div class="ops-card-body flush" id="user-table">${userTable()}</div>
        </section>
        <p class="ops-note">停用账号会立即使其所有会话失效；登录页会成为唯一入口。运维账号为最高权限，仅在必要时授予。</p>
      `;
    },

    roles() {
      const roles = state.roles;
      return `
        <div class="ops-grid cols-4">
          ${roles.map((role) => `
            <article class="ops-role">
              <div class="meta">
                <span class="ops-pill ${ROLE_TONE[role.key] || 'plain'}">${esc(role.label)}</span>
                <small>${esc(role.key)}</small>
                ${role.builtin ? '<span class="ops-pill plain">内置</span>' : '<span class="ops-pill warn">自定义</span>'}
              </div>
              <b>${esc(role.scope)}</b>
              <small>${esc(role.desc || '暂无说明')}</small>
              <small>${role.userCount} 个账号 · ${(role.menuKeys || []).length} 个菜单</small>
              <div class="actions">
                <button type="button" class="ops-btn sm" data-act="edit-role" data-key="${esc(role.key)}">编辑</button>
                ${role.builtin ? '' : `<button type="button" class="ops-btn sm danger" data-act="delete-role" data-key="${esc(role.key)}">删除</button>`}
              </div>
            </article>`).join('') || '<div class="ops-empty">暂无角色</div>'}
        </div>

        <section class="ops-card">
          <header class="ops-card-head">
            <h2>角色菜单权限矩阵</h2>
            <div class="ops-form">
              <button type="button" class="ops-btn sm" data-act="new-role">新建角色</button>
              <button type="button" class="ops-btn sm primary" data-act="save-matrix">保存权限矩阵</button>
            </div>
          </header>
          <div class="ops-card-body flush">
            <div class="ops-table-wrap" id="role-matrix">
              <table class="ops-table">
                <thead><tr><th style="min-width:190px">菜单 / 角色</th>${roles.map((role) => `<th style="text-align:center">${esc(role.label)}<div class="sub">${esc(role.key)}</div></th>`).join('')}</tr></thead>
                <tbody>
                  ${state.menus.map((group) => `
                    <tr><td class="sub" colspan="${roles.length + 1}" style="background:var(--paper-2)">${esc(group.group)}</td></tr>
                    ${group.items.map((item) => `
                      <tr>
                        <td><span class="strong">${esc(item.name)}</span><div class="sub num">${esc(item.path)}</div></td>
                        ${roles.map((role) => `<td style="text-align:center"><input type="checkbox" class="ops-check" data-role="${esc(role.key)}" data-menu="${esc(item.key)}" ${(role.menuKeys || []).includes(item.key) ? 'checked' : ''} ${role.status === 'disabled' ? 'disabled title="该角色已停用"' : ''}></td>`).join('')}
                      </tr>`).join('')}`).join('') || `<tr><td colspan="${roles.length + 1}" class="ops-empty">暂无菜单</td></tr>`}
                </tbody>
              </table>
            </div>
          </div>
        </section>

        <section class="ops-card">
          <header class="ops-card-head">
            <h2>菜单目录 <span class="ops-pill plain">${state.menus.reduce((n, group) => n + group.items.length, 0)}</span></h2>
            <div class="ops-form"><button type="button" class="ops-btn sm" data-act="new-menu">新建菜单</button></div>
          </header>
          <div class="ops-card-body flush">
            <div class="ops-table-wrap">
              <table class="ops-table">
                <thead><tr><th>分组</th><th>菜单</th><th>标识</th><th>路径</th><th>排序</th><th>状态</th><th style="text-align:right">操作</th></tr></thead>
                <tbody>
                  ${state.menus.map((group) => group.items.map((item) => `
                    <tr>
                      <td class="sub">${esc(group.group)}</td>
                      <td class="strong">${esc(item.name)}</td>
                      <td class="num sub">${esc(item.key)}</td>
                      <td class="num">${esc(item.path)}</td>
                      <td class="num sub">${item.sort}</td>
                      <td><span class="ops-pill ${item.status === 'active' ? 'ok' : 'bad'}"><i class="dot"></i>${item.status === 'active' ? '启用' : '停用'}</span></td>
                      <td><div class="actions">
                        <button type="button" class="ops-btn sm" data-act="edit-menu" data-key="${esc(item.key)}">编辑</button>
                        <button type="button" class="ops-btn sm danger" data-act="delete-menu" data-key="${esc(item.key)}">删除</button>
                      </div></td>
                    </tr>`).join('')).join('') || `<tr><td colspan="7" class="ops-empty">暂无菜单</td></tr>`}
                </tbody>
              </table>
            </div>
          </div>
        </section>
        <p class="ops-note">内置角色与内置菜单可编辑但受保护；停用角色不再参与新的权限配置。删除菜单会同步清理所有角色的授权记录。</p>
      `;
    },

    dicts() {
      return `
        <div class="ops-grid cols-2">
          ${state.dicts.map((dict) => `
            <section class="ops-dict">
              <header class="ops-dict-head">
                <div><b>${esc(dict.name)}</b><br><small>${esc(dict.code)} · ${esc(dict.remark || '')}</small></div>
                <small>${dict.items.length} 项</small>
              </header>
              <div class="ops-dict-items">
                ${dict.items.map((item) => `
                  <span class="ops-dict-item${item.status === 'disabled' ? ' is-off' : ''}">
                    ${esc(item.label)}
                    <button type="button" title="${item.status === 'disabled' ? '启用' : '停用'}" data-act="dict-toggle" data-id="${item.id}" data-status="${item.status}">${item.status === 'disabled' ? '恢复' : '停用'}</button>
                  </span>`).join('') || '<span class="ops-note">暂无字典项</span>'}
              </div>
              <div class="ops-card-body" style="border-top:1px solid var(--line-soft)">
                <form class="ops-form" data-form="dict" data-code="${esc(dict.code)}">
                  <div class="ops-field grow" style="flex:1"><label>新增项</label><input class="ops-inp" name="label" placeholder="例如：育儿假" maxlength="20" required></div>
                  <button type="submit" class="ops-btn primary sm">添加</button>
                </form>
              </div>
            </section>`).join('')}
        </div>
        <p class="ops-note">字典用于下拉选项与状态展示。停用后不会删除历史数据，只是不再出现在新选择中。</p>
      `;
    },

    logs() {
      return `
        <section class="ops-card">
          <header class="ops-card-head">
            <h2>审计日志</h2>
            <div class="ops-tabs">
              <button type="button" class="ops-tab${state.logsKind === 'login' ? ' is-active' : ''}" data-act="log-kind" data-kind="login">登录日志</button>
              <button type="button" class="ops-tab${state.logsKind === 'operation' ? ' is-active' : ''}" data-act="log-kind" data-kind="operation">操作日志</button>
            </div>
          </header>
          <div class="ops-card-body flush" id="log-table">${loadingRow()}</div>
        </section>
      `;
    },

    salary() {
      const employees = state.users.filter((user) => user.employeeId);
      return `
        <div class="ops-grid split">
          <section class="ops-card">
            <header class="ops-card-head"><h2>查看员工工资条</h2><small>REASON REQUIRED</small></header>
            <div class="ops-card-body">
              <form data-form="salary" class="ops-grid" style="gap:12px">
                <div class="ops-field"><label>员工</label>
                  <select class="ops-inp" name="employeeId" required>
                    <option value="">选择员工</option>
                    ${employees.map((user) => `<option value="${user.employeeId}">${esc(user.empNo)} · ${esc(user.name)} · ${esc(user.deptName || '')}</option>`).join('')}
                  </select>
                </div>
                <div class="ops-field"><label>月份</label><input class="ops-inp" type="month" name="month" value="${new Date().toISOString().slice(0, 7)}" required></div>
                <div class="ops-field"><label>查看原因（至少 6 个字，写入审计）</label><textarea class="ops-inp" name="reason" rows="3" placeholder="例如：核对本月薪资核算结果" required></textarea></div>
                <div><button class="ops-btn primary" type="submit">查看并记录审计</button></div>
              </form>
              <p class="ops-note" style="margin-top:14px">薪资属于敏感数据。运维人员没有业务上的默认查看权，每次查看都必须说明原因，并留下账号、时间、员工与月份。</p>
            </div>
          </section>
          <section class="ops-card">
            <header class="ops-card-head"><h2>薪资访问记录</h2><small>ACCESS LOG</small></header>
            <div class="ops-card-body flush" id="salary-log">${loadingRow()}</div>
          </section>
        </div>
      `;
    },
  };

  function loadingRow() {
    return '<div class="ops-loading" style="padding:20px 18px"><span class="ops-spinner"></span>读取中</div>';
  }

  function userTable() {
    const q = state.memberFilter.trim().toLowerCase();
    const rows = state.users.filter((user) => {
      if (!q) return true;
      return [user.username, user.name, user.empNo, user.deptName].filter(Boolean).some((v) => String(v).toLowerCase().includes(q));
    });
    if (!rows.length) return '<div class="ops-empty"><b>没有匹配的账号</b>换个关键词试试</div>';
    return `
      <div class="ops-table-wrap">
        <table class="ops-table">
          <thead><tr><th>账号</th><th>姓名 / 工号</th><th>角色</th><th>状态</th><th>最近登录</th><th style="text-align:right">操作</th></tr></thead>
          <tbody>
            ${rows.map((user) => `
              <tr>
                <td><span class="strong num">${esc(user.username)}</span><div class="sub">${esc(user.deptName || '未分配部门')}</div></td>
                <td><span class="strong">${esc(user.name)}</span><div class="sub num">${esc(user.empNo || '—')}</div></td>
                <td><span class="ops-pill ${ROLE_TONE[user.role] || 'plain'}">${esc(user.roleLabel || ROLE_LABEL[user.role] || user.role)}</span></td>
                <td><span class="ops-pill ${user.status === 'active' ? 'ok' : 'bad'}"><i class="dot"></i>${user.status === 'active' ? '启用' : '停用'}</span></td>
                <td class="num sub">${ts(user.lastLoginAt)}</td>
                <td><div class="actions"><button type="button" class="ops-btn sm" data-act="user-tools" data-id="${user.id}">管理</button><button type="button" class="ops-btn sm ${user.status === 'active' ? 'danger' : ''}" data-act="user-status" data-id="${user.id}" data-status="${user.status}">${user.status === 'active' ? '停用' : '启用'}</button></div></td>
              </tr>`).join('')}
          </tbody>
        </table>
      </div>`;
  }

  async function render() {
    const [crumb, title] = TITLES[state.tab];
    $('#ops-crumb').textContent = crumb;
    $('#ops-title').textContent = title;
    $$('.ops-nav-item').forEach((btn) => btn.classList.toggle('is-active', btn.dataset.tab === state.tab));
    const view = $('#ops-view');
    view.innerHTML = views[state.tab]();
    try {
      if (state.tab === 'overview') await fillOverview();
      if (state.tab === 'users') { const q = $('#user-q'); if (q) q.value = state.memberFilter; }
      if (state.tab === 'logs') await fillLogs();
      if (state.tab === 'salary') await fillSalaryLogs();
    } catch (err) {
      toast(err.message || '加载失败', 'bad');
    }
  }

  async function fillOverview() {
    const [ops, salary, login] = await Promise.all([
      api('/api/ops/logs?kind=operation&page=1&pageSize=6'),
      api('/api/ops/salary-access'),
      api('/api/ops/logs?kind=login&page=1&pageSize=6'),
    ]);
    const opsBox = $('#ov-ops');
    if (opsBox) {
      opsBox.innerHTML = ops.rows.length ? `<div class="ops-table-wrap"><table class="ops-table"><tbody>${ops.rows.map((row) => `
        <tr><td><span class="ops-code">${esc(row.action)}</span><div class="sub">${esc(row.actorName || '系统')} · ${esc(row.detail || '')}</div></td><td class="num sub" style="text-align:right">${ts(row.at)}</td></tr>`).join('')}</tbody></table></div>`
        : '<div class="ops-empty"><b>暂无操作记录</b>建号、审批、薪资操作会出现在这里</div>';
    }
    const salaryBox = $('#ov-salary');
    if (salaryBox) {
      salaryBox.innerHTML = salary.logs.length ? `<div class="ops-table-wrap"><table class="ops-table"><tbody>${salary.logs.slice(0, 6).map((row) => `
        <tr><td><span class="strong">${esc(row.employee)}</span><div class="sub">${esc(row.viewer)} · ${esc(row.month)}</div></td><td class="sub" style="text-align:right">${ts(row.at)}</td></tr>`).join('')}</tbody></table></div>`
        : '<div class="ops-empty"><b>暂无薪资查看记录</b>敏感操作都会留下痕迹</div>';
    }
    const loginBox = $('#ov-login');
    if (loginBox) {
      loginBox.innerHTML = `<div class="ops-table-wrap"><table class="ops-table"><tbody>${login.rows.map((row) => `
        <tr><td><span class="ops-log-event ${row.event === 'login' ? 'ok' : 'bad'}">${esc(row.event)}</span> <span class="strong">${esc(row.identifier || '—')}</span><div class="sub">${esc(row.ip || '')} · ${esc(row.detail || '')}</div></td><td class="num sub" style="text-align:right">${ts(row.at)}</td></tr>`).join('')}</tbody></table></div>`;
    }
  }

  async function fillLogs() {
    const box = $('#log-table');
    if (!box) return;
    const res = await api(`/api/ops/logs?kind=${state.logsKind}&page=1&pageSize=60`);
    if (state.logsKind === 'login') {
      box.innerHTML = `
        <div class="ops-table-wrap"><table class="ops-table">
          <thead><tr><th>事件</th><th>登录名</th><th>通道</th><th>IP</th><th>详情</th><th>时间</th></tr></thead>
          <tbody>${res.rows.map((row) => `
            <tr><td><span class="ops-log-event ${row.event === 'login' ? 'ok' : 'bad'}">${esc(row.event)}</span></td>
            <td class="strong num">${esc(row.identifier || '—')}</td><td class="sub">${esc(row.channel || '—')}</td>
            <td class="num sub">${esc(row.ip || '—')}</td><td class="sub">${esc(row.detail || '—')}</td>
            <td class="num sub">${ts(row.at)}</td></tr>`).join('')}</tbody>
        </table></div>`;
    } else {
      box.innerHTML = `
        <div class="ops-table-wrap"><table class="ops-table">
          <thead><tr><th>动作</th><th>操作人</th><th>对象</th><th>详情</th><th>IP</th><th>时间</th></tr></thead>
          <tbody>${res.rows.map((row) => `
            <tr><td><span class="ops-code">${esc(row.action)}</span></td>
            <td>${esc(row.actorName || '系统')}<div class="sub">${esc(ROLE_LABEL[row.actorRole] || row.actorRole || '')}</div></td>
            <td class="sub">${esc(row.targetType || '—')} ${row.targetId ? '#' + esc(row.targetId) : ''}</td>
            <td class="sub">${esc(row.detail || '—')}</td><td class="num sub">${esc(row.ip || '—')}</td>
            <td class="num sub">${ts(row.at)}</td></tr>`).join('')}</tbody>
        </table></div>`;
    }
  }

  async function fillSalaryLogs() {
    const box = $('#salary-log');
    if (!box) return;
    const res = await api('/api/ops/salary-access');
    box.innerHTML = res.logs.length ? `
      <div class="ops-table-wrap"><table class="ops-table">
        <thead><tr><th>员工</th><th>月份</th><th>查看人</th><th>原因</th><th>时间</th></tr></thead>
        <tbody>${res.logs.map((row) => `
          <tr><td class="strong">${esc(row.employee)}<div class="sub num">${esc(row.empNo || '')}</div></td>
          <td class="num">${esc(row.month)}</td><td>${esc(row.viewer || '')}</td>
          <td class="sub">${esc(row.reason || '')}</td><td class="num sub">${ts(row.at)}</td></tr>`).join('')}</tbody>
      </table></div>` : '<div class="ops-empty"><b>暂无查看记录</b>每一条薪资查看都会登记在这里</div>';
  }

  async function loadUsers() {
    const res = await api('/api/ops/users');
    state.users = res.users;
    const count = $('#count-users');
    if (count) count.textContent = res.users.length;
  }

  async function loadAccess() {
    const res = await api('/api/ops/access');
    state.roles = res.roles;
    state.menus = res.menus;
  }

  async function loadCore() {
    await loadUsers();
    const [overview, dicts] = await Promise.all([
      api('/api/ops/overview'),
      api('/api/ops/dicts'),
      loadAccess(),
    ]);
    state.overview = overview;
    state.dicts = dicts.dicts;
  }

  async function go(tab) {
    state.tab = tab;
    if (tab === 'users') { try { await loadUsers(); } catch (err) { toast(err.message, 'bad'); } }
    if (tab === 'overview') { try { state.overview = await api('/api/ops/overview'); await loadUsers(); } catch (err) { toast(err.message, 'bad'); } }
    if (tab === 'dicts') { try { state.dicts = (await api('/api/ops/dicts')).dicts; } catch (err) { toast(err.message, 'bad'); } }
    await render();
  }

  function openUserTools(user) {
    const roleOptions = ['EMPLOYEE', 'MANAGER', 'HR', 'ADMIN']
      .map((r) => `<option value="${r}"${user.role === r ? ' selected' : ''}>${esc(ROLE_LABEL[r] || r)}</option>`)
      .join('');
    openModal({
      title: `账号管理 · ${user.username}`,
      body: `
        <div class="ops-grid" style="gap:14px">
          <div class="ops-field"><label>姓名 / 工号</label><div class="sub">${esc(user.name)} · ${esc(user.empNo || '未绑定员工档案')}</div></div>
          <div class="ops-field"><label>账号角色</label><select class="ops-inp" id="tools-role">${roleOptions}</select><small>变更角色会立即失效该账号现有会话，并重新登录。</small></div>
          <div class="ops-field"><label>重置密码</label><input class="ops-inp" id="tools-password" autocomplete="new-password" placeholder="留空自动生成 10 位随机密码"><small>重置后该账号所有会话失效；随机密码只显示一次。</small></div>
          <div class="ops-field"><label>安全状态</label><div>${user.locked ? '<span class="ops-pill bad"><i class="dot"></i>连续失败已锁定</span>' : `<span class="ops-pill ok"><i class="dot"></i>正常</span><span class="sub" style="margin-left:8px">失败 ${user.failedAttempts || 0} 次</span>`}</div></div>
          <div class="ops-field"><label>最近登录</label><div class="sub">${ts(user.lastLoginAt)}</div></div>
        </div>`,
      foot: `<button type="button" class="ops-btn" data-close="1">关闭</button><div style="flex:1"></div>
        ${user.locked ? '<button type="button" class="ops-btn" data-tool="unlock">解除锁定</button>' : ''}
        <button type="button" class="ops-btn" data-tool="revoke">强制下线</button>
        <button type="button" class="ops-btn primary" data-tool="save">保存修改</button>`,
    });
    $('#ops-modal').querySelectorAll('[data-tool]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const tool = btn.dataset.tool;
        btn.disabled = true;
        try {
          if (tool === 'unlock') {
            await api(`/api/ops/users/${user.id}/unlock`, { method: 'POST', body: '{}' });
            toast('账号已解除锁定');
          } else if (tool === 'revoke') {
            await api(`/api/ops/users/${user.id}/sessions`, { method: 'DELETE' });
            toast('已强制下线该账号的全部会话');
          } else if (tool === 'save') {
            const role = $('#tools-role').value;
            const password = $('#tools-password').value.trim();
            let generatedPassword = '';
            if (role !== user.role) {
              await api(`/api/ops/users/${user.id}/role`, { method: 'POST', body: JSON.stringify({ role }) });
            }
            if (password) {
              const result = await api(`/api/ops/users/${user.id}/password`, {
                method: 'POST', body: JSON.stringify({ password }),
              });
              if (result.generated) generatedPassword = result.password;
            }
            await loadUsers();
            await render();
            if (generatedPassword) {
              openModal({
                title: '新密码已生成',
                body: `<p class="sub" style="margin:0 0 10px">请立即复制并线下告知 <b>${esc(user.username)}</b>，关闭后无法再次查看。</p>
                  <div style="font:600 22px/1.4 var(--mono,monospace);letter-spacing:.06em;padding:14px 16px;border:1px solid var(--line);border-radius:4px;background:var(--paper-2)">${esc(generatedPassword)}</div>`,
                foot: '<button type="button" class="ops-btn primary" data-close="1">我已复制</button>',
              });
              return;
            }
            toast('账号信息已更新');
          }
          closeModal();
        } catch (err) {
          btn.disabled = false;
          toast(err.message || '操作失败', 'bad');
        }
      });
    });
  }

  function confirmAction({ title, text, okText, danger, onOk }) {
    openModal({
      title,
      body: `<p style="margin:0;font-size:13px;line-height:1.8">${text}</p>`,
      foot: `<button type="button" class="ops-btn" data-close="1">取消</button><button type="button" class="ops-btn ${danger ? 'danger' : 'primary'}" id="modal-ok">${okText || '确认'}</button>`,
    });
    $('#modal-ok').addEventListener('click', async () => {
      const btn = $('#modal-ok');
      btn.disabled = true;
      try { await onOk(); closeModal(); } catch (err) { btn.disabled = false; toast(err.message || '操作失败', 'bad'); }
    });
  }

  function openRoleModal(role) {
    const editing = Boolean(role);
    openModal({
      title: editing ? `编辑角色 · ${role.label}` : '新建角色',
      body: `
        <form id="ops-role-form" data-form="role" data-key="${editing ? esc(role.key) : ''}" class="ops-grid" style="gap:12px">
          <div class="ops-field"><label>角色标识（大写字母开头，创建后不可改）</label>
            <input class="ops-inp num" name="key" value="${editing ? esc(role.key) : ''}" placeholder="例如 AUDITOR" maxlength="20" ${editing ? 'disabled' : 'required'}></div>
          <div class="ops-field"><label>角色名称</label>
            <input class="ops-inp" name="label" value="${editing ? esc(role.label) : ''}" placeholder="例如 审计员" maxlength="10" required></div>
          <div class="ops-field"><label>数据范围</label>
            <input class="ops-inp" name="scope" value="${editing ? esc(role.scope) : '仅本人'}" placeholder="例如 只读全部数据" maxlength="20" required></div>
          <div class="ops-field"><label>角色说明</label>
            <textarea class="ops-inp" name="desc" rows="2" maxlength="60" placeholder="这个角色负责什么">${editing ? esc(role.desc || '') : ''}</textarea></div>
          <div class="ops-grid cols-2" style="gap:12px">
            <div class="ops-field"><label>排序</label><input class="ops-inp" type="number" name="sort" min="0" max="9999" value="${editing ? role.sort : 50}"></div>
            <div class="ops-field"><label>状态</label><select class="ops-inp" name="status">
              <option value="active"${!editing || role.status === 'active' ? ' selected' : ''}>启用</option>
              <option value="disabled"${editing && role.status === 'disabled' ? ' selected' : ''}>停用</option>
            </select></div>
          </div>
        </form>`,
      foot: `<button type="button" class="ops-btn" data-close="1">取消</button><button type="submit" form="ops-role-form" class="ops-btn primary">${editing ? '保存修改' : '创建角色'}</button>`,
    });
  }

  function openMenuModal(menu) {
    const editing = Boolean(menu);
    openModal({
      title: editing ? `编辑菜单 · ${menu.name}` : '新建菜单',
      body: `
        <form id="ops-menu-form" data-form="menu" data-key="${editing ? esc(menu.key) : ''}" class="ops-grid" style="gap:12px">
          <div class="ops-field"><label>菜单标识（小写字母开头，创建后不可改）</label>
            <input class="ops-inp num" name="key" value="${editing ? esc(menu.key) : ''}" placeholder="例如 audit-center" maxlength="30" ${editing ? 'disabled' : 'required'}></div>
          <div class="ops-grid cols-2" style="gap:12px">
            <div class="ops-field"><label>分组</label><input class="ops-inp" name="group" value="${editing ? esc(menu.group) : '系统'}" placeholder="例如 系统" maxlength="20" required></div>
            <div class="ops-field"><label>菜单名称</label><input class="ops-inp" name="name" value="${editing ? esc(menu.name) : ''}" placeholder="例如 审计中心" maxlength="20" required></div>
          </div>
          <div class="ops-field"><label>路径</label><input class="ops-inp num" name="path" value="${editing ? esc(menu.path) : '/app#audit'}" placeholder="/app#audit" maxlength="120" required></div>
          <div class="ops-grid cols-2" style="gap:12px">
            <div class="ops-field"><label>排序</label><input class="ops-inp" type="number" name="sort" min="0" max="9999" value="${editing ? menu.sort : 99}"></div>
            <div class="ops-field"><label>状态</label><select class="ops-inp" name="status">
              <option value="active"${!editing || menu.status === 'active' ? ' selected' : ''}>启用</option>
              <option value="disabled"${editing && menu.status === 'disabled' ? ' selected' : ''}>停用</option>
            </select></div>
          </div>
        </form>`,
      foot: `<button type="button" class="ops-btn" data-close="1">取消</button><button type="submit" form="ops-menu-form" class="ops-btn primary">${editing ? '保存修改' : '创建菜单'}</button>`,
    });
  }

  async function saveMatrix() {
    const next = {};
    for (const role of state.roles) next[role.key] = [];
    $$('#role-matrix input[data-role]').forEach((box) => {
      if (box.checked) next[box.dataset.role].push(box.dataset.menu);
    });
    const changed = state.roles.filter((role) => {
      if (role.status === 'disabled') return false;
      const before = [...(role.menuKeys || [])].sort().join(',');
      const after = [...(next[role.key] || [])].sort().join(',');
      return before !== after;
    });
    if (!changed.length) { toast('权限没有变化'); return; }
    for (const role of changed) {
      await api(`/api/ops/roles/${encodeURIComponent(role.key)}/menus`, {
        method: 'PUT',
        body: JSON.stringify({ menuKeys: next[role.key] || [] }),
      });
    }
    await loadAccess();
    await render();
    toast(`已保存 ${changed.length} 个角色的菜单权限`);
  }

  document.addEventListener('click', async (event) => {
    const target = event.target.closest('[data-close], [data-act], .ops-nav-item');
    if (!target) return;

    if (target.matches('.ops-nav-item')) {
      go(target.dataset.tab);
      return;
    }
    if (target.dataset.close) {
      closeModal();
      return;
    }

    const act = target.dataset.act;
    if (act === 'user-tools') {
      const user = state.users.find((item) => String(item.id) === target.dataset.id);
      if (user) openUserTools(user);
      return;
    }
    if (act === 'user-status') {
      const user = state.users.find((item) => String(item.id) === target.dataset.id);
      if (!user) return;
      const next = user.status === 'active' ? 'disabled' : 'active';
      confirmAction({
        title: next === 'disabled' ? '停用账号' : '启用账号',
        danger: next === 'disabled',
        okText: next === 'disabled' ? '停用并踢出会话' : '启用',
        text: next === 'disabled'
          ? `停用 <b>${esc(user.username)}</b>（${esc(user.name)}）后，该账号所有登录会话立即失效，且无法再登录。`
          : `重新启用 <b>${esc(user.username)}</b>（${esc(user.name)}）后，该账号可恢复正常登录。`,
        onOk: async () => {
          await api(`/api/ops/users/${user.id}/status`, { method: 'POST', body: JSON.stringify({ status: next }) });
          await loadUsers();
          await render();
          toast(next === 'disabled' ? '账号已停用' : '账号已启用');
        },
      });
      return;
    }

    if (act === 'new-role') {
      openRoleModal(null);
      return;
    }

    if (act === 'edit-role') {
      const role = state.roles.find((item) => item.key === target.dataset.key);
      if (role) openRoleModal(role);
      return;
    }

    if (act === 'delete-role') {
      const role = state.roles.find((item) => item.key === target.dataset.key);
      if (!role) return;
      confirmAction({
        title: '删除角色',
        danger: true,
        okText: '确认删除',
        text: `删除 <b>${esc(role.label)}</b>（${esc(role.key)}）会同时移除它的菜单授权。仅自定义且没有账号在用的角色可以删除。`,
        onOk: async () => {
          await api(`/api/ops/roles/${encodeURIComponent(role.key)}`, { method: 'DELETE', body: '{}' });
          await loadAccess();
          await render();
          toast('角色已删除');
        },
      });
      return;
    }

    if (act === 'new-menu') {
      openMenuModal(null);
      return;
    }

    if (act === 'edit-menu') {
      const menu = state.menus.flatMap((group) => group.items).find((item) => item.key === target.dataset.key);
      if (menu) openMenuModal(menu);
      return;
    }

    if (act === 'delete-menu') {
      const menu = state.menus.flatMap((group) => group.items).find((item) => item.key === target.dataset.key);
      if (!menu) return;
      confirmAction({
        title: '删除菜单',
        danger: true,
        okText: '删除并清理授权',
        text: `删除 <b>${esc(menu.name)}</b>（${esc(menu.key)}）后，所有角色对该菜单的授权会一并清除，且无法自动恢复。`,
        onOk: async () => {
          await api(`/api/ops/menus/${encodeURIComponent(menu.key)}`, { method: 'DELETE', body: '{}' });
          await loadAccess();
          await render();
          toast('菜单已删除');
        },
      });
      return;
    }

    if (act === 'save-matrix') {
      try { await saveMatrix(); } catch (err) { toast(err.message || '保存失败', 'bad'); }
      return;
    }


    if (act === 'dict-toggle') {
      const id = target.dataset.id;
      const next = target.dataset.status === 'disabled' ? 'active' : 'disabled';
      try {
        await api(`/api/ops/dict-items/${id}/status`, { method: 'POST', body: JSON.stringify({ status: next }) });
        state.dicts = (await api('/api/ops/dicts')).dicts;
        await render();
        toast(next === 'disabled' ? '字典项已停用' : '字典项已恢复');
      } catch (err) { toast(err.message || '操作失败', 'bad'); }
      return;
    }

    if (act === 'log-kind') {
      state.logsKind = target.dataset.kind;
      await render();
    }
  });

  document.addEventListener('input', (event) => {
    if (event.target.id === 'user-q') {
      state.memberFilter = event.target.value;
      const box = $('#user-table');
      if (box) box.innerHTML = userTable();
    }
  });

  document.addEventListener('submit', async (event) => {
    const form = event.target;

    if (form.dataset.form === 'role') {
      event.preventDefault();
      const value = (name) => String((form.querySelector(`[name="${name}"]`) || {}).value || '').trim();
      const key = form.dataset.key;
      const payload = {
        key: value('key'),
        label: value('label'),
        scope: value('scope'),
        desc: value('desc'),
        sort: value('sort'),
        status: value('status') || 'active',
      };
      try {
        if (key) await api(`/api/ops/roles/${encodeURIComponent(key)}`, { method: 'PATCH', body: JSON.stringify(payload) });
        else await api('/api/ops/roles', { method: 'POST', body: JSON.stringify(payload) });
        closeModal();
        await loadAccess();
        await render();
        toast(key ? '角色已更新' : '角色已创建');
      } catch (err) { toast(err.message || '保存失败', 'bad'); }
      return;
    }

    if (form.dataset.form === 'menu') {
      event.preventDefault();
      const value = (name) => String((form.querySelector(`[name="${name}"]`) || {}).value || '').trim();
      const key = form.dataset.key;
      const payload = {
        key: value('key'),
        group: value('group'),
        name: value('name'),
        path: value('path'),
        sort: value('sort'),
        status: value('status') || 'active',
      };
      try {
        if (key) await api(`/api/ops/menus/${encodeURIComponent(key)}`, { method: 'PATCH', body: JSON.stringify(payload) });
        else await api('/api/ops/menus', { method: 'POST', body: JSON.stringify(payload) });
        closeModal();
        await loadAccess();
        await render();
        toast(key ? '菜单已更新' : '菜单已创建');
      } catch (err) { toast(err.message || '保存失败', 'bad'); }
      return;
    }

    if (form.dataset.form === 'dict') {
      event.preventDefault();
      const code = form.dataset.code;
      const label = form.querySelector('[name="label"]').value.trim();
      if (!label) { toast('请填写字典项名称', 'bad'); return; }
      try {
        await api(`/api/ops/dicts/${code}/items`, { method: 'POST', body: JSON.stringify({ label }) });
        state.dicts = (await api('/api/ops/dicts')).dicts;
        await render();
        toast('字典项已添加');
      } catch (err) { toast(err.message || '添加失败', 'bad'); }
      return;
    }

    if (form.dataset.form === 'salary') {
      event.preventDefault();
      const employeeId = Number(form.querySelector('[name="employeeId"]').value);
      const month = form.querySelector('[name="month"]').value;
      const reason = form.querySelector('[name="reason"]').value.trim();
      if (!employeeId || !month || reason.length < 6) {
        toast('请选择员工、月份，并填写至少 6 个字的查看原因', 'bad');
        return;
      }
      try {
        const res = await api('/api/ops/salary-view', { method: 'POST', body: JSON.stringify({ employeeId, month, reason }) });
        const slip = res.payslip;
        const employee = res.employee;
        openModal({
          title: `${employee.name} · ${slip.month} 工资条`,
          body: `
            <dl class="ops-kv">
              <dt>员工</dt><dd>${esc(employee.name)} · ${esc(employee.empNo)}</dd>
              <dt>部门岗位</dt><dd>${esc(employee.deptName)} / ${esc(employee.position)}</dd>
              <dt>状态</dt><dd>${esc(slip.status)}</dd>
              <dt>查看原因</dt><dd>${esc(reason)}</dd>
            </dl>
            <div class="ops-payslip">
              ${slip.items.map((item) => `<div class="ops-payslip-row"><span>${esc(item.label)}</span><span class="ops-money">${money(item.amount)}</span></div>`).join('')}
              <div class="ops-payslip-row total"><span>实发合计</span><span class="ops-money">¥ ${money(slip.net)}</span></div>
            </div>
            <p class="ops-note" style="margin-top:12px">本次查看已记录：操作人、员工、月份、原因与时间。</p>`,
        });
        await fillSalaryLogs();
      } catch (err) { toast(err.message || '查看失败', 'bad'); }
    }
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') closeModal();
  });

  $('#ops-modal').addEventListener('click', (event) => {
    if (event.target.matches('[data-close]')) closeModal();
  });

  $('#ops-refresh').addEventListener('click', async () => {
    try {
      await loadCore();
      await render();
      toast('控制台数据已刷新');
    } catch (err) { toast(err.message || '刷新失败', 'bad'); }
  });

  $('#ops-logout').addEventListener('click', async () => {
    try { await api('/api/auth/logout', { method: 'POST', body: '{}' }); } catch (err) { /* 忽略 */ }
    location.replace('/login');
  });

  async function boot() {
    try {
      const me = await api('/api/auth/me');
      if (!me.user || me.user.role !== 'ADMIN') { location.replace('/app'); return; }
      state.me = me.user;
      $('#ops-user-name').textContent = me.user.name;
      $('#ops-avatar').textContent = initials(me.user.name);
      await loadCore();
      await render();
    } catch (err) {
      if (err.status === 401) location.replace('/login?next=%2Fops');
      else {
        $('#ops-view').innerHTML = `<div class="ops-empty"><b>控制台加载失败</b>${esc(err.message || '请稍后刷新')}</div>`;
      }
    }
  }

  boot();
})();
