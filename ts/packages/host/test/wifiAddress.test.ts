import { describe, expect, it } from 'vitest';
import { wifiAddressOf } from '../src/wifiSetup';

const wifi = (w: Record<string, unknown>) => ({ wifi: { connected: false, setup_active: false, wired: false, rssi: 0, ip: '', ...w } });

describe('wifiAddressOf', () => {
  it('gives the LAN address and RSSI of a connected device', () => {
    expect(wifiAddressOf(wifi({ connected: true, ip: '192.168.10.41', rssi: -58 }))).toEqual({ kind: 'ip', ip: '192.168.10.41', rssi: -58 });
  });

  it('leaves out an RSSI the device did not report', () => {
    expect(wifiAddressOf(wifi({ connected: true, ip: '10.0.0.5', rssi: 0 }))).toEqual({ kind: 'ip', ip: '10.0.0.5', rssi: null });
  });

  it('never shows the setup AP address as the LAN address', () => {
    expect(wifiAddressOf(wifi({ setup_active: true, ip: '192.168.4.1' }))).toEqual({ kind: 'setup' });
  });

  it('says wired while on the USB cable', () => {
    expect(wifiAddressOf(wifi({ wired: true, connected: true, ip: '192.168.10.41' }))).toEqual({ kind: 'wired' });
  });

  it('is null without an address or a wifi block', () => {
    expect(wifiAddressOf(wifi({ ip: '192.168.4.1' }))).toBeNull();
    expect(wifiAddressOf(wifi({ connected: true, ip: '0.0.0.0' }))).toBeNull();
    expect(wifiAddressOf({})).toBeNull();
    expect(wifiAddressOf(null)).toBeNull();
  });
});
