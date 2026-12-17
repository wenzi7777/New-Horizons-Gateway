// The factory image of an NHOS firmware manifest, and the job that puts it
// on a blank board.
//
// A manifest (releases/arduino-<board>-latest.json) may carry, beside the
// OTA `firmware` that old firmware reads:
//
//   "factory": {
//     "chip": "esp32s3",
//     "flash": { "mode": "dio", "freq": "80m", "size": "8MB" },
//     "parts": [ { "offset": 0, "url": "...", "sha256": "...", "size": 1234 }, ... ]
//   }
//
// The parts are the bootloader (0x0), the partition table (0x8000), the OTA
// selector (0xe000, boot_app0) and the app (0x10000).
import type { Sha256 } from '../ports';
import { md5Hex } from './md5';
import { EspRomLoader, RomError, type FlasherTransport, type ResetKind } from './romLoader';

export interface FactoryPart {
  offset: number;
  url: string;
  sha256: string;
  size: number;
}

export interface FactoryImage {
  version: string;
  model: string;
  chip: 'esp32s3';
  flashSizeBytes: number;
  parts: FactoryPart[];
}

/** NVS of the default_8MB partition table: cleared on request ("wipe settings"). */
export const NVS_OFFSET = 0x9000;
export const NVS_SIZE = 0x5000;

function parseFlashSize(text: unknown): number | null {
  if (typeof text !== 'string') return null;
  const m = /^(\d+)\s*MB$/i.exec(text.trim());
  if (!m) return null;
  return Number(m[1]) * 1024 * 1024;
}

/** The factory image of a manifest, or null if it has none (or a malformed one). */
export function parseFactoryImage(manifest: unknown): FactoryImage | null {
  if (!manifest || typeof manifest !== 'object') return null;
  const m = manifest as Record<string, unknown>;
  const factory = m.factory as Record<string, unknown> | undefined;
  if (!factory || typeof factory !== 'object') return null;
  if (factory.chip !== 'esp32s3') return null;
  const flash = (factory.flash ?? {}) as Record<string, unknown>;
  const flashSizeBytes = parseFlashSize(flash.size) ?? 8 * 1024 * 1024;
  if (!Array.isArray(factory.parts) || factory.parts.length === 0) return null;
  const parts: FactoryPart[] = [];
  for (const raw of factory.parts) {
    if (!raw || typeof raw !== 'object') return null;
    const p = raw as Record<string, unknown>;
    const offset = typeof p.offset === 'string' ? Number(p.offset) : p.offset;
    if (typeof offset !== 'number' || !Number.isInteger(offset) || offset < 0) return null;
    if (typeof p.url !== 'string' || !p.url) return null;
    if (typeof p.sha256 !== 'string' || !/^[0-9a-f]{64}$/i.test(p.sha256)) return null;
    if (typeof p.size !== 'number' || !Number.isInteger(p.size) || p.size <= 0) return null;
    if (offset + p.size > flashSizeBytes) return null;
    parts.push({ offset, url: p.url, sha256: p.sha256.toLowerCase(), size: p.size });
  }
  parts.sort((a, b) => a.offset - b.offset);
  for (let i = 1; i < parts.length; i++) {
    if (parts[i - 1]!.offset + parts[i - 1]!.size > parts[i]!.offset) return null;
  }
  return {
    version: typeof m.latest === 'string' ? m.latest : '',
    model: typeof m.model === 'string' ? m.model : '',
    chip: 'esp32s3',
    flashSizeBytes,
    parts,
  };
}

/** Downloads every part and checks its size and sha256. */
export async function downloadFactoryParts(
  image: FactoryImage,
  fetchBytes: (url: string) => Promise<Uint8Array>,
  sha256: Sha256,
): Promise<Uint8Array[]> {
  const out: Uint8Array[] = [];
  for (const part of image.parts) {
    const bytes = await fetchBytes(part.url);
    if (bytes.length !== part.size) throw new Error(`size_mismatch: ${part.url}`);
    if ((await sha256(bytes)).toLowerCase() !== part.sha256) throw new Error(`sha256_mismatch: ${part.url}`);
    out.push(bytes);
  }
  return out;
}

export type FlashStage = 'connecting' | 'preparing' | 'writing' | 'verifying' | 'resetting' | 'done';

export interface FlashProgress {
  stage: FlashStage;
  /** Part being written / verified (index into the parts). */
  part?: number;
  /** 0..1 over all the bytes to write. */
  fraction: number;
}

