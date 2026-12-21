// Хранилище прогресса в localStorage с валидацией и безопасным резервным копированием
const KEY = 'ir28_state_v1';
const DAY_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;
const ALLOWED_GOALS = new Set([50, 100, 150, 200]);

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

function toSafeInt(v, min = 0, max = 1_000_000_000, fallback = 0) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(v)));
}

function sanitizePairMap(obj, keyCheck) {
  const out = {};
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return out;
  for (const [k, v] of Object.entries(obj)) {
    if (!keyCheck(k)) continue;
    if (!v || typeof v !== 'object' || Array.isArray(v)) continue;
    const a = toSafeInt(v.a, 0, 1_000_000, 0);
    const c = toSafeInt(v.c, 0, a, 0);
    out[k] = { a, c };
  }
  return out;
}

function sanitizeQStats(obj) {
  const out = {};
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return out;
  for (const [k, v] of Object.entries(obj)) {
    if (!/^\d+$/.test(k)) continue;
    if (!v || typeof v !== 'object' || Array.isArray(v)) continue;
    const a = toSafeInt(v.a, 0, 1_000_000, 0);
    if (a === 0) continue;
    const c = toSafeInt(v.c, 0, a, 0);
    const box = toSafeInt(v.box, 0, 4, 0);
    const last = toSafeInt(v.last, 0, Number.MAX_SAFE_INTEGER, 0);
    out[k] = { a, c, box, last };
  }
  return out;
}

function sanitizeTickets(arr) {
  if (!Array.isArray(arr)) return [];
  const out = [];
  for (const r of arr) {
    if (!r || typeof r !== 'object' || Array.isArray(r)) continue;
    if (typeof r.kind !== 'string' || !r.kind.trim()) continue;
    const total = toSafeInt(r.total, 0, 10_000, 0);
    const correct = toSafeInt(r.correct, 0, total, 0);
    const grade = typeof r.grade === 'string' ? r.grade.slice(0, 24) : String(correct);
    const ts = toSafeInt(r.ts, 0, Number.MAX_SAFE_INTEGER, 0);
    out.push({ ts, kind: r.kind.slice(0, 32), correct, total, grade });
    if (out.length >= 12) break;
  }
  return out;
}

function isValidTopicId(n) {
  return Number.isInteger(n) && n >= 1 && n <= 28;
}

function sanitizeOralHistory(arr) {
  if (!Array.isArray(arr)) return [];
  const out = [];
  for (const h of arr) {
    if (!h || typeof h !== 'object' || Array.isArray(h)) continue;
    if (!Array.isArray(h.topics) || h.topics.length !== 2) continue;
    const [t1, t2] = h.topics;
    if (!isValidTopicId(t1) || !isValidTopicId(t2) || t1 === t2) continue;
    const graded = {};
    if (h.graded && typeof h.graded === 'object') {
      for (const tid of [t1, t2]) {
        const g = h.graded[tid];
        graded[tid] = g === 0 || g === 1 || g === 2 ? g : null;
      }
    } else {
      graded[t1] = null;
      graded[t2] = null;
    }
    out.push({
      ts: toSafeInt(h.ts, 0, Number.MAX_SAFE_INTEGER, 0),
      topics: [t1, t2],
      graded,
    });
    if (out.length >= 12) break;
  }
  return out;
}

function sanitizeOralDraft(d) {
  if (!d || typeof d !== 'object' || Array.isArray(d)) return null;
  if (!Array.isArray(d.topics) || d.topics.length !== 2) return null;
  const [t1, t2] = d.topics;
  if (!isValidTopicId(t1) || !isValidTopicId(t2) || t1 === t2) return null;
  const notes = {};
  const revealed = {};
  const graded = {};
  for (const tid of [t1, t2]) {
    notes[tid] = d.notes && typeof d.notes[tid] === 'string' ? d.notes[tid].slice(0, 8000) : '';
    revealed[tid] = Boolean(d.revealed && d.revealed[tid]);
    const g = d.graded ? d.graded[tid] : null;
    graded[tid] = g === 0 || g === 1 || g === 2 ? g : null;
  }
  const timeLeft = toSafeInt(d.timeLeft, 0, 15 * 60, 15 * 60);
  const running = Boolean(d.running && timeLeft > 0);
  const endsAt = running && typeof d.endsAt === 'number' && Number.isFinite(d.endsAt)
    ? d.endsAt
    : running
      ? Date.now() + timeLeft * 1000
      : null;
  return {
    topics: [t1, t2],
    notes,
    revealed,
    graded,
    timeLeft,
    running,
    endsAt,
    depth: d.depth === 'full' ? 'full' : 'simple',
    createdAt: toSafeInt(d.createdAt, 0, Number.MAX_SAFE_INTEGER, Date.now()),
  };
}

