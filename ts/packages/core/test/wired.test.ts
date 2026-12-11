// USB link (NewHorizonsOS-OTA spec/PROTOCOL.md 9): the codec against the
// firmware's fixtures, the WiredLink handshake, and a wired device going
// through the GatewayRuntime like any other.
import { describe, expect, it } from 'vitest';

import { hexToBytes, jsonBytes, utf8Decode } from '../src/bytes';
import {
  UsbFrameReader,
  UsbRoutingSocket,
  WiredLink,
  decodeUsbFrame,
  encodeUsbFrame,
  usbAddress,
  type WiredHello,
  type WiredPhase,
} from '../src/wired';
import {
  USB_LINK_TIMEOUT_MS,
  USB_TYPE_COMMAND,
  USB_TYPE_CONTROL,
  USB_TYPE_HELLO,
  USB_TYPE_LINK,
  USB_TYPE_STREAM,
  USB_TYPE_TIME,
} from '../src/wire';
import { hasFixtures, readFixture } from './fixtures';
import { FakeClock, FakeSocket, UID, heartbeatPacket, makeRuntime, timeRequest, v5Packet } from './runtime/helpers';

interface UsbFixture {
  frames: { name: string; type: number; body_hex: string; frame_hex: string }[];
  junk: { name: string; hex: string }[];
  stream: { hex: string; frames: { type: number; body_hex: string }[]; log: string };
}

describe.skipIf(!hasFixtures)('USB frame codec against the firmware fixtures', () => {
  const fixture = hasFixtures ? readFixture<UsbFixture>('usb_frames.json') : null;

  it('encodes every body to the same bytes and decodes them back', () => {
    expect(fixture!.frames.length).toBeGreaterThanOrEqual(8);
    for (const c of fixture!.frames) {
      const body = hexToBytes(c.body_hex);
      const frame = encodeUsbFrame(c.type, body);
      expect(Buffer.from(frame).toString('hex'), c.name).toBe(c.frame_hex);
      const reader = new UsbFrameReader();
      const read = reader.push(frame);
      expect(read.frames, c.name).toHaveLength(1);
      expect(read.frames[0]!.type).toBe(c.type);
      expect(Buffer.from(read.frames[0]!.body).toString('hex')).toBe(c.body_hex);
      expect(read.log).toBe('');
    }
  });

  it('treats log lines, torn frames and bad CRCs as log text', () => {
    for (const c of fixture!.junk) {
      const reader = new UsbFrameReader();
      const read = reader.push(hexToBytes(c.hex));
      expect(read.frames, c.name).toEqual([]);
      expect(reader.junkRuns, c.name).toBe(1);
    }
  });

  it('separates frames from the log they are interleaved with, byte by byte', () => {
    const bytes = hexToBytes(fixture!.stream.hex);
    const reader = new UsbFrameReader();
    const frames: { type: number; body_hex: string }[] = [];
    let log = '';
    for (const b of bytes) {
      const read = reader.push(Uint8Array.of(b));
      log += read.log;
      for (const f of read.frames) frames.push({ type: f.type, body_hex: Buffer.from(f.body).toString('hex') });
    }
    expect(frames).toEqual(fixture!.stream.frames);
    expect(log).toBe(fixture!.stream.log);
  });
});

describe('USB frame codec', () => {
  it('round-trips bodies of every length around the COBS block size', () => {
    for (const n of [0, 1, 252, 253, 254, 255, 508, 509, 1000]) {
      const body = Uint8Array.from({ length: n }, (_, i) => (i * 37 + 11) % 256);
      const decoded = decodeUsbFrame(encodeUsbFrame(USB_TYPE_STREAM, body).subarray(1, -1));
      expect(decoded?.type).toBe(USB_TYPE_STREAM);
      expect(Array.from(decoded!.body)).toEqual(Array.from(body));
    }
  });

  it('hands over a finished log line once the port goes quiet', () => {
    const reader = new UsbFrameReader();
    expect(reader.push(new TextEncoder().encode('wifi_connected ip=1.2.3.4\r\n')).log).toBe('');
    expect(reader.takeIdleLog()).toBe('wifi_connected ip=1.2.3.4\r\n');
    reader.push(new TextEncoder().encode('half a li'));
    expect(reader.takeIdleLog()).toBe('');
  });
});

