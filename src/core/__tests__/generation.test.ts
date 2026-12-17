import { describe, expect, it } from 'vitest';
import { createGenerationGuard } from '../generation.ts';

describe('generation: createGenerationGuard', () => {
  it('starts at 0, increments monotonically on next(), and rejects non-active tokens', () => {
    const guard = createGenerationGuard();
    expect(guard.current()).toBe(0);
    expect(guard.isCurrent(0)).toBe(false);
    expect(guard.isCurrent(-1)).toBe(false);
    expect(guard.isCurrent(Number.NaN)).toBe(false);
    expect(guard.isCurrent(1.5)).toBe(false);

    const g1 = guard.next();
    expect(g1).toBe(1);
    expect(guard.current()).toBe(1);
    expect(guard.isCurrent(g1)).toBe(true);

    const g2 = guard.next();
    expect(g2).toBe(2);
    expect(guard.isCurrent(g1)).toBe(false);
    expect(guard.isCurrent(g2)).toBe(true);
  });

  it('prevents slow stale async requests and cache-hit races from overwriting newer state', async () => {
    const guard = createGenerationGuard();
    let committedState = 'initial';

    const slowFetch = async (token: number, payload: string, delayTicks: number) => {
      for (let i = 0; i < delayTicks; i += 1) {
        await Promise.resolve();
      }
      if (guard.isCurrent(token)) {
        committedState = payload;
      }
    };

    const staleGen = guard.next();
    const slowPromise = slowFetch(staleGen, 'stale-network-result', 5);

    const fastCacheGen = guard.next();
    const cachePromise = slowFetch(fastCacheGen, 'fresh-cache-hit', 1);

    await Promise.all([slowPromise, cachePromise]);
    expect(committedState).toBe('fresh-cache-hit');
    expect(guard.isCurrent(staleGen)).toBe(false);
    expect(guard.isCurrent(fastCacheGen)).toBe(true);
  });

  it('invalidates all in-flight operations monotonically on invalidate()', () => {
    const guard = createGenerationGuard();
    const g1 = guard.next();
    expect(guard.isCurrent(g1)).toBe(true);

    const invalidatedAt = guard.invalidate();
    expect(invalidatedAt).toBe(2);
    expect(guard.isCurrent(g1)).toBe(false);
    expect(guard.isCurrent(invalidatedAt)).toBe(true);

    const g2 = guard.next();
    expect(g2).toBe(3);
    expect(guard.isCurrent(invalidatedAt)).toBe(false);
    expect(guard.isCurrent(g2)).toBe(true);
  });
});