export interface FlashJobOptions {
  transport: FlasherTransport;
  /** The loader's own byte sink is attached by the job; the host forwards port data to it. */
  attach(onBytes: (data: Uint8Array) => void): () => void;
  reset: ResetKind;
  /** Baud after sync on a USB-UART bridge (skipped on USB-Serial-JTAG). 0 = stay at the open baud. */
  fastBaud?: number;
  /** zlib stream (with header), as Python zlib.compress / pako.deflate. */
  deflate(data: Uint8Array): Uint8Array | Promise<Uint8Array>;
  /** What to write: offset + bytes. */
  parts: { offset: number; data: Uint8Array }[];
  flashSizeBytes: number;
  /** Blank NVS too (a used board's settings, Wi-Fi and calibration go). */
  wipeSettings?: boolean;
  onProgress?(progress: FlashProgress): void;
  cancelled?(): boolean;
  log?(text: string): void;
  sleep?(ms: number): Promise<void>;
  timer?(ms: number, fn: () => void): () => void;
}

export interface FlashResult {
  mac: string;
  usbJtagConsole: boolean;
}

/** Pads to a multiple of 4 with 0xFF, as esptool does before writing. */
export function padImage(data: Uint8Array): Uint8Array {
  if (data.length % 4 === 0) return data;
  const out = new Uint8Array(data.length + (4 - (data.length % 4))).fill(0xff);
  out.set(data);
  return out;
}

/** Puts the parts on the chip: connect, write each compressed, check each by MD5, reset. */
export async function runFlashJob(options: FlashJobOptions): Promise<FlashResult> {
  const progress = options.onProgress ?? (() => {});
  const loader = new EspRomLoader({
    transport: options.transport,
    sleep: options.sleep,
    timer: options.timer,
    log: options.log,
  });
  const detach = options.attach((data) => loader.onBytes(data));
  try {
    const writes = options.parts.map((p) => ({ offset: p.offset, data: padImage(p.data) }));
    if (options.wipeSettings) {
      const clash = writes.some((w) => w.offset < NVS_OFFSET + NVS_SIZE && w.offset + w.data.length > NVS_OFFSET);
      if (!clash) writes.push({ offset: NVS_OFFSET, data: new Uint8Array(NVS_SIZE).fill(0xff) });
      writes.sort((a, b) => a.offset - b.offset);
    }
    for (const w of writes) {
      if (w.offset + w.data.length > options.flashSizeBytes) throw new RomError('image larger than the flash', 'too_big');
    }

    progress({ stage: 'connecting', fraction: 0 });
    await loader.connect(options.reset);
    progress({ stage: 'preparing', fraction: 0 });
    await loader.expectEsp32s3();
    await loader.prepareConsole();
    const mac = await loader.readMac();
    options.log?.(`ESP32-S3 ${mac}${loader.usbJtagConsole ? ' (USB-Serial-JTAG)' : ''}`);
    if (options.fastBaud && !loader.usbJtagConsole) {
      try {
        await loader.changeBaud(options.fastBaud);
      } catch (err) {
        options.log?.(`baud change failed, staying: ${(err as Error).message}`);
      }
    }
    await loader.spiAttach();
    await loader.setFlashSize(options.flashSizeBytes);

    const total = writes.reduce((sum, w) => sum + w.data.length, 0);
    let done = 0;
    for (let i = 0; i < writes.length; i++) {
      const w = writes[i]!;
      const compressed = await options.deflate(w.data);
      await loader.writeDeflated(
        w.offset,
        w.data,
        compressed,
        (sent) => {
          const partDone = (sent / compressed.length) * w.data.length;
          progress({ stage: 'writing', part: i, fraction: (done + partDone) / total });
        },
        options.cancelled,
      );
      done += w.data.length;
    }

    for (let i = 0; i < writes.length; i++) {
      const w = writes[i]!;
      progress({ stage: 'verifying', part: i, fraction: 1 });
      const actual = await loader.flashMd5(w.offset, w.data.length);
      const expected = md5Hex(w.data);
      if (actual !== expected) {
        throw new RomError(`verify failed at 0x${w.offset.toString(16)}: ${actual} != ${expected}`, 'verify_failed');
      }
    }

    progress({ stage: 'resetting', fraction: 1 });
    await loader.hardReset();
    progress({ stage: 'done', fraction: 1 });
    return { mac, usbJtagConsole: loader.usbJtagConsole };
  } finally {
    detach();
  }
}
