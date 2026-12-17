// SLIP framing of the ESP ROM serial bootloader (esptool's protocol):
//
//   0xC0 | payload with 0xC0 -> 0xDB 0xDC and 0xDB -> 0xDB 0xDD | 0xC0
//
// Whatever the chip prints outside a frame (the ROM's boot banner, a running
// app's log) is skipped by the reader.

export const SLIP_END = 0xc0;
export const SLIP_ESC = 0xdb;
export const SLIP_ESC_END = 0xdc;
export const SLIP_ESC_ESC = 0xdd;

export function slipEncode(payload: Uint8Array): Uint8Array {
  let extra = 0;
  for (const b of payload) if (b === SLIP_END || b === SLIP_ESC) extra++;
  const out = new Uint8Array(payload.length + extra + 2);
  let o = 0;
  out[o++] = SLIP_END;
  for (const b of payload) {
    if (b === SLIP_END) {
      out[o++] = SLIP_ESC;
      out[o++] = SLIP_ESC_END;
    } else if (b === SLIP_ESC) {
      out[o++] = SLIP_ESC;
      out[o++] = SLIP_ESC_ESC;
    } else {
      out[o++] = b;
    }
  }
  out[o++] = SLIP_END;
  return out;
}

/** Turns a byte stream into SLIP payloads; bytes between frames are dropped. */
export class SlipReader {
  private buf: number[] = [];
  private inFrame = false;
  private escaped = false;

  /** Every payload completed by these bytes (empty frames are skipped). */
  push(data: Uint8Array): Uint8Array[] {
    const frames: Uint8Array[] = [];
    for (const b of data) {
      if (!this.inFrame) {
        if (b === SLIP_END) {
          this.inFrame = true;
          this.buf = [];
          this.escaped = false;
        }
        continue;
      }
      if (this.escaped) {
        this.escaped = false;
        if (b === SLIP_ESC_END) this.buf.push(SLIP_END);
        else if (b === SLIP_ESC_ESC) this.buf.push(SLIP_ESC);
        else {
          // Not a valid escape: the frame is garbage, wait for the next one.
          this.inFrame = false;
          this.buf = [];
        }
        continue;
      }
      if (b === SLIP_ESC) {
        this.escaped = true;
      } else if (b === SLIP_END) {
        if (this.buf.length > 0) {
          frames.push(Uint8Array.from(this.buf));
          this.buf = [];
          this.inFrame = false;
        }
        // 0xC0 0xC0: the second one opens the frame; stay in it.
      } else {
        this.buf.push(b);
      }
    }
    return frames;
  }

  reset(): void {
    this.buf = [];
    this.inFrame = false;
    this.escaped = false;
  }
}
