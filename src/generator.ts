import { PRESETS, PRESET_IDS, type PresetId } from './presets.ts';
import type { CoverageRect, PinPattern, SolverConfig } from './solver2d.ts';
import { drawMeme } from './memePool.ts';

export interface Palette {
  name: string;
  wrap: number;
  box: number;
  boxInner: number;
  accent: number;
  item: number;
  confetti: number[];
}

export const PALETTES: Palette[] = [
  {
    name: 'ruby',
    wrap: 0xb81e4f,
    box: 0xefe3d0,
    boxInner: 0x3b2530,
    accent: 0xe6b04a,
    item: 0xffd166,
    confetti: [0xffd166, 0xff6b8a, 0xffffff, 0xe6b04a],
  },
  {
    name: 'emerald',
    wrap: 0x0e8a72,
    box: 0xf1e8da,
    boxInner: 0x22352f,
    accent: 0xe8c26a,
    item: 0x52d6b0,
    confetti: [0x52d6b0, 0xffd166, 0xffffff, 0x7be0c4],
  },
  {
    name: 'sapphire',
    wrap: 0x2d58d8,
    box: 0xe9e4dc,
    boxInner: 0x202b4a,
    accent: 0xf0b95a,
    item: 0x7aa7ff,
    confetti: [0x7aa7ff, 0xffd166, 0xffffff, 0x4d7dff],
  },
  {
    name: 'amber',
    wrap: 0xd98a24,
    box: 0xf5ead9,
    boxInner: 0x3d2c1c,
    accent: 0xb03a4b,
    item: 0xffc857,
    confetti: [0xffc857, 0xff7b54, 0xffffff, 0xb03a4b],
  },
  {
    name: 'plum',
    wrap: 0x8a3ff0,
    box: 0xeee4e4,
    boxInner: 0x30203f,
    accent: 0xffc46b,
    item: 0xc08bff,
    confetti: [0xc08bff, 0xffc46b, 0xffffff, 0xf07bd1],
  },
  {
    name: 'coral',
    wrap: 0xf25f4b,
    box: 0xfbe6dc,
    boxInner: 0x4a251f,
    accent: 0xffd166,
    item: 0xff9b7a,
    confetti: [0xffd166, 0xff8a6a, 0xffffff, 0xf25f4b],
  },
  {
    name: 'lagoon',
    wrap: 0x0fa3a3,
    box: 0xe3f4f0,
    boxInner: 0x143b3a,
    accent: 0xffd56b,
    item: 0x62d9d0,
    confetti: [0x62d9d0, 0xffd56b, 0xffffff, 0x3ec7c0],
  },
  {
    name: 'orchid',
    wrap: 0xc44bd6,
    box: 0xf4e4f7,
    boxInner: 0x3a1d44,
    accent: 0xffd166,
    item: 0xe08cff,
    confetti: [0xe08cff, 0xffd166, 0xffffff, 0xff7ad9],
  },
  {
    name: 'lime',
    wrap: 0x74a621,
    box: 0xeef5df,
    boxInner: 0x263316,
    accent: 0xffcf5a,
    item: 0xb4e05e,
    confetti: [0xb4e05e, 0xffcf5a, 0xffffff, 0x8fce3a],
  },
  {
    name: 'berry',
    wrap: 0xd6336c,
    box: 0xfbe2ea,
    boxInner: 0x431b2b,
    accent: 0xffd166,
    item: 0xff8fb1,
    confetti: [0xff8fb1, 0xffd166, 0xffffff, 0xf25a8c],
  },
  {
    name: 'midnight',
    wrap: 0x223a6b,
    box: 0xe2e8f2,
    boxInner: 0x101a30,
    accent: 0xf2b85c,
    item: 0x7fa4e8,
    confetti: [0x7fa4e8, 0xf2b85c, 0xffffff, 0x4d74c9],
  },
];

export interface BoxSpec {
  width: number;
  height: number;
  depth: number;
}

export type ItemKind = 'gpu' | 'cpu' | 'smartphone' | 'headphones' | 'gamepad' | 'camera' | 'painting';

export interface ItemSpec {
  kind: ItemKind;
  name: string;
  /** Meme index shown inside a picture frame; only set for paintings. */
  photos?: number[];
}

export interface ItemDef extends ItemSpec {
  boxWidth: number;
  boxHeight: number;
  boxDepth: number;
}

