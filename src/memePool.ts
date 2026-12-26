import { MEME_COUNT, PHOTOS_PER_PAINTING } from './memes.ts';

const STORAGE_KEY = 'unwrap-stress-meme-pool';
const LEGACY_STORAGE_KEY = 'unwrap-stress-painting-pool';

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

function buildOrder(rng: () => number, avoidFirstBatch: number[]): number[] {
  const memes = allMemes();
  if (avoidFirstBatch.length === 0) return shuffle(memes, rng);

  // A new cycle starts with four memes that were not in the previous painting,
  // so a refill never looks like an immediate repeat.
  const avoid = new Set(avoidFirstBatch);
  const fresh = shuffle(memes.filter((index) => !avoid.has(index)), rng);
  const deferred = shuffle(memes.filter((index) => avoid.has(index)), rng);
  const first = fresh.slice(0, PHOTOS_PER_PAINTING);
  const rest = shuffle([...fresh.slice(PHOTOS_PER_PAINTING), ...deferred], rng);
  return [...first, ...rest];
}

function readState(): MemePoolState | null {
  if (memoryState) return memoryState;
  if (storageChecked) return null;
  storageChecked = true;
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    window.localStorage.removeItem(LEGACY_STORAGE_KEY);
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
      window.localStorage.removeItem(LEGACY_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors.
  }
}

/**
 * Returns four distinct memes for the next painting. Memes never repeat until
 * all 20 have been shown; after that the pool reshuffles into a new cycle.
 * The state is persisted in localStorage so reloads keep the current cycle.
 */
export function drawMemeSet(rng: () => number): number[] {
  let state = readState();
  if (!state) state = { order: [], cursor: 0 };

  if (state.cursor + PHOTOS_PER_PAINTING > state.order.length) {
    const previousBatch = state.cursor >= PHOTOS_PER_PAINTING
      ? state.order.slice(state.cursor - PHOTOS_PER_PAINTING, state.cursor)
      : [];
    state = { order: buildOrder(rng, previousBatch), cursor: 0 };
  }

  const batch = state.order.slice(state.cursor, state.cursor + PHOTOS_PER_PAINTING);
  state.cursor += PHOTOS_PER_PAINTING;
  writeState(state);
  return batch;
}
