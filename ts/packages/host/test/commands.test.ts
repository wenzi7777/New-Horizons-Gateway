import { describe, expect, it } from 'vitest';
import { rfbMeasuredOnUsbPower } from '../src/commands';

describe('rfbMeasuredOnUsbPower', () => {
  it('reads usb_power or the warning, bare or wrapped', () => {
    expect(rfbMeasuredOnUsbPower({ usb_power: true })).toBe(true);
    expect(rfbMeasuredOnUsbPower({ data: { warnings: ['usb_power_connected'] } })).toBe(true);
    expect(rfbMeasuredOnUsbPower({ usb_power: false, warnings: ['adc_read_failed_rows'] })).toBe(false);
    // Firmware before v2.6 says nothing: no warning.
    expect(rfbMeasuredOnUsbPower({ rows: [] })).toBe(false);
    expect(rfbMeasuredOnUsbPower(null)).toBe(false);
  });
});
