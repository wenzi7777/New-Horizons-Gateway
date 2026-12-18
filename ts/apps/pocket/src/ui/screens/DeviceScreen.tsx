import { Stack, useRouter } from 'expo-router';
import {
  Activity,
  Bug,
  CircleDot,
  Cpu,
  Gauge,
  RotateCcw,
  Crosshair,
  Eraser,
  Power,
  RefreshCw,
  Square,
  Trash2,
  WifiOff,
  Wrench,
} from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { boardArtFor, rfbMeasuredOnUsbPower, wifiAddressOf } from '@nhgw/host';

import type { QuickCommand, RangeMode, VrefZone } from '../../host/contract';
import { errorText } from '../../i18n/strings';
import { useConfirm, useToast, type ConfirmOptions } from '../components/feedback';
import { DeviceFlows } from '../components/DeviceFlows';
import { DeviceHero } from '../components/DeviceHero';
import { RfbBoardMap } from '../components/RfbBoardMap';
import {
  ActionRow,
  Badge,
  Body,
  Button,
  Caption,
  Card,
  Collapsible,
  Divider,
  Empty,
  FactRow,
  ListRow,
  Notice,
  Screen,
  SectionHeader,
  StatusDot,
  TextField,
  type Tone,
} from '../components/primitives';
import { addressLabel, batteryLabel, modeLabel } from '../deviceText';
import { formatDateTime, formatDuration } from '../format';
import { useI18n } from '../i18n';
import { useDeviceFps, useNow, usePocketSync, useRecordings, useSettings, useStore, useStoreSelector } from '../store';
import { useAfterTransition } from '../useAfterTransition';
import { syncErrorCode } from '../../host/sync';
import { useTheme } from '../theme';
import { ChoiceSegment } from '../components/ChoiceSegment';
import { MagnetometerCard } from '../components/MagnetometerCard';
import { DevModeCard } from '../components/DevModeCard';
import { WiredSetupCard } from '../components/WiredSetupCard';
import { isWiredDevice, useWired, useWiredT } from '../wired';

type CommandKey = QuickCommand['kind'] | 'release' | 'recording';

const VREF_ZONE_TONE: Record<VrefZone, Tone> = {
  safe: 'success',
  raised: 'accent',
  near: 'warning',
  risk: 'danger',
  auto: 'accent',
  unknown: 'muted',
};

/** The elapsed time of a device's recording in progress (null when none). */
export function useRecordingElapsed(uid: string | undefined): number | null {
  const recordings = useRecordings();
  const now = useNow(1000);
  const active = recordings.find((r) => r.uid === uid && r.inProgress);
  return active ? Math.max(0, now - active.startedAtMs) : null;
}

/** "59 fps" next to the status; the only part of the header that ticks. */
function FpsCaption({ uid }: { uid: string }) {
  const { t } = useI18n();
  const fps = useDeviceFps(uid);
  return fps > 0 ? <Caption>{t('fpsValue', { fps })}</Caption> : null;
}

function FpsFact({ uid }: { uid: string }) {
  const { t } = useI18n();
  return <FactRow label={t('liveFps')} value={String(useDeviceFps(uid))} />;
}

/** The running recording's elapsed time, ticking once a second (mounted only while recording). */
function ElapsedCaption({ uid }: { uid: string }) {
  const elapsed = useRecordingElapsed(uid);
  return elapsed !== null ? <Caption style={{ fontVariant: ['tabular-nums'] }}>{formatDuration(elapsed)}</Caption> : null;
}

/** Where the board drawing goes until the push animation ends (CalloutDiagram's default height). */
const HERO_PLACEHOLDER = 260;

/** Start/stop a device's recording with toasts; shared by the device and live screens. */
export function useRecordingToggle(uid: string | undefined) {
  const store = useStore();
  const toast = useToast();
  const confirm = useConfirm();
  const wired = useWired();
  const wt = useWiredT();
  const { t, locale } = useI18n();
  const [busy, setBusy] = useState(false);
  const toggle = async (on: boolean) => {
    if (!uid) return;
    // On the cable the readings are disturbed: ask before recording.
    if (on && isWiredDevice(wired, uid) && wired.noisy) {
      const name = store.devices().find((d) => d.uid === uid)?.displayName ?? uid;
      if (!(await confirm({ title: wt('recordTitle'), message: wt('recordMessage', { device: name }), confirmLabel: wt('recordAnyway') }))) return;
    }
    setBusy(true);
    try {
      const outcome = await store.setRecording(uid, on);
      if (outcome.ok) toast.show(on ? t('recordingStarted') : t('recordingStopped'));
      else toast.show(t('recordingError', { error: errorText(locale, outcome.message) }), 'danger');
    } catch (error) {
      toast.show(t('recordingError', { error: String((error as Error)?.message ?? error) }), 'danger');
    } finally {
      setBusy(false);
    }
  };
  return { busy, toggle };
}

