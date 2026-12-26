import type { SolverConfig } from './solver2d.ts';

export type PresetId = 'satin' | 'mattePaper' | 'mirrorFoil';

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
  kind: 'satin' | 'paper' | 'foil';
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
  cols: 14,
  rows: 10,
  width: 2.05,
  height: 1.55,
  iterations: 4,
  damping: 0.08,
  grabFollow: 0.6,
  grabMaxStep: 0.12,
  damageStrain: 0.26,
  damageRate: 0.035,
  propagation: 0.42,
  snapStrain: 1.2,
};

export const PRESETS: Record<PresetId, WrapperPreset> = {
  satin: {
    id: 'satin',
    base: 'fabric',
    solver: { ...baseSolver },
    mapping: {
      bulge: 0.022,
      wrinkleAmp: 0.026,
      wrinkleFreqU: 3.2,
      wrinkleFreqV: 2.4,
      wrinklePhase: 0.7,
      tensionRef: 0.5,
      highlight: 0.4,
      lift: 0.09,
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
      cols: 18,
      rows: 13,
      iterations: 6,
      damping: 0.07,
      grabFollow: 0.55,
      damageStrain: 0.16,
      damageRate: 0.065,
      propagation: 0.55,
      snapStrain: 0.8,
    },
    mapping: {
      bulge: 0.012,
      wrinkleAmp: 0.01,
      wrinkleFreqU: 4.1,
      wrinkleFreqV: 3.1,
      wrinklePhase: 1.9,
      tensionRef: 0.35,
      highlight: 0.3,
      lift: 0.06,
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
      cols: 18,
      rows: 13,
      iterations: 5,
      damping: 0.07,
      grabFollow: 0.55,
      damageStrain: 0.13,
      damageRate: 0.08,
      propagation: 0.6,
      snapStrain: 0.7,
    },
    mapping: {
      bulge: 0.016,
      wrinkleAmp: 0.016,
      wrinkleFreqU: 4.3,
      wrinkleFreqV: 3.3,
      wrinklePhase: 2.6,
      tensionRef: 0.3,
      highlight: 0.25,
      lift: 0.075,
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
};

export const PRESET_IDS: PresetId[] = ['satin', 'mattePaper', 'mirrorFoil'];
