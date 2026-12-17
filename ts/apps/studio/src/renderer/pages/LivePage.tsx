// Live: the Desktop's Visualization page (pages/VisualizationPage.tsx) for
// up to four devices side by side. Cards are added with "Add device view"
// (a search dialog, as the Desktop) and kept for the next time; ticked cards
// record / stop together. Each card has its own 3D surface / 2D heatmap
// (values in the cells) toggle, sensor-layout profile, row/column mirror,
// dot size, and the Desktop's stats (samples, device and render FPS, max P,
// COP). Range presets and "Show COP" apply to every card.
//
// Range: "Auto" (the default) follows the largest value on the page
// (@nhgw/host autoRange), stepped a few times a second. The last choice is
// kept (localStorage) for the next time.

import { lazy, Suspense, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { autoRangeOf, frameMaxOf, ImuHistory, initialAutoRange, liveReadingMode, normalizeRangeChoice, stepAutoRange, type RangeChoice, type RangeUnit, magCardText, magnetometerCardView, matrixPinLabels, profilePoints, readingModeText } from '@nhgw/host';
import { Circle, Plus, Square, X } from 'lucide-react';

import type { DeviceView } from '../../shared/contract';
import { Heatmap } from '../components/Heatmap';
import { ImuPanels } from '../components/ImuPanels';
import { Field, Notice, Segmented, StatusDot, Checkbox, NumberInput, Select, Slider, TextInput, useConfirm } from '../components/ui';
import { useRecordGuard } from '../components/wired/useWired';
import { RecordingElapsed } from '../components/RecordingElapsed';
import { useAreaT } from '../areas/i18n';
import { computeCop, computePointsCop, interpolateGrid, mirrorProfileSensors, transformGrid, transformPinLabels } from '../lib/visualization';
import { LIVE_STRINGS } from './liveStrings';
import './live.css';
import { formatAgo, formatValue } from '../lib/format';
import { connectionRank, connectionStateOf } from '../lib/deviceStatus';
import { addLiveDevice, liveColumns, MAX_LIVE_DEVICES, type Route } from '../lib/navigation';
import { clampRange, DEFAULT_RANGE, presetIndexForRange, RANGE_PRESETS, type PressureRange } from '../lib/pressureColor';
import { useLiveFrame, useStudio } from '../state/studio';
import { useDeviceProfile, useProfileList, useProfilesClient } from '../areas/profiles/hooks';

const Surface3D = lazy(() => import('../components/Surface3D'));

type Props = { route: Extract<Route, { area: 'live' }>; navigate: (route: Route) => void };

const RANGE_STORAGE_KEY = 'nhstudio.live.range.v1';

function loadRangeChoice(): RangeChoice {
  try {
    return normalizeRangeChoice(JSON.parse(window.localStorage.getItem(RANGE_STORAGE_KEY) ?? 'null'));
  } catch {
    return 'auto';
  }
}

function saveRangeChoice(choice: RangeChoice): void {
  try {
    window.localStorage.setItem(RANGE_STORAGE_KEY, JSON.stringify(choice));
  } catch {
    // Kept for this run only.
  }
}

const VIEWS_STORAGE_KEY = 'nhstudio.live.views.v1';

function loadLiveViews(): string[] {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(VIEWS_STORAGE_KEY) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter((uid): uid is string => typeof uid === 'string' && uid !== '').slice(0, MAX_LIVE_DEVICES) : [];
  } catch {
    return [];
  }
}

function saveLiveViews(uids: readonly string[]): void {
  try {
    window.localStorage.setItem(VIEWS_STORAGE_KEY, JSON.stringify(uids));
  } catch {
    // Kept for this run only.
  }
}