const HELLO: WiredHello = {
  device_uid: UID,
  device_name: `NHOS-${UID}`,
  hardware_model: 'TIA-CTL v2.0.F 2026.10',
  firmware_version: 'v2.10.0',
  transport: 'wifi_udp',
  native_usb: true,
  max_rate_bps: 8_000_000,
  charge_paused: true,
  radio_off: true,
  link_caps: { stream: true, usb_clean: false },
};

function deviceFrame(type: number, body: Uint8Array | object): Uint8Array {
  return encodeUsbFrame(type, body instanceof Uint8Array ? body : jsonBytes(body));
}

function linkHarness() {
  const clock = new FakeClock();
  const written: { type: number; body: Uint8Array }[] = [];
  const datagrams: { data: Uint8Array; from: string }[] = [];
  const phases: WiredPhase[] = [];
  const hellos: WiredHello[] = [];
  const logs: string[] = [];
  const link = new WiredLink({
    portId: 'cu.usbmodem1101',
    clock,
    write: (data) => {
      const f = decodeUsbFrame(data.subarray(1, -1));
      if (f) written.push(f);
    },
    onDatagram: (data, from) => datagrams.push({ data, from: from.ip }),
    onPhase: (p) => phases.push(p),
    relay: () => ({ id: 'studio-0a0b0c0d', name: 'NH Studio' }),
    onHello: (h) => hellos.push(h),
    onLog: (t) => logs.push(t),
  });
  const linkOps = () => written.filter((w) => w.type === USB_TYPE_LINK).map((w) => JSON.parse(utf8Decode(w.body)));
  return { clock, link, written, datagrams, phases, hellos, logs, linkOps };
}

describe('WiredLink', () => {
  it('opens with pause_charge, becomes ready on the hello, and pings every second', () => {
    const h = linkHarness();
    h.link.open();
    expect(h.linkOps()).toEqual([{ op: 'open', pause_charge: true, relay_id: 'studio-0a0b0c0d', relay_name: 'NH Studio' }]);
    h.link.onBytes(deviceFrame(USB_TYPE_HELLO, HELLO));
    expect(h.link.phase).toBe('ready');
    expect(h.hellos[0]).toEqual(HELLO);
    h.link.tick();
    h.clock.advance(0.5);
    h.link.tick();
    h.clock.advance(0.6);
    h.link.tick();
    expect(h.linkOps().filter((o) => o.op === 'ping')).toHaveLength(2);
  });

  it('asks again when no hello comes (old firmware, or still booting)', () => {
    const h = linkHarness();
    h.link.open();
    h.clock.advance(USB_LINK_TIMEOUT_MS / 1000 + 0.1);
    h.link.tick();
    expect(h.linkOps().filter((o) => o.op === 'open')).toHaveLength(2);
    expect(h.link.phase).toBe('opening');
  });

  it('is lost after the timeout without frames, and back on the next pong', () => {
    const h = linkHarness();
    h.link.open();
    h.link.onBytes(deviceFrame(USB_TYPE_HELLO, HELLO));
    h.clock.advance(USB_LINK_TIMEOUT_MS / 1000 + 0.5);
    h.link.tick();
    expect(h.link.phase).toBe('lost');
    h.link.onBytes(deviceFrame(USB_TYPE_LINK, { op: 'pong', charge_paused: false }));
    expect(h.link.phase).toBe('ready');
    expect(h.link.snapshot().chargePaused).toBe(false);
  });

  it('reopens when the device says the link is closed (it restarted)', () => {
    const h = linkHarness();
    h.link.open();
    h.link.onBytes(deviceFrame(USB_TYPE_HELLO, HELLO));
    h.link.onBytes(deviceFrame(USB_TYPE_LINK, { op: 'closed' }));
    expect(h.link.phase).toBe('opening');
    expect(h.linkOps().filter((o) => o.op === 'open')).toHaveLength(2);
  });

  it('passes control, stream and time frames on as datagrams from usb:<port>', () => {
    const h = linkHarness();
    h.link.open();
    // A stream frame before the hello is not ours yet.
    h.link.onBytes(deviceFrame(USB_TYPE_STREAM, v5Packet()));
    expect(h.datagrams).toEqual([]);
    h.link.onBytes(deviceFrame(USB_TYPE_HELLO, HELLO));
    h.link.onBytes(deviceFrame(USB_TYPE_CONTROL, { type: 'ack', device_uid: UID, ack: 1 }));
    h.link.onBytes(deviceFrame(USB_TYPE_STREAM, v5Packet()));
    h.link.onBytes(deviceFrame(USB_TYPE_TIME, timeRequest(3, 99n)));
    expect(h.datagrams.map((d) => d.from)).toEqual(Array(3).fill('usb:cu.usbmodem1101'));
    expect(Array.from(h.datagrams[1]!.data)).toEqual(Array.from(v5Packet()));
    expect(h.link.snapshot().streamIn).toBe(1);
  });

  it('frames commands and time replies; drops anything else', () => {
    const h = linkHarness();
    h.link.open();
    expect(h.link.send(jsonBytes({ type: 'command', seq: 1 }))).toBe(true);
    const timeResp = new Uint8Array(32);
    timeResp[0] = 0xe9;
    expect(h.link.send(timeResp)).toBe(true);
    expect(h.link.send(Uint8Array.of(0x01))).toBe(false);
    expect(h.written.map((w) => w.type)).toEqual([USB_TYPE_LINK, USB_TYPE_COMMAND, USB_TYPE_TIME]);
  });

  it('reports log text between frames', () => {
    const h = linkHarness();
    const text = new TextEncoder().encode('usb_link_open\r\n');
    h.link.onBytes(Uint8Array.from([...text, ...deviceFrame(USB_TYPE_HELLO, HELLO)]));
    expect(h.logs.join('')).toBe('usb_link_open\r\n');
  });
});

