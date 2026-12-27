export type SoundMaterial = 'satin' | 'paper' | 'foil';

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private muted = false;
  private lastTear = 0;
  private readonly volume = 0.85;

  get isMuted(): boolean {
    return this.muted;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.ctx && this.master) {
      this.master.gain.setTargetAtTime(muted ? 0 : this.volume, this.ctx.currentTime, 0.02);
    }
  }

  toggleMuted(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  unlock(): void {
    if (this.muted) return;
    if (!this.ctx) this.init();
    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
  }

  playTear(kind: SoundMaterial, count: number): void {
    const ctx = this.ready();
    if (!ctx) return;
    const now = ctx.currentTime;
    if (now - this.lastTear < 0.035) return;
    this.lastTear = now;
    const grains = Math.min(3, 1 + Math.floor(count / 4));

    for (let i = 0; i < grains; i++) {
      const when = now + Math.random() * 0.025;
      if (kind === 'foil') {
        this.noiseGrain(
          ctx,
          when,
          0.025 + Math.random() * 0.035,
          0.035 + Math.random() * 0.03,
          'bandpass',
          3200 + Math.random() * 3200,
          1.6,
        );
        if (Math.random() < 0.35) {
          this.tone(
            ctx,
            when,
            'triangle',
            1800 + Math.random() * 2200,
            900 + Math.random() * 1200,
            0.035,
            0.012,
          );
        }
      } else if (kind === 'satin') {
        this.noiseGrain(
          ctx,
          when,
          0.07 + Math.random() * 0.07,
          0.045 + Math.random() * 0.03,
          'bandpass',
          520 + Math.random() * 520,
          0.8,
          380 + Math.random() * 250,
        );
      } else {
        this.noiseGrain(
          ctx,
          when,
          0.04 + Math.random() * 0.045,
          0.05 + Math.random() * 0.03,
          'bandpass',
          1700 + Math.random() * 1500,
          1.1,
          900 + Math.random() * 800,
        );
        if (Math.random() < 0.2) {
          this.tone(ctx, when, 'triangle', 900 + Math.random() * 600, 300, 0.03, 0.012);
        }
      }
    }

    if (count >= 5) {
      this.noiseGrain(ctx, now, 0.09, 0.06, 'lowpass', 700, 0.7, 250);
      this.tone(ctx, now, 'sine', 160 + Math.random() * 50, 70, 0.12, 0.035);
    }
  }

  playUnwrap(kind: SoundMaterial): void {
    const ctx = this.ready();
    if (!ctx) return;
    const now = ctx.currentTime;
    const bright = kind === 'foil' ? 5200 : kind === 'satin' ? 2400 : 3600;
    this.noiseGrain(ctx, now, 0.42, 0.06, 'bandpass', bright, 0.8, 260);
    this.noiseGrain(ctx, now + 0.04, 0.32, 0.04, 'highpass', 1200, 0.7);
    if (kind === 'foil') {
      this.tone(ctx, now + 0.02, 'triangle', 2600, 900, 0.35, 0.02);
    }
  }

  playLidLift(): void {
    const ctx = this.ready();
    if (!ctx) return;
    const now = ctx.currentTime;
    this.tone(ctx, now, 'sine', 220, 110, 0.09, 0.05);
    this.noiseGrain(ctx, now, 0.035, 0.04, 'bandpass', 1800, 1.2);
  }

  playLidSlide(): void {
    const ctx = this.ready();
    if (!ctx) return;
    const now = ctx.currentTime;
    this.noiseGrain(ctx, now, 0.3, 0.06, 'bandpass', 1300, 0.8, 500);
    this.noiseGrain(ctx, now + 0.02, 0.24, 0.03, 'highpass', 900, 0.7);
  }

  playReveal(): void {
    const ctx = this.ready();
    if (!ctx) return;
    const now = ctx.currentTime + 0.08;
    const notes = [523.25, 659.25, 783.99, 1046.5];
    for (let i = 0; i < notes.length; i++) {
      const frequency = notes[i];
      const when = now + i * 0.075;
      this.tone(ctx, when, 'sine', frequency, frequency, 0.5, 0.05);
      this.tone(ctx, when, 'triangle', frequency * 2, frequency * 2, 0.25, 0.015);
    }
    this.noiseGrain(ctx, now + 0.1, 0.5, 0.02, 'highpass', 5000, 0.6);
  }

  playNext(): void {
    const ctx = this.ready();
    if (!ctx) return;
    const now = ctx.currentTime;
    this.noiseGrain(ctx, now, 0.28, 0.035, 'bandpass', 600, 0.7, 1800);
    this.tone(ctx, now + 0.02, 'sine', 330, 495, 0.16, 0.025);
  }

  playClick(): void {
    const ctx = this.ready();
    if (!ctx) return;
    this.tone(ctx, ctx.currentTime, 'triangle', 880, 660, 0.06, 0.03);
  }

  private init(): void {
    const AudioCtor = window.AudioContext
      ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtor) return;
    this.ctx = new AudioCtor();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.muted ? 0 : this.volume;

    const compressor = this.ctx.createDynamicsCompressor();
    compressor.threshold.value = -18;
    compressor.ratio.value = 4;
    this.master.connect(compressor).connect(this.ctx.destination);

    const length = Math.floor(this.ctx.sampleRate * 1.4);
    const buffer = this.ctx.createBuffer(1, length, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    this.noiseBuffer = buffer;
  }

  private ready(): AudioContext | null {
    if (this.muted || !this.ctx || !this.master) return null;
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  private noiseGrain(
    ctx: AudioContext,
    when: number,
    duration: number,
    gain: number,
    filterType: BiquadFilterType,
    frequency: number,
    q: number,
    sweepTo?: number,
  ): void {
    if (!this.noiseBuffer || !this.master) return;
    const source = ctx.createBufferSource();
    source.buffer = this.noiseBuffer;
    source.loop = true;

    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.setValueAtTime(frequency, when);
    if (sweepTo !== undefined) {
      filter.frequency.exponentialRampToValueAtTime(Math.max(40, sweepTo), when + duration);
    }
    filter.Q.value = q;

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, when);
    env.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), when + Math.min(0.015, duration * 0.25));
    env.gain.exponentialRampToValueAtTime(0.0001, when + duration);

    source.connect(filter).connect(env).connect(this.master);
    source.start(when, Math.random() * 0.8);
    source.stop(when + duration + 0.03);
  }

  private tone(
    ctx: AudioContext,
    when: number,
    type: OscillatorType,
    frequency: number,
    frequencyTo: number,
    duration: number,
    gain: number,
  ): void {
    if (!this.master) return;
    const oscillator = ctx.createOscillator();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(frequency, when);
    if (frequencyTo !== frequency) {
      oscillator.frequency.exponentialRampToValueAtTime(Math.max(30, frequencyTo), when + duration);
    }

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, when);
    env.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), when + 0.012);
    env.gain.exponentialRampToValueAtTime(0.0001, when + duration);

    oscillator.connect(env).connect(this.master);
    oscillator.start(when);
    oscillator.stop(when + duration + 0.03);
  }
}
