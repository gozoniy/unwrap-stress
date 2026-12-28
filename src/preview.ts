import {
  Solver2D,
  makeCoverageProbes,
  type CoverageProbe,
  type CoverageRect,
} from './solver2d.ts';
import {
  AUTO_REVEAL_COVERAGE,
  BUTTON_REVEAL_COVERAGE,
  innerBoxGift,
  revealRectFor,
  solverConfigFor,
  type GiftSpec,
  type WrapperSpec,
} from './generator.ts';
import { GameView } from './scene.ts';
import { applyFilmStrength, PRESETS } from './presets.ts';
import { SoundEngine, type SoundMaterial } from './audio.ts';
import { onLanguageChange, t } from './i18n.ts';

const STEP = 1 / 60;
const REVEAL_READY_MS = 1000;
const BETWEEN_MS = 230;
const UNWRAP_TOTAL_MS = 630;
const INNER_BOX_MS = 560;
const WALL_OPEN_DISTANCE = 0.24;
const WALL_TEAR_OPEN_PROGRESS = 0.6;
const RIBBON_TEAR_DISTANCE = 0.24;
const SNOW_WIPE_RADIUS = 0.26;
const FILM_STRENGTH = 2;

type Phase = 'idle' | 'wrapping' | 'between' | 'wall' | 'inner' | 'reveal' | 'next';

function detectLowTier(): boolean {
  const nav = navigator as Navigator & { deviceMemory?: number };
  const cores = nav.hardwareConcurrency ?? 8;
  const memory = nav.deviceMemory ?? 8;
  return cores <= 4 || memory <= 4;
}

function soundKindFor(spec: WrapperSpec): SoundMaterial {
  const kind = PRESETS[spec.presetId].look.kind;
  if (kind === 'satin') return 'satin';
  if (kind === 'foil' || kind === 'glitter') return 'foil';
  return 'paper';
}

/**
 * Interactive 3D gift preview for the constructor. It runs the same GameView,
 * solver and box/layer sequence as the main game, without scoring or storage.
 */
export class GiftPreview {
  private readonly view: GameView;
  private readonly hintElement: HTMLElement;
  private readonly finishButton: HTMLButtonElement;
  private lowTier = detectLowTier();
  private audio: SoundEngine | null = null;

  private rootGift: GiftSpec | null = null;
  private gift: GiftSpec | null = null;
  private innerStage = false;
  private layerIndex = 0;
  private currentSoundKind: SoundMaterial = 'paper';
  private solver: Solver2D | null = null;
  private filmRect: CoverageRect = { minX: -1, maxX: 1, minY: -1, maxY: 1 };
  private filmProbes: CoverageProbe[] = [];
  private phase: Phase = 'idle';
  private betweenTarget: 'layer' | 'wall' | 'boxless' = 'layer';
  private revealStart = 0;
  private betweenUntil = 0;
  private innerUntil = 0;
  private manualAvailable = false;
  private maxCoverage = 0;
  private finishRequested = false;

  private readonly grabPointerIds = new Set<number>();
  private ribbonPointerId: number | null = null;
  private ribbonStartX = 0;
  private ribbonStartY = 0;
  private ribbonDx = 0;
  private ribbonDy = 0;
  private readonly snowPointerIds = new Set<number>();
  private inspectPointerId: number | null = null;
  private wallPointerId: number | null = null;
  private wallStartX = 0;
  private wallStartY = 0;
  private wallDx = 0;
  private wallDy = 0;

  private accumulator = 0;
  private lastFrame = performance.now();
  private perfSamples = 0;
  private perfSum = 0;
  private active = false;
  private onScreen = true;
  private rafId = 0;

