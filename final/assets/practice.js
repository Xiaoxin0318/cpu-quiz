/* ============================================================
   QZ.practice · 首页仪表盘 + 练习答题流程
   依赖 QZ.store（存档）与 window.QUIZDB（题库）
   ============================================================ */
(function (global) {
  'use strict';

  var QZ = global.QZ = global.QZ || {};
  var store = QZ.store;
  var db = global.QUIZDB || {};

  var COURSE_ORDER = ['c-language', 'computer-org', 'english3'];
  var SHORT = { 'c-language': 'C语言', 'computer-org': '组成原理', 'english3': '英语3' };
  var TYPE_LABEL = {
    single: '单选题',
    judge: '判断题',
    reading: '阅读理解',
    fill: '填空题',
    translate: '翻译题',
    calc: '计算题',
    program: '编程题'
  };
  var LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];

  var qById = {};
  var courseOf = {};

  var session = null;
  var autoTimer = null;
  var el = {};
  var booted = false;

  /* ---------------- 通用小工具 ---------------- */

  function byBind(name) {
    return document.querySelector('[data-bind="' + name + '"]');
  }

  function setText(name, text) {
    var node = byBind(name);
    if (node) node.textContent = text;
  }

  function setHTML(name, html) {
    var node = byBind(name);
    if (node) node.innerHTML = html;
  }

  function toast(msg) {
    if (global.QuizSite && typeof global.QuizSite.toast === 'function') {
      global.QuizSite.toast(msg);
      return;
    }
    var node = document.getElementById('toast');
    if (!node) return;
    node.textContent = msg;
    node.classList.add('show');
    setTimeout(function () { node.classList.remove('show'); }, 2200);
  }

  function shuffle(list) {
    for (var i = list.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = list[i];
      list[i] = list[j];
      list[j] = t;
    }
    return list;
  }

  function go(hash) {
    if (location.hash === hash) {
      route();
      return;
    }
    location.hash = hash;
  }

  /* ---------------- 题库索引 ---------------- */

  function indexData() {
    COURSE_ORDER.forEach(function (cid) {
      var course = db[cid];
      if (!course) return;
      var lists = [];
      if (Array.isArray(course.questions)) lists.push(course.questions);
      (course.papers || []).forEach(function (paper) {
        if (paper && Array.isArray(paper.questions)) lists.push(paper.questions);
      });
      lists.forEach(function (list) {
        list.forEach(function (q) {
          if (!q || !q.id) return;
          qById[q.id] = q;
          courseOf[q.id] = cid;
        });
      });
    });
  }

  function courseTotal(cid) {
    var course = db[cid];
    return course && Array.isArray(course.questions) ? course.questions.length : 0;
  }

  function grandTotal() {
    var n = 0;
    COURSE_ORDER.forEach(function (cid) {
      var course = db[cid] || {};
      n += (course.questions || []).length;
      (course.papers || []).forEach(function (paper) {
        n += (paper.questions || []).length;
      });
    });
    return n;
  }

  /* ---------------- 判分辅助 ---------------- */

  function correctIndex(q) {
    if (!q || !Array.isArray(q.options) || !q.options.length) return -1;
    var idx = -1;
    var letter = String(q.answer == null ? '' : q.answer).trim().toUpperCase();
    if (/^[A-H]$/.test(letter)) idx = letter.charCodeAt(0) - 65;
    if (idx < 0) {
      var m = /^([A-H])\s*[.、．)）]/.exec(String(q.answerText || '').trim());
      if (m) idx = m[1].charCodeAt(0) - 65;
    }
    if (idx < 0 || idx >= q.options.length) return -1;
    if (!String(q.options[idx] || '').trim()) return -1;
    return idx;
  }

  function filledOptions(q) {
    var out = [];
    (q.options || []).forEach(function (text, i) {
      if (String(text || '').trim()) out.push(i);
    });
    return out;
  }

  /* choice：多选项客观题；judge：判断题；recall：只给答案的回忆题；manual：需自评的主观题 */
  function qMode(q) {
    if (!q) return 'manual';
    if (q.type === 'judge') return 'judge';
    if (q.type === 'single' || q.type === 'reading') {
      return filledOptions(q).length >= 2 && correctIndex(q) >= 0 ? 'choice' : 'recall';
    }
    return 'manual';
  }

  function answerTextOf(q) {
    var text = String(q.answerText || '').trim();
    if (text) return text;
    var ans = String(q.answer == null ? '' : q.answer).trim();
    if (!ans) return '题库未提供参考答案';
    if (q.type === 'judge') {
      if (ans.toUpperCase() === 'T') return '正确';
      if (ans.toUpperCase() === 'F') return '错误';
      return ans;
    }
    var idx = correctIndex(q);
    if (idx >= 0) return LETTERS[idx] + '. ' + q.options[idx];
    return ans;
  }

  /* ---------------- 进度环 ---------------- */

  function injectRingDefs() {
    if (document.getElementById('qz-ring-defs')) return;
    var holder = document.createElement('div');
    holder.innerHTML =
      '<svg id="qz-ring-defs" width="0" height="0" aria-hidden="true" focusable="false" style="position:absolute;width:0;height:0;overflow:hidden">' +
      '<defs><linearGradient id="ringGrad" x1="0" y1="0" x2="1" y2="1">' +
      '<stop offset="0%" style="stop-color:#5b8cff"></stop>' +
      '<stop offset="100%" style="stop-color:#9a6bff"></stop>' +
      '</linearGradient></defs></svg>';
    document.body.appendChild(holder.firstChild);
  }

  function ringHTML(ratio, size, stroke, textClass) {
    var p = Math.max(0, Math.min(1, ratio || 0));
    var r = (size - stroke) / 2;
    var c = 2 * Math.PI * r;
    var off = c * (1 - p);
    var cx = size / 2;
    return '<svg class="ring" width="' + size + '" height="' + size + '" viewBox="0 0 ' + size + ' ' + size + '" aria-hidden="true">' +
      '<circle class="ring-track" cx="' + cx + '" cy="' + cx + '" r="' + r + '" fill="none" stroke-width="' + stroke + '"></circle>' +
      '<circle class="ring-fill" cx="' + cx + '" cy="' + cx + '" r="' + r + '" fill="none" stroke-width="' + stroke + '"' +
      ' stroke-dasharray="' + c.toFixed(2) + '" stroke-dashoffset="' + off.toFixed(2) + '" transform="rotate(-90 ' + cx + ' ' + cx + ')"></circle>' +
      '<text class="ring-text ' + (textClass || 'sm') + '" x="' + cx + '" y="' + cx + '" text-anchor="middle" dominant-baseline="central">' +
      Math.round(p * 100) + '%</text>' +
      '</svg>';
  }

  /* ---------------- 首页仪表盘 ---------------- */

  function isWrongEntry(a, threshold) {
    if (!a || !a.wrongCount) return false;
    if (a.lastResult === 'right' && a.streak >= threshold) return false;
    return true;
  }

  function aggregate() {
    var st = store.getState();
    var threshold = st.settings.wrongRemoveStreak || 2;
    var map = {};

    COURSE_ORDER.forEach(function (cid) {
      map[cid] = { total: courseTotal(cid), done: 0, correct: 0, judged: 0, wrong: 0, fav: 0 };
    });

    Object.keys(st.answers).forEach(function (qid) {
      var a = st.answers[qid];
      var cid = (a && a.courseId) || courseOf[qid];
      var item = map[cid];
      if (!item) return;
      item.done += 1;
      item.correct += a.correctCount;
      item.judged += a.correctCount + a.wrongCount;
      if (isWrongEntry(a, threshold)) item.wrong += 1;
    });

    st.favorites.forEach(function (qid) {
      var a = st.answers[qid];
      var cid = (a && a.courseId) || courseOf[qid];
      if (map[cid]) map[cid].fav += 1;
    });

    return map;
  }

  function resumeTarget() {
    var st = store.getState();
    var best = null;
    var bestId = '';
    Object.keys(st.progress).forEach(function (cid) {
      var p = st.progress[cid];
      if (!p || !Array.isArray(p.lastList) || !p.lastList.length) return;
      if (!best || (p.updatedAt || 0) > (best.updatedAt || 0)) {
        best = p;
        bestId = cid;
      }
    });
    if (!best) return null;
    return {
      courseId: bestId,
      idx: Math.min(best.lastIndex || 0, best.lastList.length - 1),
      total: best.lastList.length
    };
  }

  function percentText(hit, all) {
    if (!all) return '--%';
    return Math.round((hit / all) * 100) + '%';
  }

  function renderHome() {
    var st = store.getState();
    var map = aggregate();
    var totalAll = 0;
    var doneAll = 0;
    var correctAll = 0;
    var judgedAll = 0;
    var wrongAll = 0;
    var favAll = 0;

    COURSE_ORDER.forEach(function (cid) {
      var m = map[cid];
      if (!m) return;
      totalAll += m.total;
      doneAll += m.done;
      correctAll += m.correct;
      judgedAll += m.judged;
      wrongAll += m.wrong;
      favAll += m.fav;

      setText(cid + '-total', m.total ? String(m.total) : '—');
      setText(cid + '-done', String(m.done));
      setText(cid + '-rate', percentText(m.correct, m.judged));
      setText(cid + '-wrong', String(m.wrong));
      setText(cid + '-fav', String(m.fav));
      setHTML(cid + '-ring', ringHTML(m.total ? m.done / m.total : 0, 52, 5, 'sm'));

      var bar = byBind(cid + '-bar');
      if (bar) bar.style.width = (m.total ? Math.min(100, (m.done / m.total) * 100) : 0).toFixed(2) + '%';
    });

    var today = st.stats.daily[store.todayKey()] || { done: 0, correct: 0 };
    var rateAll = judgedAll ? Math.round((correctAll / judgedAll) * 100) : null;

    setText('hero-title', today.done > 0 ? '今日已练 ' + today.done + ' 题' : '今日尚未开始练习');
    setText('hero-sub', judgedAll
      ? '累计作答 ' + judgedAll + ' 次，正确率 ' + rateAll + '%，' + (wrongAll ? wrongAll + ' 道错题待攻克' : '暂无待攻克错题')
      : '选一门课开始，答题进度会自动保存在本机。');

    setHTML('global-ring', ringHTML(totalAll ? doneAll / totalAll : 0, 76, 8, 'lg'));
    setHTML('today-count', today.done + '<small>题</small>');
    setHTML('total-rate', (rateAll === null ? '--' : rateAll) + '<small>%</small>');
    setHTML('streak-days', (st.stats.streakDays || 0) + '<small>天</small>');
    setText('course-progress-note', '已练 ' + doneAll + ' / ' + totalAll);

    var resume = resumeTarget();
    setText('quick-resume-label', resume
      ? '继续 · ' + (SHORT[resume.courseId] || resume.courseId) + ' 第 ' + (resume.idx + 1) + ' / ' + resume.total + ' 题'
      : '继续练习');
    setText('quick-wrong-label', wrongAll ? '错题重练 ' + wrongAll : '错题重练');
    setText('quick-fav-label', favAll ? '收藏夹 ' + favAll : '收藏夹');

    var sideTotal = byBind('side-total');
    if (sideTotal) sideTotal.textContent = String(grandTotal());
  }

  /* ---------------- 练习设置 ---------------- */

  var config = { courseId: 'c-language', types: [], mode: 'seq', count: '20' };

  function syncChips(bindName, attr, activeValues) {
    var group = byBind(bindName);
    if (!group) return;
    var chips = group.querySelectorAll('[' + attr + ']');
    Array.prototype.forEach.call(chips, function (chip) {
      var on = activeValues.indexOf(chip.getAttribute(attr)) >= 0;
      chip.setAttribute('aria-pressed', on ? 'true' : 'false');
      chip.classList.toggle('active', on);
    });
  }

  function syncSetup() {
    syncChips('course-chips', 'data-course', [config.courseId]);
    syncChips('type-chips', 'data-type', config.types.length ? config.types : ['all']);
    syncChips('mode-chips', 'data-mode', [config.mode]);
    syncChips('count-chips', 'data-count', [config.count]);
  }

  function wrongSetOf() {
    var set = {};
    store.getWrongIds().forEach(function (qid) { set[qid] = true; });
    return set;
  }

  function buildList(courseId, types, mode, count) {
    var course = db[courseId] || {};
    var pool = (course.questions || []).slice();
    if (types && types.length) {
      pool = pool.filter(function (q) { return types.indexOf(q.type) >= 0; });
    }
    if (!pool.length) return [];

    if (mode === 'random') {
      shuffle(pool);
    } else if (mode === 'fresh') {
      var fresh = [];
      var seen = [];
      var answers = store.getState().answers;
      pool.forEach(function (q) {
        (answers[q.id] && answers[q.id].times ? seen : fresh).push(q);
      });
      pool = fresh.concat(seen);
    } else if (mode === 'wrong') {
      var wrongSet = wrongSetOf();
      var head = [];
      var tail = [];
      pool.forEach(function (q) {
        (wrongSet[q.id] ? head : tail).push(q);
      });
      pool = head.concat(tail);
    }

    var size = count === 'all' ? pool.length : Math.min(parseInt(count, 10) || 20, pool.length);
    return pool.slice(0, size).map(function (q) { return q.id; });
  }

  function persistSession() {
    if (!session) return;
    store.setProgress(session.courseId, {
      lastIndex: session.idx,
      lastMode: session.mode,
      lastType: session.type,
      lastList: session.ids
    });
  }

  function startPractice() {
    var ids = buildList(config.courseId, config.types, config.mode, config.count);
    if (!ids.length) {
      toast('该筛选条件下没有题目，换个题型试试');
      return;
    }
    if (config.mode === 'wrong' && !store.getWrongIds().length) {
      toast('暂无待攻克错题，已按顺序开始');
    }
    session = {
      courseId: config.courseId,
      type: config.types.length ? config.types.join(',') : 'all',
      mode: config.mode,
      ids: ids,
      idx: 0,
      ui: {}
    };
    persistSession();
    showStage('quiz');
    renderQuestion();
  }

  /* 按指定题单开练（错题本 / 收藏夹 / 模考回顾共用入口） */
  function startCustom(ids, opts) {
    var options = opts || {};
    var list = [];
    (ids || []).forEach(function (qid) {
      if (qid && qById[qid] && list.indexOf(qid) < 0) list.push(qid);
    });
    if (!list.length) {
      toast(options.emptyText || '没有可练习的题目');
      return false;
    }
    session = {
      courseId: (options.courseId && db[options.courseId]) ? options.courseId : (courseOf[list[0]] || config.courseId),
      type: options.type || 'all',
      mode: options.mode || 'custom',
      ids: list,
      idx: 0,
      ui: {}
    };
    persistSession();
    go('#/practice');
    showStage('quiz');
    renderQuestion();
    return true;
  }

  function resumePractice(silent) {
    var target = resumeTarget();
    if (!target) {
      if (!silent) toast('还没有练习记录，先选一门课开始');
      go('#/practice');
      showStage('setup');
      syncSetup();
      return;
    }
    var st = store.getState();
    var p = st.progress[target.courseId];
    var ids = (p.lastList || []).filter(function (qid) { return !!qById[qid]; });
    if (!ids.length) {
      if (!silent) toast('上次的题单已失效，请重新选择');
      go('#/practice');
      showStage('setup');
      syncSetup();
      return;
    }
    var idx = Math.min(p.lastIndex || 0, ids.length - 1);
    session = {
      courseId: target.courseId,
      type: p.lastType || 'all',
      mode: p.lastMode || 'seq',
      ids: ids,
      idx: idx,
      ui: {}
    };
    config.courseId = target.courseId;
    config.mode = session.mode;
    config.types = session.type === 'all' ? [] : session.type.split(',');
    go('#/practice');
    showStage('quiz');
    syncSetup();
    renderQuestion();
  }

  function startRandom() {
    var st = store.getState();
    var course = session ? session.courseId : (resumeTarget() || {}).courseId || config.courseId;
    config.courseId = course || 'c-language';
    config.types = [];
    config.mode = 'random';
    config.count = String(st.settings.defaultCount || 20);
    go('#/practice');
    showStage('setup');
    syncSetup();
    startPractice();
  }

  /* ---------------- 答题交互 ---------------- */

  function showStage(name) {
    if (el.stageSetup) el.stageSetup.hidden = name !== 'setup';
    if (el.stageQuiz) el.stageQuiz.hidden = name !== 'quiz';
  }

  function currentQ() {
    if (!session) return null;
    return qById[session.ids[session.idx]] || null;
  }

  function uiOf(qid) {
    if (!session.ui[qid]) {
      session.ui[qid] = { picked: null, revealed: false, locked: false, result: '', draft: '' };
    }
    return session.ui[qid];
  }

  function ensureInput() {
    if (el.input && document.body.contains(el.input)) return el.inputBox;
    var box = document.createElement('div');
    box.className = 'q-input';
    var ta = document.createElement('textarea');
    ta.className = 'q-textarea';
    ta.rows = 4;
    ta.placeholder = '可写下作答思路或答案，不填也能继续';
    ta.setAttribute('aria-label', '作答输入框');
    ta.addEventListener('input', function () {
      var current = currentQ();
      if (current) uiOf(current.id).draft = ta.value;
    });
    box.appendChild(ta);

    var card = el.stem ? el.stem.parentNode : null;
    if (card) {
      if (el.reveal && el.reveal.parentNode === card) card.insertBefore(box, el.reveal);
      else card.appendChild(box);
    }
    el.inputBox = box;
    el.input = ta;
    return box;
  }

  function renderTags(q, ui) {
    if (!el.tags) return;
    el.tags.innerHTML = '';

    function add(text, cls) {
      var span = document.createElement('span');
      span.className = cls ? 'tag ' + cls : 'tag';
      span.textContent = text;
      el.tags.appendChild(span);
    }

    add(TYPE_LABEL[q.type] || '题目', 'type');
    var cid = courseOf[q.id] || (session && session.courseId);
    if (cid) add(SHORT[cid] || cid);
    if (q.chapter) add(q.chapter);
    if (ui.result === 'right') add('已答对', 'ok');
    else if (ui.result === 'half') add('半对');
    else if (ui.result === 'wrong') add('已答错', 'bad');
    if (store.isFlagged(q.id)) add('疑问');
  }

  function renderOptions(q, ui, mode) {
    if (!el.options) return;
    el.options.innerHTML = '';
    if (mode !== 'choice') {
      el.options.hidden = true;
      return;
    }
    el.options.hidden = false;

    var ci = correctIndex(q);
    var order = filledOptions(q);
    order.forEach(function (i) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'option';
      btn.setAttribute('data-pick', String(i));

      var key = document.createElement('span');
      key.className = 'key';
      key.textContent = LETTERS[i] || String(i + 1);

      var text = document.createElement('span');
      text.textContent = String(q.options[i] || '');

      btn.appendChild(key);
      btn.appendChild(text);

      if (ui.locked) {
        if (i === ci) btn.classList.add('correct');
        else if (i === ui.picked) btn.classList.add('wrong');
        else btn.classList.add('dimmed');
      } else if (i === ui.picked) {
        btn.classList.add('picked');
      }
      el.options.appendChild(btn);
    });
  }

  function renderJudge(q, ui, mode) {
    if (!el.judge) return;
    el.judge.hidden = mode !== 'judge';
    if (mode !== 'judge') return;
    var ans = String(q.answer == null ? '' : q.answer).trim().toUpperCase();
    Array.prototype.forEach.call(el.judge.querySelectorAll('[data-judge]'), function (btn) {
      btn.className = 'option';
      if (!ui.locked) return;
      var val = btn.getAttribute('data-judge');
      if (val === ans) btn.classList.add('correct');
      else if (val === ui.picked) btn.classList.add('wrong');
      else btn.classList.add('dimmed');
    });
  }

  function refreshActions(q, ui, mode) {
    if (el.act.fav) {
      var fav = store.isFav(q.id);
      el.act.fav.textContent = fav ? '已收藏' : '收藏';
      el.act.fav.setAttribute('aria-pressed', fav ? 'true' : 'false');
    }
    if (el.act.doubt) {
      var flag = store.isFlagged(q.id);
      el.act.doubt.textContent = flag ? '已标记' : '标记疑问';
      el.act.doubt.setAttribute('aria-pressed', flag ? 'true' : 'false');
    }
    if (el.act.reveal) {
      el.act.reveal.hidden = ui.revealed || mode === 'choice' || mode === 'judge';
    }
    if (el.act.prev) el.act.prev.disabled = session.idx === 0;
  }

  function renderQuestion() {
    if (!session) {
      showStage('setup');
      return;
    }
    var q = currentQ();
    if (!q) {
      finishSession();
      return;
    }
    var ui = uiOf(q.id);
    var mode = qMode(q);

    if (el.quizCount) el.quizCount.textContent = (session.idx + 1) + ' / ' + session.ids.length;
    if (el.quizProgress) {
      el.quizProgress.style.width = (((session.idx + 1) / session.ids.length) * 100).toFixed(2) + '%';
    }

    renderTags(q, ui);
    if (el.stem) el.stem.textContent = q.stem || '（题干缺失）';
    renderOptions(q, ui, mode);
    renderJudge(q, ui, mode);

    var box = ensureInput();
    box.hidden = mode !== 'manual';
    if (mode === 'manual' && el.input) {
      el.input.value = ui.draft || '';
      el.input.disabled = !!ui.locked;
    }

    if (el.reveal) el.reveal.hidden = !ui.revealed;
    if (ui.revealed) {
      if (el.answer) el.answer.textContent = answerTextOf(q);
      if (el.analysis) {
        var note = String(q.analysis || '').trim();
        el.analysis.textContent = note;
        el.analysis.hidden = !note;
      }
    }

    if (el.selfRow) {
      el.selfRow.hidden = !(ui.revealed && (mode === 'recall' || mode === 'manual'));
      Array.prototype.forEach.call(el.selfRow.querySelectorAll('[data-self]'), function (btn) {
        btn.setAttribute('aria-pressed', ui.self === btn.getAttribute('data-self') ? 'true' : 'false');
      });
    }

    refreshActions(q, ui, mode);
  }

  function commit(q, result, userAnswer) {
    if (!session) return;
    store.updateAnswer(q.id, {
      courseId: courseOf[q.id] || session.courseId,
      type: q.type,
      result: result,
      userAnswer: userAnswer || ''
    });
    store.recordDaily(result);
    persistSession();
  }

  function maybeAutoNext() {
    if (!store.getState().settings.autoNext) return;
    if (autoTimer) clearTimeout(autoTimer);
    autoTimer = setTimeout(function () {
      autoTimer = null;
      if (session) goNext();
    }, 720);
  }

  function answerChoice(idx) {
    var q = currentQ();
    if (!q) return;
    var ui = uiOf(q.id);
    if (ui.locked) return;
    var ci = correctIndex(q);
    if (ci < 0) return;

    ui.picked = idx;
    ui.locked = true;
    ui.revealed = true;
    var ok = idx === ci;
    ui.result = ok ? 'right' : 'wrong';
    renderQuestion();

    var label = LETTERS[idx] || String(idx + 1);
    var text = String((q.options && q.options[idx]) || '').trim();
    commit(q, ui.result, text ? label + '. ' + text : label);
    if (ok) maybeAutoNext();
  }

  function answerJudge(val) {
    var q = currentQ();
    if (!q) return;
    var ui = uiOf(q.id);
    if (ui.locked) return;
    var ans = String(q.answer == null ? '' : q.answer).trim().toUpperCase();
    if (ans !== 'T' && ans !== 'F') {
      ui.revealed = true;
      renderQuestion();
      return;
    }
    ui.picked = val;
    ui.locked = true;
    ui.revealed = true;
    var ok = val === ans;
    ui.result = ok ? 'right' : 'wrong';
    renderQuestion();
    commit(q, ui.result, val === 'T' ? '正确' : '错误');
    if (ok) maybeAutoNext();
  }

  function revealAnswer() {
    var q = currentQ();
    if (!q) return;
    var ui = uiOf(q.id);
    if (ui.revealed) return;
    ui.revealed = true;
    renderQuestion();
  }

  function selfAssess(kind) {
    var q = currentQ();
    if (!q) return;
    var ui = uiOf(q.id);
    if (!ui.revealed) return;
    if (ui.locked) {
      toast('本题已判定，如需重做请选下一题');
      return;
    }
    ui.locked = true;
    ui.self = kind;
    ui.result = kind === 'ok' ? 'right' : (kind === 'mid' ? 'half' : 'wrong');
    if (el.input) ui.draft = el.input.value;
    renderQuestion();
    commit(q, ui.result, ui.draft || '');
    if (ui.result === 'right') maybeAutoNext();
  }

  function goTo(idx) {
    if (!session) return;
    if (autoTimer) {
      clearTimeout(autoTimer);
      autoTimer = null;
    }
    var next = Math.max(0, Math.min(session.ids.length - 1, idx));
    if (next === session.idx) return;
    session.idx = next;
    persistSession();
    renderQuestion();
  }

  function goNext() {
    if (!session) return;
    if (session.idx >= session.ids.length - 1) {
      finishSession();
      return;
    }
    goTo(session.idx + 1);
  }

  function goPrev() {
    goTo(session.idx - 1);
  }

  function finishSession() {
    var answered = 0;
    var right = 0;
    if (session) {
      Object.keys(session.ui).forEach(function (qid) {
        var ui = session.ui[qid];
        if (!ui || !ui.result) return;
        answered += 1;
        if (ui.result === 'right') right += 1;
      });
    }
    session = null;
    if (autoTimer) {
      clearTimeout(autoTimer);
      autoTimer = null;
    }
    showStage('setup');
    syncSetup();
    renderHome();
    toast('本轮结束：作答 ' + answered + ' 题，答对 ' + right + ' 题');
  }

  function quitPractice() {
    persistSession();
    session = null;
    if (autoTimer) {
      clearTimeout(autoTimer);
      autoTimer = null;
    }
    showStage('setup');
    syncSetup();
    toast('已退出练习，进度已保存');
    go('#/home');
    renderHome();
  }

  function toggleFav() {
    var q = currentQ();
    if (!q) return;
    var on = store.toggleFav(q.id);
    toast(on ? '已加入收藏' : '已取消收藏');
    renderQuestion();
  }

  function toggleDoubt() {
    var q = currentQ();
    if (!q) return;
    var on = store.toggleFlag(q.id);
    toast(on ? '已标记为疑问' : '已取消疑问标记');
    renderQuestion();
  }

  /* ---------------- 事件绑定 ---------------- */

  function onDocClick(e) {
    var node = e.target;
    if (!node || node.nodeType !== 1) return;

    /* 首页 */
    var home = node.closest('#view-home');
    if (home) {
      var quick = node.closest('[data-quick]');
      if (quick) {
        e.stopPropagation();
        e.preventDefault();
        var kind = quick.getAttribute('data-quick');
        if (kind === 'resume') resumePractice();
        else if (kind === 'random') startRandom();
        else go('#/practice');
        return;
      }
      /* 错题重练：直接以「错题优先」模式开练，不必先跳错题本页面 */
      var wrongQuick = node.closest('[data-bind="quick-wrong-label"]');
      if (wrongQuick) {
        var wrongBtn = wrongQuick.closest('.quick') || wrongQuick;
        var holder = wrongBtn.parentNode;
        if (holder) {
          e.stopPropagation();
          e.preventDefault();
          if (!store.getWrongIds().length) {
            toast('还没有待攻克的错题，先练几道题吧');
            return;
          }
          config.types = [];
          config.mode = 'wrong';
          config.count = 'all';
          go('#/practice');
          showStage('setup');
          syncSetup();
          startPractice();
          return;
        }
      }

      var card = node.closest('.course-card[data-course]');
      if (card) {
        e.stopPropagation();
        e.preventDefault();
        config.courseId = card.getAttribute('data-course');
        config.types = [];
        go('#/practice');
        showStage('setup');
        syncSetup();
        return;
      }
      return;
    }

    /* 练习页 */
    if (!node.closest('#view-practice')) return;

    var chip = node.closest('[data-bind="course-chips"] [data-course]');
    if (chip) {
      e.stopPropagation();
      config.courseId = chip.getAttribute('data-course');
      syncSetup();
      return;
    }

    chip = node.closest('[data-bind="type-chips"] [data-type]');
    if (chip) {
      e.stopPropagation();
      var val = chip.getAttribute('data-type');
      if (val === 'all') {
        config.types = [];
      } else {
        var i = config.types.indexOf(val);
        if (i >= 0) config.types.splice(i, 1);
        else config.types.push(val);
      }
      syncSetup();
      return;
    }

    chip = node.closest('[data-bind="mode-chips"] [data-mode]');
    if (chip) {
      e.stopPropagation();
      config.mode = chip.getAttribute('data-mode');
      syncSetup();
      return;
    }

    chip = node.closest('[data-bind="count-chips"] [data-count]');
    if (chip) {
      e.stopPropagation();
      config.count = chip.getAttribute('data-count');
      store.setSetting('defaultCount', config.count === 'all' ? 20 : (parseInt(config.count, 10) || 20));
      syncSetup();
      return;
    }

    if (node.closest('[data-act="start"]')) {
      e.stopPropagation();
      startPractice();
      return;
    }

    var quiz = node.closest('[data-stage="quiz"]');
    if (!quiz) return;

    var pick = node.closest('[data-pick]');
    if (pick) {
      e.stopPropagation();
      if (session) answerChoice(parseInt(pick.getAttribute('data-pick'), 10));
      return;
    }

    var judge = node.closest('[data-judge]');
    if (judge) {
      e.stopPropagation();
      if (session) answerJudge(judge.getAttribute('data-judge'));
      return;
    }

    var self = node.closest('[data-self]');
    if (self) {
      e.stopPropagation();
      if (session) selfAssess(self.getAttribute('data-self'));
      return;
    }

    var act = node.closest('[data-act]');
    if (!act) return;
    var name = act.getAttribute('data-act');
    if (['fav', 'doubt', 'reveal', 'prev', 'next', 'skip', 'quit'].indexOf(name) < 0) return;
    e.stopPropagation();

    if (name === 'quit') { quitPractice(); return; }
    if (!session) return;
    if (name === 'fav') toggleFav();
    else if (name === 'doubt') toggleDoubt();
    else if (name === 'reveal') revealAnswer();
    else if (name === 'prev') goPrev();
    else if (name === 'next') goNext();
    else if (name === 'skip') goNext();
  }

  function onKeyDown(e) {
    if (!session || !el.stageQuiz || el.stageQuiz.hidden) return;
    var node = e.target;
    if (node && (node.tagName === 'INPUT' || node.tagName === 'TEXTAREA' || node.isContentEditable)) return;

    var key = e.key;

    if (key === ' ' || key === 'Spacebar') {
      if (node && node.tagName === 'BUTTON') return;
      e.preventDefault();
      revealAnswer();
      return;
    }
    if (key === 'ArrowRight') {
      e.preventDefault();
      goNext();
      return;
    }
    if (key === 'ArrowLeft') {
      e.preventDefault();
      goPrev();
      return;
    }
    if (key === 'f' || key === 'F') {
      e.preventDefault();
      toggleFav();
      return;
    }

    var q = currentQ();
    if (!q) return;
    var mode = qMode(q);

    if (/^[1-4]$/.test(key)) {
      var n = parseInt(key, 10) - 1;
      if (mode === 'choice') {
        var order = filledOptions(q);
        if (n < order.length) {
          e.preventDefault();
          answerChoice(order[n]);
        }
      } else if (mode === 'judge') {
        e.preventDefault();
        answerJudge(n === 0 ? 'T' : 'F');
      }
      return;
    }

    if (/^[a-dA-D]$/.test(key)) {
      var i = key.toUpperCase().charCodeAt(0) - 65;
      if (mode === 'choice') {
        var list = filledOptions(q);
        if (i < list.length) {
          e.preventDefault();
          answerChoice(list[i]);
        }
      }
    }
  }

  /* 主题 / 字号：跟随既有切换逻辑，把选择写进存档 */
  function onWindowClick(e) {
    var node = e.target;
    if (!node || node.nodeType !== 1) return;

    var theme = node.closest('[data-theme-value]');
    if (theme) {
      store.setSetting('theme', theme.getAttribute('data-theme-value'));
      return;
    }
    var font = node.closest('[data-fontsize-value]');
    if (font) {
      store.setSetting('fontSize', font.getAttribute('data-fontsize-value'));
      return;
    }
    if (node.closest('#themeToggle')) {
      /* 真正的切换由 app.js 完成，这里只在它之后把结果记进存档 */
      setTimeout(function () {
        var now = document.documentElement.getAttribute('data-theme') || 'auto';
        store.setSetting('theme', now);
      }, 0);
    }
  }

  /* ---------------- 路由联动 ---------------- */

  function route() {
    var raw = (location.hash || '').replace(/^#\/?/, '').split('?')[0];
    var name = raw || 'home';

    if (name === 'home') {
      renderHome();
      return;
    }
    if (name === 'practice') {
      if (session) {
        showStage('quiz');
        renderQuestion();
      } else {
        showStage('setup');
        syncSetup();
      }
    }
  }

  /* ---------------- 启动 ---------------- */

  function cacheEls() {
    el.stageSetup = document.querySelector('#view-practice [data-stage="setup"]');
    el.stageQuiz = document.querySelector('#view-practice [data-stage="quiz"]');
    el.quizCount = byBind('quiz-count');
    el.quizProgress = byBind('quiz-progress');
    el.tags = byBind('q-tags');
    el.stem = byBind('q-stem');
    el.options = byBind('q-options');
    el.judge = byBind('q-judge');
    el.reveal = byBind('q-reveal');
    el.answer = byBind('q-answer');
    el.analysis = byBind('q-analysis');
    el.selfRow = byBind('q-self');
    el.act = {
      fav: document.querySelector('#view-practice [data-act="fav"]'),
      doubt: document.querySelector('#view-practice [data-act="doubt"]'),
      reveal: document.querySelector('#view-practice [data-act="reveal"]'),
      prev: document.querySelector('#view-practice [data-act="prev"]'),
      next: document.querySelector('#view-practice [data-act="next"]'),
      skip: document.querySelector('#view-practice [data-act="skip"]'),
      quit: document.querySelector('#view-practice [data-act="quit"]')
    };
  }

  function applySettings() {
    var settings = store.getState().settings;
    var theme = settings.theme || 'auto';
    var fontSize = settings.fontSize || 'm';
    /* 直接写根节点属性，避免等 app.js 初始化时出现一次主题闪烁 */
    var root = document.documentElement;
    if (root && root.setAttribute) {
      root.setAttribute('data-theme', theme);
      root.setAttribute('data-fontsize', fontSize);
    }
    var site = global.QuizSite;
    if (site && typeof site.setTheme === 'function') site.setTheme(theme);
    if (site && typeof site.setFontSize === 'function') site.setFontSize(fontSize);
  }

  function boot() {
    if (booted) return;
    booted = true;

    indexData();
    injectRingDefs();
    cacheEls();
    applySettings();
    syncSetup();
    renderHome();
    route();

    document.addEventListener('click', onDocClick, true);
    document.addEventListener('keydown', onKeyDown);
    global.addEventListener('click', onWindowClick);
    global.addEventListener('hashchange', route);

    if (!store.available) {
      toast('浏览器禁用了本地存储，进度仅在本次会话内有效');
    }
  }

  QZ.practice = {
    boot: boot,
    renderHome: renderHome,
    start: startPractice,
    resume: resumePractice,
    startList: startCustom,
    current: function () { return session; }
  };

  if (document.readyState === 'complete') boot();
  else global.addEventListener('load', boot);
})(window);
