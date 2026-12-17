// The one wired (USB) device of NH Studio / NH Pocket (PROTOCOL.md 9).
//
// Native reports the serial ports that may be NHOS boards; the first one to
// appear is opened and a WiredLink runs on it. Only one at a time: another
// board plugged in meanwhile is listed as waiting and taken once the first
// is unplugged. The link's datagrams go into the same GatewayRuntime as the
// UDP ones, from the pseudo address `usb:<port>`, so the device is an
// ordinary device of this host (recording, settings page, relaying) whose
// command session is pinned to the cable.
import {
  base64ToBytes,
  bytesToBase64,
  isStreamPacket,
  normalizeDeviceUid,
  wire,
  WiredLink,
  type Clock,
  type GatewayConfigStore,
  type GatewayRuntime,
  type Logger,
  type UsbRoutingSocket,
  type WiredHello,
  type WiredLinkSnapshot,
} from '@nhgw/core';
import type { WiredRecordingStopped, WiredView } from './contract';
import type { HostNative, SerialEvent, SerialPortInfo } from './nativeApi';
import type { RawCaptures } from './rawCaptures';

/** Config: uid -> relay this wired device to the server (default: the app's relay switch). */
export const WIRED_FORWARD_KEY = 'wired_forward';
/** Config: keep the board's charger off while wired (default true: charging disturbs the readings). */
export const WIRED_PAUSE_CHARGE_KEY = 'wired_pause_charge';
/** Whether this app uses boards on the cable at all (default off; the wizard, settings and the floating card turn it on). */
export const WIRED_ENABLED_KEY = 'wired_enabled';

/**
 * Config: set once the wired connection has been reset to off (studio-v2.22.0
 * made it opt-in). A config without it, from an older version, is turned off
 * once at load; after that only the user turns it on.
 */
export const WIRED_OPT_IN_KEY = 'wired_opt_in';

/** The one-time patch that turns an older config's wired connection off (empty once done). */
export function wiredOptInMigration(config: Readonly<Record<string, unknown>>): Record<string, unknown> {
  if (config[WIRED_OPT_IN_KEY] === true) return {};
  return { [WIRED_ENABLED_KEY]: false, [WIRED_OPT_IN_KEY]: true };
}

/** Whether a config turns the wired connection on: only an explicit `true` does. */
export function wiredEnabledIn(config: Readonly<Record<string, unknown>>): boolean {
  return config[WIRED_ENABLED_KEY] === true;
}

const LOG_LINES = 200;
/** How long `streaming` stays true after the last sensor packet. */
const STREAMING_HOLD_MS = 1500;

export interface WiredManagerOptions {
  native: HostNative;
  clock: Clock;
  logger: Logger;
  configStore: GatewayConfigStore;
  runtime: GatewayRuntime;
  routing: UsbRoutingSocket;
  captures: RawCaptures;
  /** The app's relay switch (the default of each device's forward setting). */
  relayOn: () => boolean;
  /** Feeds a datagram to the runtime (with the host's clock bookkeeping). */
  deliver: (data: Uint8Array, from: { ip: string; port: number }, rxEpochUs: number) => void;
  changed: () => void;
  /** Sent with every open: this relay (its id and the app's name). */
  relay: () => { id: string; name: string };
  /** Asks the device for a status (after it is plugged in: the server shows it wired at once). */
  requestStatus: (uid: string) => void;
  /**
   * The device moved between the cable and wireless: stops its recording if
   * one runs (the file is closed normally). Whether one was stopped.
   */
  stopRecording: (uid: string) => Promise<boolean>;
}

type Active = {
  port: SerialPortInfo;
  link: WiredLink | null;
  /** Bumped each attach: a stale open() resolving late is ignored. */
  token: number;
  error: string;
  pinnedUid: string;
};

/** How long a port that closed under us waits before it is reopened while still listed. */
export const CLOSED_HOLD_MS = 3_000;

export class WiredManager {
  private ports: SerialPortInfo[] = [];
  private active: Active | null = null;
  /** Ports the user disconnected: not reopened until they are unplugged. */
  private readonly dismissed = new Set<string>();
  /**
   * Ports that just closed under us (unplugged, as a rule), with the time
   * they may be reopened. The OS reports the close before the next port poll
   * drops the port, so reopening at once replayed the plug-in (and a quick
   * replug then reused that stale attach, with no plug-in at all). Held until
   * the port list no longer has it, or for CLOSED_HOLD_MS if it stays listed.
   */
  private readonly closedHold = new Map<string, number>();
  /** The flasher owns the serial ports: nothing is opened until resume(). */
  private suspended = false;
  private nextToken = 1;
  private attachCount = 0;
  private lastStreamAt: number | null = null;
  private recordingStopped: WiredRecordingStopped | null = null;
  private readonly logLines: string[] = [];
  private logTail = '';

