// The seam between the app host (AppHost: the engine, the platform's
// HostNative, files, the server link) and an app's UI. HostStore is the full
// interface, designed for NH Studio; NH Pocket's screens use a subset of it
// (apps/pocket/src/host/contract.ts PocketStore). Values here are plain JSON
// (no PyFloat): the host converts engine records with plainJson() before
// handing them out.

import type { Locale, ThemeMode } from '@nhgw/ui-tokens';
import type { MagCalibration } from './magCalibration';
import type { RfbBoardState } from './rfbLayout';

export type ConnectionState = 'offline' | 'connecting' | 'online';
export type ServerTarget = 'production' | 'local' | 'manual';
export type SyncPolicy = 'manual' | 'auto' | 'wifi_only';

/** Which app the host runs in: reported upstream as client_type and in recordings' meta. */
export type HostClientType = 'studio' | 'pocket';

export interface HostSettings {
  /** Relay id shown on the server (gateway_id). The field keeps its first (Pocket) name. */
  pocketId: string;
  displayName: string;
  serverTarget: ServerTarget;
  manualUrl: string;
  /** Relay managed devices to the server while connected. */
  relayEnabled: boolean;
  /** "managed" (default): only devices added here; "all": every device that asks. */
  offerPolicy: 'managed' | 'all';
  /** Recording upload; the upload itself arrives with the sync phase. */
  syncPolicy: SyncPolicy;
  theme: ThemeMode;
  /** 'system' follows the OS language. */
  locale: Locale | 'system';
  /** 'modern': the board illustration with callouts (default); 'classic': the plain cards. */
  uiStyle: UiStyle;
  /** Use boards plugged in by USB (default on). Off: no board is opened and the wired marker is hidden. */
  wiredEnabled: boolean;
}

export type UiStyle = 'modern' | 'classic';

export interface BatteryView {
  percent: number | null;
  charging: boolean;
  /** status.power.charger_present: USB-C power seen; absent when the device doesn't report it. */
  usbPower?: boolean;
  /** status.power.charge_state as sent (charging / charge_done / not_charging). */
  chargeState?: string;
  /** Time left from the gauge's rate (status.battery.rate); absent when it can't be told. */
  estimate?: BatteryEstimate;
}

/** Same rule as the Desktop's estimateBatteryTime (lib/batteryProfile.ts). */
export type BatteryEstimate = { kind: 'remaining' | 'until_full'; minutes: number } | { kind: 'full' };

export interface DeviceView {
  uid: string;
  /** Nickname if set, else the device's own name, else NHOS-<UID>. */
  displayName: string;
  nickname: string;
  group: string;
  online: boolean;
  /** "normal" | "maintenance" | "safe" … as the device reports it. */
  mode: string;
  hardwareModel: string;
  firmwareVersion: string;
  battery: BatteryView | null;
  /** Frames per second received from the device, last second. */
  fps: number;
  matrix: { rows: number; cols: number } | null;
  recording: { enabled: boolean; finishing: boolean; error: string };
  lastSeenMs: number | null;
  /** TIA-CTL v2.0.F: its Vref DAC and range; null (or absent) on a board without one. */
  vref?: VrefView | null;
  /** status.matrix_layout: the analog (row) and select (column) GPIOs in matrix order; null before the first status. */
  pins?: { analog: number[]; select: number[] } | null;
  /**
   * Another relay took this device over (it is in yielded_devices) and it is
   * not streaming here. It stays listed; adopting it again takes it back.
   */
  takenOver?: boolean;
  /** The relay it is attached to now, when its FindMe said so ('' when unknown). */
  takenOverBy?: string;
  /**
   * The device keeps renewing its FindMe lease with this relay, but nothing
   * it streams reaches it: a firewall on this computer most likely blocks
   * the app (GatewayRuntime.streamBlocked).
   */
  streamBlocked?: boolean;
  /**
   * status.magnetometer, on firmware that has the switch (v2.4+): whether it
   * is on and its calibration as reported -- what a device list needs for the
   * calibration reminder (magnetometerHint). Absent on older firmware and on
   * boards without one.
   */
  magnetometer?: MagnetometerView;
  /**
   * Developer mode (status `dev_mode`), on firmware that has it: NH IDE may
   * install and debug apps on the device, and app log() lines arrive as
   * `log` events. Absent on older firmware.
   */
  devMode?: DevModeView;
}

