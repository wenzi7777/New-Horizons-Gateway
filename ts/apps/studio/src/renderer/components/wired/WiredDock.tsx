// The wired (USB) device, docked at the bottom of every page (one at a time).
//
// Plugging a board in plays the insert card (WiredBoardArt: the board's real
// drawing, the plug dropping into its USB-C port, the LEDs as the device
// shows them, a check and the details once the device said hello); then the
// card settles into the dock, whose icon is the same board with its version,
// ID and port written on it. Unplugging drops the dock away.
// Clicking the dock opens the device's settings (where its Wi-Fi is set up);
// the dock also holds the relay-to-server setting (menu + Apply) and, while
// the board reads noisily on USB, the advice to go wireless.
// With nothing plugged in, a small floating card holds the wired connection's
// quick on/off switch (off by default); it stays off the Settings page.
import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Cable, ChevronRight, Unplug, Wifi } from 'lucide-react';
import { portLabel, shortDeviceId, type WiredRecordingStopped, type WiredView } from '@nhgw/host';

import { useStudio } from '../../state/studio';
import { OnOffApply, Switch } from '../ui';
import { useWired, useWiredT } from './useWired';
import { WiredInsertScene, WiredTile } from './WiredBoardArt';
import './wired.css';

/** How long the insert card stays after the hello before it settles into the dock. */
const INSERT_HOLD_MS = 1100;
/** The card gives up waiting for the hello after this and settles anyway. */
const INSERT_MAX_MS = 4000;
const LEAVE_MS = 260;

