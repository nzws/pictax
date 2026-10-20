import { describe, expect, it } from 'vitest';

import { fma } from './fma';

describe('fma', () => {
  it('rounds a * b + c once', () => {
    // 0.1 * 10 is 1 + 2^-54 before rounding; an unfused multiply loses that tail.
    expect(0.1 * 10 - 1).toBe(0);
    expect(fma(0.1, 10, -1)).toBe(2 ** -54);
  });

  it('matches plain arithmetic when no rounding happens', () => {
    expect(fma(1.5, 2, 0.25)).toBe(3.25);
    expect(fma(-2, 3, 1)).toBe(-5);
    expect(fma(0, 3, 1)).toBe(1);
  });
});
