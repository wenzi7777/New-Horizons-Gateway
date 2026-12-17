// "Install NHOS" for NH Studio and NH Pocket: puts the factory image of a
// board's firmware manifest on a blank (or broken) board over USB, through
// the ESP32-S3's ROM loader (@nhgw/core flasher).
//
// A blank chip cannot say which board it sits on, so the user picks the
// board; the controller downloads that board's manifest and parts (sha256
// checked, kept on disk so a phone in the lab can flash again offline),
// takes the serial ports from the wired connection for the duration, and
// runs the job. The board then boots NHOS and, with the wired connection
// on, shows up as the wired device.
import {
  base64ToBytes,
  bytesToBase64,
  parseFactoryImage,
  resetKindForPort,
  runFlashJob,
  zlibStored,
  type FactoryImage,
  type FlashStage,
  type Http,
  type Logger,
} from '@nhgw/core';

import type { HostFiles, HostNative, NativeSubscription, SerialEvent, SerialPortInfo } from './nativeApi';
import { sha256Hex } from './sync/sha256';

export type FlashBoardKey = 'v10f' | 'v15f' | 'v20f' | 'gcu-v21-lts' | 'gcu-v22c-lts' | 'gcu-v23d-lts';

/** How the board gets into download mode while flashing (what the UI tells the user). */
export type FlashDownloadHint =
  /** USB-UART bridge with the reset circuit: nothing to press. */
  | 'auto'
  /** v1.0.F: the Action button (IO46, a strapping pin) held for the whole flash. */
  | 'hold_action'
  /** The S3's own USB: usually automatic; if not, hold BOOT, press RST. */
  | 'auto_or_boot_rst';

export interface FlashBoard {
  key: FlashBoardKey;
  name: string;
  /** Manifest prefix in NewHorizonsOS-OTA/releases. */
  track: string;
  hint: FlashDownloadHint;
}

export const FLASH_BOARDS: readonly FlashBoard[] = [
  { key: 'v20f', name: 'TIA-CTL v2.0.F', track: 'arduino-v20f', hint: 'auto_or_boot_rst' },
  { key: 'v15f', name: 'TIA-CTL v1.5.F', track: 'arduino-v15f', hint: 'auto_or_boot_rst' },
  { key: 'v10f', name: 'TIA-CTL v1.0.F', track: 'arduino-v10f', hint: 'hold_action' },
  { key: 'gcu-v23d-lts', name: 'GCU v2.3D LTS', track: 'arduino-gcu-v23d-lts', hint: 'auto' },
  { key: 'gcu-v22c-lts', name: 'GCU v2.2C LTS', track: 'arduino-gcu-v22c-lts', hint: 'auto' },
  { key: 'gcu-v21-lts', name: 'GCU v2.1 LTS', track: 'arduino-gcu-v21-lts', hint: 'auto' },
];

export const FIRMWARE_RELEASES_URL = 'https://raw.githubusercontent.com/wenzi7777/New-Horizons-OS/main/releases';
const ALLOWED_HOST = 'raw.githubusercontent.com';

export type FlashChannel = 'stable' | 'beta';

export function flashManifestUrl(board: FlashBoard, channel: FlashChannel, base = FIRMWARE_RELEASES_URL): string {
  return `${base}/${board.track}-${channel === 'beta' ? 'beta' : 'latest'}.json`;
}

export type FlasherPhase = 'idle' | 'downloading' | FlashStage | 'error' | 'cancelled';

export interface FlasherPort {
  id: string;
  name: string;
  /** The S3's own USB (v1.5.F / v2.0.F) or a USB-UART bridge (v1.0.F / GCU). */
  usb: 'usb_jtag' | 'uart';
}

export interface FlasherView {
  /** The platform can open serial ports at all. */
  supported: boolean;
  /** It can also drive DTR/RTS (automatic download mode); without, the user holds BOOT and presses RST. */
  canReset: boolean;
  ports: FlasherPort[];
  phase: FlasherPhase;
  /** Running: between downloading and resetting. */
  busy: boolean;
  board: FlashBoardKey | '';
  portId: string;
  channel: FlashChannel;
  /** The firmware version being (or last) installed. */
  version: string;
  /** 0..1 within the phase (downloading: bytes; writing/verifying: all parts). */
  fraction: number;
  /** The chip's MAC once connected. */
  mac: string;
  /** Plain code: no_sync, wrong_chip, verify_failed, no_factory_image, download_failed, port_closed, open_failed, … */
  error: string;
  /** Detail for the log / a tooltip. */
  errorDetail: string;
  /** Versions on disk per board and channel ("v20f:stable" -> "v2.12.0"). */
  cached: Record<string, string>;
  log: string[];
}

