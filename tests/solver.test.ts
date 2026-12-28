import { describe, expect, it } from 'vitest';
import { Solver2D, makeCoverageProbes } from '../src/solver2d.ts';
import { PRESETS, applyFilmStrength } from '../src/presets.ts';
import {
  BUTTON_REVEAL_COVERAGE,
  ITEMS,
  generateGift,
  revealRectFor,
  solverConfigFor,
} from '../src/generator.ts';
import { MEME_COUNT } from '../src/memes.ts';
import { drawMeme, resetMemePool } from '../src/memePool.ts';

const TEST_BOX = { width: 2.05, height: 1.55, depth: 0.95 };

function makeSolver(presetId: keyof typeof PRESETS) {
  const box = TEST_BOX;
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
  const box = TEST_BOX;
  gesture(solver, 0, 0, 1, 0);
  gesture(solver, -0.25 * box.width, 0.2 * box.height, 0, -1);
  gesture(solver, 0.25 * box.width, -0.2 * box.height, -1, 0);
}

describe('solver2d', () => {
  it('keeps the film stable at rest', () => {
    const solver = makeSolver('satin');
    for (let i = 0; i < 120; i++) solver.step();
    expect(solver.totalBroken).toBe(0);
    expect(solver.coverage(revealRectFor(TEST_BOX.width, TEST_BOX.height))).toBe(0);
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
    const rect = revealRectFor(TEST_BOX.width, TEST_BOX.height);
    const probes = makeCoverageProbes(rect);
    let lastCoverage = 0;
    for (let i = 0; i < 3; i++) {
      const points = [
        [0, 0, 1, 0],
        [-0.25 * TEST_BOX.width, 0.2 * TEST_BOX.height, 0, -1],
        [0.25 * TEST_BOX.width, -0.2 * TEST_BOX.height, -1, 0],
      ][i];
      gesture(solver, points[0], points[1], points[2], points[3]);
      const coverage = solver.coverage(rect);
      expect(coverage).toBeGreaterThanOrEqual(lastCoverage);
      lastCoverage = coverage;
    }
    const progress = Math.max(lastCoverage, solver.openness(probes));
    expect(solver.totalBroken).toBeGreaterThan(0);
    expect(progress).toBeGreaterThanOrEqual(BUTTON_REVEAL_COVERAGE);
  });

  it('tears satin fabric after a pull and exposes part of the front', () => {
    const solver = makeSolver('satin');
    threeGestures(solver);
    const rect = revealRectFor(TEST_BOX.width, TEST_BOX.height);
    const coverage = Math.max(solver.coverage(rect), solver.openness(makeCoverageProbes(rect)));
    expect(solver.totalBroken).toBeGreaterThan(0);
    expect(coverage).toBeGreaterThanOrEqual(BUTTON_REVEAL_COVERAGE);
  });

  it('keeps perimeter nodes fixed while the film is torn', () => {
    const solver = makeSolver('mattePaper');
    const pinnedBefore = solver.nodes
      .filter((node) => node.pinned)
      .map((node) => [node.x, node.y] as const);
    expect(pinnedBefore.length).toBeGreaterThan(0);
    threeGestures(solver);
    for (const node of solver.nodes.filter((item) => item.pinned)) {
      expect(pinnedBefore.some(([x, y]) => Math.abs(x - node.x) < 1e-9 && Math.abs(y - node.y) < 1e-9)).toBe(true);
    }
  });

  it('makes the film tougher with a higher strength setting', () => {
    const box = TEST_BOX;
    const weak = new Solver2D(solverConfigFor('mattePaper', false, box.width, box.height));
    const strong = new Solver2D(solverConfigFor('mattePaper', false, box.width, box.height));
    applyFilmStrength(weak.config, 0.5);
    applyFilmStrength(strong.config, 3);
    weak.applyPinPattern('perimeter');
    strong.applyPinPattern('perimeter');

    for (const solver of [weak, strong]) {
      expect(grabNearest(solver, 0, 0)).toBe(true);
      const node = solver.nodes[solver.grabIndex as number];
      const sx = node.x;
      const sy = node.y;
      for (let step = 1; step <= 24; step++) {
        solver.setGrabTarget(sx, sy - 0.05 * step);
        solver.step();
      }
      solver.release();
    }

    expect(weak.totalBroken).toBeGreaterThan(0);
    expect(strong.totalBroken).toBeLessThan(weak.totalBroken);
  });

  it('anchors dangling pieces at the top and lets them sag under gravity', () => {
    const solver = makeSolver('mattePaper');
    threeGestures(solver);
    const dangling = solver.nodes.filter((node) => node.dangling);
    const anchored = solver.nodes.filter((node) => node.anchored);
    expect(dangling.length).toBeGreaterThan(0);
    expect(anchored.length).toBeGreaterThan(0);

    const anchoredSnapshot = anchored.map((node) => [node.x, node.y] as const);
    const freeDangling = dangling.filter((node) => !node.anchored);
    expect(freeDangling.length).toBeGreaterThan(0);
    const rect = revealRectFor(TEST_BOX.width, TEST_BOX.height);
    const beforeY = Math.min(...freeDangling.map((node) => node.y));
    const coverageBefore = solver.coverage(rect);
    for (let i = 0; i < 30; i++) solver.step();
    const afterY = Math.min(...freeDangling.map((node) => node.y));
    const coverageAfter = solver.coverage(rect);

    expect(afterY).toBeLessThan(beforeY);
    for (let i = 0; i < anchored.length; i++) {
      expect(Math.abs(anchored[i].x - anchoredSnapshot[i][0])).toBeLessThan(1e-9);
      expect(Math.abs(anchored[i].y - anchoredSnapshot[i][1])).toBeLessThan(1e-9);
    }
    expect(coverageAfter).toBeGreaterThanOrEqual(coverageBefore);
  });

  it('never grabs pinned perimeter nodes', () => {
    const solver = makeSolver('satin');
    expect(solver.grab(0)).toBe(false);
    expect(solver.grab(solver.indexAt(Math.floor(solver.cols / 2), 0))).toBe(false);
    expect(solver.grab(solver.indexAt(Math.floor(solver.cols / 2), Math.floor(solver.rows / 2)))).toBe(true);
  });

  it('supports two simultaneous grabs with independent pointers', () => {
    const solver = makeSolver('satin');
    const leftNode = solver.nearestGrabNode(-0.4, 0, 0.3);
    const rightNode = solver.nearestGrabNode(0.4, 0, 0.3);
    expect(leftNode).not.toBeNull();
    expect(rightNode).not.toBeNull();
    expect(leftNode).not.toBe(rightNode);
    expect(solver.grab(leftNode as number, 1)).toBe(true);
    expect(solver.grab(rightNode as number, 2)).toBe(true);
    expect(solver.grab(rightNode as number, 3)).toBe(false);
    expect(solver.grabIndices).toEqual([leftNode, rightNode]);

    const leftStart = { x: solver.nodes[leftNode as number].x, y: solver.nodes[leftNode as number].y };
    const rightStart = { x: solver.nodes[rightNode as number].x, y: solver.nodes[rightNode as number].y };
    solver.setGrabTarget(leftStart.x - 0.3, leftStart.y, 1);
    solver.setGrabTarget(rightStart.x + 0.3, rightStart.y, 2);
    for (let i = 0; i < 12; i++) solver.step();
    expect(solver.nodes[leftNode as number].x).toBeLessThan(leftStart.x - 0.03);
    expect(solver.nodes[rightNode as number].x).toBeGreaterThan(rightStart.x + 0.03);

    solver.release(1);
    expect(solver.grabIndices).toEqual([rightNode]);
    solver.release(2);
    expect(solver.grabIndices).toEqual([]);
  });
});

