// NH Studio's USB serial (HostSerial, PROTOCOL.md 9) on the `serialport`
// package (N-API prebuilds: no rebuild for Electron). Ports are polled every
// second while someone listens; only those that can be an NHOS board are
// listed: the ESP32-S3's own USB (VID 0x303A, v1.5.F / v2.0.F) and the
// USB-UART chips of v1.0.F / GCU (CH340, CP210x).
//
// `serialport` is loaded lazily: if its binding fails to load on some
// machine, Studio runs as before without wired devices.
import type { NativeSubscription, SerialEvent, SerialPortInfo } from '@nhgw/host';
import type { Logger } from '@nhgw/core';

export const SERIAL_POLL_MS = 1_000;
const BOARD_VENDORS = new Set([0x303a /* Espressif */, 0x1a86 /* WCH CH340 */, 0x10c4 /* Silicon Labs CP210x */]);

type SerialPortModule = typeof import('serialport');
type SerialPortInstance = InstanceType<SerialPortModule['SerialPort']>;

let cached: SerialPortModule | null | undefined;
function loadSerialPort(logger: Logger): SerialPortModule | null {
  if (cached !== undefined) return cached;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    cached = require('serialport') as SerialPortModule;
  } catch (error) {
    logger.warn(`serial: unavailable (${error instanceof Error ? error.message : String(error)})`);
    cached = null;
  }
  return cached;
}

function hex(value: string | undefined): number {
  const n = Number.parseInt(value ?? '', 16);
  return Number.isFinite(n) ? n : 0;
}

export class NodeSerial {
  private readonly listeners = new Set<(event: SerialEvent) => void>();
  private ports: SerialPortInfo[] = [];
  private portsKey = '';
  private timer: ReturnType<typeof setInterval> | null = null;
  private polling = false;
  private readonly open = new Map<string, SerialPortInstance>();

  constructor(private readonly logger: Logger) {}

  get available(): boolean {
    return loadSerialPort(this.logger) !== null;
  }

  serialPorts(): SerialPortInfo[] {
    return this.ports;
  }

  async serialOpen(id: string, baud: number): Promise<boolean> {
    const mod = loadSerialPort(this.logger);
    if (!mod) return false;
    if (this.open.has(id)) return true;
    const port = await new Promise<SerialPortInstance | null>((resolve) => {
      const p = new mod.SerialPort({ path: id, baudRate: baud, autoOpen: false });
      p.open((error) => {
        if (error) {
          this.logger.warn(`serial: open ${id}: ${error.message}`);
          resolve(null);
        } else resolve(p);
      });
    });
    if (!port) return false;
    this.open.set(id, port);
    port.on('data', (chunk: Buffer) => {
      this.emit({ type: 'data', id, data: chunk.toString('base64') });
    });
    port.on('close', (error: (Error & { disconnected?: boolean }) | null) => {
      if (this.open.get(id) !== port) return;
      this.open.delete(id);
      this.emit({ type: 'closed', id, reason: error ? error.message : '' });
    });
    port.on('error', (error: Error) => this.logger.warn(`serial: ${id}: ${error.message}`));
    return true;
  }

  serialWrite(id: string, base64: string): void {
    const port = this.open.get(id);
    if (!port) throw new Error('serial_not_open');
    port.write(Buffer.from(base64, 'base64'));
  }

  async serialSetSignals(id: string, signals: { dtr: boolean; rts: boolean }): Promise<void> {
    const port = this.open.get(id);
    if (!port) throw new Error('serial_not_open');
    await new Promise<void>((resolve, reject) =>
      port.set({ dtr: signals.dtr, rts: signals.rts }, (error) => (error ? reject(error) : resolve())),
    );
  }

  async serialSetBaud(id: string, baud: number): Promise<void> {
    const port = this.open.get(id);
    if (!port) throw new Error('serial_not_open');
    await new Promise<void>((resolve, reject) => port.update({ baudRate: baud }, (error) => (error ? reject(error) : resolve())));
  }

  serialClose(id: string): void {
    const port = this.open.get(id);
    if (!port) return;
    this.open.delete(id);
    // Let a final frame (link close) leave first.
    port.drain(() => {
      if (port.isOpen) port.close(() => undefined);
    });
  }

  addSerialListener(listener: (event: SerialEvent) => void): NativeSubscription {
    this.listeners.add(listener);
    this.startPolling();
    return {
      remove: () => {
        this.listeners.delete(listener);
        if (this.listeners.size === 0) this.stopPolling();
      },
    };
  }

  /** Closes every port and stops polling (app quit). */
  dispose(): void {
    this.stopPolling();
    for (const id of [...this.open.keys()]) this.serialClose(id);
  }

  private startPolling(): void {
    if (this.timer !== null || !this.available) return;
    void this.poll();
    this.timer = setInterval(() => void this.poll(), SERIAL_POLL_MS);
  }

  private stopPolling(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
  }

  private async poll(): Promise<void> {
    const mod = loadSerialPort(this.logger);
    if (!mod || this.polling) return;
    this.polling = true;
    try {
      const list = await mod.SerialPort.list();
      const ports: SerialPortInfo[] = [];
      for (const item of list) {
        const vendorId = hex(item.vendorId);
        if (!BOARD_VENDORS.has(vendorId)) continue;
        // macOS lists /dev/tty.*; the call-out device does not wait for carrier.
        const path = process.platform === 'darwin' ? item.path.replace(/^\/dev\/tty\./, '/dev/cu.') : item.path;
        ports.push({ id: path, name: path, vendorId, productId: hex(item.productId) });
      }
      ports.sort((a, b) => a.id.localeCompare(b.id));
      const key = JSON.stringify(ports);
      if (key !== this.portsKey) {
        this.portsKey = key;
        this.ports = ports;
        this.emit({ type: 'ports', ports });
      }
    } catch (error) {
      this.logger.warn(`serial: list: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      this.polling = false;
    }
  }

  private emit(event: SerialEvent): void {
    for (const listener of [...this.listeners]) {
      try {
        listener(event);
      } catch (error) {
        this.logger.warn(`serial listener: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }
}
