export const METRIKA_ID = 115970646;

export type GoalParams = Record<string, string | number | boolean>;

type YmFunction = {
  (id: number, method: string, ...args: unknown[]): void;
  a?: unknown[];
  l?: number;
};

declare global {
  interface Window {
    ym?: YmFunction;
  }
}

/**
 * Sends a JavaScript goal to the shared Yandex Metrika counter.
 * Goal identifiers must match goals configured in the Metrika interface.
 */
export function trackGoal(goal: string, params?: GoalParams): void {
  const ym = typeof window !== 'undefined' ? window.ym : undefined;
  if (typeof ym !== 'function') return;
  try {
    if (params) ym(METRIKA_ID, 'reachGoal', goal, params);
    else ym(METRIKA_ID, 'reachGoal', goal);
  } catch {
    // Analytics must never break the game.
  }
}
