// The host half of the USB link (NewHorizonsOS-OTA spec/PROTOCOL.md 9).
//
// A WiredLink sits on one open serial port. It opens the link, keeps it
// alive with pings, and turns what the device sends into the datagrams the
// GatewayRuntime already understands: control JSON, sensor packets and
// heartbeats, time requests -- all "from" a pseudo address `usb:<portId>`.
// What the runtime sends to that address (commands, time replies) comes
// back through send() and goes down the cable. So recording, the device
// page, command acks and timeouts, ownership and relaying upstream work for
// a wired device exactly as for one on WiFi.
//
// Like the rest of the core it owns no I/O: the host writes bytes out
// (`write`), feeds bytes in (onBytes) and ticks it.
import { jsonBytes, utf8Decode } from '../bytes';
import type { Address, Clock, UdpSocket } from '../ports';
import { normalizeDeviceUid } from '../protocol';
import { isTimeRequest } from '../time';
import {
  TIME_RESP_LEN,
  TIME_RESP_MAGIC,
  USB_LINK_TIMEOUT_MS,
  USB_PING_INTERVAL_MS,
  USB_TYPE_COMMAND,
  USB_TYPE_CONTROL,
  USB_TYPE_HELLO,
  USB_TYPE_LINK,
  USB_TYPE_STREAM,
  USB_TYPE_TIME,
} from '../wire';
import { encodeUsbFrame, UsbFrameReader } from './codec';

export const USB_ADDRESS_PREFIX = 'usb:';

export function usbAddress(portId: string): Address {
  return { ip: `${USB_ADDRESS_PREFIX}${portId}`, port: 0 };
}

export function isUsbAddress(addr: Address): boolean {
  return addr.ip.startsWith(USB_ADDRESS_PREFIX);
}

/** The device's `hello` (PROTOCOL.md 9). */
export interface WiredHello {
  device_uid: string;
  device_name: string;
  hardware_model: string;
  firmware_version: string;
  /** The boot transport: wifi_udp or espnow. */
  transport: string;
  native_usb: boolean;
  max_rate_bps: number;
  charge_paused: boolean;
  /** The device turned its radio off for the link (firmware v2.10.0-beta.2+). */
  radio_off: boolean;
  link_caps: { stream: boolean; usb_clean: boolean };
}

export type WiredPhase = 'opening' | 'ready' | 'lost' | 'closed';

export interface WiredLinkOptions {
  portId: string;
  clock: Clock;
  /** Writes bytes to the port; may throw (the port went away). */
  write(data: Uint8Array): void;
  /** A datagram for GatewayRuntime.onUdpPacket, from usbAddress(portId). */
  onDatagram(data: Uint8Array, from: Address, rxEpochUs: number): void;
  onHello?(hello: WiredHello): void;
  onPhase?(phase: WiredPhase): void;
  onLog?(text: string): void;
  /** pause_charge sent with every open (the board's charger stays off while linked). */
  pauseCharge?: boolean;
  /**
   * This relay, sent with every open: a device attached to another relay
   * tells that one it moved here (PROTOCOL.md 9).
   */
  relay?: () => { id: string; name: string };
}

export interface WiredLinkSnapshot {
  portId: string;
  phase: WiredPhase;
  hello: WiredHello | null;
  chargePaused: boolean;
  framesIn: number;
  streamIn: number;
  junkRuns: number;
  lastSeenMs: number | null;
}

function parseJson(body: Uint8Array): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(utf8Decode(body));
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function toHello(value: Record<string, unknown>): WiredHello | null {
  const uid = normalizeDeviceUid(value.device_uid);
  if (!uid) return null;
  const caps = (value.link_caps ?? {}) as Record<string, unknown>;
  return {
    device_uid: uid,
    device_name: String(value.device_name ?? `NHOS-${uid}`),
    hardware_model: String(value.hardware_model ?? ''),
    firmware_version: String(value.firmware_version ?? ''),
    transport: String(value.transport ?? ''),
    native_usb: value.native_usb === true,
    max_rate_bps: Number(value.max_rate_bps ?? 0) || 0,
    charge_paused: value.charge_paused === true,
    radio_off: value.radio_off === true,
    link_caps: { stream: caps.stream !== false, usb_clean: caps.usb_clean === true },
  };
}

export class WiredLink {
  readonly address: Address;
  private readonly reader = new UsbFrameReader();
  private phaseValue: WiredPhase = 'closed';
  private helloValue: WiredHello | null = null;
  private chargePaused = false;
  private lastPingAt: number | null = null;
  private lastSeenAt: number | null = null;
  private openedAt: number | null = null;
  private lastByteAt: number | null = null;
  private framesIn = 0;
  private streamIn = 0;
  private pauseCharge: boolean;

  constructor(private readonly options: WiredLinkOptions) {
    this.address = usbAddress(options.portId);
    this.pauseCharge = options.pauseCharge ?? true;
  }

  get phase(): WiredPhase {
    return this.phaseValue;
  }

  get hello(): WiredHello | null {
    return this.helloValue;
  }

  /** Asks the device to open the link (again); the hello completes it. */
  open(): void {
    this.openedAt = this.options.clock.monotonicMs();
    this.setPhase('opening');
    this.sendOpen();
  }

  private sendOpen(): void {
    const relay = this.options.relay?.();
    this.sendLink({
      op: 'open',
      pause_charge: this.pauseCharge,
      ...(relay && relay.id ? { relay_id: relay.id, relay_name: relay.name } : {}),
    });
  }

