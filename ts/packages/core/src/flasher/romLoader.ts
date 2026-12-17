// The ESP32-S3 ROM serial bootloader, enough of it to put NHOS on a blank
// board (the commands esptool sends to the ROM, without its RAM stub; the
// S3 ROM does compressed writes, baud changes and MD5 on its own).
//
// Like the rest of the core it owns no I/O: the host gives a transport
// (write bytes, set DTR/RTS, set baud) and feeds the bytes it reads to
// onBytes(). Unlike the relay runtime it is a sequence of awaited steps,
// not tick-driven: flashing is one job that owns the port until it ends.
//
// Constants and sequences follow esptool (loader.py, reset.py,
// targets/esp32s3.py).
import { SlipReader, slipEncode } from './slip';

export const ROM_OP = {
  FLASH_BEGIN: 0x02,
  FLASH_DATA: 0x03,
  FLASH_END: 0x04,
  SYNC: 0x08,
  WRITE_REG: 0x09,
  READ_REG: 0x0a,
  SPI_SET_PARAMS: 0x0b,
  SPI_ATTACH: 0x0d,
  CHANGE_BAUDRATE: 0x0f,
  FLASH_DEFL_BEGIN: 0x10,
  FLASH_DEFL_DATA: 0x11,
  FLASH_DEFL_END: 0x12,
  SPI_FLASH_MD5: 0x13,
} as const;

/** Data-carrying commands are checksummed: 0xEF XOR every data byte. */
export const ROM_CHECKSUM_MAGIC = 0xef;
/** The ROM loader's flash block (esptool ESP32ROM.FLASH_WRITE_SIZE). */
export const ROM_FLASH_WRITE_SIZE = 0x400;
/** The ROM's replies end in 4 status bytes (status, error, 0, 0). */
const ROM_STATUS_LEN = 4;

/** Read at boot to tell chips apart (esptool CHIP_DETECT_MAGIC_REG_ADDR). */
export const CHIP_DETECT_MAGIC_REG = 0x40001000;
export const ESP32S3_MAGIC = 0x9;

const S3_EFUSE_MAC_REG = 0x60007000 + 0x044;
/** Which console the S3 ROM is on (esptool ESP32S3ROM.UARTDEV_BUF_NO). */
const S3_UARTDEV_BUF_NO = 0x3fcef14c;
const S3_UARTDEV_USB_JTAG_SERIAL = 4;
// The RTC and super watchdogs keep running in download mode over the
// USB-Serial-JTAG console; esptool turns them off before flashing.
const S3_RTC_CNTL = 0x60008000;
const S3_RTC_WDTCONFIG0 = S3_RTC_CNTL + 0x0098;
const S3_RTC_WDTWPROTECT = S3_RTC_CNTL + 0x00b0;
const S3_RTC_WDT_WKEY = 0x50d83aa1;
const S3_RTC_SWD_CONF = S3_RTC_CNTL + 0x00b4;
const S3_RTC_SWD_AUTO_FEED_EN = 0x80000000;
const S3_RTC_SWD_WPROTECT = S3_RTC_CNTL + 0x00b8;
const S3_RTC_SWD_WKEY = 0x8f1d312a;

const DEFAULT_TIMEOUT_MS = 3000;
const SYNC_TIMEOUT_MS = 100;
const MD5_TIMEOUT_PER_MB_MS = 8000;
const ERASE_TIMEOUT_PER_MB_MS = 30000;
const WRITE_TIMEOUT_PER_MB_MS = 40000;

function timeoutPerMb(perMbMs: number, size: number): number {
  return Math.max(DEFAULT_TIMEOUT_MS, Math.ceil((perMbMs * size) / 1e6));
}

/** How the host gets the chip into its download mode. */
export type ResetKind =
  /** DTR/RTS wired to IO0/EN through two transistors (CP2102N boards: v1.0.F, GCU LTS). */
  | 'classic'
  /** The S3's own USB-Serial-JTAG (303A:1001): it decodes DTR/RTS itself (v1.5.F, v2.0.F). */
  | 'usb_jtag'
  /** Nothing: the user holds BOOT and presses RST. */
  | 'none';

export const ESPRESSIF_VID = 0x303a;
export const USB_JTAG_SERIAL_PID = 0x1001;

/** The reset a port needs, from its USB ids. */
export function resetKindForPort(vendorId: number, productId: number): ResetKind {
  if (vendorId === ESPRESSIF_VID && productId === USB_JTAG_SERIAL_PID) return 'usb_jtag';
  return 'classic';
}

