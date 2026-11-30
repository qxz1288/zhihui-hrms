(function () {
  'use strict';

  const root = document.getElementById('learn-root');
  const params = new URLSearchParams(location.search);
  const courseId = Number(params.get('id'));

  function esc(value) {
    return String(value === null || value === undefined ? '' : value).replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[ch]));
  }

  function fmtDate(value) {
    const text = String(value || '');
    if (!text) return '待定';
    return text.length >= 16 ? `${text.slice(0, 10)} ${text.slice(11, 16)}` : text.slice(0, 10);
  }

  function mediaFor(url) {
    const raw = String(url || '').trim();
    if (!raw) return null;
    let m = raw.match(/youtu\.be\/([\w-]{6,})/i) || raw.match(/youtube\.com\/watch\?v=([\w-]{6,})/i);
    if (m) return { type: 'iframe', src: `https://www.youtube.com/embed/${m[1]}` };
    m = raw.match(/bilibili\.com\/video\/(BV[\w]+)/i);
    if (m) {
      let page = '';
      try {
        const parsed = new URL(raw);
        page = parsed.searchParams.get('p') || parsed.searchParams.get('page') || '';
      } catch (err) { page = ''; }
      const query = `bvid=${encodeURIComponent(m[1])}${page ? `&page=${encodeURIComponent(page)}` : ''}&high_quality=1&danmaku=0&autoplay=0`;
      return { type: 'iframe', src: `https://player.bilibili.com/player.html?${query}` };
    }
    m = raw.match(/vimeo\.com\/(\d+)/i);
    if (m) return { type: 'iframe', src: `https://player.vimeo.com/video/${m[1]}` };
    if (/\.(mp4|webm|ogg|m3u8)(\?|#|$)/i.test(raw)) return { type: 'video', src: raw };
    return { type: 'iframe', src: raw };
  }

  function fail(message) {
    root.innerHTML = `<div class="learn-card" style="text-align:center;padding:44px 24px">
      <h3 style="font-size:16px;letter-spacing:0">课程暂时打不开</h3>
      <p class="learn-desc">${esc(message || '请稍后重试')}</p>
      <p><a href="/app" style="color:#0f7a5c;font-size:12px">返回工作台</a></p>
    </div>`;
  }

  async function load() {
    if (!courseId) return fail('缺少课程编号');
    let res;
    try {
      res = await fetch(`/api/people/courses/${courseId}`, {
        credentials: 'same-origin',
        headers: { Accept: 'application/json' },
      });
    } catch (err) {
      return fail('网络异常，请检查服务是否已启动');
    }
    if (res.status === 401) {
      location.replace('/login?next=' + encodeURIComponent('/learn?id=' + courseId));
      return;
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return fail((data.error && data.error.message) || '课程不存在或无权查看');
    render(data.course, data.sessions || []);
  }

  function render(course, sessions) {
    const media = mediaFor(course.contentUrl);
    let stage = '';
    if (!course.contentUrl) {
      stage = `<div class="stage-empty"><div><b>这门课还没有上传内容</b><span>请联系培训负责人补充视频或文档链接</span></div></div>`;
    } else if (media && media.type === 'video') {
      stage = `<video controls preload="metadata" src="${esc(media.src)}"></video>`;
    } else if (media) {
      stage = `<iframe src="${esc(media.src)}" title="${esc(course.title)}" allow="fullscreen; encrypted-media; picture-in-picture" allowfullscreen referrerpolicy="no-referrer-when-downgrade"></iframe>`;
    }

    const sessionHTML = sessions.length
      ? sessions.slice(0, 6).map((s) => `<div class="learn-session">
          <b>${esc(fmtDate(s.startAt))}</b>
          ${esc(s.location || '待定')} · 讲师 ${esc(s.trainer || '—')} · 已报名 <em>${Number(s.enrolled || 0)}</em>/${Number(s.capacity || 0)} 人
        </div>`).join('')
      : '<div class="learn-empty">暂未安排场次，报名后由培训负责人通知时间。</div>';

    root.innerHTML = `
      <div class="learn-crumb">
        <a href="/app?page=training" id="learn-back">← 返回培训管理</a>
        <span>课程学习</span>
      </div>
      <div class="learn-head">
        <div class="learn-eyebrow">Course · 课程学习</div>
        <h1>${esc(course.title)}</h1>
        <div class="learn-meta">
          <span>${esc(course.category || '通用')}</span>
          <span>${esc(course.deptName || '全公司')}</span>
          <span>${esc(course.hours)} 学时</span>
          <span>${course.contentKind === 'video' ? '视频课程' : course.contentUrl ? '文档 / 链接' : '内容待补充'}</span>
        </div>
      </div>
      <div class="learn-grid">
        <section>
          <div class="learn-stage">${stage}</div>
          <div class="learn-note">
            <span>课程内容由培训负责人维护${course.contentUrl ? '' : ' · 可在「培训管理」中补充链接'}</span>
            ${course.contentUrl ? `<a href="${esc(course.contentUrl)}" target="_blank" rel="noopener">在新标签打开 ↗</a>` : '<a href="/app">返回培训管理</a>'}
          </div>
        </section>
        <aside class="learn-side">
          <div class="learn-card">
            <h3>课程说明</h3>
            <p class="learn-desc">${esc(course.description || '暂无课程说明。')}</p>
          </div>
          <div class="learn-card">
            <h3>培训场次（${sessions.length}）</h3>
            ${sessionHTML}
          </div>
          <div class="learn-card">
            <h3>学习提示</h3>
            <p class="learn-desc">播放后回到工作台，在「培训管理 / 我的培训」中查看报名与完成情况；场地安排以负责人看到的报名人数为准。</p>
          </div>
        </aside>
      </div>`;
    const back = document.getElementById('learn-back');
    if (back) {
      back.addEventListener('click', (event) => {
        let fromApp = false;
        try {
          const ref = document.referrer ? new URL(document.referrer) : null;
          fromApp = !!ref && ref.origin === location.origin && (ref.pathname === '/app' || ref.pathname === '/hrms' || ref.pathname === '/hrms/');
        } catch (err) { fromApp = false; }
        if (fromApp) { event.preventDefault(); history.back(); }
      });
    }
  }

  load();
})();