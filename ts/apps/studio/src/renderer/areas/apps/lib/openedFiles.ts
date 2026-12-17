// Files the OS handed NH Studio (double-click a .nhapp / .nha, Open With …),
// passed from the app shell (useOpenedAppFiles in App.tsx, always mounted) to
// the page that handles them: sources to NH IDE (StudioPage), packages to the
// App Library's install dialog (LibraryPage). Each page drains its own queue
// when it mounts and again whenever something new arrives.
import { useEffect } from 'react';

import type { AppPackage, OpenedFile } from '../../../../shared/areas/apps';
import type { StudioApi } from '../../../../shared/contract';
import type { Route } from '../../../lib/navigation';
import { appsApi } from '../api';

export type OpenedSource = Extract<OpenedFile, { type: 'source' }>;
export type OpenedPackage = { pkg: AppPackage } | { name: string; error: string };
export type OpenedSourceItem = OpenedSource | { type: 'error'; name: string; error: string };

const sources: OpenedSourceItem[] = [];
const packages: OpenedPackage[] = [];
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

/** Sorts what takeOpenedFiles returned into the two queues; says which page to show. */
export function queueOpened(files: readonly OpenedFile[]): 'studio' | 'library' | null {
  let target: 'studio' | 'library' | null = null;
  for (const file of files) {
    if (file.type === 'source') {
      sources.push(file);
      target = 'studio';
    } else if (file.type === 'package') {
      packages.push({ pkg: file.pkg });
      target ??= 'library';
    } else if (file.name.toLowerCase().endsWith('.nha')) {
      packages.push({ name: file.name, error: file.error });
      target ??= 'library';
    } else {
      sources.push(file);
      target = 'studio';
    }
  }
  if (files.length) notify();
  return target;
}

export function takeOpenedSources(): OpenedSourceItem[] {
  return sources.splice(0);
}

export function takeOpenedPackages(): OpenedPackage[] {
  return packages.splice(0);
}

export function onOpened(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The app shell's half: fetch what the OS opened (at start and on each 'opened' event) and go to its page. */
export function useOpenedAppFiles(api: StudioApi, navigate: (route: Route) => void): void {
  useEffect(() => {
    const client = appsApi(api);
    let alive = true;
    const pull = () => {
      client.takeOpenedFiles().then(
        (files) => {
          if (!alive) return;
          const target = queueOpened(files);
          if (target) navigate({ area: 'apps', path: target === 'studio' ? ['studio'] : [] });
        },
        () => undefined,
      );
    };
    pull();
    const off = client.on('opened', pull);
    return () => {
      alive = false;
      off();
    };
  }, [api, navigate]);
}
