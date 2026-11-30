/* people.js — 部门经理 / 财务经理 / 人事的排班、目标绩效、培训与账号页 */
(function () {
  'use strict';

  const U = window.UI;
  const DB = window.DB;
  const esc = U.esc;

  const PAGE_KEYS = ['schedule', 'training', 'performance', 'accounts', 'my-training', 'my-performance'];
  const S = { page: '', loaded: {}, inflight: {}, err: {}, data: {}, month: (DB && DB.today ? DB.today.slice(0, 7) : '2026-11'), onSubmit: null };
  const SHIFT_CLS = { 常白班: 's-day', 早班: 's-early', 晚班: 's-late', 休息: 's-rest', 调休: 's-off', 值班: 's-day', 年假: 's-annual' };
  const TITLES = { schedule: '排班管理', training: '培训管理', performance: '目标绩效', accounts: '账号与身份', 'my-training': '我的培训', 'my-performance': '我的目标' };

  const role = () => (window.APP && window.APP.state ? window.APP.state.role : 'EMPLOYEE');
  const canManage = () => ['MANAGER', 'FINANCE', 'ADMIN'].includes(role());
  const isEmployee = () => role() === 'EMPLOYEE';

  async function api(path, opts) {
    const options = opts || {};
    const res = await fetch(path, {
      method: options.method || 'GET',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: options.body ? JSON.stringify(options.body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (res.status === 401) {
        let stillIn = false;
        try {
          const me = await fetch('/api/auth/me', { credentials: 'same-origin' });
          stillIn = me.ok;
        } catch (e) { /* 网络异常时按会话失效处理 */ }
        if (!stillIn) {
          location.replace('/login?next=%2Fapp');
          throw new Error('登录已失效，请重新登录');
        }
      }
      const error = (data && data.error) || {};
      const err = new Error(error.message || '请求失败');
      err.status = res.status;
      throw err;
    }
    return data;
  }

  async function uploadMedia(file) {
    if (file.size > 500 * 1024 * 1024) throw new Error('视频不能超过 500MB，请压缩后再上传');
    const res = await fetch('/api/people/training/upload?name=' + encodeURIComponent(file.name), {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': file.type || 'application/octet-stream' },
      body: file,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const error = (data && data.error) || {};
      throw new Error(error.message || '本地视频上传失败');
    }
    return data.url;
  }

  function head(title, sub, actions) {
    return `<div class="ppl-head">
      <div><p class="eyebrow">PEOPLE · ${esc(role())}</p><h1>${esc(title)}</h1><p>${esc(sub)}</p></div>
      <div class="ppl-actions">${actions || ''}</div>
    </div>`;
  }

  function kpi(label, value, unit, note) {
    return `<div class="ppl-kpi"><small>${esc(label)}</small><b>${esc(String(value))}${unit ? `<em>${esc(unit)}</em>` : ''}</b>${note ? `<span class="faint" style="font-size:11px">${esc(note)}</span>` : ''}</div>`;
  }

  function skeleton(title) {
    return head(title, '正在加载…', '') + '<div class="ppl-card"><div class="ppl-empty">加载中…</div></div>';
  }

  function fmtDate(text) {
    if (!text) return '—';
    return String(text).replace('T', ' ').slice(0, 16);
  }

  function options(list, selected) {
    return list.map((x) => `<option value="${esc(String(x.value))}" ${String(x.value) === String(selected) ? 'selected' : ''}>${esc(x.label)}</option>`).join('');
  }

  function formModal(title, sub, fields, submitText, onSubmit) {
    const body = `<form class="ppl-form" id="ppl-form" autocomplete="off">
      ${fields.map((f) => {
        const req = f.required ? 'required' : '';
        if (f.type === 'select') {
          return `<div><label>${esc(f.label)}</label><select name="${esc(f.name)}" ${req}>${options(f.options, f.value)}</select>${f.hint ? `<p class="hint">${esc(f.hint)}</p>` : ''}</div>`;
        }
        if (f.type === 'textarea') {
          return `<div><label>${esc(f.label)}</label><textarea name="${esc(f.name)}" ${req} placeholder="${esc(f.placeholder || '')}">${esc(f.value || '')}</textarea>${f.hint ? `<p class="hint">${esc(f.hint)}</p>` : ''}</div>`;
        }
        if (f.type === 'file') {
          return `<div><label>${esc(f.label)}</label><input class="ppl-file" type="file" name="${esc(f.name)}" accept="${esc(f.accept || 'video/*')}">${f.hint ? `<p class="hint">${esc(f.hint)}</p>` : ''}</div>`;
        }
        return `<div><label>${esc(f.label)}</label><input class="inp" type="${esc(f.type || 'text')}" name="${esc(f.name)}" value="${esc(f.value || '')}" placeholder="${esc(f.placeholder || '')}" ${req}>${f.hint ? `<p class="hint">${esc(f.hint)}</p>` : ''}</div>`;
      }).join('')}
      <p class="form-err" id="ppl-err" hidden></p>
    </form>`;
    S.onSubmit = onSubmit;
    U.openModal({
      title,
      sub,
      wide: true,
      body,
      foot: `<button class="btn" data-close="modal">取消</button><button class="btn primary" data-pact="submit-form">${esc(submitText)}</button>`,
    });
  }

  function formValues() {
    const form = document.getElementById('ppl-form');
    const out = {};
    Array.from(form.elements).forEach((el) => {
      if (!el.name) return;
      if (el.type === 'file') {
        out._files = out._files || {};
        out._files[el.name] = el.files && el.files[0] ? el.files[0] : null;
        return;
      }
      out[el.name] = el.value;
    });
    return out;
  }

  function formError(message) {
    const el = document.getElementById('ppl-err');
    if (!el) return U.toast(message, 'bad');
    el.textContent = message;
    el.hidden = false;
  }

  async function runSubmit() {
    if (!S.onSubmit) return;
    const btn = document.querySelector('[data-pact="submit-form"]');
    if (btn) btn.disabled = true;
    try {
      await S.onSubmit(formValues());
    } catch (err) {
      formError(err.message || '操作失败');
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  function reload() {
    S.loaded[S.page] = false;
    S.err[S.page] = '';
    window.APP.render();
  }

  /* ---------------- schedule ---------------- */
  function scheduleHTML(s) {
    const d = S.data[s.page];
    if (!d) return skeleton('排班管理');
    const today = d.today;
    const days = d.days || [];
    const members = d.members || [];
    const rows = members.map((m) => {
      const emp = m.employee || {};
      const cells = days.map((day) => {
        const cell = (m.cells || {})[day.date];
        const shift = cell ? cell.shift : '';
        const cls = shift ? SHIFT_CLS[shift] || '' : '';
        const title = shift ? `${day.date} · ${shift}${cell.note ? ' · ' + cell.note : ''}` : `${day.date} · 未排班`;
        return `<td><button class="sch-cell ${day.weekend ? 'is-weekend' : ''} ${cls}" title="${esc(title)}"
          data-pact="shift" data-emp="${esc(String(emp.id))}" data-date="${esc(day.date)}" data-shift="${esc(shift)}"
          ${d.canManage ? '' : 'disabled'}>${shift ? '·' : ''}</button></td>`;
      }).join('');
      return `<tr><td class="sch-name"><b>${esc(emp.name || '—')}</b><small>${esc(emp.position || '')} · ${esc(emp.empNo || '')}</small></td>${cells}</tr>`;
    }).join('');

    const todayCell = (d.mine && d.mine.cells && d.mine.cells[today]) ? d.mine.cells[today].shift : '未排';
    const monthLabel = `${Number(d.month.slice(5, 7))} 月`;
    const onDuty = members.filter((m) => {
      const cell = (m.cells || {})[today];
      return cell && !['休息', '调休', '年假'].includes(cell.shift);
    }).length;

    return head('排班管理', `${d.scopeLabel || '本部门'} · 假期与排班由部门负责人维护`, `
        <input class="inp" type="month" id="sch-month" value="${esc(d.month)}" style="width:150px">
        ${d.canManage ? `<button class="btn primary" data-pact="batch-schedule">${U.icon('calendar')}批量排班</button>` : ''}
        <button class="btn" data-pact="refresh">${U.icon('refresh')}刷新</button>`)
      + `<div class="ppl-kpis">
        ${kpi('今日在岗', onDuty, '人', `团队 ${members.length} 人`)}
        ${kpi('我的班次', todayCell, '', today)}
        ${kpi('排班覆盖', days.length, '天', monthLabel)}
        ${kpi('可调整', d.canManage ? '是' : '只读', '', d.canManage ? '点击格子修改班次' : '仅部门负责人可调整')}
      </div>
      <div class="ppl-card">
        <div class="ppl-card-head"><b>${esc(monthLabel)}排班表</b><span>点击格子安排班次${d.canManage ? '' : '（只读）'}</span></div>
        <div class="sch-scroll"><table class="sch-table">
          <thead><tr><th class="sch-name">员工</th>${days.map((day) => `<th class="day ${day.weekend ? 'weekend' : ''}" title="${esc(day.date)}">${day.day}</th>`).join('')}</tr></thead>
          <tbody>${rows || `<tr><td class="sch-name">暂无成员</td><td colspan="${days.length + 1}"></td></tr>`}</tbody>
        </table></div>
        <div class="sch-legend">
          ${['常白班', '早班', '晚班', '休息', '调休', '年假'].map((x) => `<span><i style="background:${x === '常白班' ? '#eaf1ff' : x === '早班' ? '#e9f7f4' : x === '晚班' ? '#f1edfb' : x === '休息' ? '#eef1f4' : x === '调休' ? '#fdf4e7' : '#e9f5ea'}"></i>${x}</span>`).join('')}
        </div>
      </div>`;
  }

  function openShift(empId, date, shift) {
    const d = S.data.schedule;
    const member = (d.members || []).find((m) => Number(m.employee.id) === Number(empId));
    const emp = member ? member.employee : {};
    const shifts = (d.shifts || []).map((x) => ({ value: x, label: x }));
    formModal('调整班次', `${emp.name || ''} · ${date}`, [
      { type: 'select', name: 'shift', label: '班次', options: shifts, value: shift || '常白班', required: true },
      { type: 'text', name: 'note', label: '备注', placeholder: '可选，如：支援门店 / 调休' },
      { type: 'date', name: 'workDate', label: '日期', value: date, required: true },
    ], '保存排班', async (v) => {
      await api('/api/people/schedule', { method: 'POST', body: { employeeId: Number(empId), workDate: v.workDate, shift: v.shift, note: v.note } });
      U.closeModal();
      U.toast('排班已更新', 'good');
      S.loaded[S.page] = false;
      window.APP.render();
    });
  }

  function openBatch() {
    const d = S.data.schedule;
    const ids = (d.members || []).map((m) => Number(m.employee.id));
    const shifts = (d.shifts || []).map((x) => ({ value: x, label: x }));
    formModal('批量排班', `${d.scopeLabel || ''} · 为全团队安排同一天班次`, [
      { type: 'date', name: 'workDate', label: '日期', value: d.today, required: true },
      { type: 'select', name: 'shift', label: '班次', options: shifts, value: '常白班', required: true },
      { type: 'text', name: 'note', label: '备注', placeholder: '可选' },
    ], '应用到全团队', async (v) => {
      await api('/api/people/schedule/batch', { method: 'POST', body: { employeeIds: ids, workDate: v.workDate, shift: v.shift } });
      U.closeModal();
      U.toast('已为团队批量排班', 'good');
      S.loaded[S.page] = false;
      window.APP.render();
    });
  }

  /* ---------------- training ---------------- */
  function trainingHTML(s, mineMode) {
    const d = S.data[s.page];
    if (!d) return skeleton(mineMode ? '我的培训' : '培训管理');
    const sessions = d.sessions || [];
    const courses = d.courses || [];
    const stats = d.stats || {};

    const courseCards = courses.map((c) => {
      const hasContent = Boolean(c.contentUrl);
      const count = c.enrolledCount === undefined ? '' : `<span class="tr-count">报名 ${c.enrolledCount}/${c.capacity} 人</span>`;
      const action = hasContent
        ? `<span class="tr-play">${c.contentKind === 'video' ? '播放课程' : '查看内容'} →</span>`
        : '<span class="tr-noplay">暂未上传内容</span>';
      return `<div class="tr-course ${hasContent ? 'is-playable' : ''}" ${hasContent ? `data-pact="play-course" data-id="${c.id}" role="link" tabindex="0"` : ''}>
        <b>${esc(c.title)}</b><p>${esc(c.description || '—')}</p>
        <div class="tr-meta"><span>${esc(c.category)}</span><span>${esc(c.deptName)}</span><span>${esc(c.hours)} 学时</span></div>
        <div class="tr-foot"><span>${Number(c.sessionCount || 0)} 场</span>${count}${action}${d.canManage ? `<button class="btn ghost sm" data-pact="edit-course" data-id="${c.id}">编辑</button>` : ''}</div>
      </div>`;
    }).join('');

    const sessionRows = sessions.map((x) => {
      const mine = x.mine;
      const enrolled = Number(x.enrolled || 0);
      const full = enrolled >= Number(x.capacity || 0);
      return `<div class="tr-session">
        <div class="tr-date"><b>${esc(String(x.startAt || '').slice(8, 10))}</b><small>${esc(String(x.startAt || '').slice(5, 7))} 月</small></div>
        <div class="tr-main"><b>${esc(x.courseTitle)}</b><small>${esc(fmtDate(x.startAt))} · ${esc(x.location || '待定')} · 讲师 ${esc(x.trainer || '—')}</small></div>
        <div class="tr-right">
          <span class="pill">${enrolled}/${x.capacity} 人</span>
          ${mine ? `<span class="pill ${mine.status === '已完成' ? 'is-good' : ''}">${esc(mine.status)}</span>
            ${d.canManage && mine.status !== '已完成' ? `<button class="btn" data-pact="complete" data-id="${mine.id}">完成登记</button>` : ''}`
            : `<button class="btn primary" data-pact="enroll" data-id="${x.id}" ${full ? 'disabled' : ''}>${full ? '已满' : '报名'}</button>`}
          ${d.canManage && x.roster && x.roster.length ? `<button class="btn" data-pact="roster" data-id="${x.id}">名单 ${x.roster.length}</button>` : ''}
        </div>
      </div>`;
    }).join('');

    const myRows = (d.myEnrollments || []).map((e) => `<tr><td>${esc(e.title || '—')}</td><td>${esc(fmtDate(e.startAt))}</td><td>${esc(e.status)}</td><td>${e.score === null || e.score === undefined ? '—' : esc(e.score)}</td></tr>`).join('');

    return head(mineMode ? '我的培训' : '培训管理', mineMode ? '部门与公司课程，报名后按时完成' : `${d.dept ? d.dept.name : ''} · 课程、场次与学时`, `
        ${d.canManage ? `<button class="btn primary" data-pact="new-course">${U.icon('plus')}新建课程</button><button class="btn" data-pact="new-session">${U.icon('plus')}新建场次</button>` : ''}
        <button class="btn" data-pact="refresh">${U.icon('refresh')}刷新</button>`)
      + `<div class="ppl-kpis">
        ${kpi('课程', stats.courses || courses.length, '门', '本部门与全公司')}
        ${kpi('场次', stats.sessions || sessions.length, '场', '可报名')}
        ${kpi('完成率', stats.rate || 0, '%', `${stats.completed || 0}/${stats.enrolled || 0} 人次`)}
        ${kpi('累计学时', stats.hours || 0, 'h', '已完成折算')}
      </div>
      <div class="ppl-card"><div class="ppl-card-head"><b>课程</b><span>${esc(d.dept ? d.dept.name : '')}</span></div><div class="ppl-card-body"><div class="tr-grid">${courseCards || '<div class="ppl-empty">暂无课程</div>'}</div></div></div>
      <div class="ppl-card"><div class="ppl-card-head"><b>培训场次</b><span>报名与名单</span></div><div class="ppl-card-body">${sessionRows || '<div class="ppl-empty">暂无场次</div>'}</div></div>
      ${myRows ? `<div class="ppl-card"><div class="ppl-card-head"><b>我的报名</b></div><div class="ppl-card-body"><table class="acc-table"><thead><tr><th>课程</th><th>时间</th><th>状态</th><th>成绩</th></tr></thead><tbody>${myRows}</tbody></table></div></div>` : ''}`;
  }

  function openCourse(id) {
    const d = (S.data.training && S.data.training.courses) || [];
    const course = id ? d.find((x) => Number(x.id) === Number(id)) : null;
    const editing = Boolean(course);
    formModal(editing ? '编辑课程' : '新建课程', editing ? '可补充或替换课程的视频 / 文档链接，便于员工直接学习' : '课程归本部门，员工可在我的培训中报名；可填视频或文档链接', [
      { type: 'text', name: 'title', label: '课程名称', required: true, placeholder: '如：新员工合规必修', value: course ? course.title : '' },
      { type: 'text', name: 'category', label: '分类', placeholder: '通用 / 合规 / 管理', value: course ? course.category : '' },
      { type: 'number', name: 'hours', label: '学时', value: course ? String(course.hours) : '2' },
      { type: 'textarea', name: 'description', label: '课程说明', value: course ? course.description : '' },
      { type: 'file', name: 'videoFile', label: '上传本地视频', accept: 'video/*', hint: '支持 mp4 / webm / mov，最大 500MB；上传后自动填入下方课程链接。也可以直接填写 /uploads/文件名。' },
      { type: 'text', name: 'contentUrl', label: '课程链接（视频 / 文档）', placeholder: 'https://… 或 /uploads/course.mp4', value: course ? course.contentUrl : '' },
    ], editing ? '保存课程' : '创建课程', async (v) => {
      const file = v._files && v._files.videoFile;
      delete v._files;
      delete v.videoFile;
      if (file) {
        U.toast('正在上传视频，请稍候…');
        v.contentUrl = await uploadMedia(file);
      }
      if (!v.contentUrl) throw new Error('请上传本地视频或填写课程链接');
      if (editing) await api(`/api/people/training/courses/${course.id}`, { method: 'PATCH', body: v });
      else await api('/api/people/training/courses', { method: 'POST', body: v });
      U.closeModal();
      U.toast(editing ? '课程已更新' : '课程已创建，员工可点击卡片学习', 'good');
      reload();
    });
  }

  function openSession() {
    const d = S.data.training;
    const courses = (d.courses || []).map((c) => ({ value: c.id, label: c.title }));
    formModal('新建培训场次', '选择课程并安排时间地点', [
      { type: 'select', name: 'courseId', label: '课程', options: courses, required: true },
      { type: 'text', name: 'startAt', label: '开始时间', placeholder: '2026-12-10 14:00', required: true },
      { type: 'text', name: 'endAt', label: '结束时间', placeholder: '2026-12-10 16:00' },
      { type: 'text', name: 'trainer', label: '讲师' },
      { type: 'text', name: 'location', label: '地点' },
      { type: 'number', name: 'capacity', label: '容量', value: '30' },
    ], '创建场次', async (v) => {
      await api('/api/people/training/sessions', { method: 'POST', body: v });
      U.closeModal();
      U.toast('场次已创建', 'good');
      reload();
    });
  }

  function openRoster(id) {
    const d = S.data.training;
    const session = (d.sessions || []).find((x) => Number(x.id) === Number(id));
    if (!session) return;
    const rows = (session.roster || []).map((r) => `<tr>
      <td><b>${esc(r.name)}</b>${r.executive ? ' <span class="pill">经理</span>' : ''}</td>
      <td>${esc(r.deptName || '—')}</td>
      <td>${esc(r.status)}</td>
      <td>${r.score === null || r.score === undefined ? '—' : esc(r.score)}</td>
      <td>${r.status === '已完成' || !r.canComplete ? '' : `<button class="btn" data-pact="complete" data-id="${r.id}" data-name="${esc(r.name)}" data-exec="${r.executive ? '1' : '0'}">完成登记</button>`}</td>
    </tr>`).join('');
    U.openModal({
      title: '培训名单',
      sub: `${session.courseTitle} · ${fmtDate(session.startAt)}`,
      wide: true,
      body: `<table class="acc-table"><thead><tr><th>员工</th><th>部门</th><th>状态</th><th>成绩</th><th></th></tr></thead><tbody>${rows || '<tr><td colspan="5">暂无可登记名单</td></tr>'}</tbody></table>`,
      foot: '<button class="btn" data-close="modal">关闭</button>',
    });
  }

  /* ---------------- performance ---------------- */
  function performanceHTML(s, mineMode) {
    const d = S.data[s.page];
    if (!d) return skeleton(mineMode ? '我的目标' : '目标绩效');
    const goals = d.goals || [];
    const stats = d.stats || {};
    const cycle = d.cycle;

    const goalRows = goals.map((g) => `<div class="pf-goal">
      <div><b>${esc(g.title)}</b><small>${mineMode ? '' : esc(g.employeeName) + ' · '}${esc(g.target || '未填写衡量标准')} · 权重 ${esc(g.weight)}%</small></div>
      <div><div class="pf-bar"><i style="width:${Math.max(0, Math.min(100, Number(g.progress) || 0))}%"></i></div><small>${esc(g.status)}</small></div>
      <div class="pf-num">${esc(g.progress)}%<br><button class="btn" style="margin-top:4px;font-size:10px;padding:2px 6px" data-pact="progress" data-id="${g.id}" data-progress="${g.progress}">更新</button></div>
    </div>`).join('');

    const members = (d.members || []).map((m) => `<div class="pf-member">
      <div class="pf-info"><b>${esc(m.employee.name)}</b><small>${esc(m.employee.position || '')} · ${m.goalCount} 个目标 · 平均 ${m.avgProgress}%</small></div>
      ${m.review ? `<span class="pf-review">${esc(m.review.grade)} · ${esc(m.review.score)} 分</span>` : `<button class="btn" data-pact="review" data-emp="${m.employee.id}" data-name="${esc(m.employee.name)}">提交评价</button>`}
    </div>`).join('');

    const myReview = d.myReview ? `<div class="ppl-card"><div class="ppl-card-head"><b>我的绩效结果</b></div><div class="ppl-card-body">
      <p style="margin:0;font-size:13px">等级 <b>${esc(d.myReview.grade)}</b> · ${esc(d.myReview.score)} 分 · ${esc(d.myReview.comment || '暂无评语')}</p></div></div>` : '';

    return head(mineMode ? '我的目标' : '目标绩效', cycle ? `${cycle.name} · ${cycle.startDate} 至 ${cycle.endDate}` : '按周期管理目标、进度与评价', `
        ${d.canManage ? `<button class="btn primary" data-pact="new-goal">${U.icon('plus')}新建目标</button>` : ''}
        <button class="btn" data-pact="refresh">${U.icon('refresh')}刷新</button>`)
      + `<div class="ppl-kpis">
        ${kpi('目标数', stats.goals || goals.length, '个', cycle ? cycle.name : '')}
        ${kpi('进行中', stats.active || 0, '个', '')}
        ${kpi('平均进度', stats.avgProgress || 0, '%', '进行中目标')}
        ${kpi('已评价', stats.reviewed || 0, '人', d.canManage ? '本部门成员' : '')}
      </div>
      ${myReview}
      <div class="ppl-card"><div class="ppl-card-head"><b>${mineMode ? '我的目标' : '团队目标'}</b><span>权重合计建议 100%</span></div><div class="ppl-card-body">${goalRows || '<div class="ppl-empty">暂无目标</div>'}</div></div>
      ${d.canManage && members ? `<div class="ppl-card"><div class="ppl-card-head"><b>成员评价</b><span>由部门负责人提交</span></div><div class="ppl-card-body">${members}</div></div>` : ''}`;
  }

  function openGoal() {
    const d = S.data.performance;
    const members = (d.members || []).map((m) => ({ value: m.employee.id, label: `${m.employee.name} · ${m.employee.position || ''}` }));
    formModal('新建目标', d.cycle ? d.cycle.name : '当前周期', [
      { type: 'select', name: 'employeeId', label: '员工', options: members, required: true },
      { type: 'text', name: 'title', label: '目标名称', required: true, placeholder: '如：完成招聘系统上线' },
      { type: 'text', name: 'target', label: '衡量标准', placeholder: '如：12 月底前上线并通过验收' },
      { type: 'number', name: 'weight', label: '权重（%）', value: '30' },
    ], '创建目标', async (v) => {
      await api('/api/people/performance/goals', { method: 'POST', body: v });
      U.closeModal();
      U.toast('目标已创建', 'good');
      reload();
    });
  }

  function openProgress(id, progress) {
    formModal('更新目标进度', '填写当前进度与说明', [
      { type: 'number', name: 'progress', label: '进度（%）', value: progress, required: true },
      { type: 'text', name: 'note', label: '进展说明', placeholder: '本周完成了什么' },
    ], '保存进度', async (v) => {
      await api(`/api/people/performance/goals/${id}`, { method: 'PATCH', body: v });
      U.closeModal();
      U.toast('进度已更新', 'good');
      reload();
    });
  }

  function openReview(empId, name) {
    formModal('提交绩效评价', name, [
      { type: 'number', name: 'score', label: '分数（0–100）', value: '85', required: true },
      { type: 'select', name: 'grade', label: '等级', options: ['S', 'A', 'B', 'C', 'D'].map((x) => ({ value: x, label: x })), value: 'A' },
      { type: 'textarea', name: 'comment', label: '评语' },
    ], '提交评价', async (v) => {
      await api('/api/people/performance/reviews', { method: 'POST', body: { employeeId: Number(empId), ...v } });
      U.closeModal();
      U.toast('评价已提交', 'good');
      reload();
    });
  }

  /* ---------------- accounts ---------------- */
  function accountsHTML() {
    const d = S.data.accounts;
    if (!d) return skeleton('账号与身份');
    const list = d.list || d.accounts || [];
    const rows = list.map((u) => `<tr>
      <td><b>${esc(u.name)}</b><br><small class="faint">${esc(u.username)}</small></td>
      <td><span class="acc-role ${esc(u.role)}">${esc(u.roleLabel)}${u.roleDetail ? ' · ' + esc(u.roleDetail) : ''}</span></td>
      <td>${esc(u.deptName || '—')}</td>
      <td>${esc(u.empNo || '—')}</td>
      <td>${esc(u.status === 'active' ? '正常' : u.status)}</td>
      <td>${['ADMIN', 'GM'].includes(u.role) && role() !== 'ADMIN' ? '<span class="muted">—</span>' : `<button class="btn" data-pact="reset-account" data-id="${u.id}" data-name="${esc(u.name)}">重置密码</button>`}</td>
    </tr>`).join('');

    return head('账号与身份', '新建账号时设置部门与身份，登录后自动进入对应工作台', `
        <button class="btn primary" data-pact="new-account">${U.icon('plus')}新建账号</button>
        <button class="btn" data-pact="refresh">${U.icon('refresh')}刷新</button>`)
      + `<div class="ppl-card"><div class="ppl-card-head"><b>全部账号</b><span>${list.length} 个</span></div>
        <div class="ppl-card-body" style="overflow:auto"><table class="acc-table"><thead><tr><th>姓名 / 账号</th><th>身份</th><th>部门</th><th>工号</th><th>状态</th><th></th></tr></thead><tbody>${rows}</tbody></table></div></div>
      <div class="ppl-card"><div class="ppl-card-head"><b>忘记密码</b></div><div class="ppl-card-body">
        <p style="margin:0;font-size:12px;color:#6b7d92">员工在登录页选择「忘记密码」，输入工号与身份证号验证后可自行重设；人事也可在此直接重置密码。</p>
      </div></div>`;
  }

  function openAccount() {
    const d = S.data.accounts;
    const depts = (d.departments || []).map((x) => ({ value: x.id, label: x.name }));
    const types = (d.types || []).map((x) => ({ value: x.key, label: x.label }));
    formModal('新建账号', '人事与财务经理也按「部门经理」创建，系统按所选部门自动分配权限', [
      { type: 'text', name: 'username', label: '登录账号', required: true, placeholder: '如 zhangsan' },
      { type: 'text', name: 'name', label: '姓名', required: true },
      { type: 'text', name: 'password', label: '初始密码', value: 'Admin@123', required: true, hint: '至少 8 位，含字母与数字' },
      { type: 'select', name: 'type', label: '身份', options: types, required: true },
      { type: 'select', name: 'deptId', label: '部门', options: depts, required: true, hint: '人力资源部→人事经理；财务部→财务经理；其他部门→部门经理' },
      { type: 'text', name: 'empNo', label: '工号（可选）', placeholder: '留空自动生成' },
    ], '创建账号', async (v) => {
      await api('/api/admin/accounts', { method: 'POST', body: v });
      U.closeModal();
      U.toast('账号已创建，请把初始密码交给本人', 'good');
      reload();
    });
  }

  function openReset(id, name) {
    formModal('重置密码', `${name} · 无需旧密码`, [
      { type: 'text', name: 'password', label: '新密码', value: 'Admin@123', required: true },
    ], '确认重置', async (v) => {
      await api('/api/admin/accounts/reset', { method: 'POST', body: { userId: Number(id), password: v.password } });
      U.closeModal();
      U.toast('密码已重置', 'good');
    });
  }

  /* ---------------- render & mount ---------------- */
  function renderPage(s) {
    if (S.err[s.page]) {
      return head(TITLES[s.page] || '加载失败', '数据加载失败', '<button class="btn" data-pact="refresh">重试</button>')
        + `<div class="ppl-card"><div class="ppl-empty">${esc(S.err[s.page])}</div></div>`;
    }
    if (s.page === 'schedule') return scheduleHTML(s);
    if (s.page === 'training') return trainingHTML(s, false);
    if (s.page === 'my-training') return trainingHTML(s, true);
    if (s.page === 'performance') return performanceHTML(s, false);
    if (s.page === 'my-performance') return performanceHTML(s, true);
    if (s.page === 'accounts') return accountsHTML();
    return '';
  }

  async function load(page) {
    if (page === 'schedule') {
      S.data.schedule = await api(`/api/people/schedule?month=${encodeURIComponent(S.month)}`);
    } else if (page === 'training' || page === 'my-training') {
      S.data[page] = await api('/api/people/training');
    } else if (page === 'performance' || page === 'my-performance') {
      S.data[page] = await api('/api/people/performance');
    } else if (page === 'accounts') {
      S.data.accounts = await api('/api/people/accounts');
    }
  }

  async function mount(state) {
    const page = state && state.page;
    if (!PAGE_KEYS.includes(page)) return;
    S.page = page;
    if (S.loaded[page] || S.inflight[page]) return;
    S.inflight[page] = true;
    try {
      await load(page);
      S.err[page] = '';
      S.loaded[page] = true;
    } catch (err) {
      S.err[page] = err.message || '加载失败';
      S.loaded[page] = true;
    } finally {
      S.inflight[page] = false;
    }
    if (window.APP && window.APP.state.page === page) window.APP.render();
  }

  function bind() {
    document.addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-pact]');
      if (!btn) return;
      const act = btn.dataset.pact;
      if (!PAGE_KEYS.includes(S.page)) return;

      if (act === 'refresh') return reload();
      if (act === 'play-course') return window.location.assign('/learn?id=' + encodeURIComponent(btn.dataset.id));
      if (act === 'shift') return openShift(btn.dataset.emp, btn.dataset.date, btn.dataset.shift);
      if (act === 'batch-schedule') return openBatch();
      if (act === 'new-course') return openCourse();
      if (act === 'edit-course') return openCourse(btn.dataset.id);
      if (act === 'new-session') return openSession();
      if (act === 'roster') return openRoster(btn.dataset.id);
      if (act === 'new-goal') return openGoal();
      if (act === 'progress') return openProgress(btn.dataset.id, btn.dataset.progress);
      if (act === 'review') return openReview(btn.dataset.emp, btn.dataset.name);
      if (act === 'new-account') return openAccount();
      if (act === 'reset-account') return openReset(btn.dataset.id, btn.dataset.name);
      if (act === 'submit-form') return runSubmit();
      if (act === 'enroll') {
        try {
          const r = await api(`/api/people/training/sessions/${btn.dataset.id}/enroll`, { method: 'POST', body: {} });
          U.toast(r.message || '报名成功', 'good');
          reload();
        } catch (err) { U.toast(err.message || '报名失败', 'bad'); }
        return;
      }
      if (act === 'complete') {
        const executive = btn.dataset.exec === '1';
        formModal('完成登记', `${btn.dataset.name || '员工'} · ${executive ? '经理级培训，需由总经理登记成绩' : '培训成绩可留空'}`, [
          {
            type: 'number',
            name: 'score',
            label: '成绩（0–100）',
            required: executive,
            placeholder: executive ? '总经理登记时必填' : '可留空',
          },
        ], '确认登记', async (v) => {
          try {
            await api(`/api/people/training/enrollments/${btn.dataset.id}/complete`, {
              method: 'PATCH',
              body: { score: v.score === '' || v.score === undefined ? undefined : Number(v.score) },
            });
            U.closeModal();
            U.toast('已登记完成', 'good');
            reload();
          } catch (err) { U.toast(err.message || '登记失败', 'bad'); }
        });
      }
    });

    document.addEventListener('change', (e) => {
      if (e.target && e.target.id === 'sch-month' && S.page === 'schedule') {
        S.month = e.target.value || S.month;
        S.loaded.schedule = false;
        window.APP.render();
      }
    });
  }

  bind();
  const original = window.VIEWS.render;
  window.VIEWS.render = function (state) {
    if (PAGE_KEYS.includes(state.page)) return renderPage(state);
    return original(state);
  };
  window.PEOPLE = { mount, reload, state: S };
})();