import { describe, expect, it } from 'vitest';

import { autoRangeOf, frameMaxOf, initialAutoRange, normalizeRangeChoice, stepAutoRange } from '../src';

// The same cases as the Desktop's frontend/tests/autoRange.test.mjs.
describe('auto colour range', () => {
  it('starts at the minimum span above the unit floor', () => {
    expect(autoRangeOf(initialAutoRange('uS'))).toEqual({ min: 0, max: 200 });
    expect(autoRangeOf(initialAutoRange('mV'))).toEqual({ min: 300, max: 800 });
  });

  it('widens at once with headroom, rounded', () => {
    const s = stepAutoRange(initialAutoRange('uS'), 612, 'uS', 0);
    expect(autoRangeOf(s)).toEqual({ min: 0, max: 750 });
    const big = stepAutoRange(s, 2000, 'uS', 100);
    expect(big.max).toBe(2300);
  });

  it('keeps the minimum span when idle (noise is not pressure)', () => {
    expect(stepAutoRange(initialAutoRange('uS'), 12, 'uS', 0).max).toBe(200);
    expect(stepAutoRange(initialAutoRange('mV'), 340, 'mV', 0).max).toBe(800);
  });

  it('narrows slowly after a release, and only past the hysteresis', () => {
    let s = stepAutoRange(initialAutoRange('uS'), 1000, 'uS', 0);
    expect(s.max).toBe(1200);
    s = stepAutoRange(s, 0, 'uS', 1000);
    expect(s.max).toBe(1200); // peak ~794 -> need ~950: still above 70%
    s = stepAutoRange(s, 0, 'uS', 3000);
    expect(s.max).toBe(600); // peak 500 -> 575 -> 600
    for (let t = 4000; t <= 60_000; t += 1000) s = stepAutoRange(s, 0, 'uS', t);
    expect(s.max).toBe(200);
  });

  it('never passes the ceiling, and starts over on a unit change', () => {
    expect(stepAutoRange(initialAutoRange('mV'), 4980, 'mV', 0).max).toBe(4990);
    const s = stepAutoRange(initialAutoRange('mV'), 3000, 'mV', 0);
    expect(autoRangeOf(stepAutoRange(s, 100, 'uS', 10))).toEqual({ min: 0, max: 200 });
  });

  it('frameMaxOf reads rows or a flat list', () => {
    expect(frameMaxOf([[1, 5], [3, Number.NaN]])).toBe(5);
    expect(frameMaxOf([2, 9, 4])).toBe(9);
    expect(frameMaxOf([])).toBe(null);
    expect(frameMaxOf(null)).toBe(null);
  });

  it('reads a stored choice, "auto" when unreadable', () => {
    expect(normalizeRangeChoice({ min: 0, max: 1500 })).toEqual({ min: 0, max: 1500 });
    expect(normalizeRangeChoice('auto')).toBe('auto');
    expect(normalizeRangeChoice(null)).toBe('auto');
    expect(normalizeRangeChoice({ min: 500, max: 200 })).toBe('auto');
    expect(normalizeRangeChoice({ min: -1, max: 200 })).toBe('auto');
  });
});
