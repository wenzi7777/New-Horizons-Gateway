// NH IDE's Device tab: run the current build on a real device and debug it
// there, over the device's normal connection (no separate port or tool).
// The device must have its developer option on (device settings → Apps).
//
// Run = the usual install (maintenance, upload, app_install replace, with the
// capability consent) → app_activate → a debug session: this app's events
// live (the host's app-event channel, never throttled; gaps filled from
// app_events {since_seq}), its named values (app_list {outputs:<id>}) and
// what it draws (app_view), polled about once a second. Stop = app_deactivate.
//
// The app stays installed and active on the device until it is stopped, so a
// run is reported to the main process (apps area ideRuns): it outlives this
// panel (another project, another page, a closed window), the panel takes it
// back up when it shows this app again (if the device says it still runs),
// and quitting Studio asks whether to stop it.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Bug, Play, Settings2, Square, Trash2 } from 'lucide-react';

import { Notice } from '../../../components/ui';
import { formatRoute } from '../../../lib/navigation';
import { useStudio } from '../../../state/studio';
import { appsApi, errorCode } from '../api';
import type { AppPackage } from '../lib/appLibrary';
import {
  appErrorKey,
  appEventView,
  formatCpu,
  isUnknownCommand,
  parseAppEvents,
  parseAppList,
  parseAppOutputs,
  parseAppView,
  type AppEventEntry,
  type AppOutputValue,
  type AppViewState,
  type InstalledApp,
} from '../lib/deviceApps';
import { commandRunner, isMaintenance, resultFailure, withMaintenance } from '../lib/deviceCommand';
import { deviceTargetState, faultLocation, mergeEvents, streamEventEntry, type DeviceTargetState } from '../lib/ideDevice';
import { SeqGapTracker } from '../lib/sdkEmulator';
import { useAdaptivePoll } from '../lib/useAdaptivePoll';
import { compileSource, type Analysis, type AppSymbol, type LineMapEntry } from '../sdk/lib/index.mjs';
import { useAppsT } from '../strings';
import { AppInstallDialog } from './AppInstallDialog';
import { LoadBadge } from './deviceApps/AppParts';
import { LedDot, OledPanel, StripPixels } from './IndicatorViews';

type Props = {
  analysis: Analysis;
  source: string;
  /** The source's file name in fault locations ("app.nhs"). */
  filename: string;
  cellCount: number;
  onRevealLine: (line: number) => void;
  onMarkLines: (lines: Set<number>) => void;
  go: (path: string[]) => void;
};

/** What a run was built from: the line map and names belong to the installed package. */
type Build = { appId: string; lines: LineMapEntry[]; symbols: AppSymbol[]; source: string };
type Session = Build & { uid: string };

const openDeviceSettings = (uid: string) => {
  window.location.hash = formatRoute({ area: 'devices', uid, tab: 'settings', section: 'apps' });
};

