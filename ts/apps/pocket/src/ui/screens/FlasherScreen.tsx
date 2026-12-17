// Settings → Install NHOS: puts the factory image on a blank board plugged
// into the phone over USB OTG (@nhgw/host flasher.ts, the same flow as NH
// Studio's Tools → Install NHOS).
import { Cpu, Usb } from 'lucide-react-native';
import { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';
import {
  FLASH_BOARDS,
  flasherErrorKey,
  flasherHintKey,
  flasherPhaseKey,
  flasherText,
  type FlashBoardKey,
  type FlashChannel,
  type FlasherController,
  type FlasherStringKey,
  type FlasherView,
} from '@nhgw/host';

import { createPocketStore } from '../../host';
import { useConfirm } from '../components/feedback';
import { Body, Button, Caption, Card, Collapsible, Divider, FactRow, Mono, Notice, Screen, SegmentedControl, SwitchRow } from '../components/primitives';
import { Select } from '../components/Select';
import { useI18n } from '../i18n';
import { useTheme } from '../theme';

type FlasherHost = { flasher?: FlasherController; subscribe(listener: () => void): () => void };

/** The real host's flasher and its view (null without the native module: Expo Go, the mock). */
function useFlasher(): { flasher: FlasherController | null; view: FlasherView | null } {
  const host = createPocketStore() as unknown as FlasherHost | null;
  const flasher = host?.flasher ?? null;
  const [view, setView] = useState<FlasherView | null>(() => flasher?.view() ?? null);
  useEffect(() => {
    if (!host || !flasher) return undefined;
    const unwatch = flasher.watch();
    setView(flasher.view());
    const off = host.subscribe(() => setView(flasher.view()));
    return () => {
      off();
      unwatch();
    };
  }, [host, flasher]);
  return { flasher, view };
}

export function FlasherScreen() {
  const { locale } = useI18n();
  const { colors } = useTheme();
  const confirm = useConfirm();
  const t = useCallback((key: FlasherStringKey, vars?: Readonly<Record<string, unknown>>) => flasherText(locale, key, { app: 'NH Pocket', ...vars }), [locale]);
  const { flasher, view } = useFlasher();
  const [portId, setPortId] = useState('');
  const [board, setBoard] = useState<FlashBoardKey>('v20f');
  const [channel, setChannel] = useState<FlashChannel>('stable');
  const [wipe, setWipe] = useState(false);
  const [manual, setManual] = useState(false);

  const ports = view?.ports ?? [];
  useEffect(() => {
    if (view?.busy) return;
    if (!ports.some((p) => p.id === portId)) setPortId(ports[0]?.id ?? '');
  }, [ports, portId, view?.busy]);

  if (!flasher || !view || !view.supported) {
    return (
      <Screen topInset={false}>
        <Body dim>{t('copy')}</Body>
        <Notice tone="warning">{t('unsupported')}</Notice>
      </Screen>
    );
  }

  const port = ports.find((p) => p.id === portId) ?? null;
  const boardInfo = FLASH_BOARDS.find((b) => b.key === board)!;
  const busy = view.busy;
  const finished = view.phase === 'done' || view.phase === 'error' || view.phase === 'cancelled';
  const cachedVersion = view.cached[`${board}:${channel}`] ?? '';
  const channelName = t(channel === 'beta' ? 'channelBeta' : 'channelStable');
  const phaseKey = flasherPhaseKey(view.phase);
  const percent = Math.round(view.fraction * 100);
  const showProgress = busy && (view.phase === 'downloading' || view.phase === 'writing' || view.phase === 'verifying');

  const start = async () => {
    if (!port) return;
    const question = cachedVersion
      ? t('confirm', { version: cachedVersion, board: boardInfo.name, port: port.name })
      : t('confirmUnknownVersion', { channel: channelName, board: boardInfo.name, port: port.name });
    const ok = await confirm({ title: t('title'), message: `${question}\n\n${t('confirmNote')}`, confirmLabel: t('start'), destructive: wipe });
    if (!ok) return;
    await flasher.start({ portId: port.id, board, channel, wipeSettings: wipe, manualDownload: manual || !view.canReset });
  };

  return (
    <Screen topInset={false}>
      <Body dim>{t('copy')}</Body>

      {!busy && !finished ? (
        <>
          <Card>
            <View style={{ padding: 16, gap: 8 }}>
              <Caption>{t('stepPort')}</Caption>
              {ports.length === 0 ? (
                <Body dim>{t('noPorts')}</Body>
              ) : (
                <Select
                  label={t('stepPort')}
                  value={portId}
                  onChange={setPortId}
                  options={ports.map((p) => ({ value: p.id, label: `${p.name} · ${t(p.usb === 'usb_jtag' ? 'portJtag' : 'portUart')}` }))}
                />
              )}
            </View>
            <Divider />
            <View style={{ padding: 16, gap: 8 }}>
              <Caption>{t('stepBoard')}</Caption>
              <Select label={t('stepBoard')} value={board} onChange={setBoard} options={FLASH_BOARDS.map((b) => ({ value: b.key, label: b.name }))} />
              {port && (port.usb === 'usb_jtag') !== (boardInfo.hint === 'auto_or_boot_rst') ? (
                <Caption style={{ color: colors.warning }}>{t('portMismatch', { board: boardInfo.name, usb: t(port.usb === 'usb_jtag' ? 'portJtag' : 'portUart') })}</Caption>
              ) : null}
            </View>
            <Divider />
            <View style={{ padding: 16, gap: 8 }}>
              <Caption>{t('channel')}</Caption>
              <SegmentedControl
                accessibilityLabel={t('channel')}
                value={channel}
                onChange={setChannel}
                options={[
                  { value: 'stable', label: t('channelStable') },
                  { value: 'beta', label: t('channelBeta') },
                ]}
              />
              {cachedVersion ? <Caption>{t('cached', { version: cachedVersion })}</Caption> : null}
            </View>
            <Divider />
            {view.canReset ? (
              <>
                <SwitchRow title={t('manual')} subtitle={t('manualHint')} value={manual} onValueChange={setManual} />
                <Divider />
              </>
            ) : null}
            <SwitchRow title={t('wipe')} subtitle={t('wipeHint')} value={wipe} onValueChange={setWipe} />
          </Card>
          <Notice tone="accent" icon={Usb}>
            {view.canReset ? t(flasherHintKey(boardInfo.hint)) : t('noReset')}
          </Notice>
          <Caption>{t('wiredPaused')}</Caption>
          <Button label={t('start')} icon={Cpu} variant="primary" disabled={!port} onPress={() => void start()} />
        </>
      ) : (
        <>
          {phaseKey ? (
            <Notice tone={view.phase === 'done' ? 'success' : view.phase === 'error' ? 'danger' : view.phase === 'cancelled' ? 'warning' : 'accent'} title={t(phaseKey, { version: view.version })}>
              {view.phase === 'error' ? t(flasherErrorKey(view.error), { detail: view.errorDetail }) : view.phase === 'done' ? t('phaseDoneCopy') : undefined}
            </Notice>
          ) : null}
          {busy && view.board ? <Caption>{t(flasherHintKey(FLASH_BOARDS.find((b) => b.key === view.board)?.hint ?? 'auto'))}</Caption> : null}
          {showProgress ? (
            <View accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: percent }} style={{ gap: 6 }}>
              <View style={{ height: 6, borderRadius: 3, overflow: 'hidden', backgroundColor: colors.lineStrong }}>
                <View style={{ width: `${percent}%`, height: '100%', backgroundColor: colors.accent }} />
              </View>
              <Caption>{percent}%</Caption>
            </View>
          ) : null}
          {view.mac ? (
            <Card>
              <FactRow label={t('mac')} value={view.mac} mono />
            </Card>
          ) : null}
          <Collapsible title={t('log')} initiallyOpen={view.phase === 'error'}>
            <Mono>{view.log.join('\n')}</Mono>
          </Collapsible>
          {busy ? (
            <Button label={t('cancel')} onPress={() => flasher.cancel()} />
          ) : (
            <Button label={view.phase === 'done' ? t('again') : t('retry')} variant="primary" onPress={() => flasher.reset()} />
          )}
        </>
      )}
    </Screen>
  );
}
