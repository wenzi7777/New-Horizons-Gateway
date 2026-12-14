// The wired (USB) device as a picture: which board to draw for the dock tile
// and the plug-in animation, where its USB-C port and status LEDs are, and
// the short texts written onto the picture (board version, device ID, port).
// The TIA-CTL v1.0.F / v1.5.F / v2.0.F boards use their real drawings
// (boardArt, the same as the IO visualizer); other boards (GCU LTS, unknown)
// get a plain generic board. Studio (SVG) and Pocket (react-native-svg) both
// draw from this, so the two pictures match.

import { boardArtBounds, boardArtFor, type BoardArt, type BoardArtPart } from './boardArt';

export type WiredRect = { x: number; y: number; w: number; h: number };

export type WiredScene = {
  /** The drawing (mm); `generic` when the board has no real drawing. */
  art: BoardArt;
  generic: boolean;
  /** The drawing's extent, antenna and plug included (mm). */
  bounds: { x: number; y: number; width: number; height: number };
  /** The USB-C receptacle (mm); every board has it on its top edge, so the plug comes down from above. */
  usb: WiredRect;
  /** The small status LEDs, lit like the real ones (white while connecting, green once wired). */
  statusLeds: readonly WiredRect[];
  /** The ESP32 module (mm), where the device ID is written; null on the generic board. */
  module: WiredRect | null;
  /** "TIA-CTL" / "GCU" / the model's first word. */
  family: string;
  /** "v2.0.F", "v2.3.D", or '' when the model names none. */
  version: string;
};

/** A plain board for models without a drawing (GCU LTS): module, USB-C on the top edge, two LEDs. */
const GENERIC_ART: BoardArt = {
  id: 'generic',
  width: 30,
  height: 40,
  holes: [
    { x: 2.2, y: 37.8, d: 2 },
    { x: 27.8, y: 37.8, d: 2 },
  ],
  parts: [
    { kind: 'usb', x: 10.55, y: -0.17, w: 8.9, h: 7.35, target: 'usb', label: 'USB-C' },
    { kind: 'module', x: 7.3, y: 11, w: 15.4, h: 15.5, target: 'mcu', label: 'ESP32-S3' },
    { kind: 'led', x: 12.4, y: 33.2, w: 1.4, h: 1.6, target: 'statusLed' },
    { kind: 'led', x: 16.2, y: 33.2, w: 1.4, h: 1.6, target: 'statusLed' },
  ],
  analogFpc: { pin1: { x: 0, y: 0 }, step: { x: 0, y: 0 }, count: 0, slotsReversed: false },
  digitalFpc: { pin1: { x: 0, y: 0 }, step: { x: 0, y: 0 }, count: 0, slotsReversed: false },
};

function rectOf(part: BoardArtPart): WiredRect {
  return { x: part.x, y: part.y, w: part.w, h: part.h };
}

/** The scene for a hardware model ("TIA-CTL v2.0.F", "GCU v2.3D LTS", ...). */
export function wiredScene(hardwareModel: string | null | undefined): WiredScene {
  const real = boardArtFor(hardwareModel);
  const art = real ?? GENERIC_ART;
  const usbPart = art.parts.find((p) => p.kind === 'usb') ?? GENERIC_ART.parts[0]!;
  const modulePart = art.parts.find((p) => p.kind === 'module');
  return {
    art,
    generic: real === null,
    bounds: boardArtBounds(art),
    usb: rectOf(usbPart),
    statusLeds: art.parts.filter((p) => p.target === 'statusLed').map(rectOf),
    module: modulePart ? rectOf(modulePart) : null,
    family: boardFamily(hardwareModel),
    version: boardVersion(hardwareModel),
  };
}

/** "TIA-CTL v2.0.F" -> "TIA-CTL"; GCU boards -> "GCU". */
export function boardFamily(hardwareModel: string | null | undefined): string {
  const model = String(hardwareModel ?? '').trim();
  if (/gcu/i.test(model)) return 'GCU';
  if (/tia-?ctl|vd-?ctl/i.test(model)) return 'TIA-CTL';
  return model.split(/\s+/)[0] ?? '';
}

