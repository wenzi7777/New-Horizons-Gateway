// The wired board as a picture, drawn with react-native-svg: the phone side of
// Studio's components/wired/WiredBoardArt.tsx, from the same layout
// (@nhgw/host wiredSceneLayout / wiredTileLayout). The TIA-CTL v1.0.F /
// v1.5.F / v2.0.F boards use their real drawing (BoardDrawingNative, the IO
// screen's); other boards a generic one.
//
// WiredTile: the dock's icon with the board version, device ID and port
// written on it.
// WiredInsertScene: the plug-in animation. The board settles in, the plug
// drops into the board's real USB-C port, a ring where it seats, the status
// LEDs blink white like the real ones until the device answers, then turn
// green; the check pops and the labels fade in, each joined to its part.
// The layers are separate Svgs with the same viewBox, so each can move on
// the native driver.
import { useEffect, useRef, useState } from 'react';
import { Animated, StyleSheet, View } from 'react-native';
import Svg, { Circle, Defs, Ellipse, G, LinearGradient, Path, Polyline, Rect, Stop, Text as SvgText, TSpan } from 'react-native-svg';
import type { PlacedWiredScene, WiredPlugGeometry, WiredView } from '@nhgw/host';
import { portLabel, shortDeviceId, WIRED_SCENE_H, WIRED_SCENE_W, wiredSceneLayout, wiredTileLayout } from '@nhgw/host';

import { useTheme } from '../theme';
import { BoardDrawingNative } from './CalloutDiagram';

type LedState = 'linking' | 'online' | 'lost';

function ledState(view: WiredView): LedState {
  if (view.phase === 'ready') return 'online';
  if (view.phase === 'lost' || view.phase === 'error') return 'lost';
  return 'linking';
}

/** The LED colour now: white fast blink while linking, green (white double flash every 3 s) once wired. */
function useLedColor(state: LedState, reduce: boolean): string | null {
  const { colors } = useTheme();
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (reduce || state === 'lost') return undefined;
    const timer = setInterval(() => setTick((t) => t + 1), state === 'linking' ? 120 : 100);
    return () => clearInterval(timer);
  }, [state, reduce]);
  if (state === 'lost') return colors.danger;
  if (state === 'linking') return reduce || tick % 2 === 0 ? '#ffffff' : null;
  const phase = tick % 30; // 100 ms steps of a 3 s cycle
  return !reduce && (phase === 25 || phase === 27) ? '#ffffff' : colors.success;
}

function Board({ placed, led }: { placed: PlacedWiredScene; led: string | null }) {
  const { scene } = placed;
  return (
    <G transform={`translate(${placed.tx} ${placed.ty}) scale(${placed.scale})`}>
      <BoardDrawingNative art={scene.art} />
      {led ? scene.statusLeds.map((r, i) => <Rect key={i} x={r.x - 0.25} y={r.y - 0.25} width={r.w + 0.5} height={r.h + 0.5} rx={0.4} fill={led} />) : null}
    </G>
  );
}

function Plug({ plug }: { plug: WiredPlugGeometry }) {
  const { colors } = useTheme();
  const rect = (r: WiredPlugGeometry['body'], props: Record<string, unknown>) => <Rect x={r.x} y={r.y} width={r.w} height={r.h} rx={r.r} {...props} />;
  return (
    <G>
      <Path d={plug.cable} fill="none" stroke={colors.textMuted} strokeWidth={4.2} strokeLinecap="round" />
      {rect(plug.strain, { fill: colors.textMuted })}
      {rect(plug.body, { fill: colors.panelSoft, stroke: colors.textDim, strokeWidth: 0.8 })}
      {rect(plug.shine, { fill: '#ffffff', fillOpacity: 0.35 })}
      {rect(plug.tip, { fill: '#c9ccd1', stroke: colors.lineStrong, strokeWidth: 0.5 })}
    </G>
  );
}

/** The dock's icon: board, cable, LEDs, and the details written on the tile. */
export function WiredTile({ view, width = 112 }: { view: WiredView; width?: number }) {
  const theme = useTheme();
  const { colors } = theme;
  const { placed, plug, textX } = wiredTileLayout(view.device?.model);
  const { scene } = placed;
  const led = useLedColor(ledState(view), theme.reduceMotion);
  const version = scene.version || scene.family || '';
  const id = shortDeviceId(view.device?.uid);
  const port = portLabel(view.port?.name);
  const mono = 'monospace';
  return (
    <Svg width={width} height={(width * 72) / 156} viewBox="0 0 156 72">
      <Defs>
        <LinearGradient id="wiredTileBg" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={colors.accent} stopOpacity={0.16} />
          <Stop offset="1" stopColor={colors.accent} stopOpacity={0.05} />
        </LinearGradient>
      </Defs>
      <Rect x={0.5} y={0.5} width={155} height={71} rx={16} fill={colors.panelSolid} />
      <Rect x={0.5} y={0.5} width={155} height={71} rx={16} fill="url(#wiredTileBg)" stroke={colors.line} strokeWidth={1} />
      <Board placed={placed} led={led} />
      <Plug plug={plug} />
      {scene.family ? (
        <SvgText x={textX} y={22} fill={colors.textMuted} fontSize={9} fontWeight="600" letterSpacing={0.5}>
          {scene.family}
        </SvgText>
      ) : null}
      <SvgText x={textX} y={38} fill={view.phase === 'ready' ? colors.accent : colors.text} fontSize={15} fontWeight="700">
        {version}
      </SvgText>
      {id ? (
        <SvgText x={textX} y={52} fill={colors.textMuted} fontSize={9} fontFamily={mono}>
          <TSpan fill={colors.textDim}>ID </TSpan>
          {id}
        </SvgText>
      ) : null}
      {port ? (
        <SvgText x={textX} y={64} fill={colors.textMuted} fontSize={9} fontFamily={mono}>
          <TSpan fill={colors.textDim}>USB </TSpan>
          {port.length > 11 ? `${port.slice(0, 10)}…` : port}
        </SvgText>
      ) : null}
    </Svg>
  );
}

