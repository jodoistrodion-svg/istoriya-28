// Движок перемешивания, умного подбора вопросов и формирования билетов
export function shuffle(arr) {
  const out = arr.slice();
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = out[i];
    out[i] = out[j];
    out[j] = tmp;
  }
  return out;
}

export function presentQuestion(q) {
  // Каждый показ формирует свежую случайную перестановку вариантов А/Б/В/Г
  const options = shuffle([
    { text: q.a, correct: true },
    ...q.w.map((t) => ({ text: t, correct: false })),
  ]);
  return { q, options };
}

export function filterPool(allQuestions, { topicIds = null, diffFilter = 0, ids = null } = {}) {
  let pool = allQuestions;
  if (ids) {
    const set = new Set(ids);
    pool = pool.filter((q) => set.has(q.id));
  }
  if (topicIds && topicIds.length) {
    const tset = new Set(topicIds);
    pool = pool.filter((q) => tset.has(q.t));
  }
  if (diffFilter && diffFilter > 0) {
    const filtered = pool.filter((q) => q.d === diffFilter);
    if (filtered.length >= 1) pool = filtered;
  }
  return pool;
}

function questionWeight(q, state, weakSet) {
  const qs = state.qStats[String(q.id)];
  let w = 1.0;
  if (!qs) {
    // Новые вопросы — повышенный приоритет
    w = 2.6;
  } else {
    const acc = qs.c / qs.a;
    if (qs.box === 0 || acc < 0.5) w = 4.2;
    else if (qs.box === 1 || acc < 0.75) w = 2.4;
    else if (qs.box === 2) w = 1.3;
    else w = 0.55;
  }
  if (weakSet.has(q.t)) {
    w *= 1.45;
  }
  // Недавние вопросы резко понижаем, чтобы не было повторов подряд
  if (state.recentIds && state.recentIds.includes(q.id)) {
    w *= 0.08;
  }
  return w;
}

export function pickNextEndless(pool, state, weakTopics, lastId, smartWeight = true) {
  if (!pool.length) return null;
  if (pool.length === 1) return pool[0];

  const recentTail = new Set((state.recentIds || []).slice(-Math.min(35, Math.floor(pool.length * 0.45))));
  let candidates = pool.filter((q) => q.id !== lastId && !recentTail.has(q.id));
  if (!candidates.length) {
    candidates = pool.filter((q) => q.id !== lastId);
  }
  if (!candidates.length) candidates = pool;

  if (!smartWeight) {
    return candidates[Math.floor(Math.random() * candidates.length)];
  }

  const weakSet = new Set(weakTopics || []);
  const weights = candidates.map((q) => questionWeight(q, state, weakSet));
  const total = weights.reduce((acc, v) => acc + v, 0);
  let r = Math.random() * total;
  for (let i = 0; i < candidates.length; i += 1) {
    r -= weights[i];
    if (r <= 0) return candidates[i];
  }
  return candidates[candidates.length - 1];
}

const BLOCK_RANGES = [
  [1, 3],
  [4, 9],
  [10, 14],
  [15, 17],
  [18, 24],
  [25, 28],
];

export function buildExamTicket(allQuestions, count = 20, diffFilter = 0) {
  // Гарантирует покрытие всех 6 тематических блоков и максимум разных тем, как настоящий билет
  let pool = diffFilter > 0 ? allQuestions.filter((q) => q.d === diffFilter) : allQuestions;
  if (pool.length < count) pool = allQuestions;

  const byTopic = new Map();
  for (const q of shuffle(pool)) {
    if (!byTopic.has(q.t)) byTopic.set(q.t, []);
    byTopic.get(q.t).push(q);
  }

  const picked = [];
  const usedIds = new Set();
  const usedTopics = new Set();

  // Сначала берём по 1 случайному вопросу из каждого из 6 блоков
  for (const [lo, hi] of shuffle(BLOCK_RANGES)) {
    if (picked.length >= count) break;
    const blockTopics = shuffle([...byTopic.keys()].filter((tid) => tid >= lo && tid <= hi));
    if (blockTopics.length) {
      const tid = blockTopics[0];
      const q = byTopic.get(tid)[0];
      picked.push(q);
      usedIds.add(q.id);
      usedTopics.add(tid);
    }
  }

  // Затем добираем из оставшихся уникальных тем
  for (const tid of shuffle([...byTopic.keys()].filter((t) => !usedTopics.has(t)))) {
    if (picked.length >= count) break;
    const list = byTopic.get(tid);
    if (list && list.length) {
      picked.push(list[0]);
      usedIds.add(list[0].id);
      usedTopics.add(tid);
    }
  }

  if (picked.length < count) {
    for (const q of shuffle(pool)) {
      if (picked.length >= count) break;
      if (!usedIds.has(q.id)) {
        picked.push(q);
        usedIds.add(q.id);
      }
    }
  }
  return shuffle(picked);
}

export function pickOralPair(weakTopics, mode = 'mixed') {
  // mode: 'any' | 'mixed' (1 weak + 1 any) | 'weak' (2 weak)
  const all = Array.from({ length: 28 }, (_, i) => i + 1);
  const weak = shuffle(weakTopics && weakTopics.length ? weakTopics : [3, 14, 17, 18, 22, 26]);
  if (mode === 'weak' && weak.length >= 2) {
    return [weak[0], weak[1]];
  }
  if (mode === 'mixed' && weak.length >= 1) {
    const first = weak[0];
    const rest = shuffle(all.filter((id) => id !== first));
    return shuffle([first, rest[0]]);
  }
  const s = shuffle(all);
  return [s[0], s[1]];
}

export function getDynamicWeakTopics(state, baseWeak) {
  const set = new Set(baseWeak || []);
  for (let t = 1; t <= 28; t += 1) {
    const s = state.topics[String(t)];
    if (s && s.a >= 4 && s.c / s.a < 0.65) {
      set.add(t);
    }
  }
  return [...set].sort((a, b) => a - b);
}

export function formatTimer(sec) {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}