  constructor(
    container: HTMLElement,
    hintElement: HTMLElement,
    resetButton: HTMLButtonElement,
    finishButton: HTMLButtonElement,
  ) {
    this.hintElement = hintElement;
    this.finishButton = finishButton;
    this.view = new GameView(container);
    this.view.setQuality(this.lowTier);
    this.view.canvas.classList.add('preview-canvas');
    this.view.canvas.setAttribute('aria-label', t('aria.previewCanvas'));

    this.view.canvas.addEventListener('touchmove', (event) => {
      if (event.cancelable) event.preventDefault();
    }, { passive: false });

    this.view.canvas.addEventListener('pointerdown', this.handlePointerDown);
    this.view.canvas.addEventListener('pointermove', this.handlePointerMove);
    this.view.canvas.addEventListener('pointerup', this.handlePointerUp);
    this.view.canvas.addEventListener('pointercancel', this.handlePointerCancel);

    resetButton.addEventListener('click', () => {
      this.ensureAudio();
      this.audio?.playClick();
      this.reset();
    });
    finishButton.addEventListener('click', () => {
      if (this.phase !== 'wrapping' || !this.manualAvailable) return;
      this.ensureAudio();
      this.audio?.playClick();
      this.finishRequested = true;
    });

    const handleResize = (): void => this.view.resize();
    window.addEventListener('resize', handleResize);
    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(handleResize);
      observer.observe(container);
    }

