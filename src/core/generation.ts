export interface GenerationGuard {
  /**
   * Advances the monotonic generation counter and returns the new token (`>= 1`).
   */
  next(): number;
  /**
   * Returns `true` strictly when `gen` is a valid active token (`>= 1`)
   * matching the latest generation. Fails closed on `0`, negative, NaN, or stale tokens.
   */
  isCurrent(gen: number): boolean;
  /**
   * Advances the counter without returning a token to bind, invalidating all
   * in-flight async operations (including pending cache hits). Returns the new generation.
   */
  invalidate(): number;
  /**
   * Returns the current generation number (`0` before first `next()` or `invalidate()`).
   */
  current(): number;
}

/**
 * Creates a monotonic `gen++` guard for race-safe async flows (including cache-hit
 * fast paths), ensuring stale or superseded promises can never overwrite newer state.
 */
export function createGenerationGuard(): GenerationGuard {
  let activeGeneration = 0;

  return {
    next(): number {
      activeGeneration += 1;
      return activeGeneration;
    },
    isCurrent(gen: number): boolean {
      return Number.isInteger(gen) && gen > 0 && gen === activeGeneration;
    },
    invalidate(): number {
      activeGeneration += 1;
      return activeGeneration;
    },
    current(): number {
      return activeGeneration;
    },
  };
}
