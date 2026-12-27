import type { SolverConfig } from './solver2d.ts';

export type PresetId = 'satin' | 'mattePaper' | 'mirrorFoil' | 'glitter' | 'kraft';

export interface WrapperMapping {
  bulge: number;
  wrinkleAmp: number;
  wrinkleFreqU: number;
  wrinkleFreqV: number;
  wrinklePhase: number;
  tensionRef: number;
  highlight: number;
  lift: number;
}

export interface WrapperLook {
  kind: 'satin' | 'paper' | 'foil' | 'glitter' | 'kraft';
  roughness: number;
  metalness: number;
  sheen: number;
  sheenRoughness: number;
  envMap: boolean;
}

export interface WrapperPreset {
  id: PresetId;
  base: 'paper' | 'fabric';
  solver: SolverConfig;
  mapping: WrapperMapping;
  look: WrapperLook;
}

const baseSolver = {
  cols: 16,
  rows: 12,
  width: 2.05,
  height: 1.55,
  gravity: 2.2,
  iterations: 4,
  damping: 0.08,
  grabFollow: 0.45,
  grabMaxStep: 0.09,
  damageStrain: 0.4,
  damageRate: 0.018,
  propagation: 0.2,
  snapStrain: 1.7,
};

export const PRESETS: Record<PresetId, WrapperPreset> = {
  satin: {
    id: 'satin',
    base: 'fabric',
    solver: { ...baseSolver },
    mapping: {
      bulge: 0.012,
      wrinkleAmp: 0.01,
      wrinkleFreqU: 1.8,
      wrinkleFreqV: 1.5,
      wrinklePhase: 0.7,
      tensionRef: 0.5,
      highlight: 0.4,
      lift: 0.07,
    },
    look: {
      kind: 'satin',
      roughness: 0.38,
      metalness: 0,
      sheen: 1,
      sheenRoughness: 0.35,
      envMap: false,
    },
  },
  mattePaper: {
    id: 'mattePaper',
    base: 'paper',
    solver: {
      ...baseSolver,
      cols: 20,
      rows: 15,
      gravity: 1.5,
      iterations: 9,
      damping: 0.1,
      grabFollow: 0.36,
      grabMaxStep: 0.08,
      damageStrain: 0.055,
      damageRate: 0.24,
      propagation: 0.55,
      snapStrain: 0.42,
    },
    mapping: {
      bulge: 0.004,
      wrinkleAmp: 0.003,
      wrinkleFreqU: 2.2,
      wrinkleFreqV: 1.8,
      wrinklePhase: 1.9,
      tensionRef: 0.28,
      highlight: 0.28,
      lift: 0.035,
    },
    look: {
      kind: 'paper',
      roughness: 0.9,
      metalness: 0,
      sheen: 0,
      sheenRoughness: 0,
      envMap: false,
    },
  },
  mirrorFoil: {
    id: 'mirrorFoil',
    base: 'paper',
    solver: {
      ...baseSolver,
      cols: 20,
      rows: 15,
      iterations: 5,
      damping: 0.07,
      grabFollow: 0.42,
      grabMaxStep: 0.085,
      damageStrain: 0.24,
      damageRate: 0.04,
      propagation: 0.3,
      snapStrain: 1.1,
    },
    mapping: {
      bulge: 0.008,
      wrinkleAmp: 0.007,
      wrinkleFreqU: 2.3,
      wrinkleFreqV: 1.9,
      wrinklePhase: 2.6,
      tensionRef: 0.3,
      highlight: 0.25,
      lift: 0.06,
    },
    look: {
      kind: 'foil',
      roughness: 0.12,
      metalness: 1,
      sheen: 0,
      sheenRoughness: 0,
      envMap: true,
    },
  },
  kraft: {
    id: 'kraft',
    base: 'paper',
    solver: {
      ...baseSolver,
      cols: 20,
      rows: 15,
      gravity: 1.45,
      iterations: 8,
      damping: 0.11,
      grabFollow: 0.35,
      grabMaxStep: 0.075,
      damageStrain: 0.05,
      damageRate: 0.26,
      propagation: 0.58,
      snapStrain: 0.38,
    },
    mapping: {
      bulge: 0.003,
      wrinkleAmp: 0.004,
      wrinkleFreqU: 2.5,
      wrinkleFreqV: 1.9,
      wrinklePhase: 2.4,
      tensionRef: 0.26,
      highlight: 0.2,
      lift: 0.03,
    },
    look: {
      kind: 'kraft',
      roughness: 0.95,
      metalness: 0,
      sheen: 0,
      sheenRoughness: 0,
      envMap: false,
    },
  },
  glitter: {
    id: 'glitter',
    base: 'paper',
    solver: {
      ...baseSolver,
      cols: 18,
      rows: 14,
      gravity: 1.7,
      iterations: 8,
      damping: 0.09,
      grabFollow: 0.38,
      grabMaxStep: 0.082,
      damageStrain: 0.085,
      damageRate: 0.18,
      propagation: 0.45,
      snapStrain: 0.55,
    },
    mapping: {
      bulge: 0.007,
      wrinkleAmp: 0.006,
      wrinkleFreqU: 2.1,
      wrinkleFreqV: 1.7,
      wrinklePhase: 4.1,
      tensionRef: 0.3,
      highlight: 0.34,
      lift: 0.05,
    },
    look: {
      kind: 'glitter',
      roughness: 0.24,
      metalness: 0.55,
      sheen: 1,
      sheenRoughness: 0.3,
      envMap: true,
    },
  },
};

export const PRESET_IDS: PresetId[] = ['satin', 'mattePaper', 'mirrorFoil', 'glitter', 'kraft'];

export function applyFilmStrength(config: SolverConfig, strength: number): void {
  const effective = Math.pow(strength, 0.6);
  config.damageStrain *= effective;
  config.snapStrain *= effective;
  const rateScale = Math.sqrt(effective);
  config.damageRate /= rateScale;
  config.propagation /= rateScale;
}