  constructor(private readonly options: WiredManagerOptions) {}

  /** Whether native can do serial at all. */
  get supported(): boolean {
    const n = this.options.native;
    return typeof n.serialOpen === 'function' && typeof n.serialWrite === 'function' && typeof n.addSerialListener === 'function';
  }

  start(): void {
    if (!this.supported) return;
    try {
      this.onPorts(this.options.native.serialPorts?.() ?? []);
    } catch (error) {
      this.options.logger.warn(`wired: ports: ${String(error)}`);
    }
  }

  stop(): void {
    this.detach(true);
    this.ports = [];
  }

  onSerial(event: SerialEvent): void {
    switch (event.type) {
      case 'ports':
        this.onPorts(event.ports);
        return;
      case 'data': {
        const active = this.active;
        if (!active || active.port.id !== event.id || !active.link) return;
        let bytes: Uint8Array;
        try {
          bytes = base64ToBytes(event.data);
        } catch {
          return;
        }
        active.link.onBytes(bytes);
        return;
      }
      case 'closed':
        if (this.active?.port.id === event.id) {
          this.options.logger.info(`wired: ${event.id} closed (${event.reason || 'unplugged'})`);
          this.closedHold.set(event.id, this.options.clock.monotonicMs() + CLOSED_HOLD_MS);
          this.detach(false);
          this.attachNext();
          this.options.changed();
        }
        return;
      default:
        return;
    }
  }

  tick(): void {
    if (this.closedHold.size > 0 && !this.active) {
      const now = this.options.clock.monotonicMs();
      let freed = false;
      for (const [id, until] of [...this.closedHold]) {
        if (now >= until) {
          this.closedHold.delete(id);
          freed = true;
        }
      }
      if (freed) {
        this.attachNext();
        if (this.active) this.options.changed();
      }
    }
    this.active?.link?.tick();
  }

  /** Whether the runtime may relay this device upstream (the per-device switch for the wired one). */
  forwards(deviceUid: string): boolean {
    const uid = this.wiredUid();
    if (!uid || uid !== deviceUid) return true;
    return this.forwardOf(uid);
  }

  wiredUid(): string {
    return this.active?.link?.hello?.device_uid ?? '';
  }

  async setForward(on: boolean): Promise<void> {
    const uid = this.wiredUid();
    if (!uid) return;
    const map = { ...this.forwardMap(), [uid]: on };
    await this.options.configStore.save({ [WIRED_FORWARD_KEY]: map });
    this.options.changed();
  }

  async setPauseCharge(pause: boolean): Promise<void> {
    await this.options.configStore.save({ [WIRED_PAUSE_CHARGE_KEY]: pause });
    this.active?.link?.setPauseCharge(pause);
    this.options.changed();
  }

  /** After the wired switch (settings) changed: off closes the open link and leaves every port alone. */
  applyEnabled(): void {
    if (this.enabled()) this.attachNext();
    else if (this.active) this.detach(true);
    this.options.changed();
  }

  /** Closes the link and leaves the port alone until it is plugged in again. */
  disconnect(): void {
    const active = this.active;
    if (!active) return;
    this.dismissed.add(active.port.id);
    this.detach(true);
    this.attachNext();
    this.options.changed();
  }

  /** Hands every port to the flasher: closes the link and opens nothing until resume(). */
  suspend(): void {
    this.suspended = true;
    if (this.active) this.detach(true);
    this.options.changed();
  }

  /** Back from the flasher: a freshly flashed board on the cable is picked up as usual. */
  resume(): void {
    if (!this.suspended) return;
    this.suspended = false;
    this.attachNext();
    this.options.changed();
  }

  /** Opens a dismissed (or failed) port again. */
  reconnect(): void {
    this.dismissed.clear();
    this.closedHold.clear();
    if (this.active && (this.active.error || !this.active.link)) this.detach(true);
    this.attachNext();
    this.options.changed();
  }

