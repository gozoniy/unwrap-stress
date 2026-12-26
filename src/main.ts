import { Solver2D, makeCoverageProbes, type CoverageProbe, type CoverageRect, type SolverConfig } from './solver2d.ts';
import {
  AUTO_REVEAL_COVERAGE,
  BUTTON_REVEAL_COVERAGE,
  generateGift,
  revealRectFor,
  solverConfigFor,
  type GiftSpec,
  type WrapperSpec,
} from './generator.ts';
import { GameView } from './scene.ts';
import { applyFilmStrength, PRESETS } from './presets.ts';
import { SoundEngine, type SoundMaterial } from './audio.ts';
import './style.css';

const app = document.querySelector<HTMLDivElement>('#app');
if (!app) throw new Error('Не найден контейнер #app');

const countElement = document.querySelector<HTMLSpanElement>('#count');
const hintElement = document.querySelector<HTMLDivElement>('#hint');
const finishButton = document.querySelector<HTMLButtonElement>('#finish');
const nextButton = document.querySelector<HTMLButtonElement>('#next');
const strengthInput = document.querySelector<HTMLInputElement>('#strength');
const strengthValue = document.querySelector<HTMLSpanElement>('#strength-value');
const pbrDebugElement = document.querySelector<HTMLDivElement>('#pbr-debug');
const soundButton = document.querySelector<HTMLButtonElement>('#sound');

const STORAGE_KEY = 'unwrap-stress-count';
const STEP = 1 / 60;
const REVEAL_READY_MS = 1000;
const BETWEEN_MS = 230;
const UNWRAP_TOTAL_MS = 630;
const WALL_OPEN_DISTANCE = 0.24;

type Phase = 'wrapping' | 'between' | 'wall' | 'reveal' | 'next';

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

// iOS Safari can still rubber-band or scroll the page on swipes even with
// touch-action: none, so cancel touch scrolling explicitly on the play field.
const blockTouchScroll = (event: TouchEvent): void => {
  if (event.cancelable) event.preventDefault();
};
view.canvas.addEventListener('touchmove', blockTouchScroll, { passive: false });
document.addEventListener('touchmove', blockTouchScroll, { passive: false });
document.addEventListener('gesturestart' as keyof DocumentEventMap, (event) => event.preventDefault());

const audio = new SoundEngine();
let initialMuted = false;
try {
  initialMuted = window.localStorage.getItem('unwrap-stress-muted') === '1';
} catch {
  initialMuted = false;
}
audio.setMuted(initialMuted);

function paintSoundButton(): void {
  if (!soundButton) return;
  soundButton.classList.toggle('is-muted', audio.isMuted);
  soundButton.setAttribute('aria-pressed', String(!audio.isMuted));
}

paintSoundButton();

soundButton?.addEventListener('click', () => {
  const muted = audio.toggleMuted();
  try {
    window.localStorage.setItem('unwrap-stress-muted', muted ? '1' : '0');
  } catch {
    return;
  }
  paintSoundButton();
  if (!muted) {
    audio.unlock();
    audio.playClick();
  }
});

window.addEventListener('pointerdown', () => audio.unlock(), { capture: true, passive: true });
window.addEventListener('keydown', () => audio.unlock(), { capture: true, passive: true });

let opened = loadOpened();
let gift: GiftSpec | null = null;
let layerIndex = 0;
let currentSoundKind: SoundMaterial = 'paper';
let solver: Solver2D | null = null;
let filmRect: CoverageRect = { minX: -1, maxX: 1, minY: -1, maxY: 1 };
let filmProbes: CoverageProbe[] = [];
let phase: Phase = 'wrapping';
let betweenTarget: 'layer' | 'wall' = 'layer';
let revealStart = 0;
let betweenUntil = 0;
let manualAvailable = false;
let maxCoverage = 0;
let finishRequested = false;
let grabPointerId: number | null = null;
let wallPointerId: number | null = null;
let wallStartX = 0;
let wallStartY = 0;
let wallDx = 0;
let wallDy = 0;
let accumulator = 0;
let lastFrame = performance.now();
let perfSamples = 0;
let perfSum = 0;
let filmStrength = 1;
let baseSolverConfig: SolverConfig | null = null;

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