export interface DevModeView {
  enabled: boolean;
}

export interface MagnetometerView {
  enabled: boolean;
  model: string;
  /** 'disabled' | 'blocked' (GCU: the IMU hosting it is off) | 'ready' | 'error'. */
  state: string;
  /** status.magnetometer.calibration, as the device reports it. */
  calibration: Record<string, unknown>;
}

/** Where a Vref sits against the GPIO45 boot strap (see vrefZone in views.ts). */
export type VrefZone = 'auto' | 'safe' | 'raised' | 'near' | 'risk' | 'unknown';
/** raw = ADC mV; conductance = µS from the measured Rfb; auto = conductance with smart Vref (firmware v2.2+). */
export type RangeMode = 'raw' | 'conductance' | 'auto';

export interface VrefView {
  mv: number | null;
  zone: VrefZone;
  limitMv: number | null;
  mode: RangeMode;
  /** 'uS' in conductance / auto; the mV calibration is then not applied. */
  outputUnit: 'mV' | 'uS';
  /** Smart Vref's own ceiling (min of the limit and 750 mV). */
  autoCeilingMv: number | null;
  autoSteps: number | null;
  leakCompensation: boolean;
  /** Rows with a measured Rfb, of `rfbRows`; the range modes need at least one. */
  rfbMeasuredRows: number;
  /** Rows with rfb_measure's per-Vref calibration table (null: firmware before it). */
  calTableRows: number | null;
  /** The range modes (conductance, smart Vref) are available: a calibration
   *  table, or on firmware before it a measured Rfb. */
  calibrated: boolean;
  rfbRows: number;
  rfbMedianOhm: number | null;
  /** rfb_measure's finding per row ('ok', 'no_feedback', ...; 'unknown' = never measured). */
  rfbStatus: string[];
  /** Rfb0-13 on the back of the board: soldered or not (rfbLayout.ts). */
  rfbBoard: RfbBoardState[];
  saturatedRows: number | null;
  calibrationOn: boolean;
}

export interface NearbyDeviceView {
  uid: string;
  name: string;
  ip: string;
  /** Set when the device said it is attached to another relay; adopting it takes it over from there. */
  attachedTo: string;
  lastSeenMs: number;
}

/**
 * One app event from the device's stream (the app_event TLV), in the shape the
 * `app_events` command reports: what NH IDE's console shows live.
 */
export interface StreamAppEvent {
  /** Device-wide event sequence (gaps = events the stream lost; repair with app_events {since_seq}). */
  seq: number;
  frame_seq: number;
  ms: number;
  app: string;
  event: string;
  detail: string;
  value?: number;
}

export interface LiveFrame {
  uid: string;
  /** Calibrated values P1..Pn in device order (row-major for the matrix). */
  values: number[];
  rows: number;
  cols: number;
  timestampMs: number;
  fps: number;
  /** IMU readings (x, y, z) when the frame carried them. */
  gyro?: number[];
  acc?: number[];
  /** Magnetometer (x, y, z in µT) when the board has one and it reported. */
  mag?: number[];
  /** TIA-CTL v2.0.F: how this frame was read (the range TLV, Vref included); absent on other boards. */
  range?: { unit: 'mV' | 'uS'; auto: boolean; vref_mv: number; saturated_rows: number };
}

export interface RecordingSummary {
  /** Stable id: the folder path relative to the data root. */
  id: string;
  uid: string;
  deviceName: string;
  startedAtMs: number;
  durationMs: number;
  frames: number;
  bytes: number;
  inProgress: boolean;
  syncState: 'local' | 'uploading' | 'synced';
}

/** What the analysis screen needs to open a recording: file sizes and the parsed .meta.json. */
export interface RecordingAnalysisInfo {
  /** Bytes of the data CSV (0 when missing). */
  dataBytes: number;
  eventsBytes: number;
  meta: Record<string, unknown> | null;
}

/** One slice of a recording file; decode with a streaming TextDecoder (a slice can end inside a character). */
export interface RecordingChunk {
  data: Uint8Array;
  nextOffset: number;
  done: boolean;
  totalBytes: number;
}