export default function LivePage({ route, navigate }: Props) {
  const { t, snapshot, exec, api } = useStudio();
  const devices = snapshot?.devices ?? [];
  // The cards on the page, as the Desktop keeps them: added from "Add device
  // view", removed with ×, remembered for the next time.
  const [chosen, setChosen] = useState<string[]>(loadLiveViews);
  useEffect(() => saveLiveViews(chosen), [chosen]);
  // A device page's "Live" link lands here as #/live/<uid>: add that card
  // (kept if already open) and drop the link, so a reload does not repeat it.
  const requestedKey = route.uids.join(',');
  useEffect(() => {
    if (!route.uids.length) return;
    setChosen((current) => route.uids.reduce((list, uid) => (list.includes(uid) ? list : addLiveDevice(list, uid)), current));
    navigate({ area: 'live', uids: [] });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestedKey]);
  const selected = chosen.map((uid) => devices.find((d) => d.uid === uid)).filter((d): d is DeviceView => Boolean(d));
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => new Set());
  const [addOpen, setAddOpen] = useState(false);
  const [saved] = useState(loadRangeChoice);
  const [range, setRange] = useState<PressureRange>(() => (saved === 'auto' ? autoRangeOf(initialAutoRange('mV')) : saved));
  const [custom, setCustom] = useState(() => saved !== 'auto' && presetIndexForRange(saved) < 0);
  const [draft, setDraft] = useState(() => (saved === 'auto' ? { min: String(DEFAULT_RANGE.min), max: String(DEFAULT_RANGE.max) } : { min: String(saved.min), max: String(saved.max) }));
  const lt = useAreaT(LIVE_STRINGS);
  const [showCop, setShowCop] = useState(true);
  const [no3d, setNo3d] = useState(false);
  const [auto, setAuto] = useState(saved === 'auto');
  const presetIndex = custom || auto ? -1 : presetIndexForRange(range);
  // Each card reports its frame's largest value and unit (a ref: no re-render per frame).
  const peaks = useRef(new Map<string, { max: number | null; unit: RangeUnit }>());
  const onPeak = useCallback((uid: string, max: number | null, unit: RangeUnit) => {
    peaks.current.set(uid, { max, unit });
  }, []);
  const autoState = useRef(initialAutoRange('mV'));
  const chosenKey = chosen.join(',');
  // The last choice, for the next time (auto's moving range is not saved).
  const savedKey = auto ? 'auto' : `${range.min}-${range.max}`;
  useEffect(() => {
    saveRangeChoice(auto ? 'auto' : range);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedKey]);
  useEffect(() => {
    if (!auto) return;
    const tick = () => {
      const shown = chosenKey.split(',').map((uid) => peaks.current.get(uid)).filter((p): p is { max: number | null; unit: RangeUnit } => Boolean(p));
      if (!shown.length) return;
      const unit: RangeUnit = shown.some((p) => p.unit === 'uS') ? 'uS' : 'mV';
      const max = frameMaxOf(shown.map((p) => p.max).filter((v): v is number => v !== null));
      autoState.current = stepAutoRange(autoState.current, max, unit, Date.now());
      const next = autoRangeOf(autoState.current);
      setRange((r) => (r.min === next.min && r.max === next.max ? r : next));
    };
    tick();
    const timer = setInterval(tick, 250);
    return () => clearInterval(timer);
  }, [auto, chosenKey]);

  useEffect(() => {
    if (!custom) return;
    const next = clampRange(Number(draft.min), Number(draft.max));
    if (next) setRange(next);
  }, [custom, draft]);

  const tickedShown = selected.filter((d) => ticked.has(d.uid));
  // "Rec Selected" / "Stop Selected": the ticked cards that are not already so.
  const recordTicked = async (on: boolean) => {
    for (const d of tickedShown) {
      if (d.recording.enabled === on || d.recording.finishing || (on && !d.online)) continue;
      await exec(on ? t('startRecording') : t('stopRecording'), () => api.setRecording(d.uid, on), {
        uid: d.uid,
        success: on ? t('recordingStarted') : t('recordingStopped'),
      });
    }
  };

  return (
    <div className="stack live-page">
      <section className="visualization-toolbar card">
        <button className="button primary" type="button" onClick={() => setAddOpen(true)}>
          <Plus size={14} aria-hidden="true" />
          {lt('addDeviceView')}
        </button>
        <button className="button danger" type="button" disabled={tickedShown.length === 0} onClick={() => void recordTicked(true)}>
          {lt('recSelected')}
        </button>
        <button className="button" type="button" disabled={tickedShown.length === 0} onClick={() => void recordTicked(false)}>
          {lt('stopSelected')}
        </button>
        <label className="viz-switch">
          <Checkbox checked={showCop} onChange={(e) => setShowCop(e.target.checked)} />
          <span>{lt('showCop')}</span>
        </label>
        <div className="toolbar-controls">
          <Field label={t('liveRange')}>
            {(id) => (
              <Select
                id={id}
                value={auto ? 'auto' : presetIndex >= 0 ? String(presetIndex) : 'custom'}
                onChange={(e) => {
                  if (e.target.value === 'custom') {
                    setAuto(false);
                    setCustom(true);
                    setDraft({ min: String(range.min), max: String(range.max) });
                    return;
                  }
                  setCustom(false);
                  if (e.target.value === 'auto') {
                    autoState.current = initialAutoRange('mV');
                    setAuto(true);
                    return;
                  }
                  setAuto(false);
                  setRange(RANGE_PRESETS[Number(e.target.value)] ?? DEFAULT_RANGE);
                }}
              >
                <option value="auto">{auto ? t('rangeAuto', { min: String(range.min), max: String(range.max) }) : t('rangeAutoIdle')}</option>
                <option value="0">{t('rangeStandard')}</option>
                <option value="1">{t('rangeFull')}</option>
                <option value="2">{t('rangeLow')}</option>
                <option value="custom">{t('rangeCustom')}</option>
              </Select>
            )}
          </Field>
          {custom ? (
            <div className="range-inputs">
              <Field label={t('rangeMin')}>{(id) => <NumberInput id={id} min={0} max={4990} value={draft.min} onChange={(e) => setDraft({ ...draft, min: e.target.value })} />}</Field>
              <Field label={t('rangeMax')}>{(id) => <NumberInput id={id} min={0} max={4990} value={draft.max} onChange={(e) => setDraft({ ...draft, max: e.target.value })} />}</Field>
            </div>
          ) : null}
        </div>
      </section>
      {no3d ? <Notice kind="warning">{lt('webglUnavailable')}</Notice> : null}

      {selected.length === 0 ? (
        <div className="card visualization-empty-state">
          <h3>{lt('noDeviceViews')}</h3>
          <p>{lt('noDeviceViewsCopy')}</p>
          <button className="button primary" type="button" onClick={() => setAddOpen(true)}>
            <Plus size={14} aria-hidden="true" />
            {lt('addDeviceView')}
          </button>
        </div>
      ) : (
        <div className="live-grid" style={{ gridTemplateColumns: `repeat(${liveColumns(selected.length)}, minmax(0, 1fr))` }}>
          {selected.map((d) => (
            <LivePanel
              key={d.uid}
              device={d}
              range={range}
              showCop={showCop}
              no3d={no3d}
              ticked={ticked.has(d.uid)}
              onTick={(on) =>
                setTicked((current) => {
                  const next = new Set(current);
                  if (on) next.add(d.uid);
                  else next.delete(d.uid);
                  return next;
                })
              }
              onUnavailable3d={() => setNo3d(true)}
              onPeak={onPeak}
              onRemove={() => setChosen((current) => current.filter((u) => u !== d.uid))}
            />
          ))}
        </div>
      )}
      {addOpen ? (
        <AddDeviceDialog
          devices={devices}
          added={chosen}
          onAdd={(uid) => {
            setChosen((current) => addLiveDevice(current, uid));
            setAddOpen(false);
          }}
          onClose={() => setAddOpen(false)}
        />
      ) : null}
    </div>
  );
}

