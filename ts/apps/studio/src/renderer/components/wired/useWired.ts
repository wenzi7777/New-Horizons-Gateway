// The wired (USB) device for the renderer: its view, the shared strings
// (@nhgw/host wiredStrings) in the app's language, and the guard that asks
// before recording a noisy wired board.
import { useCallback } from 'react';
import { wiredText, type WiredStringKey, type WiredView } from '@nhgw/host';

import { useStudio } from '../../state/studio';
import type { ConfirmRequest } from '../ui';

export function useWiredT(): (key: WiredStringKey, vars?: Readonly<Record<string, unknown>>) => string {
  const { locale } = useStudio();
  return useCallback((key: WiredStringKey, vars?: Readonly<Record<string, unknown>>) => wiredText(locale, key, { app: 'NH Studio', ...vars }), [locale]);
}

export function useWired(): WiredView | null {
  return useStudio().snapshot?.wired ?? null;
}

/** Whether `uid` is the wired device right now. */
export function isWiredDevice(wired: WiredView | null, uid: string): boolean {
  return wired !== null && wired.phase !== 'none' && wired.device?.uid === uid;
}

/**
 * Before starting a recording: if the device is the wired one and its board
 * reads noisily on USB, ask. Resolves true to go ahead.
 */
export function useRecordGuard(ask: (request: ConfirmRequest) => Promise<boolean>): (uid: string, deviceName: string) => Promise<boolean> {
  const wired = useWired();
  const wt = useWiredT();
  return useCallback(
    async (uid: string, deviceName: string) => {
      if (!isWiredDevice(wired, uid) || !wired?.noisy) return true;
      return ask({ title: wt('recordTitle'), message: wt('recordMessage', { device: deviceName }), confirmLabel: wt('recordAnyway') });
    },
    [ask, wired, wt],
  );
}
