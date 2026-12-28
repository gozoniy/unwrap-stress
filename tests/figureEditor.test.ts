import { describe, expect, it } from 'vitest';
import { centerSquareCrop } from '../src/figureEditor.ts';

describe('figure editor helpers', () => {
  it('computes a clamped square crop from any aspect ratio', () => {
    expect(centerSquareCrop(1200, 800)).toEqual({ x: 200, y: 0, width: 800, height: 800 });
    expect(centerSquareCrop(600, 1000)).toEqual({ x: 0, y: 200, width: 600, height: 600 });
    expect(centerSquareCrop(1000, 1000, 2)).toEqual({ x: 250, y: 250, width: 500, height: 500 });
  });

  it('clamps crop offsets inside the source bounds', () => {
    const crop = centerSquareCrop(1000, 1000, 2, 9999, -9999);
    expect(crop.x).toBe(500);
    expect(crop.y).toBe(0);
    expect(crop.width).toBe(500);
  });
});
