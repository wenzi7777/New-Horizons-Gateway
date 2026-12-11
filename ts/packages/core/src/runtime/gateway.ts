// The Gateway runtime (main.py's run()) as a class the host drives. It owns
// no socket, timer or file: the host binds the UDP sockets and hands every
// datagram to onUdpPacket / onFindmePacket, calls tick() every 0.5 s (Python's
// main loop period), and gets told through GatewayHostHooks which services
// should be running. The upstream link, the updater and the auto-applier are
// built by injected factories against the interfaces in contracts.ts.
import type { GatewayConfig, GatewayConfigStore } from '../config';
import type { AutoApplier, Json, UpdateControl, UpstreamCallbacks, UpstreamLink } from '../contracts';
import type { Address, Clock, Logger, UdpSocket } from '../ports';
import { silentLogger } from '../ports';
import { decodeJsonLine, isHeartbeatPacket, isStreamPacket, looseDeviceUid, normalizeDeviceUid } from '../protocol';
import { isPlainObject, pyInt, pyStr, pyTruthy } from '../py';
import { RESULT_CHUNK_TYPE, ResultChunkReassembler } from '../resultChunks';
import { parseJsonKeepFloats } from '../floatJson';
import { buildTimeResponse, isTimeRequest } from '../time';
import { USB_ADDRESS_PREFIX } from '../wired/link';

/** A device on this relay's USB cable (PROTOCOL.md 9), as the Desktop sees it. */
import { PROTOCOL, STREAM_PORT } from '../wire';
import { DiscoveryResponder, MANAGED_OFFER_PRIORITY, NON_OWNER_OFFER_DELAY_MS } from './discovery';
import { GatewayOperations } from './operations';
import { type Dict, dictOr, looksLikeJson, pyGet, pyOr, setDefault, strOr } from './pyCompat';
import { GatewayCommandHandler } from './remoteCommands';
import { GatewayState } from './state';
import { UdpCommandDispatcher } from './udpCommands';

export type HostPlatform = 'darwin' | 'win32' | 'linux' | 'android';

/** main.py's loop period; hosts call tick() at this rate. */
export const TICK_INTERVAL_MS = 500;
export const GATEWAY_STATUS_INTERVAL_MS = 5000;
/** The update check never runs more often than this, whatever the updater says. */
export const MIN_UPDATE_CHECK_INTERVAL_MS = 60_000;
/** An owner takes a device back from a fallback relay at most this often (per device). */
export const RECLAIM_COOLDOWN_MS = 30_000;
/**
 * While a managed device is not served here, this relay probes for it this
 * often (broadcast plus unicast to its last address): the answer either
 * re-attaches it (its owner's offer, with this host's current address) or
 * says where it is attached instead. After PROBE_BACKOFF_AFTER_MS without
 * every managed device served, PROBE_SLOW_INTERVAL_MS.
 */
/** How often openStreamPath() may send to one device (FindMe answers come every 3-5 s). */
export const STREAM_PATH_INTERVAL_MS = 2_000;
/** The same byte to a device being served, so a firewall's memory of the path (often 30-120 s) never runs out. */
export const STREAM_PATH_KEEPALIVE_MS = 20_000;
/**
 * A device renewing its lease with this relay (FindMe naming it) but not heard
 * on the stream port for this long: something on this computer drops its
 * datagrams to 13250 (streamBlocked()). Above the firmware's first heartbeat
 * (at most 5 s after it attaches) plus a lost one.
 */
export const STREAM_BLOCKED_AFTER_MS = 15_000;
const STREAM_PATH_BYTE = new Uint8Array([0]);
export const PROBE_INTERVAL_MS = 10_000;
export const PROBE_SLOW_INTERVAL_MS = 30_000;
export const PROBE_BACKOFF_AFTER_MS = 120_000;

/** Device JSON control frames the Gateway relays upstream as device_<type>. */
const RELAYED_CONTROL_TYPES = ['hello', 'status', 'update_progress', 'result'];

/** What the upstream factory needs to build a link (Python's UpstreamWSSClient constructor). */
export interface UpstreamParams {
  serverUrl: string;
  gatewayId: string;
  updateChannel: string;
}

/** Which host services should be running (Python started/stopped these in apply_runtime_config). */
export interface ServiceSet {
  /** The stream/control socket (listen_udp_host:listen_udp_port, 13250). */
  udp: boolean;
  /** The FindMe socket (listen_discovery_host:listen_discovery_port, 22346); always false when discovery is disabled. */
  discovery: boolean;
}

export interface GatewayHostHooks {
  /**
   * Bind or close the UDP sockets. Called when the Gateway is enabled or
   * disabled (and on stop()); the runtime starts/stops the upstream link
   * itself. While a service is off the runtime ignores its datagrams.
   */
  setServicesRunning?(services: ServiceSet): void | Promise<void>;
  /** The actually bound ports (the config may say 0); default: the configured ones. */
  boundUdpPort?(): number;
  boundDiscoveryPort?(): number;
  /**
   * The updater asked for a restart (soft restart, or switching to a staged
   * update). The host stops this runtime and starts the next one; Python's
   * main() did that by re-running run().
   */
  requestRestart?(): void;
  /** Python wrote this to .run/console-status.json for the console/TUI; same fields. */
  publishConsoleStatus?(status: Json): void;
}

/** How the runtime treated a binary datagram (GatewayRuntimeObserver.onDevicePacket). */
export interface DevicePacketInfo {
  kind: 'stream' | 'heartbeat' | 'other';
  /** The device's session/roster was updated from it (it is attached here). */
  attached: boolean;
  /** It was relayed upstream. */
  forwarded: boolean;
}

/**
 * Lets an engine built on the runtime (NH Studio / NH Pocket's device
 * service) see what the runtime handles, and take over Backend commands.
 * Every method is optional and called after the runtime did its own work;
 * a throwing observer is logged, never breaks the runtime.
 */
