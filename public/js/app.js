import {
  setSoundEnabled,
  playCorrect,
  playWrong,
  playFinish,
  playTick,
} from './audio.js';
import {
  defaultState,
  loadState,
  saveState,
  pruneQuestionRefs,
  recordAnswer,
  recordOralSelfGrade,
  getTopicPct,
  getTodayCount,
  getTodayPct,
  todayKey,
  exportBackup,
  parseBackup,
} from './storage.js';
import {
  presentQuestion,
  filterPool,
  pickNextEndless,
  buildExamTicket,
  pickOralPair,
  getDynamicWeakTopics,
  formatTimer,
} from './engine.js';

const TYPE_LABELS = {
  fact: 'Факт',
  date: 'Дата',
  term: 'Термин',
  person: 'Личность',
  cause: 'Причина',
  compare: 'Сравнение',
  trap: 'Ловушка',
  chrono: 'Порядок',
  quote: 'Формула',
  except: 'Исключение',
};

const DIFF_LABELS = {
  1: 'База',
  2: 'Средняя',
  3: 'Сложная',
};

const KEY_LETTERS = ['А', 'Б', 'В', 'Г'];

let QUESTIONS = [];
let VALID_Q_IDS = new Set();
let TOPICS_DATA = null;
let TOPIC_MAP = new Map();
let state = loadState();

let currentView = 'home';
let quiz = null;
let sprintTimerId = null;
let sprintAdvanceId = null;
let oralTimerId = null;
let toastTimerId = null;
let lastFocusedEl = null;

// Состояние представлений
let selectedTicketId = null;
let guideTab = 'topics';       // 'topics' | 'anchors' | 'tables'
let guideDepth = 'simple';     // 'simple' | 'full'
let guideQuery = '';
let guideBlock = 0;            // 0 = все, -1 = слабые 6, 1..6 = блок
let drawerTopicId = null;
let drawerDepth = 'simple';
let oralMode = 'mixed';        // 'mixed' | 'any' | 'weak'
let confirmResetArmed = false;

const root = document.getElementById('app-root');

function esc(s) {
  return String(s ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function fmtNum(n) {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '\u00A0');
}

function pluralRu(n, one, few, many) {
  const m100 = Math.abs(n) % 100;
  const m10 = m100 % 10;
  if (m100 >= 11 && m100 <= 14) return many;
  if (m10 === 1) return one;
  if (m10 >= 2 && m10 <= 4) return few;
  return many;
}

function showToast(msg) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimerId);
  toastTimerId = setTimeout(() => {
    el.hidden = true;
  }, 2400);
}

function syncHeaderControls() {
  const streakEl = document.getElementById('top-streak');
  const streakVal = document.getElementById('top-streak-val');
  if (streakVal) streakVal.textContent = String(state.streak);
  if (streakEl) streakEl.classList.toggle('is-hot', state.streak >= 5);

  const on = document.getElementById('icon-sound-on');
  const off = document.getElementById('icon-sound-off');
  if (on && off) {
    on.hidden = !state.sound;
    off.hidden = state.sound;
  }
  const soundBtn = document.getElementById('btn-sound');
  if (soundBtn) soundBtn.setAttribute('aria-pressed', String(Boolean(state.sound)));

  const isDark = document.documentElement.dataset.theme === 'dark';
  const td = document.getElementById('icon-theme-dark');
  const tl = document.getElementById('icon-theme-light');
  if (td && tl) {
    td.hidden = isDark;
    tl.hidden = !isDark;
  }
  const themeBtn = document.getElementById('btn-theme');
  if (themeBtn) themeBtn.setAttribute('aria-pressed', String(isDark));

  document.querySelectorAll('[data-nav]').forEach((btn) => {
    const target = btn.getAttribute('data-nav');
    const active = target === currentView || (currentView === 'quiz' && target === 'home');
    btn.classList.toggle('is-active', active);
    if (active) btn.setAttribute('aria-current', 'page');
    else btn.removeAttribute('aria-current');
  });
}

function getCountdownLabel() {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const examDay = new Date(2026, 11, 23); // 23 декабря 2026
  const diff = Math.round((examDay - today) / 86400000);
  if (diff > 1) return `До 23 дек: ${diff} дн.`;
  if (diff === 1) return 'Завтра · 23 дек';
  if (diff === 0) return 'Сегодня · 23 дек';
  return 'Зачёт · свободный режим';
}

function getOverallPct() {
  if (!state.totalAnswered) return 0;
  return Math.round((state.totalCorrect / state.totalAnswered) * 100);
}

function getUniqueSeenCount() {
  if (!VALID_Q_IDS.size) return Object.keys(state.qStats).length;
  let count = 0;
  for (const k of Object.keys(state.qStats)) {
    if (VALID_Q_IDS.has(Number(k))) count += 1;
  }
  return count;
}

function getTopicCountMap() {
  const m = new Map();
  for (const q of QUESTIONS) {
    m.set(q.t, (m.get(q.t) || 0) + 1);
  }
  return m;
}

function getWeakList() {
  return getDynamicWeakTopics(state, TOPICS_DATA ? TOPICS_DATA.weakTopics : [3, 14, 17, 18, 22, 26]);
}

function stopTimers() {
  if (sprintTimerId) {
    clearInterval(sprintTimerId);
    sprintTimerId = null;
  }
  if (sprintAdvanceId) {
    clearTimeout(sprintAdvanceId);
    sprintAdvanceId = null;
  }
  if (oralTimerId) {
    clearInterval(oralTimerId);
    oralTimerId = null;
  }
}

function navigate(view) {
  if (view !== 'quiz') {
    if (sprintTimerId) {
      clearInterval(sprintTimerId);
      sprintTimerId = null;
    }
    if (sprintAdvanceId) {
      clearTimeout(sprintAdvanceId);
      sprintAdvanceId = null;
    }
  }
  if (view !== 'oral' && oralTimerId) {
    clearInterval(oralTimerId);
    oralTimerId = null;
  }
  const toastEl = document.getElementById('toast');
  if (toastEl) toastEl.hidden = true;
  currentView = view;
  confirmResetArmed = false;
  syncHeaderControls();
  render();
  window.scrollTo({ top: 0, behavior: 'auto' });
}

function openDrawer(topicId, depth = 'simple') {
  const t = TOPIC_MAP.get(Number(topicId));
  if (!t) return;
  lastFocusedEl = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  drawerTopicId = t.id;
  drawerDepth = depth;
  renderDrawer();
  document.getElementById('drawer-backdrop').hidden = false;
  document.getElementById('topic-drawer').hidden = false;
  document.getElementById('drawer-close').focus();
}

function closeDrawer() {
  document.getElementById('drawer-backdrop').hidden = true;
  document.getElementById('topic-drawer').hidden = true;
  drawerTopicId = null;
  if (lastFocusedEl && lastFocusedEl.isConnected) {
    lastFocusedEl.focus();
  }
  lastFocusedEl = null;
}

function renderLinesHtml(lines) {
  return `<ul class="guide-lines">${lines
    .map((line) => {
      const isSub = line.startsWith('  ');
      const cleaned = line.trim().replace(/^[-•]\s+/, '');
      return `<li class="${isSub ? 'is-sub' : ''}">${cleaned}</li>`;
    })
    .join('')}</ul>`;
}

function renderDrawer() {
  const t = TOPIC_MAP.get(drawerTopicId);
  if (!t) return;
  document.getElementById('drawer-badge').textContent = t.weak
    ? `Вопрос №${t.id} · Приоритет`
    : `Вопрос №${t.id}`;
  document.getElementById('drawer-title').textContent = t.title;
  document.querySelectorAll('[data-drawer-tab]').forEach((b) => {
    b.classList.toggle('is-active', b.getAttribute('data-drawer-tab') === drawerDepth);
  });
  const lines = drawerDepth === 'full' ? t.full : t.simple;
  document.getElementById('drawer-body').innerHTML = renderLinesHtml(lines);
}

/* ==================== ЗАПУСК РЕЖИМОВ КВИЗА ==================== */
function startEndless({ title = 'Бесконечный марафон', topicIds = null, diffFilter = null } = {}) {
  stopTimers();
  const useDiff = diffFilter !== null ? diffFilter : state.diffFilter;
  const pool = filterPool(QUESTIONS, { topicIds, diffFilter: useDiff });
  if (!pool.length) {
    showToast('По выбранному фильтру вопросов нет');
    return;
  }
  const first = pickNextEndless(pool, state, getWeakList(), null, state.smartWeight);
  quiz = {
    kind: 'endless',
    title,
    topicIds,
    diffFilter: useDiff,
    pool,
    current: presentQuestion(first),
    chosenIdx: null,
    sessionAnswered: 0,
    sessionCorrect: 0,
    finished: false,
  };
  currentView = 'quiz';
  syncHeaderControls();
  render();
  window.scrollTo({ top: 0, behavior: 'auto' });
}

function startExamTicket() {
  stopTimers();
  const items = buildExamTicket(QUESTIONS, 20, state.diffFilter);
  quiz = {
    kind: 'ticket',
    title: 'Экзамен · Билет 20',
    items: items.map((q) => presentQuestion(q)),
    index: 0,
    results: new Array(items.length).fill(null), // null | { ok, chosenText }
    current: null,
    chosenIdx: null,
    sessionAnswered: 0,
    sessionCorrect: 0,
    timeLeft: 20 * 60,
    finished: false,
  };
  quiz.current = quiz.items[0];
  currentView = 'quiz';
  syncHeaderControls();
  render();
  startQuizClock();
  window.scrollTo({ top: 0, behavior: 'auto' });
}

