/* =========================================================
   LIVE — 把员工端页面接到真实接口
   规则：只覆盖当前登录员工的数据，其余角色/演示页仍走 data.js
   ========================================================= */
(function () {
  'use strict';

  const $ = (sel, root = document) => (root || document).querySelector(sel);

  class LiveError extends Error {
    constructor(message, field, code, status) {
      super(message);
      this.name = 'LiveError';
      this.field = field || '';
      this.code = code || '';
      this.status = status || 0;
    }
  }

  async function api(path, body, method) {
    let res;
    try {
      res = await fetch(path, {
        method: method || (body === undefined ? 'GET' : 'POST'),
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body)
      });
    } catch (err) {
      throw new LiveError('网络连接失败，请稍后重试');
    }
    let data = {};
    try { data = await res.json(); } catch (err) { /* 空响应 */ }
    if (!res.ok) {
      const e = data.error || {};
      if (res.status === 401) {
        location.replace('/login?next=' + encodeURIComponent('/app'));
        throw new LiveError('登录已失效，请重新登录');
      }
      throw new LiveError(e.message || '请求失败，请稍后重试', e.field, e.code, res.status);
    }
    return data;
  }

  const pad = (n) => String(n).padStart(2, '0');
  const pad3 = (n) => (n < 10 ? '0' : '') + n;

  function parseDate(value) {
    const [y, m, d] = value.split('-').map(Number);
    return new Date(y, m - 1, d);
  }
  function iso(date) {
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  }
  function addDays(dateStr, n) {
    const date = parseDate(dateStr);
    date.setDate(date.getDate() + n);
    return iso(date);
  }
  function isWeekend(dateStr) {
    const day = parseDate(dateStr).getDay();
    return day === 0 || day === 6;
  }
  function cnDate(dateStr) {
    const date = parseDate(dateStr);
    const week = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][date.getDay()];
    return `${date.getFullYear()} 年 ${date.getMonth() + 1} 月 ${date.getDate()} 日 ${week}`;
  }
  function monthRange(month) {
    const [y, m] = month.split('-').map(Number);
    const last = new Date(y, m, 0).getDate();
    const days = [];
    for (let d = 1; d <= last; d++) days.push(`${y}-${pad(m)}-${pad(d)}`);
    return days;
  }
  function relTime(isoStr) {
    if (!isoStr) return '';
    const t = new Date(isoStr).getTime();
    if (!t) return '';
    const diff = Date.now() - t;
    if (diff < 0) return '刚刚';
    const min = Math.floor(diff / 60000);
    if (min < 1) return '刚刚';
    if (min < 60) return `${min} 分钟前`;
    const hour = Math.floor(min / 60);
    if (hour < 24) return `${hour} 小时前`;
    const day = Math.floor(hour / 24);
    if (day < 7) return `${day} 天前`;
    const date = new Date(t);
    return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }
  function clock(value) {
    if (!value) return '—';
    return String(value).slice(0, 5);
  }

  const ICONS = {
    leave: 'calendar', salary: 'yuan', attendance: 'alert', account: 'user', system: 'bell', approval: 'file'
  };

  const LIVE = {
    ready: false,
    available: false,
    employee: null,
    myId: null,
    today: null,
    month: null,
    attendance: null,
    leaves: [],
    balances: {},
    salaries: [],
    paid: {},
    notifications: [],
    unread: 0,
    methods: {}
  };

  /* ---------------- 基础查询 ---------------- */
  LIVE.recordFor = function (date) {
    const att = LIVE.attendance;
    if (!att) return null;
    const rec = att.records.find((r) => r.date === date);
    if (rec) return rec;
    return null;
  };

  LIVE.leaveOn = function (date) {
    return LIVE.leaves.find((l) => l.status === '已通过' && l.startDate <= date && l.endDate >= date);
  };

  LIVE.dayStatus = function (date) {
    if (date > LIVE.today) return { status: '未到', in: '—', out: '—', future: true };
    const rec = LIVE.recordFor(date);
    if (rec) {
      return {
        status: rec.status,
        in: clock(rec.checkIn),
        out: clock(rec.checkOut),
        lateMin: rec.lateMinutes,
        earlyMin: rec.earlyMinutes,
        note: rec.note || '',
        inPlace: rec.inPlace || '',
        outPlace: rec.outPlace || '',
        inLat: rec.inLat,
        inLng: rec.inLng,
        outLat: rec.outLat,
        outLng: rec.outLng,
        leaveType: rec.status === '请假' ? 'annual' : ''
      };
    }
    const leave = LIVE.leaveOn(date);
    if (leave) return { status: '请假', in: '—', out: '—', note: `${leave.typeLabel} ${leave.days} 天`, leaveType: leave.type };
    if (isWeekend(date)) return { status: '休息', in: '—', out: '—', rest: true };
    if (date === LIVE.today) return { status: '未打卡', in: '—', out: '—' };
    return { status: '缺卡', in: '—', out: '—', note: '未查询到打卡记录' };
  };

  LIVE.monthDays = function (year, month) {
    return monthRange(`${year}-${pad(month)}`).filter((d) => !isWeekend(d));
  };

  LIVE.summary = function (year, month) {
    const days = LIVE.monthDays(year, month).filter((d) => d <= LIVE.today);
    const sum = { workdays: days.length, normal: 0, late: 0, early: 0, missing: 0, leave: 0, lateMin: 0 };
    days.forEach((d) => {
      const rec = LIVE.recordFor(d);
      if (rec) {
        if (rec.status === '正常') sum.normal++;
        else if (rec.status === '迟到') { sum.late++; sum.lateMin += rec.lateMinutes || 0; }
        else if (rec.status === '早退') sum.early++;
        else if (rec.status === '缺卡') sum.missing++;
        return;
      }
      if (LIVE.leaveOn(d)) sum.leave++;
      else if (d !== LIVE.today) sum.missing++;
    });
    return sum;
  };

  LIVE.leaveShape = function (l) {
    return {
      id: l.id,
      empId: LIVE.myId,
      name: LIVE.employee ? LIVE.employee.name : '',
      type: l.type,
      typeLabel: l.typeLabel,
      start: l.startDate.slice(5),
      end: l.endDate.slice(5),
      startDate: l.startDate,
      endDate: l.endDate,
      days: l.days,
      half: l.half,
      reason: l.reason,
      status: l.status,
      appliedAt: l.appliedAt ? l.appliedAt.slice(0, 16).replace('T', ' ') : '',
      canWithdraw: l.canWithdraw,
      records: (l.records || []).map((r) => ({
        role: r.role,
        name: r.name,
        action: r.action,
        time: r.time ? String(r.time).slice(0, 16).replace('T', ' ') : '',
        comment: r.comment || ''
      }))
    };
  };

  LIVE.balanceShape = function () {
    const out = {};
    ['annual', 'personal', 'sick', 'comp', 'marriage'].forEach((type) => {
      const row = (LIVE.balances || []).find((b) => b.type === type);
      out[type] = row
        ? { total: row.total, used: row.used }
        : { total: 0, used: 0 };
    });
    return out;
  };

  LIVE.salaryShape = function (month) {
    const detail = LIVE.paid[month];
    if (!detail) {
      const row = LIVE.salaries.find((s) => s.month === month);
      if (row) return { empId: LIVE.myId, month, gross: row.gross, net: row.net, social: 0, fund: 0, tax: 0, status: row.status, base: 0, post: 0, perf: 0, allowance: 0 };
      // 未核算月份：按档案标准薪资给一个占位，避免页面聚合时空指针
      const emp = window.DB.byId(LIVE.myId);
      const salary = (emp && emp.salary) || { base: 0, post: 0, allowance: 0 };
      const gross = salary.base + salary.post;
      return {
        empId: LIVE.myId, month, base: salary.base, post: salary.post, perf: Math.round(salary.base * 0.15),
        allowance: salary.allowance || 0, gross, social: 0, fund: 0, tax: 0, net: gross, status: '待核算',
      };
    }
    const pick = (label) => {
      const item = (detail.items || []).find((i) => i.label === label);
      return item ? Math.max(0, item.amount) : 0;
    };
    return {
      empId: LIVE.myId,
      month: detail.month,
      base: pick('基本工资'),
      post: pick('岗位工资'),
      perf: pick('绩效工资'),
      allowance: pick('补贴'),
      gross: detail.gross,
      social: detail.social,
      fund: detail.fund,
      tax: detail.tax,
      net: detail.net,
      status: detail.status,
      paidAt: detail.paidAt
    };
  };

  /* ---------------- 数据覆盖 ---------------- */
  function install() {
    const db = window.DB;
    if (!db) return;
    const demoId = LIVE.myId;
    const origin = {
      attendanceOf: db.attendanceOf,
      monthAttendance: db.monthAttendance,
      attendanceSummary: db.attendanceSummary,
      salaryOf: db.salaryOf,
      balanceOf: db.balanceOf,
      leaves: db.leaves,
      notifications: db.notifications,
      salaryMonths: db.salaryMonths
    };
    LIVE.methods.origin = origin;

    db.today = LIVE.today;
    db.todayLabel = cnDate(LIVE.today);
    db.salaryMonths = LIVE.salaries.filter((s) => s.status === '已发放').map((s) => s.month);

    const emp = db.byId(demoId);
    if (emp && LIVE.employee) {
      const e = LIVE.employee;
      emp.name = e.name;
      emp.empNo = e.empNo;
      emp.dept = e.deptName;
      emp.position = e.position;
      emp.level = e.level;
      emp.status = e.status;
      emp.hireDate = e.hireDate;
      if (typeof e.phone === 'string') emp.phone = e.phone;
      if (typeof e.email === 'string') emp.email = e.email;
      if (e.address) emp.address = e.address;
      if (e.emergency && (e.emergency.name || e.emergency.phone)) {
        emp.emergency = { name: e.emergency.name || '', rel: e.emergency.rel || '', phone: e.emergency.phone || '' };
      }
      emp.initial = e.name.slice(0, 1);
      if (e.managerName) {
        const mgr = db.employees.find((x) => x.name === e.managerName);
        if (mgr) emp.managerId = mgr.id;
      }
    }

    db.attendanceOf = function (empId, date) {
      if (empId !== demoId) return origin.attendanceOf(empId, date);
      return LIVE.dayStatus(date);
    };
    db.monthAttendance = function (empId, year, month) {
      if (empId !== demoId) return origin.monthAttendance(empId, year, month);
      return LIVE.monthDays(year, month).map((d) => ({ date: d, ...LIVE.dayStatus(d) }));
    };
    db.attendanceSummary = function (empId, year, month) {
      if (empId !== demoId) return origin.attendanceSummary(empId, year, month);
      return LIVE.summary(year, month);
    };
    db.salaryOf = function (empId, month) {
      if (empId !== demoId) return origin.salaryOf(empId, month);
      return LIVE.salaryShape(month);
    };
    db.balanceOf = function (empId) {
      if (empId !== demoId) return origin.balanceOf(empId);
      return LIVE.balanceShape();
    };
    db.notifications = LIVE.notifications.map((n) => ({
      id: n.id,
      type: n.type,
      icon: ICONS[n.type] || 'bell',
      title: n.title,
      desc: n.body,
      time: relTime(n.createdAt),
      page: n.link || '',
      read: n.read
    }));

    const app = window.APPST;
    const leavesMine = LIVE.leaves.map(LIVE.leaveShape);
    db.leaves = leavesMine.concat(
      origin.leaves.filter((l) => l.empId !== demoId && (app ? l.status !== '已撤回' : true))
    );
    LIVE.ready = true;
  }

  /* ---------------- 重新拉取 ---------------- */
  LIVE.reloadAttendance = async function (month) {
    const res = await api('/api/employee/attendance' + (month ? `?month=${month}` : ''));
    LIVE.attendance = res;
    if (!LIVE.today) LIVE.today = res.today;
  };

  LIVE.reloadLeaves = async function () {
    const res = await api('/api/employee/leaves');
    LIVE.leaves = res.applications;
    LIVE.balances = res.balances;
  };

  LIVE.reloadNotifications = async function () {
    const res = await api('/api/notifications');
    LIVE.notifications = res.notifications;
    LIVE.unread = res.unread;
    if (window.DB) {
      window.DB.notifications = LIVE.notifications.map((n) => ({
        id: n.id, type: n.type, icon: ICONS[n.type] || 'bell', title: n.title,
        desc: n.body, time: relTime(n.createdAt), page: n.link || '', read: n.read
      }));
    }
    return res;
  };

  LIVE.load = async function () {
    try {
      const me = await api('/api/employee/me');
      LIVE.employee = me.employee;
      LIVE.today = me.employee.today;
      const state = window.APPST;
      LIVE.myId = (window.DB && state && window.DB.users[state.role] && window.DB.users[state.role].empId) || LIVE.employee.id;
      const list = await api('/api/employee/salaries');
      LIVE.salaries = list.salaries || [];
      const paid = LIVE.salaries.filter((s) => s.status === '已发放');
      LIVE.paid = {};
      await Promise.all(paid.map(async (row) => {
        try {
          const detail = await api('/api/employee/salaries/' + row.month);
          LIVE.paid[row.month] = detail.payslip;
        } catch (err) {
          if (!(err instanceof LiveError)) throw err;
        }
      }));
      await Promise.all([LIVE.reloadAttendance(), LIVE.reloadLeaves(), LIVE.reloadNotifications()]);
      install();
      LIVE.available = true;
      return LIVE;
    } catch (err) {
      if (err instanceof LiveError && err.status === 401) throw err;
      LIVE.available = false;
      return LIVE;
    }
  };

  /* ---------------- 写操作 ---------------- */
  LIVE.punch = async function (direction, location) {
    const res = await api('/api/employee/attendance/punch', { direction, location });
    await LIVE.reloadAttendance();
    if (window.DB) {
      const db = window.DB;
      if (db.today !== LIVE.today) db.today = LIVE.today;
    }
    return res;
  };

  LIVE.applyLeave = async function (payload) {
    const res = await api('/api/employee/leaves', payload);
    await Promise.all([LIVE.reloadLeaves(), LIVE.reloadAttendance(), LIVE.reloadNotifications()]);
    if (window.DB) {
      const app = window.APPST;
      const demoId = LIVE.myId;
      const origin = LIVE.methods.origin;
      window.DB.leaves = LIVE.leaves.map(LIVE.leaveShape)
        .concat(origin.leaves.filter((l) => l.empId !== demoId && (!app || l.status !== '已撤回')));
    }
    return res.application;
  };

  LIVE.withdrawLeave = async function (id) {
    const res = await api(`/api/employee/leaves/${id}/withdraw`, {});
    await Promise.all([LIVE.reloadLeaves(), LIVE.reloadNotifications()]);
    if (window.DB && LIVE.methods.origin) {
      window.DB.leaves = LIVE.leaves.map(LIVE.leaveShape)
        .concat(LIVE.methods.origin.leaves.filter((l) => l.empId !== LIVE.myId));
    }
    return res;
  };

  LIVE.appeal = async function (date, reason) {
    const res = await api('/api/employee/attendance/appeals', { date, reason });
    await Promise.all([LIVE.reloadAttendance(), LIVE.reloadNotifications()]);
    return res;
  };

  LIVE.readNotification = async function (id) {
    const res = await api(`/api/notifications/${id}/read`, {});
    await LIVE.reloadNotifications();
    return res;
  };

  LIVE.readAllNotifications = async function () {
    const res = await api('/api/notifications/read-all', {});
    await LIVE.reloadNotifications();
    return res;
  };

  LIVE.changePassword = function (currentPassword, newPassword) {
    return api('/api/auth/password', { currentPassword, newPassword });
  };

  LIVE.updateProfile = async function (payload) {
    const res = await api('/api/employee/me', payload, 'PATCH');
    LIVE.employee = res.employee;
    install();
    return res.employee;
  };

  LIVE.refreshBadge = function () {
    const bell = $('#btn-bell');
    if (!bell) return;
    const dot = bell.querySelector('.dot-mark');
    if (dot) dot.style.display = LIVE.unread > 0 ? '' : 'none';
  };

  LIVE.relTime = relTime;
  LIVE.cnDate = cnDate;
  LIVE.addDays = addDays;
  LIVE.LiveError = LiveError;

  window.LIVE = LIVE;
})();
