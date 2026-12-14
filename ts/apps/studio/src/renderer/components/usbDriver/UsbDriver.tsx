// The CP210x USB driver: its card in Settings → Devices and the prompt shown
// when a driverless CP210x (likely an NH board) is plugged in on Windows.
// Studio does not ship the driver: both open Silicon Labs' download page.
import { ExternalLink, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';

import type { UsbDriverState } from '../../../shared/areas/app';
import { appApi, type AppClient } from '../../areas/app/api';
import { useAreaT } from '../../areas/i18n';
import { useStudio } from '../../state/studio';
import { Card, Notice } from '../ui';
import { USB_DRIVER_STRINGS, type UsbDriverKey } from './strings';

type UT = (key: UsbDriverKey, vars?: Readonly<Record<string, unknown>>) => string;

export function useUsbDriver(): { state: UsbDriverState | null; app: AppClient } {
  const { api } = useStudio();
  const app = useMemo(() => appApi(api), [api]);
  const [state, setState] = useState<UsbDriverState | null>(null);
  useEffect(() => {
    let live = true;
    void app.usbDriverState().then((s) => live && setState(s), () => undefined);
    const off = app.on('usbDriver', setState);
    return () => {
      live = false;
      off();
    };
  }, [app]);
  return { state, app };
}

function DriverActions({ app, ut, onLater }: { app: AppClient; ut: UT; onLater?: () => void }) {
  return (
    <div className="actions">
      {onLater ? (
        <button type="button" className="button" onClick={onLater}>
          {ut('later')}
        </button>
      ) : (
        <button type="button" className="button" onClick={() => void app.refreshUsbDriver()}>
          <RefreshCw size={14} aria-hidden="true" /> {ut('recheck')}
        </button>
      )}
      <button type="button" className="button primary" onClick={() => void app.openUsbDriverPage()}>
        <ExternalLink size={14} aria-hidden="true" /> {ut('openPage')}
      </button>
    </div>
  );
}

/** Settings → Devices. */
export function UsbDriverCard() {
  const ut = useAreaT(USB_DRIVER_STRINGS);
  const { state, app } = useUsbDriver();
  if (!state) return null;
  const vars = { name: state.name, boards: state.boards.join(', ') };
  return (
    <Card title={ut('title')} copy={ut('copy', vars)}>
      {!state.needed ? (
        <>
          <Notice kind="success">{ut('builtIn')}</Notice>
          {state.linuxGroup ? (
            <>
              <Notice kind="warning">{ut('linuxGroup', { group: state.linuxGroup })}</Notice>
              <pre className="json-view">{`sudo usermod -aG ${state.linuxGroup} $USER`}</pre>
            </>
          ) : null}
        </>
      ) : !state.checked ? (
        <p className="muted">{ut('checking')}</p>
      ) : state.installed ? (
        <Notice kind="success">{ut('installed', vars)}</Notice>
      ) : (
        <>
          <Notice kind="warning">{ut('missing', vars)}</Notice>
          <p className="field-note">{ut('missingBoards', vars)}</p>
          {state.waitingDevices > 0 ? <p className="field-note">{ut('waiting', vars)}</p> : null}
          <p className="field-note">{ut('howTo')}</p>
          <DriverActions app={app} ut={ut} />
        </>
      )}
    </Card>
  );
}

/** Windows: shown while a driverless CP210x is plugged in; Later hides it until the next plug-in. */
export function UsbDriverPrompt() {
  const ut = useAreaT(USB_DRIVER_STRINGS);
  const { state, app } = useUsbDriver();
  const [dismissed, setDismissed] = useState(false);
  const waiting = state?.waitingDevices ?? 0;
  // A new plug-in (the count went back to 0 and up again) asks again.
  useEffect(() => {
    if (waiting === 0) setDismissed(false);
  }, [waiting]);
  const later = useCallback(() => setDismissed(true), []);
  if (!state || !state.needed || state.installed || waiting === 0 || dismissed) return null;
  const vars = { name: state.name, boards: state.boards.join(', ') };
  return (
    <div className="modal-backdrop">
      <div className="modal-panel" role="dialog" aria-modal="true" aria-label={ut('promptTitle')} onKeyDown={(e) => e.key === 'Escape' && later()}>
        <h3>{ut('promptTitle')}</h3>
        <p>{ut('promptCopy', vars)}</p>
        <p className="field-note">{ut('howTo')}</p>
        <DriverActions app={app} ut={ut} onLater={later} />
      </div>
    </div>
  );
}