function startSprint() {
  stopTimers();
  const pool = filterPool(QUESTIONS, { diffFilter: state.diffFilter });
  const first = pickNextEndless(pool, state, getWeakList(), null, false);
  quiz = {
    kind: 'sprint',
    title: 'Спринт · 60 секунд',
    pool,
    current: presentQuestion(first),
    chosenIdx: null,
    sessionAnswered: 0,
    sessionCorrect: 0,
    timeLeft: 60,
    finished: false,
  };
  currentView = 'quiz';
  syncHeaderControls();
  render();
  startQuizClock();
  window.scrollTo({ top: 0, behavior: 'auto' });
}

function startErrorsQueue() {
  stopTimers();
  if (!state.wrongQueue.length) {
    showToast('Ошибок в очереди нет — так держать');
    return;
  }
  const pool = filterPool(QUESTIONS, { ids: state.wrongQueue });
  if (!pool.length) {
    state.wrongQueue = [];
    saveState(state);
    showToast('Очередь ошибок пуста');
    return;
  }
  const first = pickNextEndless(pool, state, getWeakList(), null, false);
  quiz = {
    kind: 'errors',
    title: 'Работа над ошибками',
    pool,
    current: presentQuestion(first),
    chosenIdx: null,
    sessionAnswered: 0,
    sessionCorrect: 0,
    finished: false,
  };
  currentView = 'quiz';
  syncHeaderControls();
  render();
  window.scrollTo({ top: 0, behavior: 'auto' });
}

function startQuizClock() {
  clearInterval(sprintTimerId);
  sprintTimerId = setInterval(() => {
    if (!quiz || quiz.finished || currentView !== 'quiz') {
      clearInterval(sprintTimerId);
      sprintTimerId = null;
      return;
    }
    quiz.timeLeft -= 1;
    const tEl = document.getElementById('quiz-timer');
    if (tEl) {
      tEl.textContent = formatTimer(quiz.timeLeft);
      tEl.classList.toggle('is-urgent', quiz.timeLeft <= 15);
    }
    if (quiz.kind === 'sprint' && quiz.timeLeft <= 5 && quiz.timeLeft > 0) {
      playTick();
    }
    if (quiz.timeLeft <= 0) {
      finishQuiz();
    }
  }, 1000);
}

function answerCurrent(optIdx) {
  if (!quiz || quiz.finished || quiz.chosenIdx !== null) return;
  const opt = quiz.current.options[optIdx];
  if (!opt) return;

  quiz.chosenIdx = optIdx;
  const isCorrect = opt.correct;
  quiz.sessionAnswered += 1;
  if (isCorrect) quiz.sessionCorrect += 1;

  recordAnswer(state, quiz.current.q, isCorrect);
  if (isCorrect) playCorrect(state.streak);
  else playWrong();

  if (quiz.kind === 'ticket') {
    quiz.results[quiz.index] = {
      ok: isCorrect,
      chosenText: opt.text,
    };
  } else if (quiz.kind === 'errors' && isCorrect) {
    quiz.pool = quiz.pool.filter((item) => item.id !== quiz.current.q.id);
  }

  syncHeaderControls();

  // В спринте сразу переходим дальше, чтобы не терять темп
  if (quiz.kind === 'sprint') {
    clearTimeout(sprintAdvanceId);
    renderQuiz();
    const activeQuiz = quiz;
    sprintAdvanceId = setTimeout(() => {
      sprintAdvanceId = null;
      if (quiz === activeQuiz && quiz.kind === 'sprint' && !quiz.finished && currentView === 'quiz') {
        nextQuestion();
      }
    }, isCorrect ? 260 : 680);
    return;
  }

  renderQuiz();
}

function nextQuestion() {
  if (!quiz || quiz.finished) return;
  if (quiz.kind === 'ticket') {
    if (quiz.index + 1 >= quiz.items.length) {
      finishQuiz();
      return;
    }
    quiz.index += 1;
    quiz.current = quiz.items[quiz.index];
    quiz.chosenIdx = null;
    renderQuiz();
    return;
  }
  if (quiz.kind === 'errors') {
    if (!quiz.pool.length) {
      finishQuiz();
      return;
    }
    const nxt = pickNextEndless(quiz.pool, state, getWeakList(), quiz.current.q.id, false);
    quiz.current = presentQuestion(nxt);
    quiz.chosenIdx = null;
    renderQuiz();
    return;
  }
  // endless / sprint
  const nxt = pickNextEndless(quiz.pool, state, getWeakList(), quiz.current.q.id, quiz.kind === 'endless' ? state.smartWeight : false);
  quiz.current = presentQuestion(nxt);
  quiz.chosenIdx = null;
  renderQuiz();
}

function finishQuiz() {
  if (!quiz) return;
  quiz.finished = true;
  clearInterval(sprintTimerId);
  sprintTimerId = null;
  clearTimeout(sprintAdvanceId);
  sprintAdvanceId = null;

  let passed = true;
  let grade = 'Зачёт';
  if (quiz.kind === 'ticket') {
    const score = quiz.results.filter((r) => r && r.ok).length;
    if (score >= 18) grade = '5';
    else if (score >= 15) grade = '4';
    else if (score >= 12) grade = '3';
    else { grade = '2'; passed = false; }
    state.recentTickets.unshift({
      ts: Date.now(),
      kind: 'Билет 20',
      correct: score,
      total: quiz.items.length,
      grade,
    });
    state.recentTickets = state.recentTickets.slice(0, 12);
    saveState(state);
  } else if (quiz.kind === 'sprint') {
    grade = String(quiz.sessionCorrect);
    passed = quiz.sessionCorrect >= 8;
    state.recentTickets.unshift({
      ts: Date.now(),
      kind: 'Спринт 60с',
      correct: quiz.sessionCorrect,
      total: quiz.sessionAnswered,
      grade: `${quiz.sessionCorrect} очк.`,
    });
    state.recentTickets = state.recentTickets.slice(0, 12);
    saveState(state);
  }
  playFinish(passed);
  renderQuiz();
}

/* ==================== УСТНЫЙ БИЛЕТ ==================== */
function ensureOralDraft(forceNew = false) {
  if (!forceNew && state.oralDraft && Array.isArray(state.oralDraft.topics) && state.oralDraft.topics.length === 2) {
    const d = state.oralDraft;
    if (d.running && typeof d.endsAt === 'number' && Number.isFinite(d.endsAt)) {
      d.timeLeft = Math.max(0, Math.ceil((d.endsAt - Date.now()) / 1000));
      if (d.timeLeft === 0) {
        d.running = false;
        d.endsAt = null;
        saveState(state);
      }
    }
    return d;
  }
  if (forceNew && state.oralDraft && Array.isArray(state.oralDraft.topics) && state.oralDraft.topics.length === 2) {
    const prev = state.oralDraft;
    const anyGraded = prev.topics.some((tid) => prev.graded && (prev.graded[tid] === 0 || prev.graded[tid] === 1 || prev.graded[tid] === 2));
    if (anyGraded) {
      state.oralHistory.unshift({
        ts: Date.now(),
        topics: [...prev.topics],
        graded: { [prev.topics[0]]: prev.graded[prev.topics[0]] ?? null, [prev.topics[1]]: prev.graded[prev.topics[1]] ?? null },
      });
      state.oralHistory = state.oralHistory.slice(0, 12);
    }
  }
  const pair = pickOralPair(getWeakList(), oralMode);
  state.oralDraft = {
    topics: pair,
    notes: { [pair[0]]: '', [pair[1]]: '' },
    revealed: { [pair[0]]: false, [pair[1]]: false },
    graded: { [pair[0]]: null, [pair[1]]: null },
    timeLeft: 15 * 60,
    running: false,
    endsAt: null,
    depth: 'simple',
    createdAt: Date.now(),
  };
  saveState(state);
  return state.oralDraft;
}

function startOralClock() {
  clearInterval(oralTimerId);
  const activeDraft = state.oralDraft;
  if (activeDraft && activeDraft.running && !activeDraft.endsAt) {
    activeDraft.endsAt = Date.now() + activeDraft.timeLeft * 1000;
    saveState(state);
  }
  oralTimerId = setInterval(() => {
    const draft = state.oralDraft;
    if (!draft || !draft.running || currentView !== 'oral') {
      clearInterval(oralTimerId);
      oralTimerId = null;
      return;
    }
    if (typeof draft.endsAt === 'number' && Number.isFinite(draft.endsAt)) {
      draft.timeLeft = Math.max(0, Math.ceil((draft.endsAt - Date.now()) / 1000));
    } else {
      draft.timeLeft = Math.max(0, draft.timeLeft - 1);
    }
    const el = document.getElementById('oral-timer-val');
    if (el) {
      el.textContent = formatTimer(draft.timeLeft);
      el.classList.toggle('is-urgent', draft.timeLeft <= 120);
    }
    if (draft.timeLeft === 0) {
      draft.running = false;
      draft.endsAt = null;
      clearInterval(oralTimerId);
      oralTimerId = null;
      playFinish(true);
      showToast('15 минут вышли — пора отвечать вслух');
      saveState(state);
      renderOral();
    }
  }, 1000);
}

