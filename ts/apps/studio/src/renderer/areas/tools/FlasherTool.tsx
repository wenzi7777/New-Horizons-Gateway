// Tools → Install NHOS: puts the factory image on a blank board over USB
// (@nhgw/host flasher.ts, run in the main process). Pick the port and the
// board, read how that board enters download mode, install.
import { Cpu, Usb } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';

import {
  FLASH_BOARDS,
  flasherErrorKey,
  flasherHintKey,
  flasherPhaseKey,
  flasherText,
  type FlashBoardKey,
  type FlashChannel,
  type FlasherStringKey,
  type FlasherView,
} from '@nhgw/host';

import { ChoiceSegment } from '../../components/callout/ChoiceSegment';
import { Card, Disclosure, Facts, Notice, SwitchRow, useConfirm } from '../../components/ui';
import { useStudio } from '../../state/studio';
import { toolsApi } from './api';
import './tools-terminal-files.css';

export function FlasherTool() {
  const { api, locale } = useStudio();
  const tools = useMemo(() => toolsApi(api), [api]);
  const ft = useCallback((key: FlasherStringKey, vars?: Readonly<Record<string, unknown>>) => flasherText(locale, key, { app: 'NH Studio', ...vars }), [locale]);
  const [view, setView] = useState<FlasherView | null>(null);
  const [portId, setPortId] = useState('');
  const [board, setBoard] = useState<FlashBoardKey>('v20f');
  const [channel, setChannel] = useState<FlashChannel>('stable');
  const [wipe, setWipe] = useState(false);
  const [manual, setManual] = useState(false);
  const [confirmNode, confirm] = useConfirm();

  useEffect(() => {
    let alive = true;
    const off = api.onAreaEvent('tools', 'flasher', (payload) => {
      if (alive) setView(payload as FlasherView);
    });
    void tools.flasherWatch().then((v) => alive && setView(v));
    return () => {
      alive = false;
      off();
      void tools.flasherUnwatch();
    };
  }, [api, tools]);

  // Keep a port picked while one is there.
  const ports = view?.ports ?? [];
  useEffect(() => {
    if (view?.busy) return;
    if (!ports.some((p) => p.id === portId)) setPortId(ports[0]?.id ?? '');
  }, [ports, portId, view?.busy]);

  // A bridge (CP210x / CH340) means v1.0.F or a GCU; the S3's own USB means v1.5.F / v2.0.F.
  const port = ports.find((p) => p.id === portId) ?? null;
  const boardInfo = FLASH_BOARDS.find((b) => b.key === board)!;

  if (!view) return <Card title={ft('title')} copy={ft('copy')} />;
  if (!view.supported) {
    return (
      <Card title={ft('title')} copy={ft('copy')}>
        <Notice kind="warning">{ft('unsupported')}</Notice>
      </Card>
    );
  }

  const busy = view.busy;
  const finished = view.phase === 'done' || view.phase === 'error' || view.phase === 'cancelled';
  const cachedVersion = view.cached[`${board}:${channel}`] ?? '';
  const channelName = ft(channel === 'beta' ? 'channelBeta' : 'channelStable');

  const start = async () => {
    if (!port) return;
    const message = (
      <>
        <p>
          {cachedVersion
            ? ft('confirm', { version: cachedVersion, board: boardInfo.name, port: port.name })
            : ft('confirmUnknownVersion', { channel: channelName, board: boardInfo.name, port: port.name })}
        </p>
        <p className="muted">{ft('confirmNote')}</p>
      </>
    );
    if (!(await confirm({ title: ft('title'), message, confirmLabel: ft('start'), danger: wipe }))) return;
    await tools.flasherStart({ portId: port.id, board, channel, wipeSettings: wipe, manualDownload: manual || !view.canReset });
  };

  const phaseKey = flasherPhaseKey(view.phase);
  const percent = Math.round(view.fraction * 100);
  const showProgress = busy && (view.phase === 'downloading' || view.phase === 'writing' || view.phase === 'verifying');

  return (
    <Card
      title={ft('title')}
      copy={ft('copy')}
      actions={
        busy ? (
          <button className="button" type="button" onClick={() => void tools.flasherCancel()}>
            {ft('cancel')}
          </button>
        ) : finished ? (
          <button className="button" type="button" onClick={() => void tools.flasherReset()}>
            {view.phase === 'done' ? ft('again') : ft('retry')}
          </button>
        ) : (
          <button className="button primary" type="button" disabled={!port} onClick={() => void start()}>
            <Cpu size={16} aria-hidden="true" /> {ft('start')}
          </button>
        )
      }
    >
      {confirmNode}
      {!busy && !finished ? (
        <div className="stack flasher-form">
          <div className="flasher-field">
            <strong>{ft('stepPort')}</strong>
            {ports.length === 0 ? (
              <Notice kind="info">{ft('noPorts')}</Notice>
            ) : (
              <ChoiceSegment
                label={ft('stepPort')}
                value={portId || null}
                onChange={setPortId}
                options={ports.map((p) => ({
                  value: p.id,
                  label: (
                    <span className="flasher-port">
                      <Usb size={13} aria-hidden="true" /> {p.name}
                    </span>
                  ),
                  detail: ft(p.usb === 'usb_jtag' ? 'portJtag' : 'portUart'),
                }))}
              />
            )}
          </div>
          <div className="flasher-field">
            <strong>{ft('stepBoard')}</strong>
            <ChoiceSegment label={ft('stepBoard')} value={board} onChange={setBoard} options={FLASH_BOARDS.map((b) => ({ value: b.key, label: b.name }))} />
            {port && (port.usb === 'usb_jtag') !== (boardInfo.hint === 'auto_or_boot_rst') ? (
              <Notice kind="warning">{ft('portMismatch', { board: boardInfo.name, usb: ft(port.usb === 'usb_jtag' ? 'portJtag' : 'portUart') })}</Notice>
            ) : null}
          </div>
          <div className="flasher-field">
            <strong>{ft('channel')}</strong>
            <ChoiceSegment
              label={ft('channel')}
              value={channel}
              onChange={setChannel}
              options={[
                { value: 'stable', label: ft('channelStable') },
                { value: 'beta', label: ft('channelBeta') },
              ]}
            />
            {cachedVersion ? <span className="muted">{ft('cached', { version: cachedVersion })}</span> : null}
          </div>
          <Notice kind="info">{view.canReset ? ft(flasherHintKey(boardInfo.hint)) : ft('noReset')}</Notice>
          {view.canReset ? <SwitchRow checked={manual} onChange={setManual} title={ft('manual')} copy={ft('manualHint')} /> : null}
          <SwitchRow checked={wipe} onChange={setWipe} title={ft('wipe')} copy={ft('wipeHint')} />
          <p className="muted">{ft('wiredPaused')}</p>
        </div>
      ) : null}

      {busy || finished ? (
        <div className="stack">
          {phaseKey ? (
            <Notice kind={view.phase === 'done' ? 'success' : view.phase === 'error' ? 'error' : view.phase === 'cancelled' ? 'warning' : 'info'}>
              {ft(phaseKey, { version: view.version })}
              {view.phase === 'error' ? <> {ft(flasherErrorKey(view.error), { detail: view.errorDetail })}</> : null}
            </Notice>
          ) : null}
          {busy && view.board ? <Notice kind="info">{ft(flasherHintKey(FLASH_BOARDS.find((b) => b.key === view.board)?.hint ?? 'auto'))}</Notice> : null}
          {showProgress ? (
            <div className="flasher-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
              <div className="progress-track">
                <div className="progress-fill" style={{ width: `${percent}%` }} />
              </div>
              <span className="muted">{percent}%</span>
            </div>
          ) : null}
          {view.phase === 'done' ? <p className="muted">{ft('phaseDoneCopy')}</p> : null}
          {view.mac ? <Facts items={[[ft('mac'), view.mac]]} /> : null}
          <Disclosure summary={ft('log')} defaultOpen={view.phase === 'error'}>
            <pre className="flasher-log">{view.log.join('\n')}</pre>
          </Disclosure>
        </div>
      ) : null}
    </Card>
  );
}