export interface FlashRequest {
  portId: string;
  board: FlashBoardKey;
  channel?: FlashChannel;
  /** Blank NVS too: a used board's Wi-Fi, settings and calibration go. */
  wipeSettings?: boolean;
  /** Don't toggle DTR/RTS: the user already put the board in download mode. */
  manualDownload?: boolean;
}

export interface FlasherOptions {
  native: HostNative;
  http: Http;
  logger: Logger;
  changed: () => void;
  /** Takes the serial ports from the wired connection, and gives them back. */
  suspendWired: () => void;
  resumeWired: () => void;
  /** A real zlib deflate if the platform has one (Studio: Node's zlib); default stored blocks. */
  deflate?: (data: Uint8Array) => Uint8Array | Promise<Uint8Array>;
  /** Where downloaded images are kept (default: the native's files). */
  files?: HostFiles;
  releasesUrl?: string;
  sleep?: (ms: number) => Promise<void>;
  /** Reply timeouts (tests). */
  timer?: (ms: number, fn: () => void) => () => void;
}

const ROM_BAUD = 115200;
const FAST_BAUD = 921600;
const MANIFEST_TIMEOUT_MS = 15_000;
const PART_TIMEOUT_MS = 120_000;
const LOG_LINES = 200;
export const FLASHER_CACHE_DIR = 'flasher';

interface CachedImage {
  manifest: unknown;
  parts: string[];
}

function errorCode(error: unknown): { code: string; detail: string } {
  const detail = error instanceof Error ? error.message : String(error);
  const code = (error as { code?: unknown } | null)?.code;
  if (typeof code === 'string' && code) return { code, detail };
  return { code: 'failed', detail };
}

export class FlasherController {
  private phase: FlasherPhase = 'idle';
  private board: FlashBoardKey | '' = '';
  private portId = '';
  private channel: FlashChannel = 'stable';
  private version = '';
  private fraction = 0;
  private mac = '';
  private error = '';
  private errorDetail = '';
  private logLines: string[] = [];
  private ports: SerialPortInfo[] = [];
  private cancelRequested = false;
  private portsSub: NativeSubscription | null = null;
  private watchers = 0;

  constructor(private readonly options: FlasherOptions) {}

  get supported(): boolean {
    const n = this.options.native;
    return typeof n.serialOpen === 'function' && typeof n.serialWrite === 'function' && typeof n.addSerialListener === 'function';
  }

  get busy(): boolean {
    return !['idle', 'done', 'error', 'cancelled'].includes(this.phase);
  }

  /** Keeps the port list current while a flasher screen is open. */
  watch(): () => void {
    if (!this.supported) return () => undefined;
    if (this.watchers++ === 0) {
      try {
        this.ports = this.options.native.serialPorts?.() ?? [];
      } catch {
        this.ports = [];
      }
      this.portsSub = this.options.native.addSerialListener!((event) => {
        if (event.type === 'ports') {
          this.ports = event.ports;
          this.options.changed();
        }
      });
    }
    let done = false;
    return () => {
      if (done) return;
      done = true;
      if (--this.watchers === 0) {
        this.portsSub?.remove();
        this.portsSub = null;
      }
    };
  }

  view(): FlasherView {
    const n = this.options.native;
    return {
      supported: this.supported,
      canReset: typeof n.serialSetSignals === 'function',
      ports: this.ports.map((p) => ({ id: p.id, name: p.name, usb: resetKindForPort(p.vendorId, p.productId) === 'usb_jtag' ? 'usb_jtag' : 'uart' })),
      phase: this.phase,
      busy: this.busy,
      board: this.board,
      portId: this.portId,
      channel: this.channel,
      version: this.version,
      fraction: this.fraction,
      mac: this.mac,
      error: this.error,
      errorDetail: this.errorDetail,
      cached: this.cachedVersions(),
      log: [...this.logLines],
    };
  }

  cancel(): void {
    if (this.busy) {
      this.cancelRequested = true;
      this.append('cancelling…');
    }
  }

  /** Back to idle after a finished / failed run (keeps the board and port picked). */
  reset(): void {
    if (this.busy) return;
    this.phase = 'idle';
    this.fraction = 0;
    this.error = '';
    this.errorDetail = '';
    this.options.changed();
  }

