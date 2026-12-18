// Small device wording helpers shared by the device screens.
import type { WifiAddress } from '@nhgw/host';
import type { DeviceView } from '../host/contract';
import type { Key } from '../i18n/strings';

type T = (key: Key, vars?: Readonly<Record<string, unknown>>) => string;

export function modeLabel(t: T, mode: string): string {
  if (mode === 'normal' || mode === '') return t('modeNormal');
  if (mode === 'maintenance') return t('modeMaintenance');
  if (mode === 'safe') return t('modeSafe');
  return mode;
}

/** A device's address for the connection callout and the technical details; null when its status has none. */
export function addressLabel(t: T, address: WifiAddress | null): string | null {
  if (address === null) return null;
  if (address.kind === 'setup') return t('addressSetupAp');
  if (address.kind === 'wired') return t('addressWired');
  return address.rssi !== null ? `${address.ip} · ${address.rssi} dBm` : address.ip;
}

export function batteryLabel(t: T, device: Pick<DeviceView, 'battery'>): string | null {
  const b = device.battery;
  if (!b || b.percent === null) return null;
  return b.charging ? `${b.percent}% · ${t('batteryCharging')}` : `${b.percent}%`;
}
