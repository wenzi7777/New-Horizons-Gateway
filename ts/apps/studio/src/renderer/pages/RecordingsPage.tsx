// Recordings: the data folder (Open / Change) above the Desktop's CSV export
// window (New-Horizons-Desktop pages/FilesPage.tsx) -- devices in the
// sidebar, a sortable list view of <day>/<recording> folders, a preview pane
// (timeline, details, events, export / analyse / reveal / delete), a path
// bar and a status bar. Single click selects (⌘ toggles, Shift extends),
// double click opens a folder, and the keyboard does the rest (arrows, ⌘↑,
// ⌘[ ⌘], ⌘A, ⌘⌫).

import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { ChartLine, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Cpu, Download, Folder, FolderClock, FolderOpen, FolderSearch, Search, Trash2 } from 'lucide-react';

import type { RecordingSummary, RecordingTimeline } from '../../shared/contract';
import { TimelineChart } from '../components/TimelineChart';
import { Card, Facts, Notice, useConfirm } from '../components/ui';
import { useAreaT } from '../areas/i18n';
import { formatBytes, formatDateTime, formatDuration, formatTime } from '../lib/format';
import type { Route } from '../lib/navigation';
import { totalBytes } from '../lib/recordings';
import { useStudio, type T } from '../state/studio';
import { RECORDINGS_STRINGS } from './recordingsStrings';
import '../areas/tools/tools-terminal-files.css';
import './recordings.css';

type Props = { route: Extract<Route, { area: 'recordings' }>; navigate: (route: Route) => void };

type SortKey = 'name' | 'modified' | 'size' | 'kind';
type Sort = { key: SortKey; ascending: boolean };

/** One row: a day folder (`<UID>/<day>`) or a recording folder (its id). */
type Entry = { path: string; name: string; isDir: boolean; modifiedMs: number; bytes: number; recordings: RecordingSummary[] };

export function syncLabel(t: T, r: RecordingSummary): string {
  if (r.inProgress) return t('inProgress');
  return r.syncState === 'synced' ? t('syncSynced') : r.syncState === 'uploading' ? t('syncUploading') : t('syncLocal');
}

const endOf = (r: RecordingSummary) => r.startedAtMs + r.durationMs;

function compareEntries(a: Entry, b: Entry, sort: Sort): number {
  if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
  let order = 0;
  if (sort.key === 'modified') order = a.modifiedMs - b.modifiedMs;
  else if (sort.key === 'size') order = a.bytes - b.bytes;
  if (order === 0) order = a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
  return sort.ascending ? order : -order;
}

/** The day folders of a device, or the recordings of one of its days. */
function entriesOf(recordings: readonly RecordingSummary[], uid: string, day: string | null): Entry[] {
  const mine = recordings.filter((r) => r.uid === uid);
  if (day === null) {
    const days = new Map<string, RecordingSummary[]>();
    for (const r of mine) {
      const name = r.id.split('/')[1] ?? '';
      days.set(name, [...(days.get(name) ?? []), r]);
    }
    return [...days.entries()].map(([name, items]) => ({
      path: `${uid}/${name}`,
      name,
      isDir: true,
      modifiedMs: Math.max(...items.map(endOf)),
      bytes: totalBytes(items),
      recordings: items,
    }));
  }
  return mine
    .filter((r) => r.id.split('/')[1] === day)
    .map((r) => ({ path: r.id, name: r.id.split('/')[2] ?? r.id, isDir: false, modifiedMs: endOf(r), bytes: r.bytes, recordings: [r] }));
}