  /** The device's own console (plain-text log lines between frames), newest last. */
  log(): string[] {
    return [...this.logLines];
  }

  view(): WiredView {
    const active = this.active;
    const waiting = this.ports.filter((p) => p.id !== active?.port.id && !this.dismissed.has(p.id) && !this.closedHold.has(p.id)).length;
    if (!active) {
      return { supported: this.supported, enabled: this.enabled(), phase: 'none', attachCount: this.attachCount, waiting, port: null, device: null, forward: false, pauseCharge: this.pauseCharge(), chargePaused: false, streaming: false, noisy: false, error: '', recordingStopped: this.recordingStopped };
    }
    const snap: WiredLinkSnapshot | null = active.link?.snapshot() ?? null;
    const hello = snap?.hello ?? null;
    const phase: WiredView['phase'] = active.error
      ? 'error'
      : snap === null || snap.phase === 'opening' || snap.phase === 'closed'
        ? 'attaching'
        : snap.phase === 'lost'
          ? 'lost'
          : 'ready';
    const now = this.options.clock.monotonicMs();
    return {
      supported: this.supported,
      enabled: this.enabled(),
      phase,
      attachCount: this.attachCount,
      waiting,
      port: { id: active.port.id, name: active.port.name },
      device: hello ? deviceOf(hello) : null,
      forward: hello ? this.forwardOf(hello.device_uid) : this.options.relayOn(),
      pauseCharge: this.pauseCharge(),
      chargePaused: snap?.chargePaused ?? false,
      streaming: this.lastStreamAt !== null && now - this.lastStreamAt < STREAMING_HOLD_MS,
      noisy: hello ? !hello.link_caps.usb_clean : false,
      error: active.error,
      recordingStopped: this.recordingStopped,
    };
  }

  // -- internals ----------------------------------------------------------

  private onPorts(ports: SerialPortInfo[]): void {
    this.ports = ports;
    const ids = new Set(ports.map((p) => p.id));
    for (const id of [...this.dismissed]) if (!ids.has(id)) this.dismissed.delete(id);
    for (const id of [...this.closedHold.keys()]) if (!ids.has(id)) this.closedHold.delete(id);
    if (this.active && !ids.has(this.active.port.id)) {
      this.options.logger.info(`wired: ${this.active.port.name} unplugged`);
      this.detach(false);
    }
    this.attachNext();
    this.options.changed();
  }

  private attachNext(): void {
    if (this.active || this.suspended || !this.supported || !this.enabled()) return;
    const port = this.ports.find((p) => !this.dismissed.has(p.id) && !this.closedHold.has(p.id));
    if (port) this.attach(port);
  }

  private attach(port: SerialPortInfo): void {
    const native = this.options.native;
    const token = this.nextToken++;
    const active: Active = { port, link: null, token, error: '', pinnedUid: '' };
    this.active = active;
    this.attachCount++;
    this.lastStreamAt = null;
    this.logLines.length = 0;
    this.logTail = '';
    this.options.changed();
    void (async () => {
      let opened = false;
      try {
        opened = await native.serialOpen!(port.id, wire.USB_UART_BAUD);
      } catch (error) {
        active.error = String(error instanceof Error ? error.message : error);
      }
      if (this.active !== active || this.active.token !== token) {
        if (opened) safeClose(native, port.id);
        return;
      }
      if (!opened) {
        active.error ||= 'open_failed';
        this.options.logger.warn(`wired: could not open ${port.name}: ${active.error}`);
        this.options.changed();
        return;
      }
      const link: WiredLink = new WiredLink({
        portId: port.id,
        clock: this.options.clock,
        pauseCharge: this.pauseCharge(),
        relay: this.options.relay,
        write: (data) => native.serialWrite!(port.id, bytesToBase64(data)),
        onDatagram: (data, from, rx) => {
          const uid = link.hello?.device_uid;
          if (uid && isStreamPacket(data)) {
            this.lastStreamAt = this.options.clock.monotonicMs();
            if (this.options.captures.has(uid)) this.options.captures.stream(uid, data);
          }
          this.options.deliver(data, from, rx);
        },
        onHello: (hello) => this.onHello(active, link, hello),
        onPhase: () => this.options.changed(),
        onLog: (text) => this.appendLog(text),
      });
      active.link = link;
      this.options.routing.setLink(link);
      this.options.logger.info(`wired: opened ${port.name}`);
      link.open();
      this.options.changed();
    })();
  }

