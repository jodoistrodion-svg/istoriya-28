// Хранилище прогресса в localStorage с безопасным резервным копированием
const KEY = 'ir28_state_v1';

export function todayKey(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function defaultState() {
  return {
    version: 1,
    totalAnswered: 0,
    totalCorrect: 0,
    streak: 0,
    bestStreak: 0,
    dailyGoal: 100,
    sound: true,
    diffFilter: 0,      // 0 = любая, 1 = база, 2 = средняя, 3 = сложная
    smartWeight: true,  // умный повтор (слабые и ошибочные чаще)
    days: {},           // 'YYYY-MM-DD': { a: number, c: number }
    topics: {},         // topicId: { a: number, c: number }
    qStats: {},         // qId: { a: number, c: number, box: 0..4, last: ts }
    wrongQueue: [],     // массив id вопросов для работы над ошибками
    recentTickets: [],  // последние 12 прохождений билетов/спринтов
    oralHistory: [],    // последние 12 устных билетов
    oralDraft: null,    // сохранённый активный устный билет
    recentIds: [],      // анти-повтор буфер последних вопросов
  };
}

export function loadState() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return defaultState();
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return defaultState();
    const base = defaultState();
    return {
      ...base,
      ...parsed,
      days: parsed.days && typeof parsed.days === 'object' ? parsed.days : {},
      topics: parsed.topics && typeof parsed.topics === 'object' ? parsed.topics : {},
      qStats: parsed.qStats && typeof parsed.qStats === 'object' ? parsed.qStats : {},
      wrongQueue: Array.isArray(parsed.wrongQueue) ? parsed.wrongQueue : [],
      recentTickets: Array.isArray(parsed.recentTickets) ? parsed.recentTickets : [],
      oralHistory: Array.isArray(parsed.oralHistory) ? parsed.oralHistory : [],
      recentIds: Array.isArray(parsed.recentIds) ? parsed.recentIds : [],
    };
  } catch {
    return defaultState();
  }
}

export function saveState(state) {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    // переполнение или приватный режим — тихо продолжаем
  }
}

export function recordAnswer(state, question, isCorrect) {
  const dk = todayKey();
  if (!state.days[dk]) state.days[dk] = { a: 0, c: 0 };
  state.days[dk].a += 1;
  state.totalAnswered += 1;

  const tk = String(question.t);
  if (!state.topics[tk]) state.topics[tk] = { a: 0, c: 0 };
  state.topics[tk].a += 1;

  const qk = String(question.id);
  const prev = state.qStats[qk] || { a: 0, c: 0, box: 0, last: 0 };
  prev.a += 1;
  prev.last = Date.now();

  if (isCorrect) {
    state.totalCorrect += 1;
    state.days[dk].c += 1;
    state.topics[tk].c += 1;
    state.streak += 1;
    if (state.streak > state.bestStreak) state.bestStreak = state.streak;
    prev.c += 1;
    prev.box = Math.min(4, (prev.box || 0) + 1);
    const idx = state.wrongQueue.indexOf(question.id);
    if (idx !== -1) state.wrongQueue.splice(idx, 1);
  } else {
    state.streak = 0;
    prev.box = 0;
    if (!state.wrongQueue.includes(question.id)) {
      state.wrongQueue.push(question.id);
    }
  }
  state.qStats[qk] = prev;

  state.recentIds.push(question.id);
  if (state.recentIds.length > 80) {
    state.recentIds = state.recentIds.slice(-80);
  }
  saveState(state);
}

export function recordOralSelfGrade(state, topicId, score) {
  // score: 2 = уверенно, 1 = плаваю, 0 = не знаю
  const tk = String(topicId);
  if (!state.topics[tk]) state.topics[tk] = { a: 0, c: 0 };
  if (score === 2) {
    state.topics[tk].a += 1;
    state.topics[tk].c += 1;
  } else if (score === 1) {
    state.topics[tk].a += 2;
    state.topics[tk].c += 1;
  } else {
    state.topics[tk].a += 1;
  }
  saveState(state);
}

export function getTopicPct(state, topicId) {
  const s = state.topics[String(topicId)];
  if (!s || !s.a) return null;
  return Math.round((s.c / s.a) * 100);
}

export function getTodayCount(state) {
  const d = state.days[todayKey()];
  return d ? d.a : 0;
}

export function getTodayPct(state) {
  const d = state.days[todayKey()];
  if (!d || !d.a) return null;
  return Math.round((d.c / d.a) * 100);
}

export function exportBackup(state) {
  return JSON.stringify(state, null, 2);
}

export function parseBackup(text) {
  const parsed = JSON.parse(text);
  if (!parsed || typeof parsed !== 'object' || typeof parsed.totalAnswered !== 'number') {
    throw new Error('Файл не похож на резервную копию История·28');
  }
  const base = defaultState();
  return {
    ...base,
    ...parsed,
    days: parsed.days && typeof parsed.days === 'object' ? parsed.days : {},
    topics: parsed.topics && typeof parsed.topics === 'object' ? parsed.topics : {},
    qStats: parsed.qStats && typeof parsed.qStats === 'object' ? parsed.qStats : {},
    wrongQueue: Array.isArray(parsed.wrongQueue) ? parsed.wrongQueue : [],
    recentTickets: Array.isArray(parsed.recentTickets) ? parsed.recentTickets : [],
    oralHistory: Array.isArray(parsed.oralHistory) ? parsed.oralHistory : [],
    recentIds: Array.isArray(parsed.recentIds) ? parsed.recentIds : [],
  };
}
