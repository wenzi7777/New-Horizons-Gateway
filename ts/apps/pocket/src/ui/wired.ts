// The wired (USB) device for Pocket's screens: its view, the shared strings
// (@nhgw/host wiredStrings) in the app's language.
import { useCallback } from 'react';
import { wiredText, type WiredStringKey, type WiredView } from '@nhgw/host';

import { useI18n } from './i18n';
import { useStoreSelector } from './store';

export function useWired(): WiredView {
  return useStoreSelector((store) => store.wired());
}

export function useWiredT(): (key: WiredStringKey, vars?: Readonly<Record<string, unknown>>) => string {
  const { locale } = useI18n();
  return useCallback((key: WiredStringKey, vars?: Readonly<Record<string, unknown>>) => wiredText(locale, key, { app: 'NH Pocket', ...vars }), [locale]);
}

export function isWiredDevice(wired: WiredView, uid: string | undefined): boolean {
  return !!uid && wired.phase !== 'none' && wired.device?.uid === uid;
}
