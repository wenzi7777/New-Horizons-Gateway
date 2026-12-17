// NH IDE's Device tab, the parts without React: which devices it may run on,
// stream events as event entries, and where a fault's pc points in app.nhs.
import type { DeviceView, StreamAppEvent } from "../../../../shared/contract";
import { compareVersions, formatPc, sourcePosition, type LineMapEntry } from "../sdk/lib/index.mjs";
import type { AppEventEntry } from "./deviceApps";

/**
 * Why a device cannot be picked, or "ok": offline; firmware without the
 * developer option (no `dev_mode` in its status) or older than the build's
 * min_os; developer option off (turned on in the device's settings).
 */
export type DeviceTargetState = "ok" | "offline" | "dev_mode_off" | "firmware";

export function deviceTargetState(
  device: Pick<DeviceView, "online" | "devMode" | "firmwareVersion">,
  minOs: string | null | undefined,
): DeviceTargetState {
  if (!device.online) return "offline";
  if (!device.devMode) return "firmware";
  const firmware = device.firmwareVersion && device.firmwareVersion !== "unknown" ? device.firmwareVersion : "";
  if (minOs && firmware && compareVersions(firmware, minOs) < 0) return "firmware";
  if (!device.devMode.enabled) return "dev_mode_off";
  return "ok";
}

export function streamEventEntry(event: StreamAppEvent): AppEventEntry {
  const entry: AppEventEntry = {
    seq: event.seq,
    ms: event.ms,
    frameSeq: event.frame_seq,
    app: event.app,
    event: event.event,
    detail: event.detail,
  };
  if (event.value !== undefined) entry.value = event.value;
  return entry;
}

/** A fault's place: "app.nhs:12:5" (or "pc N" past the map) and the line to reveal. */
export function faultLocation(
  filename: string,
  lines: readonly LineMapEntry[] | null | undefined,
  pc: number | null | undefined,
): { text: string; line: number | null } {
  return { text: formatPc(filename, lines, pc), line: sourcePosition(lines, pc)?.line ?? null };
}

/** Events newest last, one per seq; a device reboot (seq going back a lot) starts over. */
export function mergeEvents(current: readonly AppEventEntry[], incoming: readonly AppEventEntry[], limit = 500): AppEventEntry[] {
  const bySeq = new Map<number, AppEventEntry>();
  for (const event of current) bySeq.set(event.seq, event);
  for (const event of incoming) bySeq.set(event.seq, event);
  return [...bySeq.values()].sort((a, b) => a.seq - b.seq).slice(-limit);
}