/** The board revision in the model name ("TIA-CTL v2.0.F 2026.10" -> "v2.0.F"); '' when there is none. */
export function boardVersion(hardwareModel: string | null | undefined): string {
  const model = String(hardwareModel ?? '');
  const match = /v\d+\.\d+(?:\.[A-Z](?![a-z]))?/i.exec(model);
  return match ? match[0].replace(/^V/, 'v') : '';
}

/** The last six characters of a device UID, the part people tell boards apart by. */
export function shortDeviceId(uid: string | null | undefined): string {
  const id = String(uid ?? '').trim();
  return id.length > 6 ? id.slice(-6) : id;
}

/** A serial port's short name: /dev/cu.usbmodem1101 -> usbmodem1101, COM5 stays. */
export function portLabel(name: string | null | undefined): string {
  const text = String(name ?? '').trim();
  return text.replace(/^\/dev\/(?:cu\.|tty\.?)?/, '');
}

// ---- layout (px): shared by Studio's SVG and Pocket's react-native-svg ------

export type PlacedWiredScene = {
  scene: WiredScene;
  /** px per mm. */
  scale: number;
  /** The board group's offset (px) before scale: translate(tx ty) scale(scale). */
  tx: number;
  ty: number;
  /** px: the board outline. */
  left: number;
  top: number;
  right: number;
  bottom: number;
  /** px: the middle of the USB port's top edge, and its width. */
  usbX: number;
  usbTop: number;
  usbW: number;
  /** px: where the device ID label points (the module), or null. */
  module: { x: number; y: number } | null;
};

/** Places the drawing `height` px tall with its top-left (antenna included) at (x, y). */
export function placeWiredScene(scene: WiredScene, x: number, y: number, height: number): PlacedWiredScene {
  const { bounds } = scene;
  const scale = height / bounds.height;
  const px = (mm: number) => x + (mm - bounds.x) * scale;
  const py = (mm: number) => y + (mm - bounds.y) * scale;
  return {
    scene,
    scale,
    tx: x - bounds.x * scale,
    ty: y - bounds.y * scale,
    left: px(0),
    top: py(0),
    right: px(scene.art.width),
    bottom: py(scene.art.height),
    usbX: px(scene.usb.x + scene.usb.w / 2),
    usbTop: py(scene.usb.y),
    usbW: scene.usb.w * scale,
    module: scene.module ? { x: px(scene.module.x + scene.module.w / 2), y: py(scene.module.y + scene.module.h * 0.72) } : null,
  };
}

export type WiredPlugGeometry = {
  /** The cable, from the plug's strain relief up to `cableTo` (SVG path). */
  cable: string;
  strain: WiredRect & { r: number };
  body: WiredRect & { r: number };
  shine: WiredRect & { r: number };
  tip: WiredRect & { r: number };
};

/** The USB-C plug seated in the port, its cable running to `cableTo` (px). */
export function wiredPlug(placed: PlacedWiredScene, cableTo: { x: number; y: number }): WiredPlugGeometry {
  const { usbX, usbTop, usbW } = placed;
  const tipW = usbW * 0.6;
  const tipH = Math.max(3, placed.scale * 2.2);
  const bodyW = usbW * 0.92;
  const bodyH = Math.max(9, placed.scale * 6.5);
  const tipTop = usbTop - tipH * 0.35;
  const bodyTop = tipTop - bodyH + 1;
  const strainTop = bodyTop - bodyH * 0.35;
  return {
    cable: `M${usbX} ${strainTop + 1} C${usbX} ${strainTop - 18}, ${cableTo.x} ${cableTo.y + 22}, ${cableTo.x} ${cableTo.y}`,
    strain: { x: usbX - bodyW * 0.22, y: strainTop, w: bodyW * 0.44, h: bodyH * 0.45, r: bodyW * 0.12 },
    body: { x: usbX - bodyW / 2, y: bodyTop, w: bodyW, h: bodyH, r: Math.min(bodyW, bodyH) * 0.28 },
    shine: { x: usbX - bodyW / 2 + 1.5, y: bodyTop + 1.5, w: bodyW - 3, h: bodyH * 0.32, r: bodyH * 0.14 },
    tip: { x: usbX - tipW / 2, y: tipTop, w: tipW, h: tipH, r: tipH / 2 },
  };
}