export interface FlasherTransport {
  write(data: Uint8Array): Promise<void> | void;
  /** Both lines every time; true = asserted (the pin pulled low on a classic circuit). */
  setSignals(signals: { dtr: boolean; rts: boolean }): Promise<void> | void;
  setBaud(baud: number): Promise<void> | void;
}

export interface RomLoaderOptions {
  transport: FlasherTransport;
  sleep?: (ms: number) => Promise<void>;
  /** setTimeout-style timer, for reply timeouts; returns a cancel function. */
  timer?: (ms: number, fn: () => void) => () => void;
  log?: (text: string) => void;
}

export class RomError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
    this.name = 'RomError';
  }
}

interface RomReply {
  op: number;
  value: number;
  data: Uint8Array;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const defaultTimer = (ms: number, fn: () => void) => {
  const id = setTimeout(fn, ms);
  return () => clearTimeout(id);
};

function u32le(...values: number[]): Uint8Array {
  const out = new Uint8Array(values.length * 4);
  const view = new DataView(out.buffer);
  values.forEach((v, i) => view.setUint32(i * 4, v >>> 0, true));
  return out;
}

function concat(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length + b.length);
  out.set(a);
  out.set(b, a.length);
  return out;
}

export function romChecksum(data: Uint8Array): number {
  let c = ROM_CHECKSUM_MAGIC;
  for (const b of data) c ^= b;
  return c;
}

/** One command packet, before SLIP. */
export function romCommand(op: number, data: Uint8Array, checksum = 0): Uint8Array {
  const out = new Uint8Array(8 + data.length);
  const view = new DataView(out.buffer);
  out[0] = 0x00;
  out[1] = op;
  view.setUint16(2, data.length, true);
  view.setUint32(4, checksum >>> 0, true);
  out.set(data, 8);
  return out;
}

const SYNC_BODY = (() => {
  const b = new Uint8Array(36);
  b.set([0x07, 0x07, 0x12, 0x20]);
  b.fill(0x55, 4);
  return b;
})();

export class EspRomLoader {
  private readonly transport: FlasherTransport;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly timer: (ms: number, fn: () => void) => () => void;
  private readonly log: (text: string) => void;
  private readonly reader = new SlipReader();
  private replies: RomReply[] = [];
  private waiter: (() => void) | null = null;
  private signals = { dtr: false, rts: false };
  /** The ROM console is the S3's USB-Serial-JTAG (known after connect). */
  usbJtagConsole = false;

  constructor(options: RomLoaderOptions) {
    this.transport = options.transport;
    this.sleep = options.sleep ?? defaultSleep;
    this.timer = options.timer ?? defaultTimer;
    this.log = options.log ?? (() => {});
  }

  /** Bytes read from the port. */
  onBytes(data: Uint8Array): void {
    for (const frame of this.reader.push(data)) {
      if (frame.length < 8 || frame[0] !== 0x01) continue;
      const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
      const size = view.getUint16(2, true);
      if (frame.length < 8 + size) continue;
      this.replies.push({ op: frame[1]!, value: view.getUint32(4, true), data: frame.subarray(8, 8 + size) });
    }
    if (this.replies.length > 0 && this.waiter) {
      const w = this.waiter;
      this.waiter = null;
      w();
    }
  }

  private async setSignals(next: { dtr?: boolean; rts?: boolean }): Promise<void> {
    this.signals = { dtr: next.dtr ?? this.signals.dtr, rts: next.rts ?? this.signals.rts };
    await this.transport.setSignals({ ...this.signals });
  }

  /** esptool ClassicReset: EN low, then IO0 low while EN rises, then IO0 high. */
  private async classicReset(): Promise<void> {
    await this.setSignals({ dtr: false, rts: true });
    await this.sleep(100);
    await this.setSignals({ dtr: true, rts: false });
    await this.sleep(50);
    await this.setSignals({ dtr: false });
  }

  /** esptool USBJTAGSerialReset: the sequence the S3's USB-Serial-JTAG maps to "reset into download". */
  private async usbJtagReset(): Promise<void> {
    await this.setSignals({ dtr: false, rts: false });
    await this.sleep(100);
    await this.setSignals({ dtr: true, rts: false });
    await this.sleep(100);
    await this.setSignals({ dtr: false, rts: true });
    await this.sleep(100);
    await this.setSignals({ dtr: false, rts: false });
  }

