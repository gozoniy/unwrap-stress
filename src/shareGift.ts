import {
  ITEMS,
  PALETTES,
  type BoxSpec,
  type BoxStage,
  type GiftSpec,
  type ItemKind,
  type ItemSpec,
  type Palette,
  type WrapperPattern,
  type WrapperSpec,
} from './generator.ts';
import { PRESET_IDS, type PresetId } from './presets.ts';

export interface SharedGiftConfig {
  v: 1;
  from: string;
  msg: string;
  kind: ItemKind;
  preset: PresetId;
  palette: string;
  pattern: WrapperPattern;
  boxColor: string;
  layers: number;
  boxes: number;
  snow: boolean;
  ribbon: boolean;
  tearOpen: boolean;
  boxless: boolean;
  photo?: string;
  meme: number;
}

const KINDS = Object.keys(ITEMS) as ItemKind[];
const PATTERNS: WrapperPattern[] = ['plain', 'stripes', 'dots', 'snowflakes', 'plaid', 'chevron'];
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;
const PHOTO_DATA_URL = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const parsed = typeof value === 'number' ? Math.trunc(value) : Number.parseInt(String(value ?? ''), 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(value: string): Uint8Array | null {
  try {
    const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

export function encodeSharedGift(config: SharedGiftConfig): string {
  const bytes = new TextEncoder().encode(JSON.stringify(config));
  return bytesToBase64Url(bytes);
}

export function sanitizeSharedGift(input: unknown): SharedGiftConfig | null {
  if (!input || typeof input !== 'object') return null;
  const raw = input as Record<string, unknown>;
  const kind = KINDS.includes(raw.kind as ItemKind) ? raw.kind as ItemKind : null;
  if (!kind) return null;
  const preset = PRESET_IDS.includes(raw.preset as PresetId) ? raw.preset as PresetId : null;
  if (!preset) return null;
  const palette = PALETTES.find((entry) => entry.name === raw.palette)?.name ?? PALETTES[0].name;
  const pattern = PATTERNS.includes(raw.pattern as WrapperPattern)
    ? raw.pattern as WrapperPattern
    : 'plain';
  const boxColor = typeof raw.boxColor === 'string' && HEX_COLOR.test(raw.boxColor)
    ? raw.boxColor
    : '#f1efea';
  const from = typeof raw.from === 'string' ? raw.from.trim().slice(0, 80) : '';
  const msg = typeof raw.msg === 'string' ? raw.msg.trim().slice(0, 800) : '';
  const photo = typeof raw.photo === 'string'
    && raw.photo.length <= 500000
    && PHOTO_DATA_URL.test(raw.photo)
    ? raw.photo
    : undefined;
  const config: SharedGiftConfig = {
    v: 1,
    from,
    msg,
    kind,
    preset,
    palette,
    pattern,
    boxColor,
    layers: clampInt(raw.layers, 1, 3, 1),
    boxes: clampInt(raw.boxes, 1, 4, 1),
    snow: Boolean(raw.snow),
    ribbon: raw.ribbon === undefined ? true : Boolean(raw.ribbon),
    tearOpen: Boolean(raw.tearOpen),
    boxless: kind === 'painting' && Boolean(raw.boxless),
    meme: clampInt(raw.meme, 0, 19, 0),
  };
  if (photo) config.photo = photo;
  return config;
}

export function decodeSharedGift(token: string): SharedGiftConfig | null {
  const bytes = base64UrlToBytes(token);
  if (!bytes) return null;
  try {
    const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes));
    return sanitizeSharedGift(parsed);
  } catch {
    return null;
  }
}

export function readSharedGiftFromLocation(): SharedGiftConfig | null {
  if (typeof window === 'undefined') return null;
  const hash = window.location.hash || '';
  const hashMatch = hash.match(/(?:^#|&)gift=([^&]+)/);
  if (hashMatch) return decodeSharedGift(decodeURIComponent(hashMatch[1]));
  const query = new URLSearchParams(window.location.search).get('gift');
  return query ? decodeSharedGift(query) : null;
}

function hexToNumber(hex: string): number {
  const clean = HEX_COLOR.test(hex) ? hex.slice(1) : 'f1efea';
  return Number.parseInt(clean, 16);
}

function makeLayers(count: number, config: SharedGiftConfig, palette: Palette): WrapperSpec[] {
  const layers: WrapperSpec[] = [];
  for (let i = 0; i < count; i += 1) {
    layers.push({
      presetId: config.preset,
      palette,
      pins: 'perimeter',
      lowTier: false,
      pattern: config.pattern,
    });
  }
  return layers;
}

function buildInnerStage(
  parentBox: BoxSpec,
  remaining: number,
  config: SharedGiftConfig,
  palette: Palette,
): BoxStage {
  const width = Math.max(0.34, Math.min(
    parentBox.width - 0.08,
    Math.round(parentBox.width * 0.72 * 100) / 100,
  ));
  const height = Math.max(0.34, Math.min(
    parentBox.height - 0.08,
    Math.round(parentBox.height * 0.72 * 100) / 100,
  ));
  const depth = Math.max(0.06, Math.min(
    parentBox.depth - 0.03,
    Math.round(parentBox.depth * 0.8 * 100) / 100,
  ));
  const box: BoxSpec = { width, height, depth };
  const stage: BoxStage = {
    layers: makeLayers(config.layers, config, palette),
    palette,
    box,
    boxColor: hexToNumber(config.boxColor),
    ribbon: config.ribbon,
    snow: false,
    tearOpen: config.tearOpen,
  };
  if (remaining > 1) {
    stage.inner = buildInnerStage(box, remaining - 1, config, palette);
  }
  return stage;
}

export function giftFromSharedConfig(config: SharedGiftConfig): GiftSpec {
  const kind = config.kind;
  const def = ITEMS[kind];
  const box: BoxSpec = { width: def.boxWidth, height: def.boxHeight, depth: def.boxDepth };
  const palette = PALETTES.find((entry) => entry.name === config.palette) ?? PALETTES[0];
  const layers = makeLayers(config.layers, config, palette);
  const boxless = config.boxless && kind === 'painting';
  const item: ItemSpec = kind === 'painting'
    ? {
      kind: 'painting',
      name: def.name,
      ...(config.photo ? { customPhoto: config.photo } : { photos: [config.meme] }),
    }
    : { kind, name: def.name };
  const inner = !boxless && config.boxes > 1
    ? buildInnerStage(box, config.boxes - 1, config, palette)
    : undefined;
  return {
    layers,
    palette,
    box,
    boxColor: hexToNumber(config.boxColor),
    item,
    rare: layers.length > 1 || Boolean(inner),
    ribbon: config.ribbon,
    snow: config.snow,
    boxless,
    inner,
    tearOpen: boxless ? false : config.tearOpen,
  };
}