/* ==================== РЕНДЕР: ОБЗОР ==================== */
function renderHome() {
  const todayCnt = getTodayCount(state);
  const goal = state.dailyGoal || 100;
  const goalPct = Math.min(100, Math.round((todayCnt / goal) * 100));
  const weakList = getWeakList();
  const baseWeak = new Set(TOPICS_DATA.weakTopics);
  const seen = getUniqueSeenCount();
  const acc = getOverallPct();

  root.innerHTML = `
    <section class="home-hero">
      <div>
        <div class="home-kicker">
          <span class="badge badge--accent">28 вопросов · до 1 авг. 1914 г.</span>
          <span>ФБ ТУСУР · I семестр</span>
        </div>
        <h1 class="home-title">Бесконечный тренажёр к&nbsp;зачёту по&nbsp;истории России</h1>
        <p class="home-lead">
          ${fmtNum(QUESTIONS.length)}&nbsp;${pluralRu(QUESTIONS.length, 'вопрос', 'вопроса', 'вопросов')} с перемешиванием порядка, вариантов ответа и сложности. Отдельные режимы для билета из 20 вопросов, устного плана на 15 минут и разбора шести слабых тем.
        </p>
        <div class="home-cta-row">
          <button type="button" class="btn btn--primary" id="cta-endless">
            Начать марафон
          </button>
          <button type="button" class="btn btn--secondary" id="cta-weak">
            Слабые места (${weakList.length} тем)
          </button>
          <button type="button" class="btn btn--secondary" id="cta-oral">
            Устный билет
          </button>
        </div>
      </div>

      <aside class="summary-panel" aria-label="Сводка прогресса">
        <div class="summary-panel__top">
          <span class="summary-panel__label">Текущая форма</span>
          <span class="summary-panel__countdown">${esc(getCountdownLabel())}</span>
        </div>
        <div class="kpi-grid">
          <div>
            <div class="kpi__val">${state.streak}</div>
            <div class="kpi__lbl">Серия сейчас (рек. ${state.bestStreak})</div>
          </div>
          <div>
            <div class="kpi__val">${state.totalAnswered ? `${acc}%` : '—'}</div>
            <div class="kpi__lbl">Точность (${state.totalCorrect}/${state.totalAnswered})</div>
          </div>
          <div>
            <div class="kpi__val">${seen}</div>
            <div class="kpi__lbl">Видели из ${fmtNum(QUESTIONS.length)}</div>
          </div>
          <div>
            <div class="kpi__val">${state.wrongQueue.length}</div>
            <div class="kpi__lbl">Ошибок в очереди</div>
          </div>
        </div>
        <div class="goal-bar-head">
          <span>Цель на сегодня</span>
          <span class="mono">${todayCnt} / ${goal}</span>
        </div>
        <div class="meter" role="progressbar" aria-valuenow="${goalPct}" aria-valuemin="0" aria-valuemax="100">
          <div class="meter__fill ${goalPct >= 100 ? 'meter__fill--ok' : ''}" style="width: ${goalPct}%"></div>
        </div>
      </aside>
    </section>

    <section>
      <div class="section-head">
        <h2 class="section-title">Режимы тренировки</h2>
        <span class="section-meta">Варианты А–Г тасуются при каждом показе</span>
      </div>
      <div class="modes-grid">
        <button type="button" class="mode-card mode-card--primary" data-mode="endless">
          <div class="mode-card__top">
            <span class="mode-card__icon" aria-hidden="true">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M18.178 8c5.096 0 5.096 8 0 8-5.095 0-7.133-8-12.739-8-4.585 0-4.585 8 0 8 5.606 0 7.644-8 12.74-8z"/></svg>
            </span>
            <span class="mode-card__stat">${fmtNum(QUESTIONS.length)} вопр.</span>
          </div>
          <div class="mode-card__title">Бесконечный марафон</div>
          <p class="mode-card__desc">Вопросы идут по кругу без конца: случайный порядок, сложность и перестановка ответов.</p>
        </button>

        <button type="button" class="mode-card" data-mode="ticket">
          <div class="mode-card__top">
            <span class="mode-card__icon" aria-hidden="true">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/></svg>
            </span>
            <span class="mode-card__stat">20 мин</span>
          </div>
          <div class="mode-card__title">Экзамен · Билет 20</div>
          <p class="mode-card__desc">20 вопросов из разных тем с оценкой «2–5» и полным разбором всех ошибок в конце.</p>
        </button>

        <button type="button" class="mode-card" data-mode="weak">
          <div class="mode-card__top">
            <span class="mode-card__icon" aria-hidden="true">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.5" fill="currentColor"/></svg>
            </span>
            <span class="mode-card__stat">${weakList.length} тем</span>
          </div>
          <div class="mode-card__title">Слабые места</div>
          <p class="mode-card__desc">Приоритетные вопросы №3, 14, 17, 18, 22, 26 плюс темы с точностью ниже 65%.</p>
        </button>

        <button type="button" class="mode-card" data-mode="oral">
          <div class="mode-card__top">
            <span class="mode-card__icon" aria-hidden="true">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>
            </span>
            <span class="mode-card__stat">2 вопр. · 15:00</span>
          </div>
          <div class="mode-card__title">Устный билет</div>
          <p class="mode-card__desc">Формат зачёта: тянешь 2 вопроса, пишешь план на листке за 15 минут и проверяешь себя по шпоре.</p>
        </button>

        <button type="button" class="mode-card" data-mode="errors">
          <div class="mode-card__top">
            <span class="mode-card__icon" aria-hidden="true">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>
            </span>
            <span class="mode-card__stat">${state.wrongQueue.length} в очереди</span>
          </div>
          <div class="mode-card__title">Работа над ошибками</div>
          <p class="mode-card__desc">Всё, где вы промахнулись. Вопрос уходит из очереди после верного ответа.</p>
        </button>

        <button type="button" class="mode-card" data-mode="sprint">
          <div class="mode-card__top">
            <span class="mode-card__icon" aria-hidden="true">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>
            </span>
            <span class="mode-card__stat">60 сек</span>
          </div>
          <div class="mode-card__title">Спринт на время</div>
          <p class="mode-card__desc">Быстрый разогрев перед заходом в аудиторию: сколько верных ответов за минуту.</p>
        </button>
      </div>
    </section>

    <section class="weak-strip">
      <div class="section-head" style="margin-bottom:4px">
        <h2 class="section-title" style="font-size:20px">Темы с приоритетом повторения</h2>
        <button type="button" class="btn btn--ghost btn--sm" data-nav="tickets">Все 28 билетов →</button>
      </div>
      <p class="section-meta">Базовый список прогона (№3, 14, 17, 18, 22, 26) автоматически дополняется темами, где вы ошибаетесь.</p>
      <div class="weak-pills">
        ${weakList
          .map((tid) => {
            const t = TOPIC_MAP.get(tid);
            const pct = getTopicPct(state, tid);
            const tag = baseWeak.has(tid) ? '' : ' · <65%';
            return `<button type="button" class="topic-chip" data-start-topic="${tid}">
              <span class="topic-chip__num">№${tid}</span>
              <span>${esc(t.short)}${tag}</span>
              ${pct !== null ? `<span class="mono muted">${pct}%</span>` : ''}
            </button>`;
          })
          .join('')}
      </div>
    </section>

    <section>
      <div class="section-head">
        <h2 class="section-title">14 дат-якорей</h2>
        <button type="button" class="btn btn--ghost btn--sm" id="btn-open-anchors">Вся лента времени →</button>
      </div>
      <div class="anchor-preview">
        ${TOPICS_DATA.anchors
          .map(
            (a) => `<button type="button" class="anchor-tile" data-anchor-topic="${a.topics[0]}">
              <span class="anchor-tile__year">${esc(a.year)}</span>
              <span class="anchor-tile__title">${esc(a.title)}</span>
            </button>`
          )
          .join('')}
      </div>
    </section>

    <footer class="site-foot">
      <span>История·28 · Строго по билетному листу ФБ ТУСУР (вопросы 1–28, до 1 августа 1914 г.)</span>
      <span>Работает офлайн · прогресс хранится локально в браузере</span>
    </footer>
  `;

  document.getElementById('cta-endless').addEventListener('click', () => startEndless());
  document.getElementById('cta-weak').addEventListener('click', () =>
    startEndless({ title: 'Слабые места', topicIds: getWeakList() })
  );
  document.getElementById('cta-oral').addEventListener('click', () => navigate('oral'));

  root.querySelectorAll('[data-mode]').forEach((el) => {
    el.addEventListener('click', () => {
      const m = el.getAttribute('data-mode');
      if (m === 'endless') startEndless();
      else if (m === 'ticket') startExamTicket();
      else if (m === 'weak') startEndless({ title: 'Слабые места', topicIds: getWeakList() });
      else if (m === 'oral') navigate('oral');
      else if (m === 'errors') startErrorsQueue();
      else if (m === 'sprint') startSprint();
    });
  });

  root.querySelectorAll('[data-start-topic]').forEach((el) => {
    el.addEventListener('click', () => {
      const tid = Number(el.getAttribute('data-start-topic'));
      const t = TOPIC_MAP.get(tid);
      startEndless({ title: `№${tid} · ${t.short}`, topicIds: [tid] });
    });
  });

  root.querySelectorAll('[data-anchor-topic]').forEach((el) => {
    el.addEventListener('click', () => openDrawer(Number(el.getAttribute('data-anchor-topic')), 'simple'));
  });

  document.getElementById('btn-open-anchors').addEventListener('click', () => {
    guideTab = 'anchors';
    navigate('guide');
  });

  root.querySelectorAll('[data-nav]').forEach((el) => {
    el.addEventListener('click', () => navigate(el.getAttribute('data-nav')));
  });
}