  private async waitReply(op: number, timeoutMs: number): Promise<RomReply> {
    let timedOut = false;
    const cancel = this.timer(timeoutMs, () => {
      timedOut = true;
      const w = this.waiter;
      this.waiter = null;
      w?.();
    });
    try {
      for (;;) {
        while (this.replies.length > 0) {
          const reply = this.replies.shift()!;
          if (reply.op === op) return reply;
        }
        if (timedOut) throw new RomError(`no reply to 0x${op.toString(16)}`, 'timeout');
        await new Promise<void>((resolve) => {
          this.waiter = resolve;
        });
      }
    } finally {
      cancel();
    }
  }

  /** Sends a command and returns its reply's value and data (status bytes removed); throws on a ROM error. */
  async command(
    op: number,
    data: Uint8Array,
    options: { checksum?: number; timeoutMs?: number } = {},
  ): Promise<{ value: number; data: Uint8Array }> {
    this.replies = [];
    await this.transport.write(slipEncode(romCommand(op, data, options.checksum ?? 0)));
    const reply = await this.waitReply(op, options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    if (reply.data.length < ROM_STATUS_LEN) throw new RomError(`short reply to 0x${op.toString(16)}`, 'bad_reply');
    const status = reply.data[reply.data.length - ROM_STATUS_LEN]!;
    const error = reply.data[reply.data.length - ROM_STATUS_LEN + 1]!;
    if (status !== 0) throw new RomError(`ROM error 0x${error.toString(16)} on 0x${op.toString(16)}`, `rom_0x${error.toString(16)}`);
    return { value: reply.value, data: reply.data.subarray(0, reply.data.length - ROM_STATUS_LEN) };
  }

  async sync(): Promise<boolean> {
    try {
      await this.command(ROM_OP.SYNC, SYNC_BODY, { timeoutMs: SYNC_TIMEOUT_MS });
    } catch {
      return false;
    }
    // The ROM answers one SYNC up to eight times; let the rest arrive and drop them.
    await this.sleep(50);
    this.replies = [];
    return true;
  }

  /**
   * Resets the chip into download mode (unless `reset` is 'none') and syncs.
   * Tries `attempts` resets, each followed by a few SYNCs.
   */
  async connect(reset: ResetKind, attempts = 4): Promise<void> {
    for (let attempt = 0; attempt < attempts; attempt++) {
      if (reset === 'classic') await this.classicReset();
      else if (reset === 'usb_jtag') await this.usbJtagReset();
      await this.sleep(reset === 'none' ? 0 : 200);
      this.reader.reset();
      this.replies = [];
      for (let i = 0; i < 5; i++) {
        if (await this.sync()) {
          this.log(`synced (attempt ${attempt + 1})`);
          return;
        }
      }
      this.log(`no sync (attempt ${attempt + 1})`);
    }
    throw new RomError('the chip did not answer: not in download mode', 'no_sync');
  }

  async readReg(addr: number): Promise<number> {
    return (await this.command(ROM_OP.READ_REG, u32le(addr))).value >>> 0;
  }

  async writeReg(addr: number, value: number): Promise<void> {
    await this.command(ROM_OP.WRITE_REG, u32le(addr, value, 0xffffffff, 0));
  }

  /** Checks the chip is an ESP32-S3; throws otherwise. */
  async expectEsp32s3(): Promise<void> {
    const magic = await this.readReg(CHIP_DETECT_MAGIC_REG);
    if (magic !== ESP32S3_MAGIC) {
      throw new RomError(`not an ESP32-S3 (chip magic 0x${magic.toString(16)})`, 'wrong_chip');
    }
  }

  /** The factory MAC (base MAC, as the device uid is made from). */
  async readMac(): Promise<string> {
    const mac0 = await this.readReg(S3_EFUSE_MAC_REG);
    const mac1 = await this.readReg(S3_EFUSE_MAC_REG + 4);
    const bytes = [(mac1 >> 8) & 0xff, mac1 & 0xff, (mac0 >>> 24) & 0xff, (mac0 >> 16) & 0xff, (mac0 >> 8) & 0xff, mac0 & 0xff];
    return bytes.map((b) => b.toString(16).padStart(2, '0')).join(':');
  }

  /** On the USB-Serial-JTAG console the ROM leaves the watchdogs on; turn them off (esptool disable_watchdogs). */
  async prepareConsole(): Promise<void> {
    this.usbJtagConsole = (await this.readReg(S3_UARTDEV_BUF_NO)) === S3_UARTDEV_USB_JTAG_SERIAL;
    if (!this.usbJtagConsole) return;
    await this.writeReg(S3_RTC_WDTWPROTECT, S3_RTC_WDT_WKEY);
    await this.writeReg(S3_RTC_WDTCONFIG0, 0);
    await this.writeReg(S3_RTC_WDTWPROTECT, 0);
    await this.writeReg(S3_RTC_SWD_WPROTECT, S3_RTC_SWD_WKEY);
    const swd = await this.readReg(S3_RTC_SWD_CONF);
    await this.writeReg(S3_RTC_SWD_CONF, (swd | S3_RTC_SWD_AUTO_FEED_EN) >>> 0);
    await this.writeReg(S3_RTC_SWD_WPROTECT, 0);
  }

  async spiAttach(): Promise<void> {
    await this.command(ROM_OP.SPI_ATTACH, new Uint8Array(8));
  }

  async setFlashSize(totalBytes: number): Promise<void> {
    await this.command(ROM_OP.SPI_SET_PARAMS, u32le(0, totalBytes, 64 * 1024, 4096, 256, 0xffff));
  }

  /** Moves both ends to `baud` (pointless, and skipped by the job, on USB-Serial-JTAG). */
  async changeBaud(baud: number): Promise<void> {
    await this.command(ROM_OP.CHANGE_BAUDRATE, u32le(baud, 0));
    await this.transport.setBaud(baud);
    await this.sleep(50);
    this.reader.reset();
    this.replies = [];
  }

  /**
   * Writes `image` at `offset` from its zlib stream `compressed`.
   * onBlock gets the compressed bytes sent so far.
   */
  async writeDeflated(
    offset: number,
    image: Uint8Array,
    compressed: Uint8Array,
    onBlock?: (sent: number) => void,
    cancelled?: () => boolean,
  ): Promise<void> {
    const blocks = Math.ceil(compressed.length / ROM_FLASH_WRITE_SIZE);
    const eraseBlocks = Math.ceil(image.length / ROM_FLASH_WRITE_SIZE);
    const writeSize = eraseBlocks * ROM_FLASH_WRITE_SIZE;
    await this.command(ROM_OP.FLASH_DEFL_BEGIN, u32le(writeSize, blocks, ROM_FLASH_WRITE_SIZE, offset, 0), {
      timeoutMs: timeoutPerMb(ERASE_TIMEOUT_PER_MB_MS, writeSize),
    });
    const blockTimeout = timeoutPerMb(WRITE_TIMEOUT_PER_MB_MS, ROM_FLASH_WRITE_SIZE * 4);
    for (let seq = 0; seq < blocks; seq++) {
      if (cancelled?.()) throw new RomError('cancelled', 'cancelled');
      const block = compressed.subarray(seq * ROM_FLASH_WRITE_SIZE, (seq + 1) * ROM_FLASH_WRITE_SIZE);
      await this.command(ROM_OP.FLASH_DEFL_DATA, concat(u32le(block.length, seq, 0, 0), block), {
        checksum: romChecksum(block),
        timeoutMs: blockTimeout,
      });
      onBlock?.(Math.min(compressed.length, (seq + 1) * ROM_FLASH_WRITE_SIZE));
    }
  }

  /** The ROM's MD5 of a flash region, lowercase hex. */
  async flashMd5(offset: number, size: number): Promise<string> {
    const reply = await this.command(ROM_OP.SPI_FLASH_MD5, u32le(offset, size, 0, 0), {
      timeoutMs: timeoutPerMb(MD5_TIMEOUT_PER_MB_MS, size),
    });
    // The ROM answers 32 ASCII hex digits (the stub would send 16 raw bytes).
    if (reply.data.length >= 32) {
      let text = '';
      for (const b of reply.data.subarray(0, 32)) text += String.fromCharCode(b);
      return text.toLowerCase();
    }
    let hex = '';
    for (const b of reply.data.subarray(0, 16)) hex += b.toString(16).padStart(2, '0');
    return hex;
  }

  /** Leaves download mode and runs the new firmware (EN pulsed through RTS). */
  async hardReset(): Promise<void> {
    const usb = this.usbJtagConsole;
    await this.setSignals({ dtr: false, rts: true });
    await this.sleep(usb ? 200 : 100);
    await this.setSignals({ rts: false });
    if (usb) await this.sleep(200);
  }
}
