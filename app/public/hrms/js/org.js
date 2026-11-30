'use strict';

/* 组织架构数据：
   - /api/org 所有登录用户可读，用于组织图与成员
   - /api/hr/org 仅人事/运维，含部门、岗位的完整管理数据
   人事/运维打开组织页时用管理数据覆盖部门树，其他角色保持只读。 */
(function () {
  async function api(path) {
    const res = await fetch(path, { credentials: 'same-origin', headers: { Accept: 'application/json' } });
    if (res.status === 401) {
      location.replace('/login?next=%2Fapp');
      throw new Error('登录已过期');
    }
    const data = await res.json().catch(() => null);
    if (!res.ok || !data || data.ok === false) {
      throw new Error((data && data.error && data.error.message) || '请求失败');
    }
    return data;
  }

  class OrgError extends Error {
    constructor(message, field, status) {
      super(message);
      this.name = 'OrgError';
      this.field = field || '';
      this.status = status || 0;
    }
  }

  async function send(path, method, body) {
    const res = await fetch(path, {
      method,
      credentials: 'same-origin',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (res.status === 401) {
      location.replace('/login?next=%2Fapp');
      throw new OrgError('登录已过期');
    }
    const data = await res.json().catch(() => null);
    if (!res.ok || !data || data.ok === false) {
      const error = (data && data.error) || {};
      throw new OrgError(error.message || '操作失败', error.field, res.status);
    }
    return data;
  }

  const ORG = {
    available: false,
    adminLoaded: false,
    depts: [],
    tree: [],
    members: [],
    positions: [],
    total: 0,
  };

  ORG.load = async function () {
    try {
      const data = await api('/api/org');
      ORG.members = data.members || [];
      if (!ORG.adminLoaded) {
        ORG.depts = data.depts || [];
        ORG.total = data.total || 0;
        ORG.available = ORG.depts.length > 0;
      }
    } catch (err) {
      if (!ORG.adminLoaded) {
        ORG.available = false;
        if (window.console && console.warn) console.warn('[org] 组织数据加载失败：', err.message);
      }
    }
    return ORG.available;
  };

  ORG.loadAdmin = async function () {
    try {
      const data = await api('/api/hr/org');
      ORG.adminLoaded = true;
      ORG.depts = (data.departments || []).map((d) => ({
        ...d,
        id: Number(d.id),
        parentId: Number(d.parentId),
        managerId: d.managerId == null ? null : Number(d.managerId),
      }));
      ORG.tree = data.tree || [];
      ORG.positions = data.positions || [];
      ORG.total = (data.totals && data.totals.headcount) || 0;
      ORG.available = ORG.depts.length > 0;
    } catch (err) {
      ORG.adminLoaded = false;
    }
    return ORG.adminLoaded;
  };

  ORG.refresh = async function () {
    await Promise.all([ORG.load(), ORG.adminLoaded ? ORG.loadAdmin() : Promise.resolve(false)]);
  };

  ORG.childrenOf = (id) => ORG.depts.filter((d) => d.parentId === id);
  ORG.membersOf = (id) => ORG.members.filter((m) => m.deptId === id);
  ORG.dept = (id) => ORG.depts.find((d) => d.id === id) || ORG.depts[0] || null;
  ORG.positionsOf = (deptId) => ORG.positions.filter((p) => p.deptId === deptId);
  ORG.demoIdOf = function (empNo) {
    const e = window.DB && DB.byNo ? DB.byNo(empNo) : null;
    return e ? e.id : null;
  };

  function deptPayload(form) {
    return {
      name: form.querySelector('[name="name"]').value.trim(),
      parentId: form.querySelector('[name="parentId"]').value,
      managerId: form.querySelector('[name="managerId"]').value || null,
      sort: form.querySelector('[name="sort"]').value || 99,
    };
  }

  ORG.createDept = (form) => send('/api/hr/org/departments', 'POST', deptPayload(form));
  ORG.updateDept = (id, form) => send('/api/hr/org/departments/' + id, 'PATCH', deptPayload(form));
  ORG.deleteDept = (id) => send('/api/hr/org/departments/' + id, 'DELETE');

  ORG.createPosition = (form) => send('/api/hr/org/positions', 'POST', {
    name: form.querySelector('[name="name"]').value.trim(),
    deptId: form.querySelector('[name="deptId"]').value,
    level: form.querySelector('[name="level"]').value.trim(),
    sort: form.querySelector('[name="sort"]').value || 99,
  });
  ORG.updatePosition = (id, form) => send('/api/hr/org/positions/' + id, 'PATCH', {
    name: form.querySelector('[name="name"]').value.trim(),
    deptId: form.querySelector('[name="deptId"]').value,
    level: form.querySelector('[name="level"]').value.trim(),
    sort: form.querySelector('[name="sort"]').value || 99,
  });
  ORG.deletePosition = (id) => send('/api/hr/org/positions/' + id, 'DELETE');

  window.ORG = ORG;
  window.OrgError = OrgError;
})();