/** The Desktop's "Add device view" dialog: search, then one card per device (reachable first). */
function AddDeviceDialog({ devices, added, onAdd, onClose }: { devices: readonly DeviceView[]; added: readonly string[]; onAdd: (uid: string) => void; onClose: () => void }) {
  const { t, locale } = useStudio();
  const lt = useAreaT(LIVE_STRINGS);
  const [filter, setFilter] = useState('');
  const titleId = useId();
  const full = added.length >= MAX_LIVE_DEVICES;
  const now = Date.now();
  const candidates = useMemo(() => {
    const query = filter.trim().toLowerCase();
    return devices
      .filter((d) => !query || d.uid.toLowerCase().includes(query) || d.displayName.toLowerCase().includes(query) || d.nickname.toLowerCase().includes(query))
      .map((d) => ({ device: d, isAdded: added.includes(d.uid) }))
      .sort(
        (a, b) =>
          connectionRank({ connectionState: connectionStateOf(a.device), mode: a.device.mode }) - connectionRank({ connectionState: connectionStateOf(b.device), mode: b.device.mode }) ||
          Number(a.isAdded) - Number(b.isAdded) ||
          a.device.displayName.localeCompare(b.device.displayName, locale),
      );
  }, [devices, added, filter, locale]);
  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className="modal-panel add-device-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.stopPropagation();
            onClose();
          }
        }}
      >
        <div className="add-device-head">
          <div>
            <h3 id={titleId}>{lt('addDeviceView')}</h3>
            <p className="muted">{lt('addDeviceViewCopy')}</p>
          </div>
          <button className="button" type="button" onClick={onClose}>
            {t('cancel')}
          </button>
        </div>
        <TextInput type="search" autoFocus value={filter} placeholder={lt('searchDevices')} aria-label={lt('searchDevices')} onChange={(e) => setFilter(e.target.value)} />
        {full ? <Notice kind="info">{t('liveLimit')}</Notice> : null}
        <div className="add-device-grid">
          {devices.length === 0 ? <p className="empty">{t('noDevices')}</p> : null}
          {devices.length > 0 && candidates.length === 0 ? <p className="empty">{lt('noDevicesMatchFilter')}</p> : null}
          {candidates.map(({ device: d, isAdded }) => (
            <button key={d.uid} type="button" className={`device-pick-card${d.online ? '' : ' is-offline'}`} disabled={isAdded || full} onClick={() => onAdd(d.uid)}>
              <span className="device-pick-head">
                <StatusDot state={d.online ? 'online' : 'offline'} />
                <strong>{d.displayName}</strong>
                <span className={`tag ${d.online ? 'accent' : ''}`}>{d.online ? lt('live') : lt('offline')}</span>
              </span>
              <span className="device-pick-uid mono">{d.uid}</span>
              <span className="device-pick-meta">
                {d.hardwareModel ? <span>{d.hardwareModel}</span> : null}
                {d.firmwareVersion ? <span>{d.firmwareVersion}</span> : null}
                {d.matrix ? (
                  <span>
                    {d.matrix.rows} × {d.matrix.cols}
                  </span>
                ) : null}
                {d.online ? <span>{t('fpsValue', { fps: d.fps })}</span> : d.lastSeenMs ? <span>{t('lastSeen', { time: formatAgo(d.lastSeenMs, now) })}</span> : null}
              </span>
              <span className="device-pick-footer">{isAdded ? lt('deviceAlreadyAdded') : lt('addDeviceView')}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

type CardView = { mode: '3d' | '2d'; rowMirror: boolean; colMirror: boolean; transpose: boolean; dotSize: number };

function LivePanel({
  device,
  range,
  showCop,
  no3d,
  ticked,
  onTick,
  onRemove,
  onUnavailable3d,
  onPeak,
}: {
  device: DeviceView;
  range: PressureRange;
  showCop: boolean;
  no3d: boolean;
  ticked: boolean;
  onTick: (on: boolean) => void;
  onRemove: () => void;
  onUnavailable3d: () => void;
  onPeak: (uid: string, max: number | null, unit: RangeUnit) => void;
}) {
  const { t, exec, api } = useStudio();
  const lt = useAreaT(LIVE_STRINGS);
  const frame = useLiveFrame(device.online && device.matrix ? device.uid : null);
  const rec = device.recording;
  const [busy, setBusy] = useState(false);
  const [dialog, ask] = useConfirm();
  const recordGuard = useRecordGuard(ask);
  const [view, setView] = useState<CardView>({ mode: '2d', rowMirror: false, colMirror: false, transpose: false, dotSize: 1 });
  const mode = no3d ? '2d' : view.mode;
  const label = t('heatmapLabel', { device: device.displayName });
  // A device's sensor-layout profile (Profiles page) places its sensors in 2D;
  // choosing one here assigns it to the device, as the Desktop card does.
  const profile = useDeviceProfile(device.uid);
  const profileList = useProfileList();
  const profiles = useProfilesClient();
  const streamRows = device.matrix?.rows ?? frame?.rows ?? 0;
  const streamCols = device.matrix?.cols ?? frame?.cols ?? 0;
  // A profile places its sensors over its own picture: the mirrors flip those
  // positions (values stay with their sensor) and Transpose does not apply.
  const usesProfile = Boolean(profile && profilePoints(profile, null, frame?.values.length ?? Infinity).length);
  const transform = useMemo(
    () => ({ rowMirror: view.rowMirror, colMirror: view.colMirror, transpose: view.transpose && !usesProfile }),
    [view.rowMirror, view.colMirror, view.transpose, usesProfile],
  );
  // Transpose first, then the mirrors on what is drawn (@nhgw/host transformGrid).
  const grid = useMemo(
    () => (frame ? transformGrid(frame.values, streamRows, streamCols, transform) : null),
    [frame, streamRows, streamCols, transform],
  );
  const rows = transform.transpose ? streamCols : streamRows;
  const cols = transform.transpose ? streamRows : streamCols;
  const values = usesProfile ? (frame?.values ?? null) : (grid?.values ?? null);
  // A.. / D.. names for the drawn rows and columns (the transform moves them too).
  const pinLabels = useMemo(() => {
    const labels = matrixPinLabels(device.hardwareModel, device.pins, streamRows, streamCols);
    return labels ? transformPinLabels(labels, transform) : null;
  }, [device.hardwareModel, device.pins, streamRows, streamCols, transform]);
  const shownProfile = useMemo(
    () => (profile ? { ...mirrorProfileSensors(profile, view.rowMirror, view.colMirror), display: { ...(profile.display ?? {}), dotSize: view.dotSize } } : null),
    [profile, view.rowMirror, view.colMirror, view.dotSize],
  );
  const surface = useMemo(() => (grid && mode === '3d' ? interpolateGrid(grid.values, rows, cols) : null), [grid, mode, rows, cols]);
  const cop = useMemo(
    () => (usesProfile && shownProfile ? computePointsCop(profilePoints(shownProfile, values, values?.length ?? 0), rows, cols) : computeCop(values ?? [], rows, cols)),
    [usesProfile, shownProfile, values, rows, cols],
  );
  const maxPressure = values && values.length ? Math.max(...values) : 0;
  // Samples and render FPS, counted here like the Desktop's card.
  const samples = useRef(0);
  const renders = useRef<number[]>([]);
  useEffect(() => {
    if (!frame) return;
    samples.current += 1;
    const now = performance.now();
    renders.current = [...renders.current.filter((at) => now - at < 1000), now];
  }, [frame]);
  const renderFps = renders.current.length;
  // Ten seconds of IMU / magnetometer for the IMU panels (pushed once per frame).
  const imu = useRef(new ImuHistory());
  const imuFrame = useRef<typeof frame>(null);
  if (frame && frame !== imuFrame.current) {
    imuFrame.current = frame;
    imu.current.push(Date.now(), frame);
  }
  const imuLabels = {
    acc: lt('imuAcc'),
    gyro: lt('imuGyro'),
    mag: lt('imuMag'),
    noMag: lt('imuNoMag'),
    heading: lt('imuHeading'),
    tilt: lt('imuTilt'),
    magnitude: lt('imuMagnitude'),
  };
  // The app's strings by key, for the shared wording helpers.
  const text = (key: string) => lt(key as Parameters<typeof lt>[0]);
  // How the values are read (ADC mV / conductance, manual or smart Vref):
  // the frame's own range wins, so smart Vref's Vref is live.
  const reading = liveReadingMode(frame, device.vref);
  const readingText = readingModeText(reading, text);
  useEffect(() => {
    if (frame) onPeak(device.uid, frameMaxOf(frame.values), reading.unit);
  }, [frame, device.uid, reading.unit, onPeak]);
  // Off / waiting for the IMU / not calibrated, rather than "no magnetometer".
  const magStatus = magCardText(magnetometerCardView(device.magnetometer, imu.current.has('mag'), Date.now()), text);
  const badge = !device.online ? 'offline' : frame ? 'live' : 'waiting';
  const badgeLabel = badge === 'live' ? lt('live') : badge === 'waiting' ? lt('waitingForData') : lt('offline');
  const update = (patch: Partial<CardView>) => setView((v) => ({ ...v, ...patch }));
  return (
    <article className="card live-panel visualization-device-card" aria-label={device.displayName}>
      {dialog}
      <header className="live-head viz-card-head">
        <label className="viz-card-title">
          <Checkbox checked={ticked} onChange={(e) => onTick(e.target.checked)} aria-label={`${lt('recSelected')}: ${device.displayName}`} />
          <StatusDot state={device.online ? 'online' : 'offline'} />
          <h3 className="viz-card-name">{device.displayName}</h3>
          {device.displayName !== device.uid ? <span className="viz-card-uid mono">{device.uid}</span> : null}
        </label>
        <span className="spacer" />
        <span className={`tag viz-card-status ${badge}`}>{badgeLabel}</span>
        {rec.enabled ? (
          <span className="tag rec">
            {t('recBadge')}
            {rec.finishing ? null : <RecordingElapsed uid={device.uid} prefix=" " />}
          </span>
        ) : null}
        <button
          className={`button tiny ${rec.enabled ? 'danger' : 'primary'}`}
          type="button"
          disabled={busy || rec.finishing || (!rec.enabled && !device.online)}
          aria-label={`${rec.enabled ? t('stopRecording') : t('startRecording')}: ${device.displayName}`}
          onClick={async () => {
            if (!rec.enabled && !(await recordGuard(device.uid, device.displayName))) return;
            setBusy(true);
            await exec(rec.enabled ? t('stopRecording') : t('startRecording'), () => api.setRecording(device.uid, !rec.enabled), {
              uid: device.uid,
              success: rec.enabled ? t('recordingStopped') : t('recordingStarted'),
            });
            setBusy(false);
          }}
        >
          {rec.enabled ? <Square size={12} aria-hidden="true" /> : <Circle size={12} fill="currentColor" aria-hidden="true" />}
          {rec.finishing ? t('recordingFinishing') : rec.enabled ? t('stopRecording') : t('startRecording')}
        </button>
        <button className="icon-button small" type="button" aria-label={`${t('removeFromLive')}: ${device.displayName}`} onClick={onRemove}>
          <X size={15} aria-hidden="true" />
        </button>
      </header>

      <div className="viz-card-toolbar">
        <Segmented<'3d' | '2d'>
          label={t('viewMode')}
          value={mode}
          options={[
            { value: '3d', label: lt('surface3d'), disabled: no3d },
            { value: '2d', label: lt('heatmap2d') },
          ]}
          onChange={(next) => update({ mode: next })}
        />
        <div className="viz-card-profile">
          <Select
            value={profile?.name ?? ''}
            aria-label={lt('profiles')}
            title={lt('profiles')}
            onChange={(e) => void exec(lt('profiles'), () => profiles.assign(device.uid, e.target.value || null).then(() => undefined), { uid: device.uid, success: false })}
          >
            <option value="">{lt('profileNoneStandard')}</option>
            {profileList.items.map((item) => (
              <option key={item.name} value={item.name}>
                {item.displayName || item.name}
              </option>
            ))}
          </Select>
        </div>
        <label className="viz-switch">
          <Checkbox checked={view.rowMirror} onChange={(e) => update({ rowMirror: e.target.checked })} />
          <span>{lt('rowMirror')}</span>
        </label>
        <label className="viz-switch">
          <Checkbox checked={view.colMirror} onChange={(e) => update({ colMirror: e.target.checked })} />
          <span>{lt('colMirror')}</span>
        </label>
        <label className="viz-switch" title={usesProfile ? lt('transposeProfileHint') : undefined}>
          <Checkbox checked={transform.transpose} disabled={usesProfile} onChange={(e) => update({ transpose: e.target.checked })} />
          <span>{lt('transpose')}</span>
        </label>
        {/* The card's numbers on one line beside the controls (no block of
            their own, so the heatmap stays close to the top). */}
        <span className="viz-card-meta" aria-live="off">
          <span className="viz-card-shape" title={lt('matrixShape')}>
            {rows} × {cols}
          </span>
          <span className="viz-card-inline-stats">
            <span title={lt('samples')}>{frame ? samples.current : '-'}</span>
            {/* Labelled, so "0.0 / 120.0" is not read as a target of 120:
                what the device sends, then what this card draws. */}
            <span title={lt('fpsReceivedHint')}>
              {lt('fpsReceived')} {device.online ? (frame?.fps ?? device.fps).toFixed(1) : '-'} fps
            </span>
            <span title={lt('fpsRenderedHint')}>
              {lt('fpsRendered')} {renderFps.toFixed(0)} fps
            </span>
            <span className="is-strong" title="Max P">
              Max {values ? formatValue(maxPressure) : '-'}
            </span>
            <span className="viz-inline-reading" title={lt('readingCardLabel')}>
              {readingText}
            </span>
            {showCop ? (
              <span className={`viz-card-cop viz-inline-cop${cop.hasData ? ' has-data' : ''}`} title="COP">
                <span className="cop-mini-board">
                  <span className="cop-mini-placeholder">--</span>
                  <span className="cop-mini-dot" style={{ left: `${cop.xRatio * 100}%`, top: `${cop.yRatio * 100}%` }} />
                </span>
                {`X ${cop.hasData ? cop.x.toFixed(2) : '--'} · Y ${cop.hasData ? cop.y.toFixed(2) : '--'}`}
              </span>
            ) : null}
          </span>
        </span>
      </div>

      {profile ? (
        <label className="viz-card-dot-size">
          <span>
            {lt('dotSize')}: {view.dotSize.toFixed(2)}×
          </span>
          <Slider min={0.5} max={4} step={0.25} value={view.dotSize} onChange={(e) => update({ dotSize: Number(e.target.value) || 1 })} />
        </label>
      ) : null}

      <ImuPanels history={imu.current} now={Date.now()} labels={imuLabels} magStatus={magStatus} />

      {!device.matrix ? (
        <p className="empty">{t('liveNoMatrix')}</p>
      ) : mode === '3d' ? (
        <Suspense fallback={<p className="empty">{t('loading')}</p>}>
          <Surface3D values={surface?.values ?? null} rows={surface?.rows ?? rows} cols={surface?.cols ?? cols} range={range} label={label} onUnavailable={onUnavailable3d} />
        </Suspense>
      ) : (
        <Heatmap values={values} rows={rows} cols={cols} range={range} label={label} maxHeight={520} profile={shownProfile} pinLabels={pinLabels} showValues indices={usesProfile ? null : (grid?.indices ?? null)} />
      )}
      {!device.online ? <p className="muted">{t('deviceOffline')}</p> : device.matrix && !frame ? <p className="muted">{lt('noData')}</p> : null}
    </article>
  );
}
