/* ============================================================
   exam.js · 模拟考场
   成套试卷作答：计时、答题卡、标记、交卷判分、逐题回顾与自评
   依赖 window.QUIZDB 与 QZ.store，对外只暴露 QZ.exam
   ============================================================ */
(function (global) {
  'use strict';

  var QZ = global.QZ = global.QZ || {};

  var TYPE_LABEL = {
    single: '单选题', judge: '判断题', reading: '阅读题',
    fill: '填空题', translate: '翻译题', calc: '计算题', program: '编程题'
  };
  var SHORT = { 'c-language': 'C语言', 'computer-org': '组成原理', 'english3': '英语3' };
  var TYPE_ORDER = ['single', 'judge', 'reading', 'fill', 'translate', 'calc', 'program'];
  var LETTERS = 'ABCDEFGH';
  var TICK_MS = 500;

  var view = null;
  var session = null;
  var tickId = 0;
  var pendingSubmit = 0;
  var pendingTimer = 0;

  /* ---------------- 基础工具 ---------------- */

  function byBind(name) {
    if (!view || !name) return null;
    return view.querySelector('[data-bind="' + name + '"]');
  }

  function setText(name, text) {
    var el = byBind(name);
    if (el) el.textContent = text == null ? '' : String(text);
  }

  function setHTML(name, html) {
    var el = byBind(name);
    if (el) el.innerHTML = html;
  }

  function esc(value) {
    if (value == null) return '';
    return String(value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function truncate(text, max) {
    var s = String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
    return s.length > max ? s.slice(0, max) + '…' : s;
  }

  function toast(msg) {
    if (global.QuizSite && typeof global.QuizSite.toast === 'function') global.QuizSite.toast(msg);
  }

  function pad2(n) { return n < 10 ? '0' + n : '' + n; }

  function fmtClock(ms) {
    var total = Math.max(0, Math.round(ms / 1000));
    var h = Math.floor(total / 3600);
    var m = Math.floor((total % 3600) / 60);
    var s = total % 60;
    return h ? h + ':' + pad2(m) + ':' + pad2(s) : pad2(m) + ':' + pad2(s);
  }

  function fmtDuration(ms) {
    var total = Math.max(0, Math.round(ms / 1000));
    if (total < 60) return total + ' 秒';
    var m = Math.floor(total / 60);
    var s = total % 60;
    return s ? m + ' 分 ' + s + ' 秒' : m + ' 分';
  }

  function dateText(ts) {
    var d = new Date(ts);
    if (isNaN(d.getTime())) return '';
    return pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }

  function pct(hit, all) { return all ? Math.round((hit / all) * 100) : 0; }

  function db() { return global.QUIZDB || {}; }
  function storeApi() { return QZ.store || null; }

  function stage(name) {
    if (!view) return null;
    var found = null;
    var list = view.querySelectorAll('[data-stage]');
    Array.prototype.forEach.call(list, function (el) {
      var on = el.getAttribute('data-stage') === name;
      el.hidden = !on;
      if (on) found = el;
    });
    return found;
  }

  function scrollTop() {
    try {
      global.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      global.scrollTo(0, 0);
    }
  }

  /* ---------------- 题库访问 ---------------- */

  function paperEntries() {
    var out = [];
    var ds = db();
    Object.keys(ds).forEach(function (cid) {
      var course = ds[cid];
      if (!course || !Array.isArray(course.papers)) return;
      course.papers.forEach(function (paper) {
        if (!paper || !paper.id) return;
        out.push({ courseId: cid, paper: paper });
      });
    });
    return out;
  }

  function findPaper(paperId) {
    var entries = paperEntries();
    for (var i = 0; i < entries.length; i++) {
      if (entries[i].paper.id === paperId) return entries[i];
    }
    return null;
  }

  function typeSummary(qs) {
    var map = {};
    (qs || []).forEach(function (q) {
      var key = q && q.type ? q.type : 'single';
      map[key] = (map[key] || 0) + 1;
    });
    var parts = [];
    TYPE_ORDER.forEach(function (key) {
      if (map[key]) parts.push((TYPE_LABEL[key] || key) + ' ' + map[key]);
    });
    return parts.join(' · ');
  }

  /* ---------------- 题型与判分规则 ---------------- */

  /* 有效选项：剔除空白项，保留原始下标用于还原答案字母 */
  function filledOptions(q) {
    var out = [];
    var opts = (q && q.options) || [];
    for (var i = 0; i < opts.length; i++) {
      var text = opts[i] == null ? '' : String(opts[i]).trim();
      if (text) out.push({ i: i, text: text });
    }
    return out;
  }

  function letterIndex(q) {
    var ans = q && q.answer ? String(q.answer).trim().toUpperCase() : '';
    if (ans.length !== 1) return -1;
    var idx = LETTERS.indexOf(ans);
    if (idx < 0) return -1;
    var opts = (q && q.options) || [];
    if (idx >= opts.length) return -1;
    if (!String(opts[idx] == null ? '' : opts[idx]).trim()) return -1;
    return idx;
  }

  function judgeValue(q) {
    if (!q || q.type !== 'judge') return '';
    var ans = q.answer ? String(q.answer).trim().toUpperCase() : '';
    if (ans === 'T' || ans === 'TRUE' || ans === '对' || ans === '正确') return 'T';
    if (ans === 'F' || ans === 'FALSE' || ans === '错' || ans === '错误') return 'F';
    return '';
  }

  /* choice 自动判分 / judge 判断题 / manual 回忆式自评 */
  function modeOf(q) {
    if (!q) return 'manual';
    if (judgeValue(q)) return 'judge';
    if (filledOptions(q).length >= 2 && letterIndex(q) >= 0) return 'choice';
    return 'manual';
  }

  function answerTextOf(q) {
    if (!q) return '';
    if (q.answerText && String(q.answerText).trim()) return String(q.answerText).trim();
    var idx = letterIndex(q);
    if (idx >= 0) return LETTERS[idx] + '. ' + String(q.options[idx]).trim();
    var jv = judgeValue(q);
    if (jv) return jv === 'T' ? '正确' : '错误';
    return q.answer ? String(q.answer) : '（暂无参考答案）';
  }

  /* ---------------- 试卷列表 ---------------- */

  function historyText(paperId) {
    var st = storeApi();
    var hist = st ? st.getExam(paperId) : null;
    if (!hist || !hist.total) return '尚未参加';
    var parts = ['上次 ' + Math.round(hist.score) + '/' + hist.total, pct(hist.score, hist.total) + '%'];
    if (hist.usedMs) parts.push('用时 ' + fmtClock(hist.usedMs));
    if (hist.finishedAt) parts.push(dateText(hist.finishedAt));
    return parts.join(' · ');
  }

  function cardHTML(paper) {
    var qs = paper.questions || [];
    var st = storeApi();
    var hist = st ? st.getExam(paper.id) : null;
    return '<article class="card exam-card" data-paper="' + esc(paper.id) + '">' +
      '<div class="exam-name">' + esc(paper.name || paper.id) + '</div>' +
      '<div class="tiny dim">' + qs.length + ' 题' + (qs.length ? ' · ' + esc(typeSummary(qs)) : '') + '</div>' +
      '<div class="tiny muted" data-bind="' + esc(paper.id) + '-history">' + esc(historyText(paper.id)) + '</div>' +
      '<div class="quiz-actions" style="margin-top:4px">' +
        '<button class="btn btn-primary btn-sm" type="button" data-act="exam-start">' +
          (hist && hist.total ? '重新模考' : '开始模考') +
        '</button>' +
      '</div>' +
    '</article>';
  }

  function renderList() {
    var ds = db();
    var count = 0;
    Object.keys(ds).forEach(function (cid) {
      var course = ds[cid];
      var box = byBind('exam-grid-' + cid);
      if (!box) return;
      var papers = (course && course.papers) || [];
      if (!papers.length) {
        box.innerHTML = '';
        box.hidden = true;
        return;
      }
      box.hidden = false;
      box.innerHTML = papers.map(cardHTML).join('');
      count += papers.length;
    });
    return count;
  }

  function refreshList() {
    var ds = db();
    Object.keys(ds).forEach(function (cid) {
      var box = byBind('exam-grid-' + cid);
      if (!box) return;
      Array.prototype.forEach.call(box.querySelectorAll('[data-paper]'), function (card) {
        var pid = card.getAttribute('data-paper');
        var st = storeApi();
        var hist = st ? st.getExam(pid) : null;
        var note = card.querySelector('[data-bind="' + pid + '-history"]');
        if (note) note.textContent = historyText(pid);
        var btn = card.querySelector('[data-act="exam-start"]');
        if (btn) btn.textContent = hist && hist.total ? '重新模考' : '开始模考';
      });
    });
  }

  /* ---------------- 考试会话 ---------------- */

  function isAnswered(q) {
    if (!session || !q) return false;
    if (session.picks[q.id] != null) return true;
    var text = session.texts[q.id];
    return !!(text && String(text).trim());
  }

  function answeredCount() {
    if (!session) return 0;
    var n = 0;
    session.qs.forEach(function (q) { if (isAnswered(q)) n++; });
    return n;
  }

  function currentQ() { return session ? session.qs[session.idx] : null; }

  function elapsedMs() {
    if (!session) return 0;
    if (session.submitted) return session.usedMs;
    return Date.now() - session.startedAt;
  }

  function startTimer() {
    stopTimer();
    if (!session) return;
    var box = byBind('exam-timer');
    if (box) {
      box.hidden = false;
      var label = box.querySelector('span');
      if (label) label.textContent = session.limitMs ? '剩余' : '用时';
    }
    tick();
    tickId = global.setInterval(tick, TICK_MS);
  }

  function stopTimer() {
    if (tickId) {
      global.clearInterval(tickId);
      tickId = 0;
    }
  }

  function tick() {
    if (!session || session.submitted) return;
    var used = elapsedMs();
    var box = byBind('exam-timer');
    if (session.limitMs) {
      var left = Math.max(0, session.limitMs - used);
      setText('exam-timer-value', fmtClock(left));
      if (box) {
        box.classList.toggle('warn', left <= 300000 && left > 60000);
        box.classList.toggle('danger', left <= 60000);
      }
      if (left <= 0) {
        finish('timeout');
        return;
      }
    } else {
      setText('exam-timer-value', fmtClock(used));
    }
  }

  function start(paperId) {
    var entry = findPaper(paperId);
    if (!entry || !entry.paper || !(entry.paper.questions || []).length) {
      toast('这套试卷暂无可用题目');
      return false;
    }
    clearPending();
    session = {
      paperId: paperId,
      name: entry.paper.name || paperId,
      courseId: entry.courseId,
      qs: entry.paper.questions.slice(),
      idx: 0,
      picks: {},
      texts: {},
      marks: {},
      selfs: {},
      obj: null,
      startedAt: Date.now(),
      usedMs: 0,
      limitMs: 0,
      submitted: false,
      state: 'run',
      cardOpen: false
    };
    stage('exam-run');
    setText('exam-paper-name', session.name);
    setText('exam-answered', '已答 0');
    startTimer();
    renderRun();
    scrollTop();
    return true;
  }

  function renderRun() {
    if (!session) return;
    renderQuestion();
    renderBar();
    renderActions();
    if (session.cardOpen) renderCard();
  }

  function renderQuestion() {
    var q = currentQ();
    if (!q || !session) return;
    var mode = modeOf(q);
    var total = session.qs.length;
    var html = '<div class="q-tags">' +
      '<span class="tag">' + esc(TYPE_LABEL[q.type] || '题目') + '</span>' +
      '<span class="tiny dim">第 ' + (session.idx + 1) + ' / ' + total + ' 题</span>' +
      (session.marks[q.id] ? '<span class="tag bad">已标记</span>' : '') +
      '</div>' +
      '<div class="q-stem">' + esc(q.stem) + '</div>';

    if (mode === 'choice') {
      var picked = session.picks[q.id];
      html += '<div class="q-options">';
      filledOptions(q).forEach(function (opt) {
        html += '<button class="option' + (picked === opt.i ? ' picked' : '') + '" type="button" data-pick="' + opt.i + '">' +
          '<span class="key">' + LETTERS[opt.i] + '</span>' +
          '<span>' + esc(opt.text) + '</span>' +
        '</button>';
      });
      html += '</div>';
    } else if (mode === 'judge') {
      var jp = session.picks[q.id];
      html += '<div class="q-judge">' +
        '<button class="option' + (jp === 'T' ? ' picked' : '') + '" type="button" data-judge="T">正确</button>' +
        '<button class="option' + (jp === 'F' ? ' picked' : '') + '" type="button" data-judge="F">错误</button>' +
      '</div>';
    } else {
      html += '<textarea class="input-area" data-text="1" rows="4" placeholder="在此作答，也可以留空，交卷后按参考答案自评">' +
        esc(session.texts[q.id] || '') +
      '</textarea>';
    }

    setHTML('exam-card-slot', html);
  }

  function renderBar() {
    if (!session) return;
    var total = session.qs.length;
    setText('exam-count', (session.idx + 1) + ' / ' + total);
    var bar = byBind('exam-progress');
    if (bar) bar.style.width = Math.round(((session.idx + 1) / total) * 100) + '%';
    setText('exam-answered', '已答 ' + answeredCount());
  }

  function renderActions() {
    if (!session) return;
    var prev = view.querySelector('[data-act="prev"]');
    var next = view.querySelector('[data-act="next"]');
    if (prev) prev.disabled = session.idx <= 0;
    if (next) {
      next.disabled = session.idx >= session.qs.length - 1;
      next.textContent = session.idx >= session.qs.length - 1 ? '已到末题' : '下一题';
    }
    var mark = view.querySelector('[data-act="exam-mark"]');
    var q = currentQ();
    if (mark && q) mark.textContent = session.marks[q.id] ? '取消标记' : '标记';
    var card = view.querySelector('[data-act="answer-card"]');
    if (card) card.textContent = session.cardOpen ? '收起' : '答题卡';
  }

  function renderCard() {
    if (!session) return;
    var box = byBind('exam-grid');
    if (!box) return;
    box.hidden = !session.cardOpen;
    if (!session.cardOpen) return;
    var html = '';
    session.qs.forEach(function (q, i) {
      var cls = 'cell';
      if (isAnswered(q)) cls += ' answered';
      if (session.marks[q.id]) cls += ' marked';
      if (i === session.idx) cls += ' cur';
      html += '<button class="' + cls + '" type="button" data-cell="' + i + '">' + (i + 1) + '</button>';
    });
    box.innerHTML = html;
  }

  function goto(index) {
    if (!session) return;
    if (index < 0 || index >= session.qs.length) return;
    session.idx = index;
    renderRun();
  }

  function pickChoice(idx) {
    if (!session || session.submitted) return;
    var q = currentQ();
    if (!q) return;
    if (session.picks[q.id] === idx) delete session.picks[q.id];
    else session.picks[q.id] = idx;
    renderQuestion();
    renderBar();
    if (session.cardOpen) renderCard();
  }

  function pickJudge(val) {
    if (!session || session.submitted) return;
    var q = currentQ();
    if (!q) return;
    if (session.picks[q.id] === val) delete session.picks[q.id];
    else session.picks[q.id] = val;
    renderQuestion();
    renderBar();
    if (session.cardOpen) renderCard();
  }

  function onInput(e) {
    var flag = e.target && e.target.getAttribute && e.target.getAttribute('data-text');
    if (!flag || !session || session.submitted) return;
    var q = currentQ();
    if (!q) return;
    session.texts[q.id] = e.target.value;
    renderBar();
    if (session.cardOpen) renderCard();
  }

  function toggleMark() {
    if (!session) return;
    var q = currentQ();
    if (!q) return;
    if (session.marks[q.id]) delete session.marks[q.id];
    else session.marks[q.id] = true;
    renderQuestion();
    renderActions();
    if (session.cardOpen) renderCard();
  }

  function toggleCard() {
    if (!session) return;
    session.cardOpen = !session.cardOpen;
    renderCard();
    renderActions();
  }

  function clearPending() {
    pendingSubmit = 0;
    if (pendingTimer) {
      global.clearTimeout(pendingTimer);
      pendingTimer = 0;
    }
  }


  /* ---------------- 交卷与判分 ---------------- */

  function pickText(q) {
    if (!session || !q) return '';
    var pick = session.picks[q.id];
    if (pick == null) return '';
    if (pick === 'T') return '正确';
    if (pick === 'F') return '错误';
    if (typeof pick === 'number') {
      var opt = ((q.options || [])[pick] || '').toString().trim();
      return LETTERS[pick] + '. ' + opt;
    }
    return '';
  }

  function requestSubmit() {
    if (!session || session.submitted) return;
    var miss = session.qs.length - answeredCount();
    if (miss > 0 && !pendingSubmit) {
      pendingSubmit = 1;
      toast('还有 ' + miss + ' 题未作答，再点一次交卷确认');
      pendingTimer = global.setTimeout(clearPending, 5000);
      return;
    }
    finish('manual');
  }

  function finish(reason) {
    if (!session || session.submitted) return;
    session.usedMs = elapsedMs();
    session.submitted = true;
    session.state = 'result';
    stopTimer();
    clearPending();

    var objTotal = 0;
    var objHit = 0;
    var detail = {};
    var st = storeApi();

    session.qs.forEach(function (q) {
      var mode = modeOf(q);
      var ok = null;
      if (mode === 'choice') {
        objTotal++;
        ok = session.picks[q.id] === letterIndex(q);
        if (ok) objHit++;
      } else if (mode === 'judge') {
        objTotal++;
        ok = session.picks[q.id] === judgeValue(q);
        if (ok) objHit++;
      }
      if (ok == null) {
        detail[q.id] = 'self';
        return;
      }
      detail[q.id] = ok ? 'right' : 'wrong';
      if (st) {
        st.updateAnswer(q.id, {
          courseId: session.courseId,
          type: q.type || '',
          userAnswer: pickText(q),
          result: ok ? 'right' : 'wrong'
        });
        st.recordDaily(ok ? 'right' : 'wrong');
      }
    });

    session.obj = { hit: objHit, total: objTotal };

    if (st) {
      st.putExam(session.paperId, {
        score: objHit,
        total: objTotal,
        usedMs: session.usedMs,
        finishedAt: Date.now(),
        detail: detail
      });
    }

    refreshList();
    stage('exam-result');
    renderResult(reason);
    scrollTop();
  }

  /* ---------------- 成绩与逐题回顾 ---------------- */

  function selfCounts() {
    var counts = { right: 0, half: 0, wrong: 0 };
    if (!session) return counts;
    session.qs.forEach(function (q) {
      if (modeOf(q) !== 'manual') return;
      var v = session.selfs[q.id];
      if (counts[v] != null) counts[v]++;
    });
    return counts;
  }

  function renderScoreGrid() {
    if (!session) return;
    var obj = session.obj || { hit: 0, total: 0 };
    var c = selfCounts();
    var cells = [
      ['客观题', obj.total ? obj.hit + '/' + obj.total : '—'],
      ['自评会了', c.right],
      ['自评模糊', c.half],
      ['自评不会', c.wrong]
    ];
    setHTML('result-score-grid', cells.map(function (row) {
      return '<div class="stat-cell">' +
        '<div class="stat-label">' + esc(row[0]) + '</div>' +
        '<div class="stat-value">' + esc(row[1]) + '</div>' +
      '</div>';
    }).join(''));
  }

  function selfBtn(qid, kind, label) {
    var on = !!(session && session.selfs[qid] === kind);
    var cls = kind === 'right' ? 's-ok' : (kind === 'half' ? 's-mid' : 's-bad');
    return '<button class="self-btn ' + cls + (on ? ' active' : '') + '" type="button" ' +
      'data-self="' + kind + '" data-qid="' + esc(qid) + '" aria-pressed="' + (on ? 'true' : 'false') + '">' +
      label + '</button>';
  }

  function verdictOf(q) {
    var mode = modeOf(q);
    if (mode === 'manual') {
      var self = session.selfs[q.id];
      if (self === 'right') return { text: '自评会了', cls: ' ok' };
      if (self === 'half') return { text: '自评模糊', cls: '' };
      if (self === 'wrong') return { text: '自评不会', cls: ' bad' };
      return { text: '待自评', cls: '' };
    }
    var ok = mode === 'choice'
      ? session.picks[q.id] === letterIndex(q)
      : session.picks[q.id] === judgeValue(q);
    return ok ? { text: '正确', cls: ' ok' } : { text: '错误', cls: ' bad' };
  }

  function renderReview() {
    if (!session) return;
    var html = session.qs.map(function (q, i) {
      var mode = modeOf(q);
      var verdict = verdictOf(q);
      var mine = mode === 'manual'
        ? (session.texts[q.id] || '未作答')
        : (pickText(q) || '未作答');
      var block = '<div class="list-item" data-review="' + esc(q.id) + '" ' +
        'style="flex-direction:column;align-items:stretch;gap:8px">' +
        '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">' +
          '<span class="tag">第 ' + (i + 1) + ' 题</span>' +
          '<span class="tiny dim">' + esc(TYPE_LABEL[q.type] || '题目') + '</span>' +
          '<span class="tag' + verdict.cls + '">' + verdict.text + '</span>' +
          '<span style="flex:1"></span>' +
          '<button class="btn btn-sm" type="button" data-jump="' + esc(q.id) + '">重做</button>' +
        '</div>' +
        '<div class="tiny" style="line-height:1.65">' + esc(truncate(q.stem, 140)) + '</div>' +
        '<div class="tiny dim">你的作答：' + esc(truncate(mine, 90)) + '</div>' +
        '<div class="tiny dim">参考答案：' + esc(truncate(answerTextOf(q), 160)) + '</div>';
      if (mode === 'manual') {
        block += '<div class="self-row">' +
          selfBtn(q.id, 'right', '会了') +
          selfBtn(q.id, 'half', '模糊') +
          selfBtn(q.id, 'wrong', '不会') +
        '</div>';
      }
      return block + '</div>';
    }).join('');
    setHTML('result-review', html);
  }

  function renderResultActions() {
    var grid = byBind('result-score-grid');
    if (!grid || !grid.parentNode) return;
    var host = grid.parentNode;
    var old = host.querySelector('[data-result-actions]');
    if (old) host.removeChild(old);
    var box = document.createElement('div');
    box.setAttribute('data-result-actions', '1');
    box.style.cssText = 'display:flex;gap:10px;justify-content:center;margin-top:18px;flex-wrap:wrap';
    box.innerHTML =
      '<button class="btn" type="button" data-act="exam-back">返回试卷列表</button>' +
      '<button class="btn btn-primary" type="button" data-act="exam-again">再考一次</button>';
    host.insertBefore(box, grid.nextSibling);
  }

  function renderResult(reason) {
    if (!session) return;
    var obj = session.obj || { hit: 0, total: 0 };
    setText('result-paper-name', session.name);
    var rate = obj.total ? pct(obj.hit, obj.total) + '%' : '--';
    var rateEl = byBind('result-rate');
    if (rateEl) rateEl.textContent = rate;
    var meta = obj.total
      ? '客观题答对 ' + obj.hit + ' / ' + obj.total
      : '本卷以主观题为主，按自评计';
    meta += ' · 用时 ' + fmtClock(session.usedMs) + ' · 共 ' + session.qs.length + ' 题';
    if (reason === 'timeout') meta = '考试时间到，已自动交卷 · ' + meta;
    setText('result-meta', meta);
    renderScoreGrid();
    renderReview();
    renderResultActions();
  }

  function setSelf(qid, kind) {
    if (!session || !qid) return;
    var q = null;
    session.qs.forEach(function (item) { if (item.id === qid) q = item; });
    if (!q) return;
    var next = session.selfs[qid] === kind ? '' : kind;
    if (next) session.selfs[qid] = next;
    else delete session.selfs[qid];
    var st = storeApi();
    if (st && next) {
      st.updateAnswer(qid, {
        courseId: session.courseId,
        type: q.type || '',
        userAnswer: session.texts[qid] || '',
        result: next
      });
      st.recordDaily(next);
    }
    renderReview();
    renderScoreGrid();
  }

  function jumpPractice(qid) {
    var pr = QZ.practice;
    if (!pr || typeof pr.startList !== 'function') {
      toast('练习模块尚未就绪');
      return;
    }
    pr.startList([qid], {
      courseId: session ? session.courseId : '',
      mode: 'custom',
      emptyText: '该题已不在题库中'
    });
  }

  /* ---------------- 事件与路由 ---------------- */

  var ATTRS = ['data-act', 'data-pick', 'data-judge', 'data-cell', 'data-self', 'data-jump'];

  function closestOf(node, attrs) {
    var el = node;
    while (el && el !== view && el.nodeType === 1) {
      for (var i = 0; i < attrs.length; i++) {
        if (el.hasAttribute(attrs[i])) return el;
      }
      el = el.parentNode;
    }
    return null;
  }

  function onClick(e) {
    if (!view) return;
    var hit = closestOf(e.target, ATTRS);
    if (!hit) return;

    var pick = hit.getAttribute('data-pick');
    if (pick != null && pick !== '') { pickChoice(Number(pick)); return; }

    var judge = hit.getAttribute('data-judge');
    if (judge) { pickJudge(judge); return; }

    var cell = hit.getAttribute('data-cell');
    if (cell != null && cell !== '') { goto(Number(cell)); return; }

    var jump = hit.getAttribute('data-jump');
    if (jump) { jumpPractice(jump); return; }

    var self = hit.getAttribute('data-self');
    if (self) { setSelf(hit.getAttribute('data-qid'), self); return; }

    var act = hit.getAttribute('data-act');
    if (!act) return;

    if (act === 'exam-start') {
      var card = hit.closest ? hit.closest('[data-paper]') : null;
      var pid = card ? card.getAttribute('data-paper') : '';
      if (pid) start(pid);
      return;
    }
    if (act === 'prev') { goto((session ? session.idx : 0) - 1); return; }
    if (act === 'next') { goto((session ? session.idx : 0) + 1); return; }
    if (act === 'exam-mark') { toggleMark(); return; }
    if (act === 'answer-card') { toggleCard(); return; }
    if (act === 'submit') { requestSubmit(); return; }
    if (act === 'exam-back') {
      stopTimer();
      session = null;
      renderList();
      stage('exam-list');
      scrollTop();
      return;
    }
    if (act === 'exam-again') {
      var again = session ? session.paperId : '';
      stopTimer();
      session = null;
      if (again) start(again);
      return;
    }
  }

  function onKeyDown(e) {
    if (!session || session.submitted || !view || view.hidden) return;
    var tag = e.target && e.target.tagName ? e.target.tagName.toLowerCase() : '';
    if (tag === 'textarea' || tag === 'input') return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    var q = currentQ();
    if (!q) return;

    if (e.key === 'ArrowLeft') { goto(session.idx - 1); e.preventDefault(); return; }
    if (e.key === 'ArrowRight') { goto(session.idx + 1); e.preventDefault(); return; }

    var mode = modeOf(q);
    if (mode === 'choice') {
      var key = String(e.key || '').toUpperCase();
      var target = LETTERS.indexOf(key);
      if (target < 0 && /^[1-8]$/.test(e.key)) target = Number(e.key) - 1;
      if (target < 0) return;
      var exists = filledOptions(q).some(function (opt) { return opt.i === target; });
      if (!exists) return;
      pickChoice(target);
      e.preventDefault();
      return;
    }
    if (mode === 'judge') {
      var low = String(e.key || '').toLowerCase();
      if (e.key === '1' || low === 't') { pickJudge('T'); e.preventDefault(); return; }
      if (e.key === '2' || low === 'f') { pickJudge('F'); e.preventDefault(); return; }
    }
  }

  function currentViewName() {
    var hash = String(global.location.hash || '');
    var name = hash.replace(/^#\/?/, '').split('?')[0];
    return name || 'home';
  }

  function route() {
    if (!view) return;
    if (currentViewName() !== 'exam') {
      stopTimer();
      return;
    }
    if (session && session.state === 'run' && !session.submitted) {
      stage('exam-run');
      setText('exam-paper-name', session.name);
      startTimer();
      renderRun();
      return;
    }
    if (session && session.state === 'result') {
      stage('exam-result');
      renderResult('');
      return;
    }
    renderList();
    stage('exam-list');
  }

  function boot() {
    view = document.getElementById('view-exam');
    if (!view) return;
    view.addEventListener('click', onClick);
    view.addEventListener('input', onInput);
    global.addEventListener('keydown', onKeyDown);
    global.addEventListener('hashchange', route);
    renderList();
    route();
  }

  QZ.exam = {
    boot: boot,
    render: renderList,
    route: route,
    start: start,
    current: function () { return session; }
  };

  function tryBoot() {
    if (!view) boot();
  }

  tryBoot();
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', tryBoot);
  }
  global.addEventListener('load', tryBoot);

})(window);
