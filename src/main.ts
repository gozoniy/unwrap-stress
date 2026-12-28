import { Solver2D, makeCoverageProbes, type CoverageProbe, type CoverageRect, type SolverConfig } from './solver2d.ts';
import {
  AUTO_REVEAL_COVERAGE,
  BUTTON_REVEAL_COVERAGE,
  generateGift,
  innerBoxGift,
  ornamentTintFor,
  packagingPoints,
  revealRectFor,
  solverConfigFor,
  type GiftSpec,
  type WrapperSpec,
} from './generator.ts';
import { GameView } from './scene.ts';
import { applyFilmStrength, PRESETS } from './presets.ts';
import { SoundEngine, type SoundMaterial } from './audio.ts';
import { encodeSharedGift, giftFromSharedConfig, readSharedGiftStateFromLocation, type SharedGiftConfig } from './shareGift.ts';
import { initI18n, onLanguageChange, t } from './i18n.ts';
import { shortenUrl } from './shortLink.ts';
import { loadTreeOrnaments, saveTreeOrnaments, type MemeTreeOrnament } from './memeTree.ts';
import { trackGoal } from './analytics.ts';
import './style.css';

const app = document.querySelector<HTMLDivElement>('#app');
if (!app) throw new Error('Не найден контейнер #app');

const countElement = document.querySelector<HTMLSpanElement>('#count');
const scoreElement = document.querySelector<HTMLSpanElement>('#score');
const comboElement = document.querySelector<HTMLDivElement>('#combo');
const comboValueElement = document.querySelector<HTMLSpanElement>('#combo-value');
const scorePopElement = document.querySelector<HTMLDivElement>('#score-pop');
const hintElement = document.querySelector<HTMLDivElement>('#hint');
const finishButton = document.querySelector<HTMLButtonElement>('#finish');
const nextButton = document.querySelector<HTMLButtonElement>('#next');
const giveOwnButton = document.querySelector<HTMLAnchorElement>('#give-own');
const hangButton = document.querySelector<HTMLButtonElement>('#hang-ornament');
const treeBackButton = document.querySelector<HTMLButtonElement>('#tree-back');
const treeOpenButton = document.querySelector<HTMLButtonElement>('#tree-open');
const strengthInput = document.querySelector<HTMLInputElement>('#strength');
const onlyFiguresInput = document.querySelector<HTMLInputElement>('#only-figures');
const strengthValue = document.querySelector<HTMLSpanElement>('#strength-value');
const pbrDebugElement = document.querySelector<HTMLDivElement>('#pbr-debug');
const soundButton = document.querySelector<HTMLButtonElement>('#sound');
const rushOpenButton = document.querySelector<HTMLButtonElement>('#rush-open');
const rushMenu = document.querySelector<HTMLDivElement>('#rush-menu');
const rushStartButton = document.querySelector<HTMLButtonElement>('#rush-start');
const rushCloseButton = document.querySelector<HTMLButtonElement>('#rush-close');
const rushRecordElement = document.querySelector<HTMLElement>('#rush-record');
const rushResultElement = document.querySelector<HTMLDivElement>('#rush-result');
const rushResultScoreElement = document.querySelector<HTMLElement>('#rush-result-score');
const rushResultGiftsElement = document.querySelector<HTMLElement>('#rush-result-gifts');
const rushNewRecordElement = document.querySelector<HTMLDivElement>('#rush-new-record');
const rushHud = document.querySelector<HTMLDivElement>('#rush-hud');
const rushTimeElement = document.querySelector<HTMLElement>('#rush-time');
const rushTimeWrap = document.querySelector<HTMLElement>('.rush-hud__time');
const rushHudScoreElement = document.querySelector<HTMLElement>('#rush-hud-score');
initI18n();

const giftNoteElement = document.querySelector<HTMLDivElement>('#gift-note');
const giftNoteScrollElement = document.querySelector<HTMLDivElement>('#gift-note-scroll');
const giftNoteFromElement = document.querySelector<HTMLDivElement>('#gift-note-from');
const giftNoteTextElement = document.querySelector<HTMLDivElement>('#gift-note-text');
const giftNoteStatusElement = document.querySelector<HTMLParagraphElement>('#share-status');
const shareSnapshotButton = document.querySelector<HTMLButtonElement>('#share-snapshot');
const linkErrorElement = document.querySelector<HTMLDivElement>('#link-error');
const linkErrorHomeButton = document.querySelector<HTMLButtonElement>('#link-error-home');

const STORAGE_KEY = 'unwrap-stress-count';
const SCORE_KEY = 'unwrap-stress-score';
const RUSH_BEST_KEY = 'unwrap-stress-rush-best';
const SESSION_GIFTS_KEY = 'unwrap-stress-session-gifts';
const FIRST_REVEAL_KEY = 'unwrap-stress-first-reveal';
const RUSH_DURATION_MS = 60_000;
const RUSH_NEXT_DELAY_MS = 700;
const STEP = 1 / 60;
const REVEAL_READY_MS = 1000;
const BETWEEN_MS = 230;
const UNWRAP_TOTAL_MS = 630;
const INNER_BOX_MS = 560;
const WALL_OPEN_DISTANCE = 0.24;
const WALL_TEAR_OPEN_PROGRESS = 0.8;
const RIBBON_TEAR_DISTANCE = 0.24;
const FAST_COMBO_SECONDS = 10;
const SPEED_TIERS: Array<[number, number]> = [
  [6, 2],
  [10, 1.5],
  [16, 1.2],
];
const SNOW_WIPE_RADIUS = 0.26;

