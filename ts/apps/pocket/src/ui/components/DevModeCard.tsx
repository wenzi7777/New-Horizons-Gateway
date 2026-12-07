// Developer mode on NH Pocket's device screen (the Desktop's and Studio's
// settings → Apps card): on/off with Apply. While on, NH IDE may install and
// debug apps on the device and app log() lines arrive as events; it stays on
// across reboots until turned off here.

import { Bug } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import type { DeviceView } from '@nhgw/host';

import { Badge, Button, Caption, Card, SectionHeader } from './primitives';
import { ChoiceSegment } from './ChoiceSegment';
import { useI18n } from '../i18n';

export function DevModeCard({
  device,
  busy,
  run,
}: {
  device: Pick<DeviceView, 'online' | 'devMode'>;
  busy: boolean;
  /** Sends set_dev_mode (toasts, busy state); resolves ok. */
  run: (command: { kind: 'dev_mode'; enabled: boolean }) => Promise<boolean | undefined>;
}) {
  const { t } = useI18n();
  const dev = device.devMode;
  const enabled = dev?.enabled === true;
  const [draft, setDraft] = useState<'on' | 'off'>(enabled ? 'on' : 'off');
  useEffect(() => setDraft(enabled ? 'on' : 'off'), [enabled]);
  // Firmware without developer mode does not report it: nothing to show.
  if (!dev) return null;

  const offline = !device.online;
  const differs = draft !== (enabled ? 'on' : 'off');
  const apply = async () => {
    const ok = await run({ kind: 'dev_mode', enabled: draft === 'on' });
    if (!ok) setDraft(enabled ? 'on' : 'off');
  };

  return (
    <>
      <SectionHeader title={t('devModeTitle')} />
      <Card>
        {enabled ? (
          <View style={{ flexDirection: 'row' }}>
            <Badge label={t('devModeBadge')} tone="warning" icon={Bug} />
          </View>
        ) : null}
        <Caption>{t('devModeCopy')}</Caption>
        <ChoiceSegment<'on' | 'off'>
          options={[
            { value: 'on', label: t('onOffOn') },
            { value: 'off', label: t('onOffOff') },
          ]}
          value={draft}
          onChange={setDraft}
          disabled={offline || busy}
          accessibilityLabel={t('devModeTitle')}
        />
        <View style={{ flexDirection: 'row', justifyContent: 'flex-end', marginTop: 8 }}>
          <Button label={t('onOffApply')} variant="primary" busy={busy} disabled={offline || !differs} onPress={() => void apply()} />
        </View>
      </Card>
    </>
  );
}