export interface GatewayRuntimeObserver {
  /** A device JSON frame (hello/status/update_progress/result, chunks joined) as relayed upstream as device_<type>. */
  onDeviceMessage?(messageType: string, data: Json, from: Address): void;
  /**
   * Every JSON datagram on the stream port from a device that is not denied
   * (result_chunk pieces and acks included), byte for byte, after the runtime
   * handled it: an engine re-reads it with Python's float semantics.
   * `deviceUid` is the frame's own (for a chunk, the piece's).
   */
  onControlDatagram?(deviceUid: string, datagram: Uint8Array, from: Address): void;
  /** A binary datagram on the stream port from a (non-denied) device. */
  onDevicePacket?(deviceUid: string, packet: Uint8Array, from: Address, info: DevicePacketInfo): void;
  /** A FindMe discover request and what was decided (after the state recorded it). */
  onFindmeRequest?(request: Json, from: Address, accepted: boolean, reason: string): void;
  /**
   * A not-yet-expired `command` from the Backend. Return true when handled:
   * the runtime then sends nothing itself (the observer answers upstream).
   */
  onUpstreamCommand?(deviceUid: string, payload: Json): boolean;
  /** A command the device never acked (after the runtime reported it upstream). */
  onDeliveryTimeout?(deviceUid: string, payload: Json): void;
  /**
   * A device this relay owned was taken over by `relayId` (it adopted the
   * device there): it is now in yielded_devices. Called once per takeover.
   */
  onTakenOver?(deviceUid: string, relayId: string): void;
  /** This relay, the owner, asked a device back from the fallback relay `relayId`. */
  onReclaim?(deviceUid: string, relayId: string): void;
}

