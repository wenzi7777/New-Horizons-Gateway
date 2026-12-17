// Device settings > Connection, while the device is on the USB cable: the
// interference notice, Wi-Fi setup (scan, pick, password, Apply, wait for the
// device to join) and which transport it uses once unplugged. After the
// device joined, unplugging hands it over to this Studio on Wi-Fi.
import { useEffect, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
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
  type CommandOutcome,
  type WifiScan,
} from '@nhgw/host';

import type { DeviceView } from '../../../shared/contract';
import { Card, Field, Notice, OnOffApply, Select, TextInput } from '../../components/ui';
import { ChoiceSegment } from '../../components/callout/ChoiceSegment';
import { isWiredDevice, useWired, useWiredT } from '../../components/wired/useWired';
import { useStudio } from '../../state/studio';

type Send = (label: string, payload: Record<string, unknown>, options?: { success?: string | false }) => Promise<CommandOutcome>;

const OTHER = '\u0000other';

export function WiredSetupCard({ device, status, send }: { device: DeviceView; status: Record<string, unknown>; send: Send }) {
  const wired = useWired();
  const { api, exec } = useStudio();
  const wt = useWiredT();
  const [scan, setScan] = useState<WifiScan | null>(null);
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState('');
  const [choice, setChoice] = useState('');
  const [manualSsid, setManualSsid] = useState('');
  const [password, setPassword] = useState('');
  const [joining, setJoining] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const savedTransport = bootTransportOf(status);
  const [transport, setTransport] = useState<BootTransport>(savedTransport ?? 'wifi_udp');
  const [transportNote, setTransportNote] = useState('');
  const alive = useRef(true);
  useEffect(() => () => void (alive.current = false), []);
  useEffect(() => {
    if (savedTransport) setTransport(savedTransport);
  }, [savedTransport]);

  const ready = isWiredDevice(wired, device.uid) && wired?.phase === 'ready';

  // Scan: the first request starts it, then poll until the device says it is done.
  const runScan = async () => {
    setScanning(true);
    setScanError('');
    try {
      let refresh = true;
      for (let i = 0; i < 20 && alive.current; i++) {
        const outcome = await api.sendCommand(device.uid, wifiScanCommand(refresh));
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

  // The list as soon as the section opens.
  useEffect(() => {
    if (ready && scan === null && !scanning) void runScan();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  if (!ready || !wired) return null;

  const now = wifiStateOf(status.wifi);
  const networks = scan?.networks ?? [];
  const ssid = choice === OTHER ? manualSsid.trim() : choice;
  const chosen = networks.find((n) => n.ssid === choice);
  const needsPassword = choice === OTHER || !chosen?.open;

  const join = async () => {
    if (!ssid) return;
    setJoining(true);
    setResult(null);
    try {
      const outcome = await send(wt('wifiApply'), setWifiCommand(ssid, needsPassword ? password : ''), { success: false });
      const state = wifiStateOf(outcome.data);
      if (outcome.ok && (state?.connected || state?.verified)) setResult({ ok: true, text: wt('wifiDone', { ssid, ip: state.ip }) });
      else if (!outcome.ok && !state) setResult({ ok: false, text: wt('wifiCommandFailed', { error: outcome.message || 'error' }) });
      else setResult({ ok: false, text: wt('wifiFailed', { ssid }) });
    } finally {
      setJoining(false);
    }
  };

  const saveTransport = async () => {
    setTransportNote('');
    const outcome = await send(wt('transportTitle'), setTransportCommand(transport), { success: false });
    if (outcome.ok) setTransportNote(wt('transportSaved'));
  };

  return (
    <Card title={wt('wifiTitle')} copy={wt('wifiCopy')}>
      {wired.noisy ? (
        <Notice kind="warning">
          <strong>{wt('noisyTitle')}</strong> {wt('noisyCopy')}
        </Notice>
      ) : null}
      <div className="wired-wifi-actions">
        <span>{wt('forwardLabel')}</span>
        <OnOffApply checked={wired.forward} label={wt('forwardLabel')} onApply={(on) => void exec(wt('forwardLabel'), () => api.setWiredForward(on))} />
        <span>{wt('pauseChargeLabel')}</span>
        <OnOffApply checked={wired.pauseCharge} label={wt('pauseChargeLabel')} onApply={(on) => void exec(wt('pauseChargeLabel'), () => api.setWiredPauseCharge(on))} />
      </div>
      <p className="muted">
        {wt('wifiNow')}: {now === null ? '-' : now.wired ? wt('wifiOffWired') : now.connected ? wt('wifiConnectedNow', { ip: now.ip, rssi: now.rssi }) : now.setupActive ? wt('wifiSetupAp') : wt('wifiNotConnected')}
      </p>

      <div className="wired-wifi-actions">
        <strong>{wt('wifiNetwork')}</strong>
        <button type="button" className="button compact" disabled={scanning || joining} onClick={() => void runScan()}>
          <RefreshCw size={13} aria-hidden="true" className={scanning ? 'spin' : undefined} />
          {scanning ? wt('wifiScanning') : wt('wifiScan')}
        </button>
        <span className="muted small">{wt('wifi5gHint')}</span>
      </div>
      <ul className="wired-wifi-list" role="listbox" aria-label={wt('wifiNetwork')}>
        {networks.length === 0 && !scanning && !scanError ? <li className="muted">{wt('wifiNone')}</li> : null}
        {networks.map((n) => (
          <li key={n.ssid}>
            <button type="button" role="option" aria-selected={choice === n.ssid} className={`wired-wifi-item${choice === n.ssid ? ' selected' : ''}`} onClick={() => setChoice(n.ssid)}>
              <Bars level={wifiBars(n.rssi)} />
              <span className="ssid">{n.ssid}</span>
              <span className="meta">
                {n.open ? `${wt('wifiOpenNetwork')} · ` : ''}
                {n.rssi} dBm
              </span>
            </button>
          </li>
        ))}
        <li>
          <button type="button" role="option" aria-selected={choice === OTHER} className={`wired-wifi-item${choice === OTHER ? ' selected' : ''}`} onClick={() => setChoice(OTHER)}>
            <span className="ssid">{wt('wifiOther')}</span>
          </button>
        </li>
      </ul>
      {scanError && !scanning ? <Notice kind="error">{scanError}</Notice> : null}

      <div className="wired-wifi-form">
        {choice === OTHER ? (
          <Field label={wt('wifiSsid')}>{(id) => <TextInput id={id} value={manualSsid} maxLength={32} onChange={(e) => setManualSsid(e.target.value)} />}</Field>
        ) : null}
        {choice && needsPassword ? (
          <Field label={wt('wifiPassword')}>
            {(id) => <TextInput id={id} type="password" value={password} maxLength={63} autoComplete="off" onChange={(e) => setPassword(e.target.value)} />}
          </Field>
        ) : null}
        <div className="wired-wifi-actions">
          <button type="button" className="button primary" disabled={!ssid || joining || (needsPassword && password.length > 0 && password.length < 8)} onClick={() => void join()}>
            {joining ? wt('wifiApplying') : wt('wifiApply')}
          </button>
        </div>
      </div>
      {result ? <Notice kind={result.ok ? 'success' : 'error'}>{result.text}</Notice> : null}

      <Field label={wt('transportTitle')} hint={transportNote || wt('transportHint')}>
        {(id) => (
          <span className="wired-wifi-actions">
            <ChoiceSegment<BootTransport>
              label={wt('transportTitle')}
              value={transport}
              options={[
                { value: 'wifi_udp', label: wt('transportWifi') },
                { value: 'espnow', label: wt('transportEspnow') },
              ]}
              onChange={setTransport}
              classic={
                <Select id={id} value={transport} onChange={(e) => setTransport(e.target.value as BootTransport)}>
              <option value="wifi_udp">{wt('transportWifi')}</option>
              <option value="espnow">{wt('transportEspnow')}</option>
            </Select>
              }
            />
            <button type="button" className="button compact" disabled={transport === savedTransport} onClick={() => void saveTransport()}>
              {wt('apply')}
            </button>
          </span>
        )}
      </Field>
    </Card>
  );
}

function Bars({ level }: { level: number }) {
  return (
    <span className="wired-wifi-bars" aria-hidden="true">
      {[4, 7, 10, 12].map((h, i) => (
        <i key={h} className={i < level ? 'on' : undefined} style={{ height: h }} />
      ))}
    </span>
  );
}