export function DevicePanel({ analysis, source, filename, cellCount, onRevealLine, onMarkLines, go }: Props) {
  const t = useAppsT();
  const { api, snapshot } = useStudio();
  const client = useMemo(() => appsApi(api), [api]);
  const devices = useMemo(() => snapshot?.devices ?? [], [snapshot?.devices]);
  const minOs = analysis.validation?.minOs ?? null;
  const appId = String(analysis.package?.manifest?.id ?? '');

  const candidates = useMemo(
    () => devices.map((device) => ({ device, state: deviceTargetState(device, minOs) })).sort((a, b) => Number(a.state !== 'ok') - Number(b.state !== 'ok') || a.device.displayName.localeCompare(b.device.displayName)),
    [devices, minOs],
  );
  const [pickedUid, setPickedUid] = useState('');
  const [session, setSession] = useState<Session | null>(null);
  const [running, setRunning] = useState(false);
  const [installPkg, setInstallPkg] = useState<AppPackage | null>(null);
  const pendingBuild = useRef<Build | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [events, setEvents] = useState<AppEventEntry[]>([]);
  const [unrecovered, setUnrecovered] = useState(0);
  const [outputs, setOutputs] = useState<AppOutputValue[] | null>(null);
  const [runtime, setRuntime] = useState<InstalledApp | null>(null);
  const [view, setView] = useState<AppViewState | null>(null);
  const [viewUnsupported, setViewUnsupported] = useState(false);
  const [faultLine, setFaultLine] = useState<number | null>(null);

  const usable = candidates.filter((item) => item.state === 'ok');
  const selectedUid = session?.uid ?? (candidates.some((item) => item.device.uid === pickedUid && item.state === 'ok') ? pickedUid : usable[0]?.device.uid ?? '');
  const sessionDevice = session ? devices.find((device) => device.uid === session.uid) ?? null : null;
  const online = sessionDevice?.online === true;

  // One pipe per device; the polls skip while an action (run, stop) uses it.
  const runner = useMemo(() => (selectedUid ? commandRunner(api.sendCommand.bind(api), selectedUid) : null), [api, selectedUid]);
  const actions = useRef(0);

  const describe = (raw: string) => {
    const key = appErrorKey(raw);
    return key ? t(key) : raw;
  };

  // The marked line follows the session's fault; nothing is marked without one.
  useEffect(() => {
    onMarkLines(faultLine === null ? new Set() : new Set([faultLine]));
  }, [faultLine, onMarkLines]);
  useEffect(() => () => onMarkLines(new Set()), [onMarkLines]);

  // --- a run left going: taken back up when this app's panel shows again ---
  const sessionRef = useRef(session);
  sessionRef.current = session;
  useEffect(() => {
    if (!appId || analysis.kind !== 'flow') return undefined;
    let alive = true;
    void (async () => {
      const run = (await client.ideRuns().catch(() => [])).find((item) => item.appId === appId);
      if (!alive || !run || sessionRef.current) return;
      const queue = commandRunner(api.sendCommand.bind(api), run.uid);
      const listed = (await queue({ command: 'app_list' }).catch(() => null))?.result ?? null;
      if (!alive || sessionRef.current) return;
      if (!listed || resultFailure(listed)) return; // offline or busy: ask again next time
      const active = parseAppList(listed).some((app) => app.name === appId || app.packageId === appId);
      if (!active) {
        void client.removeIdeRun(run.uid, appId).catch(() => undefined);
        return;
      }
      let build: Build = { appId, lines: [], symbols: [], source };
      try {
        const compiled = compileSource(source, { cellCount });
        build = { appId, lines: compiled.debug.lines, symbols: compiled.package.symbols, source };
      } catch {
        // The source no longer compiles: still the run, without a line map.
      }
      setSession({ ...build, uid: run.uid });
      setRunning(true);
    })();
    return () => {
      alive = false;
    };
    // Once per app shown; source and cellCount are read as they are then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, client, appId, analysis.kind]);

  // --- console: the stream's events for this app, gaps filled from the device ---
  const runnerRef = useRef(runner);
  runnerRef.current = runner;
  useEffect(() => {
    if (!session) return undefined;
    const tracker = new SeqGapTracker();
    let alive = true;
    const fill = async (afterSeq: number, beforeSeq: number, skipped: number) => {
      const queue = runnerRef.current;
      if (!queue) return;
      const page = parseAppEvents((await queue({ command: 'app_events', since_seq: afterSeq })).result);
      if (!alive) return;
      const inGap = page.events.filter((event) => event.seq > afterSeq && event.seq < beforeSeq);
      if (inGap.length < skipped) setUnrecovered((count) => count + skipped - inGap.length);
      const mine = inGap.filter((event) => event.app === session.appId);
      if (mine.length) setEvents((current) => mergeEvents(current, mine));
    };
    const off = api.subscribeAppEvents(session.uid, (batch) => {
      const mine: AppEventEntry[] = [];
      for (const event of batch) {
        // Seqs count every app's events on the device, so gaps are found before filtering.
        const skipped = tracker.observe(event.seq);
        if (skipped > 0) void fill(event.seq - skipped - 1, event.seq, skipped).catch(() => setUnrecovered((count) => count + skipped));
        if (event.app === session.appId) mine.push(streamEventEntry(event));
      }
      if (mine.length) setEvents((current) => mergeEvents(current, mine));
    });
    return () => {
      alive = false;
      off();
    };
  }, [api, session]);

  // --- variables and output, about once a second while it runs ---
  useAdaptivePoll(
    Boolean(session && running && online && runner),
    async () => {
      if (!session || !runner) return false;
      const listed = (await runner({ command: 'app_list', outputs: session.appId })).result;
      if (!listed) return false;
      if (!resultFailure(listed)) {
        setOutputs(parseAppOutputs(listed, session.appId, session.symbols));
        setRuntime(parseAppList(listed).find((app) => app.name === session.appId || app.packageId === session.appId) ?? null);
      }
      if (!viewUnsupported) {
        const viewed = (await runner({ command: 'app_view' })).result;
        if (viewed && isUnknownCommand(viewed)) setViewUnsupported(true);
        else if (viewed && !resultFailure(viewed)) setView(parseAppView(viewed));
      }
      return true;
    },
    { paused: () => actions.current > 0 },
  );

  const act = useCallback(async (work: () => Promise<void>) => {
    actions.current += 1;
    setBusy(true);
    setError('');
    try {
      await work();
    } catch (caught) {
      setError(errorCode(caught));
    } finally {
      actions.current -= 1;
      setBusy(false);
    }
  }, []);

  const run = () =>
    act(async () => {
      if (!analysis.ok || !analysis.bytes || analysis.kind !== 'flow') return;
      // The line map is compiled from the same source as the bytes, here, so it matches what gets installed.
      const compiled = compileSource(source, { cellCount });
      pendingBuild.current = { appId, lines: compiled.debug.lines, symbols: compiled.package.symbols, source };
      setInstallPkg(await client.validatePackageBytes(analysis.bytes));
    });

  const startSession = (uid: string) =>
    act(async () => {
      const build = pendingBuild.current;
      if (!build) return;
      const device = devices.find((item) => item.uid === uid);
      setSession({ ...build, uid });
      setEvents([]);
      setUnrecovered(0);
      setOutputs(null);
      setRuntime(null);
      setView(null);
      setFaultLine(null);
      setRunning(false);
      const queue = commandRunner(api.sendCommand.bind(api), uid);
      const activated = await withMaintenance(queue, isMaintenance(device?.mode), 'apps', () => queue({ command: 'app_activate', id: build.appId }));
      const failure = resultFailure(activated.result);
      // A replaced package may still be active: that is the state Run wants.
      if (failure && !/already/.test(failure)) throw new Error(describe(failure));
      setRunning(true);
      void client.addIdeRun({ uid, appId: build.appId, device: device?.displayName ?? uid }).catch(() => undefined);
    });

  const stop = () =>
    act(async () => {
      if (!session || !runner) return;
      const deactivated = await withMaintenance(runner, isMaintenance(sessionDevice?.mode), 'apps', () => runner({ command: 'app_deactivate', id: session.appId }));
      const failure = resultFailure(deactivated.result);
      if (failure && !/not_active|already/.test(failure)) throw new Error(describe(failure));
      setRunning(false);
      void client.removeIdeRun(session.uid, session.appId).catch(() => undefined);
    });

  /** Stop, then take the package off the device: nothing of this run is left there. */
  const stopAndUninstall = () =>
    act(async () => {
      if (!session || !runner) return;
      await withMaintenance(runner, isMaintenance(sessionDevice?.mode), 'apps', async () => {
        const deactivated = resultFailure((await runner({ command: 'app_deactivate', id: session.appId })).result);
        if (deactivated && !/not_active|already/.test(deactivated)) throw new Error(describe(deactivated));
        const removed = resultFailure((await runner({ command: 'app_uninstall', id: session.appId })).result);
        if (removed && !/unknown_package/.test(removed)) throw new Error(describe(removed));
      });
      void client.removeIdeRun(session.uid, session.appId).catch(() => undefined);
      endSession();
    });

  const endSession = () => {
    setSession(null);
    setRunning(false);
    setFaultLine(null);
  };

  const revealFault = (line: number | null) => {
    if (line === null) return;
    setFaultLine(line);
    onRevealLine(line);
  };

  const stateText = (state: DeviceTargetState, firmware: string) =>
    state === 'offline' ? t('ideDeviceOffline') : state === 'dev_mode_off' ? t('ideDeviceDevModeOff') : state === 'firmware' ? t('ideDeviceFirmware', { minOs: minOs ?? '', firmware: firmware || '-' }) : t('ideDeviceReady');

  if (analysis.kind !== 'flow') return <div className="sdk-panel-body"><p className="sdk-hint">{t('ideDeviceFlowOnly')}</p></div>;

  const stale = session !== null && session.source !== source;
  const rows = (view?.oled.rows ?? []).map((row) => (row && session && row.app === session.appId ? row : null));
  const ledRequest = view?.statusLed.request && session && view.statusLed.request.app === session.appId ? view.statusLed.request : null;
  const strip = view?.extLed.owner === 'app' && view.extLed.pixels && view.extLed.count > 0 ? view.extLed.pixels : null;
  const load = session ? view?.load?.apps.find((entry) => entry.name === session.appId) ?? runtime?.load ?? null : null;
  const runtimeFault = runtime?.state === 'faulted' && session ? faultLocation(filename, session.lines, runtime.faultPc) : null;

  return (
    <div className="sdk-panel-body">
      <p className="sdk-hint">{t('ideDeviceHint')}</p>

      <section className="sdk-section">
        <h3>{t('ideDeviceTarget')}</h3>
        {candidates.length ? (
          <div className="apps-device-picks" role="radiogroup" aria-label={t('ideDeviceTarget')}>
            {candidates.map(({ device, state }) => (
              <div key={device.uid} className="ide-device-pick">
                <button
                  type="button"
                  role="radio"
                  aria-checked={selectedUid === device.uid}
                  disabled={state !== 'ok' || session !== null}
                  className={`apps-device-pick${selectedUid === device.uid ? ' selected' : ''}`}
                  onClick={() => setPickedUid(device.uid)}
                >
                  <strong>{device.displayName}</strong>
                  <span className="muted mono">{device.firmwareVersion || '-'}</span>
                  <span className={state === 'ok' ? 'muted' : 'apps-blocker'}>{stateText(state, device.firmwareVersion)}</span>
                </button>
                {state === 'dev_mode_off' ? (
                  <button type="button" className="button ghost tiny" onClick={() => openDeviceSettings(device.uid)}>
                    <Settings2 size={13} aria-hidden="true" />
                    {t('ideDeviceOpenSettings')}
                  </button>
                ) : null}
              </div>
            ))}
          </div>
        ) : (
          <p className="empty">{t('ideDeviceNone')}</p>
        )}
      </section>

      {error ? <Notice kind="error">{error}</Notice> : null}
      {!analysis.ok ? <p className="sdk-hint">{t('ideDeviceBuildErrors')}</p> : null}

      <div className="sdk-export">
        {session && running ? (
          <button type="button" className="button" disabled={busy || !online} onClick={() => void stop()}>
            <Square size={14} aria-hidden="true" />
            {t('ideDeviceStop')}
          </button>
        ) : null}
        {session ? (
          <button type="button" className="button ghost" disabled={busy || !online} onClick={() => void stopAndUninstall()}>
            <Trash2 size={14} aria-hidden="true" />
            {t(running ? 'ideDeviceStopUninstall' : 'ideDeviceUninstall')}
          </button>
        ) : null}
        <button type="button" className="button primary" disabled={busy || !analysis.ok || !selectedUid || (session !== null && !online)} onClick={() => void run()}>
          <Play size={14} aria-hidden="true" />
          {session ? t('ideDeviceRunAgain') : t('ideDeviceRun')}
        </button>
        {session && !running ? (
          <button type="button" className="button ghost" disabled={busy} onClick={endSession}>
            {t('ideDeviceEnd')}
          </button>
        ) : null}
      </div>

      {session ? (
        <>
          <p className="sdk-hint" role="status">
            <Bug size={13} aria-hidden="true" /> {t(running ? 'ideDeviceRunning' : 'ideDeviceStopped', { app: session.appId, device: sessionDevice?.displayName ?? session.uid })}
          </p>
          {running ? <p className="sdk-hint">{t('ideDeviceStaysNote')}</p> : null}
          {stale ? <Notice kind="warning">{t('ideDeviceStale')}</Notice> : null}
          {runtimeFault ? (
            <Notice kind="error">
              {t('ideDeviceFaulted')}{' '}
              <button type="button" className="ide-fault-link" disabled={runtimeFault.line === null} onClick={() => revealFault(runtimeFault.line)}>
                {runtimeFault.text}
              </button>
            </Notice>
          ) : null}

          <section className="sdk-section">
            <div className="ide-section-head">
              <h3>{t('ideConsole')}</h3>
              <button type="button" className="button ghost tiny" disabled={!events.length} onClick={() => setEvents([])}>
                <Trash2 size={13} aria-hidden="true" />
                {t('ideConsoleClear')}
              </button>
            </div>
            {unrecovered > 0 ? <p className="sdk-hint">{t('ideConsoleMissed', { count: unrecovered })}</p> : null}
            <ol className="apps-events ide-console" aria-live="polite">
              {events.map((event) => {
                const shown = appEventView(event);
                const where = event.event === 'fault' ? faultLocation(filename, session.lines, event.value) : null;
                return (
                  <li key={event.seq} className={shown.name === 'log' || shown.name === 'fault' ? `apps-event-${shown.name}` : undefined}>
                    <span className="mono muted">#{event.seq}</span>
                    <strong>{shown.name}</strong>
                    {shown.detail ? <span className={shown.name === 'log' ? 'apps-event-log-text' : 'tag'}>{shown.detail}</span> : null}
                    {where ? (
                      <button type="button" className="ide-fault-link" disabled={where.line === null} onClick={() => revealFault(where.line)}>
                        {where.text}
                      </button>
                    ) : shown.value ? (
                      <em>{shown.value}</em>
                    ) : null}
                  </li>
                );
              })}
              {!events.length ? <li className="empty">{t('ideConsoleEmpty')}</li> : null}
            </ol>
          </section>

          <section className="sdk-section">
            <h3>{t('ideVariables')}</h3>
            {outputs && outputs.length ? (
              <table className="sdk-table">
                <thead>
                  <tr>
                    <th>{t('ideName')}</th>
                    <th>{t('sdkOp')}</th>
                    <th>{t('ideValue')}</th>
                  </tr>
                </thead>
                <tbody>
                  {outputs.map((item) => (
                    <tr key={item.index}>
                      <td className="sdk-mono">{item.name}</td>
                      <td className="sdk-mono">{item.op}</td>
                      <td className="sdk-mono">{item.type === 'boolean' ? String(item.bool) : item.result.toLocaleString(undefined, { maximumFractionDigits: 3 })}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="sdk-hint">{running ? t('ideVariablesEmpty') : t('ideNotRunning')}</p>
            )}
          </section>

          <section className="sdk-section">
            <h3>{t('ideOutput')}</h3>
            {viewUnsupported ? <p className="sdk-hint">{t('ideOutputUnsupported')}</p> : null}
            {rows.some(Boolean) ? <OledPanel rows={rows} /> : null}
            {ledRequest ? (
              <div className="ide-output-row">
                <LedDot rgb={ledRequest.rgb} />
                {ledRequest.suppressed ? <small className="muted">{t('appsLedHeld')}</small> : null}
              </div>
            ) : null}
            {strip ? <StripPixels pixels={strip} /> : null}
            {!viewUnsupported && !rows.some(Boolean) && !ledRequest && !strip ? <p className="sdk-hint">{running ? t('appsNoOutput') : t('ideNotRunning')}</p> : null}
            {load && running ? (
              <dl className="sdk-facts">
                <div>
                  <dt>{t('ideLoad')}</dt>
                  <dd>
                    <LoadBadge load={load.load} level={load.level} />
                  </dd>
                </div>
                <div>
                  <dt>CPU</dt>
                  <dd>{formatCpu(load.cpu10)}</dd>
                </div>
              </dl>
            ) : null}
          </section>
        </>
      ) : null}

      {installPkg ? (
        <AppInstallDialog pkg={installPkg} initialUid={selectedUid} onClose={() => setInstallPkg(null)} onInstalled={(uid) => void startSession(uid)} go={go} />
      ) : null}
    </div>
  );
}
