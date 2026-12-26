import { PRESETS, PRESET_IDS, type PresetId } from './presets.ts';
import type { CoverageRect, PinPattern, SolverConfig } from './solver2d.ts';
import { drawPaintingVariant } from './paintingPool.ts';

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

export type ItemKind = 'gpu' | 'cpu' | 'smartphone' | 'headphones' | 'gamepad' | 'camera' | 'rifle' | 'dildo' | 'painting';

export interface ItemSpec {
  kind: ItemKind;
  name: string;
  /** Meme indices (0-based) shown in a 2x2 photo collage; only set for paintings. */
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
  rifle: { kind: 'rifle', name: 'Автомат', boxWidth: 2.25, boxHeight: 0.72, boxDepth: 0.36 },
  dildo: { kind: 'dildo', name: 'Дилдо', boxWidth: 0.68, boxHeight: 0.92, boxDepth: 0.4 },
  painting: { kind: 'painting', name: 'Картина с мемами', boxWidth: 1.4, boxHeight: 1.6, boxDepth: 0.18 },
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

function pickFrom<T>(items: readonly T[], rng: Rng): T {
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

// Four tickets out of twelve: the painting drops three times as often (1/3)
// as each of the other gifts did before.
const PAINTING_WEIGHT = 4;

function pickItem(rng: Rng): ItemDef {
  const entries = Object.values(ITEMS).map((def): [ItemDef, number] => [
    def,
    def.kind === 'painting' ? PAINTING_WEIGHT : 1,
  ]);
  return pickWeighted(entries, rng);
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
  const rare = openedCount > 0 && giftNumber % 8 === 0;
  const palette = pickFrom(PALETTES, rng);
  const picked = pickItem(rng);
  const item: ItemSpec = picked.kind === 'painting'
    ? { kind: picked.kind, name: picked.name, photos: [...drawPaintingVariant(rng)] }
    : picked;
  const box: BoxSpec = { width: picked.boxWidth, height: picked.boxHeight, depth: picked.boxDepth };
  const boxColor = randomPastelColor(rng);

  if (openedCount === 0) {
    return {
      layers: [{ presetId: 'mirrorFoil', palette, pins: 'perimeter', lowTier }],
      palette,
      box,
      boxColor,
      item,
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
