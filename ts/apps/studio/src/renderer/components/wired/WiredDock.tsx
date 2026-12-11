// The wired (USB) device, docked at the bottom of every page (one at a time).
//
// Plugging a board in plays the insert card: it rises from the bottom, the
// cable slides into the board's port, a check pops once the device said
// hello, and the card settles into the dock. Unplugging drops the dock away.
// Clicking the dock opens the device's settings (where its Wi-Fi is set up);
// the dock also holds the relay-to-server setting (menu + Apply) and, while
// the board reads noisily on USB, the advice to go wireless.
import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Cable, ChevronRight, Unplug, Wifi } from 'lucide-react';
import type { WiredRecordingStopped, WiredView } from '@nhgw/host';

import { useStudio } from '../../state/studio';
import { OnOffApply } from '../ui';
import { useWired, useWiredT } from './useWired';
import './wired.css';

/** How long the insert card stays after the hello before it settles into the dock. */
const INSERT_HOLD_MS = 1100;
/** The card gives up waiting for the hello after this and settles anyway. */
const INSERT_MAX_MS = 4000;
const LEAVE_MS = 260;

export function WiredDock({ onOpen }: { onOpen: (uid: string, section?: string) => void }) {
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
    // Nothing plugged in: a small marker says the cable works here.
    if (!wired?.supported) return stopDialog;
    return (
      <>
        {stopDialog}
        <WiredIdleMarker waiting={wired.waiting} onReconnect={() => void api.reconnectWired()} />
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
            <span className="wired-dock-icon" aria-hidden="true">
              <Cable size={18} strokeWidth={1.8} />
              <span className={`wired-dock-led phase-${view.phase}`} />
            </span>
            <span className="wired-dock-text">
              <span className="wired-dock-name">{name}</span>
              <span className="wired-dock-meta">
                {phaseText}
                {device ? ` · ${device.model} · ${device.firmware}` : ''}
              </span>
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
 * The idle marker (no board on the cable): a small cable icon in the corner;
 * hovering says a USB board can be used here. With a board the user
 * disconnected still plugged in, clicking reconnects it.
 */
function WiredIdleMarker({ waiting, onReconnect }: { waiting: number; onReconnect: () => void }) {
  const wt = useWiredT();
  const text = waiting > 0 ? wt('idleDismissed') : wt('idleReady');
  return (
    <div className="wired-idle">
      <button
        type="button"
        className={`wired-idle-button${waiting > 0 ? ' dismissed' : ''}`}
        aria-label={text}
        aria-disabled={waiting === 0}
        onClick={() => waiting > 0 && onReconnect()}
      >
        <Cable size={14} strokeWidth={1.8} aria-hidden="true" />
        <span className="wired-idle-dot" aria-hidden="true" />
      </button>
      <span className="wired-idle-tip" role="tooltip">
        <strong>{wt('idleTitle')}</strong>
        <span>{text}</span>
      </span>
    </div>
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

/** The plug-in card: a cable sliding into the board, then a check. */
function InsertCard({ view, leaving }: { view: WiredView; leaving: boolean }) {
  const wt = useWiredT();
  const ready = view.phase === 'ready';
  const name = view.device?.name || view.port?.name || '';
  return (
    <div className={`wired-insert${leaving ? ' leaving' : ''}${ready ? ' ready' : ''}`} role="status">
      <svg className="wired-insert-art" viewBox="0 0 220 84" aria-hidden="true">
        {/* the cable and its USB-C plug, sliding in from the left */}
        <g className="wired-insert-plug">
          <path d="M-40 42 H58" className="wired-cable" />
          <rect x="56" y="31" width="34" height="22" rx="6" className="wired-plug-body" />
          <rect x="88" y="36.5" width="16" height="11" rx="5.5" className="wired-plug-tip" />
        </g>
        {/* the board with its port on the left edge */}
        <g className="wired-insert-board">
          <rect x="108" y="14" width="92" height="56" rx="9" className="wired-board" />
          <rect x="102" y="35" width="14" height="14" rx="4" className="wired-port" />
          <rect x="132" y="28" width="22" height="22" rx="3" className="wired-chip" />
          <circle cx="180" cy="28" r="3.5" className="wired-led" />
        </g>
        <g className="wired-insert-check" transform="translate(186 62)">
          <circle r="13" />
          <path d="M-5.5 0.5 L-1.5 4.5 L6 -4" />
        </g>
      </svg>
      <div className="wired-insert-text">
        <strong>{wt('insertTitle')}</strong>
        <span>{ready ? wt('insertConnected', { name }) : wt('insertConnecting')}</span>
      </div>
    </div>
  );
}
