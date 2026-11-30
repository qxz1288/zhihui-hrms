/* =============================================================
   智汇人事 · 经理端真实数据适配器
   仅在登录角色为 MANAGER 时启用；覆盖团队请假、团队考勤、
   以及员工列表的数据范围，保留其余页面的内置演示数据。
   ============================================================= */
(function () {
  'use strict';

  var MGR = window.MGR = {
    available: false,
    loading: false,
    overview: null,
    leaves: [],
    records: {},          /* demoEmpId -> { date: record } */
    demoIdOfReal: {},     /* realId -> demoId */
    realIdOfDemo: {},     /* demoId -> realId */
    month: ''
  };

  var DB = null;
  var APP = null;

  function boot() {
    DB = window.DB;
    APP = window.APPST;
  }

  async function api(path, body) {
    var init = { method: body === undefined ? 'GET' : 'POST', credentials: 'same-origin', headers: { Accept: 'application/json' } };
    if (body !== undefined) {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    var res = await fetch(path, init);
    var data = null;
    try { data = await res.json(); } catch (err) { data = null; }
    if (!res.ok) {
      var msg = data && data.error ? data.error.message : '请求失败，请稍后重试';
      var error = new Error(msg);
      error.field = data && data.error ? data.error.field : '';
      error.status = res.status;
      throw error;
    }
    return data;
  }

  function demoIdOf(empNo) {
    var found = DB.employees.find(function (e) { return e.empNo === empNo; });
    return found ? found.id : null;
  }

  function leaveShape(row) {
    var demoId = MGR.demoIdOfReal[row.employeeId];
    return {
      id: row.id,
      realId: row.id,
      empId: demoId || row.employeeId,
      type: row.type,
      start: row.startDate,
      end: row.endDate,
      days: row.days,
      half: !!row.half,
      reason: row.reason,
      status: row.status,
      appliedAt: row.appliedAt,
      canWithdraw: false,
      records: (row.records || []).map(function (r) {
        return { role: r.role, name: r.name, action: r.action, time: r.time, comment: r.comment };
      })
    };
  }

  function statusOf(date, record) {
    if (record) {
      return {
        status: record.status,
        in: record.checkIn || '—',
        out: record.checkOut || '—',
        note: record.note || '',
        lateMin: record.lateMinutes || 0,
        earlyMin: record.earlyMinutes || 0
      };
    }
    if (DB.isWeekend && DB.isWeekend(date)) return { status: '休息', in: '—', out: '—', rest: true };
    if (date > DB.today) return { status: '未到', in: '—', out: '—', future: true };
    if (date === DB.today) return { status: '未到', in: '—', out: '—' };
    return { status: '缺卡', in: '—', out: '—', note: '当日无打卡记录' };
  }

  function install() {
    var originAttendance = DB.attendanceOf;
    var originSummary = DB.attendanceSummary;

    DB.attendanceOf = function (empId, date) {
      if (!MGR.available || !MGR.realIdOfDemo[empId]) return originAttendance(empId, date);
      var rows = MGR.records[empId] || {};
      return statusOf(date, rows[date]);
    };

    DB.attendanceSummary = function (empId, year, month) {
      if (!MGR.available || !MGR.realIdOfDemo[empId]) return originSummary(empId, year, month);
      var days = DB.monthWorkdays ? DB.monthWorkdays(year, month) : [];
      var out = { workdays: 0, normal: 0, late: 0, early: 0, missing: 0, leave: 0, lateMin: 0 };
      days.forEach(function (date) {
        if (date > DB.today) return;
        out.workdays += 1;
        var day = DB.attendanceOf(empId, date);
        if (day.status === '正常') out.normal += 1;
        else if (day.status === '迟到') { out.late += 1; out.lateMin += day.lateMin || 0; }
        else if (day.status === '早退') out.early += 1;
        else if (day.status === '请假') out.leave += 1;
        else if (day.status === '缺卡') out.missing += 1;
      });
      return out;
    };

    DB.leaves = MGR.leaves;
    DB.activeEmployees = function () {
      if (!MGR.available) return DB.employees.filter(function (e) { return e.status !== '已离职'; });
      return MGR.team();
    };
  }

  MGR.team = function () {
    return Object.keys(MGR.realIdOfDemo).map(function (id) { return DB.byId(Number(id)); }).filter(Boolean);
  };

  MGR.decide = async function (realId, action, comment) {
    await api('/api/manager/leaves/' + encodeURIComponent(realId) + '/' + action, { comment: comment || '' });
    await MGR.refresh();
  };

  MGR.refresh = async function () {
    if (!MGR.available) return;
    var overview = await api('/api/manager/overview');
    var leaves = await api('/api/manager/leaves?scope=all');
    MGR.overview = overview;
    MGR.leaves = (leaves.applications || []).map(leaveShape).filter(function (l) { return l.empId; });
    if (window.APPST) window.APPST.includeCost = false;
  };

  MGR.load = async function () {
    boot();
    if (!DB || !APP || APP.role !== 'MANAGER') return;
    MGR.loading = true;
    try {
      var overview = await api('/api/manager/overview');
      var month = overview.month;
      var results = await Promise.all([
        api('/api/manager/leaves?scope=all'),
        api('/api/manager/attendance?month=' + month)
      ]);
      MGR.month = month;
      MGR.overview = overview;
      MGR.demoIdOfReal = {};
      MGR.realIdOfDemo = {};
      overview.members.forEach(function (m) {
        var id = demoIdOf(m.empNo);
        if (!id) return;
        MGR.demoIdOfReal[m.id] = id;
        MGR.realIdOfDemo[id] = m.id;
      });
      MGR.records = {};
      (results[1].records || []).forEach(function (row) {
        var demoId = MGR.demoIdOfReal[row.employeeId];
        if (!demoId) return;
        if (!MGR.records[demoId]) MGR.records[demoId] = {};
        MGR.records[demoId][row.date] = row;
      });
      MGR.leaves = (results[0].applications || []).map(leaveShape).filter(function (l) { return l.empId; });
      MGR.available = true;
      install();
    } catch (err) {
      window.console && console.warn('[manager] 加载失败，回退演示数据：', err.message);
      MGR.available = false;
    } finally {
      MGR.loading = false;
    }
  };

  boot();
})();
