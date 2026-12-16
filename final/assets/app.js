/* ============================================================
   骨架层脚本（占位）
   当前阶段只提供：hash 路由切换、导航高亮、主题与字号切换。
   答题、判分、错题、收藏、模考、统计、导入导出等业务逻辑
   留待后续步骤实现，此处仅保留一个统一的未实现提示。
   ============================================================ */
(function () {
  'use strict';

  var VIEWS = ['home', 'practice', 'exam', 'wrong', 'fav', 'stats', 'settings'];
  var DEFAULT_VIEW = 'home';

  var root = document.documentElement;
  var app = document.getElementById('app');
  var views = app ? Array.prototype.slice.call(app.querySelectorAll('.view')) : [];
  var navEls = Array.prototype.slice.call(document.querySelectorAll('[data-nav]'));

  /* ---------- 路由 ---------- */

  function currentRoute() {
    var hash = (location.hash || '').replace(/^#\/?/, '');
    var name = hash.split('?')[0].trim();
    if (!name) return DEFAULT_VIEW;
    return VIEWS.indexOf(name) >= 0 ? name : 'notfound';
  }

  function render() {
    var route = currentRoute();

    views.forEach(function (v) {
      v.hidden = v.getAttribute('data-view') !== route;
    });

    navEls.forEach(function (el) {
      var target = (el.getAttribute('data-nav') || '').replace(/^\//, '');
      var on = target === route;
      el.classList.toggle('active', on);
      if (el.tagName === 'A') {
        if (on) el.setAttribute('aria-current', 'page');
        else el.removeAttribute('aria-current');
      }
    });

    window.scrollTo({ top: 0, behavior: 'auto' });
  }

  window.addEventListener('hashchange', render);

  /* ---------- 主题与字号 ---------- */

  function readTheme() {
    var t = root.getAttribute('data-theme');
    return t === 'light' || t === 'dark' ? t : 'auto';
  }

  function setTheme(value) {
    root.setAttribute('data-theme', value === 'light' || value === 'dark' ? value : 'auto');
    syncChips('theme-chips', 'data-theme-value', readTheme());
  }

  function readFontSize() {
    var f = root.getAttribute('data-fontsize');
    return f === 's' || f === 'l' ? f : 'm';
  }

  function setFontSize(value) {
    root.setAttribute('data-fontsize', value === 's' || value === 'l' ? value : 'm');
    syncChips('font-chips', 'data-fontsize-value', readFontSize());
  }

  function syncChips(groupBind, attr, value) {
    var group = document.querySelector('[data-bind="' + groupBind + '"]');
    if (!group) return;
    Array.prototype.forEach.call(group.querySelectorAll('[' + attr + ']'), function (chip) {
      var on = chip.getAttribute(attr) === value;
      chip.setAttribute('aria-pressed', on ? 'true' : 'false');
      chip.classList.toggle('active', on);
    });
  }

  document.addEventListener('click', function (e) {
    var themeChip = e.target.closest('[data-theme-value]');
    if (themeChip) {
      setTheme(themeChip.getAttribute('data-theme-value'));
      return;
    }

    var fontChip = e.target.closest('[data-fontsize-value]');
    if (fontChip) {
      setFontSize(fontChip.getAttribute('data-fontsize-value'));
      return;
    }

    if (e.target.closest('#themeToggle')) {
      var now = readTheme();
      var sysDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
      var base = now === 'auto' ? (sysDark ? 'dark' : 'light') : now;
      setTheme(base === 'dark' ? 'light' : 'dark');
      return;
    }

    var navBtn = e.target.closest('[data-nav]');
    if (navBtn && navBtn.tagName !== 'A') {
      var target = navBtn.getAttribute('data-nav') || ('/' + DEFAULT_VIEW);
      location.hash = target.charAt(0) === '/' ? '#' + target : '#/' + target;
      return;
    }
  });

  /* ---------- 轻提示 ---------- */

  var toastEl = document.getElementById('toast');
  var toastTimer = null;

  function toast(text) {
    if (!toastEl) return;
    toastEl.textContent = text;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      toastEl.classList.remove('show');
    }, 1800);
  }

  /* ---------- 初始化 ---------- */

  function boot() {
    var saved = null;
    try {
      saved = window.QZ && QZ.store ? QZ.store.getState().settings : null;
    } catch (err) {
      saved = null;
    }
    if (saved) {
      if (saved.theme === 'light' || saved.theme === 'dark' || saved.theme === 'auto') {
        root.setAttribute('data-theme', saved.theme);
      }
      if (saved.fontSize === 's' || saved.fontSize === 'm' || saved.fontSize === 'l') {
        root.setAttribute('data-fontsize', saved.fontSize);
      }
    }
    setTheme(readTheme());
    setFontSize(readFontSize());
    if (!location.hash) location.replace('#/' + DEFAULT_VIEW);
    render();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }

  window.QuizSite = {
    version: '0.1.0-skeleton',
    route: currentRoute,
    render: render,
    setTheme: setTheme,
    setFontSize: setFontSize,
    toast: toast
  };
})();
