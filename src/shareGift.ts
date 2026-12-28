import {
  ITEMS,
  PALETTES,
  defaultRibbonLookFor,
  ornamentTintFor,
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
import { FIGURE_COUNT } from './figurePool.ts';

export interface SharedGiftLayerConfig {
  preset: PresetId;
  palette: string;
  pattern: WrapperPattern;
  /** Per-layer UV offset for printed patterns; optional for older v1/v2 links. */
  shift?: [number, number];
}

export interface SharedGiftBoxConfig {
  color: string;
  layers: SharedGiftLayerConfig[];
}

export interface SharedGiftConfig {
  v: 2;
  from: string;
  msg: string;
  kind: ItemKind;
  boxes: SharedGiftBoxConfig[];
  snow: boolean;
  ribbon: boolean;
  tearOpen: boolean;
  boxless: boolean;
  /** External image URL (preferred, keeps the share link short). */
  photoUrl?: string;
  /** Embedded data URL kept as a fallback when no external image URL is used. */
  photo?: string;
  meme: number;
}

const KINDS = Object.keys(ITEMS) as ItemKind[];
const PATTERNS: WrapperPattern[] = ['plain', 'stripes', 'dots', 'snowflakes', 'plaid', 'chevron', 'stars', 'hearts', 'gingham'];
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;
const PHOTO_DATA_URL = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
const PHOTO_URL_MAX_LENGTH = 4096;

function sanitizePhotoUrl(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > PHOTO_URL_MAX_LENGTH) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return undefined;
    return parsed.href;
  } catch {
    return undefined;
  }
}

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

function sanitizePattern(value: unknown): WrapperPattern {
  return PATTERNS.includes(value as WrapperPattern) ? value as WrapperPattern : 'plain';
}

function sanitizePaletteName(value: unknown): string {
  return PALETTES.find((entry) => entry.name === value)?.name ?? PALETTES[0].name;
}

function sanitizePreset(value: unknown, fallback: PresetId = PRESET_IDS[0]): PresetId {
  return PRESET_IDS.includes(value as PresetId) ? value as PresetId : fallback;
}

function sanitizeShift(value: unknown): [number, number] | undefined {
  if (!Array.isArray(value) || value.length < 2) return undefined;
  const x = Number(value[0]);
  const y = Number(value[1]);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return undefined;
  const wrap = (n: number): number => ((n % 1) + 1) % 1;
  return [wrap(x), wrap(y)];
}

function sanitizeLayer(input: unknown): SharedGiftLayerConfig {
  const raw = input && typeof input === 'object' ? input as Record<string, unknown> : {};
  const layer: SharedGiftLayerConfig = {
    preset: sanitizePreset(raw.preset),
    palette: sanitizePaletteName(raw.palette),
    pattern: sanitizePattern(raw.pattern),
  };
  const shift = sanitizeShift(raw.shift);
  if (shift) layer.shift = shift;
  return layer;
}

function sanitizeBox(input: unknown): SharedGiftBoxConfig {
  const raw = input && typeof input === 'object' ? input as Record<string, unknown> : {};
  const rawLayers = Array.isArray(raw.layers) ? raw.layers : [];
  const layers = rawLayers.slice(0, 3).map(sanitizeLayer);
  if (layers.length === 0) layers.push(sanitizeLayer({}));
  return {
    color: typeof raw.color === 'string' && HEX_COLOR.test(raw.color) ? raw.color : '#f1efea',
    layers,
  };
}