  /** Runs one flash; resolves when it ended (the outcome is in view()). */
  async start(request: FlashRequest): Promise<FlasherView> {
    if (this.busy) throw new Error('flasher_busy');
    if (!this.supported) throw new Error('serial_unavailable');
    const board = FLASH_BOARDS.find((b) => b.key === request.board);
    if (!board) throw new Error('unknown_board');
    const port = this.ports.find((p) => p.id === request.portId) ?? this.options.native.serialPorts?.().find((p) => p.id === request.portId);
    if (!port) throw new Error('unknown_port');

    this.board = board.key;
    this.portId = port.id;
    this.channel = request.channel === 'beta' ? 'beta' : 'stable';
    this.version = '';
    this.mac = '';
    this.error = '';
    this.errorDetail = '';
    this.fraction = 0;
    this.logLines = [];
    this.cancelRequested = false;
    this.setPhase('downloading');
    this.append(`${board.name}, ${this.channel}, ${port.name}`);

    let image: FactoryImage;
    let parts: Uint8Array[];
    try {
      ({ image, parts } = await this.fetchImage(board, this.channel));
    } catch (error) {
      this.fail(error, 'download_failed');
      return this.view();
    }
    this.version = image.version;
    if (this.cancelRequested) return this.finishCancelled();

    const native = this.options.native;
    this.options.suspendWired();
    let opened = false;
    let closedReason = null as string | null;
    let dataSink: ((bytes: Uint8Array) => void) | null = null;
    const sub = native.addSerialListener!((event: SerialEvent) => {
      if (event.type === 'data' && event.id === port.id) {
        try {
          dataSink?.(base64ToBytes(event.data));
        } catch {
          // bad base64: drop
        }
      } else if (event.type === 'closed' && event.id === port.id) {
        closedReason = event.reason || 'closed';
      }
    });
    try {
      // The wired link may still be closing the port: give it a moment.
      await this.sleep(300);
      opened = await native.serialOpen!(port.id, ROM_BAUD);
      if (!opened) throw Object.assign(new Error(`could not open ${port.name}`), { code: 'open_failed' });
      const canReset = typeof native.serialSetSignals === 'function';
      const reset = request.manualDownload || !canReset ? 'none' : resetKindForPort(port.vendorId, port.productId);
      this.append(`reset: ${reset}`);
      const result = await runFlashJob({
        transport: {
          write: (data) => {
            if (closedReason !== null) throw Object.assign(new Error(`port closed: ${closedReason}`), { code: 'port_closed' });
            native.serialWrite!(port.id, bytesToBase64(data));
          },
          setSignals: (signals) => (canReset ? native.serialSetSignals!(port.id, signals) : undefined),
          setBaud: (baud) => {
            if (typeof native.serialSetBaud !== 'function') throw new Error('baud_unsupported');
            return native.serialSetBaud(port.id, baud);
          },
        },
        attach: (onBytes) => {
          dataSink = onBytes;
          return () => {
            dataSink = null;
          };
        },
        reset,
        fastBaud: typeof native.serialSetBaud === 'function' ? FAST_BAUD : 0,
        deflate: this.options.deflate ?? zlibStored,
        parts: image.parts.map((p, i) => ({ offset: p.offset, data: parts[i]! })),
        flashSizeBytes: image.flashSizeBytes,
        wipeSettings: request.wipeSettings === true,
        cancelled: () => this.cancelRequested || closedReason !== null,
        onProgress: (p) => {
          if (p.stage !== this.phase) this.append(p.stage === 'verifying' && p.part !== undefined ? `verifying part ${p.part + 1}` : p.stage);
          this.phase = p.stage;
          this.fraction = p.fraction;
          this.options.changed();
        },
        log: (text) => this.append(text),
        sleep: this.options.sleep,
        timer: this.options.timer,
      });
      this.mac = result.mac;
      this.fraction = 1;
      this.append(`installed ${image.version} on ${result.mac}`);
      this.setPhase('done');
    } catch (error) {
      if (this.cancelRequested && closedReason === null) {
        this.finishCancelled();
      } else if (closedReason !== null) {
        this.fail(Object.assign(new Error(`port closed: ${closedReason}`), { code: 'port_closed' }), 'port_closed');
      } else {
        this.fail(error, 'failed');
      }
    } finally {
      sub.remove();
      if (opened) {
        try {
          native.serialClose?.(port.id);
        } catch {
          // already gone
        }
      }
      this.options.resumeWired();
      this.options.changed();
    }
    return this.view();
  }

  // -- images -------------------------------------------------------------

  private files(): HostFiles {
    return this.options.files ?? this.options.native;
  }

  private cachePath(board: FlashBoard, channel: FlashChannel): string {
    return `${FLASHER_CACHE_DIR}/${board.key}-${channel}.json`;
  }

  private readCache(board: FlashBoard, channel: FlashChannel): { image: FactoryImage; parts: Uint8Array[] } | null {
    try {
      const text = this.files().readText(this.cachePath(board, channel));
      if (!text) return null;
      const cached = JSON.parse(text) as CachedImage;
      const image = parseFactoryImage(cached.manifest);
      if (!image || !Array.isArray(cached.parts) || cached.parts.length !== image.parts.length) return null;
      const parts = cached.parts.map((b64) => base64ToBytes(b64));
      for (let i = 0; i < parts.length; i++) {
        if (parts[i]!.length !== image.parts[i]!.size || sha256Hex(parts[i]!) !== image.parts[i]!.sha256) return null;
      }
      return { image, parts };
    } catch {
      return null;
    }
  }

