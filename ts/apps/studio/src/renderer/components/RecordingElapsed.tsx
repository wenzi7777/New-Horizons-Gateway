// The elapsed time of a device's recording in progress, ticking once a second
// (as NH Pocket's LiveScreen / DeviceScreen). Taken from the recordings list:
// the in-progress item of this device and its start time. Mount it only while
// recording, so no timer runs otherwise.

import { useEffect, useState } from 'react';
import type { RecordingSummary } from '../../shared/contract';

import { formatDuration } from '../lib/format';
import { useStudio } from '../state/studio';

/** The start of `uid`'s recording in progress, or null when the list has none (yet). */
export function activeRecordingStart(recordings: readonly RecordingSummary[], uid: string): number | null {
  const active = recordings.find((r) => r.uid === uid && r.inProgress);
  return active ? active.startedAtMs : null;
}

function useNow(intervalMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
}

export function RecordingElapsed({ uid, prefix = '' }: { uid: string; prefix?: string }) {
  const { snapshot } = useStudio();
  const now = useNow(1000);
  const started = activeRecordingStart(snapshot?.recordings ?? [], uid);
  if (started === null) return null;
  return <span className="rec-elapsed">{prefix}{formatDuration(Math.max(0, now - started))}</span>;
}