/* ==================== РЕНДЕР: ПРАКТИКА ==================== */
function renderQuiz() {
  if (!quiz) {
    startEndless();
    return;
  }

  if (quiz.finished) {
    const total = quiz.kind === 'ticket' ? quiz.items.length : quiz.sessionAnswered;
    const ok = quiz.kind === 'ticket' ? quiz.results.filter((r) => r && r.ok).length : quiz.sessionCorrect;
    const pct = total ? Math.round((ok / total) * 100) : 0;
    let badgeText = `${ok}/${total}`;
    let cls = 'result-grade--ok';
    let heading = 'Отличный проход';
    if (quiz.kind === 'ticket') {
      if (ok >= 18) { badgeText = '5'; heading = 'Отлично — билет сдан уверенно'; }
      else if (ok >= 15) { badgeText = '4'; cls = 'result-grade--ok'; heading = 'Хорошо — крепкая четвёрка'; }
      else if (ok >= 12) { badgeText = '3'; cls = 'result-grade--warn'; heading = 'Удовлетворительно — есть пробелы'; }
      else { badgeText = '2'; cls = 'result-grade--err'; heading = 'Пока пересдача — разберите ошибки'; }
    } else if (quiz.kind === 'errors') {
      badgeText = '✓';
      heading = 'Очередь ошибок разобрана';
    } else if (quiz.kind === 'sprint') {
      badgeText = String(ok);
      heading = `Спринт завершён: ${ok} верных из ${total}`;
      if (ok < 8) cls = 'result-grade--warn';
    }

    const wrongItems = quiz.kind === 'ticket'
      ? quiz.items.map((it, i) => ({ it, res: quiz.results[i] })).filter((x) => !x.res || !x.res.ok)
      : [];

    root.innerHTML = `
      <div class="result-card">
        <div class="result-grade ${cls}">${esc(badgeText)}</div>
        <h1 class="result-title">${esc(heading)}</h1>
        <p class="muted" style="font-size:16px">Точность: <span class="mono">${pct}%</span> (${ok} из ${total}). Рекорд серии: <span class="mono">${state.bestStreak}</span>.</p>
        <div class="home-cta-row" style="margin-top:20px">
          <button type="button" class="btn btn--primary" id="res-again">
            ${quiz.kind === 'ticket' ? 'Новый билет (20 вопр.)' : quiz.kind === 'sprint' ? 'Ещё спринт (60 сек)' : 'Новый марафон'}
          </button>
          ${state.wrongQueue.length ? `<button type="button" class="btn btn--secondary" id="res-errors">Разобрать ошибки (${state.wrongQueue.length})</button>` : ''}
          <button type="button" class="btn btn--secondary" id="res-home">На обзор</button>
        </div>
        ${wrongItems.length
          ? `<div class="result-review-list">
              <h2 class="section-title" style="font-size:19px;margin-top:10px">Ошибки и пропуски в билете (${wrongItems.length})</h2>
              ${wrongItems
                .map(
                  ({ it, res }) => `<div class="review-item">
                    <div class="q-meta" style="margin-bottom:6px"><span class="badge">Вопрос №${it.q.t}</span><button type="button" class="btn btn--ghost btn--sm" data-open-topic="${it.q.t}">Шпора №${it.q.t}</button></div>
                    <p class="review-item__q">${esc(it.q.q)}</p>
                    ${res && res.chosenText ? `<p class="review-item__bad">Ваш ответ: ${esc(res.chosenText)}</p>` : `<p class="review-item__bad">Без ответа</p>`}
                    <p class="review-item__ans">Верно: ${esc(it.q.a)}</p>
                    <p class="muted" style="font-size:14px;margin-top:4px">${esc(it.q.e)}</p>
                  </div>`
                )
                .join('')}
            </div>`
          : ''}
      </div>
    `;

    document.getElementById('res-again').addEventListener('click', () => {
      if (quiz.kind === 'ticket') startExamTicket();
      else if (quiz.kind === 'sprint') startSprint();
      else startEndless();
    });
    const reBtn = document.getElementById('res-errors');
    if (reBtn) reBtn.addEventListener('click', () => startErrorsQueue());
    document.getElementById('res-home').addEventListener('click', () => navigate('home'));
    root.querySelectorAll('[data-open-topic]').forEach((el) => {
      el.addEventListener('click', () => openDrawer(Number(el.getAttribute('data-open-topic')), 'simple'));
    });
    return;
  }

  const { q, options } = quiz.current;
  const topic = TOPIC_MAP.get(q.t);
  const answered = quiz.chosenIdx !== null;
  const chosenOpt = answered ? options[quiz.chosenIdx] : null;
  const sessionPct = quiz.sessionAnswered ? Math.round((quiz.sessionCorrect / quiz.sessionAnswered) * 100) : null;
  const isWeak = getWeakList().includes(q.t);

  const stripHtml = quiz.kind === 'ticket'
    ? `<div class="ticket-strip" role="list" aria-label="Номера вопросов билета">
        ${quiz.results
          .map((r, i) => {
            const cls = i === quiz.index ? 'is-current' : r ? (r.ok ? 'is-ok' : 'is-err') : '';
            return `<span class="ticket-dot ${cls}" role="listitem">${i + 1}</span>`;
          })
          .join('')}
      </div>`
    : '';

  const filtersHtml = quiz.kind === 'endless'
    ? `<div class="quiz-filters">
        <div class="seg-group" role="group" aria-label="Сложность">
          ${[
            [0, 'Любая'],
            [1, 'База'],
            [2, 'Средняя'],
            [3, 'Сложная'],
          ]
            .map(
              ([val, label]) => `<button type="button" class="seg-btn ${quiz.diffFilter === val ? 'is-active' : ''}" data-set-diff="${val}">${label}</button>`
            )
            .join('')}
        </div>
        <button type="button" class="btn btn--secondary btn--sm" id="btn-smart-toggle">
          ${state.smartWeight ? 'Умный повтор: вкл' : 'Чистый рандом'}
        </button>
      </div>`
    : '';

  const hudExtra = quiz.kind === 'ticket' || quiz.kind === 'sprint'
    ? `<span class="quiz-hud__timer ${quiz.timeLeft <= 15 ? 'is-urgent' : ''}" id="quiz-timer">${formatTimer(quiz.timeLeft)}</span>`
    : quiz.kind === 'errors'
      ? `<span>Осталось: <strong>${quiz.pool.length}</strong></span>`
      : '';

  const checkSvg = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>';
  const crossSvg = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>';

  root.innerHTML = `
    <div class="quiz-shell">
      <div class="quiz-top">
        <div class="quiz-top__left">
          <button type="button" class="btn btn--secondary btn--sm" id="quiz-exit">← Назад</button>
          <span class="quiz-mode-name">${esc(quiz.title)}</span>
        </div>
        <div class="quiz-hud">
          ${hudExtra}
          <span>Серия: <strong>${state.streak}</strong></span>
          <span aria-hidden="true">·</span>
          <span>${sessionPct !== null ? `<strong>${sessionPct}%</strong>` : '—'}</span>
          <span aria-hidden="true">·</span>
          <span><strong>${quiz.sessionCorrect}/${quiz.sessionAnswered}</strong></span>
        </div>
      </div>

      ${filtersHtml}
      ${stripHtml}

      <article class="q-card">
        <div class="q-meta">
          <span class="badge ${isWeak ? 'badge--warn' : ''}">№${q.t} · ${esc(topic ? topic.short : '')}${isWeak ? ' · Приоритет' : ''}</span>
          <span class="badge">${esc(DIFF_LABELS[q.d] || 'Средняя')}</span>
          <span class="badge">${esc(TYPE_LABELS[q.k] || 'Вопрос')}</span>
        </div>

        <h1 class="q-prompt">${esc(q.q)}</h1>

        <div class="options" role="group" aria-label="Варианты ответа">
          ${options
            .map((opt, idx) => {
              let cls = 'opt-btn';
              let mark = '';
              if (answered) {
                if (opt.correct) {
                  cls += ' is-correct';
                  mark = checkSvg;
                } else if (idx === quiz.chosenIdx) {
                  cls += ' is-wrong';
                  mark = crossSvg;
                } else {
                  cls += ' is-dimmed';
                }
              }
              return `<button type="button" class="${cls}" data-opt="${idx}" ${answered ? 'disabled' : ''}>
                <span class="opt-key">${KEY_LETTERS[idx]}</span>
                <span>${esc(opt.text)}</span>
                <span class="opt-mark">${mark}</span>
              </button>`;
            })
            .join('')}
        </div>

        ${answered && quiz.kind !== 'sprint'
          ? `<div class="explain-box ${chosenOpt.correct ? 'is-ok' : 'is-err'}" role="status" aria-live="polite">
              <div class="explain-box__head">${chosenOpt.correct ? `Верно! Серия: ${state.streak}` : 'Неверно — запоминаем разбор'}</div>
              <p class="explain-box__text">${esc(q.e)}</p>
              <div class="explain-box__actions">
                <button type="button" class="btn btn--secondary btn--sm" id="btn-quiz-drawer">Конспект №${q.t}</button>
                <button type="button" class="btn btn--primary" id="btn-next-q">
                  ${quiz.kind === 'ticket' && quiz.index + 1 >= quiz.items.length ? 'Показать результат' : quiz.kind === 'errors' && !quiz.pool.length ? 'Завершить разбор' : 'Следующий вопрос →'}
                </button>
              </div>
            </div>`
          : ''}
      </article>

      <div class="quiz-foot-hint">
        <span class="quiz-kbd-hint">Клавиши: <span class="mono">1–4</span> — ответ · <span class="mono">Enter</span> / <span class="mono">Пробел</span> — дальше · <span class="mono">H</span> — конспект</span>
        ${!answered && quiz.kind !== 'sprint' ? `<button type="button" class="btn btn--ghost btn--sm" id="btn-quiz-hint">Открыть конспект №${q.t}</button>` : ''}
      </div>
    </div>
  `;

  document.getElementById('quiz-exit').addEventListener('click', () => navigate('home'));

  root.querySelectorAll('[data-opt]').forEach((el) => {
    el.addEventListener('click', () => answerCurrent(Number(el.getAttribute('data-opt'))));
  });

  const nextBtn = document.getElementById('btn-next-q');
  if (nextBtn) nextBtn.addEventListener('click', () => nextQuestion());

  const drBtn = document.getElementById('btn-quiz-drawer');
  if (drBtn) drBtn.addEventListener('click', () => openDrawer(q.t, 'simple'));

  const hintBtn = document.getElementById('btn-quiz-hint');
  if (hintBtn) hintBtn.addEventListener('click', () => openDrawer(q.t, 'simple'));

  root.querySelectorAll('[data-set-diff]').forEach((el) => {
    el.addEventListener('click', () => {
      const val = Number(el.getAttribute('data-set-diff'));
      state.diffFilter = val;
      saveState(state);
      const nextPool = filterPool(QUESTIONS, { topicIds: quiz.topicIds, diffFilter: val });
      const exactMatch = val === 0 || nextPool.some((item) => item.d === val);
      if (!exactMatch) {
        showToast('В выбранной теме нет вопросов этой сложности');
      }
      quiz.diffFilter = val;
      quiz.pool = nextPool;
      const nxt = pickNextEndless(quiz.pool, state, getWeakList(), quiz.current ? quiz.current.q.id : null, state.smartWeight);
      quiz.current = presentQuestion(nxt);
      quiz.chosenIdx = null;
      renderQuiz();
    });
  });

  const smartBtn = document.getElementById('btn-smart-toggle');
  if (smartBtn) {
    smartBtn.addEventListener('click', () => {
      state.smartWeight = !state.smartWeight;
      saveState(state);
      renderQuiz();
    });
  }
}

