/* =========================================================
   ai.js — 智汇助手：思考过程 / 工具调用 / 确认卡片 / 权限降级
   ========================================================= */
(function () {
  'use strict';

  const DB = window.DB;
  const U = window.UI;
  const { icon, av, esc, pill, fmt } = U;

  const $ = (s) => document.querySelector(s);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  let role = 'HR';
  let greeted = false;
  let busy = false;

  const me = () => DB.byId(DB.users[role].empId);
  const scopeList = () => window.VIEWS.scopeEmps(role);

  /* ---------------- 快捷指令 ---------------- */
  const QUICK = {
    GM: ['本月薪资概览', '各部门多少人', '研发部谁迟到最多', '还有多少待审批'],
    ADMIN: ['本月薪资概览', '研发部谁迟到最多', '各部门多少人', '还有多少待审批'],
    HR: ['本月薪资概览', '研发部谁迟到最多', '各部门多少人', '还有多少待审批'],
    MANAGER: ['研发部谁迟到最多', '还有多少待审批', '各部门多少人', '我的年假余额'],
    EMPLOYEE: ['我的年假余额', '我这个月迟到几次', '各部门多少人', '怎么请年假']
  };
  function renderQuick() {
    const box = $('#ai-quick');
    if (!box) return;
    box.innerHTML = (QUICK[role] || QUICK.HR).map((q) => `<button type="button" data-ai="ask" data-q="${esc(q)}">${esc(q)}</button>`).join('');
  }

  /* ---------------- 消息渲染 ---------------- */
  function bodyEl() { return $('#ai-body'); }
  function scroll() { const b = bodyEl(); if (b) b.scrollTop = b.scrollHeight; }

  function avatar(iconName, cls) {
    return `<span class="ai-ava ${cls || ''}">${icon(iconName)}</span>`;
  }
  function addUser(text) {
    const el = document.createElement('div');
    el.className = 'ai-msg me';
    el.innerHTML = `${avatar('user')}<div class="ai-bubble"><div class="ai-say">${esc(text)}</div>
      <div class="ai-meta-row">${esc(me().name)} · ${new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}</div></div>`;
    bodyEl().appendChild(el);
    scroll();
  }
  function botShell() {
    const el = document.createElement('div');
    el.className = 'ai-msg';
    el.innerHTML = `${avatar('spark')}<div class="ai-bubble">
      <div class="ai-typing"><i></i><i></i><i></i></div>
      <div class="ai-slot"></div>
    </div>`;
    bodyEl().appendChild(el);
    scroll();
    return el.querySelector('.ai-bubble');
  }
  function thinking(html, ms) {
    return `<details class="ai-think" open>
      <summary class="ai-think-head">${icon('spark')}<b>${html}</b><em>${ms ? ms + 's' : '3s'}</em>${icon('chev-right', 'chev')}</summary>
      <div class="ai-think-body"></div>
    </details>`;
  }

  /* ---------------- 查询工具 ---------------- */
  function lateRanking(list, n) {
    const rows = list.map((e) => {
      let late = 0, mins = 0;
      DB.monthAttendance(e.id, 2026, 11).forEach((r) => {
        if (r.date > DB.today) return;
        if (r.status === '迟到') { late++; mins += r.lateMin || 0; }
      });
      return { e, late, mins };
    }).filter((r) => r.late > 0).sort((a, b) => b.late - a.late || b.mins - a.mins);
    return rows.slice(0, n || 5);
  }

  function answerLate(q) {
    const deptId = q.includes('研发') ? 3 : null;
    const list = deptId ? DB.deptEmployees(deptId, true) : scopeList();
    const rows = lateRanking(list, 5);
    const total = rows.reduce((a, r) => a + r.late, 0);
    const scopeName = deptId ? '研发部（含前端、后端、测试组）' : role === 'MANAGER' ? '我的团队' : '全公司';
    const tbl = `<div class="ai-table-wrap"><table class="ai-table">
      <thead><tr><th>员工</th><th>部门</th><th class="num">迟到</th><th class="num">累计分钟</th></tr></thead>
      <tbody>${rows.map((r) => `<tr><td>${r.e.name}</td><td>${r.e.dept}</td><td class="num">${r.late}</td><td class="num">${r.mins}</td></tr>`).join('')}</tbody>
    </table></div>`;
    return {
      think: [`用户想知道「${q}」。先确认数据范围：当前身份 ${DB.roles[role].label}（${DB.roles[role].scope}），${deptId ? '目标部门已锁定为研发部及其 3 个小组' : '可直接使用当前数据范围'}。`,
        `考勤统计口径：2026-11 已过 ${DB.NOV_WORKDAYS.filter((d) => d <= DB.today).length} 个工作日，迟到以 9:05 后打卡为准，缓冲 5 分钟。`,
        `需要按人聚合迟到次数与累计分钟，再倒序取前 5 名。`],
      steps: [
        { tool: 'query_attendance_stat', arg: `deptId=${deptId || 'ALL'}, month="2026-11", metric="late"`, result: `命中 ${rows.length} 人 · 合计 ${total} 次` },
        { tool: 'query_employee', arg: `ids=[${rows.map((r) => r.e.id).join(',')}]`, result: '补齐姓名、部门字段' }
      ],
      html: `<div class="ai-say">${scopeName} 11 月累计迟到 <b>${total} 人次</b>，${rows[0] ? `<span class="hl">${rows[0].e.name}</span> 最多（${rows[0].late} 次 / ${rows[0].mins} 分钟）` : '暂无迟到记录'}。</div>
        ${tbl}
        <div class="ai-say">迟到集中在周一与周五；建议对累计超过 3 次的同学触发一次提醒。需要我生成迟到明细表吗？</div>
        <div class="ai-meta-row">${icon('check')}已调用 2 个工具 · 数据来源 attendance_record · 用时 1.2s</div>`
    };
  }

  function answerBalance(q) {
    const b = DB.balanceOf(me().id);
    const keys = ['annual', 'sick', 'comp', 'personal'];
    const rows = keys.map((k) => {
      const t = DB.leaveType(k), x = b[k];
      return `<tr><td>${t.label}</td><td class="num">${(x.total - x.used).toFixed(1)}</td><td class="num">${x.total}</td><td class="num">${x.used}</td></tr>`;
    }).join('');
    return {
      think: [`「${q}」是个人假期余额查询，属于本人数据，任何角色都可读。`,
        `年假按入职年限折算：${me().name} 入职 ${me().hireDate}，2026 年度额度 8 天，已使用 ${b.annual.used} 天。`,
        `需要同时返回病假、调休、事假的剩余额度，方便一次问清。`],
      steps: [{ tool: 'get_leave_balance', arg: `empId=${me().id}, year=2026`, result: '返回 4 类假期余额' }],
      html: `<div class="ai-say">你（${me().name}）的假期余额如下，年假还剩 <b>${(b.annual.total - b.annual.used).toFixed(1)} 天</b>，本年度将在 12 月 31 日清零。</div>
        <div class="ai-table-wrap"><table class="ai-table"><thead><tr><th>类型</th><th class="num">剩余</th><th class="num">额度</th><th class="num">已用</th></tr></thead><tbody>${rows}</tbody></table></div>
        <div class="ai-meta-row">${icon('check')}已调用 1 个工具 · 数据来源 leave_balance · 用时 0.4s</div>`
    };
  }

  function answerSubmit(q) {
    const annual = DB.balanceOf(me().id).personal;
    return {
      think: [`用户要发起请假，这是写操作，必须走二次确认。`,
        `解析时间表达：「下周一」= 2026-11-16（今天 11-12 周四）。用户未说明请假类型，结合语境默认「事假」。`,
        `校验：事假余额 ${annual.total - annual.used} 天，本次 1 天，余额充足；无同日期冲突。`,
        `调用 submit_leave 前先生成确认卡片，用户点击确认后才真正写入。`],
      steps: [
        { tool: 'get_leave_balance', arg: `empId=${me().id}, type="personal"`, result: '余额 3 天，充足' },
        { tool: 'query_leave_records', arg: `empId=${me().id}, range="2026-11"`, result: '无重叠申请' }
      ],
      html: `<div class="ai-say">已为你准备一张请假单，请确认信息后提交（写操作需要二次确认）：</div>
        <div class="ai-confirm">
          <div class="ai-confirm-head">${icon('alert')}<b>待确认 · submit_leave</b></div>
          <div class="ai-confirm-rows">
            <div><span>申请人</span><b>${me().name} · ${me().dept}</b></div>
            <div><span>请假类型</span><b>事假（无薪）</b></div>
            <div><span>时间</span><b>2026-11-16（周一）全天</b></div>
            <div><span>时长</span><b>1 天 · 余额 3 天</b></div>
            <div><span>审批链</span><b>部门经理 → 人事</b></div>
          </div>
          <div class="ai-confirm-foot">
            <button class="btn sm" type="button" data-ai="cancel">取消</button>
            <button class="btn sm primary" type="button" data-ai="confirm-leave">${icon('check')}确认提交</button>
          </div>
        </div>
        <div class="ai-note">${icon('lock')}确认令牌 5 分钟内有效；提交后可随时撤回。</div>`
    };
  }

  function answerReport(q) {
    return {
      think: [`用户要「生成本月考勤报表」，属于导出类工具 export_report。`,
        `先统计 11 月应出勤、实出勤、迟到、请假、缺卡五个指标，再交给导出工具生成 xlsx。`,
        `导出文件只包含当前角色数据范围内的员工，避免越权。`],
      steps: [
        { tool: 'query_attendance_stat', arg: 'month="2026-11", groupBy="dept"', result: '5 个部门 · 21 个工作日' },
        { tool: 'export_report', arg: 'type="attendance", month="2026-11", format="xlsx"', result: 'attendance_202611.xlsx · 38KB' }
      ],
      html: `<div class="ai-say">本月考勤报表已生成：<b>attendance_202611.xlsx</b>（含 5 个部门、21 个工作日、迟到与缺卡明细）。</div>
        <div class="ai-table-wrap"><table class="ai-table"><thead><tr><th>部门</th><th class="num">出勤率</th><th class="num">迟到</th><th class="num">请假</th></tr></thead>
          <tbody><tr><td>研发部</td><td class="num">96.4%</td><td class="num">7</td><td class="num">4</td></tr>
          <tr><td>市场部</td><td class="num">97.1%</td><td class="num">2</td><td class="num">3</td></tr>
          <tr><td>人力资源部</td><td class="num">98.2%</td><td class="num">1</td><td class="num">1</td></tr></tbody></table></div>
        <div class="ai-say"><button class="btn sm" data-act="toast" data-msg="报表已开始下载（演示）">${icon('download')}下载报表</button></div>
        <div class="ai-meta-row">${icon('check')}已调用 2 个工具 · 任务写入 ai_action_log</div>`
    };
  }

  function answerCount(q) {
    const total = DB.activeEmployees().length;
    const rd = DB.headcount(3);
    return {
      think: [`「${q}」是组织人数问题，调用 count_dept_employees 即可。`,
        `当前权限为 ${DB.roles[role].scope}，可聚合到部门层级。`],
      steps: [{ tool: 'count_dept_employees', arg: 'deptId=3, includeChildren=true', result: `${rd} 人（前端 5 / 后端 5 / 测试 3）` }],
      html: `<div class="ai-say">研发部共 <b>${rd} 人</b>（含 3 个下属小组），全公司在职 <b>${total} 人</b>。其中研发部占比 ${Math.round((rd / total) * 100)}%。</div>
        ${U.barRows(DB.depts.filter((d) => d.parentId === 0).map((d) => ({ label: d.name, value: DB.headcount(d.id) })), { suffix: ' 人' })}
        <div class="ai-meta-row">${icon('check')}已调用 1 个工具 · 数据截至 ${DB.today}</div>`
    };
  }

  function answerSalary(q) {
    if (role === 'MANAGER' || role === 'EMPLOYEE') {
      return {
        think: [`用户想查「${q}」，但当前角色是 ${DB.roles[role].label}，数据范围仅「${DB.roles[role].scope}」。`,
          `薪资属于敏感字段，权限矩阵中只有 ADMIN / HR 可读全公司；即使调用 query_salary_overview，服务端也会按 data scope 过滤为空。`,
          `不调用工具，直接说明原因并给出可行替代。`],
        steps: [],
        html: `<div class="ai-say">这个我查不了。</div>
          <div class="ai-deny"><b>权限不足 · 已拦截</b><p>薪资数据仅对 ADMIN / HR 开放，当前身份「${DB.roles[role].label}」的数据范围是「${DB.roles[role].scope}」。你可以在「我的薪资」查看本人工资条，或发起一次薪资异议申诉。</p></div>
          <div class="ai-note">${icon('lock')}助手继承登录用户的权限，不会绕过数据范围；本次拦截已记入 ai_action_log。</div>`
      };
    }
    const list = scopeList();
    const rows = list.map((e) => DB.salaryOf(e.id, '2026-11'));
    const gross = rows.reduce((a, r) => a + r.gross, 0);
    const net = rows.reduce((a, r) => a + r.net, 0);
    return {
      think: [`HR 查询全公司工资总额，权限允许。`,
        `口径：2026-11 应发合计 = 基本 + 岗位 + 绩效 + 补贴；不含年终奖与股权。`,
        `需要先按部门聚合，再汇总，避免把试用期与待离职人员漏掉。`],
      steps: [
        { tool: 'query_salary_overview', arg: 'month="2026-11", groupBy="dept"', result: `${list.length} 人 · 应发合计 ¥${fmt.num(gross)}` },
        { tool: 'get_employee_structure', arg: 'groupBy="level"', result: '职级分布已同步' }
      ],
      html: `<div class="ai-say">2026 年 11 月，全公司 ${list.length} 人应发工资合计 <b>¥${fmt.num(gross)}</b>，实发 <b>¥${fmt.num(net)}</b>（含社保公积金与个税代扣）。</div>
        <div class="ai-table-wrap"><table class="ai-table"><thead><tr><th>部门</th><th class="num">人数</th><th class="num">应发合计</th></tr></thead><tbody>
          ${DB.depts.filter((d) => d.parentId === 0).map((d) => {
            const emps = DB.deptEmployees(d.id, true);
            const g = emps.reduce((a, e) => a + DB.salaryOf(e.id, '2026-11').gross, 0);
            return `<tr><td>${d.name}</td><td class="num">${emps.length}</td><td class="num">¥${fmt.num(g)}</td></tr>`;
          }).join('')}
        </tbody></table></div>
        <div class="ai-meta-row">${icon('check')}已调用 2 个工具 · 金额四舍五入到元</div>`
    };
  }

  function answerTeamLeave(q) {
    const WEEK_START = '2026-11-09', WEEK_END = '2026-11-15';
    const overlap = (l) => !(l.end < WEEK_START || l.start > WEEK_END);
    const rows = DB.leaves.filter((l) => scopeList().some((e) => e.id === l.empId) && overlap(l));
    const people = new Set(rows.map((l) => l.empId)).size;
    return {
      think: [`按「本周」过滤：2026-11-09 至 2026-11-15，判断条件是请假区间与本周有交集。`,
        `只看当前角色数据范围内的请假单，包含已通过与待审批；同一人多条记录合并计算人数。`],
      steps: [{ tool: 'query_leave_records', arg: 'range="2026-11-09..2026-11-15"', result: `${rows.length} 条记录 · ${people} 人` }],
      html: `<div class="ai-say">本周（11-09 至 11-15）团队共有 <b>${people}</b> 人请假，共 <b>${rows.length}</b> 条记录：</div>
        <div class="ai-table-wrap"><table class="ai-table"><thead><tr><th>员工</th><th>类型</th><th>时间</th><th>状态</th></tr></thead><tbody>
          ${rows.map((l) => `<tr><td>${DB.byId(l.empId).name}</td><td>${DB.leaveType(l.type).label}</td><td>${l.start.slice(5)} → ${l.end.slice(5)}</td><td>${l.status}</td></tr>`).join('')}
        </tbody></table></div>
        <div class="ai-meta-row">${icon('check')}已调用 1 个工具</div>`
    };
  }

  function fallback(q) {
    return {
      think: [`用户输入「${q}」，没有命中明确的工具意图。`,
        `助手能力边界：员工查询、考勤统计、假期余额、请假审批、薪资概览、组织架构、报表导出。`,
        `不编造数据，给出可执行的三条建议。`],
      steps: [],
      html: `<div class="ai-say">我可以帮你处理这几类事情：<b>查员工</b>、<b>看考勤</b>、<b>算假期余额</b>、<b>发起/审批请假</b>、<b>看薪资概览</b>、<b>导出报表</b>。</div>
        <div class="ai-say">试试这样问：「研发部这个月谁迟到最多」「我还有几天年假」「帮我请下周一整天事假」「生成本月考勤报表」。</div>
        <div class="ai-note">${icon('spark')}涉及写操作时，我会先给出确认卡片，你确认后才执行。</div>`
    };
  }

  function route(q) {
    const t = q.toLowerCase();
    if (/迟到|考勤|打卡/.test(q)) return answerLate(q);
    if (/工资|薪资|人力成本|总额/.test(q)) return answerSalary(q);
    if (/请假.*(帮|申请|请下|提交)|帮我请|请下周一/.test(q)) return answerSubmit(q);
    if (/余额|年假|假期/.test(q)) return answerBalance(q);
    if (/报表|导出/.test(q)) return answerReport(q);
    if (/多少人|人数|多少人|编制/.test(q)) return answerCount(q);
    if (/谁请假|团队.*请假|本周.*请假/.test(q)) return answerTeamLeave(q);
    return fallback(q);
  }

  /* ---------------- 发送 ---------------- */
  function renderAnswer(data) {
    const head = `<div class="ai-say"><p><b>${esc(data.title || '查询结果')}</b></p><p>${esc(data.text || '')}</p>`;
    let table = '';
    if (Array.isArray(data.columns) && Array.isArray(data.rows) && data.rows.length) {
      table = `<div class="table-wrap"><table class="table ai-table"><thead><tr>${data.columns
        .map((c) => `<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${data.rows
        .map((row) => `<tr>${row.map((cell) => `<td>${esc(String(cell))}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
    }
    const note = data.note ? `<p class="ai-note">${esc(data.note)}</p>` : '';
    const action = data.action
      ? `<button class="btn sm" data-act="${esc(data.action.act)}">${esc(data.action.label)}</button>`
      : '';
    const meta = `<div class="ai-meta-row"><span class="ai-badge">实时数据</span><span>${esc(data.tool || 'local')} · ${data.tookMs || 0} ms</span></div></div>`;
    return head + table + note + action + meta;
  }

  async function send(text) {
    const q = String(text || '').trim();
    if (!q) return;
    if (busy) { U.toast('助手正在处理上一条，请稍候'); return; }
    busy = true;
    addUser(q);
    renderQuick();
    const bubble = botShell();
    const slot = bubble.querySelector('.ai-slot');
    await sleep(260);
    slot.innerHTML = thinking('正在查询系统实时数据', '0.6');
    scroll();
    try {
      const res = await fetch('/api/ai/chat', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ question: q })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        throw new Error((data.error && data.error.message) || '助手暂时不可用，请稍后再试');
      }
      await sleep(220);
      slot.insertAdjacentHTML('beforeend', renderAnswer(data));
    } catch (err) {
      slot.insertAdjacentHTML('beforeend', `<div class="ai-say"><p>${esc(err.message || '助手暂时不可用，请稍后再试')}</p><p class="ai-note">你仍可以在对应页面完成操作；如果问题持续，请联系运维人员。</p></div>`);
    }
    const typing = bubble.querySelector('.ai-typing');
    if (typing) typing.remove();
    scroll();
    busy = false;
  }

  /* ---------------- 面板控制 ---------------- */
  function reset() {
    const b = bodyEl();
    if (!b) return;
    b.innerHTML = `<div class="ai-greet">
      <div class="ai-greet-head"><span class="ai-mark" style="width:30px;height:30px;border-radius:9px;display:grid;place-items:center;background:var(--accent-tint);border:1px solid var(--accent-line);color:var(--accent-2)">${icon('spark')}</span>
        <div><b>智汇助手</b><small>实时数据 · 权限随账号 · 只读回答</small></div></div>
      <p>你好，${me().name}。我可以查询你权限范围内的考勤、假期、审批与人员数据，回答直接来自系统数据库。</p>
      <p class="faint" style="font-size:10.5px">试试下面的问题，或直接输入你的需求。</p>
    </div>`;
    renderQuick();
    greeted = true;
  }

  function greet() {
    reset();
    greeted = true;
  }

  function open() {
    const panel = $('#ai-panel');
    const fab = $('#btn-ai');
    if (window.innerWidth < 620) {
      panel.style.left = '';
      panel.style.top = '';
      panel.style.right = '';
      panel.style.bottom = '';
    }
    panel.classList.add('is-open');
    panel.setAttribute('aria-hidden', 'false');
    if (fab) fab.classList.add('is-open');
    if (!greeted || !bodyEl().children.length) reset();
    setTimeout(() => { const t = $('#ai-text'); if (t && window.innerWidth > 700) t.focus(); }, 260);
    scroll();
  }
  function close() {
    $('#ai-panel').classList.remove('is-open');
    $('#ai-panel').setAttribute('aria-hidden', 'true');
    $('#btn-ai').classList.remove('is-open');
  }
  function toggle() { $('#ai-panel').classList.contains('is-open') ? close() : open(); }

  function setRole(r) {
    role = r;
    const m = me();
    const el = $('#ai-scope');
    if (el) el.textContent = `以 ${m.name} 的身份执行 · 权限 ${DB.roles[r].label}`;
    renderQuick();
  }

  /* ---------------- 事件 ---------------- */
  /* 拖动：按住头部空白处可移动面板，位置限制在视口内 */
  function initDrag() {
    const panel = $('#ai-panel');
    if (!panel) return;
    const head = panel.querySelector('.ai-head');
    if (!head) return;
    let drag = null;
    head.addEventListener('pointerdown', (e) => {
      if (window.innerWidth < 620) return;
      if (panel.classList.contains('is-full')) return;
      if (e.button !== 0 || e.target.closest('button, a, input, textarea')) return;
      const r = panel.getBoundingClientRect();
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, left: r.left, top: r.top, w: r.width, h: r.height };
      panel.style.left = r.left + 'px';
      panel.style.top = r.top + 'px';
      panel.style.right = 'auto';
      panel.style.bottom = 'auto';
      panel.classList.add('is-dragging');
      if (head.setPointerCapture) head.setPointerCapture(e.pointerId);
      e.preventDefault();
    });
    head.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const left = Math.max(8, Math.min(drag.left + e.clientX - drag.x, window.innerWidth - drag.w - 8));
      const top = Math.max(8, Math.min(drag.top + e.clientY - drag.y, window.innerHeight - drag.h - 8));
      panel.style.left = left + 'px';
      panel.style.top = top + 'px';
    });
    const endDrag = (e) => {
      if (!drag) return;
      drag = null;
      panel.classList.remove('is-dragging');
      if (head.releasePointerCapture && head.hasPointerCapture && head.hasPointerCapture(e.pointerId)) {
        head.releasePointerCapture(e.pointerId);
      }
    };
    head.addEventListener('pointerup', endDrag);
    head.addEventListener('pointercancel', endDrag);
    head.addEventListener('lostpointercapture', endDrag);
    window.addEventListener('resize', () => {
      if (window.innerWidth < 620) {
        panel.style.left = '';
        panel.style.top = '';
        panel.style.right = '';
        panel.style.bottom = '';
        return;
      }
      if (!panel.style.left) return;
      const r = panel.getBoundingClientRect();
      panel.style.left = Math.max(8, Math.min(r.left, window.innerWidth - r.width - 8)) + 'px';
      panel.style.top = Math.max(8, Math.min(r.top, window.innerHeight - r.height - 8)) + 'px';
    });
  }

  function init() {
    setRole(window.APPST ? window.APPST.role : 'HR');
    initDrag();
    const full = $('#ai-full');
    if (full) {
      full.addEventListener('click', () => {
        const panel = $('#ai-panel');
        const on = panel.classList.toggle('is-full');
        full.title = on ? '退出全屏' : '全屏';
        full.setAttribute('aria-label', full.title);
        const use = full.querySelector('use');
        if (use) use.setAttribute('href', on ? '#i-shrink' : '#i-expand');
        if (on) {
          panel.style.left = '';
          panel.style.top = '';
          panel.style.right = '';
          panel.style.bottom = '';
        }
        scroll();
      });
    }
    document.addEventListener('click', (e) => {
      const ask = e.target.closest('[data-ai="ask"]');
      if (ask) { send(ask.dataset.q); return; }
    });
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      const panel = $('#ai-panel');
      if (panel && panel.classList.contains('is-full')) {
        panel.classList.remove('is-full');
        const fullBtn = $('#ai-full');
        if (fullBtn) {
          fullBtn.title = '全屏';
          const use = fullBtn.querySelector('use');
          if (use) use.setAttribute('href', '#i-expand');
        }
      }
    });
  }

  window.AI = { init, open, close, toggle, reset, greet, send, setRole };
})();