export function RecordingsPage({ route, navigate }: Props) {
  const { t, snapshot, locale, exec, api, toast, platform } = useStudio();
  const rt = useAreaT(RECORDINGS_STRINGS);
  const recordings = useMemo(() => snapshot?.recordings ?? [], [snapshot?.recordings]);
  const [dialog, ask] = useConfirm();
  const fileManager = platform === 'win32' ? 'Explorer' : platform === 'darwin' ? 'Finder' : 'Files';

  // The sidebar: every device with recordings, newest first (the list is sorted so).
  const devices = useMemo(() => {
    const seen = new Map<string, string>();
    for (const r of recordings) if (!seen.has(r.uid)) seen.set(r.uid, r.deviceName || r.uid);
    return [...seen.entries()].map(([uid, name]) => ({ uid, name }));
  }, [recordings]);
  const online = new Set((snapshot?.devices ?? []).filter((d) => d.online).map((d) => d.uid));

  const [deviceUid, setDeviceUid] = useState('');
  const [day, setDay] = useState<string | null>(null);
  const [backStack, setBackStack] = useState<(string | null)[]>([]);
  const [forwardStack, setForwardStack] = useState<(string | null)[]>([]);
  const [selection, setSelection] = useState<ReadonlySet<string>>(() => new Set());
  const [anchorPath, setAnchorPath] = useState('');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<Sort>({ key: 'name', ascending: false });
  const listRef = useRef<HTMLDivElement | null>(null);

  // A link to one recording (#/recordings/<id>) opens its day with it selected.
  useEffect(() => {
    const target = route.id ? recordings.find((r) => r.id === route.id) : null;
    if (!target) return;
    setDeviceUid(target.uid);
    setDay(target.id.split('/')[1] ?? null);
    setBackStack([]);
    setForwardStack([]);
    setSelection(new Set([target.id]));
    setAnchorPath(target.id);
    // Only when the link changes, not on every rescan.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route.id]);

  // No device chosen (or its recordings are gone): the first one.
  const device = devices.find((d) => d.uid === deviceUid) ?? null;
  useEffect(() => {
    if (!device && devices[0] && !(route.id && recordings.some((r) => r.id === route.id))) chooseDevice(devices[0].uid);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [device, devices]);

  const items = useMemo(() => (device ? entriesOf(recordings, device.uid, day) : []), [recordings, device, day]);
  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return items.filter((entry) => !needle || entry.name.toLowerCase().includes(needle)).sort((a, b) => compareEntries(a, b, sort));
  }, [items, query, sort]);
  const selectedEntries = visible.filter((entry) => selection.has(entry.path));
  const single = selectedEntries.length === 1 ? selectedEntries[0]! : null;
  const singleRecording = single && !single.isDir ? single.recordings[0]! : null;

  // A day folder that emptied (its last recording deleted): back to the device.
  useEffect(() => {
    if (day !== null && device && items.length === 0) setDay(null);
  }, [day, device, items.length]);

  function chooseDevice(uid: string) {
    setDeviceUid(uid);
    setDay(null);
    setBackStack([]);
    setForwardStack([]);
    setSelection(new Set());
    setQuery('');
  }

  function go(next: string | null) {
    setDay(next);
    setSelection(new Set());
    setAnchorPath('');
  }

  function navigateTo(next: string | null) {
    if (!device || next === day) return;
    setBackStack((stack) => [...stack, day]);
    setForwardStack([]);
    go(next);
  }

  function goBack() {
    if (!backStack.length) return;
    const previous = backStack[backStack.length - 1]!;
    setBackStack((stack) => stack.slice(0, -1));
    setForwardStack((stack) => [day, ...stack]);
    go(previous);
  }

  function goForward() {
    if (!forwardStack.length) return;
    const next = forwardStack[0]!;
    setForwardStack((stack) => stack.slice(1));
    setBackStack((stack) => [...stack, day]);
    go(next);
  }

  function goUp() {
    if (day !== null) navigateTo(null);
  }

  function openEntry(entry: Entry) {
    if (entry.isDir) navigateTo(entry.name);
  }

  const exportIt = async (r: RecordingSummary) => {
    const outcome = await exec(t('exportRecording'), () => api.exportRecording(r.id), { success: false });
    if (outcome.ok && typeof outcome.data === 'string') toast('success', t('exportedTo', { path: outcome.data }));
  };

  const reveal = (r: RecordingSummary) => void exec(platform === 'win32' ? t('revealInExplorer') : t('revealInFinder'), () => api.revealRecording(r.id), { success: false });

  const analyze = (r: RecordingSummary) => navigate({ area: 'tools', path: ['analysis', ...r.id.split('/')] });

  async function deleteEntries(entries: readonly Entry[]) {
    if (!entries.length) return;
    const ok = await ask({
      title: entries.length === 1 ? rt('filesDeleteOne', { name: entries[0]!.name }) : rt('filesDeleteMany', { count: entries.length }),
      message: entries.some((entry) => entry.isDir) ? rt('filesDeleteBodyFolders') : rt('filesDeleteBody'),
      confirmLabel: t('deleteAction'),
      danger: true,
    });
    if (!ok) return;
    const targets = entries.flatMap((entry) => entry.recordings);
    const running = targets.filter((r) => r.inProgress);
    let deleted = 0;
    for (const r of targets) {
      if (r.inProgress) continue;
      const outcome = await exec(t('deleteRecording'), () => api.deleteRecording(r.id), { success: false });
      if (outcome.ok) deleted += 1;
    }
    setSelection(new Set());
    if (deleted) toast('success', t('recordingDeleted'));
    if (running.length) toast('info', rt('deleteSkippedInProgress'));
  }

  function selectOnly(path: string) {
    setSelection(new Set([path]));
    setAnchorPath(path);
  }

  function handleRowClick(event: MouseEvent, entry: Entry) {
    if (event.shiftKey && anchorPath) {
      const from = visible.findIndex((item) => item.path === anchorPath);
      const to = visible.findIndex((item) => item.path === entry.path);
      if (from >= 0 && to >= 0) {
        const [lo, hi] = from < to ? [from, to] : [to, from];
        setSelection(new Set(visible.slice(lo, hi + 1).map((item) => item.path)));
        return;
      }
    }
    if (event.metaKey || event.ctrlKey) {
      setSelection((current) => {
        const next = new Set(current);
        if (next.has(entry.path)) next.delete(entry.path);
        else next.add(entry.path);
        return next;
      });
      setAnchorPath(entry.path);
      return;
    }
    selectOnly(entry.path);
  }

  function moveSelection(step: number, extend: boolean) {
    if (visible.length === 0) return;
    const last = visible.findIndex((item) => item.path === anchorPath);
    const index = last < 0 ? (step > 0 ? 0 : visible.length - 1) : Math.max(0, Math.min(visible.length - 1, last + step));
    const path = visible[index]!.path;
    if (extend) {
      setSelection((current) => new Set([...current, path]));
      setAnchorPath(path);
    } else {
      selectOnly(path);
    }
    listRef.current?.querySelector<HTMLElement>(`[data-path="${CSS.escape(path)}"]`)?.scrollIntoView({ block: 'nearest' });
  }

  function handleListKey(event: KeyboardEvent<HTMLDivElement>) {
    const command = event.metaKey || event.ctrlKey;
    if (event.key === 'ArrowDown' && command) {
      event.preventDefault();
      if (single) openEntry(single);
    } else if (event.key === 'ArrowUp' && command) {
      event.preventDefault();
      goUp();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      moveSelection(event.key === 'ArrowDown' ? 1 : -1, event.shiftKey);
    } else if (event.key === 'Enter' && single) {
      event.preventDefault();
      openEntry(single);
    } else if (command && event.key === '[') {
      event.preventDefault();
      goBack();
    } else if (command && event.key === ']') {
      event.preventDefault();
      goForward();
    } else if (command && event.key.toLowerCase() === 'a') {
      event.preventDefault();
      setSelection(new Set(visible.map((item) => item.path)));
    } else if ((event.key === 'Backspace' && command) || event.key === 'Delete') {
      event.preventDefault();
      void deleteEntries(selectedEntries);
    } else if (event.key === 'Escape') {
      setSelection(new Set());
    }
  }

  function toggleSort(key: SortKey) {
    // A new column starts in its natural order: names A→Z, newest and largest first.
    setSort((current) => (current.key === key ? { key, ascending: !current.ascending } : { key, ascending: key === 'name' || key === 'kind' }));
  }

  function SortHeader({ column, label }: { column: SortKey; label: string }) {
    const active = sort.key === column;
    return (
      <button
        type="button"
        className={`finder-col finder-col-${column}${active ? ' active' : ''}`}
        aria-sort={active ? (sort.ascending ? 'ascending' : 'descending') : 'none'}
        onClick={() => toggleSort(column)}
      >
        <span>{label}</span>
        {active ? sort.ascending ? <ChevronUp size={12} strokeWidth={2.4} /> : <ChevronDown size={12} strokeWidth={2.4} /> : null}
      </button>
    );
  }

  // "Today at 14:03" / "Yesterday at 09:12" / a date, as Finder shows it.
  const formatModified = (ms: number) => {
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const time = formatTime(ms, locale);
    if (ms >= startOfToday.getTime()) return rt('filesTodayAt', { time });
    if (ms >= startOfToday.getTime() - 86_400_000) return rt('filesYesterdayAt', { time });
    return formatDateTime(ms, locale);
  };

  const statusText = selectedEntries.length
    ? rt('filesSelectedCount', { selected: selectedEntries.length, count: visible.length })
    : rt('filesItemCount', { count: visible.length });
  const shownBytes = totalBytes(items.flatMap((entry) => entry.recordings));

  return (
    <div className="stack">
      {dialog}
      <Card
        title={t('dataFolder')}
        copy={t('dataFolderCopy')}
        actions={
          <>
            <button className="button" type="button" title={rt('openFolderHint', { app: fileManager })} onClick={() => void exec(rt('openFolder'), () => api.openDataFolder(), { success: false })}>
              <FolderSearch size={14} aria-hidden="true" />
              {rt('openFolder')}
            </button>
            <button
              className="button"
              type="button"
              onClick={() =>
                void exec(t('dataFolder'), () => api.chooseDataFolder(), { success: false }).then((o) => {
                  if (o.ok && o.data) toast('success', t('dataFolderChanged'));
                })
              }
            >
              <FolderOpen size={14} aria-hidden="true" />
              {t('changeFolder')}
            </button>
          </>
        }
      >
        <div className="path-line">
          <code className="mono">{snapshot?.settings.dataFolder}</code>
          <span className="muted">{t('totalSize', { size: formatBytes(totalBytes(recordings)) })}</span>
        </div>
      </Card>

      <section className="finder-window recordings-finder" aria-label={rt('browserLabel')}>
        <header className="finder-toolbar">
          <div className="finder-nav">
            <button type="button" className="finder-tool" title={`${rt('filesBack')} (⌘[)`} aria-label={rt('filesBack')} disabled={!backStack.length} onClick={goBack}>
              <ChevronLeft size={18} strokeWidth={2} />
            </button>
            <button type="button" className="finder-tool" title={`${rt('filesForward')} (⌘])`} aria-label={rt('filesForward')} disabled={!forwardStack.length} onClick={goForward}>
              <ChevronRight size={18} strokeWidth={2} />
            </button>
          </div>
          <h3 className="finder-title">{day ?? device?.name ?? rt('browserLabel')}</h3>
          <div className="finder-actions">
            <button type="button" className="finder-tool" title={`${rt('parentFolder')} (⌘↑)`} aria-label={rt('parentFolder')} disabled={day === null} onClick={goUp}>
              <ChevronUp size={17} strokeWidth={2} />
            </button>
            <button type="button" className="finder-tool" title={t('exportCopy')} aria-label={t('exportRecording')} disabled={!singleRecording || singleRecording.inProgress} onClick={() => singleRecording && void exportIt(singleRecording)}>
              <Download size={16} strokeWidth={2} />
            </button>
            <button
              type="button"
              className="finder-tool"
              title={platform === 'win32' ? t('revealInExplorer') : t('revealInFinder')}
              aria-label={platform === 'win32' ? t('revealInExplorer') : t('revealInFinder')}
              disabled={!singleRecording}
              onClick={() => singleRecording && reveal(singleRecording)}
            >
              <FolderSearch size={16} strokeWidth={2} />
            </button>
            <button type="button" className="finder-tool danger" title={`${t('deleteAction')} (⌘⌫)`} aria-label={t('deleteAction')} disabled={selectedEntries.length === 0} onClick={() => void deleteEntries(selectedEntries)}>
              <Trash2 size={16} strokeWidth={2} />
            </button>
            <label className="finder-search">
              <Search size={14} strokeWidth={2} aria-hidden="true" />
              <input type="search" value={query} placeholder={rt('filesSearch')} aria-label={rt('filesSearch')} onChange={(e) => setQuery(e.target.value)} />
            </label>
          </div>
        </header>

        <div className="finder-body">
          <nav className="finder-sidebar" aria-label={rt('filesDevices')}>
            <h4>{rt('filesDevices')}</h4>
            {devices.length === 0 ? <p className="finder-sidebar-note">{t('noRecordings')}</p> : null}
            {devices.map((item) => (
              <button key={item.uid} type="button" className={`finder-sidebar-item${item.uid === device?.uid ? ' selected' : ''}`} title={item.uid} onClick={() => chooseDevice(item.uid)}>
                <Cpu size={14} strokeWidth={2} aria-hidden="true" className={online.has(item.uid) ? '' : 'finder-offline'} />
                <span data-label={item.name}>{item.name}</span>
              </button>
            ))}
          </nav>

          <div className="finder-list-pane">
            <div className="finder-list-head" role="row">
              <SortHeader column="name" label={rt('filesColName')} />
              <SortHeader column="modified" label={rt('filesColModified')} />
              <SortHeader column="size" label={rt('filesColSize')} />
              <SortHeader column="kind" label={rt('filesColKind')} />
            </div>
            <div
              ref={listRef}
              className="finder-list"
              role="listbox"
              aria-multiselectable="true"
              aria-label={rt('browserLabel')}
              tabIndex={0}
              onKeyDown={handleListKey}
              onClick={(event) => {
                if (event.target === event.currentTarget) setSelection(new Set());
              }}
            >
              {items.length === 0 ? <p className="finder-empty">{device ? rt('emptyFolder') : devices.length ? rt('selectDevice') : t('noRecordings')}</p> : null}
              {items.length > 0 && visible.length === 0 ? <p className="finder-empty">{rt('filesNoMatch', { query: query.trim() })}</p> : null}
              {visible.map((entry) => {
                const selected = selection.has(entry.path);
                const rec = entry.isDir ? null : entry.recordings[0]!;
                return (
                  <div
                    key={entry.path}
                    data-path={entry.path}
                    role="option"
                    aria-selected={selected}
                    className={`finder-row${selected ? ' selected' : ''}`}
                    onClick={(event) => handleRowClick(event, entry)}
                    onDoubleClick={() => openEntry(entry)}
                  >
                    <span className="finder-cell finder-name">
                      {entry.isDir ? (
                        <Folder size={16} strokeWidth={1.8} className="finder-icon folder" aria-hidden="true" />
                      ) : (
                        <FolderClock size={16} strokeWidth={1.8} className="finder-icon recording" aria-hidden="true" />
                      )}
                      <span>{entry.name}</span>
                      {rec?.inProgress ? <span className="tag rec">{t('recBadge')}</span> : null}
                    </span>
                    <span className="finder-cell finder-muted">{formatModified(entry.modifiedMs)}</span>
                    <span className="finder-cell finder-muted finder-size">{formatBytes(entry.bytes)}</span>
                    <span className="finder-cell finder-muted">{entry.isDir ? rt('filesKindFolder') : rt('filesKindRecording')}</span>
                  </div>
                );
              })}
            </div>
          </div>

          <aside className="finder-preview" aria-label={rt('browserLabel')}>
            {selectedEntries.length === 0 ? <p className="finder-empty">{rt('noPreviewSelected')}</p> : null}
            {selectedEntries.length > 1 ? (
              <div className="finder-preview-hero">
                <FolderClock size={40} strokeWidth={1.4} className="finder-icon recording" aria-hidden="true" />
                <strong>{rt('filesMultiSelected', { count: selectedEntries.length })}</strong>
                <span>{formatBytes(selectedEntries.reduce((sum, entry) => sum + entry.bytes, 0))}</span>
              </div>
            ) : null}
            {single?.isDir ? (
              <>
                <div className="finder-preview-hero">
                  <Folder size={44} strokeWidth={1.4} className="finder-icon folder" aria-hidden="true" />
                  <strong>{single.name}</strong>
                  <span>
                    {rt('filesKindFolder')} · {formatModified(single.modifiedMs)}
                  </span>
                </div>
                <dl className="finder-info">
                  <dt>{rt('filesKindRecording')}</dt>
                  <dd>{rt('folderRecordings', { count: single.recordings.length })}</dd>
                  <dt>{rt('filesColSize')}</dt>
                  <dd>{formatBytes(single.bytes)}</dd>
                </dl>
              </>
            ) : null}
            {singleRecording ? <RecordingPreview key={singleRecording.id} recording={singleRecording} onAnalyze={() => analyze(singleRecording)} onExport={() => void exportIt(singleRecording)} onReveal={() => reveal(singleRecording)} onDelete={() => single && void deleteEntries([single])} /> : null}
          </aside>
        </div>

        <footer className="finder-footer">
          <nav className="finder-pathbar" aria-label={rt('currentPath')}>
            <button type="button" disabled={!device} onClick={() => navigateTo(null)}>
              <Cpu size={12} strokeWidth={2} aria-hidden="true" />
              {device ? device.name : rt('selectDevice')}
            </button>
            {day !== null ? (
              <span className="finder-pathbar-step">
                <ChevronRight size={11} strokeWidth={2} aria-hidden="true" />
                <button type="button" onClick={() => navigateTo(day)}>
                  <Folder size={12} strokeWidth={2} aria-hidden="true" />
                  {day}
                </button>
              </span>
            ) : null}
          </nav>
          <span className="finder-status">
            {statusText} · {rt('total')} {formatBytes(shownBytes)}
          </span>
        </footer>
      </section>
      <p className="finder-hint">{rt('filesHint')}</p>
    </div>
  );
}

function RecordingPreview({ recording, onAnalyze, onExport, onReveal, onDelete }: { recording: RecordingSummary; onAnalyze: () => void; onExport: () => void; onReveal: () => void; onDelete: () => void }) {
  const { t, locale, api, platform } = useStudio();
  const rt = useAreaT(RECORDINGS_STRINGS);
  const [timeline, setTimeline] = useState<RecordingTimeline | null>(null);
  const [error, setError] = useState('');
  // Reload when a running recording grows (every ~10 s).
  const growth = recording.inProgress ? Math.floor(recording.durationMs / 10_000) : 0;

  useEffect(() => {
    let alive = true;
    setError('');
    api.timeline(recording.id).then(
      (next) => alive && setTimeline(next),
      (err: unknown) => alive && setError(err instanceof Error ? err.message : String(err)),
    );
    return () => {
      alive = false;
    };
  }, [api, recording.id, growth]);

  return (
    <>
      <div className="finder-preview-hero">
        <FolderClock size={44} strokeWidth={1.4} className="finder-icon recording" aria-hidden="true" />
        <strong>{recording.id.split('/')[2] ?? recording.id}</strong>
        <span>
          {rt('filesKindRecording')} · {formatBytes(recording.bytes)}
        </span>
      </div>
      <div className="finder-preview-toolbar">
        <span className="muted">{recording.deviceName}</span>
        <button className="button primary tiny" type="button" disabled={recording.inProgress} title={recording.inProgress ? t('analyzeBlockedInProgress') : t('analyzeRecordingCopy')} onClick={onAnalyze}>
          <ChartLine size={14} aria-hidden="true" />
          {t('analyzeRecording')}
        </button>
      </div>
      {error ? (
        <Notice kind="error">{t('timelineFailed', { error })}</Notice>
      ) : !timeline ? (
        <p className="finder-empty">{t('timelineLoading')}</p>
      ) : (
        <TimelineChart timeline={timeline} label={t('timelineTitle')} />
      )}
      <Facts
        items={[
          [t('infoStarted'), formatDateTime(recording.startedAtMs, locale)],
          [t('infoDuration'), formatDuration(recording.durationMs)],
          [t('infoFrames'), recording.frames.toLocaleString(locale)],
          [t('infoSize'), formatBytes(recording.bytes)],
          [t('infoSync'), syncLabel(t, recording)],
          [t('infoDevice'), <span className="mono">{recording.uid}</span>],
          ...(timeline
            ? ([
                [t('lostFrames'), timeline.lostFrames],
                [t('gapsLabel'), timeline.gaps],
              ] as const)
            : []),
        ]}
      />
      {timeline && timeline.events.length ? (
        <>
          <h4 className="finder-preview-subhead">{t('eventsLabel')}</h4>
          <ul className="event-list">
            {timeline.events.map((ev, i) => (
              <li key={i}>
                <span className="mono">{formatDuration(ev.atMs)}</span>
                <span>{ev.label}</span>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      <div className="finder-preview-actions">
        <button className="button" type="button" disabled={recording.inProgress} onClick={onExport} title={t('exportCopy')}>
          <Download size={14} aria-hidden="true" />
          {t('exportRecording')}
        </button>
        <button className="button" type="button" onClick={onReveal}>
          <FolderSearch size={14} aria-hidden="true" />
          {platform === 'win32' ? t('revealInExplorer') : t('revealInFinder')}
        </button>
        <button className="button danger" type="button" disabled={recording.inProgress} title={recording.inProgress ? t('deleteBlockedInProgress') : undefined} onClick={onDelete}>
          <Trash2 size={14} aria-hidden="true" />
          {t('deleteRecording')}
        </button>
      </div>
    </>
  );
}
