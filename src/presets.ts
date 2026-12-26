import type { SolverConfig } from './solver2d.ts';

export type PresetId = 'satin' | 'mattePaper' | 'mirrorFoil';

export interface WrapperMapping {
  bulge: number;
  foldDepth: number;
  foldWidth: number;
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

export const SHEET = {
  width: 2.8,
  height: 3.2,
  z: 0.48,
};

const baseSolver = {
  cols: 10,
  rows: 14,
  width: SHEET.width,
  height: SHEET.height,
  iterations: 4,
  damping: 0.08,
  grabFollow: 0.6,
  grabMaxStep: 0.12,
  damageStrain: 0.22,
  damageRate: 0.06,
  propagation: 0.45,
  snapStrain: 1.2,
};

export const PRESETS: Record<PresetId, WrapperPreset> = {
  satin: {
    id: 'satin',
    base: 'fabric',
    solver: { ...baseSolver },
    mapping: {
      bulge: 0.16,
      foldDepth: 0.34,
      foldWidth: 0.07,
      wrinkleAmp: 0.055,
      wrinkleFreqU: 2.3,
      wrinkleFreqV: 2.1,
      wrinklePhase: 0.7,
      tensionRef: 0.5,
      highlight: 0.45,
      lift: 0.22,
    },
    look: {
      kind: 'satin',
      roughness: 0.4,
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
      cols: 14,
      rows: 18,
      iterations: 6,
      damping: 0.07,
      grabFollow: 0.55,
      damageStrain: 0.1,
      damageRate: 0.12,
      propagation: 0.6,
      snapStrain: 0.65,
    },
    mapping: {
      bulge: 0.12,
      foldDepth: 0.42,
      foldWidth: 0.055,
      wrinkleAmp: 0.022,
      wrinkleFreqU: 3.1,
      wrinkleFreqV: 2.7,
      wrinklePhase: 1.9,
      tensionRef: 0.35,
      highlight: 0.35,
      lift: 0.16,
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
      cols: 14,
      rows: 18,
      iterations: 5,
      damping: 0.07,
      grabFollow: 0.55,
      damageStrain: 0.08,
      damageRate: 0.15,
      propagation: 0.65,
      snapStrain: 0.55,
    },
    mapping: {
      bulge: 0.13,
      foldDepth: 0.42,
      foldWidth: 0.055,
      wrinkleAmp: 0.032,
      wrinkleFreqU: 3.4,
      wrinkleFreqV: 2.9,
      wrinklePhase: 2.6,
      tensionRef: 0.3,
      highlight: 0.3,
      lift: 0.18,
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
