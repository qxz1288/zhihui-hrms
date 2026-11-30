/* =========================================================
   ui.js — 渲染工具、纯 SVG 图表、浮层
   ========================================================= */
(function () {
  'use strict';

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const icon = (n, cls) => `<svg class="i ${cls || ''}" aria-hidden="true"><use href="#i-${n}"/></svg>`;
  const av = (e, size) => `<span class="avatar ${size || ''}" style="--av:${e.avatarBg};--av-fg:${e.avatar}">${e.initial}</span>`;
  const initials = (name) => (name || '').slice(0, 1);

  const TONES = {
    '在职': 'ok', '试用': 'info', '待离职': 'warn', '离职': '',
    '正常': 'ok', '迟到': 'warn', '早退': 'warn', '缺卡': 'bad', '请假': 'info', '休息': '', '旷工': 'bad', '未到': '',
    '已通过': 'ok', '待HR': 'warn', '待部门经理': 'warn', '已驳回': 'bad', '已撤销': '',
    '已发放': 'ok', '核算中': 'warn', '待核算': 'info',
    '启用': 'ok', '停用': ''
  };
  const pill = (text, tone) => `<span class="pill ${tone != null ? tone : TONES[text] || ''}">${esc(text)}</span>`;

  const fmt = {
    date(s) { if (!s || s === '—') return '—'; const [y, m, d] = s.split('-'); return `${Number(m)}月${Number(d)}日`; },
    dateFull(s) { if (!s) return '—'; const [y, m, d] = s.split('-'); return `${y}-${m}-${d}`; },
    money(n) { return '¥' + Number(n || 0).toLocaleString('zh-CN'); },
    num(n) { return Number(n || 0).toLocaleString('zh-CN'); },
    pct(n, d) { return (n).toFixed(d == null ? 1 : d) + '%'; }
  };

  /* ---------------- sparkline ---------------- */
  function spark(values, color, w, h) {
    w = w || 92; h = h || 26;
    const min = Math.min(...values), max = Math.max(...values);
    const span = max - min || 1;
    const pts = values.map((v, i) => {
      const x = (i / (values.length - 1)) * (w - 4) + 2;
      const y = h - 3 - ((v - min) / span) * (h - 8);
      return [x, y];
    });
    const d = pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' ');
    const area = d + ` L${w - 2} ${h} L2 ${h} Z`;
    const id = 'sg' + Math.random().toString(36).slice(2, 7);
    return `<svg class="spark" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" aria-hidden="true">
      <defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="${color}" stop-opacity=".18"/><stop offset="1" stop-color="${color}" stop-opacity="0"/>
      </linearGradient></defs>
      <path d="${area}" fill="url(#${id})"/>
      <path d="${d}" fill="none" stroke="${color}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
      <circle cx="${pts[pts.length - 1][0]}" cy="${pts[pts.length - 1][1]}" r="2" fill="${color}"/>
    </svg>`;
  }

  /* ---------------- line chart ---------------- */
  function lineChart(o) {
    const W = 760, H = 230;
    const pad = { l: 40, r: 16, t: 16, b: 28 };
    const labels = o.labels || [];
    const series = o.series || [];
    const all = series.flatMap((s) => s.values);
    const min = o.yMin != null ? o.yMin : Math.min(...all) * 0.96;
    const max = o.yMax != null ? o.yMax : Math.max(...all) * 1.04;
    const span = max - min || 1;
    const iw = W - pad.l - pad.r, ih = H - pad.t - pad.b;
    const px = (i) => pad.l + (labels.length === 1 ? iw / 2 : (i / (labels.length - 1)) * iw);
    const py = (v) => pad.t + ih - ((v - min) / span) * ih;

    let grid = '';
    for (let i = 0; i <= 4; i++) {
      const y = pad.t + (ih / 4) * i;
      const v = max - ((max - min) / 4) * i;
      grid += `<line x1="${pad.l}" y1="${y}" x2="${W - pad.r}" y2="${y}" stroke="var(--line)" stroke-width="1" ${i === 4 ? '' : 'stroke-dasharray="3 4"'}/>
        <text x="${pad.l - 9}" y="${y + 3.5}" text-anchor="end" font-size="9.5" fill="var(--ghost)">${Math.round(v)}${o.suffix || ''}</text>`;
    }

    const step = Math.ceil(labels.length / 7);
    const xlab = labels.map((l, i) => (i % step === 0 || i === labels.length - 1)
      ? `<text x="${px(i)}" y="${H - 8}" text-anchor="middle" font-size="9.5" fill="var(--ghost)">${esc(l)}</text>` : '').join('');

    const paths = series.map((s, si) => {
      const d = s.values.map((v, i) => (i ? 'L' : 'M') + px(i).toFixed(1) + ' ' + py(v).toFixed(1)).join(' ');
      const id = 'lc' + Math.random().toString(36).slice(2, 7);
      const area = s.area ? `<defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stop-color="${s.color}" stop-opacity=".16"/><stop offset="1" stop-color="${s.color}" stop-opacity="0"/>
        </linearGradient></defs>
        <path d="${d} L${px(labels.length - 1)} ${pad.t + ih} L${px(0)} ${pad.t + ih} Z" fill="url(#${id})"/>` : '';
      const dots = s.values.map((v, i) => (i === s.values.length - 1
        ? `<circle cx="${px(i)}" cy="${py(v)}" r="3.2" fill="#fff" stroke="${s.color}" stroke-width="2"/>`
        : (o.showDots ? `<circle cx="${px(i)}" cy="${py(v)}" r="2.4" fill="#fff" stroke="${s.color}" stroke-width="1.6"/>` : ''))).join('');
      return area + `<path d="${d}" fill="none" stroke="${s.color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" ${s.dash ? 'stroke-dasharray="4 4"' : ''}/>` + dots;
    }).join('');

    return `<div class="chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(o.label || '趋势图')}">
      ${grid}${xlab}${paths}
    </svg></div>`;
  }

  /* ---------------- donut ---------------- */
  function donut(segments, o) {
    o = o || {};
    const total = segments.reduce((a, s) => a + s.value, 0) || 1;
    const R = 52, C = 2 * Math.PI * R;
    let offset = 0;
    const arcs = segments.map((s) => {
      const len = (s.value / total) * C;
      const el = `<circle cx="70" cy="70" r="${R}" fill="none" stroke="${s.color}" stroke-width="${o.thick || 14}"
        stroke-dasharray="${Math.max(len - 2.5, 0)} ${C - Math.max(len - 2.5, 0)}"
        stroke-dashoffset="${-offset}" stroke-linecap="butt" transform="rotate(-90 70 70)"/>`;
      offset += len;
      return el;
    }).join('');
    return `<div class="donut">
      <svg viewBox="0 0 140 140" width="140" height="140" role="img" aria-label="${esc(o.label || '占比图')}">
        <circle cx="70" cy="70" r="${R}" fill="none" stroke="var(--paper-2)" stroke-width="${o.thick || 14}"/>
        ${arcs}
        <text x="70" y="66" text-anchor="middle" font-size="21" font-family="Georgia, serif" fill="var(--text)">${total}</text>
        <text x="70" y="84" text-anchor="middle" font-size="9.5" fill="var(--faint)">${esc(o.centerLabel || '合计')}</text>
      </svg>
    </div>`;
  }

  function legend(items) {
    return `<div class="legend">${items.map((s) => `<span><i style="background:${s.color}"></i>${esc(s.name)}<b>${s.value}</b></span>`).join('')}</div>`;
  }

  /* ---------------- bar rows ---------------- */
  function barRows(items, o) {
    o = o || {};
    const max = o.max || Math.max(...items.map((i) => i.value)) || 1;
    return `<div class="bars">${items.map((it) => `<div class="bar-row">
      <span class="bar-label" title="${esc(it.label)}">${esc(it.label)}</span>
      <div class="bar-track"><div class="bar-fill" style="width:${((it.value / max) * 100).toFixed(1)}%;background:${it.color || 'var(--accent)'}"></div></div>
      <span class="bar-val num">${it.value}${o.suffix || ''}</span>
    </div>`).join('')}</div>`;
  }

  /* ---------------- overlays ---------------- */
  const $ = (s, r) => (r || document).querySelector(s);

  function toast(msg, type) {
    const box = $('#toasts');
    if (!box) return;
    const el = document.createElement('div');
    el.className = 'toast' + (type === 'bad' ? ' bad' : '');
    el.innerHTML = `${icon(type === 'bad' ? 'alert' : type === 'info' ? 'bell' : 'check')}<span>${esc(msg)}</span>`;
    box.appendChild(el);
    setTimeout(() => { el.classList.add('is-out'); setTimeout(() => el.remove(), 220); }, 2800);
  }

  function openModal(opt) {
    closePop();
    const root = $('#modal-root');
    root.innerHTML = `<div class="modal-scrim" data-close="modal"></div>
      <div class="modal ${opt.wide ? 'is-wide' : ''}" role="dialog" aria-modal="true" aria-label="${esc(opt.title)}">
        <div class="modal-head">
          <div><h3>${esc(opt.title)}</h3>${opt.sub ? `<p>${esc(opt.sub)}</p>` : ''}</div>
          <button class="icon-btn" data-close="modal" aria-label="关闭">${icon('x')}</button>
        </div>
        <div class="modal-body">${opt.body || ''}</div>
        ${opt.foot ? `<div class="modal-foot">${opt.foot}</div>` : ''}
      </div>`;
    root.classList.add('is-on');
    if (opt.onMount) opt.onMount(root);
    return root;
  }
  function closeModal() {
    const root = $('#modal-root');
    root.classList.remove('is-on');
    setTimeout(() => { if (!root.classList.contains('is-on')) root.innerHTML = ''; }, 200);
  }

  function openDrawer(opt) {
    closePop();
    const d = $('#drawer');
    d.innerHTML = `<div class="drawer-head">
        <div><p class="eyebrow">${esc(opt.eyebrow || '员工档案')}</p><div class="card-title">${esc(opt.title)}</div>
        ${opt.sub ? `<div class="card-sub">${opt.sub}</div>` : ''}</div>
        <div class="drawer-head-actions">
          ${opt.actions || ''}
          <button class="icon-btn" data-close="drawer" aria-label="关闭">${icon('x')}</button>
        </div>
      </div>
      <div class="drawer-body">${opt.body || ''}</div>
      ${opt.foot ? `<div class="drawer-foot">${opt.foot}</div>` : ''}`;
    d.classList.add('is-open');
    d.setAttribute('aria-hidden', 'false');
    const scrim = $('#scrim');
    scrim.classList.add('is-on', 'is-dim');
    scrim.dataset.target = 'drawer';
    if (opt.onMount) opt.onMount(d);
  }
  function closeDrawer() {
    const d = $('#drawer');
    d.classList.remove('is-open');
    d.setAttribute('aria-hidden', 'true');
    const scrim = $('#scrim');
    if (!document.querySelector('.ai-panel.is-open')) scrim.classList.remove('is-on', 'is-dim');
    setTimeout(() => { if (!d.classList.contains('is-open')) d.innerHTML = ''; }, 320);
  }

  /* ---------------- popover ---------------- */
  let popEl = null;
  function closePop() { if (popEl) { popEl.remove(); popEl = null; } }
  function popover(anchor, html, opt) {
    closePop();
    const rect = anchor.getBoundingClientRect();
    const el = document.createElement('div');
    el.className = 'pop-menu';
    el.innerHTML = html;
    document.body.appendChild(el);
    const w = el.offsetWidth;
    let left = (opt && opt.align === 'left') ? rect.left : rect.right - w;
    left = Math.max(10, Math.min(left, window.innerWidth - w - 10));
    let top = rect.bottom + 8;
    if (top + el.offsetHeight > window.innerHeight - 10) top = Math.max(10, rect.top - el.offsetHeight - 8);
    el.style.left = left + 'px';
    el.style.top = top + 'px';
    popEl = el;
    setTimeout(() => {
      document.addEventListener('click', onDocClick, true);
      document.addEventListener('keydown', onDocKey);
    }, 0);
    function onDocClick(e) {
      if (popEl && !popEl.contains(e.target) && !anchor.contains(e.target)) { closePop(); cleanup(); }
    }
    function onDocKey(e) { if (e.key === 'Escape') { closePop(); cleanup(); } }
    function cleanup() {
      document.removeEventListener('click', onDocClick, true);
      document.removeEventListener('keydown', onDocKey);
    }
    return el;
  }

  function debounce(fn, ms) {
    let t;
    return function () { clearTimeout(t); const a = arguments; t = setTimeout(() => fn.apply(null, a), ms || 220); };
  }

  /* ---------------- table helpers ---------------- */
  function empty(text, sub) {
    return `<div class="empty">${icon('file')}<p>${esc(text)}</p>${sub ? `<p class="faint" style="font-size:12px;margin-top:4px">${esc(sub)}</p>` : ''}</div>`;
  }

  /* ---------------- column chart（分组柱 + 折线，支持负值） ---------------- */
  function columnChart(o) {
    o = o || {};
    const W = 760, H = o.height || 262;
    const pad = { l: 54, r: 16, t: 18, b: 34 };
    const labels = o.labels || [];
    const series = o.series || [];
    const line = o.line || null;
    const fmtTick = o.tickFormat || ((v) => Math.round(v));
    const vals = series.flatMap((s) => s.values).concat(line ? line.values : []).filter((v) => Number.isFinite(v));
    let max = Math.max(0, ...vals);
    let min = Math.min(0, ...vals);
    if (max === min) max = min + 1;
    const padTop = (max - min) * 0.08;
    max += padTop;
    if (min < 0) min -= padTop;
    const span = max - min || 1;
    const iw = W - pad.l - pad.r, ih = H - pad.t - pad.b;
    const y = (v) => pad.t + ih - ((v - min) / span) * ih;
    const band = iw / Math.max(1, labels.length);
    const groupW = Math.max(6, band * 0.62);
    const gap = series.length > 1 ? 3 : 0;
    const barW = Math.max(2.5, (groupW - gap * (series.length - 1)) / Math.max(1, series.length));

    let grid = '';
    for (let i = 0; i <= 4; i += 1) {
      const v = max - ((max - min) / 4) * i;
      const gy = y(v);
      grid += `<line x1="${pad.l}" y1="${gy.toFixed(1)}" x2="${W - pad.r}" y2="${gy.toFixed(1)}" stroke="var(--line)" stroke-width="1" ${Math.abs(v) < 0.001 ? '' : 'stroke-dasharray="3 4"'}/>`
        + `<text x="${pad.l - 9}" y="${(gy + 3.5).toFixed(1)}" text-anchor="end" font-size="9.5" fill="var(--ghost)">${esc(fmtTick(v))}</text>`;
    }
    if (min < 0) {
      grid += `<line x1="${pad.l}" y1="${y(0).toFixed(1)}" x2="${W - pad.r}" y2="${y(0).toFixed(1)}" stroke="var(--line-2)" stroke-width="1.2"/>`;
    }

    const bars = labels.map((label, i) => {
      const bandStart = pad.l + band * i;
      const groupStart = bandStart + (band - groupW) / 2;
      return series.map((s, si) => {
        const v = Number(s.values[i] || 0);
        const x0 = groupStart + si * (barW + gap);
        const yTop = y(Math.max(0, v));
        const h = Math.abs(y(v) - y(0));
        return `<rect x="${x0.toFixed(1)}" y="${yTop.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(0.8, h).toFixed(1)}" rx="1.5" fill="${s.color}" opacity="${s.opacity == null ? 0.9 : s.opacity}"><title>${esc(label)} · ${esc(s.name)} ${esc(fmtTick(v))}</title></rect>`;
      }).join('');
    }).join('');

    const stepLab = Math.ceil(labels.length / 12);
    const xlab = labels.map((label, i) => (i % stepLab === 0 || i === labels.length - 1)
      ? `<text x="${(pad.l + band * i + band / 2).toFixed(1)}" y="${H - 10}" text-anchor="middle" font-size="9.5" fill="var(--ghost)">${esc(label)}</text>` : '').join('');

    let linePath = '';
    if (line) {
      const cx = (i) => pad.l + band * i + band / 2;
      const d = line.values.map((v, i) => (i ? 'L' : 'M') + cx(i).toFixed(1) + ' ' + y(v).toFixed(1)).join(' ');
      const dots = line.values.map((v, i) => `<circle cx="${cx(i).toFixed(1)}" cy="${y(v).toFixed(1)}" r="2.5" fill="#fff" stroke="${line.color}" stroke-width="1.7"/>`).join('');
      linePath = `<path d="${d}" fill="none" stroke="${line.color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" ${line.dash ? 'stroke-dasharray="4 4"' : ''}/>${dots}`;
    }

    return `<div class="chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(o.label || '收支图')}">${grid}${bars}${linePath}${xlab}</svg></div>`;
  }

  window.UI = {
    esc, icon, av, initials, pill, fmt, spark, lineChart, columnChart, donut, legend, barRows,
    toast, openModal, closeModal, openDrawer, closeDrawer, popover, closePop, debounce, empty, $
  };
})();