/* ==================== РЕНДЕР: 28 БИЛЕТОВ ==================== */
function renderTickets() {
  const counts = getTopicCountMap();
  const baseWeak = new Set(TOPICS_DATA.weakTopics);
  const weakList = getWeakList();
  const sel = selectedTicketId ? TOPIC_MAP.get(selectedTicketId) : null;

  root.innerHTML = `
    <div class="section-head">
      <div>
        <h1 class="section-title" style="font-size:clamp(26px,3.2vw,34px)">Все 28 вопросов экзамена</h1>
        <p class="section-meta" style="margin-top:4px">Официальная программа I семестра ФБ ТУСУР (до 1 августа 1914 г.)</p>
      </div>
      <div class="home-cta-row">
        <button type="button" class="btn btn--primary btn--sm" id="t-drill-weak">Тренировать слабые (${weakList.length})</button>
      </div>
    </div>

    ${sel
      ? `<section class="panel-card" style="border-color:var(--accent-border)">
          <div class="guide-card__head">
            <div>
              <div class="q-meta" style="margin-bottom:6px">
                <span class="badge badge--accent">Вопрос №${sel.id}</span>
                ${baseWeak.has(sel.id) ? '<span class="badge badge--warn">Приоритет прогона</span>' : ''}
                <span class="badge">${counts.get(sel.id) || 0} вопросов в базе</span>
                ${getTopicPct(state, sel.id) !== null ? `<span class="badge badge--ok">Точность ${getTopicPct(state, sel.id)}%</span>` : ''}
              </div>
              <h2 class="drawer__title">${esc(sel.title)}</h2>
            </div>
            <button type="button" class="icon-btn" id="t-sel-close" aria-label="Скрыть карточку темы">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
            </button>
          </div>
          <div class="home-cta-row" style="margin-top:14px">
            <button type="button" class="btn btn--primary btn--sm" id="t-sel-drill">Решать тему №${sel.id}</button>
            <button type="button" class="btn btn--secondary btn--sm" id="t-sel-hard">Только сложные</button>
            <button type="button" class="btn btn--secondary btn--sm" id="t-sel-guide">Читать конспект</button>
          </div>
        </section>`
      : ''}

    ${TOPICS_DATA.blocks
      .map((blk) => {
        const list = TOPICS_DATA.topics.filter((t) => t.block === blk.id);
        return `<section class="block-section">
          <div class="block-head">
            <h2 class="block-head__title">${blk.id}. ${esc(blk.title)}</h2>
            <div class="block-head__right">
              <span>${esc(blk.span)}</span>
              <button type="button" class="btn btn--secondary btn--sm" data-drill-block="${blk.id}">Тренировать блок</button>
            </div>
          </div>
          <div class="tickets-grid">
            ${list
              .map((t) => {
                const st = state.topics[String(t.id)] || { a: 0, c: 0 };
                const pct = st.a ? Math.round((st.c / st.a) * 100) : null;
                let cls = 't-tile';
                if (pct !== null && pct >= 85 && st.a >= 3) cls += ' is-mastered';
                else if (pct !== null && pct < 60 && st.a >= 2) cls += ' is-low';
                else if (baseWeak.has(t.id)) cls += ' is-weak';
                return `<button type="button" class="${cls}" data-pick-ticket="${t.id}">
                  <div class="t-tile__top">
                    <span class="t-tile__num">№${t.id}</span>
                    <span class="t-tile__pct">${pct !== null ? `${pct}%` : '—'}</span>
                  </div>
                  <div class="t-tile__name">${esc(t.short)}</div>
                  <div class="t-tile__meta">
                    <span>${counts.get(t.id) || 0} вопр.</span>
                    <span>${baseWeak.has(t.id) ? 'Приоритет' : `${st.a} отв.`}</span>
                  </div>
                </button>`;
              })
              .join('')}
          </div>
        </section>`;
      })
      .join('')}
  `;

  document.getElementById('t-drill-weak').addEventListener('click', () =>
    startEndless({ title: 'Слабые места', topicIds: weakList })
  );

  root.querySelectorAll('[data-pick-ticket]').forEach((el) => {
    el.addEventListener('click', () => {
      selectedTicketId = Number(el.getAttribute('data-pick-ticket'));
      renderTickets();
      window.scrollTo({ top: 0, behavior: 'auto' });
    });
  });

  root.querySelectorAll('[data-drill-block]').forEach((el) => {
    el.addEventListener('click', () => {
      const bid = Number(el.getAttribute('data-drill-block'));
      const blk = TOPICS_DATA.blocks.find((b) => b.id === bid);
      const tids = TOPICS_DATA.topics.filter((t) => t.block === bid).map((t) => t.id);
      startEndless({ title: `Блок ${bid}: ${blk.title}`, topicIds: tids });
    });
  });

  if (sel) {
    document.getElementById('t-sel-close').addEventListener('click', () => {
      selectedTicketId = null;
      renderTickets();
    });
    document.getElementById('t-sel-drill').addEventListener('click', () =>
      startEndless({ title: `№${sel.id} · ${sel.short}`, topicIds: [sel.id] })
    );
    document.getElementById('t-sel-hard').addEventListener('click', () =>
      startEndless({ title: `№${sel.id} · Сложные`, topicIds: [sel.id], diffFilter: 3 })
    );
    document.getElementById('t-sel-guide').addEventListener('click', () => openDrawer(sel.id, 'full'));
  }
}

