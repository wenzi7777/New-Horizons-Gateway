// Where the USB-power interference sits (PCB investigation, v2.1.F mini).
//
// One sensor's readings over time -> its DC level, its noise (RMS about the
// mean) and an amplitude spectrum (Hann window, radix-2 FFT, zero padded).
// The three suspects show differently:
//   A charge current through the analog ground: a DC shift between USB and
//     battery (compareNoise().dcShift), drifting with the charge phase;
//   B mains common mode from the host: lines at 50/100/150 Hz (or 60/120/180;
//     mainsLines()), aliased when the frame rate is below twice the line;
//   C 3V3 ripple into Vref: the same lines on every sensor, so check several.
// Frames are timestamped by the device; uneven spacing is resampled onto a
// uniform grid at the median interval first.

export type SpectrumBin = { hz: number; amplitude: number };
export type NoiseSpectrum = {
  samples: number;
  sampleRateHz: number;
  mean: number;
  rms: number;
  /** One-sided amplitude spectrum (same unit as the samples), DC excluded. */
  bins: SpectrumBin[];
  /** The strongest bins, strongest first (local maxima only). */
  peaks: SpectrumBin[];
};

/** Uniform samples at `sampleRateHz` from (time ms, value) pairs (linear interpolation at the median interval). */
export function resampleUniform(timesMs: readonly number[], values: readonly number[]): { values: number[]; sampleRateHz: number } {
  const n = Math.min(timesMs.length, values.length);
  if (n < 2) return { values: values.slice(0, n), sampleRateHz: 0 };
  const steps: number[] = [];
  for (let i = 1; i < n; i++) {
    const d = timesMs[i]! - timesMs[i - 1]!;
    if (d > 0) steps.push(d);
  }
  steps.sort((a, b) => a - b);
  const dt = steps.length ? steps[Math.floor(steps.length / 2)]! : 1;
  const out: number[] = [];
  let j = 0;
  for (let t = timesMs[0]!; t <= timesMs[n - 1]!; t += dt) {
    while (j < n - 2 && timesMs[j + 1]! < t) j++;
    const t0 = timesMs[j]!;
    const t1 = timesMs[j + 1]!;
    const f = t1 > t0 ? Math.min(1, Math.max(0, (t - t0) / (t1 - t0))) : 0;
    out.push(values[j]! + (values[j + 1]! - values[j]!) * f);
  }
  return { values: out, sampleRateHz: 1000 / dt };
}

function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j]!, re[i]!];
      [im[i], im[j]] = [im[j]!, im[i]!];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const angle = (-2 * Math.PI) / len;
    const wr = Math.cos(angle);
    const wi = Math.sin(angle);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const ar = re[i + k]!;
        const ai = im[i + k]!;
        const br = re[i + k + len / 2]! * cr - im[i + k + len / 2]! * ci;
        const bi = re[i + k + len / 2]! * ci + im[i + k + len / 2]! * cr;
        re[i + k] = ar + br;
        im[i + k] = ai + bi;
        re[i + k + len / 2] = ar - br;
        im[i + k + len / 2] = ai - bi;
        const next = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = next;
      }
    }
  }
}

/** The noise spectrum of uniform samples. `peakCount` strongest local maxima are listed. */
export function noiseSpectrum(values: readonly number[], sampleRateHz: number, peakCount = 8): NoiseSpectrum {
  const n = values.length;
  const mean = n ? values.reduce((a, b) => a + b, 0) / n : 0;
  const rms = n ? Math.sqrt(values.reduce((a, b) => a + (b - mean) ** 2, 0) / n) : 0;
  if (n < 4 || !(sampleRateHz > 0)) return { samples: n, sampleRateHz, mean, rms, bins: [], peaks: [] };
  let size = 1;
  while (size < n) size <<= 1;
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  let windowSum = 0;
  for (let i = 0; i < n; i++) {
    const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1));
    windowSum += w;
    re[i] = (values[i]! - mean) * w;
  }
  fft(re, im);
  const bins: SpectrumBin[] = [];
  // Amplitude of a sine: 2|X| / sum(w).
  for (let k = 1; k <= size / 2; k++) {
    bins.push({ hz: (k * sampleRateHz) / size, amplitude: (2 * Math.hypot(re[k]!, im[k]!)) / windowSum });
  }
  const peaks = bins
    .filter((b, i) => (i === 0 || b.amplitude >= bins[i - 1]!.amplitude) && (i === bins.length - 1 || b.amplitude > bins[i + 1]!.amplitude))
    .sort((a, b) => b.amplitude - a.amplitude)
    .slice(0, peakCount);
  return { samples: n, sampleRateHz, mean, rms, bins, peaks };
}

/** Where a tone of `hz` lands when sampled at `sampleRateHz` (folded into 0..fs/2). */
export function aliasedHz(hz: number, sampleRateHz: number): number {
  if (!(sampleRateHz > 0)) return hz;
  const folded = ((hz % sampleRateHz) + sampleRateHz) % sampleRateHz;
  return folded > sampleRateHz / 2 ? sampleRateHz - folded : folded;
}

/** The spectrum's amplitude at the mains line and its harmonics (as aliased at this frame rate). */
export function mainsLines(spectrum: NoiseSpectrum, mainsHz: 50 | 60 = 50, harmonics = 3): { hz: number; seenAtHz: number; amplitude: number }[] {
  const out: { hz: number; seenAtHz: number; amplitude: number }[] = [];
  if (spectrum.bins.length === 0) return out;
  const step = spectrum.bins[0]!.hz;
  for (let h = 1; h <= harmonics; h++) {
    const hz = mainsHz * h;
    const seen = aliasedHz(hz, spectrum.sampleRateHz);
    // The strongest bin within one bin of where the line should be.
    let best = 0;
    for (const bin of spectrum.bins) if (Math.abs(bin.hz - seen) <= step * 1.01) best = Math.max(best, bin.amplitude);
    out.push({ hz, seenAtHz: seen, amplitude: best });
  }
  return out;
}

/** USB-powered vs battery (or charging vs not): the DC shift and the change in noise. */
export function compareNoise(reference: NoiseSpectrum, test: NoiseSpectrum): { dcShift: number; rmsRatio: number } {
  return { dcShift: test.mean - reference.mean, rmsRatio: reference.rms > 0 ? test.rms / reference.rms : Number.POSITIVE_INFINITY };
}
