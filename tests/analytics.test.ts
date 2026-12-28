import { afterEach, describe, expect, it, vi } from 'vitest';
import { METRIKA_ID, trackGoal } from '../src/analytics.ts';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Yandex Metrika goals', () => {
  it('sends reachGoal to the shared counter without params', () => {
    const ym = vi.fn();
    vi.stubGlobal('window', { ym });

    trackGoal('first_reveal');

    expect(ym).toHaveBeenCalledWith(METRIKA_ID, 'reachGoal', 'first_reveal');
  });

  it('passes goal params for session_gifts', () => {
    const ym = vi.fn();
    vi.stubGlobal('window', { ym });

    trackGoal('session_gifts', { gifts: 4 });

    expect(ym).toHaveBeenCalledWith(METRIKA_ID, 'reachGoal', 'session_gifts', { gifts: 4 });
  });

  it('does nothing when Metrika is unavailable', () => {
    vi.stubGlobal('window', {});

    expect(() => trackGoal('gift_opened')).not.toThrow();
  });
});
