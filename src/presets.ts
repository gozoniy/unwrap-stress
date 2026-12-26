import type { SolverConfig } from './solver2d.ts';

export type PresetId = 'satin' | 'mattePaper' | 'mirrorFoil' | 'glitter';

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
  kind: 'satin' | 'paper' | 'foil' | 'glitter';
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
      iterations: 6,
      damping: 0.07,
      grabFollow: 0.42,
      grabMaxStep: 0.085,
      damageStrain: 0.28,
      damageRate: 0.032,
      propagation: 0.26,
      snapStrain: 1.2,
    },
    mapping: {
      bulge: 0.006,
      wrinkleAmp: 0.004,
      wrinkleFreqU: 2.2,
      wrinkleFreqV: 1.8,
      wrinklePhase: 1.9,
      tensionRef: 0.35,
      highlight: 0.3,
      lift: 0.045,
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
  glitter: {
    id: 'glitter',
    base: 'paper',
    solver: {
      ...baseSolver,
      cols: 18,
      rows: 14,
      iterations: 5,
      damping: 0.07,
      grabFollow: 0.42,
      grabMaxStep: 0.085,
      damageStrain: 0.32,
      damageRate: 0.03,
      propagation: 0.24,
      snapStrain: 1.35,
    },
    mapping: {
      bulge: 0.01,
      wrinkleAmp: 0.008,
      wrinkleFreqU: 2.1,
      wrinkleFreqV: 1.7,
      wrinklePhase: 4.1,
      tensionRef: 0.38,
      highlight: 0.35,
      lift: 0.06,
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

export const PRESET_IDS: PresetId[] = ['satin', 'mattePaper', 'mirrorFoil', 'glitter'];

export function applyFilmStrength(config: SolverConfig, strength: number): void {
  const effective = Math.pow(strength, 0.6);
  config.damageStrain *= effective;
  config.snapStrain *= effective;
  const rateScale = Math.sqrt(effective);
  config.damageRate /= rateScale;
  config.propagation /= rateScale;
}
