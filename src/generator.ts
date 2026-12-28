import { PRESETS, PRESET_IDS, type PresetId } from './presets.ts';
import type { CoverageRect, PinPattern, SolverConfig } from './solver2d.ts';
import { drawMeme } from './memePool.ts';
import { drawFigure } from './figurePool.ts';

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
  {
    name: 'burgundy',
    wrap: 0x6f1f2e,
    box: 0xf1e6e3,
    boxInner: 0x2b1118,
    accent: 0xd4af6b,
    item: 0xd7a4a7,
    confetti: [0xd7a4a7, 0xd4af6b, 0xfffaf6, 0xa85260],
  },
  {
    name: 'forest',
    wrap: 0x1f4d3a,
    box: 0xe8ede7,
    boxInner: 0x11261d,
    accent: 0xd6b46c,
    item: 0x9cc4ab,
    confetti: [0x9cc4ab, 0xd6b46c, 0xfffdf8, 0xc0d8c9],
  },
  {
    name: 'navy',
    wrap: 0x1d2c4f,
    box: 0xe9ecf2,
    boxInner: 0x0f1627,
    accent: 0xd8b56d,
    item: 0xa4b7db,
    confetti: [0xa4b7db, 0xd8b56d, 0xfffdf8, 0xc4d0e8],
  },
  {
    name: 'graphite',
    wrap: 0x2c3034,
    box: 0xebebe8,
    boxInner: 0x131416,
    accent: 0xd4af62,
    item: 0xb9bec5,
    confetti: [0xb9bec5, 0xd4af62, 0xfffdf8, 0xdadde0],
  },
  {
    name: 'champagne',
    wrap: 0xd2b98f,
    box: 0xf7f0e4,
    boxInner: 0x443728,
    accent: 0x7e2630,
    item: 0xe8d2ab,
    confetti: [0xe8d2ab, 0x9a3b45, 0xfffdf8, 0xf1e2c7],
  },
  {
    name: 'olive',
    wrap: 0x55613c,
    box: 0xeff0e7,
    boxInner: 0x232819,
    accent: 0xd6b46b,
    item: 0xaeb78a,
    confetti: [0xaeb78a, 0xd6b46b, 0xfffdf8, 0xcbd2b2],
  },
  {
    name: 'dustyBlue',
    wrap: 0x647b97,
    box: 0xecf0f4,
    boxInner: 0x26313e,
    accent: 0xd9bd82,
    item: 0xa9bdd2,
    confetti: [0xa9bdd2, 0xd9bd82, 0xfffdf8, 0xc8d5e2],
  },
  {
    name: 'dustyRose',
    wrap: 0x9d6b75,
    box: 0xf4e9e8,
    boxInner: 0x3b2328,
    accent: 0xd5b27b,
    item: 0xc9a2a8,
    confetti: [0xc9a2a8, 0xd5b27b, 0xfffdf8, 0xdec1c5],
  },
  {
    name: 'cocoa',
    wrap: 0x7a5038,
    box: 0xf3eae0,
    boxInner: 0x2d1d13,
    accent: 0xd8b36f,
    item: 0xc39a78,
    confetti: [0xc39a78, 0xd8b36f, 0xfffdf8, 0xd8b99f],
  },
  {
    name: 'kraft',
    wrap: 0xb98d62,
    box: 0xefe2cf,
    boxInner: 0x4a3320,
    accent: 0x9b2d2f,
    item: 0xd0aa7c,
    confetti: [0xd0aa7c, 0xa7393c, 0xfffdf8, 0xe3c7a5],
  },
  {
    name: 'slate',
    wrap: 0x4c5a63,
    box: 0xeaeeee,
    boxInner: 0x1c2328,
    accent: 0xd7b571,
    item: 0xa7b7bf,
    confetti: [0xa7b7bf, 0xd7b571, 0xfffdf8, 0xc7d1d6],
  },
  {
    name: 'ivory',
    wrap: 0xe7dcc8,
    box: 0xfbf7ef,
    boxInner: 0x4a4034,
    accent: 0x9b2d38,
    item: 0xd9c7ad,
    confetti: [0xd9c7ad, 0xa53a44, 0xfffdf8, 0xf0e7d8],
  },
];

