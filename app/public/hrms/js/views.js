/* =========================================================
   views.js — 页面视图（字符串模板）
   ========================================================= */
(function () {
  'use strict';

  const DB = window.DB;
  const U = window.UI;
  const { icon, av, pill, fmt, esc } = U;
  const S = () => window.APPST;

  /* ---------------- shared bits ---------------- */
  function pageHead(eyebrow, title, sub, actions, opts) {
    const cls = opts && opts.cover ? 'page-head is-cover' : 'page-head';
    return `<div class="${cls}">
      <div class="page-head-main">
        <p class="eyebrow">${esc(eyebrow)}</p>
        <h1 class="page-title">${title}</h1>
        <p class="page-sub">${sub}</p>
      </div>
      ${actions ? `<div class="page-actions">${actions}</div>` : ''}
    </div>`;
  }

  function tabs(items, active, group) {
    return `<div class="tabs" role="tablist">${items.map((t) => `<button role="tab" class="tab ${t.key === active ? 'is-on' : ''}" data-act="tab" data-group="${group}" data-val="${t.key}">${t.label}${t.count != null ? `<span class="tab-count">${t.count}</span>` : ''}</button>`).join('')}</div>`;
  }

  function statCard(o) {
    const link = o.goto ? ` data-act="goto" data-val="${o.goto}" role="button" tabindex="0"` : '';
    const open = o.href
      ? `<a class="stat ${o.tone ? 'tone-' + o.tone : ''} is-link" href="${o.href}">`
      : `<div class="stat ${o.tone ? 'tone-' + o.tone : ''}${o.goto ? ' is-link' : ''}"${link}>`;
    const close = o.href ? '</a>' : '</div>';
    return `${open}
      <div class="stat-top">
        <span class="stat-label">${esc(o.label)}</span>
        ${o.icon ? `<span class="stat-ico">${icon(o.icon)}</span>` : ''}
      </div>
      <div class="stat-val"><span class="num">${o.value}</span>${o.unit ? `<em>${o.unit}</em>` : ''}</div>
      <div class="stat-foot">
        ${o.delta ? `<span class="tag-delta ${o.dir === 'down' ? 'down' : ''}">${o.dir === 'down' ? icon('chev-down') : '↑'}${o.delta}</span>` : ''}
        <span>${o.foot || ''}</span>
        ${o.spark ? `<span class="stat-spark">${o.spark}</span>` : ''}
      </div>
    ${close}`;
  }

  function seg(items, active, act, group) {
    return `<div class="seg">${items.map((i) => `<button data-act="${act}" data-group="${group || ''}" data-val="${i.val}" class="${i.val === active ? 'is-on' : ''}">${i.label}</button>`).join('')}</div>`;
  }

  function toolbarRight(html) { return '<div class="toolbar-right">' + html + '</div>'; }

  /* ---------------- notices（真实公告，覆盖 DB.announcements） ---------------- */
  function noticeItems() {
    return Array.isArray(DB.announcements) ? DB.announcements : [];
  }

  function noticeItem(a) {
    const unread = a.read === false;
    return `<li class="ann${unread ? ' is-unread' : ''}">
      <button class="ann-hit" data-act="view-notice" data-id="${a.id}">
        <span class="ann-tag group-tone-${a.category || 'general'}">${esc(a.tag || '公告')}</span>
        <span class="ann-main">
          <b>${esc(a.title)}${a.important ? '<span class="ann-flag" title="重要公告">重要</span>' : ''}${a.pinned ? '<span class="ann-flag is-pin" title="置顶">置顶</span>' : ''}</b>
          <small>${esc(a.date)} · ${esc(a.desc || '')}</small>
        </span>
        ${unread ? '<span class="ann-dot" aria-label="未读"></span>' : ''}
      </button>
    </li>`;
  }

  function announcementList(limit) {
    const list = noticeItems().slice(0, limit || 3);
    if (!list.length) return '<li class="ann-empty">暂无公告，总经理发布后全员可见。</li>';
    return list.map(noticeItem).join('');
  }

  /* ---------------- scope ---------------- */
  function scopeEmps(role) {
    const me = DB.byId(DB.users[role].empId);
    if (role === 'EMPLOYEE') return [me];
    if (role === 'MANAGER') {
      if (window.MGR && MGR.available) {
        const team = MGR.team();
        if (team.length) return team;
      }
      return DB.deptEmployees(me.deptId, true);
    }
    return DB.activeEmployees();
  }
  function pendingFor(role) {
    const me = DB.byId(DB.users[role].empId);
    return DB.leaves.filter((l) => {
      if (role === 'HR' || role === 'ADMIN') return l.status === '待HR';
      if (role === 'MANAGER') {
        if (l.status !== '待部门经理') return false;
        const e = DB.byId(l.empId);
        return e.deptId === me.deptId || [31, 32, 33].includes(e.deptId);
      }
      return l.empId === me.id && l.status !== '已通过' && l.status !== '已驳回';
    });
  }

  /* ---------------- daily aggregates ---------------- */
  function todayStats(list) {
    const out = { normal: 0, late: 0, leave: 0, missing: 0, early: 0, absent: 0 };
    list.forEach((e) => {
      const a = DB.attendanceOf(e.id, DB.today);
      if (a.status === '正常') out.normal++;
      else if (a.status === '迟到') out.late++;
      else if (a.status === '请假') out.leave++;
      else if (a.status === '缺卡') { if (a.in && a.in !== '—') out.missing++; else out.absent++; }
      else if (a.status === '早退') out.early++;
    });
    return out;
  }
  function monthStats(list, y, m) {
    let normal = 0, late = 0, early = 0, missing = 0, leave = 0;
    list.forEach((e) => {
      const s = DB.attendanceSummary(e.id, y, m);
      normal += s.normal; late += s.late; early += s.early; missing += s.missing; leave += s.leave;
    });
    return { normal, late, early, missing, leave };
  }
  function payrollTotal(list, month) {
    return list.reduce((a, e) => a + DB.salaryOf(e.id, month).gross, 0);
  }

  /* ---------------- hello ---------------- */
  function hello(role, me) {
    const list = scopeEmps(role);
    const ts = todayStats(list);
    const present = ts.normal + ts.late + ts.early + ts.missing;
    const pend = pendingFor(role).length;
    const probation = list.filter((e) => e.status === '试用').length;
    const birthdays = list.filter((e) => e.birthday.slice(5, 7) === '11').length;
    let title, sub, kpis;
    if (role === 'EMPLOYEE') {
      const ms = monthStats([me], 2026, 11);
      const spent = ms.normal + ms.late + ms.early;
      const elapsed = DB.NOV_WORKDAYS.filter((d) => d <= DB.today).length;
      const bal = DB.balanceOf(me.id);
      const years = Math.max(0.1, Math.round(((new Date(DB.today) - new Date(me.hireDate)) / 86400000 / 365) * 10) / 10);
      title = `上午好，${me.name}`;
      sub = `你已入职 <b>${years}</b> 年。本月已出勤 <b>${spent}</b> 天，年假还剩 <b>${bal.annual.total - bal.annual.used}</b> 天。`;
      kpis = [['应出勤（截至今日）', String(elapsed), '天'], ['已出勤', String(spent), '天'], ['今日状态', ts.missing ? '待补卡' : '已打卡', '']];
    } else if (role === 'MANAGER') {
      title = `上午好，${me.name}`;
      sub = `研发部及下属 3 个小组共 <b>${list.length}</b> 人，今日 <b>${present}</b> 人出勤、<b>${ts.late}</b> 人迟到，有 <b>${pend}</b> 条审批待你处理。`;
      kpis = [['团队成员', String(list.length), '人'], ['今日出勤', `${present}/${list.length}`, ''], ['待我审批', String(pend), '条']];
    } else {
      title = `上午好，${me.name}`;
      sub = `今天有 <b>${pend}</b> 条请假单待终审，<b>${ts.late}</b> 人迟到、<b>${ts.missing}</b> 人缺卡；本月薪资正在核算，发放后员工即可查看工资条。`;
      kpis = [['在职员工', String(list.length), '人'], ['试用期', String(probation), '人'], ['本月生日', String(birthdays), '人']];
    }
    const weekNo = (() => {
      const d = new Date(DB.today + 'T00:00:00');
      const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
      const day = t.getUTCDay() || 7;
      t.setUTCDate(t.getUTCDate() + 4 - day);
      const y0 = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
      return Math.ceil((((t - y0) / 86400000) + 1) / 7);
    })();
    return `<section class="hello">
      <div class="hello-main">
        <p class="eyebrow">${DB.todayLabel} · 第 ${weekNo} 周</p>
        <h1 class="hello-title">${title}<span class="hello-dot">。</span></h1>
        <p class="hello-sub">${sub}</p>
      </div>
      <div class="hello-side">
        ${kpis.map(([k, v, u]) => `<div class="hello-kv"><span>${k}</span><b class="num">${v}</b>${u ? `<em>${u}</em>` : ''}</div>`).join('')}
      </div>
      <div class="hello-actions">
        ${role === 'EMPLOYEE'
          ? `<button class="hello-btn" data-act="new-leave">${icon('calendar')}发起请假</button>`
          : `<button class="hello-btn" data-act="goto" data-val="leave">${icon('calendar')}审批中心<span class="hello-badge">${pend}</span></button>`}
        <button class="hello-btn" data-act="open-ai">${icon('spark')}问问智汇助手</button>
      </div>
    </section>`;
  }

  /* =========================================================
     DASHBOARD
     ========================================================= */
  function dashManagement(role, me) {
    const list = scopeEmps(role);
    const inScope = role === 'MANAGER';
    const ts = todayStats(list);
    const pend = pendingFor(role);
    const salaryMonth = DB.today.slice(0, 7);
    const cost = inScope ? 0 : payrollTotal(list, salaryMonth);
    const prevMonthDate = new Date(DB.today.slice(0, 7) + '-01');
    prevMonthDate.setMonth(prevMonthDate.getMonth() - 1);
    const prevSalaryMonth = prevMonthDate.toISOString().slice(0, 7);
    const prevCost = payrollTotal(list, prevSalaryMonth);
    const costDelta = prevCost ? { value: Math.abs((cost - prevCost) / prevCost * 100).toFixed(1) + '%', dir: cost >= prevCost ? 'up' : 'down' } : { value: '', dir: 'up' };
    const probation = list.filter((e) => e.status === '试用').length;
    const newHires = list.filter((e) => e.hireDate >= '2026-08-01').length;

    /* trend: 本月已过工作日 */
    const days = DB.NOV_WORKDAYS.filter((d) => d <= DB.today);
    const present = [], late = [], leaveSeries = [];
    days.forEach((d) => {
      let p = 0, l = 0, lv = 0;
      list.forEach((e) => {
        const a = DB.attendanceOf(e.id, d);
        if (['正常', '迟到', '早退'].includes(a.status)) p++;
        if (a.status === '迟到') l++;
        if (a.status === '请假') lv++;
      });
      present.push(p); late.push(l); leaveSeries.push(lv);
    });
    const labels = days.map((d) => Number(d.slice(8)) + '日');
    const rate = list.length ? Math.round((present[present.length - 1] / list.length) * 1000) / 10 : 0;
    const monthLeave = leaveSeries.reduce((sum, value) => sum + value, 0);

    /* dept bars */
    const deptBars = DB.depts.filter((d) => d.parentId === 0).map((d) => ({
      label: d.name,
      value: DB.headcount(d.id),
      color: d.id === me.deptId ? 'var(--accent)' : 'var(--line-3)'
    })).sort((a, b) => b.value - a.value);

    /* structure donut */
    const groups = [
      { name: '管理层 M', color: '#0c6e5c', value: list.filter((e) => e.level.startsWith('M')).length },
      { name: '资深 P7–P8', color: '#3a5e8c', value: list.filter((e) => /^P[78]$/.test(e.level)).length },
      { name: '骨干 P5–P6', color: '#c08030', value: list.filter((e) => /^P[56]$/.test(e.level)).length },
      { name: '初级 P3–P4', color: '#cbc4b5', value: list.filter((e) => /^P[34]$/.test(e.level)).length }
    ];

    const pendingRows = (pend.length ? pend : DB.leaves.filter((l) => l.status === '待HR').slice(0, 3)).map((l) => {
      const e = DB.byId(l.empId); const t = DB.leaveType(l.type);
      return `<button class="approval-mini" data-act="view-leave" data-id="${l.id}">
        ${av(e)}
        <span class="am-main"><b>${e.name}</b><small>${t.label} · ${fmt.date(l.start)}–${fmt.date(l.end)} · ${l.days} 天</small></span>
        <span class="am-days num">${l.days}</span>
        ${icon('chev-right')}
      </button>`;
    }).join('');

    const anns = announcementList(3);

    const scopeText = inScope ? '研发部（含前端/后端/测试组）' : '全公司';

    return `<div class="page">
      ${hello(role, me)}
      <div class="stat-grid">
        ${statCard({ label: inScope ? '团队成员' : '在职员工', value: list.length, unit: '人', icon: 'users', delta: `+${newHires} 近三月入职`, dir: 'up', foot: '含试用 ' + probation + ' 人', goto: 'employees', spark: U.spark([24, 26, 27, 29, 30, 31, list.length], 'var(--accent)') })}
        ${statCard({ label: '今日出勤率', value: rate, unit: '%', icon: 'clock', delta: `${ts.late} 人迟到`, dir: ts.late > 2 ? 'down' : 'up', foot: `请假 ${ts.leave} · 缺卡 ${ts.missing}`, goto: 'attendance', spark: U.spark([94, 96, 92, 97, 95, 93, rate], 'var(--accent)') })}
        ${statCard({ label: '待我审批', value: pend.length, unit: '单', icon: 'calendar', foot: pend.length ? `最早 ${String(pend.map((l) => l.start).filter(Boolean).sort()[0] || '').slice(5)} 生效` : '暂无待办', goto: 'leave', spark: U.spark([5, 4, 6, 3, 5, 4, pend.length], 'var(--warn)') })}
        ${inScope
          ? statCard({ label: '本月团队请假', value: monthLeave, unit: '人次', icon: 'calendar', foot: `今日请假 ${ts.leave} 人`, goto: 'leave', spark: U.spark([8, 6, 9, 7, 5, 6, monthLeave], 'var(--warn)') })
          : statCard({ label: '本月人力成本', value: Math.round(cost / 10000), unit: '万元', icon: 'yuan', delta: costDelta.value, dir: costDelta.dir, foot: `人均 ¥${fmt.num(Math.round(cost / list.length))}`, goto: 'reports', spark: U.spark([62, 66, 69, 72, 75, 78, cost / 10000], 'var(--info)') })}
      </div>

      <div class="dash-grid">
        <section class="card col-8">
          <div class="card-head">
            <div><p class="eyebrow">Attendance trend</p><h2 class="card-title">${scopeText} · 本月出勤趋势</h2><p class="card-sub">已过 ${days.length} 个工作日 · 数值为当日出勤人数</p></div>
            <div class="legend-inline"><span><i style="background:var(--accent)"></i>出勤</span><span><i style="background:var(--warn)"></i>迟到</span></div>
          </div>
          ${U.lineChart({ labels, series: [{ name: '出勤', color: '#0c6e5c', values: present, area: true }, { name: '迟到', color: '#c08030', values: late, dash: false }], yMin: 0, yMax: list.length + 2, label: '出勤趋势' })}
          <div class="chart-foot"><span>数据截至 ${DB.today} 18:00</span><a href="#" class="link" data-act="goto" data-val="attendance">查看考勤明细 ${icon('arrow-right')}</a></div>
        </section>

        <section class="card col-4">
          <div class="card-head">
            <div><p class="eyebrow">Approvals</p><h2 class="card-title">待办审批</h2></div>
            <span class="pill warn">${pend.length} 单</span>
          </div>
          <div class="approval-list">${pendingRows}</div>
          <div class="card-foot-link"><button class="btn ghost sm" data-act="goto" data-val="leave">全部审批 ${icon('arrow-right')}</button></div>
        </section>

        <section class="card col-5">
          <div class="card-head">
            <div><p class="eyebrow">Headcount</p><h2 class="card-title">部门人数</h2><p class="card-sub">含下属小组 · 在职 ${list.length} 人</p></div>
            <button class="icon-btn" title="导出部门人数" data-act="export-org">${icon('download')}</button>
          </div>
          ${U.barRows(deptBars, { suffix: ' 人' })}
          <div class="mini-note">${icon('pin')} 研发部为最大部门，占全员 ${Math.round((DB.headcount(3) / list.length) * 100)}%</div>
        </section>

        <section class="card col-3">
          <div class="card-head"><div><p class="eyebrow">Structure</p><h2 class="card-title">职级结构</h2></div></div>
          <div class="structure">
            ${U.donut(groups, { centerLabel: '在册人数' })}
            ${U.legend(groups)}
          </div>
        </section>

        <section class="card col-4">
          <div class="card-head"><div><p class="eyebrow">Notice</p><h2 class="card-title">公告与制度</h2></div><a class="link" href="#" data-act="goto" data-val="notices">全部 ${noticeItems().length} 条 ${icon('arrow-right')}</a></div>
          <ul class="ann-list">${anns}</ul>
        </section>

        <section class="card col-8">
          <div class="card-head">
            <div><p class="eyebrow">Inbox</p><h2 class="card-title">最新通知</h2></div>
            <span class="chip">${(DB.notifications || []).filter((n) => !n.read).length} 条未读</span>
          </div>
          <ul class="act-list">${(DB.notifications || []).slice(0, 5).map((n) => `<li class="act">
            <span class="act-ico">${icon('bell')}</span>
            <div class="act-main"><b>${esc(n.title)}</b><small>${esc(n.time || '')} · ${esc(n.desc || '')}</small></div>
          </li>`).join('') || '<li class="empty">暂无通知</li>'}</ul>
        </section>

        <section class="card col-4">
          <div class="card-head"><div><p class="eyebrow">Shortcuts</p><h2 class="card-title">快捷入口</h2></div></div>
          <div class="quick-grid">
            ${['HR', 'ADMIN'].includes(role)
              ? `<button class="quick" data-act="new-employee">${icon('plus')}<span>新增员工</span></button>
                 <button class="quick" data-act="import">${icon('upload')}<span>导入花名册</span></button>`
              : `<button class="quick" data-act="goto" data-val="attendance">${icon('clock')}<span>团队考勤</span></button>
                 <button class="quick" data-act="goto" data-val="leave">${icon('calendar')}<span>待我审批</span></button>`}
            <button class="quick" data-act="export-attendance">${icon('download')}<span>导出月报</span></button>
            <button class="quick" data-act="goto" data-val="reports">${icon('chart')}<span>统计报表</span></button>
          </div>
        </section>
      </div>
    </div>`;
  }

  function dashEmployee(me) {
    const list = [me];
    const ym = DB.today.split('-').map(Number);
    const year = ym[0], month = ym[1];
    const bal = DB.balanceOf(me.id);
    const sum = DB.attendanceSummary(me.id, year, month);
    const today = DB.attendanceOf(me.id, DB.today);
    const salMonth = DB.salaryMonths[0] || `${year}-${String(month).padStart(2, '0')}`;
    const sal = DB.salaryOf(me.id, salMonth) || { net: 0, gross: 0, tax: 0, base: 0, post: 0, perf: 0, allowance: 0 };
    const myLeaves = DB.leaves.filter((l) => l.empId === me.id);
    const pending = myLeaves.filter((l) => l.status !== '已通过' && l.status !== '已驳回' && l.status !== '已撤回');
    const anns = announcementList(3);

    const attDays = DB.monthWorkdays(year, month).filter((d) => d <= DB.today).slice(-7).map((d) => {
      const a = DB.attendanceOf(me.id, d);
      return { d, a };
    });
    const salLabel = salMonth.replace('-', ' 年 ') + ' 月';
    const prevSal = DB.salaryOf(me.id, DB.salaryMonths[1]);
    const salDelta = prevSal && prevSal.net
      ? (Math.abs(sal.net - prevSal.net) / prevSal.net < 0.0005
        ? { value: '', dir: 'up' }
        : { value: Math.abs((sal.net - prevSal.net) / prevSal.net * 100).toFixed(1) + '%', dir: sal.net >= prevSal.net ? 'up' : 'down' })
      : { value: '', dir: 'up' };
    const pendStage = pending.some((l) => l.status === '待HR') ? '含人事终审' : (pending.some((l) => l.status === '待部门经理') ? '等待部门经理' : '暂无待办');

    return `<div class="page">
      ${hello('EMPLOYEE', me)}
      <div class="stat-grid">
        ${statCard({ label: '本月已出勤', value: sum.normal + sum.late + sum.early, unit: `/ ${sum.workdays} 天`, icon: 'clock', foot: `迟到 ${sum.late} 次 · 缺卡 ${sum.missing} 次`, goto: 'my-attendance' })}
        ${statCard({ label: '年假余额', value: bal.annual.total - bal.annual.used, unit: '天', icon: 'calendar', foot: `总额 ${bal.annual.total} 天 · 已用 ${bal.annual.used} 天`, goto: 'my-leave' })}
        ${statCard({ label: '待审批申请', value: pending.length, unit: '单', icon: 'file', foot: pending.length ? pendStage : '暂无待办', goto: 'my-leave' })}
        ${statCard({ label: '最近实发', value: fmt.num(sal.net), unit: '元', icon: 'yuan', delta: salDelta.value, dir: salDelta.dir, foot: `${salLabel}工资`, goto: 'my-salary' })}
      </div>

      <div class="dash-grid">
        <section class="card col-7">
          <div class="card-head">
            <div><p class="eyebrow">Punch clock</p><h2 class="card-title">今日打卡</h2><p class="card-sub">定位打卡 · 需授权浏览器位置 · 弹性区间 09:00–09:05</p></div>
            ${pill(today.status)}
          </div>
          <div class="punch">
            <div class="punch-time num">${today.in !== '—' ? today.in : '—'}</div>
            <div class="punch-info">
              <b>${today.in === '—' ? '尚未打卡' : '上班已打卡'}</b>
              <small>${today.inPlace || today.outPlace || '定位信息将在打卡时获取'}</small>
              ${today.out && today.out !== '—' ? `<small class="punch-out">下班 ${today.out}${today.outPlace ? ' · ' + today.outPlace : ''}</small>` : ''}
            </div>
            ${today.out && today.out !== '—'
              ? `<span class="pill ok">今日已完成</span>`
              : `<button class="btn primary" data-act="punch">${icon('clock')}${today.in === '—' ? '上班打卡' : '下班打卡'}</button>`}
          </div>
          <div class="punch-week">${attDays.map(({ d, a }) => `<div class="pw-day ${a.status === '正常' ? 'ok' : a.status === '请假' ? 'lv' : a.status === '迟到' ? 'late' : ''}">
            <span>${DB.weekdayCn[DB.parse(d).getDay()]}</span><b>${Number(d.slice(8))}</b><small>${a.status}</small>
          </div>`).join('')}</div>
        </section>

        <section class="card col-5">
          <div class="card-head"><div><p class="eyebrow">Balance</p><h2 class="card-title">假期余额</h2></div><button class="link-quiet" data-act="goto" data-val="my-leave">明细</button></div>
          <div class="balance-list">
            ${['annual', 'sick', 'comp', 'personal'].map((k) => {
              const b = DB.balanceOf(me.id)[k], total = b.total || 1, left = b.total - b.used;
              const t = DB.leaveType(k);
              return `<div class="balance">
                <div class="balance-top"><span>${t.label}</span><b class="num">${left}</b><em>/ ${b.total} 天</em></div>
                <div class="bar-track"><div class="bar-fill" style="width:${(left / total) * 100}%;background:${t.color}"></div></div>
              </div>`;
            }).join('')}
          </div>
          <button class="btn block" data-act="new-leave" style="margin-top:14px">${icon('plus')}发起请假申请</button>
        </section>

        <section class="card col-7">
          <div class="card-head"><div><p class="eyebrow">Payslip</p><h2 class="card-title">最近工资条</h2><p class="card-sub">${salLabel} · ${sal.status || '已发放'}</p></div><button class="link-quiet" data-act="goto" data-val="my-salary">全部工资条</button></div>
          <div class="payslip-mini">
            <div class="pm-left"><span>实发工资</span><b class="num">¥ ${fmt.num(sal.net)}</b><small>应发 ¥${fmt.num(sal.gross)} · 个税 ¥${fmt.num(sal.tax)}</small></div>
            <div class="pm-bars">
              ${[['基本工资', sal.base, '#0c6e5c'], ['岗位工资', sal.post, '#3a5e8c'], ['绩效奖金', sal.perf, '#c08030'], ['补贴', sal.allowance, '#cbc4b5']].map(([k, v, c]) => `<span class="pm-bar" style="--w:${(v / sal.gross) * 100}%;--c:${c}"><i></i><em>${k}</em><b>${fmt.num(v)}</b></span>`).join('')}
            </div>
          </div>
        </section>

        <section class="card col-5">
          <div class="card-head"><div><p class="eyebrow">Notice</p><h2 class="card-title">公告</h2></div><a class="link" href="#" data-act="goto" data-val="notices">全部 ${noticeItems().length} 条 ${icon('arrow-right')}</a></div>
          <ul class="ann-list">${anns}</ul>
        </section>
      </div>
    </div>`;
  }

  function dashAdmin(me) {
    if (window.ADM && ADM.available) return dashAdminLive(me);
    const list = DB.activeEmployees();
    const ts = todayStats(list);
    return `<div class="page">
      ${hello('ADMIN', me)}
      <div class="stat-grid">
        ${statCard({ label: '系统账号', value: 32, unit: '个', icon: 'user', foot: '启用 30 · 停用 2' })}
        ${statCard({ label: '角色与权限组', value: 4, unit: '组', icon: 'lock', foot: '数据范围 4 级' })}
        ${statCard({ label: '今日登录', value: 27, unit: '次', icon: 'check', delta: '8.0%', dir: 'up', foot: '失败 1 次（已锁定）' })}
        ${statCard({ label: 'AI 助手调用', value: '1,284', unit: '次', icon: 'spark', delta: '12.4%', dir: 'up', foot: '本月 · 平均 386ms' })}
      </div>
      <div class="dash-grid">
        <section class="card col-8">
          <div class="card-head"><div><p class="eyebrow">System health</p><h2 class="card-title">服务健康度</h2><p class="card-sub">最近 24 小时 · 采样间隔 5 分钟</p></div>${pill('全部正常', 'ok')}</div>
          ${U.lineChart({ labels: ['00:00', '04:00', '08:00', '10:00', '12:00', '14:00', '16:00', '18:00'], series: [{ name: '响应时间', color: '#0c6e5c', values: [182, 164, 210, 246, 302, 288, 334, 296], area: true }], yMin: 100, suffix: 'ms', label: '接口响应时间' })}
          <div class="health-grid">
            ${[['应用服务', 'UP', '运行 26 天'], ['MySQL 8.0', 'UP', '连接 18/100'], ['Redis 缓存', 'UP', '命中率 96.2%'], ['AI 网关', 'UP', '限流 0 次']].map(([n, s, d]) => `<div class="health"><span class="health-dot"></span><div><b>${n}</b><small>${d}</small></div><em>${s}</em></div>`).join('')}
          </div>
        </section>
        <section class="card col-4">
          <div class="card-head"><div><p class="eyebrow">Accounts</p><h2 class="card-title">账号概览</h2></div><button class="link-quiet" data-act="goto" data-val="settings">管理</button></div>
          <div class="account-list">
            ${[['ADMIN', 1, '顾承宇'], ['HR', 5, '郑望 等'], ['MANAGER', 6, '沈知远 等'], ['EMPLOYEE', 20, '普通员工']].map(([r, n, who]) => `<div class="account-row"><span class="pill soft">${r}</span><div><b>${n} 个账号</b><small>${who}</small></div><span class="mono faint">${Math.round(n / 32 * 100)}%</span></div>`).join('')}
          </div>
          <hr class="divider">
          <div class="mini-note">${icon('alert')} 2 个账号超过 90 天未登录，建议停用</div>
        </section>
        <section class="card col-6">
          <div class="card-head"><div><p class="eyebrow">Operations</p><h2 class="card-title">高风险操作日志</h2></div><span class="chip">最近 7 天</span></div>
          <div class="table-wrap"><table class="table">
            <thead><tr><th>操作人</th><th>动作</th><th>对象</th><th>时间</th></tr></thead>
            <tbody>
              ${[['林澈', '修改薪资标准', '陈屿 / 2026-11', '11-12 10:24'], ['顾承宇', '分配角色', '邵广川 → MANAGER', '11-11 16:02'], ['林澈', '导出员工数据', '33 条记录', '11-11 09:41'], ['顾承宇', '停用账号', 'Zhang.Wei', '11-10 14:18']].map(([a, b, c, d]) => `<tr><td class="td-main">${a}</td><td>${b}</td><td class="faint">${c}</td><td class="mono faint">${d}</td></tr>`).join('')}
            </tbody>
          </table></div>
        </section>
        <section class="card col-6">
          <div class="card-head"><div><p class="eyebrow">AI usage</p><h2 class="card-title">AI 能力调用分布</h2></div><span class="chip">13 个工具</span></div>
          ${U.barRows([{ label: 'query_employee', value: 412 }, { label: 'query_attendance_stat', value: 286 }, { label: 'get_leave_balance', value: 208 }, { label: 'query_salary_overview', value: 154 }, { label: 'submit_leave', value: 96 }], { suffix: ' 次' })}
        </section>
      </div>
    </div>`;
  }

  function dashboard(s) {
    const me = DB.byId(DB.users[s.role].empId);
    if (s.role === 'GM') return dashGm(s);
    if (s.role === 'EMPLOYEE') return dashEmployee(me);
    if (s.role === 'ADMIN') return dashAdmin(me);
    return dashManagement(s.role, me);
  }

  /* =========================================================
     EMPLOYEES
     ========================================================= */
  function employeeTableRow(e, role, selected) {
    const canManage = role === 'HR' || role === 'ADMIN';
    const canSelect = role !== 'EMPLOYEE';
    if (!canSelect) {
      return `<tr data-act="view-employee" data-id="${e.id}" class="row-click">
      <td class="table-check"><input type="checkbox" aria-label="选择 ${e.name}" disabled></td>
      <td><div class="cell-emp">${av(e)}<div><b>${e.name}</b><small>${e.empNo}</small></div></div></td>
      <td>${e.dept}</td>
      <td><div class="cell-two"><b>${e.position}</b><small>${e.level}</small></div></td>
      <td>${pill(e.status)}</td>
      <td class="mono faint">${e.hireDate}</td>
      <td class="mono faint">${e.phone.replace(/(\d{3})\d{4}(\d{4})/, '$1****$2')}</td>
      <td class="td-actions"><div class="row-actions">
        <button class="icon-btn" data-act="view-employee" data-id="${e.id}" title="查看档案">${icon('file')}</button>
        <button class="icon-btn" data-act="row-more" data-id="${e.id}" title="更多">${icon('more')}</button>
      </div></td>
    </tr>`;
    }
    return `<tr data-act="select-emp" data-id="${e.id}" class="row-click ${selected ? 'is-selected' : ''}">
      <td class="table-check"><input type="checkbox" aria-label="选择 ${e.name}" ${selected ? 'checked' : ''}></td>
      <td><div class="cell-emp">${av(e)}<div><b>${e.name}</b><small>${e.empNo}</small></div></div></td>
      <td>${e.dept}</td>
      <td><div class="cell-two"><b>${e.position}</b><small>${e.level}</small></div></td>
      <td>${pill(e.status)}</td>
      <td class="mono faint">${e.hireDate}</td>
      <td class="mono faint">${e.phone.replace(/(\d{3})\d{4}(\d{4})/, '$1****$2')}</td>
      <td class="td-actions"><div class="row-actions">
        <button class="icon-btn" data-act="view-employee" data-id="${e.id}" title="查看档案">${icon('file')}</button>
        ${canManage ? `<button class="icon-btn" data-act="edit-employee" data-id="${e.id}" title="编辑">${icon('edit')}</button>` : ''}
        <button class="icon-btn" data-act="row-more" data-id="${e.id}" title="更多">${icon('more')}</button>
      </div></td>
    </tr>`;
  }

  function employees(s) {
    const role = s.role, me = DB.byId(DB.users[role].empId);
    let list = scopeEmps(role).slice();
    if (s.dept && s.dept !== 'all') {
      const ids = [Number(s.dept), ...DB.depts.filter((d) => d.parentId === Number(s.dept)).map((d) => d.id)];
      list = list.filter((e) => ids.includes(e.deptId));
    }
    if (s.status && s.status !== 'all') list = list.filter((e) => e.status === s.status);
    if (s.q) {
      const q = s.q.trim().toLowerCase();
      list = list.filter((e) => (e.name + e.empNo + e.position + e.phone + e.email).toLowerCase().includes(q));
    }
    list.sort((a, b) => a.empNo.localeCompare(b.empNo));
    const total = list.length;
    const size = 10;
    const pages = Math.max(1, Math.ceil(total / size));
    const pageNo = Math.min(s.pageNo || 1, pages);
    const rows = list.slice((pageNo - 1) * size, pageNo * size);

    const allList = scopeEmps(role);
    const counts = {
      active: allList.filter((e) => e.status === '在职').length,
      probation: allList.filter((e) => e.status === '试用').length,
      leaving: allList.filter((e) => e.status === '待离职').length,
      newbie: allList.filter((e) => e.hireDate >= '2026-08-01').length
    };

    const deptOpts = DB.depts.map((d) => `<option value="${d.id}" ${String(s.dept) === String(d.id) ? 'selected' : ''}>${d.parentId ? '　└ ' : ''}${d.name}</option>`).join('');

    const pager = Array.from({ length: pages }, (_, i) => i + 1).map((n) => `<button class="pager-num ${n === pageNo ? 'is-on' : ''}" data-act="page" data-val="${n}">${n}</button>`).join('');

    const canManage = role === 'HR' || role === 'ADMIN';
    const canSelect = role !== 'EMPLOYEE';
    const selIds = (s.empSel || []).map(Number);
    const selSet = new Set(selIds);
    const pageIds = rows.map((e) => e.id);
    const allPageSelected = pageIds.length > 0 && pageIds.every((id) => selSet.has(id));
    const selCount = selIds.length;
    const bulk = canSelect && selCount
      ? `<div class="bulk-bar"><span>已选 <b class="num">${selCount}</b> 人</span>
           <button class="btn sm" data-act="export-selected">${icon('download')}导出所选</button>
           <button class="btn ghost sm" data-act="clear-emp-sel">取消选择</button></div>`
      : '';

    const actions = role === 'MANAGER'
      ? `<button class="btn" data-act="export-employees">${icon('download')}导出名单</button>`
      : `<button class="btn" data-act="import">${icon('upload')}导入</button>
         <button class="btn" data-act="export-employees">${icon('download')}导出</button>
         <button class="btn primary" data-act="new-employee">${icon('plus')}新增员工</button>`;

    return `<div class="page">
      ${pageHead('People / 员工档案', role === 'MANAGER' ? '团队员工' : '员工管理',
        `共 <b>${total}</b> 名员工 · 数据范围：${DB.roles[role].scope}`, actions)}

      <div class="mini-stats">
        <div><span>在职</span><b class="num">${counts.active}</b><em>人</em></div>
        <div><span>试用期</span><b class="num">${counts.probation}</b><em>人</em></div>
        <div><span>近三月入职</span><b class="num">${counts.newbie}</b><em>人</em></div>
        <div><span>待离职</span><b class="num">${counts.leaving}</b><em>人</em></div>
        <div class="mini-legend">${icon('lock')} 敏感字段按权限脱敏展示</div>
      </div>

      <section class="card flush">
        <div class="filter-bar">
          <label class="search-inp">${icon('search')}<input id="emp-q" placeholder="搜索姓名、工号、岗位或手机号" value="${esc(s.q || '')}" autocomplete="off"></label>
          <div class="select-wrap"><select class="inp sel" data-filter="dept"><option value="all">全部部门</option>${deptOpts}</select></div>
          <div class="select-wrap"><select class="inp sel" data-filter="status">
            ${['all', '在职', '试用', '待离职', '离职'].map((v) => `<option value="${v}" ${s.status === v ? 'selected' : ''}>${v === 'all' ? '全部状态' : v}</option>`).join('')}
          </select></div>
          <button class="btn ghost" data-act="toast" data-msg="高级筛选：入职日期、职级、学历、合同到期">${icon('filter')}高级筛选</button>
          <div class="grow"></div>
          <span class="result-count">${total} 条结果</span>
          <button class="icon-btn" data-act="toast" data-msg="列表已刷新">${icon('refresh')}</button>
        </div>
        ${bulk}
        <div class="table-wrap">
          <table class="table emp-table">
            <thead><tr>
              <th class="table-check"><input type="checkbox" aria-label="全选本页" data-act="select-all-emp" ${allPageSelected ? 'checked' : ''} ${canSelect ? '' : 'disabled'}></th>
              <th>员工</th><th>部门</th><th>岗位 / 职级</th><th>状态</th><th>入职日期</th><th>手机号</th><th></th>
            </tr></thead>
            <tbody>${rows.length ? rows.map((e) => employeeTableRow(e, role, selSet.has(e.id))).join('') : `<tr><td colspan="8">${U.empty('没有匹配的员工', '试试调整筛选条件或搜索关键词')}</td></tr>`}</tbody>
          </table>
        </div>
        <div class="pager">
          <span>共 ${total} 条 · 每页 ${size} 条</span>
          <div class="pager-btns">
            <button class="pager-arrow" data-act="page" data-val="${pageNo - 1}" ${pageNo === 1 ? 'disabled' : ''}>${icon('chev-left')}</button>
            ${pager}
            <button class="pager-arrow" data-act="page" data-val="${pageNo + 1}" ${pageNo === pages ? 'disabled' : ''}>${icon('chev-right')}</button>
          </div>
        </div>
      </section>
    </div>`;
  }

  /* ---------------- employee detail (drawer body) ---------------- */
  function empDrawerBody(emp, tab) {
    tab = tab || 'basic';
    const e = emp;
    const mgr = DB.byId(e.managerId === e.id ? 1 : e.managerId);
    const ym = DB.today.slice(0, 7).split('-').map(Number);
    const sum = DB.attendanceSummary(e.id, ym[0], ym[1]);
    const sal = DB.salaryOf(e.id, DB.today.slice(0, 7));
    const bal = DB.balanceOf(e.id);
    const viewerRole = window.APPST ? APPST.role : 'HR';
    const viewerId = DB.users[viewerRole] ? DB.users[viewerRole].empId : null;
    if (viewerRole === 'EMPLOYEE' && e.id !== viewerId) {
      const maskPhone = (v) => String(v || '').replace(/(\d{3})\d{4}(\d{4})/, '$1****$2');
      return `<div class="emp-hero">
          ${av(e, 'xl')}
          <div class="emp-hero-main">
            <div class="emp-name">${e.name}<span class="mono faint">${e.empNo}</span></div>
            <p>${e.dept} · ${e.position}</p>
            <div class="emp-tags">${pill(e.status)}</div>
          </div>
        </div>
        <div class="drawer-content"><div class="def-grid">
          <div class="def"><span>姓名</span><b>${e.name}</b></div><div class="def"><span>性别</span><b>${e.gender}</b></div>
          <div class="def"><span>工号</span><b class="mono">${e.empNo}</b></div><div class="def"><span>手机号</span><b class="mono">${maskPhone(e.phone)}</b></div>
          <div class="def"><span>邮箱</span><b>${e.email}</b></div><div class="def"><span>部门 / 岗位</span><b>${e.dept} · ${e.position}</b></div>
        </div>
        <div class="drawer-note">${icon('lock')} 同事档案仅展示公开联系信息；住址、证件、合同与薪资等敏感信息不对普通员工开放。</div></div>`;
    }

    const canContract = !!(window.APPST && ['HR', 'ADMIN'].includes(APPST.role) && e.realId);

    const canSeeSalary = !(window.APPST && APPST.role === 'MANAGER');
    const tabDefs = [['basic', '基本信息'], ['job', '任职信息'], ['contract', '合同与异动'], ['attendance', '考勤']];
    if (canSeeSalary) tabDefs.push(['balance', '假期额度']);
    if (canSeeSalary) tabDefs.push(['salary', '薪资']);
    if (canContract) tabDefs.push(['archive', '电子档案']);
    if (!canSeeSalary && (tab === 'salary' || tab === 'balance')) tab = 'basic';
    const tabsHtml = `<div class="tabs tabs-sm" role="tablist">
      ${tabDefs.map(([k, l]) => `<button class="tab ${k === tab ? 'is-on' : ''}" data-act="drawer-tab" data-val="${k}" data-id="${e.id}">${l}</button>`).join('')}
    </div>`;

    let body = '';
    if (tab === 'basic') {
      const rows = [
        ['工号', e.empNo, '姓名', e.name],
        ['性别', e.gender, '出生日期', e.birthday],
        ['身份证号', e.idCard.replace(/^(.{6}).*(.{4})$/, '$1********$2'), '手机号', e.phone.replace(/(\d{3})\d{4}(\d{4})/, '$1****$2')],
        ['企业邮箱', e.email, '最高学历', e.edu],
        ['毕业院校', e.school, '专业', e.major],
        ['现居住址', e.address, '紧急联系人', `${e.emergency.name}（${e.emergency.rel}）`]
      ];
      body = `<div class="def-grid">${rows.map(([k1, v1, k2, v2]) => `<div class="def"><span>${k1}</span><b>${v1}</b></div><div class="def"><span>${k2}</span><b>${v2}</b></div>`).join('')}</div>
        <div class="drawer-note">${icon('lock')} 身份证与手机号按 HR 权限脱敏；完整信息需二次授权查看并记入操作日志。</div>`;
    } else if (tab === 'job') {
      body = `<div class="def-grid">
          <div class="def"><span>所属部门</span><b>${e.dept}</b></div><div class="def"><span>岗位</span><b>${e.position}</b></div>
          <div class="def"><span>职级</span><b>${e.level}</b></div><div class="def"><span>员工状态</span><b>${e.status}</b></div>
          <div class="def"><span>入职日期</span><b class="mono">${e.hireDate}</b></div><div class="def"><span>司龄</span><b>${(Math.round((new Date(DB.today) - new Date(e.hireDate)) / 86400000 / 365.25 * 10) / 10)} 年</b></div>
          <div class="def"><span>直属上级</span><b>${mgr.name} · ${mgr.position}</b></div><div class="def"><span>工作地点</span><b>杭州 · A 座 12F</b></div>
          <div class="def"><span>试用期</span><b>${e.status === '试用' ? '3 个月 · 至 ' + DB.addDays(e.hireDate, 90) : '已转正'}</b></div><div class="def"><span>编制类型</span><b>正式编制</b></div>
        </div>
        <hr class="divider">
        <h4 class="drawer-sub">任职经历</h4>
        <ul class="mini-timeline">
          <li><b>${e.position}</b><span>${e.dept} · ${e.hireDate} 至今</span></li>
          ${e.status === '试用' ? `<li><b>试用期入职</b><span>${e.dept} · ${e.hireDate}</span></li>` : `<li><b>入职</b><span>${e.dept} · ${e.hireDate}</span></li>`}
        </ul>`;
    } else if (tab === 'contract') {
      const detail = e.detail || null;
      const contracts = (detail && detail.contracts) || [];
      const changes = (detail && detail.changes) || [];
      const fallback = e.contract && e.contract.no ? [e.contract] : [];
      const list = detail ? contracts : fallback;
      const current = list.find((c) => c.status === '生效中') || list[0] || null;
      const day = (v) => (typeof v === 'number' ? new Date(v).toISOString().slice(0, 10) : String(v || '').slice(0, 10));
      const kindLabel = { onboard: '入职', transfer: '调岗', salary: '调薪', contract: '合同', offboard: '离职', update: '信息变更' };
      const contractCard = current
        ? `<div class="contract-card">
            <div class="contract-head"><span class="chip accent">${current.type}</span><span class="mono faint">${current.contractNo || current.no}</span></div>
            <div class="contract-dates"><div><span>合同起始</span><b class="mono">${current.startDate || current.start}</b></div><div class="contract-arrow">${icon('arrow-right')}</div><div><span>合同到期</span><b class="mono">${current.endDate || current.end}</b></div></div>
            <div class="contract-bar"><span class="chip ${current.status === '生效中' ? 'ok' : ''}">${current.status || '生效中'}</span><span class="faint">${current.signedAt ? '签署于 ' + day(current.signedAt) : ''}</span></div>
          </div>`
        : `<div class="drawer-note">${icon('file')} 该员工暂未登记劳动合同，可在「编辑档案」中补充，或通过合同接口续签。</div>`;
      const contractRows = list.length
        ? `<div class="table-wrap"><table class="table">
            <thead><tr><th>合同编号</th><th>类型</th><th>起始</th><th>到期</th><th>状态</th></tr></thead>
            <tbody>${list.map((c) => `<tr><td class="mono">${c.contractNo || c.no}</td><td>${c.type}</td><td class="mono">${c.startDate || c.start}</td><td class="mono">${c.endDate || c.end}</td><td>${pill(c.status || '生效中')}</td></tr>`).join('')}</tbody>
          </table></div>`
        : `<p class="faint">暂无合同记录</p>`;
      const changeRows = changes.length
        ? `<ul class="mini-timeline">${changes.map((c) => `<li><b>${kindLabel[c.kind] || c.kind} · ${c.summary}</b><span>${c.effectiveDate || day(c.createdAt)}${c.operatorName ? ' · 经办人 ' + c.operatorName : ''}${c.reason ? ' · ' + c.reason : ''}</span></li>`).join('')}</ul>`
        : `<ul class="mini-timeline"><li><b>入职</b><span>${e.hireDate} · ${e.dept} ${e.position}</span></li></ul>`;
      body = `${canContract ? `<div class="drawer-actions"><button class="btn dark sm" data-act="new-contract" data-id="${e.id}">${icon('plus')}新签 / 续签合同</button></div>` : ''}${contractCard}
        <h4 class="drawer-sub">合同记录</h4>
        ${contractRows}
        <h4 class="drawer-sub">异动记录</h4>
        ${changeRows}`;
    } else if (tab === 'archive') {
      const detail = e.detail || null;
      const contracts = (detail && detail.contracts) || [];
      const liveContract = contracts.find((c) => c.status === '生效中') || (e.contract && e.contract.no ? e.contract : null);
      const checks = [
        ['基本信息', !!(e.name && e.phone && e.email), '姓名、手机号、企业邮箱'],
        ['身份证号', !!(e.idCard && String(e.idCard).length >= 15), '用于实名与合同签署'],
        ['学历信息', !!(e.edu && e.edu !== '—'), '最高学历与院校'],
        ['居住地址', !!(e.address && e.address !== '—'), '现居住地址'],
        ['紧急联系人', !!(e.emergency && e.emergency.name && e.emergency.phone), '姓名与联系电话'],
        ['劳动合同', !!liveContract, '需存在一份生效中合同'],
        ['入职登记', !!e.hireDate, '入职日期与部门岗位']
      ];
      const done = checks.filter((c) => c[1]).length;
      const pct = Math.round((done / checks.length) * 100);
      const missing = checks.filter((c) => !c[1]);
      body = `<div class="archive-head">
          <div class="archive-ring" style="--pct:${pct}"><b>${pct}%</b><span>完整度</span></div>
          <div class="archive-sum"><b>${done} / ${checks.length} 项已归档</b>
            <p>${missing.length ? `待补：${missing.map((m) => m[0]).join('、')}` : '档案已完整，可直接用于合同签署与审计。'}</p></div>
        </div>
        <div class="archive-list">${checks.map(([label, ok, hint]) => `<div class="archive-item ${ok ? 'is-ok' : 'is-miss'}">
          <span class="archive-dot">${ok ? icon('check') : icon('alert')}</span>
          <div><b>${label}</b><em>${hint}</em></div>
          <span class="chip ${ok ? 'ok' : 'warn'}">${ok ? '已归档' : '待补全'}</span>
        </div>`).join('')}</div>
        <div class="drawer-note">${icon('lock')} 电子档案字段来自员工主档与合同记录；补全后自动计入完整度，操作会写入审计日志。</div>`;
    } else if (tab === 'attendance') {
      body = `<div class="att-strip">
          ${[['应出勤', sum.workdays, '天'], ['正常', sum.normal, '天'], ['迟到', sum.late, '次'], ['请假', sum.leave, '天'], ['缺卡', sum.missing, '次']].map(([k, v, u]) => `<div><span>${k}</span><b class="num">${v}</b><em>${u}</em></div>`).join('')}
        </div>
        <div class="table-wrap"><table class="table">
          <thead><tr><th>日期</th><th>上班</th><th>下班</th><th>状态</th></tr></thead>
          <tbody>${DB.monthAttendance(e.id, 2026, 11).filter((r) => r.date <= DB.today).slice(-8).reverse().map((r) => `<tr><td class="mono">${r.date}</td><td>${r.in}</td><td>${r.out}</td><td>${pill(r.status)}</td></tr>`).join('')}</tbody>
        </table></div>`;
    } else if (tab === 'balance') {
      const list = (e.detail && e.detail.balances) || [];
      const year = (window.DB && DB.today ? DB.today.slice(0, 4) : String(new Date().getFullYear()));
      body = `<div class="card-head" style="padding:0 0 10px"><div><h3 class="card-title">${year} 年假期额度</h3><p class="card-sub">审批通过后自动扣减；人事可手工调整并留痕</p></div>
          <button class="btn sm primary" data-act="adjust-balance" data-id="${e.id}">${icon('edit')}调整额度</button></div>
        ${list.length ? `<div class="table-wrap"><table class="table">
          <thead><tr><th>假期类型</th><th>年度额度</th><th>已使用</th><th>剩余</th></tr></thead>
          <tbody>${list.map((b) => `<tr><td>${b.label || (DB.leaveType(b.type) || {}).label || b.type}</td><td class="mono">${b.total} 天</td><td class="mono">${b.used} 天</td><td><b class="num">${b.remaining} 天</b></td></tr>`).join('')}</tbody>
        </table></div>` : `<p class="faint">暂无额度记录，可在员工入职后自动生成。</p>`}
        <div class="drawer-note">${icon('alert')} 额度调整会写入假期余额日志，记录调整前后数值、原因与经办人。</div>`;
    } else {
      body = `<div class="salary-hero">
          <span>2026 年 11 月 · 应发合计</span>
          <b class="num">¥ ${fmt.num(sal.gross)}</b>
          <small>基本 ${fmt.num(sal.base)} · 岗位 ${fmt.num(sal.post)} · 绩效 ${fmt.num(sal.perf)} · 补贴 ${sal.allowance}</small>
        </div>
        <div class="kv-rows">
          <div><span>养老保险 8%</span><b>- ¥${fmt.num(Math.round(sal.gross * 0.08))}</b></div>
          <div><span>医疗保险 2%</span><b>- ¥${fmt.num(Math.round(sal.gross * 0.02))}</b></div>
          <div><span>失业保险 0.5%</span><b>- ¥${fmt.num(Math.round(sal.gross * 0.005))}</b></div>
          <div><span>住房公积金 7%</span><b>- ¥${fmt.num(sal.fund)}</b></div>
          <div><span>个人所得税</span><b>- ¥${fmt.num(sal.tax)}</b></div>
          <div class="kv-total"><span>实发工资</span><b class="num">¥ ${fmt.num(sal.net)}</b></div>
        </div>
        <div class="drawer-note">${icon('alert')} 薪资数据仅 HR、财务与本人可见；查看行为将写入审计日志。</div>`;
    }

    return `<div class="emp-hero">
        ${av(e, 'xl')}
        <div class="emp-hero-main">
          <div class="emp-name">${e.name}<span class="mono faint">${e.empNo}</span></div>
          <p>${e.dept} · ${e.position} · ${e.level}</p>
          <div class="emp-tags">${pill(e.status)}<span class="chip">${e.edu}</span><span class="chip">${e.school}</span></div>
        </div>
      </div>
      ${tabsHtml}
      <div class="drawer-content">${body}</div>`;
  }

  function empDrawerActions(emp) {
    return `<button class="btn sm" data-act="employee-pdf" data-id="${emp.id}">${icon('download')}档案</button>`;
  }

  /* =========================================================
     ORG
     ========================================================= */
  function deptTree(selected) {
    const build = (parentId, depth) => DB.depts.filter((d) => d.parentId === parentId).map((d) => {
      const kids = DB.depts.filter((c) => c.parentId === d.id);
      const mgr = DB.byId(d.managerId);
      const active = Number(selected) === d.id;
      return `<li>
        <button class="dept-item ${active ? 'is-on' : ''}" data-act="org-dept" data-id="${d.id}" style="--depth:${depth}">
          <span class="dept-caret ${kids.length ? '' : 'is-leaf'}">${kids.length ? icon('chev-down') : ''}</span>
          <span class="dept-name">${d.name}</span>
          <span class="dept-count">${DB.headcount(d.id)}</span>
        </button>
        ${kids.length ? `<ul class="dept-kids">${build(d.id, depth + 1)}</ul>` : ''}
      </li>`;
    }).join('');
    return `<ul class="dept-tree">${build(0, 0)}</ul>`;
  }

  function orgNode(n) {
    const e = DB.byId(n.id);
    return `<li>
      <button class="org-node ${e && e.status === '试用' ? 'is-probation' : ''}" data-act="view-employee" data-id="${n.id}">
        ${e ? av(e, 'sm') : ''}
        <b>${n.name}</b>
        <small>${n.title}</small>
        <em>${n.dept}</em>
      </button>
      ${n.children && n.children.length ? `<ul>${n.children.map(orgNode).join('')}</ul>` : ''}
    </li>`;
  }

  function orgLive(s) {
    const selId = Number(s.orgDept) || (ORG.depts.find((d) => d.parentId === 0) || {}).id || 0;
    const d = ORG.dept(selId);
    const direct = ORG.membersOf(d.id);
    const deptPositions = ORG.adminLoaded ? ORG.positionsOf(d.id) : [];
    const positions = {};
    direct.forEach((m) => { positions[m.position] = (positions[m.position] || 0) + 1; });
    const posBars = Object.entries(positions).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([label, value]) => ({ label, value }));
    const rootsAll = ORG.childrenOf(0);
    const roots = rootsAll.filter((d) => d.id !== 9999);
    const unassigned = ORG.members.filter((m) => m.deptId === 9999).length;

    const avatarOf = (m) => {
      const demo = DB.byNo(m.empNo);
      return av(demo || { avatarBg: 'var(--accent-tint)', avatar: 'var(--accent-deep)', initial: (m.name || '?').slice(0, 1) }, 'sm');
    };

    const subtree = (d) => d.headcount + ORG.childrenOf(d.id).reduce((s, k) => s + subtree(k), 0);
    const levels = roots.reduce((m, d) => Math.max(m, (function depthOf(x, n) { return Math.max(n, ...ORG.childrenOf(x.id).map((k) => depthOf(k, n + 1))); })(d, 1)), 1);

    const deptNode = (dept, depth) => {
      const kids = ORG.childrenOf(dept.id);
      const mgr = ORG.members.find((m) => Number(m.id) === Number(dept.managerId));
      const active = Number(selId) === dept.id;
      return `<li>
        <button class="org-node ${active ? 'is-on' : ''} ${dept.headcount ? '' : 'is-empty'}" data-act="org-dept" data-id="${dept.id}">
          ${mgr ? avatarOf(mgr) : `<span class="avatar sm" style="--av:var(--paper-3);--av-fg:var(--faint)">部</span>`}
          <b>${esc(dept.name)}</b>
          <small>${mgr ? esc(mgr.position) : '暂无负责人'}</small>
          <em>${subtree(dept)} 人${kids.length ? ' · ' + kids.length + ' 个下级' : ''}</em>
        </button>
        ${kids.length ? `<ul>${kids.map((k) => deptNode(k, depth + 1)).join('')}</ul>` : ''}
      </li>`;
    };

    const companyNode = `<li>
      <div class="org-node is-root">
        <span class="avatar sm" style="--av:var(--ink);--av-fg:var(--paper)">智</span>
        <b>智汇科技</b><small>全公司</small><em>${ORG.total} 人在职 · ${roots.length} 个一级部门</em>
      </div>
      ${roots.length ? `<ul>${roots.map((r) => deptNode(r, 1)).join('')}</ul>` : ''}
    </li>`;

    return `<div class="page">
      ${pageHead('Organization / 组织架构', '组织架构',
        `${roots.length} 个一级部门 · ${ORG.depts.length - 1} 个组织单元 · 在职 ${ORG.total} 人${unassigned ? ` · ${unassigned} 人待分配部门` : ''}`,
        `<button class="btn" data-act="export-org">${icon('download')}导出组织表</button>
         ${ORG.adminLoaded ? `<button class="btn primary" data-act="new-dept">${icon('plus')}新建部门</button>` : ''}
         ${['HR', 'ADMIN'].includes(window.APPST && APPST.role) ? `<a class="btn" href="/accounts">${icon('user')}账号管理</a>` : ''}`)}
      <div class="org-layout">
        <aside class="card org-side">
          <div class="card-head"><div><p class="eyebrow">Departments</p><h2 class="card-title">部门</h2></div><span class="chip">${ORG.depts.length}</span></div>
          <ul class="dept-tree">${roots.map(function walk(dept, depth) {
            const kids = ORG.childrenOf(dept.id);
            const active = Number(selId) === dept.id;
            return `<li>
              <button class="dept-item ${active ? 'is-on' : ''}" data-act="org-dept" data-id="${dept.id}" style="--depth:${depth || 0}">
                <span class="dept-caret ${kids.length ? '' : 'is-leaf'}">${kids.length ? icon('chev-down') : ''}</span>
                <span class="dept-name">${esc(dept.name)}</span>
                <span class="dept-count">${dept.headcount}</span>
              </button>
              ${kids.length ? `<ul class="dept-kids">${kids.map((k) => walk(k, (depth || 0) + 1)).join('')}</ul>` : ''}
            </li>`;
          }).join('')}</ul>
          <div class="org-side-foot">
            <div><span>组织层级</span><b class="num">${levels + 1}</b></div>
            <div><span>平均管理幅度</span><b class="num">${roots.length ? Math.round(ORG.total / roots.length * 10) / 10 : 0}</b></div>
          </div>
        </aside>
        <div class="org-main">
          <section class="card org-chart-card">
            <div class="card-head">
              <div><p class="eyebrow">Org chart</p><h2 class="card-title">组织图</h2><p class="card-sub">点击部门节点查看成员 · 数据来自员工档案</p></div>
              <div class="legend-inline"><span><i class="dot-legend"></i>在职</span><span><i class="dot-legend dashed"></i>试用</span></div>
            </div>
            <div class="org-scroll"><ul class="org-tree">${companyNode}</ul></div>
          </section>
          <section class="card dept-detail">
            <div class="dept-detail-head">
              <div>
                <p class="eyebrow">Selected department</p>
                <h2 class="card-title">${esc(d.name)}<span class="mono faint">${d.id ? 'DEPT-' + String(d.id).padStart(3, '0') : 'ROOT'}</span></h2>
                <p class="card-sub">${d.parentId ? '隶属于 ' + esc((ORG.dept(d.parentId) || {}).name || '—') : '一级部门'} · 负责人 ${esc(d.managerName)}</p>
              </div>
              <div class="dept-kpis">
                <div><span>负责人</span><b>${esc(d.managerName)}</b></div>
                <div><span>在职</span><b class="num">${subtree(d)}</b></div>
                <div><span>直属成员</span><b class="num">${direct.length}</b></div>
              </div>
              ${ORG.adminLoaded ? `<div style="display:flex;gap:8px;margin-left:10px">
                <button class="btn sm" data-act="edit-dept" data-id="${d.id}">${icon('edit')}编辑</button>
                <button class="btn sm danger" data-act="delete-dept" data-id="${d.id}">${icon('x')}删除</button>
              </div>` : ''}
            </div>
            <div class="dept-cols">
              <div class="dept-people">
                <h4 class="drawer-sub">直属成员</h4>
                ${direct.length ? `<div class="people-chips">${direct.map((m) => {
                  const demoId = ORG.demoIdOf(m.empNo);
                  return demoId
                    ? `<button class="person-chip" data-act="view-employee" data-id="${demoId}">${avatarOf(m)}<span><b>${esc(m.name)}</b><small>${esc(m.position)}</small></span></button>`
                    : `<button class="person-chip" data-act="toast" data-msg="${esc(m.name)} 的档案尚未接入工作台">${avatarOf(m)}<span><b>${esc(m.name)}</b><small>${esc(m.position)}</small></span></button>`;
                }).join('')}</div>` : `<p class="faint" style="font-size:12px">该部门暂无直属成员${ORG.childrenOf(d.id).length ? '，成员分布在 ' + ORG.childrenOf(d.id).map((c) => esc(c.name)).join('、') : ''}。</p>`}
              </div>
              <div class="dept-pos">
                <div style="display:flex;align-items:center;justify-content:space-between">
                  <h4 class="drawer-sub">岗位</h4>
                  ${ORG.adminLoaded ? `<button class="btn sm" data-act="new-position" data-id="${d.id}">${icon('plus')}新增</button>` : ''}
                </div>
                ${ORG.adminLoaded
                  ? (deptPositions.length
                    ? `<div class="pos-list">${deptPositions.map((p) => `<div style="display:flex;align-items:center;gap:6px;padding:7px 0;border-top:1px solid var(--line)">
                        <div style="flex:1;min-width:0"><b style="font-size:12px">${esc(p.name)}</b><small class="faint" style="margin-left:6px">${esc(p.level || '—')} · ${p.headcount} 人</small></div>
                        <button class="icon-btn" data-act="edit-position" data-id="${p.id}" aria-label="编辑岗位">${icon('edit')}</button>
                        <button class="icon-btn" data-act="delete-position" data-id="${p.id}" aria-label="删除岗位">${icon('x')}</button>
                      </div>`).join('')}</div>`
                    : '<p class="faint" style="font-size:12px">该部门暂无岗位，点击「新增」创建。</p>')
                  : (posBars.length ? U.barRows(posBars, { suffix: ' 人' }) : '<p class="faint" style="font-size:12px">暂无岗位数据</p>')}
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>`;
  }

  function org(s) {
    if (window.ORG && ORG.available) return orgLive(s);    const role = s.role, me = DB.byId(DB.users[role].empId);
    const selId = Number(s.orgDept || (role === 'MANAGER' ? 3 : 3));
    const d = DB.deptOf(selId);
    const members = DB.deptEmployees(selId, true);
    const mgr = DB.byId(d.managerId);
    const positions = {};
    members.forEach((m) => { positions[m.position] = (positions[m.position] || 0) + 1; });
    const posBars = Object.entries(positions).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([label, value]) => ({ label, value }));

    return `<div class="page">
      ${pageHead('Organization / 组织架构', '组织架构',
        `${DB.depts.filter((x) => x.parentId === 0).length} 个一级部门 · ${DB.depts.length} 个组织单元 · 在职 ${DB.activeEmployees().length} 人`,
        `<button class="btn" data-act="org-print">${icon('download')}导出组织图</button>
         <button class="btn primary" data-act="toast" data-msg="演示环境：部门维护需管理员权限">${icon('plus')}新建部门</button>`)}

      <div class="org-layout">
        <aside class="card org-side">
          <div class="card-head"><div><p class="eyebrow">Departments</p><h2 class="card-title">部门</h2></div><button class="icon-btn" data-act="toast" data-msg="部门已全部展开">${icon('more')}</button></div>
          ${deptTree(selId)}
          <div class="org-side-foot">
            <div><span>组织层级</span><b class="num">3</b></div>
            <div><span>平均管理幅度</span><b class="num">6.4</b></div>
          </div>
        </aside>

        <div class="org-main">
          <section class="card org-chart-card">
            <div class="card-head">
              <div><p class="eyebrow">Org chart</p><h2 class="card-title">组织图</h2><p class="card-sub">点击节点查看员工档案 · 虚线为试用期员工</p></div>
              <div class="legend-inline"><span><i class="dot-legend"></i>正式</span><span><i class="dot-legend dashed"></i>试用</span></div>
            </div>
            <div class="org-scroll">
              <ul class="org-tree">${orgNode(DB.orgRoot)}</ul>
            </div>
          </section>

          <section class="card dept-detail">
            <div class="dept-detail-head">
              <div>
                <p class="eyebrow">Selected department</p>
                <h2 class="card-title">${d.name}<span class="mono faint">${d.code}</span></h2>
                <p class="card-sub">${d.desc} · 成立于 ${d.est}</p>
              </div>
              <div class="dept-kpis">
                <div><span>负责人</span><b>${mgr.name}</b></div>
                <div><span>在职</span><b class="num">${DB.headcount(d.id)}</b></div>
                <div><span>编制</span><b class="num">${DB.headcount(d.id) + 2}</b></div>
              </div>
            </div>
            <div class="dept-cols">
              <div class="dept-people">
                <h4 class="drawer-sub">团队成员</h4>
                <div class="people-chips">
                  ${members.map((m) => `<button class="person-chip" data-act="view-employee" data-id="${m.id}">${av(m, 'sm')}<span><b>${m.name}</b><small>${m.position}</small></span></button>`).join('')}
                </div>
              </div>
              <div class="dept-pos">
                <h4 class="drawer-sub">岗位分布</h4>
                ${U.barRows(posBars, { suffix: ' 人' })}
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>`;
  }

  /* =========================================================
     ATTENDANCE (management)
     ========================================================= */
  function attendance(s) {
    const role = s.role, me = DB.byId(DB.users[role].empId);
    const list = scopeEmps(role);
    const tab = s.tabAtt || 'record';
    const ts = todayStats(list);
    const present = ts.normal + ts.late + ts.early + ts.missing;
    const days = DB.NOV_WORKDAYS.filter((d) => d <= DB.today);

    const head = pageHead('Time / 考勤管理', role === 'MANAGER' ? '团队考勤' : '考勤管理',
      `今日 ${list.length} 人应出勤 · 已出勤 ${present} 人 · 异常 ${ts.late + ts.missing + ts.early} 条`,
      `<button class="btn" data-act="export-attendance">${icon('download')}导出月报</button>`);

    const stats = `<div class="stat-grid stat-grid-sm">
      ${statCard({ label: '今日出勤', value: present, unit: `/ ${list.length}`, icon: 'clock', foot: '出勤率 ' + Math.round((present / list.length) * 1000) / 10 + '%' })}
      ${statCard({ label: '迟到', value: ts.late, unit: '人', icon: 'alert', foot: '迟到缓冲 5 分钟' })}
      ${statCard({ label: '请假', value: ts.leave, unit: '人', icon: 'calendar', foot: ts.leave ? '年假 1 · 病假 0' : '今日全员在岗' })}
      ${statCard({ label: '待补下班卡', value: ts.missing, unit: '人', icon: 'file', foot: '已打上班卡、未打下班卡' })}
    </div>`;

    let body = '';
    if (tab === 'record') {
      const day = s.attDate || DB.today;
      const rows = list.map((e) => ({ e, a: DB.attendanceOf(e.id, day) })).filter(({ a }) => a.status !== '休息');
      const filtered = s.attStatus && s.attStatus !== 'all' ? rows.filter(({ a }) => a.status === s.attStatus) : rows;
      body = `<section class="card flush">
        <div class="filter-bar">
          <div class="select-wrap"><select class="inp sel" data-filter="attDate">${days.slice().reverse().map((d) => `<option value="${d}" ${d === day ? 'selected' : ''}>${d} ${DB.weekdayCn[DB.parse(d).getDay()]}</option>`).join('')}</select></div>
          <div class="select-wrap"><select class="inp sel" data-filter="attStatus">
            ${[['all', '全部状态'], ['正常', '正常'], ['迟到', '迟到'], ['早退', '早退'], ['缺卡', '缺卡'], ['请假', '请假']].map(([v, l]) => `<option value="${v}" ${s.attStatus === v ? 'selected' : ''}>${l}</option>`).join('')}
          </select></div>
          <div class="grow"></div>
          <span class="result-count">${filtered.length} 条记录</span>
          <button class="btn sm" data-act="remind-abnormal" data-date="${day}">${icon('bell')}提醒异常</button>
        </div>
        <div class="table-wrap"><table class="table">
          <thead><tr><th>员工</th><th>部门</th><th>日期</th><th>上班</th><th>下班</th><th>工时</th><th>状态</th><th>备注</th><th></th></tr></thead>
          <tbody>${filtered.map(({ e, a }) => {
            const hours = a.in !== '—' && a.out !== '—' ? ((Number(a.out.slice(0, 2)) + Number(a.out.slice(3)) / 60) - (Number(a.in.slice(0, 2)) + Number(a.in.slice(3)) / 60)).toFixed(1) : '—';
            return `<tr>
              <td><div class="cell-emp">${av(e, 'sm')}<div><b>${e.name}</b><small>${e.empNo}</small></div></div></td>
              <td>${e.dept}</td>
              <td class="mono">${a.date || day}</td>
              <td class="mono ${a.lateMin ? 'text-warn' : ''}">${a.in}</td>
              <td class="mono">${a.out}</td>
              <td class="mono">${hours}</td>
              <td>${pill(a.status)}</td>
              <td class="faint">${a.note || (a.lateMin ? `迟到 ${a.lateMin} 分钟` : '—')}</td>
              <td class="td-actions">${['迟到', '缺卡', '早退'].includes(a.status) ? `<button class="btn sm" data-act="handle-abnormal" data-id="${e.id}" data-date="${day}">处理</button>` : ''}</td>
            </tr>`;
          }).join('')}</tbody>
        </table></div>
      </section>`;
    } else if (tab === 'summary') {
      const month = s.attMonth || '2026-11';
      const [y, m] = month.split('-').map(Number);
      const rows = list.map((e) => ({ e, s: DB.attendanceSummary(e.id, y, m) }));
      body = `<section class="card flush">
        <div class="filter-bar">
          <div class="seg">${['2026-11', '2026-10'].map((v) => `<button data-act="att-month" data-val="${v}" class="${month === v ? 'is-on' : ''}">${v.replace('-', ' 年 ')} 月</button>`).join('')}</div>
          <div class="grow"></div>
          <span class="result-count">工作日 ${DB.monthWorkdays(y, m).length} 天</span>
          <button class="btn sm" data-act="export-attendance">${icon('download')}导出</button>
        </div>
        <div class="table-wrap"><table class="table">
          <thead><tr><th>员工</th><th>部门</th><th class="td-num">应出勤</th><th class="td-num">实际出勤</th><th class="td-num">迟到</th><th class="td-num">早退</th><th class="td-num">缺卡</th><th class="td-num">请假</th><th>出勤率</th></tr></thead>
          <tbody>${rows.map(({ e, s: x }) => {
            const actual = x.normal + x.late + x.early + x.missing;
            const rate = Math.round((actual / x.workdays) * 1000) / 10;
            return `<tr>
              <td><div class="cell-emp">${av(e, 'sm')}<div><b>${e.name}</b><small>${e.empNo}</small></div></div></td>
              <td>${e.dept}</td>
              <td class="td-num mono">${x.workdays}</td>
              <td class="td-num mono">${actual}</td>
              <td class="td-num mono ${x.late ? 'text-warn' : ''}">${x.late}</td>
              <td class="td-num mono">${x.early}</td>
              <td class="td-num mono ${x.missing ? 'text-bad' : ''}">${x.missing}</td>
              <td class="td-num mono">${x.leave}</td>
              <td><div class="rate-cell"><div class="bar-track"><div class="bar-fill" style="width:${rate}%;background:${rate >= 95 ? 'var(--accent)' : 'var(--warn)'}"></div></div><span class="mono">${rate}%</span></div></td>
            </tr>`;
          }).join('')}</tbody>
        </table></div>
      </section>`;
    } else if (tab === 'abnormal') {
      const items = [];
      days.slice(-6).forEach((d) => list.forEach((e) => {
        const a = DB.attendanceOf(e.id, d);
        if (['迟到', '早退', '缺卡'].includes(a.status)) items.push({ e, a, d });
      }));
      const shown = items.slice(0, 9);
      body = `<div class="abnormal-grid">
        ${shown.map(({ e, a, d }) => `<article class="card abnormal">
          <div class="abn-head">${av(e)}<div><b>${e.name}</b><small>${e.dept} · ${e.empNo}</small></div>${pill(a.status)}</div>
          <div class="abn-body"><span class="mono">${d} ${DB.weekdayCn[DB.parse(d).getDay()]}</span><b>${a.note || (a.lateMin ? `迟到 ${a.lateMin} 分钟` : '下班未打卡')}</b></div>
          <div class="abn-foot"><button class="btn sm" data-act="handle-abnormal" data-id="${e.id}" data-date="${d}">处理</button></div>
        </article>`).join('')}
      </div>
      <p class="list-note">共 ${items.length} 条异常，展示最近 ${shown.length} 条 · 处理结果会同步至员工考勤日历</p>
      ${(() => {
        const appeals = (window.HR && HR.available && Array.isArray(HR.appeals)) ? HR.appeals : [];
        if (!appeals.length) return '';
        const pending = appeals.filter((a) => a.status === '待处理');
        return `<section class="card flush" style="margin-top:16px">
          <div class="card-head"><div><h2 class="card-title">员工考勤申诉</h2><p class="card-sub">员工提交的缺卡 / 迟到 / 早退申诉，通过后自动修正考勤记录</p></div><span class="pill ${pending.length ? 'warn' : 'ok'}">${pending.length} 条待处理</span></div>
          <div class="table-wrap"><table class="table">
            <thead><tr><th>员工</th><th>日期</th><th>申诉原因</th><th>状态</th><th>处理人</th><th></th></tr></thead>
            <tbody>${appeals.map((a) => `<tr>
              <td class="td-main">${a.name}<small class="faint"> ${a.empNo}</small></td>
              <td class="mono">${a.date}</td>
              <td class="td-main">${esc(a.reason)}</td>
              <td>${pill(a.status)}</td>
              <td class="faint">${a.handledBy || '—'}</td>
              <td class="td-actions">${a.status === '待处理' ? `<button class="btn sm primary" data-act="appeal-approve" data-id="${a.id}">通过</button><button class="btn sm ghost" data-act="appeal-reject" data-id="${a.id}">驳回</button>` : `<span class="faint">已处理</span>`}</td>
            </tr>`).join('')}</tbody>
          </table></div>
        </section>`;
      })()}`;
    } else {
      const live = !!(window.HR && HR.available);
      const rules = (live && HR.rules) || { workStart: '09:00', workEnd: '18:00', lateBuffer: 5, missingDays: 3, method: 'Wi-Fi + GPS 双校验' };
      const ro = live ? '' : ' readonly';
      body = `<div class="rule-grid">
        <section class="card">
          <div class="card-head"><div><p class="eyebrow">Rule set</p><h2 class="card-title">打卡规则</h2><p class="card-sub">${live ? '保存后立即生效，打卡判定与工资扣减同步使用' : '演示模式：接入人事接口后可保存'}</p></div><span class="pill ${live ? 'ok' : 'warn'}">${live ? '启用中' : '演示'}</span></div>
          <div class="rule-form">
            <label class="field"><span>标准上班时间</span><div class="inp"><input id="rule-start" value="${rules.workStart}"${ro}></div></label>
            <label class="field"><span>标准下班时间</span><div class="inp"><input id="rule-end" value="${rules.workEnd}"${ro}></div></label>
            <label class="field"><span>迟到缓冲（分钟）</span><div class="inp"><input id="rule-buffer" value="${rules.lateBuffer}" inputmode="numeric"${ro}></div><p class="form-hint">超过 ${rules.workStart} 加 ${rules.lateBuffer} 分钟计为迟到</p></label>
            <label class="field"><span>缺卡补卡期限（天）</span><div class="inp"><input id="rule-missing" value="${rules.missingDays}" inputmode="numeric"${ro}></div></label>
            <label class="field"><span>打卡方式</span><div class="inp"><input id="rule-method" value="${rules.method}"${ro}></div></label>
            <label class="field"><span>工作日</span><div class="inp"><input value="周一至周五（法定节假日顺延）" readonly></div></label>
          </div>
          <button class="btn primary" data-act="save-rules">${live ? '保存规则' : '保存规则（演示）'}</button>
        </section>
        <section class="card">
          <div class="card-head"><div><p class="eyebrow">Holiday</p><h2 class="card-title">2026 年 11 月工作日历</h2></div></div>
          <div class="month-mini">
            ${DB.monthWorkdays(2026, 11).map((d) => `<span class="mm-day ${d === DB.today ? 'is-today' : ''}">${Number(d.slice(8))}</span>`).join('')}
          </div>
          <hr class="divider">
          <div class="kv-rows">
            <div><span>本月工作日</span><b class="mono">21 天</b></div>
            <div><span>法定节假日</span><b>无</b></div>
            <div><span>调休上班</span><b>无</b></div>
            <div><span>薪资计薪天数</span><b class="mono">21.75 天</b></div>
          </div>
        </section>
      </div>`;
    }

    return `<div class="page">${head}${stats}${tabs([{ key: 'record', label: '考勤记录' }, { key: 'summary', label: '月汇总' }, { key: 'abnormal', label: '异常处理', count: ts.late + ts.missing }, { key: 'rule', label: '考勤规则' }], tab, 'tabAtt')}${body}</div>`;
  }

  /* =========================================================
     MY ATTENDANCE
     ========================================================= */
  function myAttendance(s) {
    const me = DB.byId(DB.users[s.role].empId);
    const [y, m] = DB.today.split('-').map(Number);
    const sum = DB.attendanceSummary(me.id, y, m);
    const bal = DB.balanceOf(me.id);
    const day = s.calDay || DB.today;
    const rec = DB.attendanceOf(me.id, day);
    const first = new Date(y, m - 1, 1);
    const offset = (first.getDay() + 6) % 7;
    const lastDate = new Date(y, m, 0).getDate();
    const monthWorkdays = DB.monthWorkdays(y, m).length;
    const todayRec = DB.attendanceOf(me.id, DB.today);
    const punchLabel = todayRec.status === '未打卡' || todayRec.status === '未到' ? '上班打卡' : (todayRec.out === '—' ? '下班打卡' : '更新打卡');
    const canAppeal = day < DB.today && ['缺卡', '迟到', '早退'].includes(rec.status);
    const cells = [];
    for (let i = 0; i < offset; i++) cells.push(`<div class="cal-cell is-blank"></div>`);
    for (let d = 1; d <= lastDate; d++) {
      const ds = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      const a = DB.attendanceOf(me.id, ds);
      const cls = a.status === '休息' ? 'is-rest' : a.status === '请假' ? 'is-leave' : a.status === '迟到' ? 'is-late' : a.status === '缺卡' ? 'is-missing' : a.status === '未到' ? 'is-future' : 'is-normal';
      cells.push(`<button class="cal-cell ${cls} ${ds === day ? 'is-sel' : ''} ${ds === DB.today ? 'is-today' : ''}" data-act="cal-day" data-val="${ds}">
        <span class="cal-num">${d}</span>
        <span class="cal-status">${a.status === '未到' ? '' : a.status}</span>
      </button>`);
    }

    const recent = DB.monthAttendance(me.id, y, m).filter((r) => r.date <= DB.today).slice(-6).reverse();

    return `<div class="page">
      ${pageHead('My time / 我的考勤', '我的考勤', `${me.dept} · ${me.position} · 本月工作日 ${monthWorkdays} 天`, `<button class="btn" data-act="${canAppeal ? 'appeal' : 'toast'}" data-date="${day}" data-msg="请在日历中选择需要申诉的异常日期">${icon('refresh')}补卡申诉</button><button class="btn primary" data-act="punch">${icon('clock')}${punchLabel}</button>`)}

      <div class="stat-grid stat-grid-sm">
        ${statCard({ label: '本月出勤', value: sum.normal + sum.late + sum.early, unit: `/ ${sum.workdays} 天`, icon: 'check', foot: '出勤率 ' + Math.round(((sum.normal + sum.late + sum.early) / sum.workdays) * 1000) / 10 + '%' })}
        ${statCard({ label: '迟到次数', value: sum.late, unit: '次', icon: 'alert', foot: `累计 ${sum.late * 12} 分钟` })}
        ${statCard({ label: '请假', value: sum.leave, unit: '天', icon: 'calendar', foot: sum.leave ? '含年假 / 病假 / 调休' : '本月暂无请假' })}
        ${statCard({ label: '缺卡', value: sum.missing, unit: '次', icon: 'file', foot: '补卡期限 3 天' })}
      </div>

      <div class="cal-layout">
        <section class="card cal-card">
          <div class="cal-head">
            <div><p class="eyebrow">Calendar</p><h2 class="card-title">2026 年 11 月</h2></div>
            <div class="cal-legend">
              <span><i class="lg-normal"></i>正常</span><span><i class="lg-late"></i>迟到</span>
              <span><i class="lg-leave"></i>请假</span><span><i class="lg-missing"></i>缺卡</span><span><i class="lg-rest"></i>休息</span>
            </div>
          </div>
          <div class="cal-week"><span>一</span><span>二</span><span>三</span><span>四</span><span>五</span><span>六</span><span>日</span></div>
          <div class="cal-grid">${cells.join('')}</div>
        </section>

        <aside class="cal-side">
          <section class="card day-card">
            <div class="card-head"><div><p class="eyebrow">Selected</p><h2 class="card-title">${fmt.date(day)} ${DB.weekdayCn[DB.parse(day).getDay()]}</h2></div>${pill(rec.status)}</div>
            <div class="punch-day">
              <div><span>上班</span><b class="num">${rec.in}</b><small>${rec.in !== '—' ? 'Wi-Fi 打卡' : '无记录'}</small></div>
              <div class="punch-divider">${icon('arrow-right')}</div>
              <div><span>下班</span><b class="num">${rec.out}</b><small>${rec.out !== '—' ? 'Wi-Fi 打卡' : '无记录'}</small></div>
            </div>
            ${rec.note ? `<p class="day-note">${icon('alert')}${rec.note}</p>` : `<p class="day-note ok">${icon('check')}打卡正常，工时 9.6 小时</p>`}
            ${canAppeal ? `<button class="btn block sm" data-act="appeal" data-date="${day}" style="margin-top:10px">${icon('refresh')}对 ${day.slice(5)} 的${rec.status}发起申诉</button>` : ''}
          </section>

          <section class="card">
            <div class="card-head"><div><p class="eyebrow">Recent</p><h2 class="card-title">最近记录</h2></div></div>
            <ul class="rec-list">${recent.map((r) => `<li><span class="mono">${r.date.slice(5)}</span><span>${r.in} – ${r.out}</span>${pill(r.status)}</li>`).join('')}</ul>
          </section>

          <section class="card">
            <div class="card-head"><div><p class="eyebrow">Leave</p><h2 class="card-title">假期余额</h2></div><button class="link-quiet" data-act="goto" data-val="my-leave">申请</button></div>
            <div class="balance-list">
              ${['annual', 'sick', 'comp', 'personal'].map((k) => {
                const b = bal[k], left = b.total - b.used, t = DB.leaveType(k);
                return `<div class="balance"><div class="balance-top"><span>${t.label}</span><b class="num">${left}</b><em>/ ${b.total} 天</em></div><div class="bar-track"><div class="bar-fill" style="width:${(left / (b.total || 1)) * 100}%;background:${t.color}"></div></div></div>`;
              }).join('')}
            </div>
          </section>
        </aside>
      </div>
    </div>`;
  }

  /* =========================================================
     LEAVE
     ========================================================= */
  function leaveChain(l, compact) {
    let marked = false;
    const steps = l.records.map((r) => {
      const pending = r.action === '待处理';
      const current = pending && !marked;
      if (pending) marked = true;
      const state = pending ? (current ? 'wait' : 'next') : r.action === '驳回' ? 'reject' : 'done';
      const note = pending ? (current ? '等待处理' : '等待前序完成') : `${r.action} · ${r.time}`;
      const dot = pending ? '' : r.action === '驳回' ? icon('x') : icon('check');
      return `<li class="${state}">
        <span class="chain-dot">${dot}</span>
        <div><b>${r.role} · ${r.name}${current ? '<span class="ctag">当前</span>' : ''}</b><small>${note}</small>${r.comment ? `<em>“${r.comment}”</em>` : ''}</div>
      </li>`;
    }).join('');
    return `<ol class="chain ${compact ? 'chain-sm' : ''}" aria-label="审批流程">
      <li class="done"><span class="chain-dot">${icon('check')}</span><div><b>提交申请</b><small>${DB.byId(l.empId).name} · ${l.appliedAt}</small></div></li>
      ${steps}
    </ol>`;
  }

  function approvalCard(l) {
    const e = DB.byId(l.empId), t = DB.leaveType(l.type);
    const overdue = /^待/.test(l.status) && l.start < DB.today;
    return `<article class="approval-card">
      <div class="ac-head">
        ${av(e, 'lg')}
        <div class="ac-who"><b>${e.name}</b><small>${e.dept} · ${e.position} · ${e.empNo}</small></div>
        <span class="type-tag" style="--tc:${t.color}">${t.label}</span>
        ${overdue ? '<span class="pill bad">已过开始日期</span>' : ''}
        <div class="ac-days"><b class="num">${l.days}</b><span>天</span></div>
      </div>
      <div class="ac-meta">
        <div><span>开始时间</span><b class="mono">${l.start} ${l.half ? '（下午）' : ''}</b></div>
        <div><span>结束时间</span><b class="mono">${l.end}</b></div>
        <div><span>申请单号</span><b class="mono">${l.id}</b></div>
        <div><span>提交时间</span><b class="mono">${l.appliedAt}</b></div>
      </div>
      <p class="ac-reason">${icon('file')}<span>${l.reason}</span></p>
      ${leaveChain(l, true)}
      <div class="ac-foot">
        <span class="faint">当前节点：${l.status === '待HR' ? '人事终审' : '部门经理审批'}</span>
        <div>
          <button class="btn sm" data-act="view-leave" data-id="${l.id}">查看详情</button>
          <button class="btn sm danger" data-act="reject-leave" data-id="${l.id}">驳回</button>
          <button class="btn sm primary" data-act="approve-leave" data-id="${l.id}">${icon('check')}通过</button>
        </div>
      </div>
    </article>`;
  }

  function leaveRow(l, showEmp) {
    const e = DB.byId(l.empId), t = DB.leaveType(l.type);
    return `<tr data-act="view-leave" data-id="${l.id}" class="row-click">
      <td class="mono faint">${l.id}</td>
      ${showEmp ? `<td><div class="cell-emp">${av(e, 'sm')}<div><b>${e.name}</b><small>${e.dept}</small></div></div></td>` : ''}
      <td><span class="type-tag sm" style="--tc:${t.color}">${t.label}</span></td>
      <td class="mono">${l.start}${l.half ? ' 下午' : ''} → ${l.end}</td>
      <td class="mono">${l.days}</td>
      <td>${pill(l.status)}</td>
      <td class="mono faint">${l.appliedAt}</td>
      <td class="td-actions"><button class="btn sm ghost" data-act="view-leave" data-id="${l.id}">详情</button></td>
    </tr>`;
  }

  function leave(s) {
    const role = s.role, me = DB.byId(DB.users[role].empId);
    const tab = s.tabLeave || 'pending';
    const scoped = pendingFor(role);
    const all = DB.leaves.slice().sort((a, b) => (a.appliedAt < b.appliedAt ? 1 : -1));
    const mine = all.filter((l) => l.empId === me.id);
    const waiting = role === 'MANAGER' ? 0 : all.filter((l) => l.status === '待部门经理').length;

    let body = '';
    if (tab === 'pending') {
      body = scoped.length ? `<div class="approval-grid">${scoped.map(approvalCard).join('')}</div>`
        : `<section class="card">${U.empty('暂无待终审单据', waiting ? `部门经理审批中 ${waiting} 条，通过后会自动进入人事终审` : '新的申请会实时出现在这里')}${waiting ? `<div class="empty-actions"><button class="btn sm" data-act="tab" data-group="tabLeave" data-val="all">查看全部申请</button></div>` : ''}</section>`;
    } else if (tab === 'all') {
      body = `<section class="card flush">
        <div class="filter-bar">
          <div class="select-wrap"><select class="inp sel" data-filter="leaveStatus">
            ${[['all', '全部状态'], ['待HR', '待人事终审'], ['待部门经理', '待部门经理'], ['已通过', '已通过'], ['已驳回', '已驳回']].map(([v, l]) => `<option value="${v}" ${s.leaveStatus === v ? 'selected' : ''}>${l}</option>`).join('')}
          </select></div>
          <div class="grow"></div><span class="result-count">${all.length} 条</span>
        </div>
        <div class="table-wrap"><table class="table">
          <thead><tr><th>单号</th><th>申请人</th><th>类型</th><th>请假区间</th><th>天数</th><th>状态</th><th>提交时间</th><th></th></tr></thead>
          <tbody>${all.map((l) => leaveRow(l, true)).join('')}</tbody>
        </table></div>
      </section>`;
    } else if (tab === 'mine') {
      body = `<div class="leave-mine">
        <div class="stat-grid stat-grid-sm">
          ${['annual', 'sick', 'comp', 'personal'].map((k) => {
            const b = DB.balanceOf(me.id)[k], t = DB.leaveType(k);
            return statCard({ label: t.label + '余额', value: b.total - b.used, unit: `/ ${b.total} 天`, icon: 'calendar', foot: `已使用 ${b.used} 天` });
          }).join('')}
        </div>
        <section class="card flush">
          <div class="card-head" style="padding:16px 18px 0"><div><h2 class="card-title">我的申请</h2><p class="card-sub">共 ${mine.length} 条记录</p></div><button class="btn primary sm" data-act="new-leave">${icon('plus')}发起申请</button></div>
          <div class="table-wrap"><table class="table">
            <thead><tr><th>单号</th><th>类型</th><th>请假区间</th><th>天数</th><th>状态</th><th>提交时间</th><th></th></tr></thead>
            <tbody>${mine.map((l) => leaveRow(l, false)).join('')}</tbody>
          </table></div>
        </section>
      </div>`;
    } else {
      const manage = (role === 'HR' || role === 'ADMIN') && window.HR && HR.leaveTypes.length;
      const types = manage
        ? HR.leaveTypes.map((t) => ({
            key: t.code, label: t.name, paid: t.paid, color: '#0c6e5c',
            annual: t.annualDays, minUnit: t.minUnit, status: t.status, usage: t.usage,
          }))
        : DB.leaveTypes;
      body = `<div class="leave-rules">
        ${manage ? `<div class="toolbar" style="grid-column:1/-1;justify-content:flex-end">
          <button class="btn primary sm" data-act="new-leave-type">${icon('plus')}新建假期类型</button>
        </div>` : ''}
        ${types.map((t) => `<article class="card rule-card">
          <span class="rule-swatch" style="background:${t.color || '#0c6e5c'}"></span>
          <h3>${t.label}${t.status === 'inactive' ? ' <span class="chip">已停用</span>' : ''}</h3>
          <p>${t.paid ? '带薪假期，按工作日计算。' : '不带薪，按实际请假天数扣减日薪。'}</p>
          <dl><dt>年度额度</dt><dd>${typeof t.annual === 'number' ? t.annual + ' 天' : '按司龄 / 证明核定'}</dd>
            <dt>最小单位</dt><dd>${t.minUnit ? t.minUnit + ' 天' : '0.5 天'}</dd>
            <dt>审批流</dt><dd>部门经理 → 人事</dd>
            ${manage ? `<dt>已引用</dt><dd>${t.usage || 0} 人</dd>` : ''}</dl>
          ${manage ? `<div class="toolbar" style="margin-top:10px">
            <button class="btn sm" data-act="edit-leave-type" data-val="${t.key}">编辑</button>
            <button class="btn sm danger" data-act="delete-leave-type" data-val="${t.key}">删除</button>
          </div>` : ''}
        </article>`).join('')}
        <section class="card rule-policy">
          <h3>审批与销假规则</h3>
          <ul>
            <li>连续请假 ≥ 3 个工作日需提前 3 天提交，并附交接说明。</li>
            <li>病假 ≥ 2 天须上传二级以上医院证明，否则按事假处理。</li>
            <li>年假跨年不结转，未休完部分于次年 1 月 31 日前折现或清零。</li>
            <li>审批通过后如需提前返岗，应发起销假，由人事按实际天数回冲余额。</li>
            <li>同一时间段的重复申请会被系统拦截并提示冲突单据。</li>
          </ul>
        </section>
      </div>`;
    }

    return `<div class="page">
      ${pageHead('Workflow / 请假审批', role === 'MANAGER' ? '待我审批' : '请假审批',
        `${scoped.length} 条待处理${waiting ? ` · 部门经理审批中 ${waiting} 条` : ''} · 平均审批时长 4.2 小时 · 两级审批（部门经理 → 人事）`,
        `<button class="btn" data-act="export-leaves">${icon('download')}导出记录</button><button class="btn primary" data-act="new-leave">${icon('plus')}发起申请</button>`)}
      ${tabs([{ key: 'pending', label: '待我审批', count: scoped.length }, { key: 'all', label: '全部申请' }, { key: 'mine', label: '我的申请' }, { key: 'rules', label: '假期规则' }], tab, 'tabLeave')}
      ${body}
    </div>`;
  }

  function leaveDetailBody(l) {
    const e = DB.byId(l.empId), t = DB.leaveType(l.type);
    const role = (window.APPST && window.APPST.role) || 'HR';
    const canAct = (role === 'HR' || role === 'ADMIN') ? l.status === '待HR'
      : role === 'MANAGER' ? l.status === '待部门经理'
        : false;
    return `<div class="leave-detail">
      <div class="ld-head">
        ${av(e, 'lg')}
        <div><b>${e.name}</b><small>${e.dept} · ${e.position} · ${e.empNo}</small></div>
        <span class="type-tag" style="--tc:${t.color}">${t.label} ${l.days} 天</span>
      </div>
      <div class="ld-dates">
        <div><span>开始</span><b class="mono">${l.start}</b><small>${l.half ? '下午 13:30 起' : '09:00 起'}</small></div>
        <div class="ld-arrow">${icon('arrow-right')}</div>
        <div><span>结束</span><b class="mono">${l.end}</b><small>18:00 止</small></div>
      </div>
      <div class="ld-grid">
        <div><span>申请单号</span><b class="mono">${l.id}</b></div>
        <div><span>提交时间</span><b class="mono">${l.appliedAt}</b></div>
        <div><span>当前状态</span><b>${l.status}</b></div>
        <div><span>假期余额</span><b>${(() => { const b = DB.balanceOf(e.id)[l.type]; return b ? (b.total - b.used) + ' 天' : '—'; })()}</b></div>
      </div>
      <div class="ld-reason"><span>请假事由</span><p>${l.reason}</p></div>
      <h4 class="drawer-sub">审批流</h4>
      ${leaveChain(l)}
      ${canAct ? `<div class="ld-actions">
        <button class="btn danger" data-act="reject-leave" data-id="${l.id}">驳回申请</button>
        <button class="btn primary" data-act="approve-leave" data-id="${l.id}">${icon('check')}通过审批</button>
      </div>` : ''}
    </div>`;
  }

  /* ---------------- my leave ---------------- */
  function myLeave(s) {
    const me = DB.byId(DB.users[s.role].empId);
    const bal = DB.balanceOf(me.id);
    const mine = DB.leaves.filter((l) => l.empId === me.id).sort((a, b) => (a.appliedAt < b.appliedAt ? 1 : -1));
    return `<div class="page">
      ${pageHead('My leave / 我的请假', '我的请假', '两级审批 · 年假最小单位 0.5 天 · 审批通过后自动回冲假期余额',
        `<button class="btn" data-act="open-leave-rules">${icon('file')}制度说明</button><button class="btn primary" data-act="new-leave">${icon('plus')}发起申请</button>`)}

      <div class="balance-cards">
        ${['annual', 'sick', 'comp', 'personal'].map((k) => {
          const b = bal[k], t = DB.leaveType(k), left = b.total - b.used;
          return `<div class="balance-card" style="--bc:${t.color}">
            <div class="bc-top"><span>${t.label}</span><span class="chip">${t.paid ? '带薪' : '不带薪'}</span></div>
            <div class="bc-val"><b class="num">${left}</b><em>/ ${b.total} 天</em></div>
            <div class="bar-track"><div class="bar-fill" style="width:${(b.used / (b.total || 1)) * 100}%;background:${t.color}"></div></div>
            <p>已使用 ${b.used} 天 · 剩余 ${left} 天</p>
          </div>`;
        }).join('')}
      </div>

      <div class="leave-mine-grid">
        <section class="card flush">
          <div class="card-head" style="padding:16px 18px 0"><div><p class="eyebrow">History</p><h2 class="card-title">申请记录</h2></div><span class="chip">${mine.length} 条</span></div>
          <div class="leave-list">
            ${mine.map((l) => {
              const t = DB.leaveType(l.type);
              return `<div class="leave-item" data-act="view-leave" data-id="${l.id}" role="button" tabindex="0">
                <span class="type-tag" style="--tc:${t.color}">${t.label}</span>
                <span class="li-main"><b>${l.start} → ${l.end}</b><small>${l.days} 天 · ${l.reason.slice(0, 26)}…</small></span>
                ${pill(l.status)}
                ${l.canWithdraw ? `<button class="btn sm ghost" data-act="withdraw-leave" data-id="${l.id}">撤回</button>` : icon('chev-right')}
              </div>`;
            }).join('')}
          </div>
        </section>
        <aside class="card">
          <div class="card-head"><div><p class="eyebrow">Tip</p><h2 class="card-title">提交前请确认</h2></div></div>
          <ul class="check-list">
            <li>${icon('check')}与直属上级确认排期与交接</li>
            <li>${icon('check')}连续 3 天以上需附交接说明</li>
            <li>${icon('check')}病假 2 天以上需上传就诊证明</li>
            <li>${icon('check')}年假跨年不结转，请及时使用</li>
          </ul>
          <hr class="divider">
          <div class="kv-rows">
            <div><span>本年已休年假</span><b>${bal.annual.used} 天</b></div>
            <div><span>剩余年假</span><b>${bal.annual.total - bal.annual.used} 天</b></div>
            <div><span>去年结转</span><b>0 天</b></div>
          </div>
        </aside>
      </div>
    </div>`;
  }

  /* =========================================================
     SALARY
     ========================================================= */
  function payslipBody(e, month) {
    const s = DB.salaryOf(e.id, month);
    const rows = [
      ['基本工资', s.base], ['岗位工资', s.post], ['绩效奖金', s.perf], ['交通 / 餐补', s.allowance]
    ];
    const deducts = [
      ['社会保险（个人）', s.social], ['住房公积金（个人 7%）', s.fund], ['个人所得税', s.tax]
    ];
    return `<div class="payslip">
      <div class="ps-head">
        <div class="ps-brand"><b>智汇科技</b><small>ZHI HUI TECHNOLOGY · 工资条</small></div>
        <div class="ps-period"><span>${month.replace('-', ' 年 ')} 月</span>${pill(s.status)}</div>
      </div>
      <div class="ps-meta">
        <div><span>姓名</span><b>${e.name}</b></div><div><span>工号</span><b class="mono">${e.empNo}</b></div>
        <div><span>部门</span><b>${e.dept}</b></div><div><span>岗位</span><b>${e.position}</b></div>
      </div>
      <div class="ps-cols">
        <div class="ps-col">
          <h4>应发项目</h4>
          ${rows.map(([k, v]) => `<div class="ps-row"><span>${k}</span><b class="mono">${fmt.num(v)}</b></div>`).join('')}
          <div class="ps-row total"><span>应发合计</span><b class="mono">${fmt.num(s.gross)}</b></div>
        </div>
        <div class="ps-col">
          <h4>代扣项目</h4>
          ${deducts.map(([k, v]) => `<div class="ps-row"><span>${k}</span><b class="mono">-${fmt.num(v)}</b></div>`).join('')}
          <div class="ps-row total"><span>代扣合计</span><b class="mono">-${fmt.num(s.gross - s.net)}</b></div>
        </div>
      </div>
      <div class="ps-net">
        <span>实发工资</span>
        <b class="num">¥ ${fmt.num(s.net)}</b>
        <small>发放至 招商银行 **** ${String(6000 + e.id)}</small>
      </div>
      <p class="ps-note">本工资条数据来自薪资核算记录。如对金额有疑问，请在发放后 5 个工作日内联系人力资源部薪酬绩效岗。</p>
      <p class="ps-note">「下载 PDF」会打开打印预览，可选择另存为 PDF；「发送邮件」会把应发、代扣、实发摘要发送到员工登记邮箱，不包含附件。</p>
    </div>`;
  }

  function salary(s) {
    const role = s.role, me = DB.byId(DB.users[role].empId);
    const list = scopeEmps(role);
    const tab = s.tabSalary || 'payroll';
    const month = s.salaryMonth || '2026-11';
    const rows = list.map((e) => DB.salaryOf(e.id, month));
    const gross = rows.reduce((a, r) => a + r.gross, 0);
    const net = rows.reduce((a, r) => a + r.net, 0);
    const tax = rows.reduce((a, r) => a + r.tax, 0);
    const fund = rows.reduce((a, r) => a + r.fund, 0);

    let body = '';
    if (tab === 'payroll') {
      body = `<section class="card flush">
        <div class="filter-bar">
          <div class="seg">${DB.salaryMonths.slice(0, 2).map((m) => `<button data-act="salary-month" data-val="${m}" class="${month === m ? 'is-on' : ''}">${m.replace('-', ' 年 ')} 月</button>`).join('')}</div>
          <div class="grow"></div>
          <span class="result-count">${list.length} 人 · 计薪天数 21.75</span>
          <button class="btn sm" data-act="export-bank">${icon('download')}银行盘</button>
          <button class="btn sm" data-act="pay-batch">${icon('check')}批量发放</button>
          <button class="btn sm primary" data-act="run-payroll">${icon('refresh')}生成工资记录</button>
        </div>
        <div class="table-wrap"><table class="table salary-table">
          <thead><tr><th>员工</th><th>部门</th><th class="td-num">基本</th><th class="td-num">岗位</th><th class="td-num">绩效</th><th class="td-num">应发</th><th class="td-num">社保</th><th class="td-num">公积金</th><th class="td-num">个税</th><th class="td-num">实发</th><th>状态</th></tr></thead>
          <tbody>${rows.map((r) => {
            const e = DB.byId(r.empId);
            return `<tr data-act="view-payslip" data-id="${r.empId}" data-month="${month}" class="row-click">
              <td><div class="cell-emp">${av(e, 'sm')}<div><b>${e.name}</b><small>${e.empNo}</small></div></div></td>
              <td>${e.dept}</td>
              <td class="td-num mono">${fmt.num(r.base)}</td><td class="td-num mono">${fmt.num(r.post)}</td><td class="td-num mono">${fmt.num(r.perf)}</td>
              <td class="td-num mono strong">${fmt.num(r.gross)}</td>
              <td class="td-num mono faint">${fmt.num(r.social)}</td><td class="td-num mono faint">${fmt.num(r.fund)}</td>
              <td class="td-num mono faint">${fmt.num(r.tax)}</td>
              <td class="td-num mono strong">${fmt.num(r.net)}</td>
              <td>${pill(r.status)}${r.realId && r.status === '核算中' ? `<button class="btn sm ghost" data-act="pay-salary" data-id="${r.realId}" style="margin-left:6px">发放</button>` : ''}</td>
            </tr>`;
          }).join('')}</tbody>
        </table></div>
        <div class="pager"><span>共 ${rows.length} 人 · 合计应发 ¥${fmt.num(gross)} · 实发 ¥${fmt.num(net)}</span><div class="pager-btns"><button class="btn sm ghost" data-act="export-payroll">${icon('download')}导出明细</button></div></div>
      </section>`;
    } else if (tab === 'standard') {
      body = `<section class="card flush">
        <div class="filter-bar">
          <div class="grow"></div>
          <span class="result-count">薪资标准按岗位职级维护，调薪需经部门经理与 HR 双签</span>
          <button class="btn sm" data-act="adjust-salary">${icon('plus')}调整薪资标准</button>
        </div>
        <div class="table-wrap"><table class="table">
          <thead><tr><th>员工</th><th>部门</th><th>职级</th><th class="td-num">基本工资</th><th class="td-num">岗位工资</th><th class="td-num">绩效基数</th><th class="td-num">补贴</th><th class="td-num">月薪标准</th><th></th></tr></thead>
          <tbody>${list.map((e) => {
            const sal = e.salary || { base: 0, post: 0, perf: 0, allowance: 0 };
            const total = sal.base + sal.post + sal.allowance;
            return `<tr><td><div class="cell-emp">${av(e, 'sm')}<div><b>${e.name}</b><small>${e.empNo}</small></div></div></td>
              <td>${e.dept}</td><td><span class="chip">${e.level}</span></td>
              <td class="td-num mono">${fmt.num(sal.base)}</td><td class="td-num mono">${fmt.num(sal.post)}</td><td class="td-num mono">${fmt.num(sal.perf)}</td>
              <td class="td-num mono">${fmt.num(sal.allowance)}</td><td class="td-num mono strong">${fmt.num(total)}</td>
              <td class="td-actions"><button class="btn sm ghost" data-act="adjust-salary" data-id="${e.id}">调整</button></td></tr>`;
          }).join('')}</tbody>
        </table></div>
      </section>`;
    } else {
      const liveAdj = (window.HR && HR.available && Array.isArray(HR.adjustments)) ? HR.adjustments : null;
      const adj = liveAdj || [
        { name: '陈屿', position: '前端工程师', before: { total: 16800 }, after: { total: 18500 }, deltaRate: 10.1, effectiveDate: '2026-04-01', operatorName: '沈知远 / 林澈' },
        { name: '唐宁', position: '前端工程师', before: { total: 17200 }, after: { total: 18200 }, deltaRate: 5.8, effectiveDate: '2026-04-01', operatorName: '沈知远 / 林澈' },
        { name: '白晓', position: '招聘专员', before: { total: 12600 }, after: { total: 13600 }, deltaRate: 7.9, effectiveDate: '2026-01-01', operatorName: '郑望 / 林澈' },
      ];
      body = `<section class="card flush">
        <div class="filter-bar"><div class="grow"></div><span class="result-count">${liveAdj ? '真实调薪记录' : '近 12 个月'} ${adj.length} 条</span><button class="btn sm" data-act="adjust-salary">${icon('plus')}发起调薪</button></div>
        <div class="table-wrap"><table class="table">
          <thead><tr><th>员工</th><th>岗位</th><th class="td-num">调整前</th><th class="td-num">调整后</th><th class="td-num">幅度</th><th>生效日期</th><th>审批人</th></tr></thead>
          <tbody>${adj.map((r) => `<tr><td class="td-main">${r.name}</td><td>${r.position}</td><td class="td-num mono faint">¥${fmt.num(r.before.total)}</td><td class="td-num mono strong">¥${fmt.num(r.after.total)}</td><td class="td-num" style="color:var(--ok)">+${r.deltaRate}%</td><td class="mono">${r.effectiveDate}</td><td class="faint">${r.operatorName || '—'}</td></tr>`).join('')}</tbody>
        </table></div>
      </section>`;
    }

    const paid = rows.filter((r) => r.status === '已发放').length;
    const progress = rows.length ? Math.round((paid / rows.length) * 100) : 0;

    return `<div class="page">
      ${pageHead('Payroll / 薪资管理', '薪资管理', `2026 年 11 月核算周期 · ${list.length} 人 · 数据加密存储 · 查看留痕`,
        `<button class="btn" data-act="pay-batch" ${paid === rows.length ? 'disabled' : ''}>${icon('lock')}批量发放</button><button class="btn primary" data-act="export-payroll">${icon('download')}导出工资表</button>`)}
      <div class="stat-grid stat-grid-sm">
        ${statCard({ label: '应发合计', value: (gross / 10000).toFixed(1), unit: '万元', icon: 'yuan', foot: `含补贴与绩效` })}
        ${statCard({ label: '代扣合计', value: (fund + tax + Math.round(gross * 0.105)).toLocaleString('zh-CN'), unit: '元', icon: 'lock', foot: '社保 / 公积金 / 个税' })}
        ${statCard({ label: '实发合计', value: (net / 10000).toFixed(1), unit: '万元', icon: 'check', foot: `人均 ¥${fmt.num(Math.round(net / list.length))}` })}
        ${statCard({ label: '核算进度', value: String(progress), unit: '%', icon: 'refresh', foot: paid === rows.length && rows.length ? '已全部发放' : `${paid} 人已发放 · ${rows.length - paid} 人待发放` })}
      </div>
      ${tabs([{ key: 'payroll', label: '薪资核算' }, { key: 'standard', label: '薪资标准' }, { key: 'adjust', label: '调薪记录' }], tab, 'tabSalary')}
      ${body}
    </div>`;
  }

  function mySalary(s) {
    const me = DB.byId(DB.users[s.role].empId);
    const months = DB.salaryMonths.map((m) => DB.salaryOf(me.id, m)).filter(Boolean);
    const latest = months[0] || { net: 0, gross: 1, base: 0, post: 0, perf: 0, allowance: 0, social: 0, fund: 0, tax: 0, month: '', status: '暂无' };
    const latestLabel = latest.month ? latest.month.replace('-', ' 年 ') + ' 月' : '暂无工资条';
    const empty = !months.length;
    return `<div class="page">
      ${pageHead('My payroll / 我的薪资', '我的薪资', `${me.dept} · ${me.position} · 薪资数据仅本人与 HR 可见`, `<button class="btn" data-act="toast" data-msg="已发起薪资异议工单，HR 将在 1 个工作日内联系你">${icon('mail')}薪资异议</button>`)}

      ${empty ? `<section class="card">${U.empty('暂无已发放工资条', '工资条会在薪资发放后开放查看')}</section>` : `
      <div class="payslip-feature">
        <section class="card ps-card">
          <div class="card-head"><div><p class="eyebrow">Latest payslip</p><h2 class="card-title">${latestLabel}工资条</h2><p class="card-sub">发放时间 ${latest.paidAt ? latest.paidAt.slice(0, 10) : '—'} · 招商银行 **** ${6000 + me.id}</p></div>${pill(latest.status || '已发放')}</div>
          <div class="ps-feature-net"><span>实发工资</span><b class="num">¥ ${fmt.num(latest.net)}</b></div>
          <div class="ps-bars">
            ${[['基本工资', latest.base, '#0c6e5c'], ['岗位工资', latest.post, '#3a5e8c'], ['绩效奖金', latest.perf, '#c08030'], ['补贴', latest.allowance, '#cbc4b5']].map(([k, v, c]) => `<div class="ps-bar-row"><span>${k}</span><div class="bar-track"><div class="bar-fill" style="width:${(v / (latest.gross || 1)) * 100}%;background:${c}"></div></div><b class="mono">${fmt.num(v)}</b></div>`).join('')}
          </div>
          <div class="ps-feature-foot">
            <span>应发 <b class="mono">¥${fmt.num(latest.gross)}</b></span>
            <span>代扣 <b class="mono">-¥${fmt.num(latest.gross - latest.net)}</b></span>
            <button class="btn sm" data-act="view-payslip" data-id="${me.id}" data-month="${latest.month}">查看完整工资条</button>
          </div>
        </section>
        <section class="card trend-card">
          <div class="card-head"><div><p class="eyebrow">Trend</p><h2 class="card-title">近 ${Math.min(months.length, 4)} 个月实发</h2></div><span class="chip">含绩效浮动</span></div>
          ${U.lineChart({ labels: months.slice(0, 4).reverse().map((m) => m.month.slice(5) + '月'), series: [{ name: '实发', color: '#0c6e5c', values: months.slice(0, 4).reverse().map((m) => m.net), area: true }], yMin: months.length ? Math.floor(Math.min(...months.slice(0, 4).map((m) => m.net)) * 0.9) : 0, label: '实发工资趋势' })}
          <p class="mini-note">${icon('pin')} 工资条自发放之日起保留 24 个月</p>
        </section>
      </div>

      <section class="card flush" style="margin-top:18px">
        <div class="card-head" style="padding:16px 18px 0"><div><h2 class="card-title">历史工资条</h2><p class="card-sub">工资条自发放之日起保留 24 个月</p></div></div>
        <div class="table-wrap"><table class="table">
          <thead><tr><th>月份</th><th class="td-num">应发</th><th class="td-num">社保</th><th class="td-num">公积金</th><th class="td-num">个税</th><th class="td-num">实发</th><th>状态</th><th></th></tr></thead>
          <tbody>${months.map((m) => `<tr class="row-click" data-act="view-payslip" data-id="${me.id}" data-month="${m.month}">
            <td class="td-main mono">${m.month}</td><td class="td-num mono">${fmt.num(m.gross)}</td><td class="td-num mono faint">${fmt.num(m.social)}</td>
            <td class="td-num mono faint">${fmt.num(m.fund)}</td><td class="td-num mono faint">${fmt.num(m.tax)}</td><td class="td-num mono strong">${fmt.num(m.net)}</td>
            <td>${pill(m.status)}</td><td class="td-actions"><button class="btn sm ghost" data-act="view-payslip" data-id="${me.id}" data-month="${m.month}">查看</button></td></tr>`).join('')}</tbody>
        </table></div>
      </section>`}
    </div>`;
  }

  /* =========================================================
     REPORTS
     ========================================================= */
  function reports(s) {
    if (s.role === 'GM') return gmReports(s);
    const role = s.role, me = DB.byId(DB.users[role].empId);
    const list = scopeEmps(role);
    const canSeeCost = role !== 'MANAGER';
    let tab = s.tabReport || 'people';
    if (!canSeeCost && tab === 'cost') tab = 'people';
    const reportTabs = [{ key: 'people', label: '人员结构' }, { key: 'attendance', label: '考勤分析' }];
    if (canSeeCost) reportTabs.push({ key: 'cost', label: '薪资成本' });

    const deptBars = DB.depts.filter((d) => d.parentId === 0).map((d) => ({ label: d.name, value: DB.headcount(d.id) }));
    const levels = [
      { name: '管理层', color: '#0c6e5c', value: list.filter((e) => e.level.startsWith('M')).length },
      { name: '资深', color: '#3a5e8c', value: list.filter((e) => /^P[78]$/.test(e.level)).length },
      { name: '骨干', color: '#c08030', value: list.filter((e) => /^P[56]$/.test(e.level)).length },
      { name: '初级', color: '#cbc4b5', value: list.filter((e) => /^P[34]$/.test(e.level)).length }
    ];
    const edu = ['本科', '硕士'].map((k, i) => ({ name: k, color: i ? '#0c6e5c' : '#c08030', value: list.filter((e) => e.edu === k).length }));
    const tenure = [
      { label: '不满 1 年', value: list.filter((e) => (new Date(DB.today) - new Date(e.hireDate)) / 31557600000 < 1).length },
      { label: '1–3 年', value: list.filter((e) => { const y = (new Date(DB.today) - new Date(e.hireDate)) / 31557600000; return y >= 1 && y < 3; }).length },
      { label: '3–5 年', value: list.filter((e) => { const y = (new Date(DB.today) - new Date(e.hireDate)) / 31557600000; return y >= 3 && y < 5; }).length },
      { label: '5 年以上', value: list.filter((e) => (new Date(DB.today) - new Date(e.hireDate)) / 31557600000 >= 5).length }
    ];

    let body = '';
    if (tab === 'people') {
      body = `<div class="report-grid">
        <section class="card col-6"><div class="card-head"><div><p class="eyebrow">Headcount</p><h2 class="card-title">部门人数分布</h2></div><span class="chip">${list.length} 人</span></div>${U.barRows(deptBars, { suffix: ' 人' })}</section>
        <section class="card col-3"><div class="card-head"><div><p class="eyebrow">Level</p><h2 class="card-title">职级结构</h2></div></div><div class="structure">${U.donut(levels)}${U.legend(levels)}</div></section>
        <section class="card col-3"><div class="card-head"><div><p class="eyebrow">Education</p><h2 class="card-title">学历分布</h2></div></div><div class="structure">${U.donut(edu, { centerLabel: '在册' })}${U.legend(edu)}</div></section>
        <section class="card col-5"><div class="card-head"><div><p class="eyebrow">Tenure</p><h2 class="card-title">司龄分布</h2></div></div>${U.barRows(tenure, { suffix: ' 人' })}<p class="mini-note">${icon('pin')} 平均司龄 3.4 年 · 3 年以上占比 ${Math.round((tenure[2].value + tenure[3].value) / list.length * 100)}%</p></section>
        <section class="card col-7"><div class="card-head"><div><p class="eyebrow">Detail</p><h2 class="card-title">部门人力明细</h2></div><button class="btn sm ghost" data-act="export-report">${icon('download')}导出</button></div>
          <div class="table-wrap"><table class="table">
            <thead><tr><th>部门</th><th>负责人</th><th class="td-num">在职</th><th class="td-num">试用</th><th class="td-num">编制</th><th>满编率</th></tr></thead>
            <tbody>${DB.depts.filter((d) => d.parentId === 0).map((d) => {
              const hc = DB.headcount(d.id), mgr = DB.byId(d.managerId), cap = hc + 2;
              return `<tr><td class="td-main">${d.name}</td><td>${mgr ? mgr.name : '—'}</td><td class="td-num mono">${hc}</td><td class="td-num mono">${DB.deptEmployees(d.id, true).filter((e) => e.status === '试用').length}</td><td class="td-num mono">${cap}</td><td><div class="rate-cell"><div class="bar-track"><div class="bar-fill" style="width:${(hc / cap) * 100}%"></div></div><span class="mono">${Math.round(hc / cap * 100)}%</span></div></td></tr>`;
            }).join('')}</tbody>
          </table></div>
        </section>
      </div>`;
    } else if (tab === 'attendance') {
      const days = DB.NOV_WORKDAYS.filter((d) => d <= DB.today);
      const rates = days.map((d) => {
        let p = 0;
        list.forEach((e) => { const a = DB.attendanceOf(e.id, d); if (['正常', '迟到', '早退', '缺卡'].includes(a.status)) p++; });
        return Math.round((p / list.length) * 1000) / 10;
      });
      const deptLate = DB.depts.filter((d) => d.parentId === 0).map((d) => {
        let n = 0;
        DB.deptEmployees(d.id, true).forEach((e) => { n += DB.attendanceSummary(e.id, 2026, 11).late; });
        return { label: d.name, value: n };
      }).sort((a, b) => b.value - a.value);
      const abn = [
        { name: '迟到', color: '#c08030', value: monthStats(list, 2026, 11).late },
        { name: '缺卡', color: '#a54434', value: monthStats(list, 2026, 11).missing },
        { name: '早退', color: '#3a5e8c', value: monthStats(list, 2026, 11).early },
        { name: '请假', color: '#0c6e5c', value: monthStats(list, 2026, 11).leave }
      ];
      body = `<div class="report-grid">
        <section class="card col-8"><div class="card-head"><div><p class="eyebrow">Attendance rate</p><h2 class="card-title">出勤率趋势</h2><p class="card-sub">本月 ${days.length} 个工作日 · 团队 ${list.length} 人</p></div><span class="pill ok">平均 ${(rates.reduce((a, b) => a + b, 0) / rates.length).toFixed(1)}%</span></div>
          ${U.lineChart({ labels: days.map((d) => Number(d.slice(8)) + '日'), series: [{ name: '出勤率', color: '#0c6e5c', values: rates, area: true }], yMin: 80, yMax: 100, suffix: '%', label: '出勤率趋势' })}</section>
        <section class="card col-4"><div class="card-head"><div><p class="eyebrow">Exception</p><h2 class="card-title">异常构成</h2></div></div><div class="structure">${U.donut(abn, { centerLabel: '异常合计' })}${U.legend(abn)}</div></section>
        <section class="card col-6"><div class="card-head"><div><p class="eyebrow">Ranking</p><h2 class="card-title">部门迟到排名</h2></div><span class="chip">11 月累计</span></div>${U.barRows(deptLate, { suffix: ' 次' })}</section>
        <section class="card col-6"><div class="card-head"><div><p class="eyebrow">Insight</p><h2 class="card-title">考勤洞察</h2></div></div>
          <ul class="insight-list">
            <li><span class="insight-num num">42%</span><div><b>迟到集中在周一</b><p>本月 9 次迟到中有 4 次发生在周一，建议关注通勤高峰。</p></div></li>
            <li><span class="insight-num num">3.2</span><div><b>平均补卡时长（小时）</b><p>缺卡补卡平均耗时 3.2 小时，可将补卡入口前置到打卡页。</p></div></li>
            <li><span class="insight-num num">96.4%</span><div><b>研发部出勤率领先</b><p>研发部出勤率 96.4%，高于公司均值 1.8 个百分点。</p></div></li>
          </ul>
        </section>
      </div>`;
    } else {
      const costMonths = ['2026-08', '2026-09', '2026-10', '2026-11'];
      const costs = costMonths.map((m) => Math.round(payrollTotal(list, m) / 10000));
      const base = list.reduce((a, e) => a + e.salary.base, 0);
      const post = list.reduce((a, e) => a + e.salary.post, 0);
      const perf = list.reduce((a, e) => a + e.salary.perf, 0);
      const allow = list.reduce((a, e) => a + e.salary.allowance, 0);
      const social = list.reduce((a, e) => a + DB.salaryOf(e.id, '2026-11').social, 0);
      const structure = [
        { name: '基本工资', color: '#0c6e5c', value: Math.round(base / 10000) },
        { name: '岗位工资', color: '#3a5e8c', value: Math.round(post / 10000) },
        { name: '绩效奖金', color: '#c08030', value: Math.round(perf / 10000) },
        { name: '社保公积金', color: '#a54434', value: Math.round(social / 10000) }
      ];
      const deptCost = DB.depts.filter((d) => d.parentId === 0).map((d) => ({
        label: d.name,
        value: Math.round(payrollTotal(DB.deptEmployees(d.id, true), '2026-11') / 10000)
      })).sort((a, b) => b.value - a.value);
      body = `<div class="report-grid">
        <section class="card col-8"><div class="card-head"><div><p class="eyebrow">Labor cost</p><h2 class="card-title">月度人力成本</h2><p class="card-sub">应发口径 · 单位：万元</p></div><span class="tag-delta ${costs[3] >= costs[2] ? '' : 'down'}">${costs[2] ? (costs[3] >= costs[2] ? '↑' : '↓') + ' ' + Math.abs((costs[3] - costs[2]) / costs[2] * 100).toFixed(1) + '% 环比' : '暂无环比'}</span></div>
          ${U.lineChart({ labels: costMonths.map((m) => m.slice(5) + '月'), series: [{ name: '成本', color: '#0c6e5c', values: costs, area: true }], suffix: ' 万', label: '月度人力成本' })}
          <div class="chart-foot"><span>11 月为核算中数据，可能随绩效确认调整</span><button class="link" data-act="export-report">导出成本明细 ${icon('arrow-right')}</button></div>
        </section>
        <section class="card col-4"><div class="card-head"><div><p class="eyebrow">Composition</p><h2 class="card-title">成本构成</h2></div></div><div class="structure">${U.donut(structure, { centerLabel: '万元' })}${U.legend(structure)}</div></section>
        <section class="card col-5"><div class="card-head"><div><p class="eyebrow">By dept</p><h2 class="card-title">部门成本</h2></div></div>${U.barRows(deptCost, { suffix: ' 万' })}</section>
        <section class="card col-7"><div class="card-head"><div><p class="eyebrow">Budget</p><h2 class="card-title">预算执行</h2></div><span class="chip">2026 财年</span></div>
          <div class="budget-list">
            ${[['年度人力预算', 980, 812, 'var(--accent)'], ['招聘费用', 60, 41, 'var(--info)'], ['培训费用', 45, 28, 'var(--warn)']].map(([k, total, used, c]) => `<div class="budget">
              <div class="budget-top"><span>${k}</span><b class="mono">${used} / ${total} 万</b></div>
              <div class="bar-track"><div class="bar-fill" style="width:${(used / total) * 100}%;background:${c}"></div></div>
              <p class="faint">执行率 ${Math.round(used / total * 100)}%</p>
            </div>`).join('')}
          </div>
        </section>
      </div>`;
    }

    return `<div class="page">
      ${pageHead('Insight / 统计报表', role === 'MANAGER' ? '团队报表' : '统计报表', `数据范围：${DB.roles[role].scope} · 统计周期 ${DB.today.slice(0, 7)}-01 至 ${DB.today}`, `<button class="btn" data-act="export-report">${icon('download')}导出 CSV</button><button class="btn primary" data-act="export-report-json">${icon('file')}导出 JSON</button>`)}
      ${tabs(reportTabs, tab, 'tabReport')}
      ${body}
    </div>`;
  }

  /* =========================================================
     SETTINGS
     ========================================================= */
  function settings(s) {
    if (window.ADM && ADM.available) return settingsLive(s);
    const tab = s.tabSettings || 'users';
    const roleRows = [
      ['员工档案', 'full', 'full', 'dept', 'self'],
      ['组织架构', 'full', 'full', 'dept', 'read'],
      ['考勤管理', 'full', 'full', 'dept', 'self'],
      ['请假审批', 'full', 'full', 'dept', 'self'],
      ['薪资管理', 'full', 'full', 'none', 'self'],
      ['统计报表', 'full', 'full', 'dept', 'none'],
      ['系统设置', 'full', 'none', 'none', 'none'],
      ['AI 助手', 'full', 'full', 'dept', 'self']
    ];
    const cell = (v) => v === 'full' ? `<span class="perm full">${icon('check')}</span>` : v === 'dept' ? `<span class="perm part">部门</span>` : v === 'read' ? `<span class="perm part">只读</span>` : v === 'self' ? `<span class="perm part">本人</span>` : `<span class="perm none">—</span>`;

    let body = '';
    if (tab === 'users') {
      const mgrIds = DB.depts.map((d) => d.managerId);
      const roleOf = (e) => (e.id === 1 ? 'ADMIN' : e.deptId === 2 ? 'HR' : mgrIds.includes(e.id) ? 'MANAGER' : 'EMPLOYEE');
      const lastLogins = ['11-12 08:52', '11-12 09:04', '11-12 08:47', '11-12 09:12', '11-11 18:30', '11-12 08:55', '11-12 09:21', '11-12 08:33', '11-11 17:12', '11-10 16:40', '11-12 08:20'];
      const active = DB.activeEmployees();
      const rows = active.map((e, i) => {
        const disabled = e.status === '待离职' || e.id === 25;
        return { e, r: roleOf(e), status: disabled ? '停用' : '启用', last: disabled ? (e.id === 25 ? '08-02 09:11' : '10-28 17:40') : lastLogins[i % lastLogins.length] };
      });
      const enabled = rows.filter((x) => x.status === '启用').length;
      body = `<section class="card flush">
        <div class="filter-bar"><label class="search-inp">${icon('search')}<input placeholder="搜索账号或姓名"></label>
          <div class="grow"></div><span class="result-count">${rows.length} 个账号 · 启用 ${enabled}</span>
          <button class="btn sm primary" data-act="toast" data-msg="演示环境：新增账号需短信验证">${icon('plus')}新增账号</button></div>
        <div class="table-wrap"><table class="table">
          <thead><tr><th>账号</th><th>姓名</th><th>角色</th><th>数据范围</th><th>状态</th><th>最近登录</th><th></th></tr></thead>
          <tbody>${rows.map(({ e, r, status, last }) => `<tr>
            <td class="mono td-main">${e.account}</td>
            <td><div class="cell-emp">${av(e, 'sm')}<div><b>${e.name}</b><small>${e.empNo}</small></div></div></td>
            <td><span class="pill info">${r}</span></td><td>${DB.roles[r].scope}</td><td>${pill(status)}</td><td class="mono faint">${last}</td>
            <td class="td-actions"><button class="icon-btn" data-act="toast" data-msg="已发送密码重置邮件">${icon('lock')}</button><button class="icon-btn" data-act="toast" data-msg="演示环境：账号编辑需二次验证">${icon('more')}</button></td>
          </tr>`).join('')}</tbody>
        </table></div>
      </section>
      <section class="card perm-card">
        <div class="card-head"><div><p class="eyebrow">Permission matrix</p><h2 class="card-title">角色权限矩阵</h2><p class="card-sub">MENU 级权限 + 数据范围（1 全部 / 2 本部门及以下 / 3 本部门 / 4 仅本人）</p></div><button class="btn sm" data-act="toast" data-msg="权限变更需超级管理员二次确认">${icon('edit')}编辑权限</button></div>
        <div class="table-wrap"><table class="table perm-table">
          <thead><tr><th>模块</th><th>ADMIN</th><th>HR</th><th>MANAGER</th><th>EMPLOYEE</th></tr></thead>
          <tbody>${roleRows.map(([m, a, h, mg, em]) => `<tr><td class="td-main">${m}</td><td>${cell(a)}</td><td>${cell(h)}</td><td>${cell(mg)}</td><td>${cell(em)}</td></tr>`).join('')}</tbody>
        </table></div>
      </section>`;
    } else if (tab === 'menus') {
      body = `<section class="card">
        <div class="card-head"><div><p class="eyebrow">Menu tree</p><h2 class="card-title">菜单与按钮权限</h2></div><button class="btn sm primary" data-act="toast" data-msg="演示环境：菜单维护需开发配合">${icon('plus')}新增菜单</button></div>
        <div class="menu-tree">
          ${[['工作台', 'dashboard', 1], ['员工管理', 'employees', 2], ['员工列表', 'employee:list', 3], ['新增员工', 'employee:create', 3], ['导出员工', 'employee:export', 3], ['组织架构', 'org', 1], ['考勤管理', 'attendance', 2], ['请假审批', 'leave', 2], ['薪资管理', 'salary', 1], ['统计报表', 'reports', 1], ['系统设置', 'settings', 1]].map(([name, key, depth]) => `<div class="menu-row" style="--d:${depth}">
            <span class="menu-ico">${icon(depth === 1 ? 'grid' : depth === 2 ? 'file' : 'check')}</span>
            <b>${name}</b><code>${key}</code>
            <span class="chip">${depth === 1 ? '目录' : depth === 2 ? '菜单' : '按钮'}</span>
            <span class="menu-actions"><button class="link-quiet" data-act="toast" data-msg="演示环境：菜单编辑需开发配合">编辑</button></span>
          </div>`).join('')}
        </div>
      </section>`;
    } else if (tab === 'dict') {
      body = `<div class="dict-layout">
        <aside class="card">
          <div class="card-head"><div><h2 class="card-title">字典类型</h2></div><button class="icon-btn" data-act="toast" data-msg="演示环境">${icon('plus')}</button></div>
          <ul class="dict-types">
            ${[['员工状态', 'employee_status', 4], ['请假类型', 'leave_type', 5], ['学历', 'education', 5], ['合同类型', 'contract_type', 3], ['职级', 'job_level', 8], ['审批状态', 'approval_status', 4]].map(([n, c, cnt], i) => `<li class="${i === 1 ? 'is-on' : ''}"><b>${n}</b><code>${c}</code><span>${cnt}</span></li>`).join('')}
          </ul>
        </aside>
        <section class="card flush">
          <div class="filter-bar"><div class="grow"><b>请假类型</b> <code class="mono faint">leave_type</code></div><button class="btn sm primary" data-act="toast" data-msg="演示环境">${icon('plus')}新增字典项</button></div>
          <div class="table-wrap"><table class="table">
            <thead><tr><th>标签</th><th>键值</th><th>排序</th><th>内置</th><th>状态</th><th></th></tr></thead>
            <tbody>${DB.leaveTypes.map((t, i) => `<tr><td class="td-main"><span class="dict-dot" style="background:${t.color}"></span>${t.label}</td><td class="mono">${t.key}</td><td class="mono">${i + 1}</td><td>${i < 4 ? '是' : '否'}</td><td>${pill('启用')}</td><td class="td-actions"><button class="link-quiet" data-act="toast" data-msg="演示环境">编辑</button></td></tr>`).join('')}</tbody>
          </table></div>
        </section>
      </div>`;
    } else {
      const rows = tab === 'oplog' ? [
        ['林澈', '修改薪资标准', 'salary_standard', '陈屿 / 2026-11', '11-12 10:24', '10.2.1.36'],
        ['林澈', '审批通过', 'leave_approve', 'LV202611050001', '11-12 09:41', '10.2.1.36'],
        ['顾承宇', '分配角色', 'sys_user_role', '邵广川 → MANAGER', '11-11 16:02', '10.2.1.8'],
        ['林澈', '导出员工数据', 'employee_export', '33 条记录', '11-11 09:41', '10.2.1.36'],
        ['顾承宇', '停用账号', 'sys_user', 'Zhang.Wei', '11-10 14:18', '10.2.1.8'],
        ['何雨桐', '生成工资条', 'salary_generate', '2026-10 / 32 人', '11-10 10:05', '10.2.1.42']
      ] : [
        ['Lin.Che', '10.2.1.36', '杭州 · Chrome 131', '成功', '11-12 09:04'],
        ['Shen.Zhiyuan', '10.2.1.51', '杭州 · Edge 131', '成功', '11-12 08:47'],
        ['Chen.Yu', '10.2.1.77', '杭州 · Chrome 130', '成功', '11-12 08:52'],
        ['Zheng.Wang', '10.2.1.12', '上海 · Safari 18', '成功', '11-12 08:30'],
        ['Gao.Yuan', '10.2.1.90', '杭州 · Chrome 129', '密码错误', '11-11 19:22'],
        ['Gao.Yuan', '10.2.1.90', '杭州 · Chrome 129', '密码错误', '11-11 19:21']
      ];
      body = `<section class="card flush">
        <div class="filter-bar"><label class="search-inp">${icon('search')}<input placeholder="搜索操作人或对象"></label><div class="grow"></div><span class="result-count">最近 7 天 · 1,284 条</span><button class="btn sm" data-act="export-report">${icon('download')}导出日志</button></div>
        <div class="table-wrap"><table class="table">
          <thead><tr>${tab === 'oplog' ? '<th>操作人</th><th>动作</th><th>模块</th><th>对象</th><th>时间</th><th>IP</th>' : '<th>账号</th><th>IP</th><th>设备</th><th>结果</th><th>时间</th>'}</tr></thead>
          <tbody>${rows.map((r) => `<tr>${r.map((c, i) => `<td class="${i === 0 ? 'td-main' : i === 3 && tab === 'loginlog' ? '' : 'mono faint'}">${c}</td>`).join('')}</tr>`).join('')}</tbody>
        </table></div>
      </section>`;
    }

    return `<div class="page">
      ${pageHead('System / 系统设置', '系统设置', 'V2.0.0 · 最后更新 2026-11-08 · 仅超级管理员可见', `<a class="btn dark" href="/ops">${icon('sliders')}运维控制台</a><button class="btn" data-act="toast" data-msg="配置已备份至 2026-11-12 10:30">${icon('download')}备份配置</button>`)}
      ${tabs([{ key: 'users', label: '账号与角色' }, { key: 'menus', label: '菜单权限' }, { key: 'dict', label: '数据字典' }, { key: 'oplog', label: '操作日志' }, { key: 'loginlog', label: '登录日志' }], tab, 'tabSettings')}
      ${body}
    </div>`;
  }

  /* =========================================================
     ADMIN LIVE（运维真实数据）
     ========================================================= */
  const OP_LABEL = {
    'account.create': '创建账号', 'user.status': '启停账号',
    'dict.item.create': '新增字典项', 'dict.item.status': '启停字典项',
    'leave.approve': '审批通过', 'leave.reject': '审批驳回',
    'attendance.fix': '补录考勤', 'payroll.run': '生成工资',
    'payroll.pay': '发放工资', 'employee.update': '更新档案',
    'employee.terminate': '办理离职'
  };

  function dashAdminLive(me) {
    const o = ADM.overview || {};
    const users = o.users || { total: 0, active: 0, disabled: 0 };
    const counts = ADM.counts();
    const roleTone = { ADMIN: 'bad', HR: 'info', MANAGER: 'accent', EMPLOYEE: 'soft' };
    const logins = ADM.logs.login.rows.slice(0, 7);
    const ops = ADM.logs.operation.rows.slice(0, 7);

    return `<div class="page">
      ${hello('ADMIN', me)}
      <div class="stat-grid">
        ${statCard({ label: '系统账号', value: users.total, unit: '个', icon: 'user', foot: `启用 ${users.active} · 停用 ${users.disabled}`, goto: 'settings' })}
        ${statCard({ label: '今日登录', value: o.loginsToday || 0, unit: '次', icon: 'check', foot: `失败 ${o.failedToday || 0} 次 · 锁定 ${o.lockedToday || 0} 次`, href: '/ops' })}
        ${statCard({ label: '在线会话', value: o.online || 0, unit: '个', icon: 'lock', foot: '有效期 7 天', href: '/ops' })}
        ${statCard({ label: '审计记录', value: ADM.logs.operation.total || 0, unit: '条', icon: 'sliders', foot: `薪资查看 ${o.salaryViews || 0} 次`, href: '/ops' })}
      </div>
      <div class="dash-grid">
        <section class="card col-8">
          <div class="card-head"><div><p class="eyebrow">Sign-in activity</p><h2 class="card-title">最近登录</h2><p class="card-sub">来自登录日志，完整记录见系统设置</p></div><a class="link-quiet" data-act="goto" data-val="settings">全部日志</a></div>
          ${logins.length ? `<div class="table-wrap"><table class="table">
            <thead><tr><th>时间</th><th>账号</th><th>方式</th><th>IP</th><th>结果</th></tr></thead>
            <tbody>${logins.map((r) => `<tr>
              <td class="mono faint">${ADM.ts(r.at)}</td>
              <td class="td-main">${esc(r.identifier || '—')}</td>
              <td>${esc(r.channel || '—')}</td>
              <td class="mono faint">${esc(r.ip || '—')}</td>
              <td>${/fail|error/i.test(String(r.event)) ? pill('失败', 'bad') : pill('成功', 'ok')}</td>
            </tr>`).join('')}</tbody>
          </table></div>` : U.empty('暂无登录记录')}
        </section>
        <section class="card col-4">
          <div class="card-head"><div><p class="eyebrow">Accounts</p><h2 class="card-title">账号概览</h2></div><a class="link-quiet" href="/accounts">管理</a></div>
          <div class="account-list">
            ${['ADMIN', 'HR', 'MANAGER', 'EMPLOYEE'].map((r) => `<div class="account-row"><span class="pill ${roleTone[r]}">${r}</span><div><b>${counts[r]} 个账号</b><small>${DB.roles[r].label}</small></div><span class="mono faint">${users.total ? Math.round(counts[r] / users.total * 100) : 0}%</span></div>`).join('')}
          </div>
          <hr class="divider">
          <div class="mini-note">${icon('alert')} 账号由人事在账号管理页统一创建，停用与审计在运维控制台完成。</div>
        </section>
        <section class="card col-12">
          <div class="card-head"><div><p class="eyebrow">Bulletin</p><h2 class="card-title">公司公告</h2><p class="card-sub">总公司公告，所有账号可见</p></div><a class="link" href="#" data-act="goto" data-val="notices">公告管理 ${icon('arrow-right')}</a></div>
          <ul class="ann-list ann-cols">${announcementList(3)}</ul>
        </section>
        <section class="card col-6">
          <div class="card-head"><div><p class="eyebrow">Operations</p><h2 class="card-title">最近操作</h2></div><a class="link-quiet" href="/ops">审计台</a></div>
          ${ops.length ? `<div class="table-wrap"><table class="table">
            <thead><tr><th>操作人</th><th>动作</th><th>对象</th><th>时间</th></tr></thead>
            <tbody>${ops.map((r) => `<tr>
              <td class="td-main">${esc(r.actorName || '—')}</td>
              <td>${esc(OP_LABEL[r.action] || r.action || '—')}</td>
              <td class="faint">${esc(r.targetType || '—')}${r.targetId ? ' / ' + esc(String(r.targetId)) : ''}</td>
              <td class="mono faint">${ADM.ts(r.at)}</td>
            </tr>`).join('')}</tbody>
          </table></div>` : U.empty('暂无操作记录')}
        </section>
        <section class="card col-6">
          <div class="card-head"><div><p class="eyebrow">Roles</p><h2 class="card-title">角色与数据范围</h2></div><a class="link-quiet" href="/ops">权限</a></div>
          <div class="role-list">
            ${ADM.roles.map((r) => `<div class="role-row"><span class="pill ${roleTone[r.key] || 'soft'}">${esc(r.label)}</span><div><b>${esc(r.scope)}</b><small>${esc(r.desc)}</small></div><span class="mono faint">${(o.users && ADM.users.filter((u) => u.role === r.key).length) || 0} 人</span></div>`).join('')}
          </div>
        </section>
      </div>
    </div>`;
  }

  function settingsLive(s) {
    const tab = s.tabSettings || 'users';
    const counts = ADM.counts();
    const roleTone = { ADMIN: 'bad', HR: 'info', MANAGER: 'accent', EMPLOYEE: 'soft' };
    let body = '';

    if (tab === 'users') {
      body = `<section class="card flush">
        <div class="filter-bar"><div class="grow"><b>${ADM.users.length}</b> 个账号 <span class="faint">· 启用 ${ADM.users.filter((u) => u.status === 'active').length}</span></div>
          <a class="btn sm primary" href="/accounts">${icon('plus')}创建账号</a>
          <a class="btn sm" href="/ops">${icon('sliders')}停用 / 审计</a></div>
        <div class="table-wrap"><table class="table">
          <thead><tr><th>账号</th><th>姓名</th><th>角色</th><th>数据范围</th><th>部门 / 岗位</th><th>状态</th><th>最近登录</th><th></th></tr></thead>
          <tbody>${ADM.users.map((u) => `<tr>
            <td class="mono td-main">${esc(u.username)}</td>
            <td>${esc(u.name || '—')}<small class="faint mono"> ${esc(u.empNo || '')}</small></td>
            <td><span class="pill ${roleTone[u.role] || 'soft'}">${esc(u.roleLabel || u.role)}</span></td>
            <td>${esc((DB.roles[u.role] || {}).scope || '—')}</td>
            <td>${esc(u.deptName || '未分配')}<small class="faint"> ${esc(u.position || '')}</small></td>
            <td>${u.status === 'active' ? pill('启用', 'ok') : pill('停用', 'bad')}</td>
            <td class="mono faint">${ADM.ts(u.lastLoginAt)}</td>
            <td class="td-actions"><a class="link-quiet" href="/ops">管理</a></td>
          </tr>`).join('')}</tbody>
        </table></div>
      </section>
      <section class="card perm-card">
        <div class="card-head"><div><p class="eyebrow">Permission matrix</p><h2 class="card-title">角色权限矩阵</h2><p class="card-sub">只读视图 · 权限调整需在运维控制台二次确认</p></div><a class="btn sm" href="/ops">去调整</a></div>
        <div class="table-wrap"><table class="table perm-table">
          <thead><tr><th>角色</th><th>账号数</th><th>数据范围</th><th>职责</th></tr></thead>
          <tbody>${ADM.roles.map((r) => `<tr><td class="td-main">${esc(r.label)} <code class="mono faint">${esc(r.key)}</code></td><td class="mono">${counts[r.key] || 0}</td><td>${esc(r.scope)}</td><td class="faint">${esc(r.desc)}</td></tr>`).join('')}</tbody>
        </table></div>
      </section>`;
    } else if (tab === 'menus') {
      body = `<div class="dash-grid">${ADM.menus.map((g) => `<section class="card col-6">
        <div class="card-head"><div><p class="eyebrow">Menu group</p><h2 class="card-title">${esc(g.group)}</h2></div><span class="chip">${g.items.length} 项</span></div>
        <div class="menu-tree">${g.items.map((it) => `<div class="menu-row" style="--d:1">
          <span class="menu-ico">${icon(it.path.indexOf('/app#') === 0 ? 'grid' : 'file')}</span>
          <b>${esc(it.name)}</b><code>${esc(it.key)}</code>
          <span class="menu-actions">${it.roles.map((r) => `<span class="chip bordered">${r}</span>`).join('')}</span>
        </div>`).join('')}</div>
      </section>`).join('')}</div>
      <div class="mini-note" style="margin-top:14px">${icon('lock')} 菜单与按钮权限由代码定义，如需调整请在运维控制台查看或在开发侧修改配置。</div>`;
    } else if (tab === 'dict') {
      body = `<div class="dash-grid">${ADM.dicts.map((d) => `<section class="card col-6">
        <div class="card-head"><div><p class="eyebrow">Dictionary</p><h2 class="card-title">${esc(d.name)}</h2><p class="card-sub mono">${esc(d.code)} · ${esc(d.remark || '')}</p></div><a class="link-quiet" href="/ops">维护</a></div>
        <div class="chips-wrap">${d.items.map((it) => `<span class="chip ${it.status === 'active' ? '' : 'bordered'}" ${it.status === 'active' ? '' : 'style="opacity:.55"'}>${esc(it.label)}</span>`).join('')}</div>
      </section>`).join('')}</div>`;
    } else if (tab === 'oplog') {
      const rows = ADM.logs.operation.rows;
      body = `<section class="card flush">
        <div class="filter-bar"><div class="grow"><b>最近 ${rows.length}</b> 条 / 共 ${ADM.logs.operation.total} 条</div><a class="btn sm" href="/ops">${icon('sliders')}完整审计</a></div>
        <div class="table-wrap"><table class="table">
          <thead><tr><th>操作人</th><th>角色</th><th>动作</th><th>对象</th><th>IP</th><th>时间</th></tr></thead>
          <tbody>${rows.length ? rows.map((r) => `<tr>
            <td class="td-main">${esc(r.actorName || '—')}</td>
            <td class="faint">${esc(r.actorRole || '—')}</td>
            <td>${esc(OP_LABEL[r.action] || r.action || '—')}</td>
            <td class="faint">${esc(r.targetType || '—')}${r.targetId ? ' / ' + esc(String(r.targetId)) : ''}</td>
            <td class="mono faint">${esc(r.ip || '—')}</td>
            <td class="mono faint">${ADM.ts(r.at)}</td>
          </tr>`).join('') : `<tr><td colspan="6">${U.empty('暂无操作日志')}</td></tr>`}</tbody>
        </table></div>
      </section>`;
    } else {
      const rows = ADM.logs.login.rows;
      body = `<section class="card flush">
        <div class="filter-bar"><div class="grow"><b>最近 ${rows.length}</b> 条 / 共 ${ADM.logs.login.total} 条</div><a class="btn sm" href="/ops">${icon('sliders')}登录审计</a></div>
        <div class="table-wrap"><table class="table">
          <thead><tr><th>账号</th><th>方式</th><th>详情</th><th>IP</th><th>结果</th><th>时间</th></tr></thead>
          <tbody>${rows.length ? rows.map((r) => `<tr>
            <td class="td-main mono">${esc(r.identifier || '—')}</td>
            <td>${esc(r.channel || '—')}</td>
            <td class="faint">${esc(r.detail || '—')}</td>
            <td class="mono faint">${esc(r.ip || '—')}</td>
            <td>${/fail|error/i.test(String(r.event)) ? pill('失败', 'bad') : pill('成功', 'ok')}</td>
            <td class="mono faint">${ADM.ts(r.at)}</td>
          </tr>`).join('') : `<tr><td colspan="6">${U.empty('暂无登录日志')}</td></tr>`}</tbody>
        </table></div>
      </section>`;
    }

    return `<div class="page">
      ${pageHead('System / 系统设置', '系统设置', '数据来自 /api/ops · 只读视图，编辑操作请前往运维控制台', `<a class="btn" data-act="admin-refresh">${icon('refresh')}刷新数据</a><a class="btn dark" href="/ops">${icon('sliders')}运维控制台</a>`)}
      ${tabs([{ key: 'users', label: '账号与角色' }, { key: 'menus', label: '菜单权限' }, { key: 'dict', label: '数据字典' }, { key: 'oplog', label: '操作日志' }, { key: 'loginlog', label: '登录日志' }], tab, 'tabSettings')}
      ${body}
    </div>`;
  }

  /* =========================================================
     DISPATCH
     ========================================================= */
  /* ================= 总经理端：经营驾驶舱 / 审批决策 / 经营报表 ================= */
  const wan = (n) => (Number(n) / 10000).toFixed(1);

  function gmUnavailable() {
    return `<section class="card"><div class="empty">
      <b>经营数据暂不可用</b>
      <p>${esc((window.GM && GM.error) || '请确认当前账号为总经理角色')}</p>
      <button class="btn sm" data-act="gm-refresh">重新加载</button>
    </div></section>`;
  }

  function gmVerdict(o) {
    const p = o.people, c = o.cost, a = o.attendance, r = o.risks;
    const gap = Math.abs(c.budgetRate - 100).toFixed(1);
    const budgetWord = c.budgetRate > 100 ? `超出预算 ${gap} 个百分点` : `低于预算 ${gap} 个百分点`;
    return `<div class="gm-verdict">
      <p class="eyebrow">${o.month} 经营结论</p>
      <p class="gm-verdict-line">本月人力成本 <b class="num">${wan(c.employer)}</b> 万元，${budgetWord}（执行 <b class="num">${c.budgetRate}</b>%）；
      在职 <b class="num">${p.active}</b> 人、满编率 <b class="num">${p.fillRate}</b>%，
      出勤率 <b class="num">${a.rate}</b>%，风险事项 <b class="num">${r.total}</b> 条。</p>
      <p class="gm-verdict-foot">统计区间 ${o.month}-01 至 ${o.today} · 数据来自考勤与薪资核算记录</p>
    </div>`;
  }

  function gmRiskBlock(title, count, rows, emptyText) {
    return `<div class="gm-risk">
      <div class="gm-risk-head"><b>${esc(title)}</b><span class="num ${count ? 'is-alert' : 'is-zero'}">${count}</span></div>
      ${rows.length ? `<ul class="gm-risk-list">${rows.join('')}</ul>` : `<p class="gm-risk-empty">${esc(emptyText)}</p>`}
    </div>`;
  }

  function dashGm() {
    if (!window.GM || !GM.available) return `<div class="page">${pageHead('Executive / 经营驾驶舱', '经营驾驶舱', '全公司人效、成本与风险，只读视图', '')}${gmUnavailable()}</div>`;
    const o = GM.overview;
    const p = o.people, c = o.cost, a = o.attendance, t = o.turnover, r = o.risks;
    const of = o.finance;
    const finNow = GM.finance;

    const labels = o.trend.map((x) => x.month.slice(5) + ' 月');
    const costChart = U.lineChart({
      labels,
      series: [
        { name: '实际成本', values: o.trend.map((x) => Number((x.employer / 10000).toFixed(2))), color: 'var(--accent)' },
        { name: '预算', values: o.trend.map((x) => Number((x.budget / 10000).toFixed(2))), color: 'var(--warn)', dash: true },
      ],
      area: true,
    });

    const deptBars = U.barRows(o.byDept.filter((d) => d.headcount).map((d) => ({ label: d.dept, value: d.headcount, color: 'var(--accent)' })), { suffix: ' 人' });
    const deptRows = o.byDept.map((d) => `<tr>
      <td class="td-main">${esc(d.dept)}</td>
      <td class="td-num mono">${d.headcount}</td>
      <td class="td-num mono">${d.plan || '—'}</td>
      <td class="td-num mono">${d.fillRate ? d.fillRate + '%' : '—'}</td>
      <td class="td-num mono">${DB.money(d.gross)}</td>
      <td class="td-num mono">${d.perCapita ? DB.money(d.perCapita) : '—'}</td>
    </tr>`).join('');

    const decisions = [
      ...((GM.approvals && GM.approvals.leaves && GM.approvals.leaves.items) || []),
      ...((GM.approvals && GM.approvals.raises && GM.approvals.raises.items) || []),
    ].slice(0, 4);

    return `<div class="page">
      ${pageHead('Executive / 经营驾驶舱', '经营驾驶舱', `${o.today} · 全公司人效、成本与风险`, `<button class="btn" data-act="gm-refresh">${icon('refresh')}刷新数据</button>`, { cover: true })}
      ${gmVerdict(o)}
      <div class="stat-grid is-six">
        ${statCard({ label: '在职 / 编制', value: `${p.active} / ${p.plan}`, unit: '人', icon: 'users', foot: `满编率 ${p.fillRate}% · 空缺 ${p.openings} 人`, goto: 'org' })}
        ${statCard({ label: '本月人力成本', value: wan(c.employer), unit: '万元', icon: 'yuan', foot: `应发 ${DB.money(c.gross)} · 人均 ${DB.money(c.perCapita)}` })}
        ${statCard({ label: '预算执行率', value: c.budgetRate, unit: '%', icon: 'chart', foot: c.budget ? `预算 ${wan(c.budget)} 万 · 余额 ${wan(c.remaining)} 万` : '未配置预算' })}
        ${statCard({ label: '出勤率', value: a.rate, unit: '%', icon: 'clock', foot: `迟到 ${a.late} · 缺卡 ${a.missing} · 请假 ${a.leave}`, goto: 'reports' })}
        ${statCard({ label: '滚动 12 月离职率', value: t.rate, unit: '%', icon: 'logout', foot: `入职 ${t.joined} 人 · 离职 ${t.left} 人` })}
        ${statCard({ label: '风险事项', value: r.total, unit: '条', icon: 'alert', foot: `合同 ${r.contracts.count} · 试用 ${r.probation.count} · 空缺部门 ${r.emptyDepts.count}` })}
      </div>

      <div class="dash-grid">
        <section class="card col-8">
          <div class="card-head"><div><h2 class="card-title">人力成本与预算</h2><p class="card-sub">含公司承担部分 · 近 ${o.trend.length} 个月</p></div></div>
          <div class="chart">${costChart}</div>
          <div class="chart-foot">${U.legend([{ name: '实际成本', color: 'var(--accent)', value: wan(c.employer) + ' 万' }, { name: '预算', color: 'var(--warn)', value: wan(c.budget) + ' 万' }])}</div>
        </section>

        <section class="card col-4">
          <div class="card-head"><div><h2 class="card-title">待我决策</h2><p class="card-sub">仅规则外事项：请假 > ${GM.approvals ? GM.approvals.rule.bigLeaveDays : 3} 天、调薪 > ${GM.approvals ? GM.approvals.rule.bigRaiseRate : 15}%</p></div>
            <button class="btn sm ghost" data-act="goto" data-val="gm-approvals">全部</button></div>
          ${decisions.length ? `<ul class="gm-decisions">${decisions.map((d) => `<li><b>${esc(d.title)}</b><small>${esc(d.sub)}</small></li>`).join('')}</ul>` : `<p class="gm-risk-empty">暂无规则外事项</p>`}
        </section>

        <section class="card col-5">
          <div class="card-head"><div><h2 class="card-title">部门人数与编制</h2><p class="card-sub">按一级部门</p></div></div>
          <div class="chart">${deptBars}</div>
        </section>

        <section class="card col-7">
          <div class="card-head"><div><h2 class="card-title">部门人效</h2><p class="card-sub">成本为应发合计，人均 = 成本 ÷ 在职</p></div>
            <button class="btn sm ghost" data-act="goto" data-val="reports">报表</button></div>
          <div class="table-wrap"><table class="table">
            <thead><tr><th>部门</th><th class="td-num">在职</th><th class="td-num">编制</th><th class="td-num">满编率</th><th class="td-num">人力成本</th><th class="td-num">人均</th></tr></thead>
            <tbody>${deptRows}</tbody>
          </table></div>
        </section>

        ${of && finNow ? `<section class="card col-8">
          <div class="card-head"><div><h2 class="card-title">经营收支</h2><p class="card-sub">近 6 个月 · 收入、支出与盈亏（万元）</p></div>
            <button class="btn sm ghost" data-act="goto" data-val="reports">经济报告</button></div>
          ${monthlyFinanceChart(finNow, 6)}
          ${financeLegend([
            { name: '收入', color: 'var(--accent)', value: wan(of.ytd.revenue) + ' 万' },
            { name: '支出', color: 'var(--warn)', value: wan(of.ytd.expense) + ' 万' },
            { name: '盈亏', color: 'var(--ink-500)', value: signedWan(of.ytd.profit) + ' 万' },
          ])}
        </section>

        <section class="card col-4">
          <div class="card-head"><div><h2 class="card-title">本月盈亏</h2><p class="card-sub">${of.month} · 收入 − 支出</p></div>${U.pill(of.status, of.profit >= 0 ? 'ok' : 'bad')}</div>
          <div class="fin-hero"><b class="${of.profit < 0 ? 'is-down' : ''}">${signedWan(of.profit)}</b><span>万元</span></div>
          <div class="fin-kv">
            <div><span>营业收入</span><b>${DB.money(of.revenue)}</b></div>
            <div><span>人力成本</span><b>${DB.money(of.laborCost)}</b></div>
            <div><span>其他支出</span><b>${DB.money(of.otherExpense)}</b></div>
            <div><span>净利率</span><b>${of.margin}%</b></div>
            <div><span>年度累计</span><b>${signedWan(of.ytd.profit)} 万 · ${of.ytd.status}</b></div>
          </div>
        </section>` : ''}

        <section class="card col-12">
          <div class="card-head">
            <div><p class="eyebrow">Bulletin</p><h2 class="card-title">公告</h2><p class="card-sub">发布后全公司所有账号可见 · ${noticeItems().length} 条</p></div>
            <div class="page-actions">
              <a class="btn ghost sm" href="#" data-act="goto" data-val="notices">公告管理 ${icon('arrow-right')}</a>
              <button class="btn dark sm" data-act="new-notice">${icon('plus')}发布公告</button>
            </div>
          </div>
          <ul class="ann-list ann-cols">${announcementList(3)}</ul>
        </section>

        <section class="card col-12">
          <div class="card-head"><div><h2 class="card-title">风险提醒</h2><p class="card-sub">合同到期、试用到期、空缺部门、异常考勤与预算</p></div></div>
          <div class="gm-risk-grid">
            ${gmRiskBlock('合同 30 天内到期', r.contracts.count, r.contracts.items.map((x) => `<li><b>${esc(x.name)}</b><small>${esc(x.deptName)} · ${x.endDate} · 剩 ${x.days} 天</small></li>`), '暂无到期合同')}
            ${gmRiskBlock('试用期超过 60 天', r.probation.count, r.probation.items.map((x) => `<li><b>${esc(x.name)}</b><small>${esc(x.deptName)} · 入职 ${x.hireDate} · 已 ${x.days} 天</small></li>`), '暂无试用期人员')}
            ${gmRiskBlock('部门负责人空缺', r.emptyDepts.count, r.emptyDepts.items.map((x) => `<li><b>${esc(x.name)}</b><small>在职 ${x.headcount} 人 · 需指定负责人</small></li>`), '各部门均已指定负责人')}
            ${gmRiskBlock('本月异常考勤 ≥ 2 次', r.abnormal.count, r.abnormal.items.map((x) => `<li><b>${esc(x.name)}</b><small>${esc(x.deptName)} · ${x.count} 次迟到/缺卡/早退</small></li>`), '本月无异常考勤')}
            ${gmRiskBlock('预算执行', r.budget.count, r.budget.budget ? [`<li><b>${r.budget.rate > 100 ? '已超预算' : '预算内'}</b><small>预算 ${wan(r.budget.budget)} 万 · 实际 ${wan(r.budget.actual)} 万 · ${r.budget.rate}%</small></li>`] : [], '未配置本月预算')}
          </div>
        </section>
      </div>
    </div>`;
  }

  function gmApprovals() {
    if (!window.GM || !GM.available) return `<div class="page">${pageHead('Decision / 审批决策', '审批决策', '规则外事项', '')}${gmUnavailable()}</div>`;
    const d = GM.approvals;
    const leaveRows = d.leaves.items.map((x) => `<tr>
      <td class="td-main">${esc(x.title)}<small class="cell-sub">${esc(x.sub)}</small></td>
      <td>${esc(x.reason || '—')}</td>
      <td class="td-num mono">${x.days} 天</td>
      <td>${U.pill(x.status)}</td>
      <td class="mono faint">${x.appliedAt}</td>
    </tr>`).join('');
    const raiseRows = d.raises.items.map((x) => `<tr>
      <td class="td-main">${esc(x.title)}<small class="cell-sub">${esc(x.sub)}</small></td>
      <td>${esc(x.reason || '—')}</td>
      <td class="td-num mono">${DB.money(x.before)} → ${DB.money(x.after)}</td>
      <td class="td-num mono">${x.rate > 0 ? '+' : ''}${x.rate}%</td>
      <td class="mono faint">${x.appliedAt || '—'}</td>
    </tr>`).join('');

    return `<div class="page">
      ${pageHead('Decision / 审批决策', '审批决策', `${d.total} 条规则外事项 · 请假 > ${d.rule.bigLeaveDays} 天、调薪 > ${d.rule.bigRaiseRate}%`, `<button class="btn" data-act="gm-refresh">${icon('refresh')}刷新</button>`, { cover: true })}
      <p class="gm-note">${icon('alert')}总经理端只做“知悉与例外审阅”，日常两级审批（部门经理 → 人事）不进入这里；页面对数据只读，执行动作仍由人事完成。</p>

      <section class="card flush">
        <div class="card-head"><div><h2 class="card-title">超长请假</h2><p class="card-sub">连续请假超过 ${d.rule.bigLeaveDays} 天，或跨周影响排期</p></div><span class="pill soft">${d.leaves.count} 条</span></div>
        ${d.leaves.count ? `<div class="table-wrap"><table class="table">
          <thead><tr><th>申请人 / 区间</th><th>事由</th><th class="td-num">天数</th><th>状态</th><th>提交时间</th></tr></thead>
          <tbody>${leaveRows}</tbody>
        </table></div>` : `<div class="empty"><b>暂无超长请假</b><p>超过 ${d.rule.bigLeaveDays} 天的申请会自动出现在这里</p></div>`}
      </section>

      <section class="card flush" style="margin-top:18px">
        <div class="card-head"><div><h2 class="card-title">大额调薪</h2><p class="card-sub">调薪幅度 ≥ ${d.rule.bigRaiseRate}%</p></div><span class="pill soft">${d.raises.count} 条</span></div>
        ${d.raises.count ? `<div class="table-wrap"><table class="table">
          <thead><tr><th>员工 / 生效日期</th><th>原因</th><th class="td-num">调整前 → 后</th><th class="td-num">幅度</th><th>时间</th></tr></thead>
          <tbody>${raiseRows}</tbody>
        </table></div>` : `<div class="empty"><b>暂无大额调薪</b><p>幅度超过 ${d.rule.bigRaiseRate}% 的调薪会自动出现在这里</p></div>`}
      </section>
    </div>`;
  }

  /* ---------------- 经济报告：收入 / 支出 / 盈亏 ---------------- */
  function wanNum(v) { return Math.round((Number(v) || 0) / 10000 * 10) / 10; }
  function signedWan(v) {
    const n = Number(v) || 0;
    const abs = Math.abs(wanNum(n)).toFixed(1);
    return (n > 0 ? '+' : n < 0 ? '−' : '') + abs;
  }

  function financeLegend(items) { return `<div class="chart-foot">${U.legend(items)}</div>`; }

  function monthlyFinanceChart(fin, limit) {
    const list = limit ? fin.monthly.slice(-limit) : fin.monthly;
    return U.columnChart({
      labels: list.map((m) => m.month.slice(5) + ' 月'),
      series: [
        { name: '收入', values: list.map((m) => wanNum(m.revenue)), color: 'var(--accent)' },
        { name: '支出', values: list.map((m) => wanNum(m.expense)), color: 'var(--warn)', opacity: 0.8 },
      ],
      line: { name: '盈亏', values: list.map((m) => wanNum(m.profit)), color: 'var(--ink-500)' },
      tickFormat: (v) => (v / 10).toFixed(0) + '0',
      height: 258,
      label: '月度收入、支出与盈亏',
    });
  }

  function yearlyFinanceChart(fin) {
    return U.columnChart({
      labels: fin.yearly.map((y) => y.year + ' 年'),
      series: [
        { name: '收入', values: fin.yearly.map((y) => wanNum(y.revenue)), color: 'var(--accent)' },
        { name: '支出', values: fin.yearly.map((y) => wanNum(y.expense)), color: 'var(--warn)', opacity: 0.8 },
      ],
      line: { name: '盈亏', values: fin.yearly.map((y) => wanNum(y.profit)), color: 'var(--ink-500)' },
      tickFormat: (v) => (v / 10).toFixed(0) + '0',
      height: 240,
      label: '年度收支对比',
    });
  }

  function financeHeat(fin) {
    return `<div class="fin-heat">${fin.monthly.map((m) => `<div class="fin-cell ${m.profit >= 0 ? 'is-up' : 'is-down'}" title="${m.month} · 收入 ${DB.money(m.revenue)} · 支出 ${DB.money(m.expense)}">
      <span>${m.month.slice(5)} 月</span><b>${signedWan(m.profit)}</b></div>`).join('')}</div>`;
  }

  function gmReports() {
    if (!window.GM || !GM.available) return `<div class="page">${pageHead('Insight / 经济报告', '经济报告', '收入、支出与盈亏', '')}${gmUnavailable()}</div>`;
    const o = GM.overview;
    const rep = GM.reports || {};
    const st = rep.structure || {};
    const fin = GM.finance;
    if (!fin || !fin.summary || !fin.summary.months) {
      return `<div class="page">${pageHead('Insight / 经济报告', '经济报告', '收入、支出与盈亏', '', { cover: true })}${U.empty('经营收支数据尚未就绪', '请稍后刷新，或检查 finance_monthly 表')}</div>`;
    }
    const s = fin.summary;
    const yoy = fin.yoy;
    const yoyTxt = yoy ? `${yoy.revenue >= 0 ? '+' : '−'}${Math.abs(yoy.revenue)}% 同比` : '无上年同期';
    const levelColors = ['var(--accent)', 'var(--warn)', 'var(--bad)', 'var(--info)', 'var(--ink-500)'];
    const LEVEL_NAME = { P: '专业序列', M: '管理序列' };
    const levelSegs = (st.byLevel || []).map((x, i) => ({
      name: (LEVEL_NAME[x.label] || x.label) + (x.label === 'P' || x.label === 'M' ? ` · ${x.label}` : ''),
      value: x.count,
      color: levelColors[i % levelColors.length],
    }));
    const costSegs = [
      { name: '人力成本', value: wanNum(s.laborCost), color: 'var(--accent)' },
      { name: '其他支出', value: wanNum(s.otherExpense), color: 'var(--warn)' },
    ];
    const profitSeg = s.profit > 0 ? [{ name: '净利', value: wanNum(s.profit), color: 'var(--ok)' }] : [];

    return `<div class="page">
      ${pageHead('Insight / 经济报告', '经济报告', `${fin.year} 年度 · 收入、支出与盈亏 · 不含个人工资明细`, `<button class="btn" data-act="export-gm-report">${icon('download')}导出 CSV</button><button class="btn" data-act="gm-refresh">${icon('refresh')}刷新</button>`, { cover: true })}

      <div class="fin-yearbar">
        <span class="eyebrow">统计年度</span>
        ${seg(fin.years.map((y) => ({ val: y, label: y + ' 年' })), fin.year, 'gm-year', '')}
        <span class="fin-yearbar-note">当前口径：收入 − 人力成本 − 其他支出 = 盈亏；${s.status === '盈利' ? '本年累计盈利' : '本年累计亏损'} ${signedWan(s.profit)} 万元</span>
      </div>

      <div class="stat-grid">
        ${statCard({ label: `${fin.year} 年营收`, value: wan(s.revenue), unit: '万元', icon: 'yuan', foot: `${s.months} 个月合计 · ${yoyTxt}`, tone: 'ok' })}
        ${statCard({ label: '年支出', value: wan(s.expense), unit: '万元', icon: 'chart', foot: `人力 ${wan(s.laborCost)} 万 · 其他 ${wan(s.otherExpense)} 万` })}
        ${statCard({ label: s.status === '盈利' ? '年净利' : '年亏损', value: signedWan(s.profit).replace('−', ''), unit: '万元', icon: s.profit >= 0 ? 'chart' : 'alert', foot: `${s.status} · 净利率 ${s.margin}%`, tone: s.profit >= 0 ? 'ok' : 'bad' })}
        ${statCard({ label: '盈利月数', value: `${s.profitableMonths} / ${s.months}`, unit: '个月', icon: 'calendar', foot: `亏损 ${s.lossMonths} 个月${s.best ? ' · 最好 ' + s.best.month.slice(5) + ' 月 ' + signedWan(s.best.profit) + ' 万' : ''}` })}
      </div>

      <div class="dash-grid">
        <section class="card col-8">
          <div class="card-head"><div><h2 class="card-title">月度收入与支出</h2><p class="card-sub">${fin.year} 年 · 柱为收支，线为盈亏（万元）</p></div></div>
          ${monthlyFinanceChart(fin)}
          ${financeLegend([
            { name: '收入', color: 'var(--accent)', value: wan(s.revenue) + ' 万' },
            { name: '支出', color: 'var(--warn)', value: wan(s.expense) + ' 万' },
            { name: '盈亏', color: 'var(--ink-500)', value: signedWan(s.profit) + ' 万' },
          ])}
        </section>

        <section class="card col-4">
          <div class="card-head"><div><h2 class="card-title">盈亏月历</h2><p class="card-sub">盈利 / 亏损一目了然</p></div>
            <span class="pill ${s.status === '盈利' ? 'ok' : 'bad'}">${s.status}</span></div>
          ${financeHeat(fin)}
          <div class="fin-summary">
            <div><span>最好月份</span><b>${s.best ? s.best.month + ' · ' + signedWan(s.best.profit) + ' 万' : '—'}</b></div>
            <div><span>最差月份</span><b>${s.worst ? s.worst.month + ' · ' + signedWan(s.worst.profit) + ' 万' : '—'}</b></div>
          </div>
        </section>

        <section class="card col-12">
          <div class="card-head"><div><h2 class="card-title">年度收支对比</h2><p class="card-sub">2024–${fin.years[fin.years.length - 1]} · 按年汇总（万元）</p></div></div>
          ${yearlyFinanceChart(fin)}
          ${financeLegend([
            { name: '收入', color: 'var(--accent)', value: fin.yearly.reduce((a, y) => a + wanNum(y.revenue), 0).toFixed(1) + ' 万' },
            { name: '支出', color: 'var(--warn)', value: fin.yearly.reduce((a, y) => a + wanNum(y.expense), 0).toFixed(1) + ' 万' },
            { name: '盈亏', color: 'var(--ink-500)', value: signedWan(fin.yearly.reduce((a, y) => a + y.profit, 0)) + ' 万' },
          ])}
          <div class="fin-year-rows">
            ${fin.yearly.map((y) => `<div class="fin-year-row ${y.profit >= 0 ? 'is-up' : 'is-down'}">
              <b>${y.year}</b>
              <span>营收 ${wan(y.revenue)} 万</span>
              <span>支出 ${wan(y.expense)} 万</span>
              <span>盈亏 ${signedWan(y.profit)} 万</span>
              <em>${y.status} · ${y.margin}%</em>
            </div>`).join('')}
          </div>
        </section>

        <section class="card col-6">
          <div class="card-head"><div><h2 class="card-title">支出结构</h2><p class="card-sub">${fin.year} 年 · 人力与其它</p></div></div>
          <div class="structure">
            <div class="donut">${U.donut(costSegs.concat(profitSeg), { centerLabel: wan(s.expense) + ' 万' })}</div>
            <div class="legend">${costSegs.map((x) => `<span><i style="background:${x.color}"></i>${esc(x.name)}<b>${x.value.toFixed(1)} 万</b></span>`).join('')}</div>
          </div>
        </section>

        <section class="card col-6">
          <div class="card-head"><div><h2 class="card-title">人员结构</h2><p class="card-sub">在职员工职级分布</p></div></div>
          <div class="structure">
            <div class="donut">${U.donut(levelSegs, { centerLabel: o.people.active + ' 人' })}</div>
            <div class="legend">${levelSegs.map((x) => `<span><i style="background:${x.color}"></i>${esc(x.name)}<b>${x.value}</b></span>`).join('')}</div>
          </div>
        </section>

        <section class="card col-12 flush">
          <div class="card-head"><div><h2 class="card-title">月度明细</h2><p class="card-sub">${fin.year} 年 · 收入 / 人力成本 / 其他支出 / 盈亏</p></div></div>
          <div class="table-wrap"><table class="table fin-table">
            <thead><tr><th>月份</th><th class="td-num">营业收入</th><th class="td-num">人力成本</th><th class="td-num">其他支出</th><th class="td-num">总支出</th><th class="td-num">盈亏</th><th class="td-num">净利率</th><th>状态</th></tr></thead>
            <tbody>${fin.monthly.map((m) => `<tr>
              <td class="td-main mono">${m.month}</td>
              <td class="td-num mono">${DB.money(m.revenue)}</td>
              <td class="td-num mono">${DB.money(m.laborCost)}</td>
              <td class="td-num mono">${DB.money(m.otherExpense)}</td>
              <td class="td-num mono">${DB.money(m.expense)}</td>
              <td class="td-num mono ${m.profit >= 0 ? 'is-up' : 'is-down'}">${m.profit >= 0 ? '+' : '−'}${DB.money(Math.abs(m.profit)).replace('¥', '')}</td>
              <td class="td-num mono">${m.margin}%</td>
              <td>${U.pill(m.status, m.profit >= 0 ? 'ok' : 'bad')}</td>
            </tr>`).join('')}</tbody>
            <tfoot><tr>
              <td class="td-main">合计 ${s.months} 个月</td>
              <td class="td-num mono">${DB.money(s.revenue)}</td>
              <td class="td-num mono">${DB.money(s.laborCost)}</td>
              <td class="td-num mono">${DB.money(s.otherExpense)}</td>
              <td class="td-num mono">${DB.money(s.expense)}</td>
              <td class="td-num mono ${s.profit >= 0 ? 'is-up' : 'is-down'}">${s.profit >= 0 ? '+' : '−'}${DB.money(Math.abs(s.profit)).replace('¥', '')}</td>
              <td class="td-num mono">${s.margin}%</td>
              <td>${U.pill(s.status, s.profit >= 0 ? 'ok' : 'bad')}</td>
            </tr></tfoot>
          </table></div>
        </section>
      </div>
    </div>`;
  }

  /* ---------------- 公司公告（全角色阅读 + 总经理管理） ---------------- */
  function noticeCard(n) {
    const unread = n.read === false;
    return `<li class="notice-card${unread ? ' is-unread' : ''}${n.pinned ? ' is-pinned' : ''}">
      <button data-act="view-notice" data-id="${n.id}">
        <span class="nc-top">
          <span class="nc-tag group-tone-${n.category || 'general'}">${esc(n.tag || '公告')}</span>
          ${n.pinned ? '<span class="nc-flag">置顶</span>' : ''}
          ${n.important ? '<span class="nc-flag is-imp">重要</span>' : ''}
          <span class="nc-date">${esc(n.date || '')}</span>
        </span>
        <b class="nc-title">${esc(n.title)}</b>
        <span class="nc-desc">${esc(n.desc || '')}</span>
        <span class="nc-foot">
          <span>${esc(n.publisher || '公司管理层')}</span>
          <span class="nc-state">${unread ? '未读' : '已读'}</span>
        </span>
      </button>
    </li>`;
  }

  function noticesPage(s) {
    const role = s.role;
    const manager = role === 'GM' || role === 'ADMIN';
    const all = noticeItems();
    const unread = all.filter((n) => n.read === false).length;
    const tab = s.noticeTab || 'all';
    const filtered = all.filter((n) => (tab === 'unread' ? n.read === false : tab === 'important' ? !!n.important : true));

    const cats = ['general', 'policy', 'event', 'welfare', 'urgent'].map((k) => ({
      key: k,
      label: { general: '公司动态', policy: '制度通知', event: '活动安排', welfare: '福利关怀', urgent: '紧急通知' }[k],
      count: all.filter((n) => n.category === k).length,
    })).filter((c) => c.count > 0);

    const actions = [
      unread ? `<button class="btn ghost" data-act="notices-read-all">${icon('check')}全部设为已读</button>` : '',
      manager ? `<button class="btn dark" data-act="new-notice">${icon('plus')}发布公告</button>` : '',
    ].filter(Boolean).join('');

    const stats = manager && window.NOTICE && NOTICE.manage ? NOTICE.manage.stats : null;
    const statsHtml = stats ? `<div class="notice-stats">
      <div class="ns-item"><span>已发布</span><b class="num">${stats.published || 0}</b><small>其中置顶 ${stats.pinned || 0} · 重要 ${stats.important || 0}</small></div>
      <div class="ns-item"><span>累计阅读</span><b class="num">${stats.readers || 0}</b><small>回执次数（同一人多次阅读只计最后一次）</small></div>
      <div class="ns-item"><span>阅读率</span><b class="num">${stats.readRate || 0}<em>%</em></b><small>在册 ${stats.activeUsers || 0} 人 · 按已发布公告计算</small></div>
    </div>` : '';

    const manage = manager && window.NOTICE && NOTICE.manage ? NOTICE.manage.items : [];
    const manageRows = manage.map((n) => {
      const published = n.status === 'published';
      return `<tr>
        <td class="td-main"><b>${esc(n.title)}</b>${n.pinned ? ' <span class="chip">置顶</span>' : ''}${n.important ? ' <span class="chip accent">重要</span>' : ''}</td>
        <td>${esc(n.categoryLabel || '')}</td>
        <td>${published ? U.pill('已发布', 'ok') : U.pill('已撤回', 'soft')}</td>
        <td class="td-num mono">${n.readers || 0}</td>
        <td class="cell-two"><b>${esc(n.publisher || '—')}</b><small>${esc((n.publishedAt || n.updatedAt || '').slice(0, 16))}</small></td>
        <td class="td-actions">
          <button class="link-quiet" data-act="edit-notice" data-id="${n.id}">编辑</button>
          <button class="link-quiet" data-act="notice-pin" data-id="${n.id}">${n.pinned ? '取消置顶' : '置顶'}</button>
          ${published
            ? `<button class="link-quiet" data-act="notice-withdraw" data-id="${n.id}">撤回</button>`
            : `<button class="link-quiet" data-act="notice-republish" data-id="${n.id}">重新发布</button>`}
        </td>
      </tr>`;
    }).join('');

    return `<div class="page">
      ${pageHead('Bulletin / 公司公告', manager ? '公告管理' : '公司公告',
        manager ? '发布后全公司所有账号可见；重要与置顶会出现在各角色工作台' : '总经理发布的公司公告与制度通知，全部账号可读',
        actions, { cover: true })}
      ${statsHtml}
      <div class="notice-layout">
        <section class="card notice-main">
          <div class="notice-filter">
            ${tabs([{ key: 'all', label: '全部', count: all.length }, { key: 'unread', label: '未读', count: unread }, { key: 'important', label: '重要', count: all.filter((n) => n.important).length }], tab, 'noticeTab')}
            <span class="notice-hint">${unread ? `还有 ${unread} 条未读` : '已读完全部公告'}</span>
          </div>
          ${filtered.length
            ? `<ul class="notice-cards">${filtered.map(noticeCard).join('')}</ul>`
            : U.empty(tab === 'unread' ? '没有未读公告' : '暂无公告', tab === 'unread' ? '所有公告都已阅读' : '总经理发布后会在这里出现，同时推送到各角色工作台')}
        </section>

        <aside class="notice-side">
          <section class="card">
            <div class="card-head"><div><h2 class="card-title">分类</h2></div></div>
            <ul class="notice-cats">
              ${cats.length ? cats.map((c) => `<li><span class="nc-tag group-tone-${c.key}">${c.label}</span><b class="num">${c.count}</b></li>`).join('') : '<li class="muted">暂无分类</li>'}
            </ul>
          </section>
          <section class="card">
            <div class="card-head"><div><h2 class="card-title">${manager ? '发布须知' : '阅读须知'}</h2></div></div>
            <ul class="notice-tips">
              ${manager
                ? '<li>标题 4–60 字，正文至少 4 字，可分段落。</li><li>重要公告在各角色工作台高亮，置顶公告排在列表最前。</li><li>撤回后立即不可见，已读回执保留，可重新发布。</li>'
                : '<li>公告由总经理发布，全公司所有账号可见。</li><li>打开即记录一次阅读回执，管理者可看到已读人数。</li><li>重要公告会出现在你的工作台卡片中。</li>'}
            </ul>
          </section>
        </aside>
      </div>

      ${manager ? `<section class="card flush notice-manage">
        <div class="card-head"><div><p class="eyebrow">Manage</p><h2 class="card-title">公告列表</h2><p class="card-sub">含已撤回记录 · 共 ${manage.length} 条</p></div></div>
        ${manage.length ? `<div class="table-wrap"><table class="table notice-table">
          <thead><tr><th>标题</th><th>分类</th><th>状态</th><th class="td-num">已读</th><th>发布人 / 时间</th><th class="td-actions">操作</th></tr></thead>
          <tbody>${manageRows}</tbody>
        </table></div>` : U.empty('还没有发布过公告', '点击右上角「发布公告」写第一条')}
      </section>` : ''}
    </div>`;
  }

  const MAP = {
    dashboard, employees, org, attendance, leave, salary, reports, settings,
    'gm-approvals': gmApprovals,
    notices: noticesPage,
    'my-attendance': myAttendance, 'my-leave': myLeave, 'my-salary': mySalary
  };

  window.VIEWS = {
    render(s) { return (MAP[s.page] || dashboard)(s); },
    empDrawerBody, empDrawerActions, leaveDetailBody, payslipBody,
    pendingFor,
    scopeEmps
  };
})();
