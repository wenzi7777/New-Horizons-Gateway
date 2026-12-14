import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import type { UsbDriverState } from '../../src/shared/areas/app';
import { CP210X_DRIVER, encodePowerShell, missingSerialGroup, UsbDriverService, type RunResult } from '../../src/main/app/usbDriver';

function setup(options: { platform?: string; stored?: string[]; run?: () => RunResult; groups?: number[]; etcGroup?: string } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'nh-usbdrv-'));
  const store = join(dir, 'FileRepository');
  mkdirSync(store);
  for (const name of options.stored ?? []) mkdirSync(join(store, name));
  const etcGroupFile = join(dir, 'group');
  writeFileSync(etcGroupFile, options.etcGroup ?? '');
  const states: UsbDriverState[] = [];
  const calls: string[][] = [];
  const opened: string[] = [];
  const service = new UsbDriverService({
    platform: options.platform ?? 'win32',
    run: async (_file, args) => {
      calls.push(args);
      return options.run ? options.run() : { code: 0, stdout: 'COUNT 0', stderr: '' };
    },
    driverStoreDir: store,
    openExternal: (url) => void opened.push(url),
    onChange: (state) => states.push(state),
    groups: () => options.groups ?? [],
    etcGroupFile,
  });
  return { service, states, calls, opened };
}

describe('UsbDriverService', () => {
  it('needs no driver on macOS', async () => {
    const { service, calls } = setup({ platform: 'darwin' });
    expect(await service.refresh()).toMatchObject({ needed: false, installed: true, linuxGroup: '' });
    expect(calls).toEqual([]);
  });

  it('counts driverless devices only while the driver is missing (Windows)', async () => {
    const missing = setup({ run: () => ({ code: 0, stdout: 'COUNT 2\r\n', stderr: '' }) });
    expect(await missing.service.refresh()).toMatchObject({ installed: false, checked: true, waitingDevices: 2 });
    expect(Buffer.from(missing.calls[0]!.at(-1)!, 'base64').toString('utf16le')).toContain('VID_10C4');

    const present = setup({ stored: ['silabser.inf_amd64_0123456789abcdef'] });
    expect(await present.service.refresh()).toMatchObject({ installed: true, waitingDevices: 0 });
    expect(present.calls).toEqual([]);
  });

  it('opens Silicon Labs’ page', () => {
    const { service, opened } = setup();
    service.openDownloadPage();
    expect(opened).toEqual([CP210X_DRIVER.pageUrl]);
  });

  it('tells a Linux user outside dialout', async () => {
    const etcGroup = 'root:x:0:\ndialout:x:20:\nuucp:x:10:\n';
    expect((await setup({ platform: 'linux', etcGroup, groups: [1000] }).service.refresh()).linuxGroup).toBe('dialout');
    expect((await setup({ platform: 'linux', etcGroup, groups: [1000, 20] }).service.refresh()).linuxGroup).toBe('');
  });
});

describe('helpers', () => {
  it('picks the serial group of the distribution', () => {
    expect(missingSerialGroup('uucp:x:14:\n', [1000])).toBe('uucp');
    expect(missingSerialGroup('uucp:x:14:\n', [14])).toBe('');
    expect(missingSerialGroup('wheel:x:10:\n', [1000])).toBe('');
    expect(Buffer.from(encodePowerShell('ä'), 'base64').toString('utf16le')).toBe('ä');
  });
});
