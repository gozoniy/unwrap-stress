import { MEME_COUNT } from './memes.ts';

export interface MemeTreeOrnament {
  /** `ornament` (default for old storage) or `figure` acrylic standee. */
  kind?: 'ornament' | 'figure';
  /** Meme/figure index printed on the item. */
  meme: number;
  /** Hex colour of the semi-mirror ornament body (`#rrggbb`). */
  tint: string;
  /** Optional custom picture URL or embedded data URL. */
  customPhoto?: string;
  /** Optional user-chosen tree position (tree-local height and angle). */
  y?: number;
  angle?: number;
}

const STORAGE_KEY = 'unwrap-stress-meme-tree';
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;
const PHOTO_DATA_URL = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
const MAX_ORNAMENTS = 32;
const MAX_PHOTO_LENGTH = 500000;

function sanitizePhoto(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > MAX_PHOTO_LENGTH) return undefined;
  if (PHOTO_DATA_URL.test(value)) return value;
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return undefined;
    return parsed.href;
  } catch {
    return undefined;
  }
}

function sanitizeOrnament(value: unknown): MemeTreeOrnament | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  const kind = raw.kind === 'figure' ? 'figure' : 'ornament';
  const meme = typeof raw.meme === 'number' ? Math.trunc(raw.meme) : Number.parseInt(String(raw.meme ?? ''), 10);
  const maxIndex = kind === 'figure' ? 99 : MEME_COUNT - 1;
  if (!Number.isFinite(meme) || meme < 0 || meme > maxIndex) return null;
  const ornament: MemeTreeOrnament = {
    kind,
    meme,
    tint: typeof raw.tint === 'string' && HEX_COLOR.test(raw.tint) ? raw.tint.toLowerCase() : '#d9b36c',
  };
  const customPhoto = sanitizePhoto(raw.customPhoto);
  if (customPhoto) ornament.customPhoto = customPhoto;
  if (typeof raw.y === 'number' && Number.isFinite(raw.y)) {
    ornament.y = Math.min(3.35, Math.max(0.82, raw.y));
  }
  if (typeof raw.angle === 'number' && Number.isFinite(raw.angle)) {
    ornament.angle = raw.angle;
  }
  return ornament;
}

export function loadTreeOrnaments(): MemeTreeOrnament[] {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return [];
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const ornaments: MemeTreeOrnament[] = [];
    for (const item of parsed) {
      const ornament = sanitizeOrnament(item);
      if (ornament) ornaments.push(ornament);
    }
    return ornaments.slice(-MAX_ORNAMENTS);
  } catch {
    return [];
  }
}

export function saveTreeOrnaments(ornaments: MemeTreeOrnament[]): MemeTreeOrnament[] {
  const trimmed = ornaments.slice(-MAX_ORNAMENTS);
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(trimmed));
    }
  } catch {
    // Storage may be unavailable or full (large embedded photos); the tree
    // still works for the current session.
  }
  return trimmed;
}