/** The plug-in animation (see the file comment); `width` dp wide. */
export function WiredInsertScene({ view, width }: { view: WiredView; width: number }) {
  const theme = useTheme();
  const { colors } = theme;
  const reduce = theme.reduceMotion;
  const { placed, plug, labels, check, shadow } = wiredSceneLayout(view.device?.model, view.device?.uid, view.port?.name);
  const ready = view.phase === 'ready';
  const led = useLedColor(ledState(view), reduce);
  const k = width / WIRED_SCENE_W;
  const height = WIRED_SCENE_H * k;

  const board = useRef(new Animated.Value(reduce ? 1 : 0)).current;
  const drop = useRef(new Animated.Value(reduce ? 1 : 0)).current;
  const ring = useRef(new Animated.Value(0)).current;
  const done = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (reduce) return;
    Animated.parallel([
      Animated.spring(board, { toValue: 1, damping: 14, stiffness: 170, mass: 0.9, useNativeDriver: true }),
      Animated.sequence([Animated.delay(300), Animated.spring(drop, { toValue: 1, damping: 11, stiffness: 150, useNativeDriver: true })]),
      Animated.sequence([Animated.delay(700), Animated.timing(ring, { toValue: 1, duration: 560, easing: theme.easing, useNativeDriver: true })]),
    ]).start();
  }, [board, drop, ring, reduce, theme.easing]);

  useEffect(() => {
    if (!ready) return;
    if (reduce) done.setValue(1);
    else Animated.spring(done, { toValue: 1, damping: 10, stiffness: 200, useNativeDriver: true }).start();
  }, [ready, done, reduce]);

  const layer = StyleSheet.absoluteFill;
  const viewBox = `0 0 ${WIRED_SCENE_W} ${WIRED_SCENE_H}`;
  const ringSize = placed.usbW * k;
  return (
    <View style={{ width, height }}>
      <Animated.View
        style={[
          layer,
          {
            opacity: board,
            transform: [
              { translateY: board.interpolate({ inputRange: [0, 1], outputRange: [10, 0] }) },
              { scale: board.interpolate({ inputRange: [0, 1], outputRange: [0.94, 1] }) },
            ],
          },
        ]}
      >
        <Svg width={width} height={height} viewBox={viewBox}>
          <Ellipse cx={shadow.cx} cy={shadow.cy} rx={shadow.rx} ry={5} fill="#000000" fillOpacity={0.1} />
          <Board placed={placed} led={led} />
        </Svg>
      </Animated.View>
      {reduce ? null : (
        <Animated.View
          pointerEvents="none"
          style={{
            position: 'absolute',
            left: placed.usbX * k - ringSize / 2,
            top: placed.usbTop * k - ringSize / 2,
            width: ringSize,
            height: ringSize,
            borderRadius: ringSize / 2,
            borderWidth: 1.5,
            borderColor: colors.accent,
            opacity: ring.interpolate({ inputRange: [0, 0.05, 1], outputRange: [0, 0.9, 0] }),
            transform: [{ scale: ring.interpolate({ inputRange: [0, 1], outputRange: [0.4, 2.4] }) }],
          }}
        />
      )}
      <Animated.View
        style={[
          layer,
          {
            opacity: drop.interpolate({ inputRange: [0, 0.25, 1], outputRange: [0, 1, 1] }),
            transform: [{ translateY: drop.interpolate({ inputRange: [0, 1], outputRange: [-58 * k, 0] }) }],
          },
        ]}
      >
        <Svg width={width} height={height} viewBox={viewBox}>
          <Plug plug={plug} />
        </Svg>
      </Animated.View>
      <Animated.View style={[layer, { opacity: done, transform: [{ translateX: done.interpolate({ inputRange: [0, 1], outputRange: [-6, 0] }) }] }]}>
        <Svg width={width} height={height} viewBox={viewBox}>
          {labels.map((label) => (
            <G key={label.key}>
              <Polyline points={label.leader} fill="none" stroke={colors.textDim} strokeWidth={1} strokeDasharray="3 3" />
              <Circle cx={label.to.x} cy={label.to.y} r={2.4} fill={colors.accent} stroke={colors.panelSolid} strokeWidth={1.5} />
              <SvgText x={label.x} y={label.y - 9} fill={colors.textDim} fontSize={10} fontWeight="600" letterSpacing={0.6}>
                {label.title.toUpperCase()}
              </SvgText>
              <SvgText
                x={label.x}
                y={label.y + 7}
                fill={colors.text}
                fontSize={label.mono ? 14 : 15}
                fontWeight={label.mono ? '600' : '700'}
                fontFamily={label.mono ? 'monospace' : undefined}
              >
                {label.value}
              </SvgText>
            </G>
          ))}
        </Svg>
      </Animated.View>
      <Animated.View
        style={{
          position: 'absolute',
          left: check.x * k - 11,
          top: check.y * k - 11,
          width: 22,
          height: 22,
          opacity: done,
          transform: [{ scale: done.interpolate({ inputRange: [0, 1], outputRange: [0.3, 1] }) }],
        }}
      >
        <Svg width={22} height={22} viewBox="-11 -11 22 22">
          <Circle r={10} fill={colors.success} stroke={colors.panelSolid} strokeWidth={2} />
          <Path d="M-4.6 0.4 L-1.3 3.8 L5 -3.4" fill="none" stroke={colors.onAccent} strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" />
        </Svg>
      </Animated.View>
    </View>
  );
}
