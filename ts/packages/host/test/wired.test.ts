// The wired (USB) device end to end: plug in, hello, stream, a command down
// the cable, the forward switch, unplug.
import { afterEach, describe, expect, it } from 'vitest';
import {
  base64ToBytes,
  bytesToBase64,
  decodeUsbFrame,
  encodeUsbFrame,
  jsonBytes,
  utf8Decode,
  wire,
  type WsConnection,
  type WsConnector,
  type WsHandlers,
} from '@nhgw/core';

import { encodePacket } from '../../engine/test/parse/packets';
import { AppHost } from '../src/host';
import type { NativeSubscription, SerialEvent, SerialPortInfo } from '../src/nativeApi';
import { WIRED_FORWARD_KEY } from '../src/wired';
import { setTransportCommand, setWifiCommand, wifiScanCommand } from '../src/wifiSetup';
import { FakeNative } from './fakeNative';

const UID = '3CDC7545CCD0';
const PORT: SerialPortInfo = { id: '/dev/cu.usbmodem1101', name: '/dev/cu.usbmodem1101', vendorId: 0x303a, productId: 0x1001 };

class SerialNative extends FakeNative {
  ports: SerialPortInfo[] = [];
  open = new Set<string>();
  written: { type: number; body: Uint8Array }[] = [];
  private serialListeners: ((event: SerialEvent) => void)[] = [];

  serialPorts() {
    return this.ports;
  }
  async serialOpen(id: string) {
    this.open.add(id);
    return true;
  }
  serialWrite(id: string, base64: string) {
    if (!this.open.has(id)) throw new Error('not open');
    const bytes = base64ToBytes(base64);
    // One frame per write: strip the delimiters.
    const frame = decodeUsbFrame(bytes.subarray(1, bytes.length - 1));
    if (frame) this.written.push(frame);
  }
  serialClose(id: string) {
    this.open.delete(id);
  }
  addSerialListener(listener: (event: SerialEvent) => void): NativeSubscription {
    this.serialListeners.push(listener);
    return { remove: () => (this.serialListeners = this.serialListeners.filter((l) => l !== listener)) };
  }
  emit(event: SerialEvent) {
    for (const l of [...this.serialListeners]) l(event);
  }
  plug(ports: SerialPortInfo[]) {
    this.ports = ports;
    this.emit({ type: 'ports', ports });
  }
  fromDevice(type: number, body: Uint8Array) {
    this.emit({ type: 'data', id: PORT.id, data: bytesToBase64(encodeUsbFrame(type, body)) });
  }
  linkOps(): string[] {
    return this.written.filter((f) => f.type === wire.USB_TYPE_LINK).map((f) => String((JSON.parse(utf8Decode(f.body)) as { op: string }).op));
  }
}

class OfflineConnector implements WsConnector {
  connect(_url: string, _headers: Record<string, string>, _handlers: WsHandlers): WsConnection {
    return { send() {}, close() {} };
  }
}

const hosts: AppHost[] = [];
afterEach(async () => {
  for (const host of hosts.splice(0)) await host.stop();
});

async function settle() {
  for (let i = 0; i < 5; i++) await new Promise((resolve) => setTimeout(resolve, 0));
}

function hello() {
  return jsonBytes({
    device_uid: UID,
    device_name: 'NHOS-TEST',
    hardware_model: 'TIA-CTL v2.0.F',
    firmware_version: 'v2.10.0',
    transport: 'wifi_udp',
    native_usb: true,
    max_rate_bps: 1_000_000,
    charge_paused: true,
    link_caps: { stream: true, usb_clean: false },
  });
}

