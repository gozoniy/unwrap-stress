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
    wrap: 0x9e2a45,
    box: 0xf3e7dc,
    boxInner: 0x3a222b,
    accent: 0xd9b36c,
    item: 0xe8bf6a,
    confetti: [0xe8bf6a, 0xd77a8a, 0xfff8ef, 0xd9b36c],
  },
  {
    name: 'emerald',
    wrap: 0x2b7a63,
    box: 0xedf2e8,
    boxInner: 0x203630,
    accent: 0xdec07c,
    item: 0x79c2a4,
    confetti: [0x79c2a4, 0xdec07c, 0xfffdf7, 0xa8d9c4],
  },
  {
    name: 'sapphire',
    wrap: 0x3c5c9e,
    box: 0xecebe6,
    boxInner: 0x212a40,
    accent: 0xe0bd7c,
    item: 0x8aa9da,
    confetti: [0x8aa9da, 0xe0bd7c, 0xfffdf7, 0xb3c8e8],
  },
  {
    name: 'amber',
    wrap: 0xc0853c,
    box: 0xf6ecde,
    boxInner: 0x3e2c1e,
    accent: 0xa84a50,
    item: 0xe7bf75,
    confetti: [0xe7bf75, 0xd97a5f, 0xfffcf5, 0xa84a50],
  },
  {
    name: 'plum',
    wrap: 0x7b5096,
    box: 0xf1e9ef,
    boxInner: 0x2e2138,
    accent: 0xe3bf80,
    item: 0xb99bd6,
    confetti: [0xb99bd6, 0xe3bf80, 0xfffdf9, 0xd7a9c8],
  },
  {
    name: 'coral',
    wrap: 0xcf7064,
    box: 0xf9ebe4,
    boxInner: 0x452a27,
    accent: 0xe6c17f,
    item: 0xeea18f,
    confetti: [0xeea18f, 0xe6c17f, 0xfffdf8, 0xf3c4b8],
  },
  {
    name: 'lagoon',
    wrap: 0x2c8783,
    box: 0xe7f1ee,
    boxInner: 0x1a3736,
    accent: 0xe6c886,
    item: 0x79c5bf,
    confetti: [0x79c5bf, 0xe6c886, 0xfffdf9, 0xb0dfdb],
  },
  {
    name: 'orchid',
    wrap: 0xa25d95,
    box: 0xf4eaf1,
    boxInner: 0x3b253a,
    accent: 0xe8c586,
    item: 0xd0a0c6,
    confetti: [0xd0a0c6, 0xe8c586, 0xfffdf9, 0xe6bdd6],
  },
  {
    name: 'sage',
    wrap: 0x6c8a50,
    box: 0xeff2e5,
    boxInner: 0x293320,
    accent: 0xdfbc74,
    item: 0xa6bf7d,
    confetti: [0xa6bf7d, 0xdfbc74, 0xfffdf7, 0xcadbb0],
  },
  {
    name: 'berry',
    wrap: 0xaa4767,
    box: 0xf6e9ed,
    boxInner: 0x3e2330,
    accent: 0xe3c07f,
    item: 0xde99ad,
    confetti: [0xde99ad, 0xe3c07f, 0xfffdf9, 0xf0c3d0],
  },
  {
    name: 'midnight',
    wrap: 0x35466a,
    box: 0xeaedf3,
    boxInner: 0x171e2f,
    accent: 0xd6b06f,
    item: 0x91a8d1,
    confetti: [0x91a8d1, 0xd6b06f, 0xfffdf8, 0xb9c7e3],
  },
  {
    name: 'terracotta',
    wrap: 0xb46b4a,
    box: 0xf7ece3,
    boxInner: 0x40281d,
    accent: 0xe2c185,
    item: 0xe3a380,
    confetti: [0xe3a380, 0xe2c185, 0xfffcf8, 0xf0c6ad],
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
  /** User-uploaded photo data URL for a custom picture frame. */
  customPhoto?: string;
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
  painting: { kind: 'painting', name: 'Картина с мемом', boxWidth: 1.36, boxHeight: 1.48, boxDepth: 0.3 },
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
  tearOpen?: boolean;
  inner?: BoxStage;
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
  /** A painting wrapped on its own, with no cardboard box around it. */
  boxless: boolean;
  /** Optional smaller box hidden inside this one; it has its own wrapping. */
  inner?: BoxStage;
  /** The box opens by tearing the front card along a perforated strip. */
  tearOpen?: boolean;
}

export function revealRectFor(width: number, height: number): CoverageRect {
  return { minX: -width / 2, maxX: width / 2, minY: -height / 2, maxY: height / 2 };
}

export const AUTO_REVEAL_COVERAGE = 0.53;
export const BUTTON_REVEAL_COVERAGE = 0.19;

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
  const saturation = 0.3 + rng() * 0.13;
  const lightness = 0.83 + rng() * 0.05;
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

function makeInnerStage(
  parentBox: BoxSpec,
  rng: Rng,
  lowTier: boolean,
  paletteName: string,
  remaining: number,
  chainChance: number,
): BoxStage {
  const palette = pickFrom(PALETTES.filter((candidate) => candidate.name !== paletteName), rng);
  const innerLayerCount = rng() < 0.55 ? 1 : 2;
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
  const stage: BoxStage = {
    layers: makeLayers(innerLayerCount, rng, lowTier, palette),
    palette,
    box: { width, height, depth },
    boxColor: randomPastelColor(rng),
    ribbon: true,
    snow: false,
    tearOpen: rng() < 0.5,
  };
  if (remaining > 1 && rng() < chainChance) {
    stage.inner = makeInnerStage(
      stage.box,
      rng,
      lowTier,
      palette.name,
      remaining - 1,
      chainChance * 0.8,
    );
  }
  return stage;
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
      boxless: false,
      tearOpen: false,
    };
  }

  const boxless = picked.kind === 'painting' && rng() < 0.32;
  const layerRoll = rng();
  let layerCount = 1;
  if (layerRoll >= 0.9) layerCount = 3;
  else if (layerRoll >= 0.6) layerCount = 2;
  if (giftNumber % 8 === 0) layerCount = Math.max(2, layerCount);

  const layers = makeLayers(layerCount, rng, lowTier, palette);
  const ribbon = true;
  const snow = rng() < 0.5;
  const tearOpen = !boxless && rng() < 0.5;

  const wantsInnerRoll = rng();
  let inner: BoxStage | undefined;
  const forceInner = giftNumber % 7 === 0;
  const wantsInner = !boxless && (forceInner || wantsInnerRoll < 0.18);
  if (wantsInner) {
    // Up to four boxes total: the outer one plus at most three inner boxes.
    inner = makeInnerStage(
      box,
      rng,
      lowTier,
      palette.name,
      forceInner ? 3 : 2,
      forceInner ? 0.55 : 0.25,
    );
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
    boxless,
    inner,
    tearOpen,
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
    boxless: false,
    inner: inner.inner,
    tearOpen: inner.tearOpen ?? false,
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
