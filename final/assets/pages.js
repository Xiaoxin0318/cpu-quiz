/* ============================================================
   pages.js · 错题本 / 收藏夹 / 学习统计 / 设置
   依赖：window.QUIZDB、QZ.store、QZ.practice
   对外只暴露 QZ.pages
   ============================================================ */
(function (global) {
  'use strict';

  var QZ = global.QZ = global.QZ || {};

  var TYPE_LABEL = {
    single: '单选',
    judge: '判断',
    reading: '阅读',
    fill: '填空',
    translate: '翻译',
    calc: '计算',
    program: '编程'
  };
  var TYPE_ORDER = ['single', 'judge', 'reading', 'fill', 'translate', 'calc', 'program'];
  var LETTERS = 'ABCDEFGH';

  var COURSES = [
    { id: 'c-language', name: 'C语言程序设计', short: 'C语言' },
    { id: 'computer-org', name: '计算机组成原理', short: '组成原理' },
    { id: 'english3', name: '人文英语3', short: '英语3' }
  ];

  var PAGE_SIZE = 20;
  var WEEK_X = ['日', '一', '二', '三', '四', '五', '六'];

  var index = null;
  var wrongFilter = { course: 'all', type: 'all' };
  var wrongLimit = PAGE_SIZE;

  /* ---------------- 基础工具 ---------------- */

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function truncate(s, n) {
    var t = String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
    return t.length > n ? t.slice(0, n) + '…' : t;
  }

  function byBind(name) {
    return document.querySelector('[data-bind="' + name + '"]');
  }

  function setText(name, value) {
    var el = byBind(name);
    if (el) el.textContent = value == null ? '' : String(value);
  }

  function setHTML(name, html) {
    var el = byBind(name);
    if (el) el.innerHTML = html;
  }

  function toast(text) {
    if (global.QuizSite && typeof global.QuizSite.toast === 'function') {
      global.QuizSite.toast(text);
      return;
    }
    var el = document.getElementById('toast');
    if (!el) return;
    el.textContent = text;
    el.classList.add('show');
    global.setTimeout(function () { el.classList.remove('show'); }, 1800);
  }

  function pad2(n) {
    return (n < 10 ? '0' : '') + n;
  }

  function pct(part, total) {
    if (!total) return 0;
    return Math.round((part / total) * 100);
  }

  function store() {
    return QZ.store || null;
  }

  function state() {
    var st = store();
    return st ? st.getState() : null;
  }

  /* ---------------- 题库索引 ---------------- */

  function buildIndex() {
    if (index) return index;
    index = {};
    var ds = global.QUIZDB || {};
    Object.keys(ds).forEach(function (cid) {
      var course = ds[cid];
      if (!course) return;
      var lists = [];
      if (Array.isArray(course.questions)) lists.push({ list: course.questions, paperId: '' });
      (course.papers || []).forEach(function (paper) {
        if (paper && Array.isArray(paper.questions)) lists.push({ list: paper.questions, paperId: paper.id || '' });
      });
      lists.forEach(function (entry) {
        entry.list.forEach(function (q) {
          if (!q || !q.id) return;
          if (index[q.id]) return;
          index[q.id] = { q: q, courseId: cid, paperId: entry.paperId };
        });
      });
    });
    return index;
  }

  function itemOf(qid) {
    var idx = buildIndex();
    return idx[qid] || null;
  }

  function courseShort(cid) {
    for (var i = 0; i < COURSES.length; i++) {
      if (COURSES[i].id === cid) return COURSES[i].short;
    }
    return cid || '未分类';
  }

  function courseName(cid) {
    for (var i = 0; i < COURSES.length; i++) {
      if (COURSES[i].id === cid) return COURSES[i].name;
    }
    return cid || '未分类';
  }

  function answerTextOf(q) {
    if (!q) return '';
    if (q.answerText) return String(q.answerText);
    if (q.answer != null && q.answer !== '') {
      if (q.answer === 'T') return '正确';
      if (q.answer === 'F') return '错误';
      return String(q.answer);
    }
    return '暂无';
  }

  /* ---------------- 通用对话框 ---------------- */

  function dialog(opts) {
    var root = document.getElementById('modalRoot');
    var buttons = opts.buttons || [
      { text: '取消', value: '' },
      { text: '确定', value: 'ok', cls: 'btn-primary' }
    ];
    if (!root) {
      if (global.confirm(opts.title + '\n' + (opts.body || ''))) {
        if (opts.onPick) opts.onPick('ok');
      }
      return;
    }
    var html = '<div class="modal-backdrop" data-dlg=""></div><div class="modal">' +
      '<div class="modal-title">' + esc(opts.title) + '</div>' +
      (opts.body ? '<div class="modal-body">' + esc(opts.body) + '</div>' : '') +
      '<div class="modal-actions">' +
      buttons.map(function (b) {
        return '<button class="btn ' + (b.cls || '') + '" type="button" data-dlg="' + esc(b.value) + '">' +
          esc(b.text) + '</button>';
      }).join('') +
      '</div></div>';

    root.innerHTML = html;
    root.classList.add('open');

    function close() {
      root.classList.remove('open');
      root.innerHTML = '';
      root.removeEventListener('click', onPick);
    }

    function onPick(e) {
      var el = e.target && e.target.closest ? e.target.closest('[data-dlg]') : null;
      if (!el) return;
      var value = el.getAttribute('data-dlg') || '';
      close();
      if (value && opts.onPick) opts.onPick(value);
    }

    root.addEventListener('click', onPick);
  }

  /* ---------------- 错题本 ---------------- */

  function wrongIds() {
    var st = store();
    if (!st) return [];
    var s = st.getState();
    var idx = buildIndex();
    var ids = st.getWrongIds().filter(function (qid) {
      var item = idx[qid];
      if (!item) return false;
      if (wrongFilter.course !== 'all' && item.courseId !== wrongFilter.course) return false;
      if (wrongFilter.type !== 'all' && (item.q.type || '') !== wrongFilter.type) return false;
      return true;
    });
    ids.sort(function (a, b) {
      var x = (s.answers[a] && s.answers[a].updatedAt) || 0;
      var y = (s.answers[b] && s.answers[b].updatedAt) || 0;
      return y - x;
    });
    return ids;
  }

  function renderWrongTypeChips(ids) {
    var box = byBind('wrong-type-chips');
    if (!box) return;
    var counts = { all: ids.length };
    var idx = buildIndex();
    var allIds = store() ? store().getWrongIds() : [];
    allIds.forEach(function (qid) {
      var item = idx[qid];
      if (!item) return;
      var t = item.q.type || 'other';
      counts[t] = (counts[t] || 0) + 1;
    });

    var order = ['all'].concat(TYPE_ORDER.filter(function (t) { return counts[t]; }));
    if (!order.some(function (t) { return t === wrongFilter.type; })) wrongFilter.type = 'all';

    box.innerHTML = order.map(function (t) {
      var on = wrongFilter.type === t;
      var label = t === 'all' ? '全部' : (TYPE_LABEL[t] || t);
      return '<button class="chip' + (on ? ' active' : '') + '" type="button" data-type="' + esc(t) + '"' +
        ' aria-pressed="' + (on ? 'true' : 'false') + '">' + esc(label) +
        '<span class="cnt">' + (counts[t] || 0) + '</span></button>';
    }).join('');
  }

  function wrongItemHTML(qid) {
    var item = itemOf(qid);
    if (!item) return '';
    var q = item.q;
    var s = state() || {};
    var a = (s.answers && s.answers[qid]) || {};
    var meta = '错 ' + (a.wrongCount || 0) + ' 次';
    if (a.streak) meta += ' · 连对 ' + a.streak + ' 次';
    meta += ' · 参考答案 ' + truncate(answerTextOf(q), 40);
    return '<div class="list-item" data-qid="' + esc(qid) + '">' +
      '<div class="list-main">' +
        '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:6px">' +
          '<span class="tag type">' + esc(TYPE_LABEL[q.type] || '题目') + '</span>' +
          '<span class="tag">' + esc(courseShort(item.courseId)) + '</span>' +
        '</div>' +
        '<div class="list-stem">' + esc(truncate(q.stem, 110)) + '</div>' +
        '<div class="tiny dim" style="margin-top:6px">' + esc(meta) + '</div>' +
      '</div>' +
      '<div style="display:flex;flex-direction:column;gap:8px;flex:0 0 auto">' +
        '<button class="btn btn-sm" type="button" data-wact="practice" data-qid="' + esc(qid) + '">练</button>' +
        '<button class="btn btn-sm" type="button" data-wact="remove" data-qid="' + esc(qid) + '">移出</button>' +
      '</div>' +
    '</div>';
  }

  function renderWrong() {
    var st = store();
    var allChipIds = st ? st.getWrongIds() : [];
    renderWrongTypeChips(allChipIds);

    var chips = byBind('wrong-course-chips');
    if (chips) {
      Array.prototype.forEach.call(chips.querySelectorAll('[data-course]'), function (chip) {
        var on = chip.getAttribute('data-course') === wrongFilter.course;
        chip.setAttribute('aria-pressed', on ? 'true' : 'false');
        chip.classList.toggle('active', on);
      });
    }

    var ids = wrongIds();
    var list = byBind('wrong-list');
    var more = document.querySelector('[data-act="wrong-more"]');

    if (!ids.length) {
      if (list) {
        list.innerHTML = '<div class="empty">' +
          '<div>' + (allChipIds.length ? '当前筛选下没有错题' : '暂时没有错题') + '</div>' +
          '<div class="tiny" style="margin-top:6px">练习中答错或自评「不会」的题目会出现在这里</div>' +
        '</div>';
      }
      if (more) more.hidden = true;
      return;
    }

    var shown = Math.min(ids.length, wrongLimit);
    if (list) {
      list.innerHTML = ids.slice(0, shown).map(wrongItemHTML).join('');
    }
    if (more) {
      more.hidden = shown >= ids.length;
      more.textContent = '加载更多（还有 ' + (ids.length - shown) + ' 题）';
    }
  }

  function practiceWrong() {
    var ids = wrongIds();
    if (!ids.length) {
      toast('当前筛选下没有错题');
      return;
    }
    var pr = QZ.practice;
    if (!pr || typeof pr.startList !== 'function') {
      toast('练习模块尚未就绪');
      return;
    }
    pr.startList(ids, {
      courseId: wrongFilter.course === 'all' ? '' : wrongFilter.course,
      type: wrongFilter.type === 'all' ? 'all' : wrongFilter.type,
      mode: 'wrong',
      emptyText: '当前筛选下没有错题'
    });
  }

  function clearWrong() {
    var st = store();
    if (!st) return;
    var ids = st.getWrongIds();
    if (!ids.length) {
      toast('错题本已经是空的');
      return;
    }
    dialog({
      title: '清空错题本',
      body: '将从错题本移出 ' + ids.length + ' 道题。作答记录与正确率统计不受影响，题目本身仍在题库中。',
      buttons: [
        { text: '取消', value: '' },
        { text: '移出全部', value: 'ok', cls: 'btn-danger' }
      ],
      onPick: function (v) {
        if (v !== 'ok') return;
        var s = st.getState();
        var threshold = s.settings.wrongRemoveStreak || 2;
        ids.forEach(function (qid) {
          var a = s.answers[qid];
          if (!a) return;
          a.lastResult = 'right';
          a.streak = Math.max(a.streak || 0, threshold);
          a.updatedAt = Date.now();
        });
        st.save();
        wrongLimit = PAGE_SIZE;
        renderWrong();
        toast('已移出 ' + ids.length + ' 道错题');
      }
    });
  }

  function removeWrong(qid) {
    var st = store();
    if (!st || !qid) return;
    var s = st.getState();
    var a = s.answers[qid];
    if (!a) return;
    var threshold = s.settings.wrongRemoveStreak || 2;
    a.lastResult = 'right';
    a.streak = Math.max(a.streak || 0, threshold);
    a.updatedAt = Date.now();
    st.save();
    renderWrong();
    toast('已移出错题本');
  }

  function moreWrong() {
    wrongLimit += PAGE_SIZE;
    renderWrong();
  }

  /* ---------------- 收藏夹 ---------------- */

  function favItemHTML(qid) {
    var item = itemOf(qid);
    if (!item) return '';
    var q = item.q;
    return '<div class="list-item">' +
      '<div class="list-main">' +
        '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:6px">' +
          '<span class="tag type">' + esc(TYPE_LABEL[q.type] || '题目') + '</span>' +
          (q.chapter ? '<span class="tag">' + esc(truncate(q.chapter, 16)) + '</span>' : '') +
        '</div>' +
        '<div class="list-stem">' + esc(truncate(q.stem, 110)) + '</div>' +
      '</div>' +
      '<div style="display:flex;flex-direction:column;gap:8px;flex:0 0 auto">' +
        '<button class="btn btn-sm" type="button" data-fact="practice" data-qid="' + esc(qid) + '">练</button>' +
        '<button class="btn btn-sm" type="button" data-fact="unfav" data-qid="' + esc(qid) + '">取消</button>' +
      '</div>' +
    '</div>';
  }

  function renderFav() {
    var st = store();
    var box = byBind('fav-groups');
    if (!box) return;
    var favs = st ? (st.getState().favorites || []).slice() : [];
    var valid = favs.filter(function (qid) { return !!itemOf(qid); });

    if (!valid.length) {
      box.innerHTML = '<div class="empty">' +
        '<div>还没有收藏题目</div>' +
        '<div class="tiny" style="margin-top:6px">答题页点「收藏」即可加入这里</div>' +
      '</div>';
      return;
    }

    var groups = {};
    valid.forEach(function (qid) {
      var item = itemOf(qid);
      var cid = item.courseId;
      if (!groups[cid]) groups[cid] = [];
      groups[cid].push(qid);
    });

    var order = COURSES.map(function (c) { return c.id; })
      .filter(function (cid) { return groups[cid] && groups[cid].length; });
    Object.keys(groups).forEach(function (cid) {
      if (order.indexOf(cid) < 0) order.push(cid);
    });

    box.innerHTML = order.map(function (cid) {
      var ids = groups[cid];
      return '<div class="section-title">' + esc(courseName(cid)) +
        '<span class="tiny dim">' + ids.length + ' 题</span></div>' +
        '<div class="list">' + ids.map(favItemHTML).join('') + '</div>';
    }).join('');
  }

  function practiceFav() {
    var st = store();
    if (!st) return;
    var ids = (st.getState().favorites || []).filter(function (qid) { return !!itemOf(qid); });
    if (!ids.length) {
      toast('收藏夹是空的');
      return;
    }
    var pr = QZ.practice;
    if (!pr || typeof pr.startList !== 'function') {
      toast('练习模块尚未就绪');
      return;
    }
    pr.startList(ids, { mode: 'fav', emptyText: '收藏夹是空的' });
  }

  function clearFav() {
    var st = store();
    if (!st) return;
    var favs = st.getState().favorites || [];
    if (!favs.length) {
      toast('收藏夹已经是空的');
      return;
    }
    dialog({
      title: '清空收藏夹',
      body: '将移除全部 ' + favs.length + ' 道收藏题。作答记录不受影响。',
      buttons: [
        { text: '取消', value: '' },
        { text: '清空', value: 'ok', cls: 'btn-danger' }
      ],
      onPick: function (v) {
        if (v !== 'ok') return;
        st.getState().favorites.length = 0;
        st.save();
        renderFav();
        toast('收藏夹已清空');
      }
    });
  }

  function unfav(qid) {
    var st = store();
    if (!st || !qid) return;
    st.toggleFav(qid);
    renderFav();
    toast('已取消收藏');
  }

  /* ---------------- 学习统计 ---------------- */

  function renderCourseBars(answers) {
    var box = byBind('stats-course-bars');
    if (!box) return;
    var agg = {};
    Object.keys(answers).forEach(function (qid) {
      var a = answers[qid] || {};
      var item = itemOf(qid);
      var cid = a.courseId || (item ? item.courseId : '');
      if (!cid) return;
      if (!agg[cid]) agg[cid] = { right: 0, wrong: 0 };
      agg[cid].right += a.correctCount || 0;
      agg[cid].wrong += a.wrongCount || 0;
    });
    box.innerHTML = COURSES.map(function (c) {
      var b = agg[c.id] || { right: 0, wrong: 0 };
      var total = b.right + b.wrong;
      var rate = total ? pct(b.right, total) : 0;
      return '<div class="bar-row">' +
        '<div class="bar-label">' + esc(c.short) + '</div>' +
        '<div class="bar-track"><i class="bar-fill" style="width:' + rate + '%"></i></div>' +
        '<div class="bar-val">' + (total ? rate + '%' : '--') + '</div>' +
      '</div>';
    }).join('');
  }

  function renderTypeBars(answers) {
    var box = byBind('stats-type-bars');
    if (!box) return;
    var agg = {};
    Object.keys(answers).forEach(function (qid) {
      var a = answers[qid] || {};
      var item = itemOf(qid);
      var t = a.type || (item ? item.q.type : '');
      if (!t) return;
      if (!agg[t]) agg[t] = { right: 0, wrong: 0 };
      agg[t].right += a.correctCount || 0;
      agg[t].wrong += a.wrongCount || 0;
    });
    var order = TYPE_ORDER.filter(function (t) { return agg[t]; });
    if (!order.length) {
      box.innerHTML = '<div class="empty">还没有作答记录</div>';
      return;
    }
    box.innerHTML = order.map(function (t) {
      var b = agg[t];
      var total = b.right + b.wrong;
      var rate = total ? pct(b.right, total) : 0;
      return '<div class="bar-row">' +
        '<div class="bar-label">' + esc(TYPE_LABEL[t] || t) + '</div>' +
        '<div class="bar-track"><i class="bar-fill" style="width:' + rate + '%"></i></div>' +
        '<div class="bar-val">' + (total ? rate + '%' : '--') + '</div>' +
      '</div>';
    }).join('');
  }

  function renderWeek(s) {
    var daily = (s && s.stats && s.stats.daily) || {};
    var base = new Date();
    base.setHours(0, 0, 0, 0);
    var days = [];
    for (var i = 6; i >= 0; i--) {
      var d = new Date(base.getTime());
      d.setDate(d.getDate() - i);
      var key = d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
      var day = daily[key] || { done: 0 };
      days.push({ x: WEEK_X[d.getDay()], n: day.done || 0 });
    }
    var max = days.reduce(function (m, d) { return d.n > m ? d.n : m; }, 0);
    setHTML('week-chart', days.map(function (d) {
      var h = max ? Math.max(6, Math.round((d.n / max) * 100)) : 6;
      return '<div class="week-col">' +
        '<div class="week-bar" style="height:' + h + '%"></div>' +
        '<div class="week-x">' + d.x + '</div>' +
        '<div class="week-n">' + d.n + '</div>' +
      '</div>';
    }).join(''));
  }

  function renderWrongDist() {
    var st = store();
    var ids = st ? st.getWrongIds() : [];
    var counts = {};
    ids.forEach(function (qid) {
      var item = itemOf(qid);
      var cid = item ? item.courseId : '';
      counts[cid] = (counts[cid] || 0) + 1;
    });
    setHTML('stats-wrong-dist', COURSES.map(function (c) {
      return '<div class="card">' +
        '<div class="tiny dim">' + esc(c.short) + '</div>' +
        '<div style="font-size:22px;font-weight:700">' + (counts[c.id] || 0) + '</div>' +
      '</div>';
    }).join(''));
  }

  function renderStats() {
    var s = state();
    var answers = (s && s.answers) || {};
    var qids = Object.keys(answers);

    var done = qids.filter(function (qid) { return (answers[qid].times || 0) > 0; }).length;
    setText('stats-done', done);

    var right = 0;
    var wrong = 0;
    qids.forEach(function (qid) {
      right += answers[qid].correctCount || 0;
      wrong += answers[qid].wrongCount || 0;
    });
    var total = right + wrong;
    setHTML('stats-rate', total ? pct(right, total) + '<small>%</small>' : '--');

    renderCourseBars(answers);
    renderTypeBars(answers);
    renderWeek(s);
    renderWrongDist();
  }

  /* ---------------- 设置 ---------------- */

  function syncChips(bindName, attr, value) {
    var box = byBind(bindName);
    if (!box) return;
    Array.prototype.forEach.call(box.querySelectorAll('[' + attr + ']'), function (chip) {
      var on = chip.getAttribute(attr) === value;
      chip.setAttribute('aria-pressed', on ? 'true' : 'false');
      chip.classList.toggle('active', on);
    });
  }

  function renderStorage() {
    var st = store();
    var ok = !!(st && st.available);
    var tag = byBind('storage-state');
    if (tag) {
      tag.textContent = ok ? '正常' : '不可用';
      tag.className = 'tag' + (ok ? ' ok' : ' bad');
    }
    var note = byBind('storage-note');
    if (note) {
      if (ok && st) {
        var s = st.getState();
        var n = Object.keys(s.answers || {}).length;
        note.textContent = '本机 localStorage · 已记录 ' + n + ' 题作答 · 键名 ' + (st.key || 'qz_state_v1');
      } else {
        note.textContent = '当前浏览器禁用了本地存储，记录仅在本次打开期间保留';
      }
    }
  }

  function renderSettings() {
    var s = state();
    var set = (s && s.settings) || {};
    syncChips('theme-chips', 'data-theme-value', set.theme || 'auto');
    syncChips('font-chips', 'data-fontsize-value', set.fontSize || 'm');
    syncChips('default-count-chips', 'data-count-value', String(set.defaultCount || 20));
    syncChips('wrongout-chips', 'data-wrongout-value', String(set.wrongRemoveStreak || 2));

    var sw = byBind('switch-autonext');
    if (sw) sw.setAttribute('aria-checked', set.autoNext ? 'true' : 'false');

    renderStorage();
  }

  function chooseTheme(v) {
    var st = store();
    if (st) st.setSetting('theme', v);
    if (global.QuizSite) global.QuizSite.setTheme(v);
    syncChips('theme-chips', 'data-theme-value', v);
  }

  function chooseFont(v) {
    var st = store();
    if (st) st.setSetting('fontSize', v);
    if (global.QuizSite) global.QuizSite.setFontSize(v);
    syncChips('font-chips', 'data-fontsize-value', v);
  }

  function toggleAutoNext() {
    var st = store();
    if (!st) return;
    var s = st.getState();
    var next = !s.settings.autoNext;
    st.setSetting('autoNext', next);
    var sw = byBind('switch-autonext');
    if (sw) sw.setAttribute('aria-checked', next ? 'true' : 'false');
    toast(next ? '已开启：答对后自动进入下一题' : '已关闭自动下一题');
  }

  function chooseCount(n) {
    var st = store();
    if (st) st.setSetting('defaultCount', n);
    syncChips('default-count-chips', 'data-count-value', String(n));
    toast('每轮默认题量：' + n + ' 题');
  }

  function chooseWrongOut(n) {
    var st = store();
    if (st) st.setSetting('wrongRemoveStreak', n);
    syncChips('wrongout-chips', 'data-wrongout-value', String(n));
    toast('连续答对 ' + n + ' 次后移出错题本');
  }

  function doExport() {
    var st = store();
    if (!st) return;
    var text = st.exportJSON();
    var d = new Date();
    var name = 'quiz-progress-' + d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate()) + '.json';
    try {
      var blob = new global.Blob([text], { type: 'application/json' });
      var url = global.URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      global.setTimeout(function () { global.URL.revokeObjectURL(url); }, 1200);
      toast('已导出存档 ' + name);
    } catch (err) {
      toast('导出失败：当前浏览器不支持');
    }
  }

  function triggerImport() {
    var input = byBind('import-input');
    if (!input) return;
    input.value = '';
    input.click();
  }

  function handleImportFile(file) {
    if (!file) return;
    var st = store();
    if (!st) return;
    var reader = new global.FileReader();
    reader.onload = function () {
      var raw = String(reader.result || '');
      var probe = null;
      try {
        probe = JSON.parse(raw);
      } catch (err) {
        toast('文件内容不是合法 JSON');
        return;
      }
      if (!probe || typeof probe !== 'object') {
        toast('文件不是本平台的存档');
        return;
      }
      var ans = probe.answers && typeof probe.answers === 'object' ? Object.keys(probe.answers).length : 0;
      var fav = Array.isArray(probe.favorites) ? probe.favorites.length : 0;
      dialog({
        title: '导入进度',
        body: '文件内包含 ' + ans + ' 题作答记录、' + fav + ' 道收藏。\n\n合并：保留本机与文件中较新的记录。\n覆盖：完全替换本机现有数据。',
        buttons: [
          { text: '取消', value: '' },
          { text: '合并', value: 'merge', cls: 'btn-primary' },
          { text: '覆盖', value: 'replace', cls: 'btn-danger' }
        ],
        onPick: function (v) {
          if (!v) return;
          var res = st.importJSON(raw, v);
          if (!res || !res.ok) {
            toast((res && res.error) || '导入失败');
            return;
          }
          applyAll();
          toast(v === 'replace' ? '已用文件存档覆盖本机记录' : '已合并存档');
        }
      });
    };
    reader.onerror = function () { toast('读取文件失败'); };
    reader.readAsText(file);
  }

  function doReset() {
    var st = store();
    if (!st) return;
    dialog({
      title: '重置全部数据',
      body: '将清除本机的作答记录、错题、收藏、模考成绩与界面设置。此操作不可撤销，建议先导出存档。',
      buttons: [
        { text: '取消', value: '' },
        { text: '确认重置', value: 'ok', cls: 'btn-danger' }
      ],
      onPick: function (v) {
        if (v !== 'ok') return;
        st.reset();
        wrongFilter = { course: 'all', type: 'all' };
        wrongLimit = PAGE_SIZE;
        applyAll();
        toast('已重置全部数据');
      }
    });
  }

  /* ---------------- 事件 ---------------- */

  function practiceOne(qid) {
    var pr = QZ.practice;
    if (!pr || typeof pr.startList !== 'function') {
      toast('练习模块尚未就绪');
      return;
    }
    pr.startList([qid], { mode: 'custom', emptyText: '这道题已不在题库中' });
  }

  function onClick(e) {
    var target = e.target;
    if (!target || !target.closest) return;

    var courseChip = target.closest('#view-wrong [data-course]');
    if (courseChip) {
      wrongFilter.course = courseChip.getAttribute('data-course') || 'all';
      wrongLimit = PAGE_SIZE;
      renderWrong();
      return;
    }

    var typeChip = target.closest('#view-wrong [data-type]');
    if (typeChip) {
      wrongFilter.type = typeChip.getAttribute('data-type') || 'all';
      wrongLimit = PAGE_SIZE;
      renderWrong();
      return;
    }

    var wact = target.closest('[data-wact]');
    if (wact) {
      var wqid = wact.getAttribute('data-qid');
      if (wact.getAttribute('data-wact') === 'practice') practiceOne(wqid);
      else removeWrong(wqid);
      return;
    }

    var fact = target.closest('[data-fact]');
    if (fact) {
      var fqid = fact.getAttribute('data-qid');
      if (fact.getAttribute('data-fact') === 'practice') practiceOne(fqid);
      else unfav(fqid);
      return;
    }

    var themeChip = target.closest('[data-theme-value]');
    if (themeChip) { chooseTheme(themeChip.getAttribute('data-theme-value')); return; }

    var fontChip = target.closest('[data-fontsize-value]');
    if (fontChip) { chooseFont(fontChip.getAttribute('data-fontsize-value')); return; }

    var countChip = target.closest('[data-count-value]');
    if (countChip) { chooseCount(Number(countChip.getAttribute('data-count-value'))); return; }

    var woChip = target.closest('[data-wrongout-value]');
    if (woChip) { chooseWrongOut(Number(woChip.getAttribute('data-wrongout-value'))); return; }

    if (target.closest('[data-bind="switch-autonext"]')) { toggleAutoNext(); return; }

    var act = target.closest('[data-act]');
    if (!act) return;
    var name = act.getAttribute('data-act');
    if (name === 'wrong-clear') clearWrong();
    else if (name === 'practice-wrong') practiceWrong();
    else if (name === 'wrong-more') moreWrong();
    else if (name === 'fav-clear') clearFav();
    else if (name === 'practice-fav') practiceFav();
    else if (name === 'export') doExport();
    else if (name === 'import') triggerImport();
    else if (name === 'reset') doReset();
  }

  /* ---------------- 路由与初始化 ---------------- */

  function currentPage() {
    var hash = String(global.location.hash || '').replace(/^#\/?/, '');
    return hash.split('?')[0].trim() || 'home';
  }

  function applyAll() {
    var s = state();
    var set = (s && s.settings) || {};
    if (global.QuizSite) {
      global.QuizSite.setTheme(set.theme || 'auto');
      global.QuizSite.setFontSize(set.fontSize || 'm');
    }
    renderWrong();
    renderFav();
    renderStats();
    renderSettings();
    if (QZ.practice && typeof QZ.practice.renderHome === 'function') QZ.practice.renderHome();
    if (QZ.exam && typeof QZ.exam.render === 'function') QZ.exam.render();
  }

  function route() {
    var page = currentPage();
    if (page === 'wrong') renderWrong();
    else if (page === 'fav') renderFav();
    else if (page === 'stats') renderStats();
    else if (page === 'settings') renderSettings();
  }

  function boot() {
    if (!document.getElementById('view-wrong')) return;

    document.addEventListener('click', onClick);
    global.addEventListener('hashchange', route);

    var input = byBind('import-input');
    if (input) {
      input.addEventListener('change', function () {
        var file = input.files && input.files[0];
        handleImportFile(file);
      });
    }

    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible' && currentPage() === 'stats') renderStats();
    });

    renderWrong();
    renderFav();
    renderStats();
    renderSettings();
  }

  QZ.pages = {
    boot: boot,
    route: route,
    refresh: applyAll,
    renderWrong: renderWrong,
    renderFav: renderFav,
    renderStats: renderStats,
    renderSettings: renderSettings
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }

})(window);
