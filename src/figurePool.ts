import { FIGURES } from './figures.generated.ts';

const STORAGE_KEY = 'unwrap-stress-figure-pool';
const LEGACY_KEYS = ['unwrap-stress-acrylic-pool', 'unwrap-stress-standee-pool'];

interface FigurePoolState {
  order: number[];
  cursor: number;
}

export const FIGURE_COUNT = Math.max(1, FIGURES.length);

let memoryState: FigurePoolState | null = null;
let storageChecked = false;

function isFigureIndex(value: unknown): value is number {
  return typeof value === 'number'
    && Number.isInteger(value)
    && value >= 0
    && value < FIGURES.length;
}

function allFigures(): number[] {
  return Array.from({ length: FIGURES.length }, (_, index) => index);
}

function shuffle(values: number[], rng: () => number): number[] {
  const result = values.slice();
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.min(i, Math.floor(rng() * (i + 1)));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

function sanitizeState(value: unknown): FigurePoolState | null {
  if (!value || typeof value !== 'object') return null;
  const record = value as { order?: unknown; cursor?: unknown };
  if (!Array.isArray(record.order) || typeof record.cursor !== 'number') return null;
  const order = record.order.filter(isFigureIndex);
  if (order.length !== FIGURES.length || new Set(order).size !== FIGURES.length) return null;
  const cursor = Math.trunc(record.cursor);
  if (cursor < 0 || cursor > FIGURES.length) return null;
  return { order, cursor };
}

function buildOrder(rng: () => number, avoidFirst: number): number[] {
  const order = shuffle(allFigures(), rng);
  if (avoidFirst >= 0 && order[0] === avoidFirst && order.length > 1) {
    const swapAt = 1 + Math.min(order.length - 2, Math.floor(rng() * (order.length - 1)));
    [order[0], order[swapAt]] = [order[swapAt], order[0]];
  }
  return order;
}

function readState(): FigurePoolState | null {
  if (memoryState) return memoryState;
  if (storageChecked) return null;
  storageChecked = true;
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    for (const key of LEGACY_KEYS) window.localStorage.removeItem(key);
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    memoryState = sanitizeState(JSON.parse(raw));
    return memoryState;
  } catch {
    return null;
  }
}

function writeState(state: FigurePoolState): void {
  memoryState = state;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    }
  } catch {
    // Storage can be unavailable; in-memory pool still works.
  }
}

export function resetFigurePool(): void {
  memoryState = null;
  storageChecked = false;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(STORAGE_KEY);
      for (const key of LEGACY_KEYS) window.localStorage.removeItem(key);
    }
  } catch {
    // Ignore storage errors.
  }
}

/** Returns the next acrylic figure without repeats until the pool cycles. */
export function drawFigure(rng: () => number): number {
  if (FIGURES.length === 0) return 0;
  let state = readState();
  if (!state) state = { order: [], cursor: 0 };
  if (state.cursor >= state.order.length) {
    const previous = state.cursor > 0 ? state.order[state.cursor - 1] : -1;
    state = { order: buildOrder(rng, previous), cursor: 0 };
  }
  const figure = state.order[state.cursor];
  state.cursor += 1;
  writeState(state);
  return figure;
}

export function figureAssetUrl(index: number): string {
  if (FIGURES.length === 0) return '';
  const normalized = ((Math.trunc(index) % FIGURES.length) + FIGURES.length) % FIGURES.length;
  const base = import.meta.env.BASE_URL || '/';
  return `${base}figures/${FIGURES[normalized].file}`;
}

export function figureLabel(index: number): string {
  if (FIGURES.length === 0) return 'Figure';
  const normalized = ((Math.trunc(index) % FIGURES.length) + FIGURES.length) % FIGURES.length;
  return FIGURES[normalized].label;
}

export { FIGURES };
