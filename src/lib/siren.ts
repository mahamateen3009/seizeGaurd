// Web Audio API siren controller for the 20-second safety countdown

class SirenController {
  private ctx: AudioContext | null = null;
  private oscPrimary: OscillatorNode | null = null;
  private oscSecondary: OscillatorNode | null = null;
  private gainNode: GainNode | null = null;
  private sweepTimer: number | null = null;
  private vibrateTimer: number | null = null;
  private isMuted = false;
  private isPlaying = false;

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return null;

    if (!this.ctx || this.ctx.state === 'closed') {
      this.ctx = new AudioCtx();
    }
    return this.ctx;
  }

  public unlock(): void {
    const ctx = this.ensureContext();
    if (ctx && ctx.state === 'suspended') {
      void ctx.resume().catch(() => undefined);
    }
  }

  public start(): void {
    if (this.isPlaying) return;
    this.isPlaying = true;
    this.isMuted = false;

    const ctx = this.ensureContext();
    if (ctx) {
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => undefined);
      }

      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 2600;

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.45, ctx.currentTime);

      const osc1 = ctx.createOscillator();
      osc1.type = 'sawtooth';
      osc1.frequency.setValueAtTime(720, ctx.currentTime);

      const osc2 = ctx.createOscillator();
      osc2.type = 'triangle';
      osc2.frequency.setValueAtTime(980, ctx.currentTime);

      osc1.connect(filter);
      osc2.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);

      osc1.start();
      osc2.start();

      this.oscPrimary = osc1;
      this.oscSecondary = osc2;
      this.gainNode = gain;

      let highTone = false;
      this.sweepTimer = window.setInterval(() => {
        if (!this.ctx || !this.oscPrimary || !this.oscSecondary) return;
        highTone = !highTone;
        const now = this.ctx.currentTime;
        this.oscPrimary.frequency.setTargetAtTime(highTone ? 1140 : 680, now, 0.04);
        this.oscSecondary.frequency.setTargetAtTime(highTone ? 1420 : 880, now, 0.04);
      }, 340);
    }

    if ('vibrate' in navigator) {
      navigator.vibrate([320, 180, 320]);
      this.vibrateTimer = window.setInterval(() => {
        if (!this.isMuted && 'vibrate' in navigator) {
          navigator.vibrate([320, 180, 320]);
        }
      }, 1100);
    }
  }

  public setMuted(muted: boolean): void {
    this.isMuted = muted;
    if (this.ctx && this.gainNode) {
      this.gainNode.gain.setTargetAtTime(muted ? 0 : 0.45, this.ctx.currentTime, 0.02);
    }
    if (muted && 'vibrate' in navigator) {
      navigator.vibrate(0);
    }
  }

  public stop(): void {
    this.isPlaying = false;
    this.isMuted = false;

    if (this.sweepTimer !== null) {
      window.clearInterval(this.sweepTimer);
      this.sweepTimer = null;
    }

    if (this.vibrateTimer !== null) {
      window.clearInterval(this.vibrateTimer);
      this.vibrateTimer = null;
    }

    if ('vibrate' in navigator) {
      navigator.vibrate(0);
    }

    try {
      this.oscPrimary?.stop();
      this.oscPrimary?.disconnect();
    } catch {
      // Oscillator already stopped
    }
    try {
      this.oscSecondary?.stop();
      this.oscSecondary?.disconnect();
    } catch {
      // Oscillator already stopped
    }
    try {
      this.gainNode?.disconnect();
    } catch {
      // Gain already disconnected
    }

    this.oscPrimary = null;
    this.oscSecondary = null;
    this.gainNode = null;
  }
}

export const siren = new SirenController();