export const ITEMS: Record<ItemKind, ItemDef> = {
  gpu: { kind: 'gpu', name: 'Видеокарта', boxWidth: 2.15, boxHeight: 0.92, boxDepth: 0.34 },
  cpu: { kind: 'cpu', name: 'Процессор', boxWidth: 0.88, boxHeight: 0.88, boxDepth: 0.42 },
  smartphone: { kind: 'smartphone', name: 'Смартфон', boxWidth: 0.8, boxHeight: 1.35, boxDepth: 0.5 },
  headphones: { kind: 'headphones', name: 'Наушники', boxWidth: 1.35, boxHeight: 1.2, boxDepth: 0.55 },
  gamepad: { kind: 'gamepad', name: 'Геймпад', boxWidth: 1.5, boxHeight: 0.95, boxDepth: 0.46 },
  camera: { kind: 'camera', name: 'Фотоаппарат', boxWidth: 1.2, boxHeight: 0.9, boxDepth: 0.5 },
  painting: { kind: 'painting', name: 'Картина с мемом', boxWidth: 1.36, boxHeight: 1.48, boxDepth: 0.18 },
};

export type WrapperPattern = 'plain' | 'stripes' | 'dots' | 'snowflakes' | 'plaid' | 'chevron';

export interface WrapperSpec {
  presetId: PresetId;
  palette: Palette;
  pins: PinPattern;
  lowTier: boolean;
  pattern: WrapperPattern;
}

export interface BoxStage {
  layers: WrapperSpec[];
  palette: Palette;
  box: BoxSpec;
  boxColor: number;
  ribbon: boolean;
  snow: boolean;
}

export interface GiftSpec {
  layers: WrapperSpec[];
  palette: Palette;
  box: BoxSpec;
  boxColor: number;
  item: ItemSpec;
  rare: boolean;
  ribbon: boolean;
  snow: boolean;
  /** Optional smaller box hidden inside this one; it has its own wrapping. */
  inner?: BoxStage;
}

export function revealRectFor(width: number, height: number): CoverageRect {
  return { minX: -width / 2, maxX: width / 2, minY: -height / 2, maxY: height / 2 };
}

export const AUTO_REVEAL_COVERAGE = 0.4;
export const BUTTON_REVEAL_COVERAGE = 0.14;

function hueToRgb(p: number, q: number, t: number): number {
  let value = t;
  if (value < 0) value += 1;
  if (value > 1) value -= 1;
  if (value < 1 / 6) return p + (q - p) * 6 * value;
  if (value < 1 / 2) return q;
  if (value < 2 / 3) return p + (q - p) * (2 / 3 - value) * 6;
  return p;
}

function hslToHex(hue: number, saturation: number, lightness: number): number {
  const h = ((hue % 360) + 360) % 360 / 360;
  const q = lightness < 0.5
    ? lightness * (1 + saturation)
    : lightness + saturation - lightness * saturation;
  const p = 2 * lightness - q;
  const r = Math.round(hueToRgb(p, q, h + 1 / 3) * 255);
  const g = Math.round(hueToRgb(p, q, h) * 255);
  const b = Math.round(hueToRgb(p, q, h - 1 / 3) * 255);
  return (r << 16) | (g << 8) | b;
}

function randomPastelColor(rng: Rng): number {
  const hue = rng() * 360;
  const saturation = 0.38 + rng() * 0.16;
  const lightness = 0.82 + rng() * 0.06;
  return hslToHex(hue, saturation, lightness);
}

export type Rng = () => number;

function pickFrom<T>(items: readonly T[], rng: Rng): T {
  return items[Math.min(items.length - 1, Math.floor(rng() * items.length))];
}

function pickWeighted<T>(entries: readonly [T, number][], rng: Rng): T {
  const total = entries.reduce((sum, [, weight]) => sum + weight, 0);
  let roll = rng() * total;
  for (const [value, weight] of entries) {
    roll -= weight;
    if (roll <= 0) return value;
  }
  return entries[entries.length - 1][0];
}

const PRESET_WEIGHTS: Array<[PresetId, number]> = [
  ['satin', 0.22],
  ['mattePaper', 0.22],
  ['mirrorFoil', 0.2],
  ['glitter', 0.36],
];

const PATTERN_WEIGHTS: Array<[WrapperPattern, number]> = [
  ['plain', 0.24],
  ['stripes', 0.2],
  ['dots', 0.16],
  ['snowflakes', 0.14],
  ['plaid', 0.14],
  ['chevron', 0.12],
];

// Three tickets out of nine: the painting still drops with 1/3 probability
// now that the joke models were removed.
const PAINTING_WEIGHT = 3;

function pickItem(rng: Rng): ItemDef {
  const entries = Object.values(ITEMS).map((def): [ItemDef, number] => [
    def,
    def.kind === 'painting' ? PAINTING_WEIGHT : 1,
  ]);
  return pickWeighted(entries, rng);
}

