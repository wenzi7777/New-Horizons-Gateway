import { describe, expect, it } from 'vitest';

import { boardFamily, boardVersion, portLabel, shortDeviceId, WIRED_TILE_H, wiredScene, wiredTileLayout } from '../src/wiredScene';

describe('wiredScene', () => {
  it('draws the real TIA-CTL boards and a generic one otherwise', () => {
    for (const [model, id] of [
      ['TIA-CTL v1.0.F 2026.4', 'v10f'],
      ['TIA-CTL v1.5.F 2026.7', 'v15f'],
      ['TIA-CTL v2.0.F 2026.10', 'v20f'],
    ] as const) {
      const scene = wiredScene(model);
      expect(scene.generic).toBe(false);
      expect(scene.art.id).toBe(id);
      // The plug comes down from above: the port sits on the top edge.
      expect(scene.usb.y).toBeLessThan(1);
      expect(scene.statusLeds.length).toBeGreaterThan(0);
      expect(scene.module).not.toBeNull();
    }
    const gcu = wiredScene('TIA-CTL v2.3.D GCU LTS');
    expect(gcu.generic).toBe(true);
    expect(gcu.art.id).toBe('generic');
    expect(gcu.usb.y).toBeLessThan(1);
    expect(wiredScene(null).generic).toBe(true);
  });

  it('writes the board version, family, short id and port', () => {
    expect(boardVersion('TIA-CTL v2.0.F 2026.10')).toBe('v2.0.F');
    expect(boardVersion('TIA-CTL v2.3.D GCU LTS')).toBe('v2.3.D');
    expect(boardVersion('TIA-CTL v2.1 GCU LTS')).toBe('v2.1');
    expect(boardVersion('mystery')).toBe('');
    expect(boardFamily('TIA-CTL v1.5.F')).toBe('TIA-CTL');
    expect(boardFamily('VD-CTL/R v1.0.F')).toBe('TIA-CTL');
    expect(boardFamily('TIA-CTL v2.1 GCU LTS')).toBe('GCU');
    expect(shortDeviceId('3CDC7545CCD0')).toBe('45CCD0');
    expect(portLabel('/dev/cu.usbmodem1101')).toBe('usbmodem1101');
    expect(portLabel('/dev/ttyACM0')).toBe('ACM0');
    expect(portLabel('COM5')).toBe('COM5');
  });
});

describe('wiredTileLayout', () => {
  it('puts the text right of the board and is wide enough for the version', () => {
    for (const model of ['TIA-CTL v2.0.F', 'TIA-CTL v1.0.F', 'GCU v2.3D LTS', null]) {
      const tile = wiredTileLayout(model);
      expect(tile.textX).toBeGreaterThan(tile.placed.right);
      expect(tile.width).toBeGreaterThanOrEqual(tile.textX + 40);
      expect(tile.placed.bottom).toBeLessThanOrEqual(WIRED_TILE_H);
    }
    // "v2.0.F" at 19 px needs ~70 units after the board.
    const v20 = wiredTileLayout('TIA-CTL v2.0.F');
    expect(v20.width - v20.textX).toBeGreaterThanOrEqual(70);
  });
});
