const MUTE_STORAGE_KEY = 'planet_wars_sound_muted_v1';

class SoundEngine {
  private ctx: AudioContext | null = null;
  private muted = false;

  constructor() {
    this.muted = this.loadMutePref();
  }

  private loadMutePref(): boolean {
    try {
      if (typeof localStorage !== 'undefined') {
        return localStorage.getItem(MUTE_STORAGE_KEY) === 'true';
      }
    } catch {
      // Ignore storage errors
    }
    return false;
  }

  private saveMutePref(muted: boolean): void {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(MUTE_STORAGE_KEY, muted ? 'true' : 'false');
      }
    } catch {
      // Ignore storage errors
    }
  }

  private getContext(): AudioContext | null {
    if (this.muted) return null;
    if (typeof window === 'undefined') return null;

    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      try {
        this.ctx = new AudioCtx();
      } catch {
        return null;
      }
    }

    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {
        // Ignore autoplay resume errors
      });
    }

    return this.ctx;
  }

  private playTone(
    freqStart: number,
    freqEnd: number,
    duration: number,
    type: OscillatorType = 'sine',
    volume = 0.12,
    delay = 0
  ): void {
    const ctx = this.getContext();
    if (!ctx) return;

    try {
      const now = ctx.currentTime + delay;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = type;
      osc.frequency.setValueAtTime(Math.max(20, freqStart), now);
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), now + duration);

      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(volume, now + Math.min(0.02, duration * 0.2));
      gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start(now);
      osc.stop(now + duration + 0.02);
    } catch {
      // Ignore Web Audio scheduling errors
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(muted: boolean): void {
    this.muted = Boolean(muted);
    this.saveMutePref(this.muted);
  }

  public playClick(): void {
    this.playTone(680, 420, 0.055, 'triangle', 0.07);
  }

  public playLaunch(): void {
    this.playTone(260, 740, 0.14, 'sine', 0.09);
  }

  public playImpact(): void {
    this.playTone(180, 65, 0.12, 'sawtooth', 0.07);
  }

  public playCapture(): void {
    this.playTone(440, 660, 0.12, 'triangle', 0.1, 0);
    this.playTone(660, 880, 0.16, 'triangle', 0.1, 0.09);
  }

  public playVictory(): void {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((freq, idx) => {
      this.playTone(freq, freq * 1.02, 0.22, 'triangle', 0.11, idx * 0.11);
    });
  }

  public playDefeat(): void {
    const notes = [392.0, 349.23, 293.66, 220.0];
    notes.forEach((freq, idx) => {
      this.playTone(freq, freq * 0.96, 0.24, 'sawtooth', 0.07, idx * 0.13);
    });
  }

  public playAchievement(): void {
    const notes = [587.33, 739.99, 880.0, 1174.66];
    notes.forEach((freq, idx) => {
      this.playTone(freq, freq, 0.18, 'sine', 0.11, idx * 0.08);
    });
  }
}

export const soundEngine = new SoundEngine();