describe('a wired device through the GatewayRuntime', () => {
  async function wired(config = {}) {
    const h = await makeRuntime({ offer_policy: 'managed', managed_devices: [UID], ...config });
    await h.runtime.start();
    return h;
  }

  it('routes usb: destinations to the link and the rest to UDP', () => {
    const udp = new FakeSocket();
    const routing = new UsbRoutingSocket(udp);
    const sent: Uint8Array[] = [];
    const link = { address: usbAddress('p'), send: (d: Uint8Array) => (sent.push(d), true) } as unknown as WiredLink;
    routing.setLink(link);
    routing.send(jsonBytes({ a: 1 }), usbAddress('p'));
    routing.send(jsonBytes({ a: 2 }), usbAddress('other'));
    routing.send(jsonBytes({ a: 3 }), { ip: '10.0.0.2', port: 13250 });
    expect(sent).toHaveLength(1);
    expect(udp.sent).toHaveLength(1);
  });

  it('attaches on a USB heartbeat and forwards its stream, unless forwarding is off for it', async () => {
    const h = await wired();
    const addr = usbAddress('p');
    h.runtime.onUdpPacket(heartbeatPacket(), addr);
    expect(h.runtime.udpCommands.sessions.get(UID)).toEqual(addr);
    h.runtime.onUdpPacket(v5Packet(), addr);
    expect(h.upstream().packets).toHaveLength(1);
    h.runtime.setForwardPolicy((uid) => uid !== UID);
    h.runtime.onUdpPacket(v5Packet(), addr);
    expect(h.upstream().packets).toHaveLength(1);
    h.runtime.setForwardPolicy(null);
    h.runtime.onUdpPacket(v5Packet(), addr);
    expect(h.upstream().packets).toHaveLength(2);
  });

  it('keeps device messages local when forwarding is off', async () => {
    const h = await wired();
    h.runtime.setForwardPolicy(() => false);
    const addr = usbAddress('p');
    h.runtime.onUdpPacket(jsonBytes({ type: 'result', device_uid: UID, request_id: 'r', payload: { ok: true } }), addr);
    expect(h.upstream().deviceMessages).toEqual([]);
  });

  it('a pinned USB session is not moved by the device talking over WiFi', async () => {
    const h = await wired();
    const addr = usbAddress('p');
    h.runtime.udpCommands.pinSession(UID, addr);
    h.runtime.onUdpPacket(heartbeatPacket(), { ip: '192.168.1.152', port: 43309 });
    expect(h.runtime.udpCommands.sessions.get(UID)).toEqual(addr);
    h.clock.advance(600);
    await h.runtime.tick();
    expect(h.runtime.udpCommands.sessions.get(UID)).toEqual(addr);
    h.runtime.udpCommands.unpinSession(UID);
    expect(h.runtime.udpCommands.sessions.has(UID)).toBe(false);
  });
});
