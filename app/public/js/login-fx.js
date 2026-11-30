/* 登录页视觉动效：实时工时、轮换词、指针视差、卡片柔光。
   只做表现层，不触碰任何表单逻辑（login.js 仍独立负责登录流程）。 */
(function () {
  'use strict';

  function media(query) {
    return window.matchMedia ? window.matchMedia(query) : { matches: false };
  }

  var reduceMotion = media('(prefers-reduced-motion: reduce)').matches;
  var finePointer = media('(hover: hover) and (pointer: fine)').matches;

  function $(id) {
    return document.getElementById(id);
  }

  /* ---------------- 实时时钟 + 工作时段 ---------------- */

  var clock = $('live-clock');
  var fill = $('shift-fill');
  var mark = $('shift-mark');
  var shiftState = $('shift-state');
  var stamp = $('today-stamp');

  var START = 9 * 60;   // 09:00
  var END = 18 * 60;    // 18:00

  function pad(n) {
    return n < 10 ? '0' + n : String(n);
  }

  function tick() {
    var now = new Date();
    var h = now.getHours();
    var m = now.getMinutes();
    var s = now.getSeconds();

    if (clock) clock.textContent = pad(h) + ':' + pad(m) + ':' + pad(s);

    if (stamp) {
      stamp.textContent = now.getFullYear() + '.' + pad(now.getMonth() + 1) + '.' + pad(now.getDate());
    }

    var mins = h * 60 + m + s / 60;
    var ratio = (mins - START) / (END - START);
    var pct = Math.max(0, Math.min(1, ratio)) * 100;
    var label = '进行中';
    var off = false;

    if (mins < START) {
      label = '未开始';
      off = true;
    } else if (mins >= END) {
      label = '已收工';
      off = true;
    }

    if (fill) fill.style.width = pct.toFixed(2) + '%';
    if (mark) mark.style.left = pct.toFixed(2) + '%';
    if (shiftState) {
      shiftState.textContent = label;
      shiftState.classList.toggle('is-off', off);
    }
  }

  tick();
  window.setInterval(tick, 1000);

  /* ---------------- 轮换词 ---------------- */

  var words = Array.prototype.slice.call(document.querySelectorAll('.swap b'));

  if (words.length > 1 && !reduceMotion) {
    var active = 0;
    window.setInterval(function () {
      if (document.hidden) return;
      var prev = words[active];
      active = (active + 1) % words.length;
      var next = words[active];
      prev.classList.remove('is-on');
      prev.classList.add('is-out');
      next.classList.remove('is-out');
      next.classList.add('is-on');
      window.setTimeout(function () {
        prev.classList.remove('is-out');
      }, 680);
    }, 2800);
  }

  /* ---------------- 指针视差 + 海报柔光 ---------------- */

  var side = document.querySelector('.brand-side');
  var card = document.querySelector('.auth-card');

  function throttleFrame(fn) {
    var queued = false;
    return function (event) {
      if (queued) return;
      queued = true;
      window.requestAnimationFrame(function () {
        queued = false;
        fn(event);
      });
    };
  }

  if (side && finePointer && !reduceMotion) {
    var onSideMove = throttleFrame(function (event) {
      var rect = side.getBoundingClientRect();
      var px = (event.clientX - rect.left) / rect.width - 0.5;
      var py = (event.clientY - rect.top) / rect.height - 0.5;
      side.style.setProperty('--px', (px * 2).toFixed(3));
      side.style.setProperty('--py', (py * 2).toFixed(3));
      side.style.setProperty('--mx', (px * 100 + 50).toFixed(2) + '%');
      side.style.setProperty('--my', (py * 100 + 50).toFixed(2) + '%');
    });

    side.addEventListener('pointermove', onSideMove);
    side.addEventListener('pointerleave', function () {
      side.style.setProperty('--px', '0');
      side.style.setProperty('--py', '0');
      side.style.setProperty('--mx', '74%');
      side.style.setProperty('--my', '26%');
    });
  }

  if (card && finePointer && !reduceMotion) {
    card.addEventListener('pointermove', throttleFrame(function (event) {
      var rect = card.getBoundingClientRect();
      card.style.setProperty('--gx', (((event.clientX - rect.left) / rect.width) * 100).toFixed(2) + '%');
      card.style.setProperty('--gy', (((event.clientY - rect.top) / rect.height) * 100).toFixed(2) + '%');
    }));
  }
})();
