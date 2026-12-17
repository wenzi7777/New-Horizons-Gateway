// The blank-board flasher against a simulated ESP32-S3 ROM loader: SLIP,
// command framing, connect/reset, compressed writes, MD5 verification and
// the factory manifest.
import { createHash } from 'node:crypto';
import { deflateSync, inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';

import { FLASH_SIZE, FakeRom } from './fakeRom';

import {
  NVS_OFFSET,
  NVS_SIZE,
  SlipReader,
  md5Hex,
  parseFactoryImage,
  downloadFactoryParts,
  resetKindForPort,
  runFlashJob,
  slipEncode,
  zlibStored,
  type FlashProgress,
} from '../src/flasher';

const instant = () => Promise.resolve();

function randomBytes(n: number, seed: number): Uint8Array {
  const out = new Uint8Array(n);
  let x = seed;
  for (let i = 0; i < n; i++) {
    x = (x * 1103515245 + 12345) >>> 0;
    // Half repetitive so deflate actually shrinks it.
    out[i] = i % 3 === 0 ? (x >>> 24) : 0x20;
  }
  return out;
}

const PARTS = [
  { offset: 0x0, data: randomBytes(21000, 1) },
  { offset: 0x8000, data: randomBytes(3072, 2) },
  { offset: 0xe000, data: new Uint8Array(8192).fill(0xff).fill(0, 0, 32) },
  { offset: 0x10000, data: randomBytes(150_001, 3) },
];

function job(rom: FakeRom, extra: Partial<Parameters<typeof runFlashJob>[0]> = {}) {
  return runFlashJob({
    transport: rom.transport,
    attach: rom.attach,
    reset: 'classic',
    fastBaud: 921600,
    deflate: (d) => deflateSync(d),
    parts: PARTS,
    flashSizeBytes: FLASH_SIZE,
    sleep: instant,
    ...extra,
  });
}

describe('slip', () => {
  it('escapes and reads back, skipping text between frames', () => {
    const payload = Uint8Array.from([1, 0xc0, 2, 0xdb, 3]);
    const enc = slipEncode(payload);
    expect(Array.from(enc)).toEqual([0xc0, 1, 0xdb, 0xdc, 2, 0xdb, 0xdd, 3, 0xc0]);
    const reader = new SlipReader();
    const noise = new TextEncoder().encode('ESP-ROM:esp32s3\r\n');
    const frames = reader.push(Uint8Array.from([...noise, ...enc, ...noise, ...enc]));
    expect(frames.map((f) => Array.from(f))).toEqual([Array.from(payload), Array.from(payload)]);
  });

  it('reads a frame split across reads', () => {
    const enc = slipEncode(Uint8Array.from([9, 0xc0, 8]));
    const reader = new SlipReader();
    expect(reader.push(enc.subarray(0, 3))).toEqual([]);
    expect(reader.push(enc.subarray(3)).map((f) => Array.from(f))).toEqual([[9, 0xc0, 8]]);
  });
});

describe('md5', () => {
  it('matches node crypto', () => {
    for (const n of [0, 1, 55, 56, 63, 64, 65, 1000, 70_000]) {
      const d = randomBytes(n, n + 7);
      expect(md5Hex(d)).toBe(createHash('md5').update(d).digest('hex'));
    }
  });
});

describe('zlibStored', () => {
  it('inflates back with zlib', () => {
    for (const n of [0, 1, 65535, 65536, 200_000]) {
      const d = randomBytes(n, n + 3);
      expect(Buffer.compare(inflateSync(zlibStored(d)), Buffer.from(d))).toBe(0);
    }
  });

  it('flashes with it too', async () => {
    const rom = new FakeRom();
    await job(rom, { deflate: zlibStored });
    expect(Array.from(rom.flash.subarray(0x10000, 0x10000 + PARTS[3]!.data.length))).toEqual(Array.from(PARTS[3]!.data));
  });
});

describe('resetKindForPort', () => {
  it('USB-Serial-JTAG vs USB-UART bridge', () => {
    expect(resetKindForPort(0x303a, 0x1001)).toBe('usb_jtag');
    expect(resetKindForPort(0x10c4, 0xea60)).toBe('classic');
  });
});

describe('runFlashJob', () => {
  it('writes every part, verifies it, and resets into the firmware', async () => {
    const rom = new FakeRom();
    const progress: FlashProgress[] = [];
    const result = await job(rom, { onProgress: (p) => progress.push(p) });
    for (const p of PARTS) {
      expect(Array.from(rom.flash.subarray(p.offset, p.offset + p.data.length))).toEqual(Array.from(p.data));
    }
    expect(result.mac).toBe('11:22:33:44:55:66');
    expect(result.usbJtagConsole).toBe(false);
    expect(rom.bauds).toEqual([921600]);
    expect(rom.rebooted).toBe(true);
    expect(progress[0]!.stage).toBe('connecting');
    expect(progress[progress.length - 1]).toEqual({ stage: 'done', fraction: 1 });
    const fractions = progress.filter((p) => p.stage === 'writing').map((p) => p.fraction);
    expect(fractions).toEqual([...fractions].sort((a, b) => a - b));
    expect(fractions[fractions.length - 1]).toBeCloseTo(1, 6);
  });

  it('retries SYNC until the ROM answers', async () => {
    const rom = new FakeRom();
    rom.ignoreSyncs = 7;
    await job(rom, { timer: (_ms, fn) => (queueMicrotask(fn), () => {}) });
    expect(rom.rebooted).toBe(true);
  });

  it('on USB-Serial-JTAG keeps the baud and turns the watchdogs off', async () => {
    const rom = new FakeRom();
    rom.regs.set(0x3fcef14c, 4);
    const result = await job(rom, { reset: 'usb_jtag' });
    expect(result.usbJtagConsole).toBe(true);
    expect(rom.bauds).toEqual([]);
    expect(rom.regs.get(0x60008000 + 0x98)).toBe(0);
    expect((rom.regs.get(0x60008000 + 0xb4)! >>> 31) & 1).toBe(1);
  });

  it('refuses another chip', async () => {
    const rom = new FakeRom(0x00f01d83);
    await expect(job(rom)).rejects.toMatchObject({ code: 'wrong_chip' });
  });

  it('fails when the chip never syncs', async () => {
    const rom = new FakeRom();
    rom.ignoreSyncs = 1000;
    await expect(job(rom, { timer: (_ms, fn) => (queueMicrotask(fn), () => {}) })).rejects.toMatchObject({
      code: 'no_sync',
    });
  });

  it('catches a bad write by MD5', async () => {
    const rom = new FakeRom();
    rom.corruptAt = 0x10000 + 5000;
    await expect(job(rom)).rejects.toMatchObject({ code: 'verify_failed' });
    expect(rom.rebooted).toBe(false);
  });

  it('wipes NVS on request', async () => {
    const rom = new FakeRom();
    rom.flash.fill(0x42, NVS_OFFSET, NVS_OFFSET + NVS_SIZE);
    await job(rom, { wipeSettings: true });
    expect(rom.flash.subarray(NVS_OFFSET, NVS_OFFSET + NVS_SIZE).every((b) => b === 0xff)).toBe(true);
  });

  it('stops when cancelled', async () => {
    const rom = new FakeRom();
    await expect(job(rom, { cancelled: () => true })).rejects.toMatchObject({ code: 'cancelled' });
  });
});

describe('factory manifest', () => {
  const sha = (d: Uint8Array) => createHash('sha256').update(d).digest('hex');
  const manifest = {
    latest: 'v2.12.0',
    model: 'VD-CTL/R v2.0.F 2026.10',
    firmware: { url: 'x', sha256: 'y', size: 1 },
    factory: {
      chip: 'esp32s3',
      flash: { mode: 'dio', freq: '80m', size: '8MB' },
      parts: PARTS.map((p, i) => ({ offset: p.offset, url: `https://h/p${i}.bin`, sha256: sha(p.data), size: p.data.length })),
    },
  };

  it('parses the factory block', () => {
    const image = parseFactoryImage(manifest)!;
    expect(image.version).toBe('v2.12.0');
    expect(image.flashSizeBytes).toBe(FLASH_SIZE);
    expect(image.parts.map((p) => p.offset)).toEqual([0, 0x8000, 0xe000, 0x10000]);
  });

  it('has none for an OTA-only manifest or a bad one', () => {
    expect(parseFactoryImage({ latest: 'v1', firmware: {} })).toBeNull();
    expect(parseFactoryImage({ factory: { ...manifest.factory, chip: 'esp32' } })).toBeNull();
    const overlap = structuredClone(manifest);
    overlap.factory.parts[1]!.offset = 0x10;
    expect(parseFactoryImage(overlap)).toBeNull();
  });

  it('downloads and checks every part', async () => {
    const image = parseFactoryImage(manifest)!;
    const byUrl = new Map(image.parts.map((p, i) => [p.url, PARTS[i]!.data]));
    const sha256 = async (d: Uint8Array) => sha(d);
    const got = await downloadFactoryParts(image, async (u) => byUrl.get(u)!, sha256);
    expect(got.map((g) => g.length)).toEqual(PARTS.map((p) => p.data.length));
    byUrl.set(image.parts[3]!.url, randomBytes(PARTS[3]!.data.length, 99));
    await expect(downloadFactoryParts(image, async (u) => byUrl.get(u)!, sha256)).rejects.toThrow(/sha256_mismatch/);
  });
});