  private cachedVersions(): Record<string, string> {
    const out: Record<string, string> = {};
    let entries: { name: string }[] = [];
    try {
      entries = this.files().listDir(FLASHER_CACHE_DIR);
    } catch {
      return out;
    }
    for (const entry of entries) {
      const m = /^(.+)-(stable|beta)\.json$/.exec(entry.name);
      if (!m) continue;
      try {
        const cached = JSON.parse(this.files().readText(`${FLASHER_CACHE_DIR}/${entry.name}`) ?? 'null') as CachedImage | null;
        const latest = (cached?.manifest as { latest?: unknown } | undefined)?.latest;
        if (typeof latest === 'string') out[`${m[1]}:${m[2]}`] = latest;
      } catch {
        // unreadable: ignored
      }
    }
    return out;
  }

  /** The newest image from the network, else the one on disk (offline). */
  private async fetchImage(board: FlashBoard, channel: FlashChannel): Promise<{ image: FactoryImage; parts: Uint8Array[] }> {
    const url = flashManifestUrl(board, channel, this.options.releasesUrl);
    let manifest: unknown;
    try {
      manifest = JSON.parse(await this.options.http.getText(url, MANIFEST_TIMEOUT_MS));
    } catch (error) {
      const cached = this.readCache(board, channel);
      if (cached) {
        this.append(`offline: using the saved ${cached.image.version}`);
        return cached;
      }
      throw Object.assign(new Error(`manifest: ${errorCode(error).detail}`), { code: 'download_failed' });
    }
    const image = parseFactoryImage(manifest);
    if (!image) throw Object.assign(new Error(`${url} has no factory image`), { code: 'no_factory_image' });
    for (const part of image.parts) {
      // No URL(): React Native's does not implement `host`.
      if (!this.options.releasesUrl && /^https:\/\/([^/]+)\//.exec(part.url)?.[1] !== ALLOWED_HOST) {
        throw Object.assign(new Error(`part from ${part.url} refused`), { code: 'download_failed' });
      }
    }
    const cached = this.readCache(board, channel);
    if (cached && cached.image.version === image.version && cached.image.parts.every((p, i) => p.sha256 === image.parts[i]?.sha256)) {
      this.append(`using the saved ${image.version}`);
      return cached;
    }
    this.append(`downloading ${image.version}`);
    const total = image.parts.reduce((sum, p) => sum + p.size, 0);
    let done = 0;
    const parts: Uint8Array[] = [];
    for (const part of image.parts) {
      if (this.cancelRequested) throw Object.assign(new Error('cancelled'), { code: 'cancelled' });
      const bytes = await this.options.http.getBytes(part.url, PART_TIMEOUT_MS, (received) => {
        this.fraction = Math.min(1, (done + received) / total);
        this.options.changed();
      });
      if (bytes.length !== part.size || sha256Hex(bytes) !== part.sha256) {
        throw Object.assign(new Error(`${part.url}: size or sha256 mismatch`), { code: 'download_failed' });
      }
      done += part.size;
      parts.push(bytes);
    }
    try {
      const files = this.files();
      files.mkdirp(FLASHER_CACHE_DIR);
      files.writeAtomic(this.cachePath(board, channel), JSON.stringify({ manifest, parts: parts.map((p) => bytesToBase64(p)) } satisfies CachedImage));
    } catch (error) {
      this.options.logger.warn(`flasher: could not keep the image: ${errorCode(error).detail}`);
    }
    return { image, parts };
  }

  // -- state --------------------------------------------------------------

  private sleep(ms: number): Promise<void> {
    return this.options.sleep ? this.options.sleep(ms) : new Promise((resolve) => setTimeout(resolve, ms));
  }

  private setPhase(phase: FlasherPhase): void {
    this.phase = phase;
    this.options.changed();
  }

  private finishCancelled(): FlasherView {
    this.append('cancelled');
    this.setPhase('cancelled');
    return this.view();
  }

  private fail(error: unknown, fallback: string): void {
    const { code, detail } = errorCode(error);
    if (code === 'cancelled') {
      this.finishCancelled();
      return;
    }
    this.error = code === 'failed' ? fallback : code;
    this.errorDetail = detail;
    this.append(`error: ${detail}`);
    this.options.logger.warn(`flasher: ${detail}`);
    this.setPhase('error');
  }

  private append(text: string): void {
    this.logLines.push(text);
    if (this.logLines.length > LOG_LINES) this.logLines.splice(0, this.logLines.length - LOG_LINES);
    this.options.changed();
  }
}
