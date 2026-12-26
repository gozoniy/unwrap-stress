import { describe, expect, it } from 'vitest';
import { Solver2D, makeCoverageProbes } from '../src/solver2d.ts';
import { PRESETS } from '../src/presets.ts';
import {
  AUTO_REVEAL_COVERAGE,
  BUTTON_REVEAL_COVERAGE,
  REVEAL_RECT,
  generateGift,
  solverConfigFor,
} from '../src/generator.ts';

const probes = makeCoverageProbes(REVEAL_RECT, 9, 7);

function pullFromCenter(presetId: keyof typeof PRESETS, pins: 'top' | 'corners' | 'sides', steps: number) {
  const solver = new Solver2D({ ...PRESETS[presetId].solver });
  solver.applyPinPattern(pins);
  const grab = solver.nearestGrabNode(0, -0.15, 0.3);
  expect(grab).not.toBeNull();
  solver.grab(grab as number);
  const node = solver.nodes[grab as number];
  const startX = node.x;
  const startY = node.y;
  for (let step = 1; step <= steps; step++) {
    const distance = step * 0.045;
    solver.setGrabTarget(startX, startY - distance);
    solver.step();
  }
  return solver;
}

describe('solver2d', () => {
  it('keeps the sheet stable at rest', () => {
    const solver = new Solver2D({ ...PRESETS.satin.solver });
    solver.applyPinPattern('top');
    for (let i = 0; i < 120; i++) solver.step();
    expect(solver.totalBroken).toBe(0);
    expect(solver.coverage(REVEAL_RECT)).toBe(0);
    expect(solver.nodes.every((node) => Number.isFinite(node.x) && Number.isFinite(node.y))).toBe(true);
  });

  it('does not tear on a small pull', () => {
    const paper = pullFromCenter('mattePaper', 'top', 8);
    const fabric = pullFromCenter('satin', 'top', 8);
    expect(paper.totalBroken).toBe(0);
    expect(fabric.totalBroken).toBe(0);
  });

  it('tears matte paper and exposes the box window on a steady pull', () => {
    const solver = pullFromCenter('mattePaper', 'top', 150);
    expect(solver.totalBroken).toBeGreaterThan(0);
    expect(solver.coverage(REVEAL_RECT)).toBeGreaterThanOrEqual(AUTO_REVEAL_COVERAGE);
    expect(solver.openness(probes)).toBeGreaterThan(BUTTON_REVEAL_COVERAGE);
  });

  it('tears satin fabric and makes visual progress', () => {
    const solver = pullFromCenter('satin', 'top', 120);
    expect(solver.totalBroken).toBeGreaterThan(0);
    const restCoverage = solver.coverage(REVEAL_RECT);
    const visualCoverage = solver.openness(probes);
    expect(Math.max(restCoverage, visualCoverage)).toBeGreaterThanOrEqual(BUTTON_REVEAL_COVERAGE);
  });

  it('never grabs pinned nodes', () => {
    const solver = new Solver2D({ ...PRESETS.satin.solver });
    solver.applyPinPattern('corners');
    expect(solver.grab(0)).toBe(false);
    expect(solver.grab(solver.indexAt(Math.floor(solver.cols / 2), Math.floor(solver.rows / 2)))).toBe(true);
  });

  it('reports coverage monotonically while tearing', () => {
    const solver = new Solver2D({ ...PRESETS.mirrorFoil.solver });
    solver.applyPinPattern('sides');
    const grab = solver.nearestGrabNode(0, -0.15, 0.3);
    expect(grab).not.toBeNull();
    solver.grab(grab as number);
    const node = solver.nodes[grab as number];
    const startX = node.x;
    const startY = node.y;
    let lastCoverage = 0;
    for (let step = 1; step <= 140; step++) {
      solver.setGrabTarget(startX + step * 0.025, startY - step * 0.035);
      solver.step();
      const coverage = solver.coverage(REVEAL_RECT);
      expect(coverage).toBeGreaterThanOrEqual(lastCoverage - 1e-9);
      lastCoverage = coverage;
    }
    expect(lastCoverage).toBeGreaterThan(0);
  });
});

describe('gift generator', () => {
  it('starts with one satin layer', () => {
    const gift = generateGift(0, () => 0.5);
    expect(gift.layers).toHaveLength(1);
    expect(gift.layers[0].presetId).toBe('satin');
    expect(gift.layers[0].pins).toBe('top');
    expect(gift.rare).toBe(false);
  });

  it('adds a rare second layer on the eighth gift', () => {
    const gift = generateGift(7, () => 0.5);
    expect(gift.rare).toBe(true);
    expect(gift.layers).toHaveLength(2);
    expect(gift.layers[0].presetId).not.toBe(gift.layers[1].presetId);
  });

  it('reduces solver grids on the low tier', () => {
    const high = solverConfigFor('mattePaper', false);
    const low = solverConfigFor('mattePaper', true);
    expect(low.cols).toBeLessThan(high.cols);
    expect(low.rows).toBeLessThan(high.rows);
  });
});