/* ==================== РЕНДЕР: УСТНЫЙ БИЛЕТ ==================== */
function renderOral() {
  const draft = ensureOralDraft(false);

  root.innerHTML = `
    <div class="oral-shell">
      <div class="section-head">
        <div>
          <h1 class="section-title" style="font-size:clamp(26px,3.2vw,34px)">Симулятор устного билета</h1>
          <p class="section-meta" style="margin-top:4px">Реальный формат зачёта: 2 вопроса, 15 минут подготовки, план на листке, ответ вслух.</p>
        </div>
      </div>

      <div class="oral-toolbar">
        <div>
          <div class="oral-timer ${draft.timeLeft <= 120 ? 'is-urgent' : ''}" id="oral-timer-val">${formatTimer(draft.timeLeft)}</div>
          <div class="muted" style="font-size:13px;margin-top:4px">Таймер подготовки</div>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center">
          <button type="button" class="btn btn--primary btn--sm" id="oral-toggle">${draft.running ? 'Пауза' : draft.timeLeft < 15 * 60 && draft.timeLeft > 0 ? 'Продолжить' : 'Старт 15:00'}</button>
          <button type="button" class="btn btn--secondary btn--sm" id="oral-reset-t">Сбросить</button>
          <div class="seg-group" role="group" aria-label="Режим подбора билета">
            <button type="button" class="seg-btn ${oralMode === 'mixed' ? 'is-active' : ''}" data-oral-mode="mixed">1 слаб. + 1</button>
            <button type="button" class="seg-btn ${oralMode === 'any' ? 'is-active' : ''}" data-oral-mode="any">Любые 2</button>
            <button type="button" class="seg-btn ${oralMode === 'weak' ? 'is-active' : ''}" data-oral-mode="weak">Обе слаб.</button>
          </div>
          <button type="button" class="btn btn--secondary btn--sm" id="oral-new">Тянуть новый билет</button>
        </div>
      </div>

      ${draft.topics
        .map((tid, idx) => {
          const t = TOPIC_MAP.get(tid);
          const rev = Boolean(draft.revealed[tid]);
          const gr = draft.graded[tid];
          const note = draft.notes[tid] || '';
          return `<section class="oral-card">
            <div class="q-meta" style="margin-bottom:4px">
              <span class="badge badge--accent">Вопрос ${idx + 1} в билете · №${tid}</span>
              ${t.weak ? '<span class="badge badge--warn">Слабое место</span>' : ''}
            </div>
            <h2 class="oral-card__title">${esc(t.title)}</h2>
            <label for="oral-pad-${tid}" class="muted" style="font-size:13px;display:block;margin-bottom:6px">План ответа (причина → суть и даты → итог):</label>
            <textarea class="oral-pad" id="oral-pad-${tid}" data-oral-pad="${tid}" placeholder="Накидайте даты, имена и главный вывод перед тем, как открыть шпору…">${esc(note)}</textarea>

            <div class="oral-grade-row">
              <button type="button" class="btn btn--secondary btn--sm" data-oral-rev="${tid}">
                ${rev ? 'Скрыть подсказку' : 'Показать конспект'}
              </button>
              <button type="button" class="btn btn--secondary btn--sm" data-oral-drill="${tid}">Тест по №${tid}</button>
              <span style="flex:1"></span>
              <button type="button" class="btn btn--sm ${gr === 2 ? 'btn--primary' : 'btn--secondary'}" data-oral-grade="${tid}:2">Уверенно</button>
              <button type="button" class="btn btn--sm ${gr === 1 ? 'btn--primary' : 'btn--secondary'}" data-oral-grade="${tid}:1">Плаваю</button>
              <button type="button" class="btn btn--sm ${gr === 0 ? 'btn--primary' : 'btn--secondary'}" data-oral-grade="${tid}:0">Не знаю</button>
            </div>

            ${rev
              ? `<div class="oral-answer">
                  <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;gap:8px;flex-wrap:wrap">
                    <strong>Опорный конспект №${tid}</strong>
                    <div class="seg-group">
                      <button type="button" class="seg-btn ${draft.depth === 'simple' ? 'is-active' : ''}" data-oral-depth="simple">Кратко</button>
                      <button type="button" class="seg-btn ${draft.depth === 'full' ? 'is-active' : ''}" data-oral-depth="full">Подробно</button>
                    </div>
                  </div>
                  ${renderLinesHtml(draft.depth === 'full' ? t.full : t.simple)}
                </div>`
              : ''}
          </section>`;
        })
        .join('')}
    </div>
  `;

  if (draft.running) startOralClock();

  document.getElementById('oral-toggle').addEventListener('click', () => {
    if (!draft.running && draft.timeLeft === 0) draft.timeLeft = 15 * 60;
    draft.running = !draft.running;
    draft.endsAt = draft.running ? Date.now() + draft.timeLeft * 1000 : null;
    saveState(state);
    if (draft.running) startOralClock();
    else {
      clearInterval(oralTimerId);
      oralTimerId = null;
    }
    renderOral();
  });

  document.getElementById('oral-reset-t').addEventListener('click', () => {
    draft.timeLeft = 15 * 60;
    draft.running = false;
    draft.endsAt = null;
    clearInterval(oralTimerId);
    oralTimerId = null;
    saveState(state);
    renderOral();
  });

  document.getElementById('oral-new').addEventListener('click', () => {
    clearInterval(oralTimerId);
    oralTimerId = null;
    ensureOralDraft(true);
    renderOral();
    showToast('Вытянут новый билет');
  });

  root.querySelectorAll('[data-oral-mode]').forEach((el) => {
    el.addEventListener('click', () => {
      oralMode = el.getAttribute('data-oral-mode');
      clearInterval(oralTimerId);
      oralTimerId = null;
      ensureOralDraft(true);
      renderOral();
    });
  });

  root.querySelectorAll('[data-oral-pad]').forEach((ta) => {
    ta.addEventListener('input', () => {
      draft.notes[ta.getAttribute('data-oral-pad')] = ta.value;
      saveState(state);
    });
  });

  root.querySelectorAll('[data-oral-rev]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tid = Number(btn.getAttribute('data-oral-rev'));
      draft.revealed[tid] = !draft.revealed[tid];
      saveState(state);
      renderOral();
    });
  });

  root.querySelectorAll('[data-oral-depth]').forEach((btn) => {
    btn.addEventListener('click', () => {
      draft.depth = btn.getAttribute('data-oral-depth');
      saveState(state);
      renderOral();
    });
  });

  root.querySelectorAll('[data-oral-drill]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tid = Number(btn.getAttribute('data-oral-drill'));
      const t = TOPIC_MAP.get(tid);
      startEndless({ title: `№${tid} · ${t.short}`, topicIds: [tid] });
    });
  });

  root.querySelectorAll('[data-oral-grade]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const [tidStr, scoreStr] = btn.getAttribute('data-oral-grade').split(':');
      const tid = Number(tidStr);
      const score = Number(scoreStr);
      const prev = draft.graded[tid];
      if (prev === score) return;
      draft.graded[tid] = score;
      recordOralSelfGrade(state, tid, score, prev);
      showToast(score === 2 ? `№${tid} отмечен как уверенный` : score === 1 ? `№${tid} — стоит повторить` : `№${tid} добавлен в приоритет`);
      renderOral();
    });
  });
}

/* ==================== РЕНДЕР: ШПОРА / КОНСПЕКТ ==================== */
function renderGuideListHtml() {
  const qLower = guideQuery.trim().toLowerCase();
  const list = TOPICS_DATA.topics.filter((t) => {
    if (guideBlock === -1 && !t.weak) return false;
    if (guideBlock > 0 && t.block !== guideBlock) return false;
    if (qLower) {
      const hay = `${t.id} ${t.title} ${t.short} ${t.simple.join(' ')} ${t.full.join(' ')}`.toLowerCase();
      if (!hay.includes(qLower)) return false;
    }
    return true;
  });
  return list.length
    ? list
        .map(
          (t) => `<article class="guide-card">
            <div class="guide-card__head">
              <div>
                <div class="q-meta" style="margin-bottom:2px">
                  <span class="badge ${t.weak ? 'badge--warn' : ''}">Вопрос №${t.id}${t.weak ? ' · Приоритет' : ''}</span>
                </div>
                <h2 class="guide-card__title">${esc(t.title)}</h2>
              </div>
              <button type="button" class="btn btn--secondary btn--sm" data-g-drill="${t.id}">Тренировать</button>
            </div>
            ${renderLinesHtml(guideDepth === 'full' ? t.full : t.simple)}
          </article>`
        )
        .join('')
    : '<p class="muted">По вашему запросу ничего не найдено.</p>';
}

function bindGuideDrillButtons(container) {
  container.querySelectorAll('[data-g-drill]').forEach((b) => {
    b.addEventListener('click', () => {
      const tid = Number(b.getAttribute('data-g-drill'));
      const t = TOPIC_MAP.get(tid);
      startEndless({ title: `№${tid} · ${t.short}`, topicIds: [tid] });
    });
  });
}

