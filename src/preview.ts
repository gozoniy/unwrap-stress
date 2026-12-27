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
  private underSoundKind: SoundMaterial = 'paper';
  private solver: Solver2D | null = null;
  private underSolver: Solver2D | null = null;
  private grabSolver: Solver2D | null = null;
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

  private grabPointerId: number | null = null;
  private ribbonPointerId: number | null = null;
  private ribbonStartX = 0;
  private ribbonStartY = 0;
  private ribbonDx = 0;
  private ribbonDy = 0;
  private snowPointerId: number | null = null;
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
    this.view.canvas.setAttribute('aria-label', 'Интерактивное превью подарка');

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

  private setHint(text: string, visible: boolean): void {
    this.hintElement.textContent = text;
    this.hintElement.classList.toggle('is-hidden', !visible);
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
    this.underSolver?.release();
    this.grabSolver = null;
    for (const pointerId of [
      this.grabPointerId,
      this.ribbonPointerId,
      this.snowPointerId,
      this.inspectPointerId,
      this.wallPointerId,
    ]) {
      this.releasePointer(pointerId);
    }
    this.grabPointerId = null;
    this.ribbonPointerId = null;
    this.snowPointerId = null;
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

  private beginLayer(carryUnder = false): void {
    if (!this.gift) return;
    const wrapperSpec = this.gift.layers[this.layerIndex];
    if (!wrapperSpec) return;
    this.currentSoundKind = soundKindFor(wrapperSpec);
    const carried = carryUnder ? this.underSolver : null;
    this.solver = carried ?? this.createSolverFor(wrapperSpec, this.gift);
    const nextSpec = this.gift.layers[this.layerIndex + 1] ?? null;
    this.underSolver = nextSpec ? this.createSolverFor(nextSpec, this.gift) : null;
    this.underSoundKind = nextSpec ? soundKindFor(nextSpec) : this.currentSoundKind;
    this.filmRect = revealRectFor(this.gift.box.width, this.gift.box.height);
    this.filmProbes = makeCoverageProbes(this.filmRect, 9, 7);
    this.view.setUnderlayer(nextSpec, this.underSolver);
    this.view.setWrapper(wrapperSpec, this.solver);
    this.phase = 'wrapping';
    this.manualAvailable = false;
    this.maxCoverage = 0;
    this.finishRequested = false;
    this.grabPointerId = null;
    this.grabSolver = null;
    this.ribbonPointerId = null;
    this.snowPointerId = null;
    this.inspectPointerId = null;
    this.setFinishVisible(false);
    if (this.layerIndex > 0) {
      this.setHint('Под обёрткой ещё один слой', true);
    } else if (this.innerStage) {
      this.setHint('Коробка в коробке! Снимай упаковку', true);
    } else if (this.gift.snow) {
      this.setHint('Смахни снег и потяни плёнку', true);
    } else if (this.gift.ribbon) {
      this.setHint('Потяни за ленточку или плёнку', true);
    } else {
      this.setHint('Потяни и порви плёнку', true);
    }
  }

  private clearLayer(): void {
    if (!this.gift || this.phase !== 'wrapping') return;
    this.audio?.playUnwrap(this.currentSoundKind);
    this.solver?.release();
    this.underSolver?.release();
    this.grabSolver = null;
    this.releasePointer(this.grabPointerId);
    this.releasePointer(this.ribbonPointerId);
    this.releasePointer(this.snowPointerId);
    this.grabPointerId = null;
    this.ribbonPointerId = null;
    this.snowPointerId = null;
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
    this.underSolver = null;
    this.view.setUnderlayer(null);
    this.wallPointerId = null;
    this.wallDx = 0;
    this.wallDy = 0;
    this.setFinishVisible(false);
    this.setHint(
      this.gift?.tearOpen ? 'Потяни и оторви картон по пунктиру' : 'Потяни стенку и открой подарок',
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

      if (this.view.hasRibbon() && this.view.hitRibbon(point.x, point.y)) {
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
        this.snowPointerId = event.pointerId;
        this.view.wipeSnowAt(point.x, point.y, SNOW_WIPE_RADIUS);
        this.audio?.playSnow();
        this.view.canvas.setPointerCapture(event.pointerId);
        this.setHint('', false);
        event.preventDefault();
        return;
      }

      let targetSolver: Solver2D = this.solver;
      let targetSound = this.currentSoundKind;
      if (!this.solver.isPointCovered(point.x, point.y) && this.underSolver) {
        if (this.underSolver.isPointCovered(point.x, point.y)) {
          targetSolver = this.underSolver;
          targetSound = this.underSoundKind;
        } else {
          const topIndex = this.solver.nearestGrabNode(point.x, point.y, 0.38);
          const underIndex = this.underSolver.nearestGrabNode(point.x, point.y, 0.38);
          if (topIndex === null && underIndex !== null) {
            targetSolver = this.underSolver;
            targetSound = this.underSoundKind;
          }
        }
      }
      const index = targetSolver.nearestGrabNode(point.x, point.y, 0.5);
      if (index === null) return;
      if (!targetSolver.grab(index)) return;
      this.audio?.playGrab(targetSound);

      this.grabPointerId = event.pointerId;
      this.grabSolver = targetSolver;
      targetSolver.setGrabTarget(point.x, point.y);
      this.view.canvas.setPointerCapture(event.pointerId);
      this.setHint('', false);
      event.preventDefault();
      return;
    }

    if (this.phase === 'wall') {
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

    if (event.pointerId === this.snowPointerId) {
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

    if (event.pointerId !== this.grabPointerId) return;
    if (this.phase !== 'wrapping' || !this.grabSolver) return;
    const point = this.view.screenToSheet(event.clientX, event.clientY);
    if (point) this.grabSolver.setGrabTarget(point.x, point.y);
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

    if (event.pointerId === this.snowPointerId) {
      this.snowPointerId = null;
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

    if (event.pointerId !== this.grabPointerId) return;
    this.grabSolver?.release();
    this.grabSolver = null;
    this.grabPointerId = null;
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

    if (event.pointerId === this.snowPointerId) {
      this.snowPointerId = null;
      this.releasePointer(event.pointerId);
      return;
    }

    if (event.pointerId === this.wallPointerId) {
      this.wallPointerId = null;
      if (this.phase === 'wall') this.view.returnWall();
      this.releasePointer(event.pointerId);
      return;
    }

    if (event.pointerId !== this.grabPointerId) return;
    this.grabSolver?.release();
    this.grabSolver = null;
    this.grabPointerId = null;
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
          this.view.triggerSnap(events, 'top');
          this.audio?.playTear(this.currentSoundKind, events.length);
        }
        if (this.underSolver && this.underSolver !== this.solver) {
          this.underSolver.step();
          const underEvents = this.underSolver.takeBreakEvents();
          if (underEvents.length > 0) {
            this.view.triggerSnap(underEvents, 'under');
            this.audio?.playTear(this.underSoundKind, underEvents.length);
          }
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
        this.beginLayer(true);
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
      this.setHint('Потяни подарок, чтобы осмотреть, или сбрось его кнопкой ниже', true);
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