function sanitizeIdList(arr, maxLen = 80) {
  if (!Array.isArray(arr)) return [];
  const seen = new Set();
  const out = [];
  for (const id of arr) {
    if (!Number.isInteger(id) || id <= 0) continue;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return maxLen ? out.slice(-maxLen) : out;
}

function sanitizeState(parsed) {
  const base = defaultState();
  const totalAnswered = toSafeInt(parsed.totalAnswered, 0, 10_000_000, 0);
  const totalCorrect = toSafeInt(parsed.totalCorrect, 0, totalAnswered, 0);
  const bestStreak = toSafeInt(parsed.bestStreak, 0, totalCorrect, 0);
  const streak = toSafeInt(parsed.streak, 0, bestStreak, 0);
  const rawGoal = toSafeInt(parsed.dailyGoal, 10, 1000, base.dailyGoal);
  const dailyGoal = ALLOWED_GOALS.has(rawGoal) ? rawGoal : base.dailyGoal;
  const rawDiff = toSafeInt(parsed.diffFilter, 0, 3, 0);

  return {
    version: 1,
    totalAnswered,
    totalCorrect,
    streak,
    bestStreak,
    dailyGoal,
    sound: typeof parsed.sound === 'boolean' ? parsed.sound : base.sound,
    diffFilter: rawDiff,
    smartWeight: typeof parsed.smartWeight === 'boolean' ? parsed.smartWeight : base.smartWeight,
    days: sanitizePairMap(parsed.days, (k) => DAY_KEY_RE.test(k)),
    topics: sanitizePairMap(parsed.topics, (k) => /^\d{1,2}$/.test(k) && isValidTopicId(Number(k))),
    qStats: sanitizeQStats(parsed.qStats),
    wrongQueue: sanitizeIdList(parsed.wrongQueue, 0),
    recentTickets: sanitizeTickets(parsed.recentTickets),
    oralHistory: sanitizeOralHistory(parsed.oralHistory),
    oralDraft: sanitizeOralDraft(parsed.oralDraft),
    recentIds: sanitizeIdList(parsed.recentIds, 80),
  };
}

export function loadState() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return defaultState();
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return defaultState();
    return sanitizeState(parsed);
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

export function pruneQuestionRefs(state, validIdSet) {
  let changed = false;
  const nextWrong = state.wrongQueue.filter((id) => validIdSet.has(id));
  if (nextWrong.length !== state.wrongQueue.length) {
    state.wrongQueue = nextWrong;
    changed = true;
  }
  const nextRecent = state.recentIds.filter((id) => validIdSet.has(id));
  if (nextRecent.length !== state.recentIds.length) {
    state.recentIds = nextRecent;
    changed = true;
  }
  if (changed) saveState(state);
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

export function recordOralSelfGrade(state, topicId, score, prevScore = null) {
  // score: 2 = уверенно, 1 = плаваю, 0 = не знаю
  const tk = String(topicId);
  if (!state.topics[tk]) state.topics[tk] = { a: 0, c: 0 };
  const st = state.topics[tk];

  // Если студент изменил самооценку в этом же билете — сначала откатываем прежний вклад
  if (prevScore === 2) {
    st.a = Math.max(0, st.a - 1);
    st.c = Math.max(0, st.c - 1);
  } else if (prevScore === 1) {
    st.a = Math.max(0, st.a - 2);
    st.c = Math.max(0, st.c - 1);
  } else if (prevScore === 0) {
    st.a = Math.max(0, st.a - 1);
  }

  if (score === 2) {
    st.a += 1;
    st.c += 1;
  } else if (score === 1) {
    st.a += 2;
    st.c += 1;
  } else {
    st.a += 1;
  }
  if (st.c > st.a) st.c = st.a;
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
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('Файл не является корректным JSON');
  }
  if (
    !parsed ||
    typeof parsed !== 'object' ||
    Array.isArray(parsed) ||
    typeof parsed.totalAnswered !== 'number' ||
    !Number.isFinite(parsed.totalAnswered) ||
    parsed.totalAnswered < 0
  ) {
    throw new Error('Файл не похож на резервную копию История·28');
  }
  return sanitizeState(parsed);
}
