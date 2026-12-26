import { MEME_COUNT } from './memes.ts';

const STORAGE_KEY = 'unwrap-stress-meme-frame-pool';
const LEGACY_STORAGE_KEYS = ['unwrap-stress-meme-pool', 'unwrap-stress-painting-pool'];

interface MemePoolState {
  /** Shuffled permutation of all 20 memes for the current cycle. */
  order: number[];
  /** Position of the next unused meme in `order`. */
  cursor: number;
}

let memoryState: MemePoolState | null = null;
let storageChecked = false;

function isMemeIndex(value: unknown): value is number {
  return typeof value === 'number'
    && Number.isInteger(value)
    && value >= 0
    && value < MEME_COUNT;
}

function allMemes(): number[] {
  return Array.from({ length: MEME_COUNT }, (_, index) => index);
}

function shuffle(values: number[], rng: () => number): number[] {
  const result = values.slice();
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.min(i, Math.floor(rng() * (i + 1)));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

function sanitizeState(value: unknown): MemePoolState | null {
  if (!value || typeof value !== 'object') return null;
  const record = value as { order?: unknown; cursor?: unknown };
  if (!Array.isArray(record.order) || typeof record.cursor !== 'number') return null;
  const order = record.order.filter(isMemeIndex);
  if (order.length !== MEME_COUNT || new Set(order).size !== MEME_COUNT) return null;
  const cursor = Math.trunc(record.cursor);
  if (cursor < 0 || cursor > MEME_COUNT) return null;
  return { order, cursor };
}

function buildOrder(rng: () => number, avoidFirst: number): number[] {
  const order = shuffle(allMemes(), rng);
  if (avoidFirst >= 0 && order[0] === avoidFirst && order.length > 1) {
    const swapAt = 1 + Math.min(order.length - 2, Math.floor(rng() * (order.length - 1)));
    [order[0], order[swapAt]] = [order[swapAt], order[0]];
  }
  return order;
}

function readState(): MemePoolState | null {
  if (memoryState) return memoryState;
  if (storageChecked) return null;
  storageChecked = true;
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    for (const key of LEGACY_STORAGE_KEYS) window.localStorage.removeItem(key);
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    memoryState = sanitizeState(JSON.parse(raw));
    return memoryState;
  } catch {
    return null;
  }
}

function writeState(state: MemePoolState): void {
  memoryState = state;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    }
  } catch {
    // Storage can be unavailable (private mode); the in-memory pool still works.
  }
}

export function resetMemePool(): void {
  memoryState = null;
  storageChecked = false;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(STORAGE_KEY);
      for (const key of LEGACY_STORAGE_KEYS) window.localStorage.removeItem(key);
    }
  } catch {
    // Ignore storage errors.
  }
}

/**
 * Returns the next meme for a framed picture. Memes never repeat until all 20
 * have been shown; after that the pool reshuffles into a new cycle.
 * The state is persisted in localStorage so reloads keep the current cycle.
 */
export function drawMeme(rng: () => number): number {
  let state = readState();
  if (!state) state = { order: [], cursor: 0 };

  if (state.cursor >= state.order.length) {
    const previous = state.cursor > 0 ? state.order[state.cursor - 1] : -1;
    state = { order: buildOrder(rng, previous), cursor: 0 };
  }

  const meme = state.order[state.cursor];
  state.cursor += 1;
  writeState(state);
  return meme;
}
