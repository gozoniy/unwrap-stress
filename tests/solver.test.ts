import { describe, expect, it } from 'vitest';
import { Solver2D, makeCoverageProbes } from '../src/solver2d.ts';
import { PRESETS } from '../src/presets.ts';
import {
  BOXES,
  BUTTON_REVEAL_COVERAGE,
  generateGift,
  revealRectFor,
  solverConfigFor,
} from '../src/generator.ts';

function makeSolver(presetId: keyof typeof PRESETS) {
  const box = BOXES.classic;
  const solver = new Solver2D(solverConfigFor(presetId, false, box.width, box.height));
  solver.applyPinPattern('perimeter');
  return solver;
}

function grabNearest(solver: Solver2D, x: number, y: number): boolean {
  let best: number | null = null;
  let bestDistance = Infinity;
  for (let i = 0; i < solver.nodes.length; i++) {
    const node = solver.nodes[i];
    if (!node.active || node.pinned) continue;
    const distance = Math.hypot(node.x - x, node.y - y);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = i;
    }
  }
  if (best === null) return false;
  return solver.grab(best);
}

function gesture(solver: Solver2D, x: number, y: number, dirX: number, dirY: number, steps = 40): void {
  expect(grabNearest(solver, x, y)).toBe(true);
  const node = solver.nodes[solver.grabIndex as number];
  const startX = node.x;
  const startY = node.y;
  const speed = 0.05;
  for (let step = 1; step <= steps; step++) {
    solver.setGrabTarget(startX + dirX * speed * step, startY + dirY * speed * step);
    solver.step();
  }
  solver.release();
}

function threeGestures(solver: Solver2D): void {
  const box = BOXES.classic;
  gesture(solver, 0, 0, 1, 0);
  gesture(solver, -0.25 * box.width, 0.2 * box.height, 0, -1);
  gesture(solver, 0.25 * box.width, -0.2 * box.height, -1, 0);
}

describe('solver2d', () => {
  it('keeps the film stable at rest', () => {
    const solver = makeSolver('satin');
    for (let i = 0; i < 120; i++) solver.step();
    expect(solver.totalBroken).toBe(0);
    expect(solver.coverage(revealRectFor(BOXES.classic.width, BOXES.classic.height))).toBe(0);
    expect(solver.nodes.every((node) => Number.isFinite(node.x) && Number.isFinite(node.y))).toBe(true);
  });

  it('does not tear on a small pull', () => {
    for (const presetId of ['satin', 'mattePaper', 'mirrorFoil'] as const) {
      const solver = makeSolver(presetId);
      expect(grabNearest(solver, 0, 0)).toBe(true);
      const node = solver.nodes[solver.grabIndex as number];
      const startX = node.x;
      const startY = node.y;
      for (let step = 1; step <= 4; step++) {
        solver.setGrabTarget(startX, startY - 0.04 * step);
        solver.step();
      }
      expect(solver.totalBroken).toBe(0);
    }
  });

  it('tears matte paper and grows visible progress over pulls', () => {
    const solver = makeSolver('mattePaper');
    const rect = revealRectFor(BOXES.classic.width, BOXES.classic.height);
    const probes = makeCoverageProbes(rect);
    let previous = 0;
    for (let i = 0; i < 3; i++) {
      const points = [
        [0, 0, 1, 0],
        [-0.25 * BOXES.classic.width, 0.2 * BOXES.classic.height, 0, -1],
        [0.25 * BOXES.classic.width, -0.2 * BOXES.classic.height, -1, 0],
      ][i];
      gesture(solver, points[0], points[1], points[2], points[3]);
      const coverage = Math.max(solver.coverage(rect), solver.openness(probes));
      expect(coverage).toBeGreaterThanOrEqual(previous);
      previous = coverage;
    }
    expect(solver.totalBroken).toBeGreaterThan(0);
    expect(previous).toBeGreaterThanOrEqual(BUTTON_REVEAL_COVERAGE);
  });

  it('tears satin fabric after a pull and exposes part of the front', () => {
    const solver = makeSolver('satin');
    threeGestures(solver);
    const rect = revealRectFor(BOXES.classic.width, BOXES.classic.height);
    const coverage = Math.max(solver.coverage(rect), solver.openness(makeCoverageProbes(rect)));
    expect(solver.totalBroken).toBeGreaterThan(0);
    expect(coverage).toBeGreaterThanOrEqual(BUTTON_REVEAL_COVERAGE);
  });

  it('never grabs pinned perimeter nodes', () => {
    const solver = makeSolver('satin');
    expect(solver.grab(0)).toBe(false);
    expect(solver.grab(solver.indexAt(Math.floor(solver.cols / 2), 0))).toBe(false);
    expect(solver.grab(solver.indexAt(Math.floor(solver.cols / 2), Math.floor(solver.rows / 2)))).toBe(true);
  });
});

describe('gift generator', () => {
  it('starts with one satin layer pinned around the perimeter', () => {
    const gift = generateGift(0, () => 0.5);
    expect(gift.layers).toHaveLength(1);
    expect(gift.layers[0].presetId).toBe('satin');
    expect(gift.layers[0].pins).toBe('perimeter');
    expect(gift.rare).toBe(false);
  });

  it('uses distinct parallelepiped sizes', () => {
    const dimensions = Object.values(BOXES).map((box) => `${box.width}x${box.height}x${box.depth}`);
    expect(new Set(dimensions).size).toBe(3);
  });

  it('adds a rare second layer on the eighth gift', () => {
    const gift = generateGift(7, () => 0.5);
    expect(gift.rare).toBe(true);
    expect(gift.layers).toHaveLength(2);
    expect(gift.layers[0].presetId).not.toBe(gift.layers[1].presetId);
    expect(gift.layers.every((layer) => layer.pins === 'perimeter')).toBe(true);
  });

  it('reduces solver grids on the low tier and keeps box dimensions', () => {
    const high = solverConfigFor('mattePaper', false, BOXES.wide.width, BOXES.wide.height);
    const low = solverConfigFor('mattePaper', true, BOXES.wide.width, BOXES.wide.height);
    expect(low.cols).toBeLessThan(high.cols);
    expect(low.rows).toBeLessThan(high.rows);
    expect(low.width).toBe(BOXES.wide.width);
    expect(low.height).toBe(BOXES.wide.height);
  });
});