export interface BoxSpec {
  width: number;
  height: number;
  depth: number;
}

export type ItemKind = 'gpu' | 'cpu' | 'smartphone' | 'headphones' | 'gamepad' | 'camera' | 'painting' | 'ornament' | 'figure';

export interface ItemSpec {
  kind: ItemKind;
  name: string;
  /** Meme index shown inside a picture frame or on an ornament. */
  photos?: number[];
  /** Custom picture-frame / ornament image: an external URL or an uploaded data URL. */
  customPhoto?: string;
  /** Base colour of a semi-mirror ornament (`#rrggbb`). */
  tint?: string;
}

const ORNAMENT_TINTS = [
  '#b52f45',
  '#2f6fb3',
  '#2f8f5d',
  '#d39a3a',
  '#7b4fa8',
  '#c8643c',
  '#2f9a9c',
  '#d26a8e',
  '#415f9e',
  '#b9553f',
];

/** Picks a distinct, repeatable base colour for an ornament. */
export function ornamentTintFor(meme: number, palette: Palette): string {
  const index = ((Math.trunc(meme) % ORNAMENT_TINTS.length) + ORNAMENT_TINTS.length) % ORNAMENT_TINTS.length;
  const offset = palette.name.length % ORNAMENT_TINTS.length;
  return ORNAMENT_TINTS[(index + offset) % ORNAMENT_TINTS.length];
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
  ornament: { kind: 'ornament', name: 'Ёлочный шар', boxWidth: 1.15, boxHeight: 1.15, boxDepth: 0.68 },
  figure: { kind: 'figure', name: 'Акриловая фигурка', boxWidth: 1.12, boxHeight: 1.24, boxDepth: 0.34 },
};

export type WrapperPattern =
  | 'plain'
  | 'stripes'
  | 'dots'
  | 'snowflakes'
  | 'plaid'
  | 'chevron'
  | 'stars'
  | 'hearts'
  | 'gingham';

export type RibbonStyle = 'satin' | 'foil' | 'twine' | 'plaid' | 'striped';

export interface RibbonLook {
  style: RibbonStyle;
  color: number;
  accent?: number;
}

export interface WrapperSpec {
  presetId: PresetId;
  palette: Palette;
  pins: PinPattern;
  lowTier: boolean;
  pattern: WrapperPattern;
  /** Random per-sheet pattern translation in UV space (0..1). */
  patternShift?: [number, number];
}

