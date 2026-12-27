export type SoundMaterial = 'satin' | 'paper' | 'foil';

const SAMPLE_URLS = {
  paper_tear_1: 'paper_tear_1.mp3',
  paper_tear_2: 'paper_tear_2.mp3',
  paper_tear_3: 'paper_tear_3.mp3',
  paper_tear_4: 'paper_tear_4.mp3',
  paper_tear_5: 'paper_tear_5.mp3',
  foil_tear_1: 'foil_tear_1.mp3',
  foil_tear_2: 'foil_tear_2.mp3',
  foil_tear_3: 'foil_tear_3.mp3',
  foil_tear_4: 'foil_tear_4.mp3',
  foil_unwrap: 'foil_unwrap.mp3',
  fabric_tear_1: 'fabric_tear_1.mp3',
  fabric_tear_2: 'fabric_tear_2.mp3',
  fabric_tear_3: 'fabric_tear_3.mp3',
  ribbon_swish: 'ribbon_swish.mp3',
  snow_step_1: 'snow_step_1.mp3',
  snow_step_2: 'snow_step_2.mp3',
  paper_grab: 'paper_grab.mp3',
  paper_tap: 'paper_tap.mp3',
  cardboard_tap_1: 'cardboard_tap_1.mp3',
  cardboard_tap_2: 'cardboard_tap_2.mp3',
  paper_unwrap: 'paper_unwrap.mp3',
  box_open: 'box_open.mp3',
  cardboard_slide: 'cardboard_slide.mp3',
  slide_short: 'slide_short.mp3',
  click: 'click.mp3',
} as const;

export type SampleName = keyof typeof SAMPLE_URLS;

const TEAR_SAMPLES: Record<SoundMaterial, SampleName[]> = {
  paper: ['paper_tear_1', 'paper_tear_2', 'paper_tear_3', 'paper_tear_4', 'paper_tear_5'],
  foil: ['foil_tear_1', 'foil_tear_2', 'foil_tear_3', 'foil_tear_4'],
  satin: ['fabric_tear_1', 'fabric_tear_2', 'fabric_tear_3'],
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
  private lastGrab = 0;
  private lastSnow = 0;
  private lastRibbon = 0;
  private readonly volume = 0.42;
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

  playTear(kind: SoundMaterial, _count: number): void {
    const ctx = this.ready();
    if (!ctx) return;
    const now = ctx.currentTime;
    if (now - this.lastTear < 0.22) return;
    this.lastTear = now;

    const names = TEAR_SAMPLES[kind];
    let name = names[Math.floor(Math.random() * names.length)];
    const last = this.lastTearName[kind];
    for (let attempt = 0; attempt < 3 && name === last && names.length > 1; attempt += 1) {
      name = names[Math.floor(Math.random() * names.length)];
    }
    this.lastTearName[kind] = name;
    const gain = kind === 'foil' ? 0.34 : kind === 'satin' ? 0.28 : 0.36;
    const buffer = this.buffers.get(name);
    this.playSample(name, {
      gain,
      rate: 0.99 + Math.random() * 0.05,
      duration: Math.min(0.32, buffer?.duration ?? 0.32),
      pan: (Math.random() - 0.5) * 0.25,
      highpass: kind === 'satin' ? 260 : 150,
    });
  }

  playUnwrap(kind: SoundMaterial): void {
    const ctx = this.ready();
    if (!ctx) return;
    if (kind === 'foil') {
      const name: SampleName = Math.random() < 0.35 ? 'foil_tear_4' : 'foil_unwrap';
      this.playSample(name, { gain: 0.27, rate: 0.96 + Math.random() * 0.08 });
    } else if (kind === 'satin') {
      const name: SampleName = Math.random() < 0.5 ? 'fabric_tear_2' : 'fabric_tear_3';
      this.playSample(name, { gain: 0.23, rate: 0.94 + Math.random() * 0.08 });
    } else {
      const name: SampleName = Math.random() < 0.3 ? 'paper_grab' : 'paper_unwrap';
      this.playSample(name, { gain: 0.95, rate: 0.98 + Math.random() * 0.05 });
    }
  }

  playGrab(kind: SoundMaterial): void {
    const ctx = this.ready();
    if (!ctx) return;
    const now = ctx.currentTime;
    if (now - this.lastGrab < 0.16) return;
    this.lastGrab = now;
    const name: SampleName = kind === 'paper'
      ? 'paper_grab'
      : kind === 'satin'
        ? 'ribbon_swish'
        : 'foil_tear_4';
    this.playSample(name, {
      gain: kind === 'paper' ? 0.16 : 0.13,
      rate: 0.97 + Math.random() * 0.07,
      duration: Math.min(0.24, this.buffers.get(name)?.duration ?? 0.24),
      pan: (Math.random() - 0.5) * 0.25,
    });
  }

  playSnow(): void {
    const ctx = this.ready();
    if (!ctx) return;
    const now = ctx.currentTime;
    if (now - this.lastSnow < 0.15) return;
    this.lastSnow = now;
    const name: SampleName = Math.random() < 0.5 ? 'snow_step_1' : 'snow_step_2';
    this.playSample(name, {
      gain: 0.23,
      rate: 0.94 + Math.random() * 0.12,
      duration: Math.min(0.25, this.buffers.get(name)?.duration ?? 0.25),
      pan: (Math.random() - 0.5) * 0.3,
      highpass: 160,
    });
  }

  playRibbon(): void {
    const ctx = this.ready();
    if (!ctx) return;
    const now = ctx.currentTime;
    if (now - this.lastRibbon < 0.16) return;
    this.lastRibbon = now;
    const name: SampleName = Math.random() < 0.5 ? 'ribbon_swish' : 'fabric_tear_3';
    this.playSample(name, {
      gain: 0.17,
      rate: 0.95 + Math.random() * 0.1,
      duration: Math.min(0.22, this.buffers.get(name)?.duration ?? 0.22),
      pan: (Math.random() - 0.5) * 0.25,
    });
  }

  playLidLift(): void {
    const ctx = this.ready();
    if (!ctx) return;
    const roll = Math.random();
    const name: SampleName = roll < 0.45
      ? 'box_open'
      : roll < 0.72
        ? 'cardboard_tap_1'
        : 'cardboard_tap_2';
    this.playSample(name, {
      gain: name === 'box_open' ? 0.27 : 0.2,
      rate: 0.97 + Math.random() * 0.06,
    });
  }

  playLidSlide(): void {
    const ctx = this.ready();
    if (!ctx) return;
    this.playSample('cardboard_slide', { gain: 0.17, rate: 1 });
  }

  playReveal(): void {
    // Victory/reveal jingle intentionally removed.
  }

  playNext(): void {
    const ctx = this.ready();
    if (!ctx) return;
    const name: SampleName = Math.random() < 0.65 ? 'slide_short' : 'paper_tap';
    this.playSample(name, { gain: name === 'paper_tap' ? 0.16 : 0.15, rate: 1 });
  }

  playClick(): void {
    const ctx = this.ready();
    if (!ctx) return;
    this.playSample('click', { gain: 0.12, rate: 1 });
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
          // A missing codec should never break input handling.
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
