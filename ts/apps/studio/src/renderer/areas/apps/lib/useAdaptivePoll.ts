// A poll that adapts to the link: it asks again after twice the last round
// trip (never faster than minMs), so a slow relay (ESP-NOW via a Hub) is never
// more than half busy with it. Skips while paused or the window is hidden.
// Shared by the device's apps page (app_view) and NH IDE's Device tab.
import { useEffect, useRef } from 'react';

/** The fastest a poll asks by default. */
export const MIN_POLL_MS = 1000;

/**
 * Runs `tick` while `enabled`. `tick` resolves true when it reached the device
 * (its time then sets the next interval) and false when it was skipped.
 */
export function useAdaptivePoll(enabled: boolean, tick: () => Promise<boolean>, options: { minMs?: number; paused?: () => boolean } = {}): void {
  const tickRef = useRef(tick);
  tickRef.current = tick;
  const pausedRef = useRef(options.paused);
  pausedRef.current = options.paused;
  const minMs = options.minMs ?? MIN_POLL_MS;
  useEffect(() => {
    if (!enabled) return undefined;
    let cancelled = false;
    let timer = 0;
    let intervalMs = minMs;
    const run = async () => {
      if (cancelled) return;
      if (!pausedRef.current?.() && document.visibilityState === 'visible') {
        const started = performance.now();
        try {
          if ((await tickRef.current()) && !cancelled) {
            // Twice the round trip, so the poll never takes more than half the link.
            intervalMs = nextPollInterval(performance.now() - started, minMs);
          }
        } catch {
          // Retried on the next tick.
        }
      }
      if (!cancelled) timer = window.setTimeout(() => void run(), intervalMs);
    };
    void run();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [enabled, minMs]);
}

/** Twice the round trip, at least minMs. */
export function nextPollInterval(roundTripMs: number, minMs = MIN_POLL_MS): number {
  return Math.max(minMs, Math.round(roundTripMs * 2));
}