describe('gift generator', () => {
  it('starts with one mirrorfoil layer pinned around the perimeter', () => {
    const gift = generateGift(0, () => 0.5);
    expect(gift.layers).toHaveLength(1);
    expect(gift.layers[0].presetId).toBe('mirrorFoil');
    expect(gift.layers[0].pins).toBe('perimeter');
    expect(gift.rare).toBe(false);
    expect(gift.boxColor).toBeGreaterThanOrEqual(0);
    expect(gift.boxColor).toBeLessThanOrEqual(0xffffff);
    expect(generateGift(0, () => 0.1).boxColor).not.toBe(gift.boxColor);
  });

  it('spawns framed paintings and meme ornaments in the random gift pool', () => {
    const ornament = generateGift(1, () => 0.05);
    expect(ornament.item.kind).toBe('ornament');
    expect(ornament.item.photos).toHaveLength(1);
    expect(ornament.box).toEqual({
      width: ITEMS.ornament.boxWidth,
      height: ITEMS.ornament.boxHeight,
      depth: ITEMS.ornament.boxDepth,
    });
    expect(ornament.box.width).toBe(ornament.box.height);
    expect(ornament.boxless).toBe(false);

    const figure = generateGift(1, () => 0.5);
    expect(figure.item.kind).toBe('figure');
    expect(figure.item.photos).toHaveLength(1);
    expect(figure.box).toEqual({
      width: ITEMS.figure.boxWidth,
      height: ITEMS.figure.boxHeight,
      depth: ITEMS.figure.boxDepth,
    });
    expect(figure.boxless).toBe(false);

    const forcedFigure = generateGift(1, () => 0.99, false, { onlyFigures: true });
    expect(forcedFigure.item.kind).toBe('figure');

    const painting = generateGift(1, () => 0.99);
    expect(painting.item.kind).toBe('painting');
    expect(painting.item.photos).toHaveLength(1);
    expect(painting.box).toEqual({
      width: ITEMS.painting.boxWidth,
      height: ITEMS.painting.boxHeight,
      depth: ITEMS.painting.boxDepth,
    });
  });

  it('mixes kraft paper, noble colours and varied ribbon styles in the random pool', () => {
    let seed = 123456789;
    const rng = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const presets = new Set<string>();
    const patterns = new Set<string>();
    const styles = new Set<string>();
    const ribbonColors = new Set<number>();
    const boxColors = new Set<number>();
    for (let opened = 0; opened < 90; opened += 1) {
      const gift = generateGift(opened, rng);
      boxColors.add(gift.boxColor);
      if (gift.ribbonStyle) styles.add(gift.ribbonStyle);
      if (gift.ribbonColor !== undefined) ribbonColors.add(gift.ribbonColor);
      for (const layer of gift.layers) {
        presets.add(layer.presetId);
        patterns.add(layer.pattern);
      }
    }
    expect(presets.has('kraft')).toBe(true);
    expect(patterns.has('stars')).toBe(true);
    expect(patterns.has('hearts')).toBe(true);
    expect(styles.size).toBeGreaterThanOrEqual(3);
    expect(ribbonColors.size).toBeGreaterThanOrEqual(4);
    expect(boxColors.size).toBeGreaterThanOrEqual(6);
  });

  it('adds a rare second layer on the eighth gift', () => {
    const gift = generateGift(7, () => 0.5);
    expect(gift.rare).toBe(true);
    expect(gift.layers).toHaveLength(2);
    expect(gift.layers[0].presetId).not.toBe(gift.layers[1].presetId);
    expect(gift.layers.every((layer) => layer.pins === 'perimeter')).toBe(true);
  });

  it('reduces solver grids on the low tier and keeps box dimensions', () => {
    const high = solverConfigFor('mattePaper', false, TEST_BOX.width, TEST_BOX.height);
    const low = solverConfigFor('mattePaper', true, TEST_BOX.width, TEST_BOX.height);
    expect(low.cols).toBeLessThan(high.cols);
    expect(low.rows).toBeLessThan(high.rows);
    expect(low.width).toBe(TEST_BOX.width);
    expect(low.height).toBe(TEST_BOX.height);
  });

  it('puts one meme in each frame with no repeats until all twenty are used', () => {
    expect(MEME_COUNT).toBe(20);
    resetMemePool();
    const rng = () => 0.42;
    const drawn = Array.from({ length: MEME_COUNT }, () => drawMeme(rng));
    expect(new Set(drawn).size).toBe(MEME_COUNT);
    expect(drawn.slice().sort((a, b) => a - b)).toEqual(
      Array.from({ length: MEME_COUNT }, (_, index) => index),
    );
    // The refilled pool starts a new cycle without immediately repeating the last meme.
    const next = drawMeme(rng);
    expect(next).toBeGreaterThanOrEqual(0);
    expect(next).toBeLessThan(MEME_COUNT);
    expect(next).not.toBe(drawn[drawn.length - 1]);
  });

  it('wraps a meme picture with one photo and its own box', () => {
    resetMemePool();
    const gift = generateGift(0, () => 0.95);
    const def = ITEMS.painting;
    expect(gift.item.kind).toBe('painting');
    expect(gift.item.name).toBe(def.name);
    expect(gift.item.photos).toHaveLength(1);
    const meme = gift.item.photos?.[0] ?? -1;
    expect(meme).toBeGreaterThanOrEqual(0);
    expect(meme).toBeLessThan(MEME_COUNT);
    expect(gift.box).toEqual({ width: def.boxWidth, height: def.boxHeight, depth: def.boxDepth });
    expect(gift.item).not.toHaveProperty('boxWidth');
  });
});