/** `quickCard`: show the floating quick card while nothing is plugged in (not on the Settings page). */
export function WiredDock({ onOpen, quickCard = true }: { onOpen: (uid: string, section?: string) => void; quickCard?: boolean }) {
  const wired = useWired();
  const { api, exec } = useStudio();
  const wt = useWiredT();
  const seenAttach = useRef(0);
  const [insert, setInsert] = useState<'off' | 'in' | 'leaving'>('off');
  const insertSince = useRef(0);
  // The last attached view, kept while the dock leaves.
  const [shown, setShown] = useState<WiredView | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [busy, setBusy] = useState(false);

  const attached = wired !== null && wired.phase !== 'none';

  // A recording the switch between cable and wireless stopped: tell once.
  const [stopNotice, setStopNotice] = useState<WiredRecordingStopped | null>(null);
  const seenStopSeq = useRef<number | null>(null);
  const stopSeq = wired?.recordingStopped?.seq ?? 0;
  useEffect(() => {
    if (wired === null) return;
    if (seenStopSeq.current === null) {
      seenStopSeq.current = stopSeq;
      return;
    }
    if (stopSeq > seenStopSeq.current) {
      seenStopSeq.current = stopSeq;
      setStopNotice(wired.recordingStopped);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stopSeq, wired === null]);
  const stopDialog = stopNotice ? <RecordingStoppedDialog notice={stopNotice} onClose={() => setStopNotice(null)} /> : null;

  // A new cable: play the insert card.
  useEffect(() => {
    if (!wired || !attached) return;
    if (wired.attachCount > seenAttach.current) {
      seenAttach.current = wired.attachCount;
      insertSince.current = Date.now();
      setInsert('in');
    }
  }, [wired, attached]);

  // Settle into the dock once the device answered (or after waiting long enough).
  useEffect(() => {
    if (insert !== 'in') return;
    const ready = wired?.phase === 'ready';
    const wait = ready ? INSERT_HOLD_MS : Math.max(0, INSERT_MAX_MS - (Date.now() - insertSince.current));
    let leave: ReturnType<typeof setTimeout> | null = null;
    const timer = setTimeout(() => {
      setInsert('leaving');
      leave = setTimeout(() => setInsert('off'), LEAVE_MS);
    }, wait);
    return () => {
      clearTimeout(timer);
      if (leave) clearTimeout(leave);
    };
  }, [insert, wired?.phase]);

  // Unplugged while the card still waits for the hello: drop it with the dock.
  useEffect(() => {
    if (!attached && insert === 'in') setInsert('off');
  }, [attached, insert]);

  useEffect(() => {
    if (attached) {
      setShown(wired);
      setLeaving(false);
      return;
    }
    if (shown === null) return;
    setLeaving(true);
    const timer = setTimeout(() => {
      setShown(null);
      setLeaving(false);
    }, LEAVE_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attached, wired]);

  if (!shown) {
    // Nothing plugged in: the floating card with the quick on/off switch.
    if (!wired?.supported || !quickCard) return stopDialog;
    return (
      <>
        {stopDialog}
        <WiredQuickCard enabled={wired.enabled} waiting={wired.waiting} onReconnect={() => void api.reconnectWired()} />
      </>
    );
  }
  const view = attached && wired ? wired : shown;
  const device = view.device;
  const name = device?.name || view.port?.name || '';
  const phaseText =
    view.phase === 'ready'
      ? wt('phaseReady')
      : view.phase === 'lost'
        ? wt('phaseLost')
        : view.phase === 'error'
          ? wt('phaseError', { port: view.port?.name, error: view.error })
          : wt('phaseAttaching');

  const setForward = async (on: boolean) => {
    setBusy(true);
    try {
      await exec(wt('forwardLabel'), () => api.setWiredForward(on));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {stopDialog}
      {insert !== 'off' ? <InsertCard view={view} leaving={insert === 'leaving'} /> : null}
      {/* The dock rises as the card settles into it. */}
      {insert === 'in' ? null : (
      <section
        className={`wired-dock phase-${view.phase}${leaving ? ' leaving' : ''}`}
        aria-label={wt('dockLabel')}
        aria-live="polite"
      >
        <div className="wired-dock-row">
          <button
            type="button"
            className="wired-dock-main"
            disabled={!device}
            title={wt('openSettings')}
            onClick={() => device && onOpen(device.uid, 'connection')}
          >
            <WiredTile view={view} />
            <span className="wired-dock-text">
              <span className="wired-dock-name">{name}</span>
              <span className="wired-dock-meta">
                {phaseText}
                {device ? ` · ${wt('firmwareLabel')} ${device.firmware}` : ''}
              </span>
              {device || view.port ? (
                <span className="wired-dock-ids">
                  {device ? (
                    <>
                      <b>ID</b> {shortDeviceId(device.uid)}
                    </>
                  ) : null}
                  {device && view.port ? '  ·  ' : null}
                  {view.port ? (
                    <>
                      <b>USB</b> {portLabel(view.port.name)}
                    </>
                  ) : null}
                </span>
              ) : null}
            </span>
            {device ? <ChevronRight className="wired-dock-chevron" size={16} aria-hidden="true" /> : null}
          </button>
          {view.phase === 'ready' || view.phase === 'lost' ? (
            <span className="wired-dock-chips">
              <span className={`tag${view.streaming ? ' accent' : ''}`}>{view.streaming ? wt('streaming') : wt('notStreaming')}</span>
              {view.chargePaused ? <span className="tag">{wt('chargePaused')}</span> : null}
            </span>
          ) : null}
          {device ? (
            <span className="wired-dock-forward">
              <span className="wired-dock-forward-label">{wt('forwardLabel')}</span>
              <OnOffApply checked={view.forward} pending={busy} label={wt('forwardLabel')} onApply={(next) => void setForward(next)} />
            </span>
          ) : null}
          {view.phase === 'error' ? (
            <button type="button" className="button compact" onClick={() => void api.reconnectWired()}>
              {wt('reconnect')}
            </button>
          ) : (
            <button type="button" className="icon-button" aria-label={wt('disconnect')} title={wt('disconnect')} onClick={() => void api.disconnectWired()}>
              <Unplug size={16} strokeWidth={1.8} aria-hidden="true" />
            </button>
          )}
        </div>
        {view.noisy && device ? (
          <div className="wired-dock-notice" role="note">
            <AlertTriangle size={14} aria-hidden="true" />
            <span>
              <strong>{wt('noisyTitle')}</strong> {wt('noisyCopy')}
            </span>
            <button type="button" className="button compact" onClick={() => onOpen(device.uid, 'connection')}>
              <Wifi size={13} aria-hidden="true" />
              {wt('noisySetup')}
            </button>
          </div>
        ) : null}
        {view.waiting > 0 ? <div className="wired-dock-waiting">{wt('waiting', { count: view.waiting })}</div> : null}
      </section>
      )}
    </>
  );
}

/**
 * The floating card (no board on the cable): says whether the wired
 * connection is on and holds its quick switch (takes effect at once, the same
 * setting as Settings → Devices). With a board the user disconnected still
 * plugged in, it offers to connect it again.
 */
function WiredQuickCard({ enabled, waiting, onReconnect }: { enabled: boolean; waiting: number; onReconnect: () => void }) {
  const { updateSettings, exec } = useStudio();
  const wt = useWiredT();
  const [pending, setPending] = useState(false);
  const dismissed = enabled && waiting > 0;
  const status = !enabled ? wt('quickOff') : dismissed ? wt('quickDismissed') : wt('quickReady');
  const toggle = async (next: boolean) => {
    setPending(true);
    try {
      await exec(wt('enableTitle'), () => updateSettings({ wiredEnabled: next }));
    } finally {
      setPending(false);
    }
  };
  return (
    <section className={`wired-quick${enabled ? ' on' : ''}`} aria-label={wt('quickTitle')}>
      <span className="wired-quick-icon" aria-hidden="true">
        <Cable size={15} strokeWidth={1.8} />
        <span className={`wired-quick-dot${dismissed ? ' dismissed' : ''}`} />
      </span>
      <span className="wired-quick-text">
        <strong>{wt('quickTitle')}</strong>
        <span>{status}</span>
      </span>
      {dismissed ? (
        <button type="button" className="button compact" onClick={onReconnect}>
          {wt('reconnect')}
        </button>
      ) : null}
      <Switch checked={enabled} disabled={pending} aria-label={wt('enableTitle')} title={wt('enableTitle')} onChange={(event) => void toggle(event.currentTarget.checked)} />
    </section>
  );
}

/** The recording stopped because the device moved between the cable and wireless. */
function RecordingStoppedDialog({ notice, onClose }: { notice: WiredRecordingStopped; onClose: () => void }) {
  const wt = useWiredT();
  const okRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => okRef.current?.focus(), []);
  const key = notice.reason === 'plugged' ? 'recStoppedPlugged' : 'recStoppedUnplugged';
  return (
    <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div
        className="modal-panel confirm-modal-panel"
        role="alertdialog"
        aria-modal="true"
        aria-label={wt('recStoppedTitle')}
        onKeyDown={(event) => {
          if (event.key === 'Escape') onClose();
        }}
      >
        <div className="modal-icon" aria-hidden="true">
          <AlertTriangle size={34} />
        </div>
        <h3>{wt('recStoppedTitle')}</h3>
        <p>{wt(key, { name: notice.name })}</p>
        <div className="actions">
          <button ref={okRef} className="button primary" type="button" onClick={onClose}>
            {wt('ok')}
          </button>
        </div>
      </div>
    </div>
  );
}

/** The plug-in card: the board, the plug dropping into its port, then a check and the details. */
function InsertCard({ view, leaving }: { view: WiredView; leaving: boolean }) {
  const wt = useWiredT();
  const ready = view.phase === 'ready';
  const name = view.device?.name || view.port?.name || '';
  return (
    <div className={`wired-insert${leaving ? ' leaving' : ''}${ready ? ' ready' : ''}`} role="status">
      <WiredInsertScene view={view} />
      <div className="wired-insert-text">
        <strong>{wt('insertTitle')}</strong>
        <span>{ready ? wt('insertConnected', { name }) : wt('insertConnecting')}</span>
      </div>
    </div>
  );
}
