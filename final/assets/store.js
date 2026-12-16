/* ============================================================
   QZ.store · 本地存档层
   全站唯一的 localStorage 出入口，存储键固定为 qz_state_v1
   对外只暴露 QZ.store，内部状态不挂在 window 上
   ============================================================ */
(function (global) {
  'use strict';

  var QZ = global.QZ = global.QZ || {};

  var KEY = 'qz_state_v1';
  var BROKEN_KEY = 'qz_state_v1_broken';
  var VERSION = 1;
  var SAVE_DELAY = 160;

  var available = (function () {
    try {
      var probe = '__qz_probe__';
      global.localStorage.setItem(probe, '1');
      global.localStorage.removeItem(probe);
      return true;
    } catch (err) {
      return false;
    }
  })();

  var memoryBlob = null;   // localStorage 不可用时的内存副本
  var state = null;
  var timer = null;

  /* ---------------- 基础工具 ---------------- */

  function isObj(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }
  function isStr(v) { return typeof v === 'string'; }
  function num(v, fallback) { return typeof v === 'number' && isFinite(v) ? v : fallback; }

  function dayKey(d) {
    var dt = d || new Date();
    var m = dt.getMonth() + 1;
    var day = dt.getDate();
    return dt.getFullYear() + '-' + (m < 10 ? '0' + m : m) + '-' + (day < 10 ? '0' + day : day);
  }

  function dayGap(from, to) {
    var a = String(from).split('-');
    var b = String(to).split('-');
    if (a.length !== 3 || b.length !== 3) return 0;
    var ta = new Date(+a[0], +a[1] - 1, +a[2]).getTime();
    var tb = new Date(+b[0], +b[1] - 1, +b[2]).getTime();
    return Math.round((tb - ta) / 86400000);
  }

  function uniq(list) {
    var seen = {};
    var out = [];
    list.forEach(function (item) {
      if (!isStr(item) || seen[item]) return;
      seen[item] = true;
      out.push(item);
    });
    return out;
  }

  /* ---------------- 结构与升级 ---------------- */

  function defaults() {
    return {
      version: VERSION,
      settings: {
        theme: 'auto',
        fontSize: 'm',
        autoNext: false,
        defaultCount: 20,
        wrongRemoveStreak: 2
      },
      progress: {},
      answers: {},
      favorites: [],
      flagged: [],
      exams: {},
      stats: {
        daily: {},
        streakDays: 0,
        lastActiveDate: ''
      }
    };
  }

  /* 任何字段缺失或越界都回落到默认值，保证旧存档可以直接升级 */
  function migrate(raw) {
    var s = defaults();
    if (!isObj(raw)) return s;

    if (isObj(raw.settings)) {
      var t = raw.settings.theme;
      s.settings.theme = (t === 'light' || t === 'dark') ? t : 'auto';
      var f = raw.settings.fontSize;
      s.settings.fontSize = (f === 's' || f === 'l') ? f : 'm';
      s.settings.autoNext = raw.settings.autoNext === true;
      s.settings.defaultCount = [10, 20, 50].indexOf(raw.settings.defaultCount) >= 0 ? raw.settings.defaultCount : 20;
      s.settings.wrongRemoveStreak = [1, 2, 3].indexOf(raw.settings.wrongRemoveStreak) >= 0 ? raw.settings.wrongRemoveStreak : 2;
    }

    if (isObj(raw.progress)) {
      Object.keys(raw.progress).forEach(function (cid) {
        var p = raw.progress[cid];
        if (!isObj(p)) return;
        s.progress[cid] = {
          lastIndex: Math.max(0, Math.round(num(p.lastIndex, 0))),
          lastMode: isStr(p.lastMode) ? p.lastMode : 'seq',
          lastType: isStr(p.lastType) ? p.lastType : 'all',
          lastList: Array.isArray(p.lastList) ? uniq(p.lastList) : [],
          updatedAt: num(p.updatedAt, 0)
        };
      });
    }

    if (isObj(raw.answers)) {
      Object.keys(raw.answers).forEach(function (qid) {
        var a = raw.answers[qid];
        if (!isObj(a)) return;
        var last = a.lastResult;
        s.answers[qid] = {
          courseId: isStr(a.courseId) ? a.courseId : '',
          type: isStr(a.type) ? a.type : '',
          times: Math.max(0, Math.round(num(a.times, 0))),
          lastResult: (last === 'right' || last === 'half' || last === 'wrong') ? last : '',
          streak: Math.max(0, Math.round(num(a.streak, 0))),
          correctCount: Math.max(0, Math.round(num(a.correctCount, 0))),
          wrongCount: Math.max(0, Math.round(num(a.wrongCount, 0))),
          userAnswer: isStr(a.userAnswer) ? a.userAnswer : '',
          updatedAt: num(a.updatedAt, 0)
        };
      });
    }

    if (Array.isArray(raw.favorites)) s.favorites = uniq(raw.favorites);
    if (Array.isArray(raw.flagged)) s.flagged = uniq(raw.flagged);

    if (isObj(raw.exams)) {
      Object.keys(raw.exams).forEach(function (pid) {
        var e = raw.exams[pid];
        if (!isObj(e)) return;
        s.exams[pid] = {
          score: num(e.score, 0),
          total: num(e.total, 0),
          usedMs: num(e.usedMs, 0),
          finishedAt: num(e.finishedAt, 0),
          detail: isObj(e.detail) ? e.detail : {}
        };
      });
    }

    if (isObj(raw.stats)) {
      if (isObj(raw.stats.daily)) {
        Object.keys(raw.stats.daily).forEach(function (day) {
          var d = raw.stats.daily[day];
          if (!isObj(d)) return;
          s.stats.daily[day] = {
            done: Math.max(0, Math.round(num(d.done, 0))),
            correct: Math.max(0, Math.round(num(d.correct, 0)))
          };
        });
      }
      s.stats.streakDays = Math.max(0, Math.round(num(raw.stats.streakDays, 0)));
      s.stats.lastActiveDate = isStr(raw.stats.lastActiveDate) ? raw.stats.lastActiveDate : '';
    }

    return s;
  }

  /* ---------------- 读写 ---------------- */

  function readRaw() {
    if (!available) return memoryBlob;
    var txt = null;
    try {
      txt = global.localStorage.getItem(KEY);
    } catch (err) {
      return null;
    }
    if (!txt) return null;
    try {
      return JSON.parse(txt);
    } catch (err) {
      // 存档损坏：挪到旁路键位留档，主键回落到空存档
      try {
        global.localStorage.setItem(BROKEN_KEY, txt);
      } catch (e) { /* 忽略容量问题 */ }
      return null;
    }
  }

  function flush() {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    if (!state) return;
    var txt;
    try {
      txt = JSON.stringify(state);
    } catch (err) {
      return;
    }
    if (!available) {
      memoryBlob = JSON.parse(txt);
      return;
    }
    try {
      global.localStorage.setItem(KEY, txt);
    } catch (err) {
      // 容量不足或权限被收回：退化为内存存储，保证本次会话仍可用
      available = false;
      publicApi.available = false;
      memoryBlob = JSON.parse(txt);
    }
  }

  function schedule() {
    if (timer) clearTimeout(timer);
    timer = setTimeout(function () {
      timer = null;
      flush();
    }, SAVE_DELAY);
  }

  /* ---------------- 对外 API ---------------- */

  function getState() { return state; }

  function updateAnswer(qid, patch) {
    if (!isStr(qid) || !qid) return null;
    var p = isObj(patch) ? patch : {};
    var cur = state.answers[qid] || {
      courseId: '',
      type: '',
      times: 0,
      lastResult: '',
      streak: 0,
      correctCount: 0,
      wrongCount: 0,
      userAnswer: '',
      updatedAt: 0
    };
    var result = p.result;

    cur.times += 1;
    if (result === 'right' || result === 'half' || result === 'wrong') {
      cur.lastResult = result;
      if (result === 'right') {
        cur.correctCount += 1;
        cur.streak += 1;
      } else {
        cur.wrongCount += 1;
        cur.streak = 0;
      }
    }
    if (isStr(p.courseId) && p.courseId) cur.courseId = p.courseId;
    if (isStr(p.type) && p.type) cur.type = p.type;
    if (isStr(p.userAnswer)) cur.userAnswer = p.userAnswer;
    cur.updatedAt = Date.now();

    state.answers[qid] = cur;
    schedule();
    return cur;
  }

  function toggleFav(qid) {
    if (!isStr(qid) || !qid) return false;
    var i = state.favorites.indexOf(qid);
    var on;
    if (i >= 0) {
      state.favorites.splice(i, 1);
      on = false;
    } else {
      state.favorites.push(qid);
      on = true;
    }
    schedule();
    return on;
  }

  function toggleFlag(qid) {
    if (!isStr(qid) || !qid) return false;
    var i = state.flagged.indexOf(qid);
    var on;
    if (i >= 0) {
      state.flagged.splice(i, 1);
      on = false;
    } else {
      state.flagged.push(qid);
      on = true;
    }
    schedule();
    return on;
  }

  function isFav(qid) { return state.favorites.indexOf(qid) >= 0; }
  function isFlagged(qid) { return state.flagged.indexOf(qid) >= 0; }

  function recordDaily(result) {
    var key = dayKey();
    var day = state.stats.daily[key] || { done: 0, correct: 0 };
    day.done += 1;
    if (result === 'right') day.correct += 1;
    state.stats.daily[key] = day;

    var st = state.stats;
    if (st.lastActiveDate !== key) {
      if (!st.lastActiveDate) {
        st.streakDays = 1;
      } else {
        st.streakDays = dayGap(st.lastActiveDate, key) === 1 ? (st.streakDays || 0) + 1 : 1;
      }
      st.lastActiveDate = key;
    }
    schedule();
    return day;
  }

  function setProgress(courseId, patch) {
    if (!isStr(courseId) || !courseId) return null;
    var p = state.progress[courseId] || { lastIndex: 0, lastMode: 'seq', lastType: 'all', lastList: [], updatedAt: 0 };
    var src = isObj(patch) ? patch : {};
    if (typeof src.lastIndex === 'number') p.lastIndex = Math.max(0, Math.round(src.lastIndex));
    if (isStr(src.lastMode)) p.lastMode = src.lastMode;
    if (isStr(src.lastType)) p.lastType = src.lastType;
    if (Array.isArray(src.lastList)) p.lastList = uniq(src.lastList);
    p.updatedAt = Date.now();
    state.progress[courseId] = p;
    schedule();
    return p;
  }

  function getExam(paperId) {
    return state.exams[paperId] || null;
  }

  function putExam(paperId, data) {
    if (!isStr(paperId) || !paperId) return null;
    var src = isObj(data) ? data : {};
    var e = {
      score: num(src.score, 0),
      total: num(src.total, 0),
      usedMs: num(src.usedMs, 0),
      finishedAt: num(src.finishedAt, Date.now()),
      detail: isObj(src.detail) ? src.detail : {}
    };
    state.exams[paperId] = e;
    schedule();
    return e;
  }

  function setSetting(key, value) {
    if (!isStr(key) || !key) return null;
    state.settings[key] = value;
    schedule();
    return value;
  }

  function getWrongIds() {
    var threshold = state.settings.wrongRemoveStreak || 2;
    var out = [];
    Object.keys(state.answers).forEach(function (qid) {
      var a = state.answers[qid];
      if (!a || !a.wrongCount) return;
      if (a.lastResult === 'right' && a.streak >= threshold) return;
      out.push(qid);
    });
    return out;
  }

  function exportJSON() {
    return JSON.stringify(state, null, 2);
  }

  function mergeStates(base, incoming) {
    var out = base;

    Object.keys(incoming.answers).forEach(function (qid) {
      var mine = out.answers[qid];
      var theirs = incoming.answers[qid];
      if (!mine || (theirs.updatedAt || 0) >= (mine.updatedAt || 0)) out.answers[qid] = theirs;
    });

    out.favorites = uniq(out.favorites.concat(incoming.favorites));
    out.flagged = uniq(out.flagged.concat(incoming.flagged));

    Object.keys(incoming.progress).forEach(function (cid) {
      var mine = out.progress[cid];
      var theirs = incoming.progress[cid];
      if (!mine || (theirs.updatedAt || 0) >= (mine.updatedAt || 0)) out.progress[cid] = theirs;
    });

    Object.keys(incoming.exams).forEach(function (pid) {
      var mine = out.exams[pid];
      var theirs = incoming.exams[pid];
      if (!mine || (theirs.finishedAt || 0) >= (mine.finishedAt || 0)) out.exams[pid] = theirs;
    });

    Object.keys(incoming.stats.daily).forEach(function (day) {
      var mine = out.stats.daily[day] || { done: 0, correct: 0 };
      var theirs = incoming.stats.daily[day];
      out.stats.daily[day] = {
        done: Math.max(mine.done, theirs.done),
        correct: Math.max(mine.correct, theirs.correct)
      };
    });

    if ((incoming.stats.lastActiveDate || '') > (out.stats.lastActiveDate || '')) {
      out.stats.lastActiveDate = incoming.stats.lastActiveDate;
    }
    out.stats.streakDays = Math.max(out.stats.streakDays || 0, incoming.stats.streakDays || 0);

    return out;
  }

  function importJSON(raw, mode) {
    var data;
    try {
      data = isStr(raw) ? JSON.parse(raw) : raw;
    } catch (err) {
      return { ok: false, error: '存档内容不是合法 JSON' };
    }
    if (!isObj(data)) return { ok: false, error: '存档内容不是对象' };

    var incoming = migrate(data);
    if (mode === 'replace') {
      state = incoming;
    } else {
      state = mergeStates(state, incoming);
    }
    flush();
    return { ok: true, mode: mode === 'replace' ? 'replace' : 'merge' };
  }

  function reset() {
    state = defaults();
    flush();
    return state;
  }

  var publicApi = {
    version: VERSION,
    key: KEY,
    available: available,
    todayKey: dayKey,
    getState: getState,
    save: schedule,
    flush: flush,
    updateAnswer: updateAnswer,
    toggleFav: toggleFav,
    toggleFlag: toggleFlag,
    isFav: isFav,
    isFlagged: isFlagged,
    recordDaily: recordDaily,
    setProgress: setProgress,
    getExam: getExam,
    putExam: putExam,
    setSetting: setSetting,
    getWrongIds: getWrongIds,
    exportJSON: exportJSON,
    importJSON: importJSON,
    reset: reset
  };

  QZ.store = publicApi;

  state = migrate(readRaw());
  flush();

  global.addEventListener('pagehide', flush);
  global.addEventListener('beforeunload', flush);
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden') flush();
  });
})(window);
