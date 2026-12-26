import { Solver2D, makeCoverageProbes } from './solver2d.ts';
import {
  AUTO_REVEAL_COVERAGE,
  BUTTON_REVEAL_COVERAGE,
  REVEAL_RECT,
  generateGift,
  solverConfigFor,
  type GiftSpec,
  type WrapperSpec,
} from './generator.ts';
import { GameView } from './scene.ts';
import './style.css';

const app = document.querySelector<HTMLDivElement>('#app');
if (!app) throw new Error('Не найден контейнер #app');

const countElement = document.querySelector<HTMLSpanElement>('#count');
const hintElement = document.querySelector<HTMLDivElement>('#hint');
const finishButton = document.querySelector<HTMLButtonElement>('#finish');
const nextButton = document.querySelector<HTMLButtonElement>('#next');

const STORAGE_KEY = 'unwrap-stress-count';
const revealProbes = makeCoverageProbes(REVEAL_RECT, 9, 7);
const STEP = 1 / 60;
const REVEAL_READY_MS = 900;
const BETWEEN_MS = 240;

function loadOpened(): number {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? Number.parseInt(raw, 10) : 0;
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

function saveOpened(value: number): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, String(value));
  } catch {
    return;
  }
}

function detectLowTier(): boolean {
  const nav = navigator as Navigator & { deviceMemory?: number };
  const cores = nav.hardwareConcurrency ?? 8;
  const memory = nav.deviceMemory ?? 8;
  return cores <= 4 || memory <= 4;
}

const quality = { low: detectLowTier() };
const view = new GameView(app);
view.setQuality(quality.low);

let opened = loadOpened();
let gift: GiftSpec | null = null;
let layerIndex = 0;
let solver: Solver2D | null = null;
let phase: 'wrapping' | 'between' | 'reveal' | 'next' = 'wrapping';
let revealStart = 0;
let betweenUntil = 0;
let manualAvailable = false;
let maxCoverage = 0;
let finishRequested = false;
let grabPointerId: number | null = null;
let accumulator = 0;
let lastFrame = performance.now();
let perfSamples = 0;
let perfSum = 0;

if (countElement) countElement.textContent = String(opened);

function setHint(text: string, visible: boolean): void {
  if (!hintElement) return;
  hintElement.textContent = text;
  hintElement.classList.toggle('is-hidden', !visible);
}

function hideButtons(): void {
  if (finishButton) finishButton.hidden = true;
  if (nextButton) nextButton.hidden = true;
}

function createSolverFor(spec: WrapperSpec): Solver2D {
  const next = new Solver2D(solverConfigFor(spec.presetId, spec.lowTier || quality.low));
  next.applyPinPattern(spec.pins);
  return next;
}

function beginLayer(): void {
  if (!gift) return;
  const wrapperSpec = gift.layers[layerIndex];
  solver = createSolverFor(wrapperSpec);
  view.setWrapper(wrapperSpec, solver);
  phase = 'wrapping';
  manualAvailable = false;
  maxCoverage = 0;
  finishRequested = false;
  grabPointerId = null;
  hideButtons();
  setHint(layerIndex > 0 ? 'Под обёрткой ещё один слой' : 'Потяни и порви обёртку', true);
}

function startGift(): void {
  const next = generateGift(opened, Math.random, quality.low);
  gift = next;
  layerIndex = 0;
  view.setGift(next);
  beginLayer();
}

function clearLayer(): void {
  if (!gift || phase !== 'wrapping') return;
  solver?.release();
  if (grabPointerId !== null && view.canvas.hasPointerCapture(grabPointerId)) {
    view.canvas.releasePointerCapture(grabPointerId);
  }
  grabPointerId = null;
  finishRequested = false;
  hideButtons();

  if (layerIndex < gift.layers.length - 1) {
    phase = 'between';
    view.fadeWrapper(0.22);
    betweenUntil = performance.now() + BETWEEN_MS;
    setHint('', false);
    return;
  }

  phase = 'reveal';
  revealStart = performance.now();
  setHint('', false);
  view.startReveal();
  opened += 1;
  if (countElement) countElement.textContent = String(opened);
  saveOpened(opened);
}

