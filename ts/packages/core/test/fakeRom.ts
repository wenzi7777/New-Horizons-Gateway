// A simulated ESP32-S3 ROM loader on the other end of the cable, for the
// flasher tests (core and host).
import { createHash } from 'node:crypto';
import { inflateSync } from 'node:zlib';

import { CHIP_DETECT_MAGIC_REG, ESP32S3_MAGIC, ROM_OP, SlipReader, romChecksum, slipEncode } from '../src/flasher';

export const FLASH_SIZE = 8 * 1024 * 1024;

/** A simulated S3 ROM loader on the other end of the cable. */
export class FakeRom {
  flash = new Uint8Array(FLASH_SIZE).fill(0xff);
  regs = new Map<number, number>([
    [CHIP_DETECT_MAGIC_REG, ESP32S3_MAGIC],
    [0x60007044, 0x33445566],
    [0x60007048, 0x00001122],
    [0x3fcef14c, 1],
  ]);
  inDownload = false;
  /** SYNCs to ignore before answering. */
  ignoreSyncs = 0;
  bauds: number[] = [];
  signals: { dtr: boolean; rts: boolean }[] = [];
  rebooted = false;
  corruptAt: number | null = null;
  private sink: ((d: Uint8Array) => void) | null = null;
  private reader = new SlipReader();
  private defl: { offset: number; blocks: number; chunks: Uint8Array[] } | null = null;

  constructor(magic = ESP32S3_MAGIC) {
    this.regs.set(CHIP_DETECT_MAGIC_REG, magic);
  }

  attach = (sink: (d: Uint8Array) => void) => {
    this.sink = sink;
    return () => {
      this.sink = null;
    };
  };

  transport = {
    write: (data: Uint8Array) => {
      for (const frame of this.reader.push(data)) this.handle(frame);
    },
    setSignals: (s: { dtr: boolean; rts: boolean }) => {
      this.signals.push(s);
      if (s.dtr && !s.rts) this.inDownload = true;
      const prev = this.signals[this.signals.length - 2];
      if (prev?.rts && !s.rts && !s.dtr && this.defl === null && this.flash[0] !== 0xff) this.rebooted = true;
    },
    setBaud: (baud: number) => {
      this.bauds.push(baud);
    },
  };

  private reply(op: number, value = 0, data: Uint8Array = new Uint8Array(0), status = 0, error = 0) {
    const body = new Uint8Array(data.length + 4);
    body.set(data);
    body[data.length] = status;
    body[data.length + 1] = error;
    const pkt = new Uint8Array(8 + body.length);
    const v = new DataView(pkt.buffer);
    pkt[0] = 1;
    pkt[1] = op;
    v.setUint16(2, body.length, true);
    v.setUint32(4, value >>> 0, true);
    pkt.set(body, 8);
    // Some boot noise before the frame, as a real port would show.
    this.sink?.(new TextEncoder().encode('rst:0x1 boot:0x0\r\n'));
    this.sink?.(slipEncode(pkt));
  }

  private handle(frame: Uint8Array) {
    if (!this.inDownload) return;
    const v = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
    const op = frame[1]!;
    const size = v.getUint16(2, true);
    const checksum = v.getUint32(4, true);
    const data = frame.subarray(8, 8 + size);
    const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
    switch (op) {
      case ROM_OP.SYNC:
        if (this.ignoreSyncs > 0) {
          this.ignoreSyncs--;
          return;
        }
        for (let i = 0; i < 8; i++) this.reply(op);
        return;
      case ROM_OP.READ_REG:
        return this.reply(op, this.regs.get(dv.getUint32(0, true)) ?? 0);
      case ROM_OP.WRITE_REG:
        this.regs.set(dv.getUint32(0, true), dv.getUint32(4, true));
        return this.reply(op);
      case ROM_OP.SPI_ATTACH:
      case ROM_OP.SPI_SET_PARAMS:
        return this.reply(op);
      case ROM_OP.CHANGE_BAUDRATE:
        return this.reply(op);
      case ROM_OP.FLASH_DEFL_BEGIN: {
        const blocks = dv.getUint32(4, true);
        const offset = dv.getUint32(12, true);
        if (data.length !== 20) return this.reply(op, 0, undefined, 1, 0x05);
        this.defl = { offset, blocks, chunks: [] };
        return this.reply(op);
      }
      case ROM_OP.FLASH_DEFL_DATA: {
        const len = dv.getUint32(0, true);
        const block = data.subarray(16, 16 + len);
        if (romChecksum(block) !== checksum) return this.reply(op, 0, undefined, 1, 0x07);
        const d = this.defl!;
        d.chunks.push(Uint8Array.from(block));
        if (d.chunks.length === d.blocks) {
          const all = Buffer.concat(d.chunks.map((c) => Buffer.from(c)));
          const out = inflateSync(all);
          this.flash.set(out, d.offset);
          if (this.corruptAt !== null && this.corruptAt >= d.offset && this.corruptAt < d.offset + out.length) {
            this.flash[this.corruptAt] = this.flash[this.corruptAt]! ^ 0xff;
          }
          this.defl = null;
        }
        return this.reply(op);
      }
      case ROM_OP.SPI_FLASH_MD5: {
        const addr = dv.getUint32(0, true);
        const len = dv.getUint32(4, true);
        const hex = createHash('md5').update(this.flash.subarray(addr, addr + len)).digest('hex');
        return this.reply(op, 0, new TextEncoder().encode(hex));
      }
      default:
        return this.reply(op, 0, undefined, 1, 0x05);
    }
  }
}