export interface GatewayRuntimeOptions {
  configStore: GatewayConfigStore;
  clock: Clock;
  /** The 13250 socket: time replies and device commands go out on it. */
  streamSocket: UdpSocket;
  /** The 22346 socket: FindMe offers and the probe broadcast go out on it. */
  findmeSocket: UdpSocket;
  /** Builds the upstream link; called again when the Gateway ID changes (UpstreamLink.gatewayId is read-only). */
  createUpstream(params: UpstreamParams, callbacks: UpstreamCallbacks): UpstreamLink;
  updateControl: UpdateControl;
  /** `isIdle` is true while no device is being served. */
  createAutoApplier(isIdle: () => boolean): AutoApplier;
  /** Reported upstream in gateway_status.platform. */
  platform: HostPlatform;
  host?: GatewayHostHooks;
  logger?: Logger;
  /** Claim IDs (uuid4 hex by default). */
  newClaimId?: () => string;
  /** See GatewayRuntimeObserver; also settable later with setObserver(). */
  observer?: GatewayRuntimeObserver;
  /** How long a partial chunked result is kept (default 10 s, the Gateway's; the Desktop Backend used 30 s). */
  resultChunkTtlMs?: number;
  /** FindMe: how much later a host the device does not stream to answers (default NON_OWNER_OFFER_DELAY_MS; 0 = at once). */
  findmeNonOwnerDelayMs?: number;
  /** adopt(): how long to wait for an unknown device to answer a probe (default ADOPT_ADDRESS_WAIT_MS; tests 0). */
  adoptAddressWaitMs?: number;
  /**
   * Whether a device's packets and messages go upstream (default: all do).
   * NH Studio / NH Pocket let a wired device stay local (PROTOCOL.md 9).
   */
  forwardPolicy?: (deviceUid: string) => boolean;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export class GatewayRuntime {
  readonly configStore: GatewayConfigStore;
  readonly clock: Clock;
  readonly state: GatewayState;
  readonly udpCommands: UdpCommandDispatcher;
  readonly resultChunks: ResultChunkReassembler;
  /** null when discovery_enabled was off at construction (Python decided this once, at startup). */
  readonly discovery: DiscoveryResponder | null;
  readonly commandHandler: GatewayCommandHandler;
  readonly autoApplier: AutoApplier;
  readonly updateControl: UpdateControl;
  readonly platform: HostPlatform;
  /** Set when the updater asked for a restart; the host acts on it. */
  restartRequested = false;

  private upstreamLink: UpstreamLink;
  /** The server URL the current link was built with / last pointed at. */
  private linkServerUrl: string;
  private readonly options: GatewayRuntimeOptions;
  private readonly host: GatewayHostHooks;
  private readonly logger: Logger;
  private readonly streamSocket: UdpSocket;
  private readonly upstreamCallbacks: UpstreamCallbacks;
  /** device uid -> IP of its last accepted stream/heartbeat packet. */
  private readonly arduinoHosts = new Map<string, string>();
  private runtimeStarted = false;
  private stopped = false;
  private lastGatewayStatusAt: number | null = null;
  private lastUpdateCheckAt: number | null = null;
  private updateCheck: Promise<void> | null = null;
  private observer: GatewayRuntimeObserver;
  private forwardPolicy: ((deviceUid: string) => boolean) | null;
  /** device uid -> monotonic ms of the last automatic reclaim. */
  private readonly reclaimedAt = new Map<string, number>();
  /** device uid -> the relay it is attached to, when that is not this one (from its FindMe). */
  private readonly attachedElsewhere = new Map<string, string>();
  /** serviceProbes(): when the last probe went out, and since when a managed device has been missing. */
  private lastProbeAt: number | null = null;
  private missingSince: number | null = null;
  private readonly streamPathOpenedAt = new Map<string, number>();
  /** Devices renewing with this relay while not served: since when, last renewal (monotonic ms). */
  private readonly unservedRenewals = new Map<string, { since: number; last: number; warned: boolean }>();

  constructor(options: GatewayRuntimeOptions) {
    this.options = options;
    this.configStore = options.configStore;
    this.clock = options.clock;
    this.host = options.host ?? {};
    this.logger = options.logger ?? silentLogger;
    this.platform = options.platform;
    this.updateControl = options.updateControl;
    this.streamSocket = options.streamSocket;
    this.observer = options.observer ?? {};
    this.forwardPolicy = options.forwardPolicy ?? null;
    const config = this.configStore.snapshot();

    this.state = new GatewayState({
      clock: this.clock,
      controlStaleSec: Number(pyGet(config, 'control_stale_sec', 16.0)),
      ...(options.newClaimId ? { newClaimId: options.newClaimId } : {}),
    });
    this.resultChunks = new ResultChunkReassembler({
      nowMs: () => this.clock.monotonicMs(),
      parse: parseJsonKeepFloats,
      ...(options.resultChunkTtlMs !== undefined ? { ttlMs: options.resultChunkTtlMs } : {}),
    });
    this.upstreamCallbacks = {
      onCommand: (deviceUid, payload) => this.onCommand(deviceUid, payload),
      onMessage: (message) => this.onUpstreamMessage(message),
    };
    this.linkServerUrl = pyStr(config.server_url);
    this.upstreamLink = options.createUpstream(
      {
        serverUrl: pyStr(config.server_url),
        gatewayId: pyStr(config.gateway_id),
        updateChannel: strOr(config.update_channel) || 'stable',
      },
      this.upstreamCallbacks,
    );
    this.udpCommands = new UdpCommandDispatcher({
      send: (data, to) => this.streamSocket.send(data, to),
      clock: this.clock,
      onDeliveryTimeout: (uid, payload) => this.onUdpDeliveryTimeout(uid, payload),
    });
    this.discovery = pyTruthy(config.discovery_enabled)
      ? new DiscoveryResponder({
          socket: options.findmeSocket,
          clock: this.clock,
          gatewayId: pyStr(config.gateway_id),
          gatewayName: pyStr(config.gateway_name),
          priority: pyInt(config.discovery_priority),
          udpPort: () => this.boundUdpPort(),
          discoveryPort: pyInt(config.listen_discovery_port),
          upstreamStatus: () => (this.upstreamLink.isConnected() ? 'online' : 'offline'),
          isDenied: (uid) => this.configStore.isDenied(uid),
          activeClaim: (uid) => this.state.activeClaimFor(uid),
          onRequest: (payload, addr, accepted, reason) => {
            this.state.recordFindmeRequest(payload, addr, accepted, reason);
            this.noteDevice(payload.device_uid, {
              ip: addr.ip,
              name: strOr(payload.device_name),
              hardware_model: strOr(payload.hardware_model),
              firmware_version: strOr(payload.firmware_version),
            });
            this.guard('ownership', () => this.observeAttachment(payload));
            if (accepted) {
              this.openStreamPath(payload.device_uid, addr.ip);
              this.noteRenewal(payload);
            }
            this.notify('findme', (o) => o.onFindmeRequest?.(payload, addr, accepted, reason));
          },
          offerPolicy: () => this.configStore.offerPolicy(),
          isManaged: (uid) => this.configStore.isManaged(uid),
          isReleased: (uid) => this.configStore.isReleased(uid),
          isOwned: (uid) => this.configStore.isOwned(uid),
          servedDevices: () => this.state.servingCount(),
          // The host the device streams to answers first and keeps it (see NON_OWNER_OFFER_DELAY_MS).
          isServing: (uid) => this.state.isServing(uid),
          nonOwnerDelayMs: options.findmeNonOwnerDelayMs ?? NON_OWNER_OFFER_DELAY_MS,
        })
      : null;

    this.updateControl.setRestartCallback(() => {
      // Ends this run; the host decides how to come back (Python's restart_event).
      this.restartRequested = true;
      this.host.requestRestart?.();
    });
    this.autoApplier = options.createAutoApplier(() => this.state.servingCount() === 0);
    this.commandHandler = new GatewayCommandHandler({
      operations: () => this.operations(),
      sendResult: (requestId, result) => this.upstreamLink.sendGatewayCommandResult(requestId, result),
      restart: () => this.updateControl.restart(),
      updateBlock: () => this.updateBlock(),
      afterCommand: () => this.pushStatusSoon(),
      clock: this.clock,
      logger: this.logger,
    });
  }

  /** This relay's id, or one it went by before (a device attached to that is attached here). */
  isOwnRelayId(id: string): boolean {
    return id === pyStr(this.configStore.snapshot().gateway_id) || this.configStore.previousGatewayIds().includes(id);
  }

  /** The relay a device last said it is attached to, when that is not this one ('' otherwise). */
  attachedTo(deviceUid: string): string {
    return this.attachedElsewhere.get(normalizeDeviceUid(deviceUid)) ?? '';
  }

  /**
   * One owner per device, decided by where the device is attached (its FindMe
   * `current_gateway_id`). For a device this relay owns that is attached to
   * another relay:
   *  - it attached there at the owner priority or above (`current_priority`,
   *    a claim included): that relay took it over. This one yields: the
   *    device stays managed, offered only as a fallback, no automatic reclaim.
   *  - below it (the owner was away and a relay that serves any device took
   *    it): this owner asks it back, at most every RECLAIM_COOLDOWN_MS.
   *  - no `current_priority` (firmware before it): treated as a takeover, the
   *    old behaviour, so two relays never trade the device.
   * A claim in flight or just completed (activeClaimFor, until its TTL) means
   * this relay is adopting the device right now: the device may still name
   * the relay it is leaving.
   */
  private observeAttachment(request: Dict): void {
    const uid = normalizeDeviceUid(request.device_uid);
    if (!uid) return;
    const current = strOr(request.current_gateway_id);
    if (!current || this.isOwnRelayId(current)) {
      this.attachedElsewhere.delete(uid);
      return;
    }
    this.attachedElsewhere.set(uid, current);
    if (!this.configStore.isOwned(uid) || this.configStore.isDenied(uid)) return;
    if (this.state.activeClaimFor(uid) !== null) return;
    const reported = request.current_priority;
    const fallback = typeof reported === 'number' && Number.isFinite(reported) && reported < MANAGED_OFFER_PRIORITY;
    if (fallback) {
      const now = this.clock.monotonicMs();
      const last = this.reclaimedAt.get(uid);
      if (last !== undefined && now - last < RECLAIM_COOLDOWN_MS) return;
      this.reclaimedAt.set(uid, now);
      this.logger.info(`${uid} is with fallback relay ${current}: taking it back`);
      void this.operations()
        .adopt(uid)
        .then(() => this.notify('reclaim', (o) => o.onReclaim?.(uid, current)))
        .catch((error: unknown) => this.logger.warn(`reclaim ${uid}: ${errorMessage(error)}`));
      return;
    }
    this.logger.info(`${uid} was taken over by ${current}`);
    void this.configStore
      .yieldDevice(uid)
      .then(() => this.notify('taken over', (o) => o.onTakenOver?.(uid, current)))
      .catch((error: unknown) => this.logger.warn(`yield ${uid}: ${errorMessage(error)}`));
  }

  /**
   * One byte from the stream socket to the stream port of a device this relay
   * just offered to but does not serve yet. A stateful firewall on this
   * computer (an unsigned app the OS firewall blocks, for one) drops a
   * device's unsolicited datagrams to 13250 -- heartbeats, the stream -- but
   * lets in replies to what this socket sent: FindMe kept working (this relay
   * sends on 22346) while the device, attached and renewing, never showed up
   * until a command went out on 13250. The device drops a datagram that is not
   * JSON or a TIME_RESP (ControlServer::serviceUdpCommand), every firmware so
   * far. At most every STREAM_PATH_INTERVAL_MS per device.
   */
  private openStreamPath(deviceUid: unknown, ip: string): void {
    const uid = normalizeDeviceUid(deviceUid);
    if (!uid || !ip || this.state.isServing(uid)) return;
    this.sendStreamPathByte(uid, ip, STREAM_PATH_INTERVAL_MS);
  }

  private sendStreamPathByte(uid: string, ip: string, intervalMs: number): void {
    const now = this.clock.monotonicMs();
    const last = this.streamPathOpenedAt.get(uid);
    if (last !== undefined && now - last < intervalMs) return;
    this.streamPathOpenedAt.set(uid, now);
    try {
      this.streamSocket.send(STREAM_PATH_BYTE, { ip, port: STREAM_PORT });
    } catch {
      // Not bound yet, or the send failed: tried again later.
    }
  }

  /** Keeps the path open for every device being served (see STREAM_PATH_KEEPALIVE_MS). */
  private keepStreamPaths(): void {
    for (const [uid, addr] of this.udpCommands.sessions) {
      if (this.state.isServing(uid)) this.sendStreamPathByte(uid, addr.ip, STREAM_PATH_KEEPALIVE_MS);
    }
  }

  /** A FindMe this relay answered: a lease renewal naming it, from a device it does not serve, is remembered. */
  private noteRenewal(payload: Dict): void {
    const uid = normalizeDeviceUid(payload.device_uid);
    if (!uid) return;
    const current = strOr(payload.current_gateway_id);
    if (!current || !this.isOwnRelayId(current) || this.state.isServing(uid)) {
      this.unservedRenewals.delete(uid);
      return;
    }
    const now = this.clock.monotonicMs();
    const entry = this.unservedRenewals.get(uid);
    if (entry === undefined) {
      this.unservedRenewals.set(uid, { since: now, last: now, warned: false });
      return;
    }
    entry.last = now;
    if (!entry.warned && this.streamBlocked(uid)) {
      entry.warned = true;
      this.logger.warn(
        `${uid} renews its lease with this relay but nothing it sends to UDP ${this.boundUdpPort()} arrives: ` +
          'a firewall on this computer may be blocking NH Studio',
      );
    }
  }

  /**
   * The device says it is attached here (it keeps renewing its FindMe lease
   * with this relay) yet none of its heartbeats or stream reached the stream
   * port for STREAM_BLOCKED_AFTER_MS: a firewall on this computer most likely
   * drops them. The UI says so.
   */
  streamBlocked(deviceUid: string): boolean {
    const uid = normalizeDeviceUid(deviceUid);
    const entry = this.unservedRenewals.get(uid);
    if (entry === undefined) return false;
    if (this.state.isServing(uid)) {
      this.unservedRenewals.delete(uid);
      return false;
    }
    const now = this.clock.monotonicMs();
    return now - entry.since >= STREAM_BLOCKED_AFTER_MS && now - entry.last <= STREAM_BLOCKED_AFTER_MS;
  }


  /** Remembers a managed device's address (GatewayConfigStore.noteDevice); a failed write is only logged. */
  private noteDevice(deviceUid: unknown, info: { ip?: string; name?: string; hardware_model?: string; firmware_version?: string }): void {
    const uid = normalizeDeviceUid(deviceUid);
    if (!uid) return;
    // A wired device's pseudo address means nothing once the cable is out.
    if (info.ip !== undefined && info.ip.startsWith(USB_ADDRESS_PREFIX)) {
      const { ip: _ip, ...rest } = info;
      if (Object.keys(rest).length === 0) return;
      info = rest;
    }
    try {
      this.configStore.noteDevice(uid, info, this.clock.nowMs())?.catch((error: unknown) => this.logger.warn(`device hint ${uid}: ${errorMessage(error)}`));
    } catch (error) {
      this.logger.warn(`device hint ${uid}: ${errorMessage(error)}`);
    }
  }

  /** Where a device can be reached now: its last FindMe, its command session, then the address remembered from before. */
  deviceAddress(deviceUid: string): string | null {
    const uid = normalizeDeviceUid(deviceUid);
    if (!uid) return null;
    return this.state.lastFindmeAddr(uid) ?? this.udpCommands.sessions.get(uid)?.ip ?? (this.configStore.deviceHint(uid)?.ip || null);
  }

  /** Managed devices that are not served here right now (denied and released ones left out). */
  private missingManaged(): string[] {
    return this.configStore
      .managedDevices()
      .filter((uid) => !this.configStore.isDenied(uid) && !this.configStore.isReleased(uid) && !this.state.isServing(uid));
  }

  /**
   * Probes for managed devices this relay does not serve (from the saved
   * list, so also right after a start, before any of them was heard): at once,
   * then every PROBE_INTERVAL_MS, slower after PROBE_BACKOFF_AFTER_MS.
   */
  private serviceProbes(now: number): void {
    if (this.discovery === null || !this.discovery.started) return;
    const missing = this.missingManaged();
    if (missing.length === 0) {
      this.missingSince = null;
      return;
    }
    if (this.missingSince === null) this.missingSince = now;
    const interval = now - this.missingSince >= PROBE_BACKOFF_AFTER_MS ? PROBE_SLOW_INTERVAL_MS : PROBE_INTERVAL_MS;
    if (this.lastProbeAt !== null && now - this.lastProbeAt < interval) return;
    this.lastProbeAt = now;
    const targets = missing.map((uid) => this.deviceAddress(uid)).filter((ip): ip is string => Boolean(ip));
    this.discovery.sendProbe(targets);
  }

  /** Replaces the observer (an engine attaches after building on the runtime). */
  setObserver(observer: GatewayRuntimeObserver | null): void {
    this.observer = observer ?? {};
  }

  private notify(what: string, fn: (observer: GatewayRuntimeObserver) => void): void {
    this.guard(`observer ${what}`, () => fn(this.observer));
  }

  /** The current upstream link (replaced when the Gateway ID changes). */
  get upstream(): UpstreamLink {
    return this.upstreamLink;
  }

  /** Whether the Gateway is enabled and its services are up. */
  get running(): boolean {
    return this.runtimeStarted;
  }

  /** Operations for the host's web UI; the same ones remote commands use. */
  operations(): GatewayOperations {
    return new GatewayOperations({
      configStore: this.configStore,
      state: this.state,
      upstream: this.upstreamLink,
      udpControl: this.udpCommands,
      discovery: this.discovery,
      updateControl: this.updateControl,
      onConfigSaved: (config) => this.applyRuntimeConfig(config),
      deviceAddress: (uid) => this.deviceAddress(uid),
      ...(this.options.adoptAddressWaitMs !== undefined ? { addressWaitMs: this.options.adoptAddressWaitMs } : {}),
      probeTargets: () =>
        this.configStore
          .managedDevices()
          .map((uid) => this.deviceAddress(uid))
          .filter((ip): ip is string => Boolean(ip)),
    });
  }

  /** Applies the saved config and starts the services if enabled. */
  async start(): Promise<void> {
    this.stopped = false;
    await this.applyRuntimeConfig(this.configStore.snapshot());
  }

  /** Stops every service (Python's finally block). The host then drops this runtime. */
  async stop(): Promise<void> {
    this.stopped = true;
    if (this.discovery !== null) this.discovery.started = false;
    this.runtimeStarted = false;
    await this.host.setServicesRunning?.({ udp: false, discovery: false });
    this.upstreamLink.stop();
  }

  /** apply_runtime_config: called at start and after every config save. */
  async applyRuntimeConfig(config: GatewayConfig): Promise<void> {
    const gatewayId = strOr(config.gateway_id);
    const channel = strOr(config.update_channel) || 'stable';
    let startNewLink = false;
    if (gatewayId !== this.upstreamLink.gatewayId) {
      // Python assigned upstream.gateway_id and reconnected (update_server);
      // with a read-only gatewayId the link is rebuilt instead.
      const wasRunning = this.runtimeStarted;
      if (wasRunning) this.upstreamLink.stop();
      this.linkServerUrl = pyStr(config.server_url);
      this.upstreamLink = this.options.createUpstream(
        { serverUrl: pyStr(config.server_url), gatewayId, updateChannel: channel },
        this.upstreamCallbacks,
      );
      startNewLink = wasRunning;
    }
    this.updateControl.setChannel(channel);
    this.upstreamLink.setUpdateChannel(channel);
    // Only a real change reconnects: every config save lands here (a renamed
    // device, a toggled switch), and dropping the link for those loses data.
    const serverUrl = pyStr(config.server_url);
    if (serverUrl !== this.linkServerUrl) {
      this.linkServerUrl = serverUrl;
      this.upstreamLink.updateServer(serverUrl);
    }
    if (this.discovery !== null) {
      this.discovery.gatewayId = gatewayId;
      this.discovery.gatewayName = strOr(config.gateway_name) || 'NH Gateway';
      this.discovery.priority = pyInt(pyGet(config, 'discovery_priority', 100));
    }
    const shouldRun = pyTruthy(config.enabled) && !this.stopped;
    if (shouldRun && !this.runtimeStarted) {
      this.upstreamLink.start();
      await this.host.setServicesRunning?.({ udp: true, discovery: this.discovery !== null });
      if (this.discovery !== null) this.discovery.started = true;
      this.runtimeStarted = true;
    } else if (!shouldRun && this.runtimeStarted) {
      if (this.discovery !== null) this.discovery.started = false;
      await this.host.setServicesRunning?.({ udp: false, discovery: false });
      this.upstreamLink.stop();
      this.runtimeStarted = false;
    } else if (startNewLink) {
      this.upstreamLink.start();
    }
    this.publishConsoleStatus(config);
  }

  // -- the main loop ---------------------------------------------------------

  /** One pass of main.py's loop; the host calls it every TICK_INTERVAL_MS. */
  async tick(): Promise<void> {
    if (this.stopped) return;
    const now = this.clock.monotonicMs();
    if (this.lastGatewayStatusAt === null || now - this.lastGatewayStatusAt >= GATEWAY_STATUS_INTERVAL_MS) {
      this.lastGatewayStatusAt = now;
      const config = this.configStore.snapshot();
      this.guard('gateway_status', () => this.upstreamLink.sendGatewayStatus(this.gatewayStatus(config)));
      this.publishConsoleStatus(config);
    }
    const checkInterval = Math.max(MIN_UPDATE_CHECK_INTERVAL_MS, this.updateControl.autoCheckIntervalMs);
    if (this.lastUpdateCheckAt === null || now - this.lastUpdateCheckAt >= checkInterval) {
      this.lastUpdateCheckAt = now;
      this.startUpdateCheck();
    }
    this.guard('auto_applier', () => this.autoApplier.service());
    // Python let an exception here (e.g. from the timeout callback's upstream
    // send) escape and end the main loop; one bad tick must not stop the Gateway.
    this.guard('udp_commands', () => this.udpCommands.service());
    this.guard('probes', () => this.serviceProbes(now));
    this.guard('stream_paths', () => this.keepStreamPaths());
    this.resultChunks.purge();
    await this.commandHandler.service();
  }

  /** Resolves when started remote commands have replied and a running update check is done (tests, shutdown). */
  async idle(): Promise<void> {
    await this.commandHandler.idle();
    if (this.updateCheck !== null) await this.updateCheck;
  }

  /**
   * Python ran check() inline, blocking the loop -- and with it command
   * resends and status pushes -- for up to the 12 s manifest timeout. Here it
   * runs in the background, at most one at a time.
   */
  private startUpdateCheck(): void {
    if (this.updateCheck !== null) return;
    this.updateCheck = (async () => {
      try {
        await this.updateControl.check(true);
      } catch (error) {
        this.logger.warn(`update check failed: ${errorMessage(error)}`);
      } finally {
        this.updateCheck = null;
      }
    })();
  }

  private guard(what: string, fn: () => void): void {
    try {
      fn();
    } catch (error) {
      this.logger.error(`${what}: ${errorMessage(error)}`);
    }
  }

  /** Sends gateway_status on the next tick (after a remote command). */
  pushStatusSoon(): void {
    this.lastGatewayStatusAt = null;
  }

  /**
   * The wired device's cable is gone (PROTOCOL.md 9): it is offline here
   * until it comes back over Wi-Fi (FindMe), and no longer `link: usb`.
   */
  wiredDetached(deviceUid: string): void {
    const uid = normalizeDeviceUid(deviceUid);
    if (!uid) return;
    this.state.recordWiredDetached(uid);
    this.arduinoHosts.delete(uid);
    this.pushStatusSoon();
  }

  updateBlock(): Json {
    return this.updateControl.updateBlock(this.autoApplier.status());
  }

  boundUdpPort(): number {
    return pyInt(this.host.boundUdpPort?.() ?? this.configStore.snapshot().listen_udp_port);
  }

  private listenDiscoveryPort(config: GatewayConfig): number {
    if (this.discovery !== null) return pyInt(this.host.boundDiscoveryPort?.() ?? this.discovery.discoveryPort);
    return pyInt(pyGet(config, 'listen_discovery_port', 22346));
  }

  /** The gateway_status payload; field names are what the Backend and the Desktop read. */
  gatewayStatus(config: GatewayConfig = this.configStore.snapshot()): Json {
    return {
      gateway_name: pyGet(config, 'gateway_name', 'NH Gateway'),
      gateway_id: pyGet(config, 'gateway_id', ''),
      enabled: pyTruthy(config.enabled),
      version: pyGet(this.updateControl.state(), 'current_version', ''),
      update_channel: pyGet(config, 'update_channel', 'stable'),
      target_mode: pyGet(config, 'target_mode', ''),
      server_url: pyGet(config, 'server_url', ''),
      listen_udp_port: this.boundUdpPort(),
      listen_discovery_port: this.listenDiscoveryPort(config),
      upstream: this.upstreamLink.status(),
      udp_control: this.udpCommands.snapshot(),
      state: this.state.snapshot((pyGet(config, 'denied_devices', []) as unknown[]) ?? []),
      update: this.updateBlock(),
      // Off: the Desktop shows the Gateway read-only.
      remote_management: pyTruthy(pyGet(config, 'remote_management', true)),
      // New in the TS Gateway: which host it runs on (the phone hotspot reports "android").
      platform: this.platform,
    };
  }

  /** console-status.json contents (console_runtime.write_console_status). */
  consoleStatus(config: GatewayConfig = this.configStore.snapshot()): Json {
    const upstreamState = this.upstreamLink.status();
    const updateState = this.updateControl.state();
    return {
      enabled: pyTruthy(config.enabled),
      gateway_id: strOr(config.gateway_id),
      gateway_name: strOr(config.gateway_name) || 'NH Gateway',
      server_url: strOr(config.server_url),
      target_mode: strOr(config.target_mode),
      web_ui_url: `http://127.0.0.1:${pyInt(pyGet(config, 'listen_web_port', 5052))}`,
      listen_udp_port: this.boundUdpPort(),
      listen_discovery_port: this.listenDiscoveryPort(config),
      upstream_connected: pyTruthy(upstreamState.connected),
      required_update: pyTruthy(updateState.required_update),
      latest_gateway_version: strOr(updateState.latest_gateway_version),
      current_version: strOr(updateState.current_version),
    };
  }

  private publishConsoleStatus(config: GatewayConfig): void {
    if (this.host.publishConsoleStatus === undefined) return;
    this.guard('console_status', () => this.host.publishConsoleStatus!(this.consoleStatus(config)));
  }

  // -- upstream -> devices ---------------------------------------------------

  /** A `command` from the Backend for one device. */
  onCommand(deviceUid: string, payload: Json): void {
    const normalizedUid = normalizeDeviceUid(deviceUid);
    if (this.commandExpired(payload)) {
      this.upstreamLink.sendDeviceMessage('result', {
        device_uid: deviceUid,
        request_id: pyGet(payload, 'request_id', ''),
        command: pyGet(payload, 'command', ''),
        status: 'error',
        message: 'command_expired',
      });
      return;
    }
    let handled = false;
    this.notify('command', (o) => {
      handled = o.onUpstreamCommand?.(normalizedUid, payload) === true;
    });
    if (handled) return;
    if (this.udpCommands.sendCommand(normalizedUid, payload)) return;
    this.upstreamLink.sendDeviceMessage('result', {
      device_uid: normalizedUid,
      request_id: pyGet(payload, 'request_id', ''),
      command: pyGet(payload, 'command', ''),
      status: 'error',
      message: 'device_not_connected_to_gateway',
    });
  }

  private commandExpired(payload: Json): boolean {
    let expiresAtMs = 0;
    try {
      expiresAtMs = pyInt(pyOr(payload.expires_at_ms, 0));
    } catch {
      expiresAtMs = 0;
    }
    return Boolean(expiresAtMs && Math.floor(this.clock.nowMs()) > expiresAtMs);
  }

  private onUdpDeliveryTimeout(deviceUid: string, payload: Dict): void {
    if (strOr(payload.command) === 'findme_switch_gateway') {
      const claimId = strOr(payload.claim_id);
      if (claimId) this.state.failClaimDelivery(claimId, 'switch_command_delivery_timeout');
    }
    this.upstreamLink.sendDeviceMessage('result', {
      device_uid: deviceUid,
      request_id: pyGet(payload, 'request_id', ''),
      command: pyGet(payload, 'command', ''),
      status: 'error',
      message: 'command_delivery_timeout',
    });
    this.notify('delivery_timeout', (o) => o.onDeliveryTimeout?.(deviceUid, payload));
  }

  /** Every other upstream JSON message. */
  onUpstreamMessage(message: Json): void {
    if (this.commandHandler.handleMessage(message)) return;
    if (message.type === 'gateway_hello_ack') {
      this.updateControl.setServerLatestVersion(strOr(message.latest_gateway_version));
    }
    if (message.type === 'gateway_claim_update') {
      const claimId = strOr(message.claim_id);
      if (claimId) {
        this.state.updateClaim(claimId, {
          state: strOr(message.state) || 'updated',
          last_error: strOr(pyOr(message.error, message.message, '')),
        });
      }
    }
  }

  // -- devices -> upstream ---------------------------------------------------

  /** A FindMe datagram (port 22346). */
  onFindmePacket(data: Uint8Array, from: Address): void {
    if (this.discovery === null || !this.discovery.started) return;
    try {
      this.discovery.handleDatagram(data, from);
    } catch (error) {
      this.logger.warn(`findme: ${errorMessage(error)}`);
    }
  }

  /**
   * A datagram on the stream port (13250). `rxEpochUs` is the receive time
   * the host captured as close to recvfrom() as it can (the Android host
   * stamps it natively); it is t2 of a device's time request.
   */
  onUdpPacket(payload: Uint8Array, from: Address, rxEpochUs?: number): void {
    // First thing after the receive: t2 of a time request.
    const rx = rxEpochUs ?? this.clock.nowEpochUs();
    if (!this.runtimeStarted) return;
    try {
      this.demux(payload, from, rx);
    } catch (error) {
      // In Python an exception here ended the UDP receive thread for good
      // (e.g. a non-numeric `ack`); drop the one datagram instead.
      this.logger.warn(`udp packet from ${from.ip}:${from.port}: ${errorMessage(error)}`);
    }
  }

  private demux(payload: Uint8Array, addr: Address, rxEpochUs: number): void {
    if (isTimeRequest(payload)) {
      // Answered here, never forwarded: devices sync their clocks to this Gateway.
      const response = buildTimeResponse(payload, rxEpochUs, () => this.clock.nowEpochUs());
      if (response !== null) {
        try {
          this.streamSocket.send(response, addr);
        } catch {
          // The device times out and asks again.
        }
      }
      return;
    }
    if (looksLikeJson(payload)) {
      this.handleUdpControl(payload, addr);
      return;
    }
    const isArduino = isStreamPacket(payload);
    const isHeartbeat = isHeartbeatPacket(payload);
    // The loose UID (magic + length only), as main.py routed: a truncated or
    // future-version packet still reaches its device's session.
    const deviceUid = looseDeviceUid(payload);
    // Under offer_policy "managed" a device this host does not manage (or
    // released) is neither served nor relayed: it is only "nearby".
    const denied = Boolean(deviceUid && (this.configStore.isDenied(deviceUid) || this.notOurs(deviceUid)));
    const sameArduinoPeer = this.arduinoHosts.get(deviceUid) === addr.ip;
    const wired = addr.ip.startsWith(USB_ADDRESS_PREFIX);
    let attached = false;
    if (isHeartbeat && deviceUid && !denied) {
      attached = true;
      // Every 5 s: the address it streams from is the one to remember (cheap unless it changed).
      this.noteDevice(deviceUid, { ip: addr.ip });
      this.arduinoHosts.set(deviceUid, addr.ip);
      this.udpCommands.setSession(deviceUid, addr);
      this.state.recordHeartbeat(
        deviceUid,
        { device_uid: deviceUid, device_name: `NHOS-${deviceUid}`, protocol: PROTOCOL, transport_path: 'arduino_heartbeat' },
        addr,
      );
    } else if (
      isArduino &&
      deviceUid &&
      !denied &&
      (this.state.findmeAllowsStream(deviceUid, addr) || sameArduinoPeer)
    ) {
      attached = true;
      this.arduinoHosts.set(deviceUid, addr.ip);
      this.udpCommands.setSession(deviceUid, addr);
      this.state.recordControl(
        deviceUid,
        'status',
        { device_uid: deviceUid, device_name: `NHOS-${deviceUid}`, protocol: PROTOCOL, transport_path: 'arduino_udp' },
        addr,
        true,
      );
    }
    // A complete stream packet is forwarded with or without a FindMe
    // attachment (a device streaming here picked this Gateway; attachment
    // only gates the session/roster update above). An incomplete one only
    // while the device is being served.
    const serving = Boolean(deviceUid && (isArduino || this.state.isServing(deviceUid)));
    const forwarded = Boolean(deviceUid && !denied && serving && !isHeartbeat && this.forwards(deviceUid));
    if (deviceUid && !isHeartbeat) this.state.recordUdpPacket(deviceUid, payload.length, forwarded);
    if (forwarded) this.upstreamLink.sendPacket(payload);
    if (deviceUid && !this.configStore.isDenied(deviceUid)) {
      const kind = isHeartbeat ? 'heartbeat' : isArduino ? 'stream' : 'other';
      this.notify('packet', (o) => o.onDevicePacket?.(deviceUid, payload, addr, { kind, attached, forwarded }));
    }
  }

  /** Replaces the forwardPolicy option; null forwards every device. */
  setForwardPolicy(policy: ((deviceUid: string) => boolean) | null): void {
    this.forwardPolicy = policy;
  }

  private forwards(deviceUid: string): boolean {
    if (this.forwardPolicy === null) return true;
    try {
      return this.forwardPolicy(deviceUid);
    } catch {
      return true;
    }
  }

  /** Under "managed": a device not managed here, or released. Always false under "all". */
  private notOurs(deviceUid: string): boolean {
    return (
      this.configStore.offerPolicy() === 'managed' &&
      (!this.configStore.isManaged(deviceUid) || this.configStore.isReleased(deviceUid))
    );
  }

  /** A JSON control frame from a device (hello/status/update_progress/result/ack/result_chunk). */
  private handleUdpControl(payload: Uint8Array, addr: Address): void {
    let decoded: unknown;
    try {
      // Floats kept (JsonFloat), so the relay sends 1.0 as the Python Gateway did.
      decoded = decodeJsonLine(payload, false, parseJsonKeepFloats);
    } catch {
      return;
    }
    if (!isPlainObject(decoded)) return;
    const pieceUid =
      normalizeDeviceUid(decoded.device_uid) ||
      normalizeDeviceUid(dictOr(decoded.payload).device_uid) ||
      normalizeDeviceUid(dictOr(decoded.payload).device_id);
    try {
      this.relayControl(decoded, addr);
    } finally {
      if (pieceUid && !this.configStore.isDenied(pieceUid)) {
        this.notify('datagram', (o) => o.onControlDatagram?.(pieceUid, payload, addr));
      }
    }
  }

  private relayControl(decoded: Dict, addr: Address): void {
    let frame: Dict = decoded;
    if (strOr(frame.type) === RESULT_CHUNK_TYPE) {
      // Oversized results arrive in chunks; nothing happens until the last one is in.
      const assembled = this.resultChunks.add(frame);
      if (assembled === null) return;
      frame = assembled as unknown as Dict;
    }
    const framePayload = dictOr(frame.payload);
    const deviceUid =
      normalizeDeviceUid(frame.device_uid) ||
      normalizeDeviceUid(framePayload.device_uid) ||
      normalizeDeviceUid(framePayload.device_id);
    if (!deviceUid || this.configStore.isDenied(deviceUid)) return;
    this.udpCommands.setSession(deviceUid, addr);
    const messageType = strOr(frame.type);
    const data: Dict = { ...framePayload };
    setDefault(data, 'device_uid', deviceUid);
    setDefault(data, 'request_id', pyGet(frame, 'request_id', ''));
    setDefault(data, 'received_at_ms', Math.floor(this.clock.nowMs()));
    if (messageType === 'ack') {
      this.udpCommands.handleAck(deviceUid, frame);
      return;
    }
    if (!RELAYED_CONTROL_TYPES.includes(messageType)) return;
    // Under "managed", a device that is not ours is not taken on by its
    // status; only replies (to a command this host sent, e.g. a release's
    // findme_discover) still go through.
    if (messageType !== 'result' && this.notOurs(deviceUid)) return;
    if (messageType === 'result') {
      if ('cmd' in data && !('command' in data)) data.command = data.cmd;
      if ('ok' in data && !('status' in data)) data.status = pyTruthy(data.ok) ? 'ok' : 'error';
      setDefault(data, 'transport_path', 'arduino_udp');
      this.udpCommands.handleResult(deviceUid, data);
    }
    // On this relay's USB cable (PROTOCOL.md 9): the server shows the device as wired.
    if (addr.ip.startsWith(USB_ADDRESS_PREFIX)) data.link = 'usb';
    this.state.recordControl(deviceUid, messageType, data, addr, true, this.upstreamLink.gatewayId);
    if (this.forwards(deviceUid)) this.upstreamLink.sendDeviceMessage(messageType, data);
    this.notify('message', (o) => o.onDeviceMessage?.(messageType, data, addr));
  }
}
