// Setting a device's Wi-Fi up over the USB cable (Studio and Pocket): the
// `wifi_scan` reply, the device's `wifi` status block and the payloads.
// The device answers `wifi_scan {refresh:true}` at once with its last list
// and `scanning: true`; the app polls without refresh until scanning ends.

export type WifiNetwork = { ssid: string; rssi: number; open: boolean };
export type WifiScan = { scanning: boolean; networks: WifiNetwork[] };
export type WifiState = { connected: boolean; ip: string; rssi: number; setupActive: boolean };

/** How often the app asks again while the device is scanning. */
export const WIFI_SCAN_POLL_MS = 800;

function rec(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/** The `data` of a wifi_scan result (strongest first, one entry per SSID). */
export function parseWifiScan(data: unknown): WifiScan {
  const d = rec(data);
  const networks: WifiNetwork[] = [];
  const seen = new Set<string>();
  for (const item of Array.isArray(d.networks) ? d.networks : []) {
    const n = rec(item);
    const ssid = typeof n.ssid === 'string' ? n.ssid : '';
    if (!ssid || seen.has(ssid)) continue;
    seen.add(ssid);
    networks.push({ ssid, rssi: Number(n.rssi) || 0, open: n.open === true });
  }
  networks.sort((a, b) => b.rssi - a.rssi);
  return { scanning: d.scanning === true, networks };
}

/** The `wifi` block of a device status (or of a set_wifi result). */
export function wifiStateOf(value: unknown): WifiState | null {
  const w = rec(value);
  if (typeof w.connected !== 'boolean') return null;
  return { connected: w.connected, ip: typeof w.ip === 'string' ? w.ip : '', rssi: Number(w.rssi) || 0, setupActive: w.setup_active === true };
}

/** 0..4 bars for an RSSI in dBm. */
export function wifiBars(rssi: number): number {
  if (rssi >= -55) return 4;
  if (rssi >= -65) return 3;
  if (rssi >= -75) return 2;
  if (rssi >= -85) return 1;
  return 0;
}

export function wifiScanCommand(refresh: boolean): Record<string, unknown> {
  return { command: 'wifi_scan', refresh };
}

export function setWifiCommand(ssid: string, password: string): Record<string, unknown> {
  return { command: 'set_wifi', ssid, password };
}

/** What the device uses when not on the cable. Takes effect after a restart. */
export type BootTransport = 'wifi_udp' | 'espnow';

export function setTransportCommand(mode: BootTransport): Record<string, unknown> {
  return { command: 'set_transport', mode, hub_mac: '' };
}

/** The saved boot transport from a device status (`config.transport.mode`). */
export function bootTransportOf(status: unknown): BootTransport | null {
  const mode = rec(rec(rec(status).config).transport).mode;
  return mode === 'wifi_udp' || mode === 'espnow' ? mode : null;
}
