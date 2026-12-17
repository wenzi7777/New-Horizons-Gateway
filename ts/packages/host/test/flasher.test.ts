// "Install NHOS": the host's FlasherController against a fake native whose
// serial port leads to a simulated ESP32-S3 ROM loader.
import { createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';

import { base64ToBytes, bytesToBase64, type Http } from '@nhgw/core';

import { FakeRom } from '../../core/test/fakeRom';
import { FLASHER_CACHE_DIR, FlasherController, flashManifestUrl, FLASH_BOARDS, type FlasherOptions } from '../src/flasher';
import type { NativeSubscription, SerialEvent, SerialPortInfo } from '../src/nativeApi';
import { FakeNative } from './fakeNative';

const JTAG_PORT: SerialPortInfo = { id: '/dev/cu.usbmodem1101', name: '/dev/cu.usbmodem1101', vendorId: 0x303a, productId: 0x1001 };
const sha = (d: Uint8Array) => createHash('sha256').update(d).digest('hex');

function bytes(n: number, seed: number): Uint8Array {
  const out = new Uint8Array(n);
  let x = seed;
  for (let i = 0; i < n; i++) {
    x = (x * 1103515245 + 12345) >>> 0;
    out[i] = i % 2 ? x >>> 24 : 0;
  }
  return out;
}

const PARTS = [
  { offset: 0x0, data: bytes(19968, 1), name: 'boot.bin' },
  { offset: 0x8000, data: bytes(3072, 2), name: 'parts.bin' },
  { offset: 0xe000, data: bytes(8192, 3), name: 'otadata.bin' },
  { offset: 0x10000, data: bytes(70001, 4), name: 'app.bin' },
];
const BASE = 'https://raw.githubusercontent.com/wenzi7777/New-Horizons-OS/v9.9.9/releases/artifacts';

function manifest(version = 'v9.9.9') {
  return {
    latest: version,
    model: 'VD-CTL/R v2.0.F 2026.10',
    firmware: { url: `${BASE}/app.bin`, sha256: sha(PARTS[3]!.data), size: PARTS[3]!.data.length },
    factory: {
      chip: 'esp32s3',
      flash: { mode: 'dio', freq: '80m', size: '8MB' },
      parts: PARTS.map((p) => ({ offset: p.offset, url: `${BASE}/${p.name}`, sha256: sha(p.data), size: p.data.length })),
    },
  };
}

class FlasherNative extends FakeNative {
  ports: SerialPortInfo[] = [JTAG_PORT];
  open = new Set<string>();
  signals = true;
  rom = new FakeRom();
  private serialListeners: ((event: SerialEvent) => void)[] = [];

  constructor() {
    super();
    this.rom.attach((data) => this.emit({ type: 'data', id: JTAG_PORT.id, data: bytesToBase64(data) }));
  }
  serialPorts() {
    return this.ports;
  }
  async serialOpen(id: string) {
    this.open.add(id);
    return true;
  }
  serialWrite(id: string, base64: string) {
    if (!this.open.has(id)) throw new Error('not open');
    this.rom.transport.write(base64ToBytes(base64));
  }
  serialClose(id: string) {
    this.open.delete(id);
  }
  async serialSetSignals(_id: string, s: { dtr: boolean; rts: boolean }) {
    this.rom.transport.setSignals(s);
  }
  async serialSetBaud(_id: string, baud: number) {
    this.rom.transport.setBaud(baud);
  }
  addSerialListener(listener: (event: SerialEvent) => void): NativeSubscription {
    this.serialListeners.push(listener);
    return { remove: () => (this.serialListeners = this.serialListeners.filter((l) => l !== listener)) };
  }
  emit(event: SerialEvent) {
    for (const l of [...this.serialListeners]) l(event);
  }
}

class FakeHttp implements Http {
  online = true;
  manifests = new Map<string, unknown>();
  blobs = new Map<string, Uint8Array>(PARTS.map((p) => [`${BASE}/${p.name}`, p.data]));
  gets: string[] = [];
  async getText(url: string): Promise<string> {
    if (!this.online) throw new Error('offline');
    const m = this.manifests.get(url);
    if (m === undefined) throw new Error('HTTP 404');
    return JSON.stringify(m);
  }
  async getBytes(url: string): Promise<Uint8Array> {
    if (!this.online) throw new Error('offline');
    this.gets.push(url);
    const b = this.blobs.get(url);
    if (!b) throw new Error('HTTP 404');
    return b;
  }
}

const V20F = FLASH_BOARDS.find((b) => b.key === 'v20f')!;
const logger = { info() {}, warn() {}, error() {}, debug() {} };

function setup(extra: Partial<FlasherOptions> = {}) {
  const native = new FlasherNative();
  const http = new FakeHttp();
  http.manifests.set(flashManifestUrl(V20F, 'stable'), manifest());
  const wired: string[] = [];
  const flasher = new FlasherController({
    native,
    http,
    logger,
    changed: () => undefined,
    suspendWired: () => wired.push('suspend'),
    resumeWired: () => wired.push('resume'),
    deflate: (d) => deflateSync(d),
    sleep: () => Promise.resolve(),
    ...extra,
  });
  const unwatch = flasher.watch();
  return { native, http, wired, flasher, unwatch };
}

describe('FlasherController', () => {
  it('lists the ports and tells the S3 USB from a bridge', () => {
    const { native, flasher } = setup();
    native.ports = [JTAG_PORT, { id: 'COM5', name: 'COM5', vendorId: 0x10c4, productId: 0xea60 }];
    native.emit({ type: 'ports', ports: native.ports });
    const view = flasher.view();
    expect(view.supported).toBe(true);
    expect(view.canReset).toBe(true);
    expect(view.ports.map((p) => p.usb)).toEqual(['usb_jtag', 'uart']);
  });

  it('downloads, flashes, verifies, and gives the port back to the wired connection', async () => {
    const { native, wired, flasher } = setup();
    const view = await flasher.start({ portId: JTAG_PORT.id, board: 'v20f' });
    expect(view.error).toBe('');
    expect(view.phase).toBe('done');
    expect(view.version).toBe('v9.9.9');
    expect(view.mac).toBe('11:22:33:44:55:66');
    for (const p of PARTS) {
      expect(Buffer.compare(Buffer.from(native.rom.flash.subarray(p.offset, p.offset + p.data.length)), Buffer.from(p.data))).toBe(0);
    }
    expect(native.rom.rebooted).toBe(true);
    expect(native.open.size).toBe(0);
    expect(wired).toEqual(['suspend', 'resume']);
    expect(view.cached).toEqual({ 'v20f:stable': 'v9.9.9' });
    expect(native.fileExists(`${FLASHER_CACHE_DIR}/v20f-stable.json`)).toBe(true);
  });

  it('flashes again offline from the saved image, and reuses it online', async () => {
    const { http, flasher } = setup();
    await flasher.start({ portId: JTAG_PORT.id, board: 'v20f' });
    expect(http.gets.length).toBe(4);
    await flasher.start({ portId: JTAG_PORT.id, board: 'v20f' });
    expect(http.gets.length).toBe(4);
    http.online = false;
    const view = await flasher.start({ portId: JTAG_PORT.id, board: 'v20f' });
    expect(view.phase).toBe('done');
    expect(view.log.some((l) => l.includes('offline'))).toBe(true);
  });

  it('works without DTR/RTS when the user puts the board in download mode', async () => {
    const { native, flasher } = setup();
    (native as { serialSetSignals?: unknown }).serialSetSignals = undefined;
    native.rom.inDownload = true;
    const view = await flasher.start({ portId: JTAG_PORT.id, board: 'v20f' });
    expect(view.canReset).toBe(false);
    expect(view.phase).toBe('done');
    expect(native.rom.signals).toEqual([]);
  });

  it('refuses a manifest without a factory image', async () => {
    const { http, flasher, wired } = setup();
    const { factory: _drop, ...ota } = manifest();
    http.manifests.set(flashManifestUrl(V20F, 'stable'), ota);
    const view = await flasher.start({ portId: JTAG_PORT.id, board: 'v20f' });
    expect(view.phase).toBe('error');
    expect(view.error).toBe('no_factory_image');
    expect(wired).toEqual([]);
  });

  it('refuses a part whose sha256 does not match', async () => {
    const { http, flasher } = setup();
    http.blobs.set(`${BASE}/app.bin`, bytes(70001, 99));
    const view = await flasher.start({ portId: JTAG_PORT.id, board: 'v20f' });
    expect(view.error).toBe('download_failed');
  });

  it('refuses parts from another host', async () => {
    const { http, flasher } = setup();
    const m = manifest();
    m.factory.parts[0]!.url = 'https://evil.example/boot.bin';
    http.manifests.set(flashManifestUrl(V20F, 'stable'), m);
    const view = await flasher.start({ portId: JTAG_PORT.id, board: 'v20f' });
    expect(view.error).toBe('download_failed');
  });

  it('reports the wrong chip and still gives the port back', async () => {
    const { native, wired, flasher } = setup();
    native.rom.regs.set(0x40001000, 0x1b31506f);
    const view = await flasher.start({ portId: JTAG_PORT.id, board: 'v20f' });
    expect(view.error).toBe('wrong_chip');
    expect(native.open.size).toBe(0);
    expect(wired).toEqual(['suspend', 'resume']);
  });

  it('fails cleanly when the cable is pulled mid-flash', async () => {
    const { native, flasher } = setup({ timer: (_ms, fn) => (queueMicrotask(fn), () => {}) });
    let writes = 0;
    const write = native.rom.transport.write;
    native.rom.transport.write = (d: Uint8Array) => {
      if (++writes === 40) native.emit({ type: 'closed', id: JTAG_PORT.id, reason: 'unplugged' });
      else write(d);
    };
    const view = await flasher.start({ portId: JTAG_PORT.id, board: 'v20f' });
    expect(view.phase).toBe('error');
    expect(view.error).toBe('port_closed');
  });
});