/** The plug-in scene's size (px, the SVG viewBox). */
export const WIRED_SCENE_W = 360;
export const WIRED_SCENE_H = 168;

export type WiredSceneLabel = {
  key: 'port' | 'id' | 'board';
  /** Text baseline row (px) and the label column's x. */
  x: number;
  y: number;
  /** The leader: from the label to the part. */
  leader: string;
  to: { x: number; y: number };
  title: string;
  value: string;
  mono: boolean;
};

export type WiredSceneLayout = {
  placed: PlacedWiredScene;
  plug: WiredPlugGeometry;
  labels: WiredSceneLabel[];
  check: { x: number; y: number };
  shadow: { cx: number; cy: number; rx: number };
};

/** The plug-in scene (WIRED_SCENE_W x WIRED_SCENE_H): board left, labels right, plug from above. */
export function wiredSceneLayout(hardwareModel: string | null | undefined, uid: string | null | undefined, port: string | null | undefined): WiredSceneLayout {
  const scene = wiredScene(hardwareModel);
  const placed = placeWiredScene(scene, 46, 46, 112);
  const labelX = Math.max(placed.right, placed.usbX + placed.usbW) + 44;
  const boardMidY = (placed.top + placed.bottom) / 2;
  const clip = (text: string) => (text.length > 16 ? `${text.slice(0, 15)}…` : text);
  const rows: Omit<WiredSceneLabel, 'x' | 'leader'>[] = [
    {
      key: 'port',
      y: 40,
      to: { x: placed.usbX + placed.usbW * 0.42, y: placed.usbTop + placed.scale * 3 },
      title: 'USB',
      value: clip(portLabel(port)),
      mono: false,
    },
    { key: 'id', y: 86, to: placed.module ?? { x: (placed.left + placed.right) / 2, y: boardMidY }, title: 'ID', value: shortDeviceId(uid), mono: true },
    {
      key: 'board',
      y: 132,
      to: { x: placed.right, y: placed.bottom - (placed.bottom - placed.top) * 0.18 },
      title: scene.family || 'Board',
      value: scene.version,
      mono: false,
    },
  ];
  return {
    placed,
    plug: wiredPlug(placed, { x: Math.max(14, placed.usbX - 70), y: -6 }),
    labels: rows
      .filter((row) => row.value)
      .map((row) => ({ ...row, x: labelX, leader: `${labelX - 8},${row.y - 4} ${labelX - 22},${row.y - 4} ${row.to.x},${row.to.y}` })),
    check: { x: placed.right - 2, y: placed.bottom - 2 },
    shadow: { cx: (placed.left + placed.right) / 2, cy: placed.bottom + 6, rx: (placed.right - placed.left) * 0.55 },
  };
}

/** The dock tile's height (SVG units); its width comes with the layout. */
export const WIRED_TILE_H = 72;

/**
 * The dock tile: the board at the left, the family and the board version
 * written large to its right. Drawn about 1:1 (the dock shows it ~60 px
 * high), so the text stays readable; the device ID and port go in the
 * dock's own text line, not on the tile. `width` fits the version.
 */
export function wiredTileLayout(hardwareModel: string | null | undefined): { placed: PlacedWiredScene; plug: WiredPlugGeometry; textX: number; width: number } {
  const scene = wiredScene(hardwareModel);
  const placed = placeWiredScene(scene, 10, 16, 48);
  const textX = Math.max(placed.right, placed.usbX + placed.usbW / 2) + 9;
  // ~0.62 em a character at the version's 19 px bold, the family's 11 px.
  const textW = Math.max((scene.version || scene.family).length * 19 * 0.62, scene.family.length * 11 * 0.72);
  return {
    placed,
    plug: wiredPlug(placed, { x: Math.max(6, placed.usbX - 10), y: -2 }),
    textX,
    width: Math.round(Math.max(textX + 40, textX + textW + 12)),
  };
}