  private onHello(active: Active, link: WiredLink, hello: WiredHello): void {
    if (this.active !== active) return;
    const uid = hello.device_uid;
    const { configStore, runtime, logger } = this.options;
    if (active.pinnedUid && active.pinnedUid !== uid) runtime.udpCommands.unpinSession(active.pinnedUid);
    const fresh = active.pinnedUid !== uid;
    active.pinnedUid = uid;
    runtime.udpCommands.pinSession(uid, link.address);
    // Plugged in here = this host's device, like an adopt.
    if (!configStore.isManaged(uid) || configStore.isReleased(uid) || configStore.isYielded(uid)) {
      configStore.manage(uid).catch((error: unknown) => logger.warn(`wired: manage ${uid}: ${String(error)}`));
    }
    logger.info(`wired: ${hello.device_name} (${hello.hardware_model} ${hello.firmware_version}) on ${active.port.name}`);
    if (fresh) {
      // Was it recording over Wi-Fi? The stream now comes over the cable.
      this.stopRecordingFor(uid, hello.device_name, 'plugged');
      try {
        this.options.requestStatus(uid);
      } catch (error) {
        logger.warn(`wired: status ${uid}: ${String(error)}`);
      }
    }
    this.options.changed();
  }

  private stopRecordingFor(uid: string, name: string, reason: WiredRecordingStopped['reason']): void {
    this.options
      .stopRecording(uid)
      .then((stopped) => {
        if (!stopped) return;
        this.options.logger.info(`wired: ${uid} ${reason}: recording stopped`);
        this.recordingStopped = { seq: (this.recordingStopped?.seq ?? 0) + 1, reason, uid, name };
        this.options.changed();
      })
      .catch((error: unknown) => this.options.logger.warn(`wired: stop recording ${uid}: ${String(error)}`));
  }

  private detach(closeLink: boolean): void {
    const active = this.active;
    if (!active) return;
    this.active = null;
    this.lastStreamAt = null;
    if (active.pinnedUid) {
      const uid = active.pinnedUid;
      this.options.runtime.udpCommands.unpinSession(uid);
      // Offline here until it is back on Wi-Fi; no longer shown as wired.
      this.options.runtime.wiredDetached(uid);
      this.stopRecordingFor(uid, active.link?.hello?.device_name ?? uid, 'unplugged');
    }
    this.options.routing.setLink(null);
    if (active.link) {
      if (closeLink) active.link.close();
      else {
        // The cable is gone: nothing to tell the device.
        try {
          active.link.close();
        } catch {
          // ignore
        }
      }
    }
    safeClose(this.options.native, active.port.id);
    this.options.changed();
  }

  private appendLog(text: string): void {
    const parts = (this.logTail + text).split(/\r?\n/);
    this.logTail = parts.pop() ?? '';
    if (this.logTail.length > 512) {
      parts.push(this.logTail);
      this.logTail = '';
    }
    for (const line of parts) {
      if (!line) continue;
      this.logLines.push(line);
      if (this.logLines.length > LOG_LINES) this.logLines.shift();
    }
  }

  private forwardMap(): Record<string, boolean> {
    const raw = this.options.configStore.snapshot()[WIRED_FORWARD_KEY];
    const out: Record<string, boolean> = {};
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
        const uid = normalizeDeviceUid(key);
        if (uid && typeof value === 'boolean') out[uid] = value;
      }
    }
    return out;
  }

  private forwardOf(uid: string): boolean {
    if (!this.options.relayOn()) return false;
    return this.forwardMap()[uid] ?? true;
  }

  private enabled(): boolean {
    return wiredEnabledIn(this.options.configStore.snapshot());
  }

  private pauseCharge(): boolean {
    return this.options.configStore.snapshot()[WIRED_PAUSE_CHARGE_KEY] !== false;
  }
}

function deviceOf(hello: WiredHello): NonNullable<WiredView['device']> {
  return {
    uid: hello.device_uid,
    name: hello.device_name,
    model: hello.hardware_model,
    firmware: hello.firmware_version,
    bootTransport: hello.transport,
    nativeUsb: hello.native_usb,
    maxRateBps: hello.max_rate_bps,
  };
}

function safeClose(native: HostNative, id: string): void {
  try {
    native.serialClose?.(id);
  } catch {
    // already closed
  }
}