export interface RecordingTimeline {
  /** Up to 240 buckets of summed pressure, min and max per bucket. */
  buckets: { min: number; max: number }[];
  durationMs: number;
  lostFrames: number;
  gaps: number;
  events: { atMs: number; label: string }[];
}

export interface HostStatus {
  serviceRunning: boolean;
  /** Why the UDP service is not serving although started (e.g. a port held by another Gateway/Studio/Desktop); '' when fine. */
  serviceError: string;
  upstream: ConnectionState;
  /** The server refused this app's token (revoked, or the server was reset): sign in again. */
  authRejected: boolean;
  serverUrl: string;
  /** IPv4 addresses of this phone / computer, for the device setup hint. */
  addresses: { name: string; address: string }[];
  batteryOptimizationIgnored: boolean | null;
  /** FindMe requests seen since start; 0 for a while hints at client isolation. */
  findmeRequests: number;
  /** Running for 60 s with Wi-Fi up and no FindMe at all. */
  isolationSuspected: boolean;
  storage: { freeBytes: number; recordingsBytes: number };
}

export interface CommandOutcome {
  ok: boolean;
  /** Error code or the device's message. */
  message: string;
  data: unknown;
}

/** Commands the UI offers; the host maps them to device payloads. */
export type QuickCommand =
  | { kind: 'status' }
  | { kind: 'reboot' }
  | { kind: 'enter_maintenance' }
  | { kind: 'exit_maintenance' }
  | { kind: 'scan_rate'; fps: 60 | 90 }
  | { kind: 'tare' }
  | { kind: 'tare_clear' }
  /** v2.0.F: switch the range mode, keeping the reference Rfb and leak setting unless given. */
  | { kind: 'range_mode'; mode?: RangeMode; leakCompensation?: boolean }
  /** v2.0.F: Vref back to its safe 330 mV. */
  | { kind: 'vref_reset' }
  /** v2.0.F: measure each row's Rfb (about 1.5 s). */
  | { kind: 'rfb_measure' }
  /** The matrix pins, in matrix order (the IO Visualizer's apply). */
  | { kind: 'matrix_layout'; analogPins: number[]; selectPins: number[] }
  /** The magnetometer switch and/or its calibration reminder (days, 0 = never). */
  | { kind: 'mag'; enabled?: boolean; calIntervalDays?: number }
  /** Store a calibration from the wizard; nowMs is the host's wall clock (calibrated_at_ms). */
  | { kind: 'mag_calibration'; calibration: MagCalibration; nowMs: number }
  | { kind: 'mag_calibration_clear' }
  /** Developer mode: the device's debug port for the nhos CLI (persisted on the device). */
  | { kind: 'dev_mode'; enabled: boolean };

/** The engine's full record of one device and its last status (plain JSON), for settings pages. */
export interface DeviceDetail {
  record: Record<string, unknown>;
  status: Record<string, unknown>;
}

/** A recording folder zipped to a temp file (exportZip); the caller moves or shares it. */
export interface ExportedZip {
  /** Absolute path of the zip. */
  path: string;
  /** `<UID>_<YYYYMMDD>_<HHMMSS>.zip` */
  name: string;
}

/**
 * The one wired (USB) device (PROTOCOL.md 9). `attachCount` grows with every
 * cable plugged in: the UI plays its insert animation when it changes.
 */