function renderGuide() {
  let bodyHtml = '';
  if (guideTab === 'topics') {
    bodyHtml = `
      <div class="guide-controls">
        <input type="search" class="search-input" id="guide-search" placeholder="Поиск по датам, именам, терминам…" value="${esc(guideQuery)}" aria-label="Поиск по конспекту">
        <div class="seg-group">
          <button type="button" class="seg-btn ${guideDepth === 'simple' ? 'is-active' : ''}" data-g-depth="simple">Кратко</button>
          <button type="button" class="seg-btn ${guideDepth === 'full' ? 'is-active' : ''}" data-g-depth="full">Подробно</button>
        </div>
      </div>
      <div class="quiz-filters" style="margin-bottom:16px">
        <div class="seg-group" style="flex-wrap:wrap">
          <button type="button" class="seg-btn ${guideBlock === 0 ? 'is-active' : ''}" data-g-block="0">Все 28</button>
          <button type="button" class="seg-btn ${guideBlock === -1 ? 'is-active' : ''}" data-g-block="-1">Слабые 6</button>
          ${TOPICS_DATA.blocks.map((b) => `<button type="button" class="seg-btn ${guideBlock === b.id ? 'is-active' : ''}" data-g-block="${b.id}">Блок ${b.id}</button>`).join('')}
        </div>
      </div>
      <div class="guide-list" id="guide-list-wrap">${renderGuideListHtml()}</div>
    `;
  } else if (guideTab === 'anchors') {
    let lastEra = '';
    bodyHtml = `
      <p class="muted" style="margin-bottom:18px;max-width:60ch">Скелет из 14 ключевых дат и эпох от призвания варягов до начала Первой мировой войны. Нажмите «Тренировать», чтобы отработать связанный вопрос.</p>
      <div class="timeline">
        ${TOPICS_DATA.anchors
          .map((a) => {
            const eraHdr = a.era !== lastEra ? `<div class="tl-era">${esc(a.era)}</div>` : '';
            lastEra = a.era;
            return `${eraHdr}
              <div class="tl-item">
                <div class="tl-year">${esc(a.year)}</div>
                <div class="tl-title">${esc(a.title)}</div>
                <p class="tl-desc">${esc(a.desc)}</p>
                <div style="display:flex;gap:6px;flex-wrap:wrap">
                  ${a.topics.map((tid) => `<button type="button" class="btn btn--secondary btn--sm" data-g-drill="${tid}">Тест №${tid}</button>`).join('')}
                </div>
              </div>`;
          })
          .join('')}
      </div>
    `;
  } else {
    bodyHtml = TOPICS_DATA.tables
      .map(
        (tbl) => `<div class="table-card">
          <h2 class="table-card__title">${esc(tbl.title)}</h2>
          <div class="table-scroll">
            <table class="cmp-table">
              <thead><tr>${tbl.headers.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead>
              <tbody>
                ${tbl.rows.map((row) => `<tr>${row.map((cell) => `<td>${esc(cell)}</td>`).join('')}</tr>`).join('')}
              </tbody>
            </table>
          </div>
        </div>`
      )
      .join('');
  }

  root.innerHTML = `
    <div class="section-head">
      <div>
        <h1 class="section-title" style="font-size:clamp(26px,3.2vw,34px)">Конспект и таблицы</h1>
        <p class="section-meta" style="margin-top:4px">Быстрый справочник по всем 28 билетам без воды</p>
      </div>
      <div class="seg-group" role="tablist">
        <button type="button" class="seg-btn ${guideTab === 'topics' ? 'is-active' : ''}" data-g-tab="topics" role="tab">28 вопросов</button>
        <button type="button" class="seg-btn ${guideTab === 'anchors' ? 'is-active' : ''}" data-g-tab="anchors" role="tab">14 якорей</button>
        <button type="button" class="seg-btn ${guideTab === 'tables' ? 'is-active' : ''}" data-g-tab="tables" role="tab">Таблицы</button>
      </div>
    </div>
    ${bodyHtml}
  `;

  root.querySelectorAll('[data-g-tab]').forEach((b) => {
    b.addEventListener('click', () => {
      guideTab = b.getAttribute('data-g-tab');
      renderGuide();
    });
  });

  root.querySelectorAll('[data-g-depth]').forEach((b) => {
    b.addEventListener('click', () => {
      guideDepth = b.getAttribute('data-g-depth');
      renderGuide();
    });
  });

  root.querySelectorAll('[data-g-block]').forEach((b) => {
    b.addEventListener('click', () => {
      guideBlock = Number(b.getAttribute('data-g-block'));
      renderGuide();
    });
  });

  bindGuideDrillButtons(root);

  const searchEl = document.getElementById('guide-search');
  if (searchEl) {
    searchEl.addEventListener('input', () => {
      guideQuery = searchEl.value;
      const listWrap = document.getElementById('guide-list-wrap');
      if (listWrap) {
        listWrap.innerHTML = renderGuideListHtml();
        bindGuideDrillButtons(listWrap);
      }
    });
  }
}

/* ==================== РЕНДЕР: СТАТИСТИКА ==================== */
function renderChartSvg() {
  const days = [];
  for (let i = 13; i >= 0; i -= 1) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    const key = todayKey(d);
    const row = state.days[key] || { a: 0, c: 0 };
    days.push({ label: String(d.getDate()), a: row.a, c: row.c });
  }
  const maxVal = Math.max(10, ...days.map((x) => x.a));
  const w = 640;
  const h = 150;
  const padB = 26;
  const barW = 28;
  const gap = (w - barW * 14) / 13;

  const bars = days
    .map((d, i) => {
      const x = Math.round(i * (barW + gap));
      const bh = Math.round((d.a / maxVal) * (h - padB - 18));
      const ch = Math.round((d.c / maxVal) * (h - padB - 18));
      const y = h - padB - bh;
      const yc = h - padB - ch;
      return `<g>
        <rect x="${x}" y="${h - padB - (h - padB - 18)}" width="${barW}" height="${h - padB - 18}" rx="4" fill="var(--panel)"/>
        ${bh > 0 ? `<rect x="${x}" y="${y}" width="${barW}" height="${bh}" rx="4" fill="var(--err)" opacity="0.38"/>` : ''}
        ${ch > 0 ? `<rect x="${x}" y="${yc}" width="${barW}" height="${ch}" rx="4" fill="var(--ok)"/>` : ''}
        ${d.a > 0 ? `<text x="${x + barW / 2}" y="${Math.max(12, y - 4)}" text-anchor="middle" font-family="var(--font-mono)" font-size="11" fill="var(--muted)">${d.a}</text>` : ''}
        <text x="${x + barW / 2}" y="${h - 6}" text-anchor="middle" font-family="var(--font-mono)" font-size="11" fill="var(--muted)">${d.label}</text>
      </g>`;
    })
    .join('');

  return `<svg viewBox="0 0 ${w} ${h}" width="100%" style="min-width:460px;display:block" role="img" aria-label="Активность за последние 14 дней">${bars}</svg>`;
}

