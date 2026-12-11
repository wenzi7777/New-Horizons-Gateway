import { describe, expect, it } from 'vitest';

import { aliasedHz, compareNoise, mainsLines, noiseSpectrum, resampleUniform } from '../src/noiseSpectrum';

describe('noiseSpectrum', () => {
  it('finds a tone, its amplitude and the DC level', () => {
    const fs = 200;
    const values = Array.from({ length: 1024 }, (_, i) => 300 + 2 * Math.sin((2 * Math.PI * 50 * i) / fs));
    const s = noiseSpectrum(values, fs);
    expect(s.mean).toBeCloseTo(300, 1);
    expect(s.rms).toBeCloseTo(2 / Math.SQRT2, 1);
    expect(s.peaks[0]!.hz).toBeCloseTo(50, 0);
    expect(s.peaks[0]!.amplitude).toBeCloseTo(2, 0);
  });

  it('places mains lines where a 60 fps scan aliases them', () => {
    expect(aliasedHz(50, 60)).toBe(10);
    expect(aliasedHz(100, 60)).toBe(20);
    expect(aliasedHz(150, 60)).toBe(30);
    const fs = 60;
    const values = Array.from({ length: 2048 }, (_, i) => Math.sin((2 * Math.PI * 50 * i) / fs));
    const lines = mainsLines(noiseSpectrum(values, fs), 50, 2);
    expect(lines[0]).toMatchObject({ hz: 50, seenAtHz: 10 });
    expect(lines[0]!.amplitude).toBeGreaterThan(0.8);
    expect(lines[1]!.amplitude).toBeLessThan(0.1);
  });

  it('resamples uneven frames and compares two conditions', () => {
    const times = [0, 16, 33, 50, 66, 83, 100];
    const { values, sampleRateHz } = resampleUniform(times, times.map((t) => t));
    expect(sampleRateHz).toBeCloseTo(1000 / 17, 3);
    expect(values[1]).toBeCloseTo(17, 6);
    const battery = noiseSpectrum(Array(64).fill(100), 60);
    const usb = noiseSpectrum(Array.from({ length: 64 }, (_, i) => 103 + (i % 2)), 60);
    const c = compareNoise(battery, usb);
    expect(c.dcShift).toBeCloseTo(3.5, 6);
    expect(c.rmsRatio).toBe(Number.POSITIVE_INFINITY);
  });
});
