// The UI's quick commands as device payloads -- the same payloads the
// Desktop's device settings send (New-Horizons-Desktop/frontend/src/pages/
// DeviceSettingsPage.tsx, components/calibration/CalibrationWorkbench.tsx;
// commands in NewHorizonsOS-OTA/spec/commands.md).
import type { QuickCommand } from './contract';
import { VREF_SAFE_MV } from './views';
import { magCalibrationPayload } from './magCalibration';

/** CalibrationWorkbench's ZERO_DURATION_MS: how long a tare averages. */
export const TARE_DURATION_MS = 1000;

export function quickCommandPayload(command: QuickCommand): Record<string, unknown> {
  switch (command.kind) {
    case 'status':
      return { command: 'status' };
    case 'reboot':
      return { command: 'reboot' };
    case 'enter_maintenance':
      // The settings page's mode switch sends reason "manual" (calibration sends "calibration").
      return { command: 'enter_maintenance', reason: 'manual' };
    case 'exit_maintenance':
      return { command: 'exit_maintenance' };
    case 'scan_rate':
      // applyScanPreset(): 60 fps settles 20 µs, above 60 fps 15 µs; every frame sent.
      return { command: 'set_scan_timing', target_fps: command.fps, settle_us: command.fps > 60 ? 15 : 20, send_every_n_frames: 1 };
    case 'tare':
      return { command: 'calibration_tare_capture', duration_ms: TARE_DURATION_MS };
    case 'tare_clear':
      return { command: 'calibration_tare_clear' };
    case 'range_mode': {
      const payload: Record<string, unknown> = { command: 'set_range' };
      if (command.mode !== undefined) payload.mode = command.mode;
      if (command.leakCompensation !== undefined) payload.leak_comp = command.leakCompensation;
      return payload;
    }
    case 'vref_reset':
      return { command: 'set_vref', mv: VREF_SAFE_MV };
    case 'rfb_measure':
      return { command: 'rfb_measure' };
    case 'matrix_layout':
      return { command: 'set_matrix_layout', analog_pins: command.analogPins, select_pins: command.selectPins };
    case 'mag': {
      const payload: Record<string, unknown> = { command: 'set_mag' };
      if (command.enabled !== undefined) payload.enabled = command.enabled;
      if (command.calIntervalDays !== undefined) payload.cal_interval_days = command.calIntervalDays;
      return payload;
    }
    case 'mag_calibration':
      return magCalibrationPayload(command.calibration, command.nowMs);
    case 'mag_calibration_clear':
      return { command: 'set_mag_calibration', clear: true };
    case 'dev_mode':
      return { command: 'set_dev_mode', enabled: command.enabled };
  }
}

/**
 * rfb_measure's reply says it ran on USB power (firmware v2.6+: `usb_power`, or the
 * `usb_power_connected` warning). USB power shifts the readings by a few mV, so a
 * table measured that way reads small signals several percent off on the battery.
 * Takes the reply as the engine hands it over (the device's `data`, or a wrapper of it).
 */
export function rfbMeasuredOnUsbPower(reply: unknown): boolean {
  const outer = reply && typeof reply === 'object' ? (reply as Record<string, unknown>) : {};
  const inner = outer.data && typeof outer.data === 'object' ? (outer.data as Record<string, unknown>) : {};
  return [outer, inner].some(
    (item) => item.usb_power === true || (Array.isArray(item.warnings) && item.warnings.includes('usb_power_connected')),
  );
}