describe('wired device', () => {
  it('plugs in, streams over the cable, takes commands, unplugs', async () => {
    const native = new SerialNative();
    const host = new AppHost({
      native,
      clientType: 'studio',
      platform: 'darwin',
      connector: new OfflineConnector(),
      share: async () => {},
      logger: { info() {}, warn() {}, error() {} },
      tickIntervalMs: 60_000,
      adoptAddressWaitMs: 0,
      adoptAttachWaitMs: 0,
    });
    hosts.push(host);
    await host.start();
    await host.updateSettings({ wiredEnabled: true });
    expect(host.wired()).toMatchObject({ supported: true, phase: 'none', attachCount: 0 });

    native.plug([PORT]);
    await settle();
    expect(native.open.has(PORT.id)).toBe(true);
    expect(native.linkOps()).toEqual(['open']);
    // The open names this relay (a device on another relay tells it it moved).
    const open = native.written.find((f) => f.type === wire.USB_TYPE_LINK)!;
    expect(JSON.parse(utf8Decode(open.body))).toMatchObject({ op: 'open', relay_id: expect.stringMatching(/^studio-/) });
    // A second board waits.
    native.plug([PORT, { ...PORT, id: 'COM9', name: 'COM9' }]);
    await settle();

    native.fromDevice(wire.USB_TYPE_HELLO, hello());
    await settle();
    let view = host.wired();
    expect(view).toMatchObject({ phase: 'ready', attachCount: 1, waiting: 1, noisy: true, forward: true, pauseCharge: true });
    expect(view.device).toMatchObject({ uid: UID, model: 'TIA-CTL v2.0.F' });
    // Plugged in: a status is asked for at once (the server shows it wired).
    expect(native.written.some((f) => f.type === wire.USB_TYPE_COMMAND && utf8Decode(f.body).includes('"status"'))).toBe(true);
    // Plugged in here = managed here.
    expect(JSON.parse(native.text('config/studio.json')!).managed_devices).toContain(UID);

    // Heartbeat + frames over the cable reach the device table.
    native.fromDevice(wire.USB_TYPE_STREAM, encodePacket({ uid: UID, frameId: 1, timestamp: 1, matrix: [], flags: 0x01 }));
    for (let i = 2; i < 6; i++) native.fromDevice(wire.USB_TYPE_STREAM, encodePacket({ uid: UID, frameId: i, timestamp: i * 17, matrix: [1, 2, 3, 4] }));
    await settle();
    expect(host.devices().map((d) => d.uid)).toContain(UID);
    expect(host.wired().streaming).toBe(true);

    // A command goes down the cable, not over UDP.
    const udpBefore = native.sent.length;
    void host.sendCommand(UID, { command: 'status' }).catch(() => undefined);
    await settle();
    const command = native.written.find((f) => f.type === wire.USB_TYPE_COMMAND);
    expect(command).toBeDefined();
    expect(JSON.parse(utf8Decode(command!.body))).toMatchObject({ type: 'command', device_uid: UID, payload: { command: 'status' } });
    expect(native.sent.slice(udpBefore).filter((s) => s.localPort === 13250 && s.ip.startsWith('usb:'))).toEqual([]);

    // The wired Wi-Fi setup's commands are internal on the device (in no
    // public catalog); the app's own pages may still send them.
    for (const payload of [wifiScanCommand(true), setWifiCommand('lab', 'secret'), setTransportCommand('wifi_udp')]) {
      const outcome = host.sendCommand(UID, payload);
      await settle();
      const sent = native.written.filter((f) => f.type === wire.USB_TYPE_COMMAND).map((f) => JSON.parse(utf8Decode(f.body)));
      expect(sent.some((c) => c.payload?.command === payload.command)).toBe(true);
      void outcome.catch(() => undefined);
    }

    await host.setWiredForward(false);
    expect(host.wired().forward).toBe(false);
    expect(JSON.parse(native.text('config/studio.json')!)[WIRED_FORWARD_KEY]).toEqual({ [UID]: false });

    // Recording over the cable, then unplugged: the recording stops, with a notice.
    expect((await host.setRecording(UID, true)).ok).toBe(true);
    expect(host.wired().recordingStopped).toBeNull();

    // Unplugged: the waiting board is taken next.
    native.plug([{ ...PORT, id: 'COM9', name: 'COM9' }]);
    await settle();
    view = host.wired();
    expect(view.recordingStopped).toMatchObject({ seq: 1, reason: 'unplugged', uid: UID });
    expect(host.devices().find((d) => d.uid === UID)?.recording.enabled).toBe(false);
    expect(view).toMatchObject({ phase: 'attaching', attachCount: 2, waiting: 0, device: null });
    expect(view.port?.id).toBe('COM9');
  });

  it('an unplug reported as a close first does not replay the plug-in', async () => {
    const native = new SerialNative();
    native.ports = [PORT];
    const host = new AppHost({
      native,
      clientType: 'studio',
      platform: 'darwin',
      connector: new OfflineConnector(),
      share: async () => {},
      logger: { info() {}, warn() {}, error() {} },
      tickIntervalMs: 60_000,
    });
    hosts.push(host);
    await host.start();
    await host.updateSettings({ wiredEnabled: true });
    await settle();
    native.fromDevice(wire.USB_TYPE_HELLO, hello());
    await settle();
    const count = host.wired().attachCount;
    expect(host.wired().phase).toBe('ready');

    // The OS closes the port before the next poll drops it from the list.
    native.open.delete(PORT.id);
    native.emit({ type: 'closed', id: PORT.id, reason: 'disconnected' });
    await settle();
    expect(host.wired()).toMatchObject({ phase: 'none', attachCount: count, waiting: 0 });
    native.plug([]);
    await settle();
    expect(host.wired()).toMatchObject({ phase: 'none', attachCount: count });
    // Plugged in again: a fresh attach (the plug-in card plays).
    native.plug([PORT]);
    await settle();
    expect(host.wired()).toMatchObject({ phase: 'attaching', attachCount: count + 1 });
  });

  it('disconnect leaves the board alone until it is plugged in again', async () => {
    const native = new SerialNative();
    native.ports = [PORT];
    const host = new AppHost({
      native,
      clientType: 'studio',
      platform: 'darwin',
      connector: new OfflineConnector(),
      share: async () => {},
      logger: { info() {}, warn() {}, error() {} },
      tickIntervalMs: 60_000,
    });
    hosts.push(host);
    await host.start();
    await host.updateSettings({ wiredEnabled: true });
    await settle();
    native.fromDevice(wire.USB_TYPE_HELLO, hello());
    await settle();
    expect(host.wired().phase).toBe('ready');

    host.disconnectWired();
    await settle();
    expect(native.linkOps()).toContain('close');
    expect(host.wired().phase).toBe('none');
    expect(native.open.size).toBe(0);
    native.plug([PORT]);
    await settle();
    expect(host.wired().phase).toBe('none');
    native.plug([]);
    native.plug([PORT]);
    await settle();
    expect(host.wired().phase).toBe('attaching');
  });

  it('off by default; turning the wired connection off lets go of the board; on again attaches it', async () => {
    const native = new SerialNative();
    native.ports = [PORT];
    const host = new AppHost({
      native,
      clientType: 'studio',
      platform: 'darwin',
      connector: new OfflineConnector(),
      share: async () => {},
      logger: { info() {}, warn() {}, error() {} },
      tickIntervalMs: 60_000,
    });
    hosts.push(host);
    await host.start();
    await settle();
    // Off by default: the board on the cable is left alone.
    expect(host.wired().enabled).toBe(false);
    expect(host.wired().phase).toBe('none');
    expect(native.open.size).toBe(0);

    await host.updateSettings({ wiredEnabled: true });
    await settle();
    native.fromDevice(wire.USB_TYPE_HELLO, hello());
    await settle();
    expect(host.wired().phase).toBe('ready');
    expect(host.wired().enabled).toBe(true);

    await host.updateSettings({ wiredEnabled: false });
    await settle();
    expect(host.wired().enabled).toBe(false);
    expect(host.wired().phase).toBe('none');
    expect(native.open.size).toBe(0);
    // A board plugged in while it is off stays alone.
    native.plug([]);
    native.plug([PORT]);
    await settle();
    expect(host.wired().phase).toBe('none');
    expect(native.open.size).toBe(0);

    await host.updateSettings({ wiredEnabled: true });
    await settle();
    expect(host.wired().enabled).toBe(true);
    expect(host.wired().phase).toBe('attaching');
  });
});