export interface BoxStage {
  layers: WrapperSpec[];
  palette: Palette;
  box: BoxSpec;
  boxColor: number;
  ribbon: boolean;
  ribbonStyle?: RibbonStyle;
  ribbonColor?: number;
  ribbonAccentColor?: number;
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
  ribbonStyle?: RibbonStyle;
  ribbonColor?: number;
  ribbonAccentColor?: number;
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

export type Rng = () => number;

const RIBBON = {
  red: 0xa8232e,
  wine: 0x6d1f2b,
  burgundy: 0x5e1f2a,
  gold: 0xd4a24a,
  champagne: 0xe6c78f,
  ivory: 0xf2eadc,
  black: 0x1b1c1f,
  forest: 0x1d4a36,
  emerald: 0x1f6650,
  navy: 0x1f2d4a,
  silver: 0xc9ced3,
  terracotta: 0xb45f42,
  cocoa: 0x5a3d2b,
  blush: 0xd9aaa8,
  twine: 0xc59a66,
} as const;

const RIBBON_BY_PALETTE: Record<string, RibbonLook> = {
  ruby: { style: 'satin', color: RIBBON.red },
  emerald: { style: 'foil', color: RIBBON.gold },
  sapphire: { style: 'foil', color: RIBBON.silver },
  amber: { style: 'satin', color: RIBBON.burgundy },
  plum: { style: 'foil', color: RIBBON.gold },
  coral: { style: 'satin', color: RIBBON.ivory },
  lagoon: { style: 'twine', color: RIBBON.twine },
  orchid: { style: 'striped', color: RIBBON.champagne, accent: RIBBON.blush },
  sage: { style: 'plaid', color: RIBBON.forest },
  berry: { style: 'striped', color: RIBBON.burgundy, accent: RIBBON.blush },
  midnight: { style: 'foil', color: RIBBON.silver },
  terracotta: { style: 'twine', color: RIBBON.twine },
  burgundy: { style: 'foil', color: RIBBON.gold },
  forest: { style: 'satin', color: RIBBON.gold },
  navy: { style: 'foil', color: RIBBON.silver },
  graphite: { style: 'satin', color: RIBBON.gold },
  champagne: { style: 'satin', color: RIBBON.burgundy },
  olive: { style: 'striped', color: RIBBON.forest, accent: RIBBON.ivory },
  dustyBlue: { style: 'striped', color: RIBBON.navy, accent: RIBBON.ivory },
  dustyRose: { style: 'satin', color: RIBBON.burgundy },
  cocoa: { style: 'twine', color: RIBBON.twine },
  kraft: { style: 'twine', color: RIBBON.twine },
  slate: { style: 'satin', color: RIBBON.ivory },
  ivory: { style: 'satin', color: RIBBON.red },
};

export function defaultRibbonLookFor(boxColor: number, palette: Palette): RibbonLook {
  const look = RIBBON_BY_PALETTE[palette.name] ?? { style: 'satin', color: RIBBON.red };
  const r = (boxColor >> 16) & 0xff;
  const g = (boxColor >> 8) & 0xff;
  const b = boxColor & 0xff;
  const luminance = (r * 299 + g * 587 + b * 114) / 1000;
  // Dark noble boxes look best with metallic gold/silver rather than dark red.
  if (luminance < 80 && look.color === RIBBON.red) {
    return { style: look.style === 'foil' ? 'foil' : 'satin', color: RIBBON.gold };
  }
  if (luminance < 80 && look.color === RIBBON.burgundy && look.style !== 'striped') {
    return { style: look.style === 'foil' ? 'foil' : 'satin', color: RIBBON.gold };
  }
  return look;
}

interface GiftTheme {
  weight: number;
  boxColor: number;
  ribbonStyle: RibbonStyle;
  ribbonColor: number;
  ribbonAccent?: number;
  palettes: string[];
}

// Curated, realistic box + ribbon + wrapping colour combinations.
const GIFT_THEMES: GiftTheme[] = [
  { weight: 11, boxColor: 0xf1ede4, ribbonStyle: 'satin', ribbonColor: RIBBON.red, palettes: ['ruby', 'ivory', 'graphite', 'kraft'] },
  { weight: 10, boxColor: 0x1f2225, ribbonStyle: 'foil', ribbonColor: RIBBON.gold, palettes: ['graphite', 'midnight', 'champagne', 'burgundy', 'kraft'] },
  { weight: 9, boxColor: 0x2c3034, ribbonStyle: 'satin', ribbonColor: RIBBON.champagne, palettes: ['graphite', 'slate', 'champagne', 'burgundy'] },
  { weight: 9, boxColor: 0x1d2d4a, ribbonStyle: 'foil', ribbonColor: RIBBON.silver, palettes: ['navy', 'sapphire', 'midnight', 'graphite', 'ivory'] },
  { weight: 8, boxColor: 0x1e4a37, ribbonStyle: 'satin', ribbonColor: RIBBON.gold, palettes: ['forest', 'emerald', 'olive', 'champagne'] },
  { weight: 8, boxColor: 0x5b1e2a, ribbonStyle: 'foil', ribbonColor: RIBBON.gold, palettes: ['burgundy', 'ruby', 'champagne', 'graphite'] },
  { weight: 9, boxColor: 0xc19a6c, ribbonStyle: 'twine', ribbonColor: RIBBON.twine, palettes: ['kraft', 'amber', 'terracotta', 'ivory', 'sage'] },
  { weight: 7, boxColor: 0xc19a6c, ribbonStyle: 'satin', ribbonColor: RIBBON.red, palettes: ['kraft', 'forest', 'ruby', 'ivory'] },
  { weight: 8, boxColor: 0xe9e4da, ribbonStyle: 'satin', ribbonColor: RIBBON.forest, palettes: ['forest', 'olive', 'sage', 'emerald', 'kraft'] },
  { weight: 7, boxColor: 0xe9e4da, ribbonStyle: 'plaid', ribbonColor: RIBBON.forest, palettes: ['forest', 'olive', 'kraft', 'sage'] },
  { weight: 7, boxColor: 0x9e2a2f, ribbonStyle: 'twine', ribbonColor: RIBBON.twine, palettes: ['kraft', 'forest', 'ivory', 'ruby'] },
  { weight: 6, boxColor: 0x9e2a2f, ribbonStyle: 'satin', ribbonColor: RIBBON.ivory, palettes: ['ruby', 'burgundy', 'ivory', 'kraft'] },
  { weight: 7, boxColor: 0x9e2a2f, ribbonStyle: 'plaid', ribbonColor: RIBBON.red, palettes: ['ruby', 'kraft', 'forest', 'ivory'] },
  { weight: 7, boxColor: 0xd8c3a4, ribbonStyle: 'satin', ribbonColor: RIBBON.burgundy, palettes: ['burgundy', 'champagne', 'dustyRose', 'ivory'] },
  { weight: 7, boxColor: 0x202226, ribbonStyle: 'satin', ribbonColor: RIBBON.red, palettes: ['graphite', 'ruby', 'burgundy', 'midnight'] },
  { weight: 7, boxColor: 0xf1ede4, ribbonStyle: 'foil', ribbonColor: RIBBON.gold, palettes: ['champagne', 'ivory', 'olive', 'dustyRose'] },
  { weight: 7, boxColor: 0x8fa2b5, ribbonStyle: 'satin', ribbonColor: RIBBON.ivory, palettes: ['dustyBlue', 'sapphire', 'midnight', 'ivory'] },
  { weight: 7, boxColor: 0x5f6470, ribbonStyle: 'satin', ribbonColor: RIBBON.burgundy, palettes: ['slate', 'burgundy', 'plum', 'graphite'] },
  { weight: 7, boxColor: 0xf1ede4, ribbonStyle: 'striped', ribbonColor: RIBBON.red, ribbonAccent: RIBBON.ivory, palettes: ['ruby', 'ivory', 'kraft', 'graphite'] },
  { weight: 6, boxColor: 0x1f2225, ribbonStyle: 'striped', ribbonColor: RIBBON.gold, ribbonAccent: RIBBON.black, palettes: ['graphite', 'midnight', 'champagne', 'burgundy'] },
  { weight: 6, boxColor: 0x1e4a37, ribbonStyle: 'striped', ribbonColor: RIBBON.forest, ribbonAccent: RIBBON.ivory, palettes: ['forest', 'emerald', 'olive', 'champagne'] },
  { weight: 6, boxColor: 0xc19a6c, ribbonStyle: 'striped', ribbonColor: RIBBON.red, ribbonAccent: RIBBON.ivory, palettes: ['kraft', 'ruby', 'forest', 'ivory'] },
  { weight: 6, boxColor: 0x2b2e33, ribbonStyle: 'striped', ribbonColor: RIBBON.gold, ribbonAccent: RIBBON.ivory, palettes: ['graphite', 'slate', 'midnight', 'champagne'] },
];

const KRAFT_PALETTE = PALETTES.find((entry) => entry.name === 'kraft') ?? PALETTES[0];

function pickGiftTheme(rng: Rng): GiftTheme {
  return pickWeighted(
    GIFT_THEMES.map((theme): [GiftTheme, number] => [theme, theme.weight]),
    rng,
  );
}

export function randomBoxColor(): number {
  return pickFrom(GIFT_THEMES, Math.random).boxColor;
}

function pickThemePalette(theme: GiftTheme, rng: Rng, excludeName?: string): Palette {
  const themed = PALETTES.filter((entry) => (
    theme.palettes.includes(entry.name) && entry.name !== excludeName
  ));
  if (themed.length > 0) return pickFrom(themed, rng);
  const fallback = PALETTES.filter((entry) => entry.name !== excludeName);
  return pickFrom(fallback.length > 0 ? fallback : PALETTES, rng);
}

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
  ['satin', 0.25],
  ['mattePaper', 0.24],
  ['mirrorFoil', 0.17],
  ['glitter', 0.12],
  ['kraft', 0.22],
];

