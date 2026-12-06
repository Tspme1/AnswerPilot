/**
 * Web Audio API crisp synthesized UI feedback sounds for AnswerPilot.
 * - Error alert: E3 (玉石双敲警报)
 * - Completion chime: S3 (星光四音琶音)
 */

let audioCtx: AudioContext | null = null;
let lastPlayedAt = 0;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AC =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AC) return null;
  if (!audioCtx) {
    audioCtx = new AC();
  }
  if (audioCtx.state === 'suspended') {
    void audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

interface ToneOptions {
  type?: OscillatorType;
  gain?: number;
  attack?: number;
  glideTo?: number;
  shimmer?: boolean;
  volume?: number;
}

function playTone(
  ctx: AudioContext,
  freq: number,
  startOffset: number,
  duration: number,
  opts: ToneOptions = {}
): void {
  const vol = Math.max(0.1, Math.min(1.0, opts.volume ?? 0.7));
  const now = ctx.currentTime + startOffset;
  const type = opts.type ?? 'sine';
  const peak = (opts.gain ?? 0.35) * vol;
  const attack = opts.attack ?? 0.008;

  const osc = ctx.createOscillator();
  const gainNode = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, now);
  if (opts.glideTo) {
    osc.frequency.exponentialRampToValueAtTime(opts.glideTo, now + duration * 0.85);
  }

  gainNode.gain.setValueAtTime(0.0001, now);
  gainNode.gain.linearRampToValueAtTime(peak, now + attack);
  gainNode.gain.exponentialRampToValueAtTime(0.0001, now + duration);

  osc.connect(gainNode);
  gainNode.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + duration + 0.02);

  if (opts.shimmer) {
    const over = ctx.createOscillator();
    const overGain = ctx.createGain();
    over.type = 'sine';
    over.frequency.setValueAtTime(freq * 2, now);
    overGain.gain.setValueAtTime(0.0001, now);
    overGain.gain.linearRampToValueAtTime(peak * 0.25, now + attack);
    overGain.gain.exponentialRampToValueAtTime(0.0001, now + duration * 0.72);
    over.connect(overGain);
    overGain.connect(ctx.destination);
    over.start(now);
    over.stop(now + duration + 0.02);
  }
}

function canPlayDebounced(): boolean {
  const now = performance.now();
  if (now - lastPlayedAt < 250) {
    return false;
  }
  lastPlayedAt = now;
  return true;
}

/** E3: 玉石双敲警报 (932.33 -> 880 Hz, then 698.46 -> 622.25 Hz with harmonic shimmer) */
export function playErrorSound(volume = 0.7): void {
  if (!canPlayDebounced()) return;
  const ctx = getAudioContext();
  if (!ctx) return;
  playTone(ctx, 932.33, 0.0, 0.11, {
    type: 'sine',
    gain: 0.4,
    glideTo: 880,
    shimmer: true,
    volume,
  });
  playTone(ctx, 698.46, 0.14, 0.22, {
    type: 'sine',
    gain: 0.42,
    glideTo: 622.25,
    shimmer: true,
    volume,
  });
}

/** S3: 星光四音琶音 (C6-E6-G6-C7 crystalline arpeggio with harmonic shimmer on finale) */
export function playSuccessSound(volume = 0.7): void {
  if (!canPlayDebounced()) return;
  const ctx = getAudioContext();
  if (!ctx) return;
  [1046.5, 1318.51, 1567.98, 2093.0].forEach((freq, idx) => {
    playTone(ctx, freq, idx * 0.055, idx === 3 ? 0.38 : 0.18, {
      type: 'sine',
      gain: 0.26,
      shimmer: idx === 3,
      volume,
    });
  });
}