export function sanitizeSharedGift(input: unknown): SharedGiftConfig | null {
  if (!input || typeof input !== 'object') return null;
  const raw = input as Record<string, unknown>;
  const kind = KINDS.includes(raw.kind as ItemKind) ? raw.kind as ItemKind : null;
  if (!kind) return null;

  // Backward compatibility with v1 links: one global style for all layers/boxes.
  let rawBoxes: unknown[];
  if (Array.isArray(raw.boxes)) {
    rawBoxes = raw.boxes;
  } else {
    const layerTemplate = {
      preset: raw.preset,
      palette: raw.palette,
      pattern: raw.pattern,
      color: raw.boxColor,
    };
    const layerCount = clampInt(raw.layers, 1, 3, 1);
    const boxCount = clampInt(raw.boxes, 1, 4, 1);
    rawBoxes = Array.from({ length: boxCount }, () => ({
      color: layerTemplate.color,
      layers: Array.from({ length: layerCount }, () => layerTemplate),
    }));
  }
  if (rawBoxes.length === 0) rawBoxes = [{}];
  const boxes = rawBoxes.slice(0, 4).map(sanitizeBox);

  const from = typeof raw.from === 'string' ? raw.from.trim().slice(0, 80) : '';
  const msg = typeof raw.msg === 'string' ? raw.msg.trim().slice(0, 800) : '';
  const photoUrl = sanitizePhotoUrl(raw.photoUrl);
  const photo = typeof raw.photo === 'string'
    && raw.photo.length <= 500000
    && PHOTO_DATA_URL.test(raw.photo)
    ? raw.photo
    : undefined;
  const config: SharedGiftConfig = {
    v: 2,
    from,
    msg,
    kind,
    boxes,
    snow: Boolean(raw.snow),
    ribbon: raw.ribbon === undefined ? true : Boolean(raw.ribbon),
    tearOpen: Boolean(raw.tearOpen),
    boxless: kind === 'painting' && Boolean(raw.boxless),
    meme: clampInt(raw.meme, 0, 19, 0),
  };
  // A URL is shorter and easier to replace, so it wins over an embedded data
  // URL if both happen to be present.
  if (photoUrl) config.photoUrl = photoUrl;
  else if (photo) config.photo = photo;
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

function decodeLocationToken(raw: string): SharedGiftConfig | null {
  let token = raw;
  try {
    token = decodeURIComponent(raw);
  } catch {
    // A malformed percent escape must not crash the whole game; try raw too.
  }
  return decodeSharedGift(token);
}

export type SharedGiftLocationState =
  | { status: 'none' }
  | { status: 'invalid' }
  | { status: 'ok'; config: SharedGiftConfig };

export function readSharedGiftStateFromLocation(): SharedGiftLocationState {
  if (typeof window === 'undefined') return { status: 'none' };
  const hash = window.location.hash || '';
  const hashMatch = hash.match(/(?:^#|&)gift=([^&]*)/);
  if (hashMatch) {
    const fromHash = decodeLocationToken(hashMatch[1]);
    if (fromHash) return { status: 'ok', config: fromHash };
  }
  let hasQueryGift = false;
  let queryRaw = '';
  try {
    const params = new URLSearchParams(window.location.search);
    hasQueryGift = params.has('gift');
    queryRaw = params.get('gift') ?? '';
  } catch {
    hasQueryGift = false;
  }
  if (hasQueryGift) {
    const fromQuery = decodeLocationToken(queryRaw);
    return fromQuery ? { status: 'ok', config: fromQuery } : { status: 'invalid' };
  }
  return hashMatch ? { status: 'invalid' } : { status: 'none' };
}

export function readSharedGiftFromLocation(): SharedGiftConfig | null {
  const state = readSharedGiftStateFromLocation();
  return state.status === 'ok' ? state.config : null;
}

function hexToNumber(hex: string): number {
  const clean = HEX_COLOR.test(hex) ? hex.slice(1) : 'f1efea';
  return Number.parseInt(clean, 16);
}

function paletteByName(name: string): Palette {
  return PALETTES.find((entry) => entry.name === name) ?? PALETTES[0];
}

function makeLayers(box: SharedGiftBoxConfig): WrapperSpec[] {
  return box.layers.map((layer) => ({
    presetId: layer.preset,
    palette: paletteByName(layer.palette),
    pins: 'perimeter',
    lowTier: false,
    pattern: layer.pattern,
    patternShift: layer.shift,
  }));
}

function buildInnerStage(
  parentBox: BoxSpec,
  boxIndex: number,
  config: SharedGiftConfig,
): BoxStage {
  const boxConf = config.boxes[boxIndex] ?? config.boxes[config.boxes.length - 1] ?? {
    color: '#f1efea',
    layers: [{ preset: 'mattePaper', palette: 'sage', pattern: 'plain' }],
  };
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
  const layers = makeLayers(boxConf);
  const palette = layers[0]?.palette ?? PALETTES[0];
  const boxColor = hexToNumber(boxConf.color);
  const ribbonLook = defaultRibbonLookFor(boxColor, palette);
  const stage: BoxStage = {
    layers,
    palette,
    box,
    boxColor,
    ribbon: config.ribbon,
    ribbonStyle: ribbonLook.style,
    ribbonColor: ribbonLook.color,
    ribbonAccentColor: ribbonLook.accent,
    snow: false,
    tearOpen: config.tearOpen,
  };
  if (boxIndex + 1 < config.boxes.length) {
    stage.inner = buildInnerStage(box, boxIndex + 1, config);
  }
  return stage;
}

export function giftFromSharedConfig(config: SharedGiftConfig): GiftSpec {
  const kind = config.kind;
  const def = ITEMS[kind];
  const box: BoxSpec = { width: def.boxWidth, height: def.boxHeight, depth: def.boxDepth };
  const outerBox = config.boxes[0] ?? {
    color: '#f1efea',
    layers: [{ preset: 'mattePaper', palette: 'sage', pattern: 'plain' }],
  };
  const layers = makeLayers(outerBox);
  const palette = layers[0]?.palette ?? PALETTES[0];
  const boxColor = hexToNumber(outerBox.color);
  const ribbonLook = defaultRibbonLookFor(boxColor, palette);
  const boxless = config.boxless && kind === 'painting';
  const customPhoto = config.photoUrl ?? config.photo;
  const usesPicture = kind === 'painting' || kind === 'ornament' || kind === 'figure';
  const pictureIndex = kind === 'figure'
    ? config.meme % Math.max(1, FIGURE_COUNT)
    : config.meme;
  const item: ItemSpec = usesPicture
    ? {
      kind,
      name: def.name,
      ...(customPhoto ? { customPhoto } : { photos: [pictureIndex] }),
      ...(kind === 'ornament' ? { tint: ornamentTintFor(config.meme, palette) } : {}),
    }
    : { kind, name: def.name };
  const inner = !boxless && config.boxes.length > 1
    ? buildInnerStage(box, 1, config)
    : undefined;
  return {
    layers,
    palette,
    box,
    boxColor,
    item,
    rare: layers.length > 1 || Boolean(inner),
    ribbon: config.ribbon,
    ribbonStyle: ribbonLook.style,
    ribbonColor: ribbonLook.color,
    ribbonAccentColor: ribbonLook.accent,
    snow: config.snow,
    boxless,
    inner,
    tearOpen: boxless ? false : config.tearOpen,
  };
}