type Phase = 'wrapping' | 'between' | 'wall' | 'inner' | 'reveal' | 'next' | 'rushEnd';

function loadStoredNumber(key: string): number {
  try {
    const raw = window.localStorage.getItem(key);
    const parsed = raw ? Number.parseInt(raw, 10) : 0;
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

function saveStoredNumber(key: string, value: number): void {
  try {
    window.localStorage.setItem(key, String(value));
  } catch {
    return;
  }
}

function loadSessionGifts(): number {
  try {
    const raw = window.sessionStorage.getItem(SESSION_GIFTS_KEY);
    const parsed = raw ? Number.parseInt(raw, 10) : 0;
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

function detectLowTier(): boolean {
  const nav = navigator as Navigator & { deviceMemory?: number };
  const cores = nav.hardwareConcurrency ?? 8;
  const memory = nav.deviceMemory ?? 8;
  return cores <= 4 || memory <= 4;
}

const quality = { low: detectLowTier() };
let view: GameView;
try {
  view = new GameView(app);
} catch (error) {
  console.error('Не удалось запустить 3D-сцену', error);
  app.textContent = '';
  const fallback = document.createElement('div');
  fallback.className = 'webgl-fallback';
  const title = document.createElement('h2');
  title.textContent = t('webgl.title');
  const text = document.createElement('p');
  text.textContent = t('webgl.text');
  fallback.append(title, text);
  app.append(fallback);
  throw error;
}
view.setQuality(quality.low);

// iOS Safari can still rubber-band or scroll the page on swipes even with
// touch-action: none, so cancel touch scrolling explicitly on the play field.
const blockTouchScroll = (event: TouchEvent): void => {
  const target = event.target;
  if (target instanceof Element && target.closest('#gift-note')) return;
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
  saveStoredNumber('unwrap-stress-muted', muted ? 1 : 0);
  paintSoundButton();
  if (!muted) {
    audio.unlock();
    audio.playClick();
  }
});

window.addEventListener('pointerdown', () => audio.unlock(), { capture: true, passive: true });
window.addEventListener('keydown', () => audio.unlock(), { capture: true, passive: true });

let opened = loadStoredNumber(STORAGE_KEY);
let score = loadStoredNumber(SCORE_KEY);
let comboStreak = 0;
let rootGift: GiftSpec | null = null;
let gift: GiftSpec | null = null;
let innerStage = false;
let unwrapStartedAt = performance.now();
let innerUntil = 0;

let layerIndex = 0;
let currentSoundKind: SoundMaterial = 'paper';
let solver: Solver2D | null = null;
let filmRect: CoverageRect = { minX: -1, maxX: 1, minY: -1, maxY: 1 };
let filmProbes: CoverageProbe[] = [];
let phase: Phase = 'wrapping';
let betweenTarget: 'layer' | 'wall' | 'boxless' = 'layer';
let revealStart = 0;
let betweenUntil = 0;
let manualAvailable = false;
let maxCoverage = 0;
let finishRequested = false;
const grabPointerIds = new Set<number>();
let ribbonPointerId: number | null = null;
let ribbonStartX = 0;
let ribbonStartY = 0;
let ribbonDx = 0;
let ribbonDy = 0;
const snowPointerIds = new Set<number>();
let inspectPointerId: number | null = null;
let wallPointerId: number | null = null;
let wallStartX = 0;
let wallStartY = 0;
let wallDx = 0;
let wallDy = 0;
let accumulator = 0;
let lastFrame = performance.now();
let perfSamples = 0;
let perfSum = 0;
let filmStrength = 2;
let onlyFigures = false;
try {
  onlyFigures = window.localStorage.getItem('unwrap-stress-only-figures') === '1';
} catch {
  onlyFigures = false;
}
let baseSolverConfig: SolverConfig | null = null;
const initialSharedState = readSharedGiftStateFromLocation();
let pendingSharedGift: SharedGiftConfig | null = initialSharedState.status === 'ok'
  ? initialSharedState.config
  : null;
let currentSharedConfig: SharedGiftConfig | null = null;
let brokenSharedGift = initialSharedState.status === 'invalid';
let giftNote: { from: string; msg: string } | null = null;
let snapshotStatusState: { key: string; warn: boolean } | null = null;
let treeOrnaments: MemeTreeOrnament[] = loadTreeOrnaments();
let hungThisGift = false;
let treeOpen = false;
let treePointerId: number | null = null;
let treeHanging: MemeTreeOrnament | null = null;
let rushMode = false;
let rushEndsAt = 0;
let rushNextAt = 0;
let rushScore = 0;
let rushOpened = 0;
let rushStartBest = 0;
let rushBest = loadStoredNumber(RUSH_BEST_KEY);
let sessionGifts = loadSessionGifts();
let firstRevealTracked = false;

function setInterfaceVisible(visible: boolean): void {
  document.body.classList.toggle('ui-hidden', !visible);
  updateShareButton();
}

function hideGiftNote(): void {
  if (giftNoteElement) giftNoteElement.hidden = true;
  if (giftNoteStatusElement) {
    giftNoteStatusElement.hidden = true;
    giftNoteStatusElement.textContent = '';
  }
  snapshotStatusState = null;
}

function showGiftNote(): void {
  if (rushMode) {
    hideGiftNote();
    return;
  }
  updateShareButton();
  if (!giftNoteElement) return;
  const hasText = Boolean(giftNote && (giftNote.from || giftNote.msg));
  if (!hasText) {
    hideGiftNote();
    return;
  }
  if (giftNoteFromElement) {
    giftNoteFromElement.textContent = giftNote?.from
      ? t('note.from', { name: giftNote.from })
      : t('note.forYou');
    giftNoteFromElement.hidden = !giftNote?.from && !giftNote?.msg;
  }
  if (giftNoteTextElement) {
    giftNoteTextElement.textContent = giftNote?.msg ?? '';
    giftNoteTextElement.hidden = !giftNote?.msg;
  }
  if (giftNoteStatusElement) {
    giftNoteStatusElement.hidden = true;
    giftNoteStatusElement.textContent = '';
    giftNoteStatusElement.classList.remove('is-warn');
  }
  giftNoteElement.hidden = false;
  giftNoteElement.classList.toggle(
    'is-scrollable',
    Boolean(giftNoteScrollElement
      && giftNoteScrollElement.scrollHeight > giftNoteScrollElement.clientHeight + 1),
  );
}

function updateShareButton(): void {
  if (!shareSnapshotButton) return;
  shareSnapshotButton.hidden = !currentSharedConfig
    || treeOpen
    || !(phase === 'reveal' || phase === 'next');
}

async function copyText(value: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    try {
      const area = document.createElement('textarea');
      area.value = value;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.left = '-9999px';
      document.body.appendChild(area);
      area.select();
      const copied = document.execCommand('copy');
      area.remove();
      return copied;
    } catch {
      return false;
    }
  }
}

function snapshotUrlFor(config: SharedGiftConfig): string {
  const url = new URL('./snapshot.html', window.location.href);
  url.hash = `gift=${encodeSharedGift(config)}`;
  return url.href;
}

function setSnapshotStatus(key: string, warn = false): void {
  snapshotStatusState = key ? { key, warn } : null;
  if (!giftNoteStatusElement) return;
  giftNoteStatusElement.textContent = key ? t(key) : '';
  giftNoteStatusElement.hidden = !key;
  giftNoteStatusElement.classList.toggle('is-warn', warn);
}

async function shareSnapshot(): Promise<void> {
  if (!currentSharedConfig) return;
  trackGoal('share_snapshot');
  const fullUrl = snapshotUrlFor(currentSharedConfig);
  setSnapshotStatus('share.shortening');
  const url = (await shortenUrl(fullUrl)) ?? fullUrl;
  setSnapshotStatus('');
  const nav = navigator as Navigator & {
    share?: (data: { title?: string; text?: string; url?: string }) => Promise<void>;
  };
  if (typeof nav.share === 'function') {
    try {
      await nav.share({
        title: t('share.snapshotTitle'),
        text: t('share.snapshotText'),
        url,
      });
      setSnapshotStatus('snapshot.statusSent');
      return;
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
    }
  }
  const copied = await copyText(url);
  if (copied) {
    setSnapshotStatus('snapshot.statusCopied');
  } else {
    setSnapshotStatus('snapshot.statusCopyFailed', true);
    window.prompt(t('snapshot.promptCopy'), url);
  }
}

function comboMultiplier(): number {
  return 1 + 0.25 * Math.min(comboStreak, 8);
}

function formatMultiplier(value: number): string {
  return `×${Number(value.toFixed(2))}`;
}

function updateHud(): void {
  if (countElement) countElement.textContent = String(rushMode ? rushOpened : opened);
  if (scoreElement) scoreElement.textContent = String(rushMode ? rushScore : score);
  if (comboElement) {
    comboElement.hidden = comboStreak <= 0;
    comboElement.classList.toggle('is-active', comboStreak > 0);
  }
  if (comboValueElement) comboValueElement.textContent = formatMultiplier(comboMultiplier());
}

function updateRushHud(now = performance.now()): void {
  if (!rushMode) return;
  if (rushHudScoreElement) rushHudScoreElement.textContent = String(rushScore);
  if (rushTimeElement) {
    const remaining = Math.max(0, rushEndsAt - now);
    const seconds = Math.ceil(remaining / 1000);
    const text = String(seconds);
    if (rushTimeElement.textContent !== text) rushTimeElement.textContent = text;
    rushTimeWrap?.classList.toggle('is-low', seconds <= 10);
  }
}

function trackGiftOpened(): void {
  if (!firstRevealTracked) {
    firstRevealTracked = true;
    let alreadyTracked = false;
    try {
      alreadyTracked = window.sessionStorage.getItem(FIRST_REVEAL_KEY) === '1';
      window.sessionStorage.setItem(FIRST_REVEAL_KEY, '1');
    } catch {
      // Storage unavailable: still fire once per page load.
    }
    if (!alreadyTracked) trackGoal('first_reveal');
  }
  sessionGifts += 1;
  try {
    window.sessionStorage.setItem(SESSION_GIFTS_KEY, String(sessionGifts));
  } catch {
    // Storage unavailable: keep the in-memory counter.
  }
  trackGoal('gift_opened', {
    gifts: sessionGifts,
    mode: rushMode ? 'rush' : 'normal',
  });
  trackGoal('session_gifts', { gifts: sessionGifts });
}

function refreshRushLabels(): void {
  const resultShown = phase === 'rushEnd';
  if (rushStartButton) rushStartButton.textContent = t(resultShown ? 'rush.restart' : 'rush.start');
  if (rushCloseButton) rushCloseButton.textContent = t(resultShown ? 'rush.exit' : 'rush.close');
}

function openRushMenu(): void {
  if (!rushMenu || rushMode) return;
  if (rushResultElement) rushResultElement.hidden = true;
  if (rushRecordElement) rushRecordElement.textContent = String(rushBest);
  refreshRushLabels();
  rushMenu.hidden = false;
}

function closeRushMenu(): void {
  if (!rushMenu || rushMenu.hidden) return;
  if (phase === 'rushEnd') {
    exitRush();
    return;
  }
  rushMenu.hidden = true;
}

function clearActivePointers(): void {
  solver?.release();
  solver = null;
  for (const pointerId of grabPointerIds) releasePointer(pointerId);
  for (const pointerId of snowPointerIds) releasePointer(pointerId);
  grabPointerIds.clear();
  snowPointerIds.clear();
  if (ribbonPointerId !== null) releasePointer(ribbonPointerId);
  ribbonPointerId = null;
  if (wallPointerId !== null) releasePointer(wallPointerId);
  wallPointerId = null;
  if (inspectPointerId !== null) {
    view.endInspect();
    releasePointer(inspectPointerId);
  }
  inspectPointerId = null;
  if (treePointerId !== null) {
    view.endTreeDrag();
    releasePointer(treePointerId);
  }
  treePointerId = null;
}

function startRush(): void {
  if (treeOpen) closeTree();
  if (rushMenu) rushMenu.hidden = true;
  if (rushResultElement) rushResultElement.hidden = true;
  if (linkErrorElement) linkErrorElement.hidden = true;
  brokenSharedGift = false;
  pendingSharedGift = null;
  currentSharedConfig = null;
  giftNote = null;
  if (window.location.hash.includes('gift=') || new URLSearchParams(window.location.search).has('gift')) {
    window.history.replaceState(null, '', window.location.pathname);
  }
  clearActivePointers();
  hideGiftNote();
  rushMode = true;
  rushScore = 0;
  rushOpened = 0;
  rushStartBest = rushBest;
  rushNextAt = 0;
  comboStreak = 0;
  document.body.classList.add('rush-mode');
  setInterfaceVisible(true);
  if (rushHud) rushHud.hidden = false;
  rushEndsAt = performance.now() + RUSH_DURATION_MS;
  updateRushHud();
  updateHud();
  startGift();
}

function finishRush(): void {
  if (!rushMode || phase === 'rushEnd') return;
  phase = 'rushEnd';
  clearActivePointers();
  hideButtons();
  setHint('', false);
  hideGiftNote();
  if (scorePopElement) scorePopElement.hidden = true;
  if (rushHud) rushHud.hidden = true;
  const isNewRecord = rushScore > rushStartBest;
  if (rushScore > rushBest) {
    rushBest = rushScore;
    saveStoredNumber(RUSH_BEST_KEY, rushBest);
  }
  if (rushRecordElement) rushRecordElement.textContent = String(rushBest);
  if (rushResultScoreElement) rushResultScoreElement.textContent = String(rushScore);
  if (rushResultGiftsElement) rushResultGiftsElement.textContent = String(rushOpened);
  if (rushNewRecordElement) rushNewRecordElement.hidden = !isNewRecord;
  if (rushResultElement) rushResultElement.hidden = false;
  refreshRushLabels();
  if (rushMenu) rushMenu.hidden = false;
  updateHud();
}

function exitRush(): void {
  rushMode = false;
  rushEndsAt = 0;
  rushNextAt = 0;
  document.body.classList.remove('rush-mode');
  if (rushMenu) rushMenu.hidden = true;
  if (rushResultElement) rushResultElement.hidden = true;
  if (rushHud) rushHud.hidden = true;
  clearActivePointers();
  refreshRushLabels();
  comboStreak = 0;
  updateHud();
  startGift();
  updateHud();
}

function showScorePop(gained: number): void {
  if (!scorePopElement) return;
  const combo = comboStreak > 0 ? ` ${formatMultiplier(comboMultiplier())}` : '';
  scorePopElement.textContent = `+${gained}${combo}`;
  scorePopElement.hidden = false;
  scorePopElement.classList.remove('is-pop');
  void scorePopElement.offsetWidth;
  scorePopElement.classList.add('is-pop');
}

function soundKindFor(spec: WrapperSpec): SoundMaterial {
  const kind = PRESETS[spec.presetId].look.kind;
  if (kind === 'satin') return 'satin';
  if (kind === 'foil' || kind === 'glitter') return 'foil';
  return 'paper';
}

function releasePointer(pointerId: number | null): void {
  if (pointerId !== null && view.canvas.hasPointerCapture(pointerId)) {
    view.canvas.releasePointerCapture(pointerId);
  }
}

let currentHintKey: string | null = null;
let currentHintVisible = false;

function renderHint(): void {
  if (!hintElement) return;
  hintElement.textContent = currentHintKey && currentHintVisible ? t(currentHintKey) : '';
  hintElement.classList.toggle('is-hidden', !currentHintVisible);
}

function setHint(key: string, visible: boolean): void {
  currentHintKey = visible && key ? key : null;
  currentHintVisible = visible && Boolean(key);
  renderHint();
}

function hideButtons(): void {
  if (finishButton) finishButton.hidden = true;
  if (nextButton) nextButton.hidden = true;
  if (giveOwnButton) giveOwnButton.hidden = true;
  if (hangButton) hangButton.hidden = true;
  if (treeBackButton) treeBackButton.hidden = true;
}

function showGiftActions(): void {
  if (treeOpen) return;
  if (nextButton) nextButton.hidden = false;
  if (giveOwnButton) giveOwnButton.hidden = false;
  if (hangButton) {
    const kind = gift?.item.kind;
    hangButton.textContent = t(kind === 'painting' ? 'controls.placeUnderTree' : 'controls.hangOrnament');
    hangButton.hidden = !(
      (kind === 'ornament' || kind === 'figure' || kind === 'painting') && !hungThisGift
    );
  }
  if (treeBackButton) treeBackButton.hidden = true;
}

function openTree(newestIndex = -1): void {
  treeHanging = null;
  view.endTreePlacement();
  treeOpen = true;
  trackGoal('tree_opened');
  treePointerId = null;
  if (finishButton) finishButton.hidden = true;
  if (nextButton) nextButton.hidden = true;
  if (giveOwnButton) giveOwnButton.hidden = true;
  if (hangButton) hangButton.hidden = true;
  if (treeBackButton) treeBackButton.hidden = false;
  if (treeOpenButton) treeOpenButton.hidden = true;
  hideGiftNote();
  view.showTree(treeOrnaments, newestIndex);
  updateShareButton();
  setHint('hint.spinTree', true);
}

function beginTreeHanging(entry: MemeTreeOrnament): void {
  treeHanging = entry;
  treeOpen = true;
  treePointerId = null;
  if (finishButton) finishButton.hidden = true;
  if (nextButton) nextButton.hidden = true;
  if (giveOwnButton) giveOwnButton.hidden = true;
  if (hangButton) hangButton.hidden = true;
  if (treeBackButton) treeBackButton.hidden = false;
  if (treeOpenButton) treeOpenButton.hidden = true;
  hideGiftNote();
  view.showTree(treeOrnaments, -1);
  view.beginTreePlacement(entry);
  setHint(entry.kind === 'painting' ? 'hint.placeFrame' : 'hint.hangOrnament', true);
}

function finishTreeHanging(spot: { y?: number; angle: number; x?: number; z?: number }): void {
  if (!treeHanging) return;
  const placed: MemeTreeOrnament = {
    ...treeHanging,
    ...spot,
  };
  treeHanging = null;
  view.endTreePlacement();
  treeOrnaments = saveTreeOrnaments([...treeOrnaments, placed]);
  hungThisGift = true;
  trackGoal('hang_item', { kind: placed.kind ?? 'unknown' });
  view.showTree(treeOrnaments, treeOrnaments.length - 1, true);
  if (treeBackButton) treeBackButton.hidden = false;
  setHint('hint.spinTree', true);
}

function closeTree(): void {
  if (!treeOpen) return;
  treeOpen = false;
  treeHanging = null;
  treePointerId = null;
  view.endTreePlacement();
  view.endTreeDrag();
  view.hideTree();
  updateShareButton();
  if (treeBackButton) treeBackButton.hidden = true;
  if (treeOpenButton) treeOpenButton.hidden = false;
  if (phase === 'next') {
    showGiftActions();
    setHint('hint.inspect', true);
  } else if (phase === 'reveal') {
    hideButtons();
    setHint('', false);
  }
  showGiftNote();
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

if (onlyFiguresInput) {
  onlyFiguresInput.checked = onlyFigures;
  onlyFiguresInput.addEventListener('change', () => {
    onlyFigures = onlyFiguresInput.checked;
    if (onlyFigures) trackGoal('only_figures_on');
    try {
      window.localStorage.setItem('unwrap-stress-only-figures', onlyFigures ? '1' : '0');
    } catch {
      // Storage may be unavailable; the current session still honours the toggle.
    }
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
  setInterfaceVisible(rushMode);
  const wrapperSpec = gift.layers[layerIndex];
  currentSoundKind = soundKindFor(wrapperSpec);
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
  for (const pointerId of grabPointerIds) releasePointer(pointerId);
  for (const pointerId of snowPointerIds) releasePointer(pointerId);
  grabPointerIds.clear();
  snowPointerIds.clear();
  ribbonPointerId = null;
  inspectPointerId = null;
  hideButtons();
  if (layerIndex > 0) {
    setHint('hint.oneMoreLayer', true);
  } else if (innerStage) {
    setHint('hint.boxInBox', true);
  } else if (gift.snow) {
    setHint('hint.wipeSnow', true);
  } else if (gift.ribbon) {
    setHint('hint.pullRibbonOrFilm', true);
  } else {
    setHint('hint.pullFilm', true);
  }
}

function startGift(): void {
  let next: GiftSpec;
  if (pendingSharedGift) {
    currentSharedConfig = pendingSharedGift;
    next = giftFromSharedConfig(pendingSharedGift);
    giftNote = {
      from: pendingSharedGift.from,
      msg: pendingSharedGift.msg,
    };
    pendingSharedGift = null;
  } else {
    currentSharedConfig = null;
    next = generateGift(rushMode ? rushOpened : opened, Math.random, quality.low, { onlyFigures });
    giftNote = null;
  }
  hideGiftNote();
  rootGift = next;
  gift = next;
  hungThisGift = false;
  innerStage = false;
  layerIndex = 0;
  if (scorePopElement) scorePopElement.hidden = true;
  view.setGift(next);
  unwrapStartedAt = performance.now();
  beginLayer();
}

function clearLayer(): void {
  if (!gift || phase !== 'wrapping') return;
  audio.playUnwrap(currentSoundKind);
  solver?.release();
  for (const pointerId of grabPointerIds) releasePointer(pointerId);
  for (const pointerId of snowPointerIds) releasePointer(pointerId);
  grabPointerIds.clear();
  snowPointerIds.clear();
  releasePointer(ribbonPointerId);
  ribbonPointerId = null;
  finishRequested = false;
  manualAvailable = false;
  hideButtons();
  setHint('', false);

  view.removeRibbon();
  view.sweepAwaySnow();

  phase = 'between';
  if (layerIndex < gift.layers.length - 1) {
    betweenTarget = 'layer';
    view.fadeWrapper(0.22);
    betweenUntil = performance.now() + BETWEEN_MS;
  } else if (gift.boxless) {
    betweenTarget = 'boxless';
    view.fadeWrapper(0.22);
    view.fadeBoxlessShell(0.22);
    betweenUntil = performance.now() + 240;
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
  setHint(
    gift?.tearOpen ? 'hint.tearPerforation' : 'hint.pullWall',
    true,
  );
}

function awardGift(): void {
  if (!rootGift) return;
  const elapsed = Math.max(0, (performance.now() - unwrapStartedAt) / 1000);
  let speedMult = 1;
  for (const [limit, multiplier] of SPEED_TIERS) {
    if (elapsed <= limit) {
      speedMult = multiplier;
      break;
    }
  }
  if (elapsed <= FAST_COMBO_SECONDS) comboStreak += 1;
  else comboStreak = 0;
  const base = packagingPoints(rootGift);
  const gained = Math.round(base * speedMult * comboMultiplier());
  if (rushMode) {
    rushScore += gained;
    rushOpened += 1;
    if (rushScore > rushBest) {
      rushBest = rushScore;
      saveStoredNumber(RUSH_BEST_KEY, rushBest);
    }
    updateHud();
    updateRushHud();
    showScorePop(gained);
    return;
  }
  score += gained;
  saveStoredNumber(SCORE_KEY, score);
  updateHud();
  showScorePop(gained);
}

function enterBoxlessReveal(): void {
  phase = 'reveal';
  revealStart = performance.now();
  setInterfaceVisible(true);
  hideButtons();
  setHint('', false);
  audio.playReveal();
  view.beginBoxlessReveal();
  if (!rushMode) {
    opened += 1;
    saveStoredNumber(STORAGE_KEY, opened);
  }
  awardGift();
  trackGiftOpened();
  showGiftNote();
}

function openGift(): void {
  hideButtons();
  setHint('', false);
  audio.playLidSlide();
  audio.playReveal();
  view.openWall(wallDx, wallDy);
  if (gift?.inner) {
    phase = 'inner';
    innerUntil = performance.now() + INNER_BOX_MS;
    return;
  }
  phase = 'reveal';
  revealStart = performance.now();
  setInterfaceVisible(true);
  if (!rushMode) {
    opened += 1;
    saveStoredNumber(STORAGE_KEY, opened);
  }
  awardGift();
  trackGiftOpened();
  showGiftNote();
}

function enterInnerBox(): void {
  if (!gift) return;
  const inner = innerBoxGift(gift);
  if (!inner) return;
  gift = inner;
  innerStage = true;
  layerIndex = 0;
  hideButtons();
  view.setInnerGift(inner);
  beginLayer();
}

function nextGift(): void {
  if (phase !== 'next') return;
  audio.playNext();
  giftNote = null;
  currentSharedConfig = null;
  updateShareButton();
  hideGiftNote();
  if (window.location.hash.includes('gift=') || new URLSearchParams(window.location.search).has('gift')) {
    window.history.replaceState(null, '', window.location.pathname);
  }
  startGift();
}

shareSnapshotButton?.addEventListener('click', () => {
  audio.unlock();
  audio.playClick();
  void shareSnapshot();
});

linkErrorHomeButton?.addEventListener('click', () => {
  audio.unlock();
  audio.playClick();
  if (linkErrorElement) linkErrorElement.hidden = true;
  brokenSharedGift = false;
  window.history.replaceState(null, '', window.location.pathname);
  startGift();
});

view.canvas.addEventListener('pointerdown', (event) => {
  if (event.pointerType === 'mouse' && event.button !== 0) return;

  if (treeOpen) {
    if (treeHanging) {
      const spot = view.placeTreeOrnament(event.clientX, event.clientY);
      if (spot) {
        audio.unlock();
        audio.playClick();
        finishTreeHanging(spot);
        event.preventDefault();
        return;
      }
    }
    if (treePointerId === null) {
      treePointerId = event.pointerId;
      view.beginTreeDrag(event.clientX);
      view.canvas.setPointerCapture(event.pointerId);
    }
    event.preventDefault();
    return;
  }

  if (phase === 'next') {
    if (rushMode || inspectPointerId !== null) return;
    inspectPointerId = event.pointerId;
    view.beginInspect(event.clientX, event.clientY);
    view.canvas.setPointerCapture(event.pointerId);
    setHint('', false);
    event.preventDefault();
    return;
  }

  if (phase === 'wrapping' && solver) {
    const point = view.screenToSheet(event.clientX, event.clientY);
    if (!point) return;

    if (ribbonPointerId === null && view.hasRibbon() && view.hitRibbon(point.x, point.y)) {
      ribbonPointerId = event.pointerId;
      ribbonStartX = point.x;
      ribbonStartY = point.y;
      ribbonDx = 0;
      ribbonDy = 0;
      view.beginRibbonDrag(point.x, point.y);
      audio.playRibbon();
      view.canvas.setPointerCapture(event.pointerId);
      setHint('', false);
      event.preventDefault();
      return;
    }

    if (view.hasSnow() && view.snowPointHasSnow(point.x, point.y)) {
      snowPointerIds.add(event.pointerId);
      view.wipeSnowAt(point.x, point.y, SNOW_WIPE_RADIUS);
      audio.playSnow();
      view.canvas.setPointerCapture(event.pointerId);
      setHint('', false);
      event.preventDefault();
      return;
    }

    const index = solver.nearestGrabNode(point.x, point.y, 0.5);
    if (index === null) return;
    if (!solver.grab(index, event.pointerId)) return;
    audio.playGrab(currentSoundKind);

    grabPointerIds.add(event.pointerId);
    solver.setGrabTarget(point.x, point.y, event.pointerId);
    view.canvas.setPointerCapture(event.pointerId);
    setHint('', false);
    event.preventDefault();
    return;
  }

  if (phase === 'wall') {
    if (wallPointerId !== null) return;
    const point = view.screenToSheet(event.clientX, event.clientY);
    if (!point) return;
    wallPointerId = event.pointerId;
    wallStartX = point.x;
    wallStartY = point.y;
    wallDx = 0;
    wallDy = 0;
    audio.playLidLift();
    view.beginWallDrag(point.x, point.y);
    view.canvas.setPointerCapture(event.pointerId);
    event.preventDefault();
  }
});

view.canvas.addEventListener('pointermove', (event) => {
  if (event.pointerId === treePointerId) {
    view.updateTreeDrag(event.clientX);
    event.preventDefault();
    return;
  }

  if (treeOpen && treeHanging) {
    view.previewTreePlacement(event.clientX, event.clientY);
    event.preventDefault();
    return;
  }

  if (event.pointerId === inspectPointerId) {
    if (phase === 'next') view.updateInspect(event.clientX, event.clientY);
    event.preventDefault();
    return;
  }

  if (event.pointerId === ribbonPointerId) {
    if (phase === 'wrapping') {
      const point = view.screenToSheet(event.clientX, event.clientY);
      if (point) {
        ribbonDx = point.x - ribbonStartX;
        ribbonDy = point.y - ribbonStartY;
        view.setRibbonDrag(ribbonDx, ribbonDy);
      }
    }
    event.preventDefault();
    return;
  }

  if (snowPointerIds.has(event.pointerId)) {
    if (phase === 'wrapping') {
      const point = view.screenToSheet(event.clientX, event.clientY);
      if (point) {
        view.wipeSnowAt(point.x, point.y, SNOW_WIPE_RADIUS);
        audio.playSnow();
      }
    }
    event.preventDefault();
    return;
  }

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

  if (!grabPointerIds.has(event.pointerId)) return;
  if (phase !== 'wrapping' || !solver) return;
  const point = view.screenToSheet(event.clientX, event.clientY);
  if (point) solver.setGrabTarget(point.x, point.y, event.pointerId);
  event.preventDefault();
});

view.canvas.addEventListener('pointerup', (event) => {
  if (event.pointerId === treePointerId) {
    treePointerId = null;
    view.endTreeDrag();
    releasePointer(event.pointerId);
    return;
  }

  if (event.pointerId === inspectPointerId) {
    inspectPointerId = null;
    view.endInspect();
    releasePointer(event.pointerId);
    return;
  }

  if (event.pointerId === ribbonPointerId) {
    const pointerId = ribbonPointerId;
    ribbonPointerId = null;
    if (phase === 'wrapping') {
      if (Math.hypot(ribbonDx, ribbonDy) >= RIBBON_TEAR_DISTANCE) {
        view.tearRibbon();
        audio.playTear('satin', 3);
      } else {
        view.returnRibbon();
      }
    }
    releasePointer(pointerId);
    return;
  }

  if (snowPointerIds.has(event.pointerId)) {
    snowPointerIds.delete(event.pointerId);
    releasePointer(event.pointerId);
    return;
  }

  if (event.pointerId === wallPointerId) {
    const pointerId = wallPointerId;
    wallPointerId = null;
    if (phase === 'wall') {
      if (gift?.tearOpen) {
        if (view.wallOpenProgress() >= WALL_TEAR_OPEN_PROGRESS) {
          openGift();
        } else {
          view.returnWall();
        }
      } else if (Math.hypot(wallDx, wallDy) >= WALL_OPEN_DISTANCE) {
        openGift();
      } else {
        view.returnWall();
      }
    }
    releasePointer(pointerId);
    return;
  }

  if (!grabPointerIds.has(event.pointerId)) return;
  grabPointerIds.delete(event.pointerId);
  solver?.release(event.pointerId);
  releasePointer(event.pointerId);
});

view.canvas.addEventListener('pointercancel', (event) => {
  if (event.pointerId === treePointerId) {
    treePointerId = null;
    view.endTreeDrag();
    releasePointer(event.pointerId);
    return;
  }

  if (event.pointerId === inspectPointerId) {
    inspectPointerId = null;
    view.endInspect();
    releasePointer(event.pointerId);
    return;
  }

  if (event.pointerId === ribbonPointerId) {
    ribbonPointerId = null;
    if (phase === 'wrapping') view.returnRibbon();
    releasePointer(event.pointerId);
    return;
  }

  if (snowPointerIds.has(event.pointerId)) {
    snowPointerIds.delete(event.pointerId);
    releasePointer(event.pointerId);
    return;
  }

  if (event.pointerId === wallPointerId) {
    wallPointerId = null;
    if (phase === 'wall') view.returnWall();
    releasePointer(event.pointerId);
    return;
  }

  if (!grabPointerIds.has(event.pointerId)) return;
  grabPointerIds.delete(event.pointerId);
  solver?.release(event.pointerId);
  releasePointer(event.pointerId);
});

rushOpenButton?.addEventListener('click', () => {
  audio.unlock();
  audio.playClick();
  openRushMenu();
});

rushStartButton?.addEventListener('click', () => {
  audio.unlock();
  audio.playClick();
  startRush();
});

rushCloseButton?.addEventListener('click', () => {
  audio.unlock();
  audio.playClick();
  closeRushMenu();
});

finishButton?.addEventListener('click', () => {
  if (phase !== 'wrapping' || !manualAvailable) return;
  audio.playClick();
  finishRequested = true;
});

nextButton?.addEventListener('click', () => {
  trackGoal('random_gift_clicked');
  nextGift();
});

giveOwnButton?.addEventListener('click', () => {
  trackGoal('give_own_clicked');
});

hangButton?.addEventListener('click', () => {
  if (!gift || (gift.item.kind !== 'ornament' && gift.item.kind !== 'figure' && gift.item.kind !== 'painting') || hungThisGift) return;
  audio.unlock();
  audio.playClick();
  const meme = gift.item.photos?.[0] ?? 0;
  const kind = gift.item.kind;
  const entry: MemeTreeOrnament = kind === 'figure'
    ? { kind: 'figure', meme, tint: '#d9b36c' }
    : kind === 'painting'
      ? { kind: 'painting', meme, tint: '#d9b36c' }
      : {
        kind: 'ornament',
        meme,
        tint: gift.item.tint ?? ornamentTintFor(meme, gift.palette),
      };
  if (gift.item.customPhoto) entry.customPhoto = gift.item.customPhoto;
  entry.scale = 0.7 + Math.random() * 0.6;
  beginTreeHanging(entry);
});

treeOpenButton?.addEventListener('click', () => {
  audio.unlock();
  audio.playClick();
  if (treeOpen) closeTree();
  else openTree();
});

treeBackButton?.addEventListener('click', () => {
  audio.unlock();
  audio.playClick();
  closeTree();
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
  const nowPerf = performance.now();
  if (rushMode && phase !== 'rushEnd') {
    if (nowPerf >= rushEndsAt) {
      finishRush();
    } else {
      updateRushHud(nowPerf);
    }
  }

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

  if (phase === 'between' && nowPerf >= betweenUntil) {
    if (betweenTarget === 'layer') {
      layerIndex += 1;
      beginLayer();
    } else if (betweenTarget === 'boxless') {
      enterBoxlessReveal();
    } else {
      enterWall();
    }
  }
  if (phase === 'inner' && nowPerf >= innerUntil) {
    enterInnerBox();
  }
  if (phase === 'reveal' && nowPerf - revealStart >= REVEAL_READY_MS) {
    phase = 'next';
    if (rushMode) {
      rushNextAt = nowPerf + RUSH_NEXT_DELAY_MS;
      hideButtons();
      setHint('', false);
    } else if (!treeOpen) {
      showGiftActions();
      setHint('hint.inspect', true);
    }
  }
  if (rushMode && phase === 'next' && rushNextAt > 0 && nowPerf >= rushNextAt) {
    rushNextAt = 0;
    nextGift();
  }

  view.update(dt);
  if (phase === 'wall' && gift?.tearOpen && view.wallOpenProgress() >= WALL_TEAR_OPEN_PROGRESS) {
    if (wallPointerId !== null) {
      const pointerId = wallPointerId;
      wallPointerId = null;
      releasePointer(pointerId);
    }
    openGift();
  }
  view.render();
  requestAnimationFrame(frame);
}

onLanguageChange(() => {
  refreshRushLabels();
  renderHint();
  if (hangButton && gift && !hungThisGift) {
    hangButton.textContent = t(gift.item.kind === 'painting' ? 'controls.placeUnderTree' : 'controls.hangOrnament');
  }
  if (giftNoteElement && !giftNoteElement.hidden) {
    const savedStatus = snapshotStatusState;
    showGiftNote();
    if (savedStatus) setSnapshotStatus(savedStatus.key, savedStatus.warn);
  }
});

updateHud();
if (brokenSharedGift) {
  if (linkErrorElement) linkErrorElement.hidden = false;
} else {
  startGift();
}
lastFrame = performance.now();
requestAnimationFrame(frame);
