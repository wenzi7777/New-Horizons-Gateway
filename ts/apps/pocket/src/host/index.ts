// The real PocketStore: the shared app host (@nhgw/host) on the native module
// and expo-sharing. Screens import this (or src/host/mockStore.ts).
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';
import { AppHost, type HostFiles, type HostNative, type SerialEvent } from '@nhgw/host';

import NhGatewayNative from '../../modules/nh-gateway-native/src/NhGatewayNativeModule';
import type { PocketStore } from './contract';
import { createLiveViews, demoProfileText, memoryFiles, type LiveViews } from './liveViews';
import { secureCredentials } from './secureCredentials';
import { createPocketSync, networkReader, type PocketSync } from './sync';

export type { PocketStore } from './contract';

/** Reported upstream (hello / gateway_status). */
export const POCKET_VERSION = 'v2.1.0';

let instance: AppHost | null = null;
let syncInstance: PocketSync | null = null;

/**
 * The app's one host. null where the native module is missing (Expo Go,
 * iOS, web): the UI then falls back to the mock store or says so.
 */
export function createPocketStore(): PocketStore | null {
  if (instance !== null) return instance;
  if (NhGatewayNative === null) return null;
  instance = new AppHost({
    native: withSerial(NhGatewayNative),
    clientType: 'pocket',
    platform: 'android',
    version: POCKET_VERSION,
    share: (fileUri, options) => Sharing.shareAsync(fileUri, options),
  });
  return instance;
}

/**
 * The module as the host's HostNative, plus addSerialListener (the module has
 * the onSerial event; the host wants a listener method that also starts and
 * stops the board polling). Builds without serial stay without it.
 */
function withSerial(module: NonNullable<typeof NhGatewayNative>): HostNative {
  const native = module as unknown as HostNative;
  if (typeof module.serialOpen !== 'function' || typeof module.serialWatch !== 'function') return native;
  let listeners = 0;
  const addSerialListener = (listener: (event: SerialEvent) => void) => {
    const sub = module.addListener('onSerial', listener);
    if (listeners++ === 0) module.serialWatch!(true);
    return {
      remove: () => {
        sub.remove();
        if (--listeners === 0) module.serialWatch!(false);
      },
    };
  };
  return new Proxy(native, {
    get(target, prop, receiver) {
      if (prop === 'addSerialListener') return addSerialListener;
      // The module takes the lines as two arguments; the host passes one object.
      if (prop === 'serialSetSignals') {
        const set = module.serialSetSignals;
        return typeof set === 'function'
          ? (id: string, signals: { dtr: boolean; rts: boolean }) => set.call(module, id, signals.dtr, signals.rts)
          : undefined;
      }
      const value: unknown = Reflect.get(target, prop, receiver);
      return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
    },
  });
}

/** Server sync on the real host (null without the native module: the mock is used). */
export function getPocketSync(): PocketSync | null {
  if (syncInstance !== null) return syncInstance;
  if (createPocketStore() === null || instance === null) return null;
  const model = String((Platform.constants as { Model?: unknown } | undefined)?.Model ?? '').trim();
  syncInstance = createPocketSync(instance, NhGatewayNative as unknown as HostNative, model || 'Android', networkReader(NhGatewayNative), secureCredentials);
  return syncInstance;
}

let liveViewsInstance: LiveViews | null = null;

/** The live screen's per-device views and the synced profiles (a demo folder without the native module). */
export function getLiveViews(): LiveViews {
  if (liveViewsInstance !== null) return liveViewsInstance;
  liveViewsInstance =
    NhGatewayNative !== null
      ? createLiveViews(NhGatewayNative as unknown as HostFiles)
      : createLiveViews(memoryFiles({ 'profiles/demo-ring.json': demoProfileText() }));
  return liveViewsInstance;
}
