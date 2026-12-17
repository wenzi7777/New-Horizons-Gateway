// NH IDE's Device tab: which devices it may debug, where a fault points in
// app.nhs, the app_list {outputs} values and the live event list.
import { describe, expect, it } from 'vitest';

import { parseAppOutputs } from '../../src/renderer/areas/apps/lib/deviceApps';
import { deviceTargetState, faultLocation, mergeEvents, streamEventEntry } from '../../src/renderer/areas/apps/lib/ideDevice';

const device = (over: Partial<{ online: boolean; devMode: { enabled: boolean } | undefined; firmwareVersion: string }>) => ({
  online: true,
  devMode: { enabled: true } as { enabled: boolean } | undefined,
  firmwareVersion: 'v2.7.0',
  ...over,
});

describe('NH IDE target devices', () => {
  it('only a device with the developer option on can be picked', () => {
    expect(deviceTargetState(device({}), 'v2.0.0')).toBe('ok');
    expect(deviceTargetState(device({ devMode: { enabled: false } }), 'v2.0.0')).toBe('dev_mode_off');
  });

  it('offline and firmware without the option (or too old for the build) are not pickable', () => {
    expect(deviceTargetState(device({ online: false }), null)).toBe('offline');
    expect(deviceTargetState(device({ devMode: undefined }), null)).toBe('firmware');
    expect(deviceTargetState(device({ firmwareVersion: 'v2.7.0' }), 'v2.8.0')).toBe('firmware');
    expect(deviceTargetState(device({ firmwareVersion: 'unknown' }), 'v2.8.0')).toBe('ok');
  });
});

describe('NH IDE fault location', () => {
  const lines: [number, number, number][] = [
    [0, 3, 1],
    [6, 5, 3],
    [14, 9, 7],
  ];

  it('maps a fault pc to app.nhs:line:col and the line to reveal', () => {
    expect(faultLocation('app.nhs', lines, 8)).toEqual({ text: 'app.nhs:5:3', line: 5 });
    expect(faultLocation('app.nhs', lines, 40)).toEqual({ text: 'app.nhs:9:7', line: 9 });
  });

  it('falls back to the bare pc without a line map', () => {
    expect(faultLocation('app.nhs', null, 8)).toEqual({ text: 'pc 8', line: null });
    expect(faultLocation('app.nhs', [], undefined)).toEqual({ text: 'pc ?', line: null });
  });
});

describe('NH IDE variables (app_list {outputs})', () => {
  const reply = {
    ok: true,
    data: {
      apps: [
        { name: 'other', state: 'running', state_detail: { package: 'other' } },
        {
          name: 'demo',
          state: 'running',
          state_detail: {
            package: 'demo',
            outputs: [
              { op: 'let', result: 12.5, bool: false },
              { op: 'threshold', result: 1, bool: true },
              { op: 'add', result: 3, bool: false },
            ],
          },
        },
      ],
    },
  };

  it('names each node from the package symbols, #i past their end', () => {
    const values = parseAppOutputs(reply, 'demo', [{ name: 'count' }, { name: 'pressed', type: 'boolean' }]);
    expect(values).toEqual([
      { index: 0, name: 'count', op: 'let', type: 'number', result: 12.5, bool: false },
      { index: 1, name: 'pressed', op: 'threshold', type: 'boolean', result: 1, bool: true },
      { index: 2, name: '#2', op: 'add', type: 'number', result: 3, bool: false },
    ]);
  });

  it('is null when the device did not include outputs for that app', () => {
    expect(parseAppOutputs(reply, 'other')).toBeNull();
    expect(parseAppOutputs(reply, 'missing')).toBeNull();
    expect(parseAppOutputs(null, 'demo')).toBeNull();
  });
});

describe('NH IDE console events', () => {
  const event = (seq: number) => streamEventEntry({ seq, frame_seq: seq * 10, ms: seq, app: 'demo', event: 'log', detail: `n=${seq}`, value: seq });

  it('keeps stream fields and the optional value', () => {
    expect(event(4)).toEqual({ seq: 4, frameSeq: 40, ms: 4, app: 'demo', event: 'log', detail: 'n=4', value: 4 });
    expect('value' in streamEventEntry({ seq: 1, frame_seq: 1, ms: 1, app: 'demo', event: 'killed', detail: '' })).toBe(false);
  });

  it('merges stream and gap-fill pages by seq, in order, capped', () => {
    const merged = mergeEvents([event(1), event(3)], [event(2), event(3), event(5)]);
    expect(merged.map((e) => e.seq)).toEqual([1, 2, 3, 5]);
    expect(mergeEvents(merged, [event(6)], 3).map((e) => e.seq)).toEqual([3, 5, 6]);
  });
});
