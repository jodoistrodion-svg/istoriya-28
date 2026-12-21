// Тактильные звуковые сигналы на Web Audio API (0 внешних файлов)
let ctx = null;
let enabled = true;

export function setSoundEnabled(flag) {
  enabled = Boolean(flag);
}

export function isSoundEnabled() {
  return enabled;
}

function ensureCtx() {
  if (!enabled) return null;
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    try {
      ctx = new AC();
    } catch {
      return null;
    }
  }
  if (ctx.state === 'suspended') {
    ctx.resume().catch(() => {});
  }
  return ctx;
}

function tone(freq, startOffset, duration, gainPeak, type = 'triangle') {
  const c = ensureCtx();
  if (!c) return;
  const now = c.currentTime + startOffset;
  const osc = c.createOscillator();
  const gain = c.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, now);
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
  osc.connect(gain);
  gain.connect(c.destination);
  osc.start(now);
  osc.stop(now + duration + 0.02);
}

export function playCorrect(streak = 1) {
  const boost = Math.min(streak, 10) * 14;
  tone(440 + boost, 0, 0.14, 0.045, 'triangle');
  tone(660 + boost, 0.055, 0.18, 0.038, 'sine');
}

export function playWrong() {
  tone(195, 0, 0.16, 0.05, 'triangle');
  tone(155, 0.08, 0.22, 0.045, 'triangle');
}

export function playFinish(passed) {
  if (passed) {
    tone(440, 0, 0.16, 0.045, 'sine');
    tone(554.37, 0.09, 0.16, 0.045, 'sine');
    tone(659.25, 0.18, 0.28, 0.05, 'sine');
  } else {
    tone(329.63, 0, 0.18, 0.04, 'triangle');
    tone(277.18, 0.14, 0.26, 0.04, 'triangle');
  }
}

export function playTick() {
  tone(820, 0, 0.03, 0.015, 'sine');
}
