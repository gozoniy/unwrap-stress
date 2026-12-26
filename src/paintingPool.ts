import { MEME_PAINTINGS } from './memes.ts';

const STORAGE_KEY = 'unwrap-stress-painting-pool';
const VARIANT_COUNT = MEME_PAINTINGS.length;

interface PaintingPoolState {
  remaining: number[];
  last: number | null;
}

let memoryState: PaintingPoolState | null = null;
let storageChecked = false;

function isValidVariant(value: unknown): value is number {
  return typeof value === 'number'
    && Number.isInteger(value)
    && value >= 0
    && value < VARIANT_COUNT;
}

function sanitizeState(value: unknown): PaintingPoolState | null {
  if (!value || typeof value !== 'object') return null;
  const record = value as { remaining?: unknown; last?: unknown };
  if (!Array.isArray(record.remaining)) return null;
  const remaining: number[] = [];
  for (const entry of record.remaining) {
    if (isValidVariant(entry) && !remaining.includes(entry)) remaining.push(entry);
  }
  return {
    remaining,
    last: isValidVariant(record.last) ? record.last : null,
  };
}

function readState(): PaintingPoolState | null {
  if (memoryState) return memoryState;
  if (storageChecked) return null;
  storageChecked = true;
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    memoryState = sanitizeState(JSON.parse(raw));
    return memoryState;
  } catch {
    return null;
  }
}

function writeState(state: PaintingPoolState): void {
  memoryState = state;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    }
  } catch {
    // Storage can be unavailable (private mode); the in-memory pool still works.
  }
}

function fullPool(): number[] {
  return Array.from({ length: VARIANT_COUNT }, (_, index) => index);
}

export function resetPaintingPool(): void {
  memoryState = null;
  storageChecked = false;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors.
  }
}

/**
 * Returns the next meme collage without repeating a variant until every
 * painting has been shown once. The pool is persisted in localStorage so
 * reloads do not reset the cycle, and it refills automatically when empty.
 */
export function drawPaintingVariant(rng: () => number): readonly number[] {
  const state = readState() ?? { remaining: [], last: null };
  const refilled = state.remaining.length === 0;
  if (refilled) state.remaining = fullPool();

  let pick = Math.min(state.remaining.length - 1, Math.floor(rng() * state.remaining.length));
  // A fresh cycle starts with a different painting than the previous one ended with.
  if (refilled && state.last !== null && state.remaining[pick] === state.last && state.remaining.length > 1) {
    pick = (pick + 1) % state.remaining.length;
  }

  const [variant] = state.remaining.splice(pick, 1);
  state.last = variant;
  writeState(state);
  return MEME_PAINTINGS[variant];
}