    const syncActivity = (): void => {
      this.setActive(this.onScreen && document.visibilityState !== 'hidden');
    };
    if (typeof IntersectionObserver !== 'undefined') {
      const observer = new IntersectionObserver((entries) => {
        const entry = entries[entries.length - 1];
        this.onScreen = Boolean(entry?.isIntersecting);
        syncActivity();
      }, { rootMargin: '100px' });
      observer.observe(container);
    } else {
      syncActivity();
    }
    document.addEventListener('visibilitychange', syncActivity);
    onLanguageChange(() => {
      this.view.canvas.setAttribute('aria-label', t('aria.previewCanvas'));
      this.renderHint();
    });
  }

  private renderHint(): void {
    this.hintElement.textContent = this.hintKey && this.hintVisible ? t(this.hintKey) : '';
    this.hintElement.classList.toggle('is-hidden', !this.hintVisible);
  }

  private setActive(active: boolean): void {
    if (this.active === active) return;
    this.active = active;
    if (active) {
      this.lastFrame = performance.now();
      this.accumulator = 0;
      this.requestFrame();
    } else if (this.rafId !== 0) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
  }

  private requestFrame(): void {
    if (!this.active || this.rafId !== 0) return;
    this.rafId = requestAnimationFrame(this.frame);
  }

  setGift(gift: GiftSpec): void {
    this.releaseAllPointers();
    this.solver = null;
    this.rootGift = gift;
    this.gift = gift;
    this.innerStage = false;
    this.layerIndex = 0;
    this.phase = 'wrapping';
    this.finishRequested = false;
    this.manualAvailable = false;
    this.maxCoverage = 0;
    this.setFinishVisible(false);
    this.view.setGift(gift);
    this.lastFrame = performance.now();
    this.accumulator = 0;
    this.beginLayer();
  }

  reset(): void {
    if (!this.rootGift) return;
    this.setGift(this.rootGift);
  }

  private ensureAudio(): void {
    if (!this.audio) {
      const audio = new SoundEngine();
      try {
        audio.setMuted(window.localStorage.getItem('unwrap-stress-muted') === '1');
      } catch {
        // Storage can be unavailable in private mode; keep sound enabled.
      }
      this.audio = audio;
    }
    this.audio.unlock();
  }

  private hintKey: string | null = null;
  private hintVisible = false;

  private setHint(key: string, visible: boolean): void {
    this.hintKey = visible && key ? key : null;
    this.hintVisible = visible && Boolean(key);
    this.renderHint();
  }

  private setFinishVisible(visible: boolean): void {
    this.finishButton.hidden = !visible;
  }

  private releasePointer(pointerId: number | null): void {
    if (pointerId !== null && this.view.canvas.hasPointerCapture(pointerId)) {
      this.view.canvas.releasePointerCapture(pointerId);
    }
  }

  private releaseAllPointers(): void {
    this.solver?.release();
    for (const pointerId of this.grabPointerIds) this.releasePointer(pointerId);
    for (const pointerId of this.snowPointerIds) this.releasePointer(pointerId);
    this.releasePointer(this.ribbonPointerId);
    this.releasePointer(this.inspectPointerId);
    this.releasePointer(this.wallPointerId);
    this.grabPointerIds.clear();
    this.snowPointerIds.clear();
    this.ribbonPointerId = null;
    this.inspectPointerId = null;
    this.wallPointerId = null;
  }

  private createSolverFor(spec: WrapperSpec, currentGift: GiftSpec): Solver2D {
    const config = solverConfigFor(
      spec.presetId,
      spec.lowTier || this.lowTier,
      currentGift.box.width,
      currentGift.box.height,
    );
    applyFilmStrength(config, FILM_STRENGTH);
    const next = new Solver2D(config);
    next.applyPinPattern(spec.pins);
    return next;
  }

  private beginLayer(): void {
    if (!this.gift) return;
    const wrapperSpec = this.gift.layers[this.layerIndex];
    if (!wrapperSpec) return;
    this.currentSoundKind = soundKindFor(wrapperSpec);
    this.solver = this.createSolverFor(wrapperSpec, this.gift);
    this.filmRect = revealRectFor(this.gift.box.width, this.gift.box.height);
    this.filmProbes = makeCoverageProbes(this.filmRect, 9, 7);
    this.view.setUnderlayer(this.gift.layers[this.layerIndex + 1] ?? null);
    this.view.setWrapper(wrapperSpec, this.solver);
    this.phase = 'wrapping';
    this.manualAvailable = false;
    this.maxCoverage = 0;
    this.finishRequested = false;
    for (const pointerId of this.grabPointerIds) this.releasePointer(pointerId);
    for (const pointerId of this.snowPointerIds) this.releasePointer(pointerId);
    this.grabPointerIds.clear();
    this.snowPointerIds.clear();
    this.ribbonPointerId = null;
    this.inspectPointerId = null;
    this.setFinishVisible(false);
    if (this.layerIndex > 0) {
      this.setHint('hint.oneMoreLayer', true);
    } else if (this.innerStage) {
      this.setHint('hint.boxInBox', true);
    } else if (this.gift.snow) {
      this.setHint('hint.wipeSnow', true);
    } else if (this.gift.ribbon) {
      this.setHint('hint.pullRibbonOrFilm', true);
    } else {
      this.setHint('hint.pullFilm', true);
    }
  }

  private clearLayer(): void {
    if (!this.gift || this.phase !== 'wrapping') return;
    this.audio?.playUnwrap(this.currentSoundKind);
    this.solver?.release();
    for (const pointerId of this.grabPointerIds) this.releasePointer(pointerId);
    for (const pointerId of this.snowPointerIds) this.releasePointer(pointerId);
    this.grabPointerIds.clear();
    this.snowPointerIds.clear();
    this.releasePointer(this.ribbonPointerId);
    this.ribbonPointerId = null;
    this.finishRequested = false;
    this.manualAvailable = false;
    this.setFinishVisible(false);
    this.setHint('', false);

    this.view.removeRibbon();
    this.view.sweepAwaySnow();

    this.phase = 'between';
    if (this.layerIndex < this.gift.layers.length - 1) {
      this.betweenTarget = 'layer';
      this.view.fadeWrapper(0.22);
      this.betweenUntil = performance.now() + BETWEEN_MS;
    } else if (this.gift.boxless) {
      this.betweenTarget = 'boxless';
      this.view.fadeWrapper(0.22);
      this.view.fadeBoxlessShell(0.22);
      this.betweenUntil = performance.now() + 240;
    } else {
      this.betweenTarget = 'wall';
      this.view.fadeWrapper(0.2);
      this.view.unwrapBox(0.22);
      this.betweenUntil = performance.now() + UNWRAP_TOTAL_MS;
    }
  }

  private enterBoxlessReveal(): void {
    this.phase = 'reveal';
    this.revealStart = performance.now();
    this.setFinishVisible(false);
    this.setHint('', false);
    this.audio?.playReveal();
    this.view.beginBoxlessReveal();
  }

  private enterWall(): void {
    this.phase = 'wall';
    this.solver = null;
    this.view.setUnderlayer(null);
    this.wallPointerId = null;
    this.wallDx = 0;
    this.wallDy = 0;
    this.setFinishVisible(false);
    this.setHint(
      this.gift?.tearOpen ? 'hint.tearPerforation' : 'hint.pullWall',
      true,
    );
  }

  private openGift(): void {
    this.setFinishVisible(false);
    this.setHint('', false);
    this.audio?.playLidSlide();
    this.audio?.playReveal();
    this.view.openWall(this.wallDx, this.wallDy);
    if (this.gift?.inner) {
      this.phase = 'inner';
      this.innerUntil = performance.now() + INNER_BOX_MS;
      return;
    }
    this.phase = 'reveal';
    this.revealStart = performance.now();
  }

  private enterInnerBox(): void {
    if (!this.gift) return;
    const inner = innerBoxGift(this.gift);
    if (!inner) return;
    this.gift = inner;
    this.innerStage = true;
    this.layerIndex = 0;
    this.setFinishVisible(false);
    this.view.setInnerGift(inner);
    this.beginLayer();
  }

  private readonly handlePointerDown = (event: PointerEvent): void => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    this.ensureAudio();

    if (this.phase === 'next') {
      if (this.inspectPointerId !== null) return;
      this.inspectPointerId = event.pointerId;
      this.view.beginInspect(event.clientX, event.clientY);
      this.view.canvas.setPointerCapture(event.pointerId);
      this.setHint('', false);
      event.preventDefault();
      return;
    }

    if (this.phase === 'wrapping' && this.solver) {
      const point = this.view.screenToSheet(event.clientX, event.clientY);
      if (!point) return;

      if (this.ribbonPointerId === null && this.view.hasRibbon() && this.view.hitRibbon(point.x, point.y)) {
        this.ribbonPointerId = event.pointerId;
        this.ribbonStartX = point.x;
        this.ribbonStartY = point.y;
        this.ribbonDx = 0;
        this.ribbonDy = 0;
        this.view.beginRibbonDrag(point.x, point.y);
        this.audio?.playRibbon();
        this.view.canvas.setPointerCapture(event.pointerId);
        this.setHint('', false);
        event.preventDefault();
        return;
      }

      if (this.view.hasSnow() && this.view.snowPointHasSnow(point.x, point.y)) {
        this.snowPointerIds.add(event.pointerId);
        this.view.wipeSnowAt(point.x, point.y, SNOW_WIPE_RADIUS);
        this.audio?.playSnow();
        this.view.canvas.setPointerCapture(event.pointerId);
        this.setHint('', false);
        event.preventDefault();
        return;
      }

      const index = this.solver.nearestGrabNode(point.x, point.y, 0.5);
      if (index === null) return;
      if (!this.solver.grab(index, event.pointerId)) return;
      this.audio?.playGrab(this.currentSoundKind);

      this.grabPointerIds.add(event.pointerId);
      this.solver.setGrabTarget(point.x, point.y, event.pointerId);
      this.view.canvas.setPointerCapture(event.pointerId);
      this.setHint('', false);
      event.preventDefault();
      return;
    }

    if (this.phase === 'wall') {
      if (this.wallPointerId !== null) return;
      const point = this.view.screenToSheet(event.clientX, event.clientY);
      if (!point) return;
      this.wallPointerId = event.pointerId;
      this.wallStartX = point.x;
      this.wallStartY = point.y;
      this.wallDx = 0;
      this.wallDy = 0;
      this.audio?.playLidLift();
      this.view.beginWallDrag(point.x, point.y);
      this.view.canvas.setPointerCapture(event.pointerId);
      event.preventDefault();
    }
  };

  private readonly handlePointerMove = (event: PointerEvent): void => {
    if (event.pointerId === this.inspectPointerId) {
      if (this.phase === 'next') this.view.updateInspect(event.clientX, event.clientY);
      event.preventDefault();
      return;
    }

    if (event.pointerId === this.ribbonPointerId) {
      if (this.phase === 'wrapping') {
        const point = this.view.screenToSheet(event.clientX, event.clientY);
        if (point) {
          this.ribbonDx = point.x - this.ribbonStartX;
          this.ribbonDy = point.y - this.ribbonStartY;
          this.view.setRibbonDrag(this.ribbonDx, this.ribbonDy);
        }
      }
      event.preventDefault();
      return;
    }

    if (this.snowPointerIds.has(event.pointerId)) {
      if (this.phase === 'wrapping') {
        const point = this.view.screenToSheet(event.clientX, event.clientY);
        if (point) {
          this.view.wipeSnowAt(point.x, point.y, SNOW_WIPE_RADIUS);
          this.audio?.playSnow();
        }
      }
      event.preventDefault();
      return;
    }

    if (event.pointerId === this.wallPointerId && this.phase === 'wall') {
      const point = this.view.screenToSheet(event.clientX, event.clientY);
      if (point) {
        this.wallDx = point.x - this.wallStartX;
        this.wallDy = point.y - this.wallStartY;
        this.view.setWallDrag(this.wallDx, this.wallDy);
      }
      event.preventDefault();
      return;
    }

    if (!this.grabPointerIds.has(event.pointerId)) return;
    if (this.phase !== 'wrapping' || !this.solver) return;
    const point = this.view.screenToSheet(event.clientX, event.clientY);
    if (point) this.solver.setGrabTarget(point.x, point.y, event.pointerId);
    event.preventDefault();
  };

  private readonly handlePointerUp = (event: PointerEvent): void => {
    if (event.pointerId === this.inspectPointerId) {
      this.inspectPointerId = null;
      this.view.endInspect();
      this.releasePointer(event.pointerId);
      return;
    }

    if (event.pointerId === this.ribbonPointerId) {
      const pointerId = this.ribbonPointerId;
      this.ribbonPointerId = null;
      if (this.phase === 'wrapping') {
        if (Math.hypot(this.ribbonDx, this.ribbonDy) >= RIBBON_TEAR_DISTANCE) {
          this.view.tearRibbon();
          this.audio?.playTear('satin', 3);
        } else {
          this.view.returnRibbon();
        }
      }
      this.releasePointer(pointerId);
      return;
    }

    if (this.snowPointerIds.has(event.pointerId)) {
      this.snowPointerIds.delete(event.pointerId);
      this.releasePointer(event.pointerId);
      return;
    }

    if (event.pointerId === this.wallPointerId) {
      const pointerId = this.wallPointerId;
      this.wallPointerId = null;
      if (this.phase === 'wall') {
        if (this.gift?.tearOpen) {
          if (this.view.wallOpenProgress() >= WALL_TEAR_OPEN_PROGRESS) {
            this.openGift();
          } else if (!this.view.wallTearStarted()) {
            this.view.returnWall();
          }
        } else if (Math.hypot(this.wallDx, this.wallDy) >= WALL_OPEN_DISTANCE) {
          this.openGift();
        } else {
          this.view.returnWall();
        }
      }
      this.releasePointer(pointerId);
      return;
    }

    if (!this.grabPointerIds.has(event.pointerId)) return;
    this.grabPointerIds.delete(event.pointerId);
    this.solver?.release(event.pointerId);
    this.releasePointer(event.pointerId);
  };

  private readonly handlePointerCancel = (event: PointerEvent): void => {
    if (event.pointerId === this.inspectPointerId) {
      this.inspectPointerId = null;
      this.view.endInspect();
      this.releasePointer(event.pointerId);
      return;
    }

    if (event.pointerId === this.ribbonPointerId) {
      this.ribbonPointerId = null;
      if (this.phase === 'wrapping') this.view.returnRibbon();
      this.releasePointer(event.pointerId);
      return;
    }

    if (this.snowPointerIds.has(event.pointerId)) {
      this.snowPointerIds.delete(event.pointerId);
      this.releasePointer(event.pointerId);
      return;
    }

    if (event.pointerId === this.wallPointerId) {
      this.wallPointerId = null;
      if (this.phase === 'wall') this.view.returnWall();
      this.releasePointer(event.pointerId);
      return;
    }

    if (!this.grabPointerIds.has(event.pointerId)) return;
    this.grabPointerIds.delete(event.pointerId);
    this.solver?.release(event.pointerId);
    this.releasePointer(event.pointerId);
  };

  private trackPerformance(rawDt: number): void {
    if (this.lowTier || rawDt <= 0 || rawDt > 0.2) return;
    this.perfSamples += 1;
    this.perfSum += rawDt;
    if (this.perfSamples < 90) return;
    const average = this.perfSum / this.perfSamples;
    this.perfSamples = 0;
    this.perfSum = 0;
    if (average > 0.029) {
      this.lowTier = true;
      this.view.setQuality(true);
    }
  }

  private readonly frame = (now: number): void => {
    this.rafId = 0;
    if (!this.active) return;
    const rawDt = (now - this.lastFrame) / 1000;
    this.lastFrame = now;
    this.trackPerformance(rawDt);
    const dt = Math.min(Math.max(rawDt, 0), 0.1);

    this.accumulator += dt;
    let steps = 0;
    while (this.accumulator >= STEP && steps < 5) {
      this.accumulator -= STEP;
      steps += 1;
      if (this.phase === 'wrapping' && this.solver && this.gift) {
        this.solver.step();
        const events = this.solver.takeBreakEvents();
        if (events.length > 0) {
          this.view.triggerSnap(events);
          this.audio?.playTear(this.currentSoundKind, events.length);
        }
      }
    }
    if (steps === 5) this.accumulator = 0;

    if (this.phase === 'wrapping' && this.solver && this.gift) {
      const restCoverage = this.solver.coverage(this.filmRect);
      const visualCoverage = this.solver.openness(this.filmProbes);
      this.maxCoverage = Math.max(this.maxCoverage, restCoverage, visualCoverage);
      if (this.maxCoverage >= BUTTON_REVEAL_COVERAGE && !this.manualAvailable) {
        this.manualAvailable = true;
        this.setFinishVisible(true);
      }
      if (this.finishRequested || this.maxCoverage >= AUTO_REVEAL_COVERAGE) {
        this.clearLayer();
      }
    }

    const nowPerf = performance.now();
    if (this.phase === 'between' && nowPerf >= this.betweenUntil) {
      if (this.betweenTarget === 'layer') {
        this.layerIndex += 1;
        this.beginLayer();
      } else if (this.betweenTarget === 'boxless') {
        this.enterBoxlessReveal();
      } else {
        this.enterWall();
      }
    }
    if (this.phase === 'inner' && nowPerf >= this.innerUntil) {
      this.enterInnerBox();
    }
    if (this.phase === 'reveal' && nowPerf - this.revealStart >= REVEAL_READY_MS) {
      this.phase = 'next';
      this.setHint('hint.inspectOrReset', true);
    }

    this.view.update(dt);
    if (this.phase === 'wall' && this.gift?.tearOpen && this.view.wallOpenProgress() >= WALL_TEAR_OPEN_PROGRESS) {
      if (this.wallPointerId !== null) {
        const pointerId = this.wallPointerId;
        this.wallPointerId = null;
        this.releasePointer(pointerId);
      }
      this.openGift();
    }
    this.view.render();
    this.requestFrame();
  };
}
