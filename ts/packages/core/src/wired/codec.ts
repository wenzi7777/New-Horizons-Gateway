// USB link framing (NewHorizonsOS-OTA spec/PROTOCOL.md 9), the twin of the
// firmware's UsbFrameCodec. spec/fixtures/usb_frames.json pins the two.
//
//   0x00 | COBS( type u8 | body | CRC-16/CCITT-FALSE u16 big-endian ) | 0x00
//
// The device's plain-text log shares the port: whatever does not decode as
// a frame is log text.
import { USB_CRC_INIT, USB_CRC_POLY, USB_FRAME_DELIMITER, USB_MAX_BODY } from '../wire';

export function usbCrc16(data: Uint8Array, crc: number = USB_CRC_INIT): number {
  let c = crc;
  for (const byte of data) {
    c ^= byte << 8;
    for (let bit = 0; bit < 8; bit++) {
      c = c & 0x8000 ? ((c << 1) ^ USB_CRC_POLY) & 0xffff : (c << 1) & 0xffff;
    }
  }
  return c;
}

/** One whole frame, both delimiters included. Throws when the body is over USB_MAX_BODY. */
export function encodeUsbFrame(type: number, body: Uint8Array): Uint8Array {
  if (body.length > USB_MAX_BODY) throw new RangeError(`usb frame body ${body.length} > ${USB_MAX_BODY}`);
  const raw = new Uint8Array(body.length + 3);
  raw[0] = type & 0xff;
  raw.set(body, 1);
  const crc = usbCrc16(raw.subarray(0, body.length + 1));
  raw[body.length + 1] = crc >> 8;
  raw[body.length + 2] = crc & 0xff;
  const out = new Uint8Array(raw.length + Math.floor(raw.length / 254) + 3);
  let pos = 0;
  out[pos++] = USB_FRAME_DELIMITER;
  let codeAt = pos++;
  let run = 1;
  for (const byte of raw) {
    if (byte === 0) {
      out[codeAt] = run;
      codeAt = pos++;
      run = 1;
      continue;
    }
    out[pos++] = byte;
    if (++run === 0xff) {
      out[codeAt] = run;
      codeAt = pos++;
      run = 1;
    }
  }
  out[codeAt] = run;
  out[pos++] = USB_FRAME_DELIMITER;
  return out.slice(0, pos);
}

/** Decodes the bytes between two delimiters; null when they are not a frame. */
export function decodeUsbFrame(encoded: Uint8Array): { type: number; body: Uint8Array } | null {
  if (encoded.length < 2) return null;
  const out = new Uint8Array(encoded.length);
  let n = 0;
  let i = 0;
  while (i < encoded.length) {
    const code = encoded[i++]!;
    if (code === 0) return null;
    const runLen = code - 1;
    if (i + runLen > encoded.length) return null;
    out.set(encoded.subarray(i, i + runLen), n);
    n += runLen;
    i += runLen;
    if (code !== 0xff && i < encoded.length) out[n++] = 0;
  }
  if (n < 3) return null;
  const want = (out[n - 2]! << 8) | out[n - 1]!;
  if (usbCrc16(out.subarray(0, n - 2)) !== want) return null;
  if (n - 3 > USB_MAX_BODY) return null;
  return { type: out[0]!, body: out.slice(1, n - 2) };
}

export interface UsbFrame {
  type: number;
  body: Uint8Array;
}

/** What one push() found: whole frames, and log text (anything that was not a frame). */
export interface UsbReadResult {
  frames: UsbFrame[];
  log: string;
}

function latin1(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return s;
}

/**
 * Splits the byte stream read from the port into frames and log text. A
 * run is only known to be log text once the next delimiter arrives, so a
 * quiet device's last log line waits in the reader; takeIdleLog() hands it
 * over (the host calls it when nothing has arrived for a moment).
 */
export class UsbFrameReader {
  private pending: number[] = [];
  private overflowed = false;
  overflows = 0;
  junkRuns = 0;

  constructor(private readonly maxRun: number = USB_MAX_BODY * 2 + 16) {}

  push(chunk: Uint8Array): UsbReadResult {
    const frames: UsbFrame[] = [];
    let log = '';
    for (const byte of chunk) {
      if (byte !== USB_FRAME_DELIMITER) {
        if (this.pending.length < this.maxRun) this.pending.push(byte);
        else if (!this.overflowed) {
          this.overflowed = true;
          this.overflows++;
        }
        continue;
      }
      const run = Uint8Array.from(this.pending);
      const overflowed = this.overflowed;
      this.pending = [];
      this.overflowed = false;
      if (run.length === 0) continue;
      const frame = overflowed ? null : decodeUsbFrame(run);
      if (frame) frames.push(frame);
      else {
        this.junkRuns++;
        log += latin1(run);
      }
    }
    return { frames, log };
  }

  /** The waiting run as log text, when it is a finished line; '' otherwise. */
  takeIdleLog(): string {
    const last = this.pending[this.pending.length - 1];
    if (last !== 0x0a) return '';
    const text = latin1(Uint8Array.from(this.pending));
    this.pending = [];
    return text;
  }
}