export interface WiredView {
  /** Whether this platform can do USB serial at all. */
  supported: boolean;
  /**
   * none: nothing plugged in; attaching: port opening / waiting for the
   * device's hello; ready; lost: no answer for 3 s (cable loose, device
   * busy); error: the port could not be opened (`error`).
   */
  phase: 'none' | 'attaching' | 'ready' | 'lost' | 'error';
  /** The wired link is turned on (setup wizard / settings); off: no board is opened. */
  enabled: boolean;
  attachCount: number;
  /** Other boards plugged in, waiting: one wired device at a time. */
  waiting: number;
  port: { id: string; name: string } | null;
  device: {
    uid: string;
    name: string;
    model: string;
    firmware: string;
    /** What the device uses when unplugged: wifi_udp or espnow. */
    bootTransport: string;
    nativeUsb: boolean;
    maxRateBps: number;
  } | null;
  /** Relay this device's data to the server. */
  forward: boolean;
  /** Keep the board's charger off while wired (the host's setting). */
  pauseCharge: boolean;
  /** What the device reports. */
  chargePaused: boolean;
  /** Sensor packets arriving over the cable now. */
  streaming: boolean;
  /** Readings are disturbed while on USB (the board says so): suggest wireless. */
  noisy: boolean;
  error: string;
  /**
   * The last recording stopped because the device moved between the cable
   * and wireless (plugged in or unplugged mid-recording). `seq` grows with
   * each: the app shows a notice once per seq.
   */
  recordingStopped: WiredRecordingStopped | null;
}

export interface WiredRecordingStopped {
  seq: number;
  reason: 'plugged' | 'unplugged';
  uid: string;
  name: string;
}

export interface HostStore {
  /** Any change to status, settings, devices, nearby or recordings (coalesced, at most every 250 ms). */
  subscribe(listener: () => void): () => void;
  status(): HostStatus;
  settings(): HostSettings;
  devices(): DeviceView[];
  nearby(): NearbyDeviceView[];
  recordings(): RecordingSummary[];
  /** Full engine records of the devices in devices(), by UID. */
  deviceDetails(): Record<string, DeviceDetail>;

  /** Live frames for one device, at most ~20 per second. */
  subscribeLive(uid: string, listener: (frame: LiveFrame) => void): () => void;
  /**
   * Every app event the device streams, as it arrives -- never throttled or
   * coalesced (a dropped event is a lost log line or fault). Called once per
   * frame that carries events.
   */
  subscribeAppEvents(uid: string, listener: (events: StreamAppEvent[]) => void): () => void;

  start(): Promise<void>;
  stop(): Promise<void>;
  updateSettings(patch: Partial<HostSettings>): Promise<void>;

  adopt(uid: string): Promise<CommandOutcome>;
  release(uid: string): Promise<CommandOutcome>;
  /**
   * Broadcasts a FindMe probe: every device on the network answers this host
   * directly (unicast), even one attached to another relay, so it shows under
   * Nearby. For networks whose access point does not pass the devices' own
   * broadcasts between Wi-Fi clients.
   */
  discoverNearby(): Promise<CommandOutcome>;
  setNickname(uid: string, nickname: string): Promise<void>;
  setGroup(uid: string, group: string): Promise<void>;
  run(uid: string, command: QuickCommand): Promise<CommandOutcome>;
  /** Any device command payload, validated by the engine like the Desktop's terminal; waits for the device's result. */
  sendCommand(uid: string, payload: Record<string, unknown>): Promise<CommandOutcome>;
  setRecording(uid: string, on: boolean): Promise<CommandOutcome>;

  timeline(recordingId: string): Promise<RecordingTimeline>;
  /** The sizes of a recording's CSV files and its meta, for the analysis screen. */
  recordingAnalysisInfo(recordingId: string): Promise<RecordingAnalysisInfo>;
  /** A slice of a recording's data or events CSV (at most `length` bytes from `offset`). */
  readRecordingChunk(recordingId: string, file: 'data' | 'events', offset: number, length: number): Promise<RecordingChunk>;
  /** Zips the recording folder (without its raw capture) to a temp file. */
  exportZip(recordingId: string): Promise<ExportedZip>;
  /** exportZip, then the host's share callback (Pocket: the Android share sheet). */
  exportRecording(recordingId: string): Promise<void>;
  deleteRecording(recordingId: string): Promise<void>;

  requestIgnoreBatteryOptimizations(): void;

  /** The wired (USB) device; changes are notified like status(). */
  wired(): WiredView;
  setWiredForward(on: boolean): Promise<void>;
  setWiredPauseCharge(pause: boolean): Promise<void>;
  /** Closes the link; the board is left alone until it is plugged in again. */
  disconnectWired(): void;
  /** Tries the port(s) again after disconnectWired() or an error. */
  reconnectWired(): void;
  /** The wired device's own console lines (plain-text log between frames), newest last. */
  wiredLog(): string[];
}