export function DeviceScreen({ uid }: { uid: string }) {
  const theme = useTheme();
  const { t, locale } = useI18n();
  const router = useRouter();
  const { sync, status: syncStatus } = usePocketSync();
  const labelsEditable = syncStatus.editable;
  const store = useStore();
  const toast = useToast();
  const confirm = useConfirm();
  // Everything but fps (and lastSeenMs while online): the fps ticks several
  // times a second and is read by the small parts that show it.
  const device = useStoreSelector((s) => {
    const d = s.devices().find((entry) => entry.uid === uid);
    if (!d) return null;
    const { fps: _fps, ...rest } = d;
    return rest;
  });
  const address = useStoreSelector((s) => addressLabel(t, wifiAddressOf(s.deviceDetails()[uid]?.status)));
  const { uiStyle } = useSettings();
  const recording = useRecordingToggle(uid);
  const shown = useAfterTransition();
  const [busy, setBusy] = useState<CommandKey | null>(null);
  const [nickname, setNickname] = useState(device?.nickname ?? '');
  const [nicknameDirty, setNicknameDirty] = useState(false);
  const [scanRate, setScanRate] = useState<60 | 90>(() => ((store.devices().find((d) => d.uid === uid)?.fps ?? 0) > 75 ? 90 : 60));
  // The reading mode (ADC mV / conductance / conductance + smart Vref), sent with Apply.
  const vrefMode = device?.vref?.mode ?? 'raw';
  const [modeDraft, setModeDraft] = useState<RangeMode>(vrefMode);
  useEffect(() => {
    setModeDraft(vrefMode);
  }, [vrefMode]);

  useEffect(() => {
    if (!nicknameDirty) setNickname(device?.nickname ?? '');
  }, [device?.nickname, nicknameDirty]);

  if (!device) {
    return (
      <Screen topInset={false}>
        <Stack.Screen options={{ title: t('deviceTitle') }} />
        <Card>
          <Empty>{t('deviceGone')}</Empty>
        </Card>
      </Screen>
    );
  }

  const name = device.displayName;
  const offline = !device.online;
  const maintenance = device.mode === 'maintenance';

  // Calibration: done, or done on USB power (the table may then be off on the battery).
  const measureRfb = async () => {
    setBusy('rfb_measure');
    try {
      const outcome = await store.run(uid, { kind: 'rfb_measure' });
      if (!outcome.ok) toast.show(t('actionFailed', { error: errorText(locale, outcome.message) }), 'danger');
      else if (rfbMeasuredOnUsbPower(outcome.data)) toast.show(t('rfbUsbPowerWarning'), 'danger');
      else toast.show(t('rfbMeasured'));
    } catch (error) {
      toast.show(t('actionFailed', { error: String((error as Error)?.message ?? error) }), 'danger');
    } finally {
      setBusy(null);
    }
  };

  const run = async (key: CommandKey, command: QuickCommand, ask?: ConfirmOptions, done?: string) => {
    if (ask && !(await confirm(ask))) return;
    setBusy(key);
    try {
      const outcome = await store.run(uid, command);
      if (outcome.ok) toast.show(done ?? t('actionDone'));
      else toast.show(t('actionFailed', { error: errorText(locale, outcome.message) }), 'danger');
      return outcome.ok;
    } catch (error) {
      toast.show(t('actionFailed', { error: String((error as Error)?.message ?? error) }), 'danger');
      return false;
    } finally {
      setBusy(null);
    }
  };

  const changeScanRate = async (fps: 60 | 90) => {
    const ok = await run('scan_rate', { kind: 'scan_rate', fps }, { title: t('confirmScanRateTitle', { fps }), message: t('confirmScanRateMessage') });
    if (ok) setScanRate(fps);
  };

  // Nicknames live on the server: edited there, then mirrored here.
  const saveNickname = async () => {
    try {
      await sync.setLabel(uid, { nickname: nickname.trim() });
    } catch (error) {
      toast.show(syncErrorCode(error) === 'server_unavailable' ? t('labelsNeedServer') : t('actionFailed', { error: syncErrorCode(error) }), 'danger');
      return;
    }
    setNicknameDirty(false);
    toast.show(t('nicknameSaved'));
  };

  const remove = async () => {
    const ok = await confirm({
      title: t('confirmRemoveTitle', { device: name }),
      message: t('confirmRemoveMessage'),
      confirmLabel: t('remove'),
      destructive: true,
    });
    if (!ok) return;
    setBusy('release');
    try {
      const outcome = await store.release(uid);
      if (outcome.ok) {
        toast.show(t('deviceRemoved', { device: name }));
        if (router.canGoBack()) router.back();
      } else {
        toast.show(t('actionFailed', { error: errorText(locale, outcome.message) }), 'danger');
      }
    } finally {
      setBusy(null);
    }
  };

  const battery = batteryLabel(t, device);
  const illustrated = uiStyle === 'modern' && Boolean(boardArtFor(device.hardwareModel));
  const recState = device.recording;

  return (
    <Screen topInset={false}>
      <Stack.Screen options={{ title: name }} />

      <Card>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <StatusDot tone={offline ? 'muted' : 'success'} />
          <Body style={{ fontWeight: '600' }}>{offline ? t('deviceOffline') : t('deviceOnline')}</Body>
          {device.online ? <FpsCaption uid={uid} /> : null}
          {maintenance ? <Badge label={t('modeMaintenance')} tone="warning" icon={Wrench} /> : null}
          {recState.enabled ? <Badge label={t('recBadge')} tone="danger" solid /> : null}
          {device.devMode?.enabled ? <Badge label={t('devModeBadge')} tone="warning" icon={Bug} /> : null}
        </View>
        {offline && device.lastSeenMs ? <Caption>{t('lastSeen', { time: formatDateTime(device.lastSeenMs, locale) })}</Caption> : null}
        {illustrated ? (shown ? <DeviceHero device={device} /> : <View style={{ height: HERO_PLACEHOLDER }} />) : null}
      </Card>

      {illustrated ? <Card>{shown ? <DeviceFlows device={device} /> : <View style={{ height: 72 }} />}</Card> : null}

      {offline ? (
        <Notice tone="warning" icon={WifiOff}>
          {t('deviceOfflineNotice')}
        </Notice>
      ) : null}

      <WiredSetupCard uid={uid} />

      <Card padded={false}>
        <ListRow
          title={t('openLive')}
          subtitle={device.matrix ? `${t('openLiveCopy')} · ${t('matrixValue', { rows: device.matrix.rows, cols: device.matrix.cols })}` : t('liveNoMatrix')}
          leading={<Activity size={22} color={theme.colors.accent} />}
          disabled={!device.matrix}
          onPress={() => router.push({ pathname: '/live/[uid]', params: { uid } })}
        />
        <Divider inset={48} />
        <ListRow
          title={t('ioTitle')}
          subtitle={t('ioOpenCopy')}
          leading={<Cpu size={22} color={theme.colors.accent} />}
          onPress={() => router.push({ pathname: '/pins/[uid]', params: { uid } })}
        />
      </Card>

      <SectionHeader title={t('recordingSection')} />
      <Card>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <StatusDot tone={recState.enabled ? 'danger' : 'muted'} pulse={recState.enabled && !recState.finishing} />
          <View style={{ flex: 1 }}>
            <Body style={{ fontWeight: '600' }}>
              {recState.finishing ? t('recordingFinishing') : recState.enabled ? t('recordingActive') : t('recordingIdle')}
            </Body>
            {recState.enabled ? <ElapsedCaption uid={uid} /> : null}
          </View>
          {recState.enabled ? (
            <Button
              label={t('stopRecording')}
              icon={Square}
              variant="destructive"
              busy={recording.busy || recState.finishing}
              onPress={() => recording.toggle(false)}
            />
          ) : (
            <Button
              label={t('startRecording')}
              icon={CircleDot}
              variant="primary"
              busy={recording.busy}
              disabled={offline}
              onPress={() => recording.toggle(true)}
            />
          )}
        </View>
        {recState.error ? <Caption style={{ color: theme.colors.danger }}>{t('recordingError', { error: recState.error })}</Caption> : null}
      </Card>

      <MagnetometerCard
        device={device}
        busy={busy === 'mag' || busy === 'mag_calibration_clear'}
        run={(command) => run(command.kind, command)}
        confirmClear={() => confirm({ title: t('magCalClear'), message: t('magCalClearConfirm'), confirmLabel: t('magCalClear'), destructive: true })}
      />

      <DevModeCard
        device={device}
        busy={busy === 'dev_mode'}
        run={(command) => run(command.kind, command)}
      />

      <SectionHeader title={t('quickActions')} />
      <Card padded={false}>
        <ActionRow
          label={t('actionStatus')}
          icon={RefreshCw}
          busy={busy === 'status'}
          disabled={offline}
          onPress={() => run('status', { kind: 'status' }, undefined, t('statusRefreshed'))}
        />
        <Divider inset={48} />
        <ActionRow
          label={t('actionTare')}
          icon={Crosshair}
          busy={busy === 'tare'}
          disabled={offline}
          onPress={() =>
            run('tare', { kind: 'tare' }, { title: t('confirmTareTitle', { device: name }), message: t('confirmTareMessage') })
          }
        />
        <Divider inset={48} />
        <ActionRow
          label={t('actionTareClear')}
          icon={Eraser}
          busy={busy === 'tare_clear'}
          disabled={offline}
          onPress={() => run('tare_clear', { kind: 'tare_clear' }, { title: t('confirmTareClearTitle'), message: t('confirmTareClearMessage') })}
        />
        <Divider inset={48} />
        <ActionRow
          label={maintenance ? t('actionMaintenanceOff') : t('actionMaintenanceOn')}
          icon={Wrench}
          busy={busy === 'enter_maintenance' || busy === 'exit_maintenance'}
          disabled={offline}
          onPress={() =>
            maintenance
              ? run('exit_maintenance', { kind: 'exit_maintenance' })
              : run(
                  'enter_maintenance',
                  { kind: 'enter_maintenance' },
                  { title: t('confirmMaintenanceTitle'), message: t('confirmMaintenanceMessage', { device: name }) },
                )
          }
        />
        <Divider inset={48} />
        <ActionRow
          label={t('actionReboot')}
          icon={Power}
          busy={busy === 'reboot'}
          disabled={offline}
          onPress={() =>
            run(
              'reboot',
              { kind: 'reboot' },
              { title: t('confirmRebootTitle', { device: name }), message: t('confirmRebootMessage'), confirmLabel: t('actionReboot'), destructive: true },
            )
          }
        />
        <Divider inset={0} />
        <View style={{ padding: 16, gap: 8 }}>
          <Caption>{t('actionScanRate')}</Caption>
          <ChoiceSegment
            accessibilityLabel={t('actionScanRate')}
            options={[
              { value: 60 as const, label: '60 fps' },
              { value: 90 as const, label: '90 fps' },
            ]}
            value={scanRate}
            disabled={offline || busy === 'scan_rate'}
            onChange={changeScanRate}
          />
        </View>
      </Card>

      {device.vref ? (
        <>
          <SectionHeader title={t('vrefSection')} />
          <Card padded={false}>
            <FactRow
              label="Vref"
              value={<Badge label={`${device.vref.mv ?? '-'} mV · ${t(`vrefZone_${device.vref.zone}`)}`} tone={VREF_ZONE_TONE[device.vref.zone]} />}
            />
            <Divider />
            <FactRow
              label="Rfb"
              value={
                device.vref.rfbMedianOhm !== null
                  ? `${(device.vref.rfbMedianOhm / 1000).toFixed(2)} kΩ · ${t('rfbRowsMeasured', { n: device.vref.rfbMeasuredRows, total: device.vref.rfbRows })}`
                  : t('rfbNotMeasured')
              }
            />
            <View style={{ paddingHorizontal: 16, paddingVertical: 12, gap: 6 }}>
              <Caption>{t('rfbMapTitle')}</Caption>
              <RfbBoardMap board={device.vref.rfbBoard} onDetail={(text) => toast.show(text)} />
            </View>
            <Divider />
            <FactRow label={t('rangeSaturated')} value={device.vref.saturatedRows ?? '-'} />
            <Divider inset={0} />
            <View style={{ padding: 16, gap: 8 }}>
              <Caption>{t('rangeReadingTitle')}</Caption>
              <ChoiceSegment
                accessibilityLabel={t('rangeReadingTitle')}
                options={[
                  { value: 'raw' as const, label: t('rangeSeg_raw') },
                  { value: 'conductance' as const, label: t('rangeSeg_conductance') },
                  { value: 'auto' as const, label: t('rangeSeg_auto') },
                ]}
                value={modeDraft}
                disabled={offline || busy === 'range_mode'}
                onChange={(value) => {
                  if (value !== 'raw' && device.vref && !device.vref.calibrated) {
                    toast.show(t('rangeNeedsRfb'), 'danger');
                    return;
                  }
                  setModeDraft(value);
                }}
              />
              <Caption>
                {modeDraft === 'raw'
                  ? t('rangeReadingRawHint')
                  : modeDraft === 'conductance'
                    ? t('rangeReadingConductanceHint')
                    : t('rangeReadingAutoHint', { ceil: device.vref.autoCeilingMv ?? 700 })}
              </Caption>
              {!device.vref.calibrated ? <Caption>{t('rangeNeedsRfb')}</Caption> : null}
              <Button
                label={t('onOffApply')}
                variant="primary"
                busy={busy === 'range_mode'}
                disabled={offline || modeDraft === device.vref.mode}
                onPress={() => void run('range_mode', { kind: 'range_mode', mode: modeDraft })}
              />
            </View>

            <Divider inset={48} />
            <ActionRow
              label={t('rfbMeasure')}
              icon={Gauge}
              busy={busy === 'rfb_measure'}
              disabled={offline}
              onPress={() => void measureRfb()}
            />
            <Divider inset={48} />
            <ActionRow
              label={t('vrefReset')}
              icon={RotateCcw}
              busy={busy === 'vref_reset'}
              disabled={offline || device.vref.zone === 'safe' || device.vref.mode === 'auto'}
              onPress={() => run('vref_reset', { kind: 'vref_reset' })}
            />
          </Card>
          <Caption style={{ paddingHorizontal: 4 }}>{t('vrefMoreInStudio')}</Caption>
        </>
      ) : null}

      <SectionHeader title={t('nicknameLabel')} />
      <Card>
        <TextField
          label={t('nicknameLabel')}
          hint={labelsEditable ? t('nicknameHint') : t('labelsNeedServer')}
          editable={labelsEditable}
          value={nickname}
          placeholder={device.displayName}
          onChangeText={(text) => {
            setNickname(text);
            setNicknameDirty(true);
          }}
          onSubmitEditing={saveNickname}
          returnKeyType="done"
          maxLength={48}
        />
        {nicknameDirty ? (
          <View style={{ flexDirection: 'row', justifyContent: 'flex-end' }}>
            <Button label={t('save')} variant="primary" compact onPress={saveNickname} />
          </View>
        ) : null}
      </Card>

      <Card padded={false}>
        <FactRow label={t('infoModel')} value={device.hardwareModel || '-'} />
        <Divider />
        <FactRow label={t('infoFirmware')} value={device.firmwareVersion || '-'} />
        <Divider />
        <FactRow label={t('infoMode')} value={modeLabel(t, device.mode)} />
        <Divider />
        <FactRow label={t('infoBattery')} value={battery ?? '-'} />
        <Divider />
        <FactRow label={t('infoMatrix')} value={device.matrix ? t('matrixValue', { rows: device.matrix.rows, cols: device.matrix.cols }) : '-'} />
      </Card>

      <Collapsible title={t('techDetails')}>
        <FactRow label={t('infoUid')} value={device.uid} mono />
        <Divider />
        <FactRow label="IP" value={address ?? '-'} mono />
        <Divider />
        <FactRow label={t('infoGroup')} value={device.group || '-'} />
        <Divider />
        <FpsFact uid={uid} />
      </Collapsible>

      <Card padded={false}>
        <ActionRow label={t('removeDevice')} icon={Trash2} destructive busy={busy === 'release'} onPress={remove} />
        <Caption style={{ paddingHorizontal: 16, paddingBottom: 14 }}>{t('removeDeviceCopy')}</Caption>
      </Card>
    </Screen>
  );
}