function setStrength(value: number): void {
  filmStrength = Math.min(3, Math.max(0.4, value));
  if (strengthValue) strengthValue.textContent = filmStrength.toFixed(2);
  if (solver && baseSolverConfig) {
    solver.config.damageStrain = baseSolverConfig.damageStrain;
    solver.config.snapStrain = baseSolverConfig.snapStrain;
    solver.config.damageRate = baseSolverConfig.damageRate;
    solver.config.propagation = baseSolverConfig.propagation;
    applyFilmStrength(solver.config, filmStrength);
  }
}

if (strengthInput) {
  const initial = Number.parseFloat(strengthInput.value);
  if (Number.isFinite(initial)) setStrength(initial);
  strengthInput.addEventListener('input', () => {
    setStrength(Number.parseFloat(strengthInput.value));
  });
}

function updatePbrDebug(): void {
  if (!pbrDebugElement) return;
  const info = view.getPbrDebugInfo();
  if (!info) {
    pbrDebugElement.textContent = 'PBR: —';
    return;
  }
  const maps = [
    info.colorMap ? 'map' : '',
    info.bumpMap ? 'bump' : '',
    info.roughnessMap ? 'rough' : '',
    info.envMap ? 'env' : '',
  ].filter(Boolean).join('+');
  const roughness = info.roughnessMap ? `map ${info.roughnessRange}` : info.roughness.toFixed(2);
  pbrDebugElement.textContent = [
    `PBR: ${info.preset}${info.lowTier ? ' low' : ''} · ${info.kind}`,
    `metal ${info.metalness.toFixed(2)} · rough ${roughness} · env ${info.envMapIntensity.toFixed(2)}`,
    `clearcoat ${info.clearcoat.toFixed(2)}/${info.clearcoatRoughness.toFixed(2)} · sheen ${info.sheen.toFixed(2)}/${info.sheenRoughness.toFixed(2)}`,
    `bump ${info.bumpScale.toFixed(3)} · maps ${maps}`,
  ].join('\n');
}

function createSolverFor(spec: WrapperSpec, currentGift: GiftSpec): Solver2D {
  const config = solverConfigFor(
    spec.presetId,
    spec.lowTier || quality.low,
    currentGift.box.width,
    currentGift.box.height,
  );
  baseSolverConfig = { ...config };
  applyFilmStrength(config, filmStrength);
  const next = new Solver2D(config);
  next.applyPinPattern(spec.pins);
  return next;
}

function beginLayer(): void {
  if (!gift) return;
  const wrapperSpec = gift.layers[layerIndex];
  currentSoundKind = PRESETS[wrapperSpec.presetId].look.kind;
  solver = createSolverFor(wrapperSpec, gift);
  filmRect = revealRectFor(gift.box.width, gift.box.height);
  filmProbes = makeCoverageProbes(filmRect, 9, 7);
  view.setUnderlayer(gift.layers[layerIndex + 1] ?? null);
  view.setWrapper(wrapperSpec, solver);
  updatePbrDebug();
  phase = 'wrapping';
  manualAvailable = false;
  maxCoverage = 0;
  finishRequested = false;
  grabPointerId = null;
  wallPointerId = null;
  hideButtons();
  setHint(layerIndex > 0 ? 'Под обёрткой ещё один слой' : 'Потяни и порви плёнку', true);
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
  audio.playUnwrap(currentSoundKind);
  solver?.release();
  if (grabPointerId !== null && view.canvas.hasPointerCapture(grabPointerId)) {
    view.canvas.releasePointerCapture(grabPointerId);
  }
  grabPointerId = null;
  finishRequested = false;
  manualAvailable = false;
  hideButtons();
  setHint('', false);

  phase = 'between';
  if (layerIndex < gift.layers.length - 1) {
    betweenTarget = 'layer';
    view.fadeWrapper(0.22);
    betweenUntil = performance.now() + BETWEEN_MS;
  } else {
    betweenTarget = 'wall';
    view.fadeWrapper(0.2);
    view.unwrapBox(0.22);
    betweenUntil = performance.now() + UNWRAP_TOTAL_MS;
  }
}

