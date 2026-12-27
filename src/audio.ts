export type SoundMaterial = 'satin' | 'paper' | 'foil';

const SAMPLE_URLS = {
  paper_tear_1: 'paper_tear_1.mp3',
  paper_tear_2: 'paper_tear_2.mp3',
  paper_tear_3: 'paper_tear_3.mp3',
  wrapping_tear_long: 'wrapping_tear_long.mp3',
  foil_tear_1: 'foil_tear_1.mp3',
  foil_tear_2: 'foil_tear_2.mp3',
  foil_tear_3: 'foil_tear_3.mp3',
  fabric_tear_1: 'fabric_tear_1.mp3',
  fabric_tear_2: 'fabric_tear_2.mp3',
  paper_unwrap: 'paper_unwrap.mp3',
  foil_unwrap: 'foil_unwrap.mp3',
  fabric_unwrap: 'fabric_unwrap.mp3',
  candy_wrapper: 'candy_wrapper.mp3',
  box_open: 'box_open.mp3',
  cardboard_slide: 'cardboard_slide.mp3',
  paper_slide: 'paper_slide.mp3',
  slide_short: 'slide_short.mp3',
  reveal_chime: 'reveal_chime.mp3',
  shine_chime: 'shine_chime.mp3',
  click: 'click.mp3',
} as const;

export type SampleName = keyof typeof SAMPLE_URLS;

const TEAR_SAMPLES: Record<SoundMaterial, SampleName[]> = {
  paper: ['paper_tear_1', 'paper_tear_2', 'paper_tear_3'],
  foil: ['foil_tear_1', 'foil_tear_2', 'foil_tear_3', 'candy_wrapper'],
  satin: ['fabric_tear_1', 'fabric_tear_2'],
};

