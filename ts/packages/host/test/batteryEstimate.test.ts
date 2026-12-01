import { describe, expect, it } from 'vitest';

import { batteryDurationLabel, batteryOf } from '../src/views';

const entry = (battery: Record<string, unknown>, chargeState = 'not_charging') => ({
  last_status: { battery: { battery_present: true, soc_centi_percent: 5000, ...battery }, power: { charge_state: chargeState } },
});

describe('battery estimate', () => {
  it('time to empty while discharging (rate in 0.01 %/h)', () => {
    expect(batteryOf(entry({ rate: -2000 }))?.estimate).toEqual({ kind: 'remaining', minutes: 150 });
  });
  it('time to full while charging', () => {
    expect(batteryOf(entry({ rate: 5000 }, 'charging'))?.estimate).toEqual({ kind: 'until_full', minutes: 60 });
  });
  it('full when charge_done', () => {
    expect(batteryOf(entry({}, 'charge_done'))?.estimate).toEqual({ kind: 'full' });
  });
  it('none without a usable rate, a present battery, or a valid sample', () => {
    expect(batteryOf(entry({}))?.estimate).toBeUndefined();
    expect(batteryOf(entry({ rate: 5 }))?.estimate).toBeUndefined();
    expect(batteryOf(entry({ rate: 2000 }))?.estimate).toBeUndefined();
    expect(batteryOf(entry({ rate: -2000, battery_present: false }))?.estimate).toBeUndefined();
    expect(batteryOf(entry({ rate: -2000, sample_valid: false }))?.estimate).toBeUndefined();
    expect(batteryOf(entry({ rate: -2000, gauge_sync_state: 'syncing' }))?.estimate).toBeUndefined();
  });
  it('duration label', () => {
    expect(batteryDurationLabel(90)).toBe('1h 30m');
    expect(batteryDurationLabel(120)).toBe('2h');
    expect(batteryDurationLabel(45)).toBe('45m');
  });
});