function makeLayers(count: number, rng: Rng, lowTier: boolean, outerPalette: Palette): WrapperSpec[] {
  const layers: WrapperSpec[] = [];
  let previousPreset: PresetId | null = null;
  let previousPalette: Palette | null = null;
  for (let index = 0; index < count; index += 1) {
    const presetOptions = PRESET_WEIGHTS.filter(([id]) => id !== previousPreset);
    const presetId = pickWeighted(presetOptions, rng);
    const palette = index === 0
      ? outerPalette
      : pickFrom(PALETTES.filter((candidate) => candidate.name !== previousPalette?.name), rng);
    const pattern = pickWeighted(PATTERN_WEIGHTS, rng);
    layers.push({ presetId, palette, pins: 'perimeter', lowTier, pattern });
    previousPreset = presetId;
    previousPalette = palette;
  }
  return layers;
}

export function solverConfigFor(
  presetId: PresetId,
  lowTier: boolean,
  boxWidth?: number,
  boxHeight?: number,
): SolverConfig {
  const preset = PRESETS[presetId];
  const config = { ...preset.solver };
  if (boxWidth !== undefined && boxHeight !== undefined) {
    const scaleX = Math.min(1.15, Math.max(0.55, boxWidth / preset.solver.width));
    const scaleY = Math.min(1.15, Math.max(0.55, boxHeight / preset.solver.height));
    config.cols = Math.max(10, Math.round(config.cols * scaleX));
    config.rows = Math.max(8, Math.round(config.rows * scaleY));
    config.width = boxWidth;
    config.height = boxHeight;
  }
  if (lowTier) {
    config.cols = Math.max(8, Math.round(config.cols * 0.7));
    config.rows = Math.max(7, Math.round(config.rows * 0.7));
  }
  return config;
}

export function generateGift(openedCount: number, rng: Rng = Math.random, lowTier = false): GiftSpec {
  const giftNumber = openedCount + 1;
  const palette = pickFrom(PALETTES, rng);
  const picked = pickItem(rng);
  const item: ItemSpec = picked.kind === 'painting'
    ? { kind: picked.kind, name: picked.name, photos: [drawMeme(rng)] }
    : picked;
  const box: BoxSpec = { width: picked.boxWidth, height: picked.boxHeight, depth: picked.boxDepth };
  const boxColor = randomPastelColor(rng);

  if (openedCount === 0) {
    return {
      layers: [{
        presetId: 'mirrorFoil',
        palette,
        pins: 'perimeter',
        lowTier,
        pattern: 'snowflakes',
      }],
      palette,
      box,
      boxColor,
      item,
      rare: false,
      ribbon: true,
      snow: false,
    };
  }

  const layerRoll = rng();
  let layerCount = 1;
  if (layerRoll >= 0.9) layerCount = 3;
  else if (layerRoll >= 0.6) layerCount = 2;
  if (giftNumber % 8 === 0) layerCount = Math.max(2, layerCount);

  const layers = makeLayers(layerCount, rng, lowTier, palette);
  const ribbon = true;
  const snow = rng() < 0.38;

  let inner: BoxStage | undefined;
  if (rng() < 0.16) {
    const innerPalette = pickFrom(PALETTES.filter((candidate) => candidate.name !== palette.name), rng);
    const innerLayerCount = rng() < 0.55 ? 1 : 2;
    inner = {
      layers: makeLayers(innerLayerCount, rng, lowTier, innerPalette),
      palette: innerPalette,
      box: {
        width: Math.max(0.66, Math.round(box.width * 0.72 * 100) / 100),
        height: Math.max(0.66, Math.round(box.height * 0.72 * 100) / 100),
        depth: Math.max(0.32, Math.round(box.depth * 0.9 * 100) / 100),
      },
      boxColor: randomPastelColor(rng),
      ribbon: rng() < 0.7,
      snow: rng() < 0.3,
    };
  }

  return {
    layers,
    palette,
    box,
    boxColor,
    item,
    rare: layers.length > 1 || Boolean(inner),
    ribbon,
    snow,
    inner,
  };
}

/** Builds the standalone gift for a box-in-box stage. */
export function innerBoxGift(gift: GiftSpec): GiftSpec | null {
  const inner = gift.inner;
  if (!inner) return null;
  return {
    layers: inner.layers,
    palette: inner.palette,
    box: inner.box,
    boxColor: inner.boxColor,
    item: gift.item,
    rare: false,
    ribbon: inner.ribbon,
    snow: inner.snow,
  };
}

/** Base points for how heavily a gift is wrapped (before speed/combo multipliers). */
export function packagingPoints(gift: GiftSpec): number {
  let points = 80 + Math.max(0, gift.layers.length - 1) * 50;
  if (gift.ribbon) points += 30;
  if (gift.snow) points += 35;
  if (gift.inner) {
    points += 150 + Math.max(0, gift.inner.layers.length - 1) * 45;
    if (gift.inner.ribbon) points += 20;
    if (gift.inner.snow) points += 20;
  }
  return points;
}

export function allPresetIds(): PresetId[] {
  return PRESET_IDS.slice();
}
