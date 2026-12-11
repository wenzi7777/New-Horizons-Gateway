// The device page while the device is on the USB cable: the interference
// notice, relaying to the server (menu + Apply), Wi-Fi setup (scan, pick,
// password, Apply, wait for it to join) and which transport it uses once
// unplugged. After the device joined, unplugging hands it over to this
// phone on Wi-Fi.
import { Cable, RefreshCw, Wifi } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import {
  bootTransportOf,
  parseWifiScan,
  setTransportCommand,
  setWifiCommand,
  WIFI_SCAN_POLL_MS,
  wifiBars,
  wifiScanCommand,
  wifiStateOf,
  type BootTransport,
  type WifiScan,
} from '@nhgw/host';

import { useI18n } from '../i18n';
import { useStore, useStoreSelector } from '../store';
import { useTheme } from '../theme';
import { isWiredDevice, useWired, useWiredT } from '../wired';
import { Body, Button, Caption, Card, Divider, ListRow, Notice, SectionHeader, TextField } from './primitives';
import { Select } from './Select';

const OTHER = '\u0000other';

export function WiredSetupCard({ uid }: { uid: string }) {
  const wired = useWired();
  const store = useStore();
  const { colors } = useTheme();
  const wt = useWiredT();
  const { t } = useI18n();
  const status = useStoreSelector((s) => s.deviceDetails()[uid]?.status ?? null);
  const [scan, setScan] = useState<WifiScan | null>(null);
  const [scanning, setScanning] = useState(false);
  const [choice, setChoice] = useState('');
  const [manualSsid, setManualSsid] = useState('');
  const [password, setPassword] = useState('');
  const [joining, setJoining] = useState(false);
  const [scanError, setScanError] = useState('');
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const savedTransport = bootTransportOf(status);
  const [transport, setTransport] = useState<BootTransport>(savedTransport ?? 'wifi_udp');
  const [transportNote, setTransportNote] = useState('');
  const [forward, setForward] = useState(wired.forward);
  const [pauseCharge, setPauseCharge] = useState(wired.pauseCharge);
  const alive = useRef(true);
  useEffect(() => () => void (alive.current = false), []);
  useEffect(() => setForward(wired.forward), [wired.forward]);
  useEffect(() => setPauseCharge(wired.pauseCharge), [wired.pauseCharge]);
  useEffect(() => {
    if (savedTransport) setTransport(savedTransport);
  }, [savedTransport]);

  const ready = isWiredDevice(wired, uid) && wired.phase === 'ready';

  const runScan = async () => {
    setScanning(true);
    setScanError('');
    try {
      let refresh = true;
      for (let i = 0; i < 20 && alive.current; i++) {
        const outcome = await store.sendCommand(uid, wifiScanCommand(refresh));
        refresh = false;
        if (!outcome.ok) {
          if (alive.current) setScanError(wt('wifiScanFailed', { error: outcome.message || 'error' }));
          break;
        }
        const next = parseWifiScan(outcome.data);
        if (alive.current) {
          setScan(next);
          if (next.error) setScanError(wt('wifiScanFailed', { error: next.error }));
        }
        if (!next.scanning) break;
        await new Promise((resolve) => setTimeout(resolve, WIFI_SCAN_POLL_MS));
      }
    } finally {
      if (alive.current) setScanning(false);
    }
  };

  useEffect(() => {
    if (ready && scan === null && !scanning) void runScan();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  if (!ready) return null;

  const now = wifiStateOf((status as Record<string, unknown> | null)?.wifi);
  const networks = scan?.networks ?? [];
  const ssid = choice === OTHER ? manualSsid.trim() : choice;
  const chosen = networks.find((n) => n.ssid === choice);
  const needsPassword = choice === OTHER || !chosen?.open;
  const onOff = [
    { value: 'on' as const, label: t('onOffOn') },
    { value: 'off' as const, label: t('onOffOff') },
  ];

  const join = async () => {
    if (!ssid) return;
    setJoining(true);
    setResult(null);
    try {
      const outcome = await store.sendCommand(uid, setWifiCommand(ssid, needsPassword ? password : ''));
      const state = wifiStateOf(outcome.data);
      if (outcome.ok && (state?.connected || state?.verified)) setResult({ ok: true, text: wt('wifiDone', { ssid, ip: state.ip }) });
      else if (!outcome.ok && !state) setResult({ ok: false, text: wt('wifiCommandFailed', { error: outcome.message || 'error' }) });
      else setResult({ ok: false, text: wt('wifiFailed', { ssid }) });
    } finally {
      if (alive.current) setJoining(false);
    }
  };

  return (
    <>
      <SectionHeader title={wt('dockLabel')} />
      {wired.noisy ? (
        <Notice tone="warning" title={wt('noisyTitle')}>
          {wt('noisyCopy')}
        </Notice>
      ) : null}
      <Card>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <Cable size={18} color={colors.accent} />
          <Body style={{ flex: 1 }}>{wt('forwardLabel')}</Body>
          <View style={{ width: 96 }}>
            <Select label={wt('forwardLabel')} options={onOff} value={forward ? 'on' : 'off'} onChange={(v) => setForward(v === 'on')} />
          </View>
          <Button label={wt('apply')} compact disabled={forward === wired.forward} onPress={() => void store.setWiredForward(forward)} />
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <Body style={{ flex: 1 }}>{wt('pauseChargeLabel')}</Body>
          <View style={{ width: 96 }}>
            <Select label={wt('pauseChargeLabel')} options={onOff} value={pauseCharge ? 'on' : 'off'} onChange={(v) => setPauseCharge(v === 'on')} />
          </View>
          <Button label={wt('apply')} compact disabled={pauseCharge === wired.pauseCharge} onPress={() => void store.setWiredPauseCharge(pauseCharge)} />
        </View>
      </Card>

      <SectionHeader
        title={wt('wifiTitle')}
        caption={`${wt('wifiNow')}: ${now === null ? '-' : now.wired ? wt('wifiOffWired') : now.connected ? wt('wifiConnectedNow', { ip: now.ip, rssi: now.rssi }) : now.setupActive ? wt('wifiSetupAp') : wt('wifiNotConnected')}`}
        trailing={<Button label={scanning ? wt('wifiScanning') : wt('wifiScan')} icon={RefreshCw} compact busy={scanning} disabled={scanning || joining} onPress={() => void runScan()} />}
      />
      <Caption>{wt('wifiCopy')}</Caption>
      <Card padded={false}>
        {networks.length === 0 && !scanning && !scanError ? (
          <View style={{ padding: 16 }}>
            <Caption>{wt('wifiNone')}</Caption>
          </View>
        ) : null}
        {scanError && !scanning ? (
          <View style={{ padding: 16 }}>
            <Caption style={{ color: colors.danger }}>{scanError}</Caption>
          </View>
        ) : null}
        {networks.map((n) => (
          <View key={n.ssid}>
            <ListRow
              title={n.ssid}
              subtitle={`${n.open ? `${wt('wifiOpenNetwork')} · ` : ''}${n.rssi} dBm`}
              leading={<Wifi size={20} color={choice === n.ssid ? colors.accent : wifiBars(n.rssi) >= 2 ? colors.text : colors.textDim} />}
              trailing={choice === n.ssid ? <Body style={{ color: colors.accent }}>✓</Body> : undefined}
              chevron={false}
              onPress={() => setChoice(n.ssid)}
            />
            <Divider inset={48} />
          </View>
        ))}
        <ListRow title={wt('wifiOther')} chevron={false} trailing={choice === OTHER ? <Body style={{ color: colors.accent }}>✓</Body> : undefined} onPress={() => setChoice(OTHER)} />
      </Card>
      <Caption>{wt('wifi5gHint')}</Caption>
      {choice ? (
        <Card>
          {choice === OTHER ? <TextField label={wt('wifiSsid')} value={manualSsid} maxLength={32} autoCapitalize="none" autoCorrect={false} onChangeText={setManualSsid} /> : null}
          {needsPassword ? (
            <TextField label={wt('wifiPassword')} value={password} maxLength={63} secureTextEntry autoCapitalize="none" autoCorrect={false} onChangeText={setPassword} />
          ) : null}
          <Button
            label={joining ? wt('wifiApplying') : wt('wifiApply')}
            variant="primary"
            busy={joining}
            disabled={!ssid || joining || (needsPassword && password.length > 0 && password.length < 8)}
            onPress={() => void join()}
          />
          {result ? <Notice tone={result.ok ? 'success' : 'danger'}>{result.text}</Notice> : null}
        </Card>
      ) : null}

      <SectionHeader title={wt('transportTitle')} caption={transportNote || wt('transportHint')} />
      <Card>
        <Select
          label={wt('transportTitle')}
          options={[
            { value: 'wifi_udp' as const, label: wt('transportWifi') },
            { value: 'espnow' as const, label: wt('transportEspnow') },
          ]}
          value={transport}
          onChange={setTransport}
        />
        <Button
          label={wt('apply')}
          disabled={transport === savedTransport}
          onPress={() =>
            void store.sendCommand(uid, setTransportCommand(transport)).then((outcome) => {
              if (outcome.ok && alive.current) setTransportNote(wt('transportSaved'));
            })
          }
        />
      </Card>
    </>
  );
}
