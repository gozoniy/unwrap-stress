import { PRESETS, PRESET_IDS, type PresetId } from './presets.ts';
import type { CoverageRect, PinPattern, SolverConfig } from './solver2d.ts';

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
];

export interface BoxSpec {
  width: number;
  height: number;
  depth: number;
}

export const BOX_LIMITS = {
  width: [1.75, 2.3],
  height: [1.3, 1.85],
  depth: [0.85, 1.0],
} as const;

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function randomBox(rng: Rng): BoxSpec {
  const width = round2(BOX_LIMITS.width[0] + rng() * (BOX_LIMITS.width[1] - BOX_LIMITS.width[0]));
  const height = round2(BOX_LIMITS.height[0] + rng() * (BOX_LIMITS.height[1] - BOX_LIMITS.height[0]));
  const depth = round2(BOX_LIMITS.depth[0] + rng() * (BOX_LIMITS.depth[1] - BOX_LIMITS.depth[0]));
  return { width, height, depth };
}

export type ItemShape = 'gem' | 'star' | 'ring' | 'orb' | 'crystal';

export interface ItemSpec {
  shape: ItemShape;
  metalness: number;
  roughness: number;
}

export const ITEMS: Record<ItemShape, ItemSpec> = {
  gem: { shape: 'gem', metalness: 0.9, roughness: 0.12 },
  star: { shape: 'star', metalness: 0.8, roughness: 0.2 },
  ring: { shape: 'ring', metalness: 0.95, roughness: 0.12 },
  orb: { shape: 'orb', metalness: 0.2, roughness: 0.15 },
  crystal: { shape: 'crystal', metalness: 0.6, roughness: 0.1 },
};

export interface WrapperSpec {
  presetId: PresetId;
  palette: Palette;
  pins: PinPattern;
  lowTier: boolean;
}

export interface GiftSpec {
  layers: WrapperSpec[];
  palette: Palette;
  box: BoxSpec;
  boxColor: number;
  item: ItemSpec;
  rare: boolean;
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

function pickFrom<T>(items: T[], rng: Rng): T {
  return items[Math.min(items.length - 1, Math.floor(rng() * items.length))];
}

function pickWeighted<T>(entries: Array<[T, number]>, rng: Rng): T {
  const total = entries.reduce((sum, [, weight]) => sum + weight, 0);
  let roll = rng() * total;
  for (const [value, weight] of entries) {
    roll -= weight;
    if (roll <= 0) return value;
  }
  return entries[entries.length - 1][0];
}

const PRESET_WEIGHTS: Array<[PresetId, number]> = [
  ['satin', 0.36],
  ['mattePaper', 0.34],
  ['mirrorFoil', 0.3],
];

export function solverConfigFor(
  presetId: PresetId,
  lowTier: boolean,
  boxWidth?: number,
  boxHeight?: number,
): SolverConfig {
  const preset = PRESETS[presetId];
  const config = { ...preset.solver };
  if (lowTier) {
    config.cols = Math.max(10, Math.round(config.cols * 0.7));
    config.rows = Math.max(8, Math.round(config.rows * 0.7));
  }
  if (boxWidth !== undefined) config.width = boxWidth;
  if (boxHeight !== undefined) config.height = boxHeight;
  return config;
}

export function generateGift(openedCount: number, rng: Rng = Math.random, lowTier = false): GiftSpec {
  const giftNumber = openedCount + 1;
  const rare = openedCount > 0 && giftNumber % 8 === 0;
  const palette = pickFrom(PALETTES, rng);
  const box = randomBox(rng);
  const boxColor = randomPastelColor(rng);
  const item = pickFrom(Object.values(ITEMS), rng);

  if (openedCount === 0) {
    return {
      layers: [{ presetId: 'mirrorFoil', palette, pins: 'perimeter', lowTier }],
      palette,
      box,
      boxColor,
      item: ITEMS.gem,
      rare: false,
    };
  }

  const presetId = pickWeighted(PRESET_WEIGHTS, rng);
  const layers: WrapperSpec[] = [{ presetId, palette, pins: 'perimeter', lowTier }];

  if (rare) {
    const innerPreset = pickWeighted(
      PRESET_WEIGHTS.filter(([id]) => id !== presetId),
      rng,
    );
    let innerPalette = pickFrom(PALETTES, rng);
    if (innerPalette.name === palette.name) {
      innerPalette = PALETTES[(PALETTES.indexOf(palette) + 2) % PALETTES.length];
    }
    layers.push({ presetId: innerPreset, palette: innerPalette, pins: 'perimeter', lowTier });
  }

  return { layers, palette, box, boxColor, item, rare };
}

export function allPresetIds(): PresetId[] {
  return PRESET_IDS.slice();
}