  /** Tells the device to go back to its boot transport. Safe on a dead port. */
  close(): void {
    if (this.phaseValue === 'ready' || this.phaseValue === 'opening') {
      try {
        this.sendLink({ op: 'close' });
      } catch {
        // The cable is already gone.
      }
    }
    this.setPhase('closed');
  }

  setPauseCharge(pause: boolean): void {
    this.pauseCharge = pause;
    if (this.phaseValue === 'ready') this.sendOpen();
  }

  /** Bytes read from the port. */
  onBytes(chunk: Uint8Array): void {
    const now = this.options.clock.monotonicMs();
    this.lastByteAt = now;
    const { frames, log } = this.reader.push(chunk);
    if (log) this.options.onLog?.(log);
    for (const frame of frames) {
      this.framesIn++;
      this.lastSeenAt = now;
      this.handleFrame(frame.type, frame.body);
    }
  }

  /** Every ~100 ms: pings, liveness, the reader's idle log. */
  tick(): void {
    const now = this.options.clock.monotonicMs();
    if (this.lastByteAt !== null && now - this.lastByteAt > 50) {
      const text = this.reader.takeIdleLog();
      if (text) this.options.onLog?.(text);
    }
    if (this.phaseValue === 'closed') return;
    if (this.phaseValue === 'opening' && this.openedAt !== null && now - this.openedAt > USB_LINK_TIMEOUT_MS) {
      // No hello yet: an old firmware, or the device is still booting.
      this.open();
      return;
    }
    if (this.lastPingAt === null || now - this.lastPingAt >= USB_PING_INTERVAL_MS) {
      this.lastPingAt = now;
      try {
        this.sendLink({ op: 'ping' });
      } catch {
        // The host notices the port closing on its own.
      }
    }
    if (this.phaseValue === 'ready' && this.lastSeenAt !== null && now - this.lastSeenAt > USB_LINK_TIMEOUT_MS) {
      this.setPhase('lost');
    }
  }

  /** What the runtime sends to usbAddress(): commands and time replies; the rest has no meaning on USB. */
  send(data: Uint8Array): boolean {
    if (this.phaseValue === 'closed') return false;
    if (data.length === TIME_RESP_LEN && data[0] === TIME_RESP_MAGIC) {
      this.options.write(encodeUsbFrame(USB_TYPE_TIME, data));
      return true;
    }
    if (data[0] === 0x7b /* { */) {
      this.options.write(encodeUsbFrame(USB_TYPE_COMMAND, data));
      return true;
    }
    return false;
  }

  snapshot(): WiredLinkSnapshot {
    return {
      portId: this.options.portId,
      phase: this.phaseValue,
      hello: this.helloValue,
      chargePaused: this.chargePaused,
      framesIn: this.framesIn,
      streamIn: this.streamIn,
      junkRuns: this.reader.junkRuns,
      lastSeenMs: this.lastSeenAt,
    };
  }

  private handleFrame(type: number, body: Uint8Array): void {
    const rx = this.options.clock.nowEpochUs();
    switch (type) {
      case USB_TYPE_HELLO: {
        const value = parseJson(body);
        const hello = value ? toHello(value) : null;
        if (!hello) return;
        this.helloValue = hello;
        this.chargePaused = hello.charge_paused;
        this.setPhase('ready');
        this.options.onHello?.(hello);
        return;
      }
      case USB_TYPE_LINK: {
        const value = parseJson(body);
        if (!value) return;
        if (value.op === 'pong') {
          this.chargePaused = value.charge_paused === true;
          if (this.phaseValue === 'lost') this.setPhase('ready');
        } else if (value.op === 'closed') {
          // The device restarted under the open port.
          this.open();
        }
        return;
      }
      case USB_TYPE_CONTROL:
        this.options.onDatagram(body, this.address, rx);
        return;
      case USB_TYPE_STREAM:
        if (this.phaseValue !== 'ready' && this.phaseValue !== 'lost') return;
        this.streamIn++;
        this.options.onDatagram(body, this.address, rx);
        return;
      case USB_TYPE_TIME:
        if (isTimeRequest(body)) this.options.onDatagram(body, this.address, rx);
        return;
      default:
        return;
    }
  }

  private sendLink(message: Record<string, unknown>): void {
    this.options.write(encodeUsbFrame(USB_TYPE_LINK, jsonBytes(message)));
  }

  private setPhase(phase: WiredPhase): void {
    if (phase === this.phaseValue) return;
    this.phaseValue = phase;
    this.options.onPhase?.(phase);
  }
}

/**
 * The runtime's stream socket with `usb:` destinations routed to the wired
 * link (if any) instead of UDP.
 */
export class UsbRoutingSocket implements UdpSocket {
  private link: WiredLink | null = null;

  constructor(private readonly udp: UdpSocket) {
    if (udp.broadcast) this.broadcast = (data, port) => udp.broadcast!(data, port);
  }

  broadcast?: (data: Uint8Array, port: number) => void;

  setLink(link: WiredLink | null): void {
    this.link = link;
  }

  send(data: Uint8Array, to: Address): void {
    if (isUsbAddress(to)) {
      if (this.link && this.link.address.ip === to.ip) this.link.send(data);
      return;
    }
    this.udp.send(data, to);
  }
}
