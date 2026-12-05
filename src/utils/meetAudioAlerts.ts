export type MeetAlertKind = 'admit-request' | 'participant-joined' | 'test';

let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
    sharedAudioCtx = new Ctor();
  }
  return sharedAudioCtx;
}

export function unlockMeetAudio(): void {
  const ctx = getAudioContext();
  if (ctx && ctx.state === 'suspended') {
    void ctx.resume().catch(() => {});
  }
}

export function playMeetNotificationSound(kind: MeetAlertKind, volume = 0.7): void {
  const clamped = Math.max(0, Math.min(1, Number.isFinite(volume) ? volume : 0.7));
  if (clamped <= 0.01) return;

  const ctx = getAudioContext();
  if (!ctx) return;

  if (ctx.state === 'suspended') {
    void ctx.resume().catch(() => {});
  }

  const now = ctx.currentTime;
  const notes: Array<{ freq: number; start: number; dur: number; peak: number }> =
    kind === 'admit-request'
      ? [
          { freq: 587.33, start: 0, dur: 0.14, peak: 0.28 },
          { freq: 783.99, start: 0.11, dur: 0.16, peak: 0.32 },
          { freq: 987.77, start: 0.23, dur: 0.26, peak: 0.34 }
        ]
      : kind === 'participant-joined'
        ? [
            { freq: 523.25, start: 0, dur: 0.13, peak: 0.22 },
            { freq: 659.25, start: 0.1, dur: 0.22, peak: 0.26 }
          ]
        : [
            { freq: 659.25, start: 0, dur: 0.12, peak: 0.25 },
            { freq: 880.0, start: 0.1, dur: 0.2, peak: 0.28 }
          ];

  notes.forEach((n) => {
    try {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(n.freq, now + n.start);

      const peakGain = Math.max(0.005, n.peak * clamped);
      gain.gain.setValueAtTime(0.0001, now + n.start);
      gain.gain.exponentialRampToValueAtTime(peakGain, now + n.start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + n.start + n.dur);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + n.start);
      osc.stop(now + n.start + n.dur + 0.02);
    } catch {
      // Ignore Web Audio autoplay restrictions before first interaction
    }
  });
}
