// NH IDE's runs as the main process keeps them (asked about on quit), and
// how a run is stopped on quit: app_deactivate in maintenance mode.
import { describe, expect, it } from 'vitest';

import { deactivateIdeRun, IdeRunList } from '../../src/main/areas/apps';

describe('IdeRunList', () => {
  it('keeps one run per device and app, newest last', () => {
    const runs = new IdeRunList();
    runs.add({ uid: 'A', appId: 'pedometer', device: 'NHOS-A' });
    runs.add({ uid: 'B', appId: 'pedometer', device: 'NHOS-B' });
    runs.add({ uid: 'A', appId: 'pedometer', device: 'NHOS-A2' });
    expect(runs.list()).toEqual([
      { uid: 'B', appId: 'pedometer', device: 'NHOS-B' },
      { uid: 'A', appId: 'pedometer', device: 'NHOS-A2' },
    ]);
    runs.remove('B', 'pedometer');
    runs.remove('A', 'other');
    expect(runs.list().map((run) => run.uid)).toEqual(['A']);
  });

  it('refuses a run without a device or an app', () => {
    const runs = new IdeRunList();
    expect(() => runs.add({ uid: '', appId: 'x' })).toThrow('invalid_uid');
    expect(() => runs.add({ uid: 'A' })).toThrow('invalid_app_id');
    expect(() => runs.add(null)).toThrow();
    expect(runs.list()).toEqual([]);
  });
});

describe('deactivateIdeRun', () => {
  const recorder = (replies: Record<string, { ok: boolean; message: string }> = {}) => {
    const sent: string[] = [];
    const send = async (_uid: string, payload: Record<string, unknown>) => {
      sent.push(String(payload.command));
      return replies[String(payload.command)] ?? { ok: true, message: '' };
    };
    return { sent, send };
  };

  it('enters and leaves maintenance around app_deactivate', async () => {
    const { sent, send } = recorder();
    await deactivateIdeRun(send, { uid: 'A', appId: 'pedometer' }, false);
    expect(sent).toEqual(['enter_maintenance', 'app_deactivate', 'exit_maintenance']);
  });

  it('leaves a maintenance it did not enter alone', async () => {
    const { sent, send } = recorder();
    await deactivateIdeRun(send, { uid: 'A', appId: 'pedometer' }, true);
    expect(sent).toEqual(['app_deactivate']);
  });

  it('takes an app that is already stopped as stopped, and still leaves maintenance on a failure', async () => {
    const stopped = recorder({ app_deactivate: { ok: false, message: 'app_not_active' } });
    await deactivateIdeRun(stopped.send, { uid: 'A', appId: 'x' }, false);
    const failing = recorder({ app_deactivate: { ok: false, message: 'busy' } });
    await expect(deactivateIdeRun(failing.send, { uid: 'A', appId: 'x' }, false)).rejects.toThrow('busy');
    expect(failing.sent).toEqual(['enter_maintenance', 'app_deactivate', 'exit_maintenance']);
  });
});