const PATTERN_WEIGHTS: Array<[WrapperPattern, number]> = [
  ['plain', 0.16],
  ['stripes', 0.18],
  ['dots', 0.1],
  ['snowflakes', 0.14],
  ['plaid', 0.12],
  ['chevron', 0.08],
  ['stars', 0.1],
  ['hearts', 0.08],
  ['gingham', 0.04],
];

function pickItem(rng: Rng, onlyFigures = false): ItemDef {
  // Roughly a third each: semi-mirror meme ornament, 2D acrylic figure from
  // the character pool, or a framed meme picture. Other 3D models stay
  // available for custom gifts but are no longer spawned randomly.
  if (onlyFigures) return ITEMS.figure;
  const roll = rng();
  if (roll < 0.34) return ITEMS.ornament;
  if (roll < 0.67) return ITEMS.figure;
  return ITEMS.painting;
}

export interface GenerateGiftOptions {
  /** Restrict random gifts to 2D acrylic figures. */
  onlyFigures?: boolean;
}

function makeLayers(count: number, rng: Rng, lowTier: boolean, outerPalette: Palette): WrapperSpec[] {
  const layers: WrapperSpec[] = [];
  let previousPreset: PresetId | null = null;
  let previousPalette: Palette | null = null;
  for (let index = 0; index < count; index += 1) {
    const presetOptions = PRESET_WEIGHTS.filter(([id]) => id !== previousPreset);
    const presetId = pickWeighted(presetOptions, rng);
    let palette: Palette;
    if (presetId === 'kraft') {
      palette = KRAFT_PALETTE;
    } else if (index === 0) {
      palette = outerPalette;
    } else {
      palette = pickFrom(PALETTES.filter((candidate) => candidate.name !== previousPalette?.name), rng);
    }
    const pattern = pickWeighted(PATTERN_WEIGHTS, rng);
    layers.push({ presetId, palette, pins: 'perimeter', lowTier, pattern, patternShift: [rng(), rng()] });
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
  const theme = pickGiftTheme(rng);
  const palette = pickThemePalette(theme, rng, paletteName);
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
    boxColor: theme.boxColor,
    ribbon: true,
    ribbonStyle: theme.ribbonStyle,
    ribbonColor: theme.ribbonColor,
    ribbonAccentColor: theme.ribbonAccent,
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

export function generateGift(
  openedCount: number,
  rng: Rng = Math.random,
  lowTier = false,
  options: GenerateGiftOptions = {},
): GiftSpec {
  const giftNumber = openedCount + 1;
  const theme = pickGiftTheme(rng);
  const palette = pickThemePalette(theme, rng);
  const picked = pickItem(rng, Boolean(options.onlyFigures));
  let item: ItemSpec;
  if (picked.kind === 'ornament') {
    const photoIndex = drawMeme(rng);
    item = {
      kind: 'ornament',
      name: picked.name,
      photos: [photoIndex],
      tint: ornamentTintFor(photoIndex, palette),
    };
  } else if (picked.kind === 'figure') {
    item = {
      kind: 'figure',
      name: picked.name,
      photos: [drawFigure(rng)],
    };
  } else if (picked.kind === 'painting') {
    item = {
      kind: 'painting',
      name: picked.name,
      photos: [drawMeme(rng)],
    };
  } else {
    item = picked;
  }
  const box: BoxSpec = { width: picked.boxWidth, height: picked.boxHeight, depth: picked.boxDepth };
  const boxColor = theme.boxColor;

  if (openedCount === 0) {
    return {
      layers: [{
        presetId: 'mirrorFoil',
        palette,
        pins: 'perimeter',
        lowTier,
        pattern: 'snowflakes',
        patternShift: [rng(), rng()],
      }],
      palette,
      box,
      boxColor,
      item,
      rare: false,
      ribbon: true,
      ribbonStyle: theme.ribbonStyle,
      ribbonColor: theme.ribbonColor,
      ribbonAccentColor: theme.ribbonAccent,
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
    ribbonStyle: theme.ribbonStyle,
    ribbonColor: theme.ribbonColor,
    ribbonAccentColor: theme.ribbonAccent,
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
    ribbonStyle: inner.ribbonStyle,
    ribbonColor: inner.ribbonColor,
    ribbonAccentColor: inner.ribbonAccentColor,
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