interface PlayOptions {
  gain?: number;
  rate?: number;
  delay?: number;
  offset?: number;
  duration?: number;
  pan?: number;
  highpass?: number;
}

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private muted = false;
  private lastTear = 0;
  private readonly volume = 0.45;
  private readonly lastTearName: Partial<Record<SoundMaterial, SampleName>> = {};
  private readonly rawBuffers = new Map<SampleName, Promise<ArrayBuffer | null>>();
  private readonly buffers = new Map<SampleName, AudioBuffer>();
  private decodeTask: Promise<void> | null = null;

  constructor() {
    for (const name of Object.keys(SAMPLE_URLS) as SampleName[]) {
      this.rawBuffers.set(name, this.fetchRaw(SAMPLE_URLS[name]));
    }
  }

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
    if (this.ctx) {
      void this.decodeAll();
      if (this.ctx.state === 'suspended') void this.ctx.resume();
    }
  }

  playTear(kind: SoundMaterial, count: number): void {
    const ctx = this.ready();
    if (!ctx) return;
    const now = ctx.currentTime;
    if (now - this.lastTear < 0.22) return;
    this.lastTear = now;
    const grains = count >= 8 ? 2 : 1;
    const names = TEAR_SAMPLES[kind];
    const baseGain = kind === 'foil' ? 0.34 : kind === 'satin' ? 0.27 : 0.36;
    const last = this.lastTearName[kind];

    for (let i = 0; i < grains; i += 1) {
      let name = names[Math.floor(Math.random() * names.length)];
      for (let attempt = 0; attempt < 3 && name === last; attempt += 1) {
        name = names[Math.floor(Math.random() * names.length)];
      }
      if (i === 0) this.lastTearName[kind] = name;
      const buffer = this.buffers.get(name);
      const maxDuration = kind === 'satin' ? 0.26 : 0.22;
      const duration = Math.min(
        buffer?.duration ?? maxDuration,
        (i === 0 ? 0.11 : 0.08) + Math.random() * maxDuration,
      );
      const maxOffset = buffer ? Math.max(0, buffer.duration - duration - 0.02) : 0;
      this.playSample(name, {
        gain: baseGain * (i === 0 ? 1 : 0.35),
        rate: 0.98 + Math.random() * 0.07,
        delay: i === 0 ? 0.003 : 0.025 + Math.random() * 0.02,
        offset: Math.random() * Math.min(maxOffset, 0.18),
        duration,
        pan: (Math.random() - 0.5) * 0.3,
        highpass: kind === 'satin' ? 260 : 150,
      });
    }
  }

  playUnwrap(kind: SoundMaterial): void {
    const ctx = this.ready();
    if (!ctx) return;
    if (kind === 'foil') {
      this.playSample('foil_unwrap', {
        gain: 0.28,
        rate: 0.95 + Math.random() * 0.1,
        offset: 0.04,
        duration: 0.62,
        pan: -0.12,
      });
      this.playSample('candy_wrapper', {
        gain: 0.08,
        rate: 1.02,
        delay: 0.04,
        offset: 0.18,
        duration: 0.36,
        pan: 0.18,
      });
    } else if (kind === 'satin') {
      this.playSample('fabric_unwrap', {
        gain: 0.23,
        rate: 0.92 + Math.random() * 0.08,
        offset: 0.12,
        duration: 0.56,
        pan: 0.1,
      });
      this.playSample('fabric_tear_2', {
        gain: 0.07,
        rate: 0.94,
        delay: 0.05,
        offset: 0.22,
        duration: 0.42,
        pan: -0.14,
      });
    } else {
      this.playSample('paper_unwrap', {
        gain: 0.72,
        rate: 0.96 + Math.random() * 0.08,
        offset: 0.45,
        duration: 0.58,
        pan: -0.08,
      });
      this.playSample('paper_tear_2', {
        gain: 0.1,
        rate: 0.9,
        delay: 0.03,
        offset: 0.08,
        duration: 0.34,
        pan: 0.16,
      });
    }
  }

  playLidLift(): void {
    const ctx = this.ready();
    if (!ctx) return;
    this.playSample('box_open', {
      gain: 0.27,
      rate: 0.94 + Math.random() * 0.1,
      duration: 0.38,
    });
  }

  playLidSlide(): void {
    const ctx = this.ready();
    if (!ctx) return;
    this.playSample('cardboard_slide', {
      gain: 0.18,
      rate: 0.95 + Math.random() * 0.1,
      offset: 0.12,
      duration: 0.52,
      pan: (Math.random() - 0.5) * 0.25,
    });
  }

  playReveal(): void {
    const ctx = this.ready();
    if (!ctx) return;
    this.playSample('reveal_chime', {
      gain: 0.19,
      rate: 1,
      delay: 0.05,
      duration: 1.1,
    });
    this.playSample('shine_chime', {
      gain: 0.045,
      rate: 1,
      delay: 0.14,
      duration: 0.85,
      pan: 0.12,
    });
  }

  playNext(): void {
    const ctx = this.ready();
    if (!ctx) return;
    this.playSample('slide_short', {
      gain: 0.15,
      rate: 1.02,
      duration: 0.3,
    });
    this.playSample('paper_slide', {
      gain: 0.08,
      rate: 1.05,
      delay: 0.02,
      offset: 0.25,
      duration: 0.28,
    });
  }

  playClick(): void {
    const ctx = this.ready();
    if (!ctx) return;
    this.playSample('click', {
      gain: 0.13,
      rate: 0.96 + Math.random() * 0.08,
      duration: 0.055,
    });
  }

  private async fetchRaw(file: string): Promise<ArrayBuffer | null> {
    try {
      const url = new URL(`./sounds/${file}`, document.baseURI).href;
      const response = await fetch(url);
      if (!response.ok) return null;
      return await response.arrayBuffer();
    } catch {
      return null;
    }
  }

  private async decodeAll(): Promise<void> {
    if (!this.ctx) return;
    if (this.decodeTask) return this.decodeTask;
    const ctx = this.ctx;
    this.decodeTask = (async () => {
      const names = Object.keys(SAMPLE_URLS) as SampleName[];
      await Promise.all(names.map(async (name) => {
        if (this.buffers.has(name)) return;
        const raw = await this.rawBuffers.get(name);
        if (!raw || raw.byteLength === 0) return;
        try {
          const decoded = await ctx.decodeAudioData(raw.slice(0));
          this.buffers.set(name, decoded);
        } catch {
          // A missing codec/sample should never break input handling.
        }
      }));
    })();
    await this.decodeTask;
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
  }

  private ready(): AudioContext | null {
    if (this.muted) return null;
    if (!this.ctx || !this.master) {
      this.init();
      void this.decodeAll();
    }
    if (!this.ctx || !this.master) return null;
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    if (this.buffers.size === 0) void this.decodeAll();
    return this.ctx;
  }

  private playSample(name: SampleName, options: PlayOptions = {}): void {
    const ctx = this.ready();
    if (!ctx || !this.master) return;
    const buffer = this.buffers.get(name);
    if (!buffer) return;

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = options.rate ?? 1;

    const gain = ctx.createGain();
    gain.gain.value = options.gain ?? 1;

    let head: AudioNode = source;
    if (options.highpass !== undefined) {
      const highpass = ctx.createBiquadFilter();
      highpass.type = 'highpass';
      highpass.frequency.value = options.highpass;
      highpass.Q.value = 0.7;
      source.connect(highpass);
      head = highpass;
    }

    let tail: AudioNode = gain;
    if (options.pan !== undefined && typeof ctx.createStereoPanner === 'function') {
      const panner = ctx.createStereoPanner();
      panner.pan.value = Math.max(-1, Math.min(1, options.pan));
      gain.connect(panner);
      tail = panner;
    }
    head.connect(gain);
    tail.connect(this.master);

    const when = ctx.currentTime + Math.max(0, options.delay ?? 0);
    const offset = Math.max(0, Math.min(buffer.duration - 0.01, options.offset ?? 0));
    const duration = options.duration !== undefined
      ? Math.max(0.01, Math.min(options.duration, buffer.duration - offset))
      : undefined;
    if (duration !== undefined) source.start(when, offset, duration);
    else source.start(when, offset);
  }
}