function enterWall(): void {
  phase = 'wall';
  solver = null;
  view.setUnderlayer(null);
  wallPointerId = null;
  wallDx = 0;
  wallDy = 0;
  hideButtons();
  setHint('Потяни стенку и открой подарок', true);
}

function openGift(): void {
  phase = 'reveal';
  revealStart = performance.now();
  hideButtons();
  setHint('', false);
  audio.playLidSlide();
  audio.playReveal();
  view.openWall(wallDx, wallDy);
  opened += 1;
  if (countElement) countElement.textContent = String(opened);
  saveOpened(opened);
}

function nextGift(): void {
  if (phase !== 'next') return;
  audio.playNext();
  startGift();
}

view.canvas.addEventListener('pointerdown', (event) => {
  if (event.pointerType === 'mouse' && event.button !== 0) return;

  if (phase === 'next') {
    nextGift();
    return;
  }

  if (phase === 'wrapping' && solver) {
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
    return;
  }

  if (phase === 'wall') {
    const point = view.screenToSheet(event.clientX, event.clientY);
    if (!point) return;
    wallPointerId = event.pointerId;
    wallStartX = point.x;
    wallStartY = point.y;
    wallDx = 0;
    wallDy = 0;
    audio.playLidLift();
    view.setWallDrag(0, 0);
    view.canvas.setPointerCapture(event.pointerId);
    event.preventDefault();
  }
});

view.canvas.addEventListener('pointermove', (event) => {
  if (event.pointerId === wallPointerId && phase === 'wall') {
    const point = view.screenToSheet(event.clientX, event.clientY);
    if (point) {
      wallDx = point.x - wallStartX;
      wallDy = point.y - wallStartY;
      view.setWallDrag(wallDx, wallDy);
    }
    event.preventDefault();
    return;
  }

  if (event.pointerId !== grabPointerId) return;
  if (phase !== 'wrapping' || !solver) return;
  const point = view.screenToSheet(event.clientX, event.clientY);
  if (point) solver.setGrabTarget(point.x, point.y);
  event.preventDefault();
});

view.canvas.addEventListener('pointerup', (event) => {
  if (event.pointerId === wallPointerId) {
    const pointerId = wallPointerId;
    wallPointerId = null;
    if (phase === 'wall') {
      if (Math.hypot(wallDx, wallDy) >= WALL_OPEN_DISTANCE) {
        openGift();
      } else {
        view.returnWall();
      }
    }
    if (view.canvas.hasPointerCapture(pointerId)) {
      view.canvas.releasePointerCapture(pointerId);
    }
    return;
  }

  if (event.pointerId !== grabPointerId) return;
  solver?.release();
  grabPointerId = null;
  if (view.canvas.hasPointerCapture(event.pointerId)) {
    view.canvas.releasePointerCapture(event.pointerId);
  }
});

view.canvas.addEventListener('pointercancel', (event) => {
  if (event.pointerId === wallPointerId) {
    wallPointerId = null;
    if (phase === 'wall') view.returnWall();
    if (view.canvas.hasPointerCapture(event.pointerId)) {
      view.canvas.releasePointerCapture(event.pointerId);
    }
    return;
  }

  if (event.pointerId !== grabPointerId) return;
  solver?.release();
  grabPointerId = null;
  if (view.canvas.hasPointerCapture(event.pointerId)) {
    view.canvas.releasePointerCapture(event.pointerId);
  }
});

finishButton?.addEventListener('click', () => {
  if (phase !== 'wrapping' || !manualAvailable) return;
  audio.playClick();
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
        audio.playTear(currentSoundKind, events.length);
      }
    }
  }
  if (steps === 5) accumulator = 0;

  if (phase === 'wrapping' && solver && gift) {
    const restCoverage = solver.coverage(filmRect);
    const visualCoverage = solver.openness(filmProbes);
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
    if (betweenTarget === 'layer') {
      layerIndex += 1;
      beginLayer();
    } else {
      enterWall();
    }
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
