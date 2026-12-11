// The wired board as a picture (@nhgw/host wiredScene: the real TIA-CTL
// drawing, the IO visualizer's; a generic board otherwise). The layout is
// shared with NH Pocket (wiredSceneLayout / wiredTileLayout).
//
// WiredTile: the dock's icon, an app-icon-like tile with the board, its cable
// and status LEDs, and the details written onto it (board version, device ID,
// port).
// WiredInsertScene: the plug-in animation. The board settles in, the USB-C
// plug drops into the board's real port, a spark where it seats, the status
// LEDs blink white like the real ones while the device answers, then turn
// green; the check pops and the labels draw in, each joined to its part.
import { useId } from 'react';
import type { PlacedWiredScene, WiredPlugGeometry, WiredView } from '@nhgw/host';
import { portLabel, shortDeviceId, WIRED_SCENE_H, WIRED_SCENE_W, wiredSceneLayout, wiredTileLayout } from '@nhgw/host';

import { BoardDrawing } from '../callout/BoardDrawing';
import '../callout/callout.css';

type LedState = 'linking' | 'online' | 'lost';

function ledState(view: WiredView): LedState {
  if (view.phase === 'ready') return 'online';
  if (view.phase === 'lost' || view.phase === 'error') return 'lost';
  return 'linking';
}

/** The board with its status LEDs lit as the device shows them. */
function Board({ placed, led }: { placed: PlacedWiredScene; led: LedState }) {
  const { scene } = placed;
  return (
    <g className={`wired-art-board${scene.generic ? ' generic' : ''}`} transform={`translate(${placed.tx} ${placed.ty}) scale(${placed.scale})`}>
      <BoardDrawing art={scene.art} />
      {scene.statusLeds.map((r, i) => (
        <rect key={i} className={`wired-art-led led-${led}`} x={r.x - 0.25} y={r.y - 0.25} width={r.w + 0.5} height={r.h + 0.5} rx={0.4} />
      ))}
    </g>
  );
}

/** The USB-C plug seated in the port, with its cable (the scene's CSS drops it in). */
function Plug({ plug, className }: { plug: WiredPlugGeometry; className?: string }) {
  const rect = (r: WiredPlugGeometry['body'], cls: string) => <rect className={cls} x={r.x} y={r.y} width={r.w} height={r.h} rx={r.r} />;
  return (
    <g className={className}>
      <path className="wired-art-cable" d={plug.cable} />
      <path className="wired-art-flow" d={plug.cable} />
      {rect(plug.strain, 'wired-art-strain')}
      {rect(plug.body, 'wired-art-plug')}
      {rect(plug.shine, 'wired-art-plug-shine')}
      {rect(plug.tip, 'wired-art-tip')}
    </g>
  );
}

/** The dock's icon: board, cable, LEDs, and the details written on the tile. */
export function WiredTile({ view }: { view: WiredView }) {
  const gradient = useId();
  const { placed, plug, textX } = wiredTileLayout(view.device?.model);
  const { scene } = placed;
  const version = scene.version || scene.family || '';
  const id = shortDeviceId(view.device?.uid);
  const port = portLabel(view.port?.name);
  return (
    <svg
      className={`wired-tile phase-${view.phase}`}
      viewBox="0 0 156 72"
      role="img"
      aria-label={[scene.family, version, id, port].filter(Boolean).join(' · ')}
    >
      <defs>
        <linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" className="wired-tile-bg-top" />
          <stop offset="1" className="wired-tile-bg-bottom" />
        </linearGradient>
      </defs>
      <rect className="wired-tile-bg" x={0.5} y={0.5} width={155} height={71} rx={16} fill={`url(#${gradient})`} />
      <Board placed={placed} led={ledState(view)} />
      <Plug plug={plug} className="wired-tile-plug" />
      {scene.family ? (
        <text className="wired-tile-family" x={textX} y={22}>
          {scene.family}
        </text>
      ) : null}
      <text className="wired-tile-version" x={textX} y={38}>
        {version}
      </text>
      {id ? (
        <text className="wired-tile-mono" x={textX} y={52}>
          <tspan className="wired-tile-key">ID </tspan>
          {id}
        </text>
      ) : null}
      {port ? (
        <text className="wired-tile-mono" x={textX} y={64}>
          <tspan className="wired-tile-key">USB </tspan>
          {port.length > 11 ? `${port.slice(0, 10)}…` : port}
        </text>
      ) : null}
    </svg>
  );
}

/** The plug-in animation (see the file comment). */
export function WiredInsertScene({ view }: { view: WiredView }) {
  const { placed, plug, labels, check, shadow } = wiredSceneLayout(view.device?.model, view.device?.uid, view.port?.name);
  const ready = view.phase === 'ready';
  return (
    <svg
      className={`wired-scene${ready ? ' ready' : ''}${view.streaming ? ' streaming' : ''}`}
      viewBox={`0 0 ${WIRED_SCENE_W} ${WIRED_SCENE_H}`}
      aria-hidden="true"
    >
      <ellipse className="wired-scene-shadow" cx={shadow.cx} cy={shadow.cy} rx={shadow.rx} ry={5} />
      <g className="wired-scene-board">
        <Board placed={placed} led={ledState(view)} />
      </g>
      <circle className="wired-scene-spark" cx={placed.usbX} cy={placed.usbTop} r={placed.usbW * 0.5} />
      <circle className="wired-scene-spark late" cx={placed.usbX} cy={placed.usbTop} r={placed.usbW * 0.5} />
      <Plug plug={plug} className="wired-scene-plug" />
      <g className="wired-scene-labels">
        {labels.map((label, i) => (
          <g key={label.key} className="wired-scene-label" style={{ animationDelay: `${120 + i * 110}ms` }}>
            <polyline className="wired-scene-leader" points={label.leader} />
            <circle className="wired-scene-dot" cx={label.to.x} cy={label.to.y} r={2.4} />
            <text className="wired-scene-key" x={label.x} y={label.y - 9}>
              {label.title}
            </text>
            <text className={`wired-scene-value${label.mono ? ' mono' : ''}`} x={label.x} y={label.y + 7}>
              {label.value}
            </text>
          </g>
        ))}
      </g>
      <g className="wired-scene-check" transform={`translate(${check.x} ${check.y})`}>
        <circle r={11} />
        <path d="M-4.6 0.4 L-1.3 3.8 L5 -3.4" />
      </g>
    </svg>
  );
}