function nextGift(): void {
  if (phase !== 'next') return;
  startGift();
}

view.canvas.addEventListener('pointerdown', (event) => {
  if (event.pointerType === 'mouse' && event.button !== 0) return;

  if (phase === 'next') {
    nextGift();
    return;
  }

  if (phase !== 'wrapping' || !solver) return;

  const point = view.screenToSheet(event.clientX, event.clientY);
  if (!point) return;
  const index = solver.nearestGrabNode(point.x, point.y, 0.5);
  if (index === null) return;
  if (!solver.grab(index)) return;

  grabPointerId = event.pointerId;
  solver.setGrabTarget(point.x, point.y);
  view.canvas.setPointerCapture(event.pointerId);
  setHint('', false);
  event.preventDefault();
});

view.canvas.addEventListener('pointermove', (event) => {
  if (event.pointerId !== grabPointerId) return;
  if (phase !== 'wrapping' || !solver) return;
  const point = view.screenToSheet(event.clientX, event.clientY);
  if (point) solver.setGrabTarget(point.x, point.y);
  event.preventDefault();
});

function endGrab(event: PointerEvent): void {
  if (event.pointerId !== grabPointerId) return;
  solver?.release();
  grabPointerId = null;
  if (view.canvas.hasPointerCapture(event.pointerId)) {
    view.canvas.releasePointerCapture(event.pointerId);
  }
}

view.canvas.addEventListener('pointerup', endGrab);
view.canvas.addEventListener('pointercancel', endGrab);

finishButton?.addEventListener('click', () => {
  if (phase !== 'wrapping' || !manualAvailable) return;
  finishRequested = true;
});

nextButton?.addEventListener('click', () => {
  nextGift();
});

window.addEventListener('resize', () => {
  view.resize();
});

function trackPerformance(frameDelta: number): void {
  if (quality.low || frameDelta <= 0 || frameDelta > 0.2) return;
  perfSamples += 1;
  perfSum += frameDelta;
  if (perfSamples < 90) return;
  const average = perfSum / perfSamples;
  perfSamples = 0;
  perfSum = 0;
  if (average > 0.029) {
    quality.low = true;
    view.setQuality(true);
  }
}

function frame(now: number): void {
  const rawDt = (now - lastFrame) / 1000;
  lastFrame = now;
  const dt = Math.min(Math.max(rawDt, 0), 0.1);
  trackPerformance(rawDt);

  accumulator += dt;
  let steps = 0;
  while (accumulator >= STEP && steps < 5) {
    accumulator -= STEP;
    steps += 1;
    if (phase === 'wrapping' && solver && gift) {
      solver.step();
      const events = solver.takeBreakEvents();
      if (events.length > 0) {
        view.triggerSnap(events);
      }
    }
  }
  if (steps === 5) accumulator = 0;

  if (phase === 'wrapping' && solver && gift) {
    const restCoverage = solver.coverage(REVEAL_RECT);
    const visualCoverage = solver.openness(revealProbes);
    maxCoverage = Math.max(maxCoverage, restCoverage, visualCoverage);
    if (maxCoverage >= BUTTON_REVEAL_COVERAGE && !manualAvailable) {
      manualAvailable = true;
      if (finishButton) finishButton.hidden = false;
    }
    if (finishRequested || maxCoverage >= AUTO_REVEAL_COVERAGE) {
      clearLayer();
    }
  }

  const nowPerf = performance.now();
  if (phase === 'between' && nowPerf >= betweenUntil) {
    layerIndex += 1;
    beginLayer();
  }
  if (phase === 'reveal' && nowPerf - revealStart >= REVEAL_READY_MS) {
    phase = 'next';
    if (nextButton) nextButton.hidden = false;
  }

  view.update(dt);
  view.render();
  requestAnimationFrame(frame);
}

startGift();
lastFrame = performance.now();
requestAnimationFrame(frame);
