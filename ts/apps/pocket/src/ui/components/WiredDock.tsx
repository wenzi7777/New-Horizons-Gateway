// The wired (USB OTG) device, docked above the tab bar (one at a time).
//
// Plugging a board in plays the insert card: it springs up from the dock, the
// cable slides into the board's port and a check pops once the device said
// hello; then the card settles and the dock springs in. Tapping the dock opens
// the device's page (Wi-Fi setup at its top); the dock also says whether the
// device is relayed to the server, and warns that USB disturbs the readings.
import { useRouter } from 'expo-router';
import { AlertTriangle, Cable, ChevronRight, Unplug } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { Alert, Animated, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { portLabel, shortDeviceId, type WiredView } from '@nhgw/host';

import { useStore } from '../store';
import { useTheme } from '../theme';
import { useWired, useWiredT } from '../wired';
import { WiredInsertScene, WiredTile } from './WiredBoardArt';

const INSERT_HOLD_MS = 1100;
const INSERT_MAX_MS = 4000;

export function WiredDock() {
  const wired = useWired();
  const store = useStore();
  const router = useRouter();
  const theme = useTheme();
  const { colors } = theme;
  const wt = useWiredT();
  const attached = wired.phase !== 'none';

  const seenAttach = useRef(0);
  const insertSince = useRef(0);
  const [insert, setInsert] = useState<'off' | 'in' | 'leaving'>('off');
  const [shown, setShown] = useState<WiredView | null>(null);
  const dock = useRef(new Animated.Value(0)).current;

  // A recording the switch between cable and wireless stopped: tell once.
  const seenStopSeq = useRef<number | null>(null);
  const stopSeq = wired.recordingStopped?.seq ?? 0;
  useEffect(() => {
    if (seenStopSeq.current === null) {
      seenStopSeq.current = stopSeq;
      return;
    }
    const notice = wired.recordingStopped;
    if (!notice || stopSeq <= seenStopSeq.current) return;
    seenStopSeq.current = stopSeq;
    const key = notice.reason === 'plugged' ? 'recStoppedPlugged' : 'recStoppedUnplugged';
    Alert.alert(wt('recStoppedTitle'), wt(key, { name: notice.name }), [{ text: wt('ok') }]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stopSeq]);

  useEffect(() => {
    if (attached && wired.attachCount > seenAttach.current) {
      seenAttach.current = wired.attachCount;
      insertSince.current = Date.now();
      setInsert('in');
    }
  }, [attached, wired.attachCount]);

  useEffect(() => {
    if (insert !== 'in') return;
    const ready = wired.phase === 'ready';
    const wait = ready ? INSERT_HOLD_MS : Math.max(0, INSERT_MAX_MS - (Date.now() - insertSince.current));
    const timer = setTimeout(() => setInsert('leaving'), wait);
    return () => clearTimeout(timer);
  }, [insert, wired.phase]);

  // The dock: in once the card settles, out when unplugged.
  useEffect(() => {
    if (attached) setShown(wired);
    const visible = attached && insert !== 'in';
    const animation = theme.reduceMotion
      ? Animated.timing(dock, { toValue: visible ? 1 : 0, duration: 180, useNativeDriver: true })
      : visible
        ? Animated.spring(dock, { toValue: 1, damping: 16, stiffness: 180, mass: 0.9, useNativeDriver: true })
        : Animated.timing(dock, { toValue: 0, duration: 220, easing: theme.easingIn, useNativeDriver: true });
    animation.start(({ finished }) => {
      if (finished && !attached) setShown(null);
    });
  }, [attached, insert, wired, dock, theme.reduceMotion, theme.easingIn]);

  const view = attached ? wired : shown;
  if (!view) return null;
  const device = view.device;
  const name = device?.name || view.port?.name || '';
  const phaseText =
    view.phase === 'ready'
      ? wt('phaseReady')
      : view.phase === 'lost'
        ? wt('phaseLost')
        : view.phase === 'error'
          ? wt('phaseError', { port: view.port?.name, error: view.error })
          : wt('phaseAttaching');

  const offset = theme.reduceMotion ? 0 : 56;
  return (
    <View pointerEvents="box-none">
      {insert !== 'off' ? <InsertCard view={view} leaving={insert === 'leaving'} onGone={() => setInsert('off')} /> : null}
      {insert === 'in' ? null : (
        <Animated.View
          style={[
            styles.dock,
            { backgroundColor: colors.panelSolid, borderTopColor: colors.line },
            { opacity: dock, transform: [{ translateY: dock.interpolate({ inputRange: [0, 1], outputRange: [offset, 0] }) }] },
          ]}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${wt('dockLabel')}: ${name}. ${phaseText}. ${wt('openSettings')}`}
            disabled={!device}
            onPress={() => device && router.push({ pathname: '/device/[uid]', params: { uid: device.uid } })}
            style={({ pressed }) => [styles.row, pressed && { opacity: 0.7 }]}
          >
            <WiredTile view={view} height={60} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text numberOfLines={1} style={{ color: colors.text, fontSize: 15, fontWeight: '600' }}>
                {name}
              </Text>
              <Text numberOfLines={1} style={{ color: colors.textMuted, fontSize: 12 }}>
                {phaseText}
                {view.phase === 'ready' ? ` · ${view.streaming ? wt('streaming') : wt('notStreaming')}` : ''}
                {device ? ` · ${view.forward ? wt('forwardOn') : wt('forwardOff')}` : ''}
              </Text>
              {device || view.port ? (
                <Text numberOfLines={1} style={{ color: colors.textMuted, fontSize: 12, fontFamily: 'monospace' }}>
                  {[device ? `ID ${shortDeviceId(device.uid)}` : '', view.port ? `USB ${portLabel(view.port.name)}` : ''].filter(Boolean).join('  ·  ')}
                </Text>
              ) : null}
            </View>
            {view.phase === 'error' ? null : (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={wt('disconnect')}
                hitSlop={10}
                onPress={() => store.disconnectWired()}
                style={({ pressed }) => [styles.unplug, pressed && { opacity: 0.6 }]}
              >
                <Unplug size={18} color={colors.textDim} />
              </Pressable>
            )}
            {device ? <ChevronRight size={18} color={colors.textDim} /> : null}
          </Pressable>
          {view.noisy && device ? (
            <View style={[styles.notice, { backgroundColor: `${colors.warning}22` }]}>
              <AlertTriangle size={14} color={colors.warning} />
              <Text style={{ color: colors.text, fontSize: 12, flex: 1 }}>{wt('noisyTitle')}</Text>
            </View>
          ) : null}
          {view.waiting > 0 ? <Text style={{ color: colors.textMuted, fontSize: 12 }}>{wt('waiting', { count: view.waiting })}</Text> : null}
        </Animated.View>
      )}
    </View>
  );
}

/**
 * Nothing on the cable: a small cable icon floating above the tab bar says a
 * USB board can be used here. A tap shows the note (no hover on a phone);
 * with a board plugged in but disconnected, tapping the note connects it.
 */
export function WiredIdleMarker({ bottom }: { bottom: number }) {
  const wired = useWired();
  const store = useStore();
  const theme = useTheme();
  const { colors } = theme;
  const wt = useWiredT();
  const [open, setOpen] = useState(false);
  const fade = useRef(new Animated.Value(0)).current;
  const idle = wired.supported && wired.enabled && wired.phase === 'none';
  const dismissed = wired.waiting > 0;

  useEffect(() => {
    Animated.timing(fade, { toValue: idle ? 1 : 0, duration: 200, useNativeDriver: true }).start();
    if (!idle) setOpen(false);
  }, [idle, fade]);

  // The note closes by itself.
  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(() => setOpen(false), 5000);
    return () => clearTimeout(timer);
  }, [open]);

  if (!idle) return null;
  const text = dismissed ? wt('idleDismissed') : wt('idleReady');
  return (
    <Animated.View pointerEvents="box-none" style={[styles.idle, { bottom, opacity: fade }]}>
      {open ? (
        <Pressable
          accessibilityRole={dismissed ? 'button' : 'text'}
          onPress={() => {
            setOpen(false);
            if (dismissed) store.reconnectWired();
          }}
          style={[styles.idleTip, { backgroundColor: colors.panelSolid, borderColor: colors.line }]}
        >
          <Text style={{ color: colors.text, fontSize: 13, fontWeight: '600' }}>{wt('idleTitle')}</Text>
          <Text style={{ color: colors.textMuted, fontSize: 12 }}>{text}</Text>
        </Pressable>
      ) : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${wt('idleTitle')}. ${text}`}
        hitSlop={8}
        onPress={() => setOpen((v) => !v)}
        style={({ pressed }) => [styles.idleButton, { backgroundColor: colors.panelSolid, borderColor: colors.line }, pressed && { opacity: 0.7 }]}
      >
        <Cable size={15} color={open ? colors.accent : colors.textDim} />
        <View style={[styles.idleDot, { backgroundColor: dismissed ? colors.textDim : colors.success, borderColor: colors.panelSolid }]} />
      </Pressable>
    </Animated.View>
  );
}

/** The plug-in card: a cable sliding into the board, then a check. */
function InsertCard({ view, leaving, onGone }: { view: WiredView; leaving: boolean; onGone: () => void }) {
  const theme = useTheme();
  const { colors } = theme;
  const wt = useWiredT();
  const rise = useRef(new Animated.Value(0)).current;
  const ready = view.phase === 'ready';
  const reduce = theme.reduceMotion;
  const window = useWindowDimensions();
  const sceneWidth = Math.min(window.width - 32 - 28, 360);

  useEffect(() => {
    if (reduce) Animated.timing(rise, { toValue: 1, duration: 180, useNativeDriver: true }).start();
    else Animated.spring(rise, { toValue: 1, damping: 14, stiffness: 170, mass: 0.9, useNativeDriver: true }).start();
  }, [rise, reduce]);

  useEffect(() => {
    if (!leaving) return;
    Animated.timing(rise, { toValue: 0, duration: reduce ? 160 : 240, easing: theme.easingIn, useNativeDriver: true }).start(() => onGone());
  }, [leaving, rise, reduce, theme.easingIn, onGone]);

  const name = view.device?.name || view.port?.name || '';
  return (
    <Animated.View
      pointerEvents="none"
      accessibilityLiveRegion="polite"
      style={[
        styles.insert,
        { backgroundColor: colors.panelSolid, borderColor: colors.line },
        {
          opacity: rise,
          transform: [
            { translateY: rise.interpolate({ inputRange: [0, 1], outputRange: [reduce ? 0 : 40, 0] }) },
            { scale: rise.interpolate({ inputRange: [0, 1], outputRange: [reduce ? 1 : 0.94, 1] }) },
          ],
        },
      ]}
    >
      <WiredInsertScene view={view} width={sceneWidth} />
      <View style={{ gap: 2, alignItems: 'center' }}>
        <Text style={{ color: colors.text, fontSize: 15, fontWeight: '600' }}>{wt('insertTitle')}</Text>
        <Text numberOfLines={2} style={{ color: colors.textMuted, fontSize: 13, textAlign: 'center' }}>
          {ready ? wt('insertConnected', { name }) : wt('insertConnecting')}
        </Text>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  idle: { position: 'absolute', right: 12, alignItems: 'flex-end', gap: 8 },
  idleButton: {
    width: 32,
    height: 32,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
    opacity: 0.9,
    elevation: 3,
    shadowColor: '#000',
    shadowOpacity: 0.12,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
  },
  idleDot: { position: 'absolute', right: 2, bottom: 2, width: 8, height: 8, borderRadius: 4, borderWidth: 1.5 },
  idleTip: {
    maxWidth: 260,
    gap: 2,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    elevation: 6,
    shadowColor: '#000',
    shadowOpacity: 0.18,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
  },
  dock: { borderTopWidth: StyleSheet.hairlineWidth, paddingHorizontal: 16, paddingVertical: 8, gap: 6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  unplug: { padding: 6 },
  notice: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8 },
  insert: {
    position: 'absolute',
    left: 16,
    right: 16,
    bottom: 12,
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingTop: 8,
    paddingBottom: 14,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    elevation: 6,
    shadowColor: '#000',
    shadowOpacity: 0.18,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
  },
});