function renderStats() {
  const acc = getOverallPct();
  const seen = getUniqueSeenCount();
  const todayPct = getTodayPct(state);

  const weakRows = TOPICS_DATA.topics
    .map((t) => {
      const st = state.topics[String(t.id)] || { a: 0, c: 0 };
      const pct = st.a ? Math.round((st.c / st.a) * 100) : null;
      return { t, st, pct };
    })
    .filter((x) => x.st.a > 0)
    .sort((a, b) => a.pct - b.pct)
    .slice(0, 6);

  root.innerHTML = `
    <div class="section-head">
      <div>
        <h1 class="section-title" style="font-size:clamp(26px,3.2vw,34px)">Статистика и настройки</h1>
        <p class="section-meta" style="margin-top:4px">Все данные хранятся на этом устройстве и не уходят на сервер.</p>
      </div>
    </div>

    <div class="stats-grid">
      <div class="stat-box">
        <div class="stat-box__val">${state.totalAnswered}</div>
        <div class="stat-box__lbl">Всего ответов</div>
      </div>
      <div class="stat-box">
        <div class="stat-box__val">${state.totalAnswered ? `${acc}%` : '—'}</div>
        <div class="stat-box__lbl">Общая точность</div>
      </div>
      <div class="stat-box">
        <div class="stat-box__val">${state.bestStreak}</div>
        <div class="stat-box__lbl">Лучшая серия</div>
      </div>
      <div class="stat-box">
        <div class="stat-box__val">${seen} / ${fmtNum(QUESTIONS.length)}</div>
        <div class="stat-box__lbl">Пройдено уникальных</div>
      </div>
    </div>

    <section class="panel-card">
      <div class="section-head" style="margin-bottom:4px">
        <h2 class="section-title" style="font-size:19px">Активность за 14 дней</h2>
        <span class="section-meta">Сегодня: ${getTodayCount(state)}${todayPct !== null ? ` (${todayPct}%)` : ''}</span>
      </div>
      <div class="chart-wrap">${renderChartSvg()}</div>
      <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;margin-top:16px">
        <span class="muted" style="font-size:14px">Дневная цель (вопросов):</span>
        <div class="seg-group">
          ${[50, 100, 150, 200].map((g) => `<button type="button" class="seg-btn ${state.dailyGoal === g ? 'is-active' : ''}" data-goal="${g}">${g}</button>`).join('')}
        </div>
      </div>
    </section>

    <section class="panel-card">
      <h2 class="section-title" style="font-size:19px;margin-bottom:8px">Самые сложные темы по вашей статистике</h2>
      ${weakRows.length
        ? `<div class="rows-list">
            ${weakRows
              .map(
                ({ t, st, pct }) => `<div class="row-item">
                  <div class="row-item__left">
                    <span class="badge ${pct < 65 ? 'badge--warn' : 'badge--ok'}">№${t.id}</span>
                    <span>${esc(t.short)}</span>
                    <span class="mono muted" style="font-size:13px">${st.c}/${st.a} (${pct}%)</span>
                  </div>
                  <button type="button" class="btn btn--secondary btn--sm" data-s-drill="${t.id}">Тренировать</button>
                </div>`
              )
              .join('')}
          </div>`
        : '<p class="muted" style="font-size:14px">Пока нет ответов. Решите хотя бы 10 вопросов, чтобы увидеть личный рейтинг тем.</p>'}
    </section>

    <section class="panel-card">
      <h2 class="section-title" style="font-size:19px;margin-bottom:8px">Последние билеты и спринты</h2>
      ${state.recentTickets.length
        ? `<div class="rows-list">
            ${state.recentTickets
              .map(
                (r) => `<div class="row-item">
                  <div class="row-item__left">
                    <span class="badge">${esc(r.kind)}</span>
                    <span class="mono">${r.correct}/${r.total}</span>
                  </div>
                  <span class="mono" style="font-weight:600">${esc(r.grade)}</span>
                </div>`
              )
              .join('')}
          </div>`
        : '<p class="muted" style="font-size:14px">Здесь появятся результаты экзаменационных билетов по 20 вопросов и 60-секундных спринтов.</p>'}
    </section>

    ${state.oralHistory.length
      ? `<section class="panel-card">
          <h2 class="section-title" style="font-size:19px;margin-bottom:8px">Последние устные билеты</h2>
          <div class="rows-list">
            ${state.oralHistory
              .map((h) => {
                const label = (g) => (g === 2 ? 'уверенно' : g === 1 ? 'плаваю' : g === 0 ? 'слабо' : 'без оценки');
                return `<div class="row-item">
                  <div class="row-item__left">
                    <span class="badge">№${h.topics[0]} + №${h.topics[1]}</span>
                    <span class="muted" style="font-size:13px">${esc(label(h.graded[h.topics[0]]))} · ${esc(label(h.graded[h.topics[1]]))}</span>
                  </div>
                </div>`;
              })
              .join('')}
          </div>
        </section>`
      : ''}

    <section class="panel-card">
      <h2 class="section-title" style="font-size:19px;margin-bottom:6px">Перенос прогресса и сброс</h2>
      <p class="muted" style="font-size:14px">Сохраните JSON-файл, чтобы перенести статистику между телефоном и компьютером.</p>
      <div class="danger-row">
        <button type="button" class="btn btn--secondary btn--sm" id="btn-export">Экспорт JSON</button>
        <label class="btn btn--secondary btn--sm" style="cursor:pointer">
          Импорт JSON
          <input type="file" id="input-import" accept="application/json" hidden>
        </label>
        <button type="button" class="btn btn--secondary btn--sm" id="btn-reset" style="color:var(--err);border-color:var(--err-border)">
          ${confirmResetArmed ? 'Подтвердить полный сброс' : 'Сбросить прогресс'}
        </button>
      </div>
    </section>
  `;

  root.querySelectorAll('[data-goal]').forEach((b) => {
    b.addEventListener('click', () => {
      state.dailyGoal = Number(b.getAttribute('data-goal'));
      saveState(state);
      renderStats();
      showToast(`Дневная цель: ${state.dailyGoal}`);
    });
  });

  root.querySelectorAll('[data-s-drill]').forEach((b) => {
    b.addEventListener('click', () => {
      const tid = Number(b.getAttribute('data-s-drill'));
      const t = TOPIC_MAP.get(tid);
      startEndless({ title: `№${tid} · ${t.short}`, topicIds: [tid] });
    });
  });

  document.getElementById('btn-export').addEventListener('click', () => {
    const blob = new Blob([exportBackup(state)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `istoriya28-backup-${todayKey()}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1500);
    showToast('Резервная копия скачана');
  });

  document.getElementById('input-import').addEventListener('change', (ev) => {
    const input = ev.target;
    const file = input.files && input.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      let nextState = null;
      try {
        nextState = parseBackup(String(reader.result));
      } catch (err) {
        input.value = '';
        showToast(err.message || 'Не удалось прочитать файл');
        return;
      }
      input.value = '';
      state = nextState;
      pruneQuestionRefs(state, VALID_Q_IDS);
      setSoundEnabled(state.sound);
      saveState(state);
      syncHeaderControls();
      renderStats();
      showToast('Прогресс восстановлен');
    };
    reader.onerror = () => {
      input.value = '';
      showToast('Не удалось прочитать файл');
    };
    reader.readAsText(file, 'utf-8');
  });

  document.getElementById('btn-reset').addEventListener('click', () => {
    if (!confirmResetArmed) {
      confirmResetArmed = true;
      renderStats();
      return;
    }
    state = defaultState();
    setSoundEnabled(state.sound);
    saveState(state);
    confirmResetArmed = false;
    syncHeaderControls();
    renderStats();
    showToast('Статистика сброшена');
  });
}

function render() {
  if (currentView === 'home') renderHome();
  else if (currentView === 'quiz') renderQuiz();
  else if (currentView === 'tickets') renderTickets();
  else if (currentView === 'oral') renderOral();
  else if (currentView === 'guide') renderGuide();
  else if (currentView === 'stats') renderStats();
}

function wireGlobalControls() {
  document.querySelectorAll('header [data-nav], nav.tabbar [data-nav]').forEach((btn) => {
    btn.addEventListener('click', () => navigate(btn.getAttribute('data-nav')));
  });

  document.getElementById('btn-sound').addEventListener('click', () => {
    state.sound = !state.sound;
    setSoundEnabled(state.sound);
    saveState(state);
    syncHeaderControls();
    showToast(state.sound ? 'Звук включён' : 'Звук выключен');
  });

  document.getElementById('btn-theme').addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    localStorage.setItem('ir28_theme', next);
    const meta = document.getElementById('meta-theme-color');
    if (meta) meta.setAttribute('content', next === 'dark' ? '#151412' : '#F6F4EE');
    syncHeaderControls();
  });

  // Шторка конспекта
  document.getElementById('drawer-close').addEventListener('click', closeDrawer);
  document.getElementById('drawer-backdrop').addEventListener('click', closeDrawer);
  document.querySelectorAll('[data-drawer-tab]').forEach((b) => {
    b.addEventListener('click', () => {
      drawerDepth = b.getAttribute('data-drawer-tab');
      renderDrawer();
    });
  });

  // Модалка «Поделиться»
  const shareModal = document.getElementById('share-modal');
  const shareUrlInput = document.getElementById('share-url-input');
  const shareNativeBtn = document.getElementById('share-native-btn');

  const closeShareModal = () => {
    shareModal.hidden = true;
    if (lastFocusedEl && lastFocusedEl.isConnected) lastFocusedEl.focus();
    lastFocusedEl = null;
  };

  document.getElementById('btn-share').addEventListener('click', () => {
    lastFocusedEl = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const url = window.location.href.split('#')[0];
    shareUrlInput.value = url;
    shareNativeBtn.hidden = !navigator.share;
    shareModal.hidden = false;
    document.getElementById('share-close').focus();
  });
  document.getElementById('share-close').addEventListener('click', closeShareModal);
  shareModal.addEventListener('click', (ev) => {
    if (ev.target === shareModal) closeShareModal();
  });
  document.getElementById('share-copy-btn').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(shareUrlInput.value);
      showToast('Ссылка скопирована');
    } catch {
      shareUrlInput.select();
      showToast('Выделил ссылку — скопируйте вручную');
    }
  });
  shareNativeBtn.addEventListener('click', () => {
    navigator.share({
      title: 'История·28 — тренажёр к зачёту',
      text: `${fmtNum(QUESTIONS.length)} ${pluralRu(QUESTIONS.length, 'вопрос', 'вопроса', 'вопросов')} по 28 билетам Истории России (ФБ ТУСУР, до 1914 г.)`,
      url: shareUrlInput.value,
    }).catch(() => {});
  });

  // Клавиатурные шорткаты
  window.addEventListener('keydown', (ev) => {
    const tag = ev.target && ev.target.tagName;
    if (ev.key === 'Escape') {
      if (!shareModal.hidden) closeShareModal();
      else if (drawerTopicId !== null) closeDrawer();
      else if (currentView === 'quiz') navigate('home');
      return;
    }
    if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (currentView !== 'quiz' || !quiz || quiz.finished || drawerTopicId !== null || !shareModal.hidden) return;

    if (['1', '2', '3', '4'].includes(ev.key) && quiz.chosenIdx === null) {
      ev.preventDefault();
      answerCurrent(Number(ev.key) - 1);
    } else if ((ev.key === 'Enter' || ev.key === ' ') && quiz.chosenIdx !== null && quiz.kind !== 'sprint') {
      if (tag === 'BUTTON' || tag === 'A' || tag === 'SUMMARY') return;
      ev.preventDefault();
      nextQuestion();
    } else if (ev.key.toLowerCase() === 'h' || ev.key.toLowerCase() === 'р') {
      ev.preventDefault();
      openDrawer(quiz.current.q.t, 'simple');
    }
  });
}

async function boot() {
  setSoundEnabled(state.sound);
  wireGlobalControls();
  syncHeaderControls();

  try {
    const [qRes, tRes] = await Promise.all([
      fetch('./data/questions.json'),
      fetch('./data/topics.json'),
    ]);
    if (!qRes.ok || !tRes.ok) throw new Error('Ошибка загрузки базы вопросов');
    QUESTIONS = await qRes.json();
    VALID_Q_IDS = new Set(QUESTIONS.map((q) => q.id));
    pruneQuestionRefs(state, VALID_Q_IDS);
    TOPICS_DATA = await tRes.json();
    TOPIC_MAP = new Map(TOPICS_DATA.topics.map((t) => [t.id, t]));
    render();
  } catch (err) {
    root.innerHTML = `<section class="boot-screen">
      <p class="boot-screen__title">Не удалось загрузить базу</p>
      <p class="boot-screen__sub">${esc(err.message || 'Проверьте соединение и обновите страницу.')}</p>
      <button type="button" class="btn btn--primary" style="margin-top:16px" onclick="location.reload()">Повторить</button>
    </section>`;
  }

  if ('serviceWorker' in navigator && window.location.protocol !== 'file:') {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
}

boot();
