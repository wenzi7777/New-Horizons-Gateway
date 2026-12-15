// TIA-CTL v2.0.F: the Vref DAC, the calibration switch, the measured Rfb per
// row, the range mode and the Vref sweep (ported from New-Horizons-Desktop
// components/VrefPanel.tsx, v1.7.0). The firmware owns every rule (ceiling,
// safe value, what needs a measured Rfb); this only asks and shows the answer.
import { useEffect, useState } from 'react';
import { pinsOf, rfbBoard, rfbMeasuredOnUsbPower, rfbRowPin } from '@nhgw/host';

import { Card, Disclosure, Field, Notice, NumberInput, OnOffRow, Select, Slider } from '../../components/ui';
import { record } from '../../lib/deviceDetails';
import { rsSpreadFraction, summarizeSweep, sweepCsv, sweepRsProblem, type SweepCalibration, type SweepStep, type SweepSummary } from '../../lib/vrefSweep';
import { useStudio } from '../../state/studio';
import type { Send } from './DeviceHardware';
import { useDeviceSettingsT } from './DeviceHardware';
import { RfbBoardMap } from './RfbBoardMap';
import { ChoiceSegment } from '../../components/callout/ChoiceSegment';

type RfbRow = { row: number; off_mv: number; on_mv: number; rfb_ohm: number; offset_mv?: number; method?: string; status: string; c_extrapolated_from_mv?: number };
type SweepResult = { rows: number; cols: number; steps: SweepStep[]; calibration: SweepCalibration; fallbackRfbOhm: number };

const SAFE_VREF_MV = 330;
const MIN_VREF_MV = 100;
// The firmware's defaults (VrefPolicy.h): the ceiling, and where the GPIO45 strap starts to be
// at risk on a reset that skips the shutdown handler.
const DEFAULT_LIMIT_MV = 700;
const STRAP_MARGIN_MV = 700;
const STRAP_RISK_MV = 800;
// kVrefAbsoluteMaxMv: the most the firmware lets the operator ask for.
const VREF_MAX_MV = 2000;
/** How long a command's own answer outranks the status: a poll already on its way, not forever. */
const ANSWER_FRESH_MS = 10_000;

// raw = ADC mV (every board's way); conductance = µS from the measured Rfb;
// auto = conductance with smart Vref. "virtual" (before firmware v2.2) is gone.
type RangeMode = 'raw' | 'conductance' | 'auto';
const RANGE_MODES: RangeMode[] = ['raw', 'conductance', 'auto'];
type VrefZone = 'auto' | 'safe' | 'raised' | 'near' | 'risk' | 'unknown';

// verifiedCeiling: the firmware's GPIO45 strap check found D13 free up to this
// Vref (vref.strap, state clear / loaded); below it a reset always boots.
function vrefZone(mv: number | null, mode: string, verifiedCeiling: number | null = null): VrefZone {
  if (mode === 'auto') return 'auto';
  if (mv === null) return 'unknown';
  if (Math.abs(mv - SAFE_VREF_MV) <= 5) return 'safe';
  if (mv < STRAP_MARGIN_MV || (verifiedCeiling !== null && mv <= verifiedCeiling)) return 'raised';
  if (mv < STRAP_RISK_MV) return 'near';
  return 'risk';
}

/** A number typed in a field, or null when empty or not a number (Number('') is 0). */
function fieldNumber(text: string): number | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : null;
}

function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function numbers(value: unknown): number[] {
  return Array.isArray(value) ? value.map((v) => num(v) ?? 0) : [];
}

function kOhm(value: number | null): string {
  return value === null || value <= 0 ? '-' : `${(value / 1000).toFixed(2)} kΩ`;
}

/** A command's reply body: the engine hands over `data` when the device wrapped it, else the whole result. */
function body(data: unknown): Record<string, unknown> {
  const outer = record(data);
  return outer.steps !== undefined || outer.rows !== undefined || outer.vref !== undefined || outer.range !== undefined ? outer : record(outer.data ?? outer);
}

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  // Revoked right after click(), some browsers cancel the download.
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function VrefCards({ status, disabled, busy, send }: { status: Record<string, unknown>; disabled: boolean; busy: string; send: Send }) {
  const ds = useDeviceSettingsT();
  const { t } = useStudio();
  const [vrefOverride, setVrefOverride] = useState<{ at: number; value: Record<string, unknown> } | null>(null);
  const [rangeOverride, setRangeOverride] = useState<{ at: number; value: Record<string, unknown> } | null>(null);
  // What the device just answered to a command here outranks the status for a few seconds: a
  // status poll can land in between, and a Rfb just measured must unlock the range modes at once.
  const now = Date.now();
  const vref = vrefOverride && now - vrefOverride.at < ANSWER_FRESH_MS ? { ...record(status.vref), ...vrefOverride.value } : record(status.vref);
  const range = rangeOverride && now - rangeOverride.at < ANSWER_FRESH_MS ? { ...record(status.range), ...rangeOverride.value } : record(status.range);

  const currentMv = vref.ok === false ? null : num(vref.mv);
  const limitMv = num(vref.limit_mv);
  // The operator's ceiling (limit_mv is the one in force: it holds the strap
  // ceiling too). Firmware before the strap guard reports only limit_mv.
  const limitSetMv = num(vref.limit_set_mv) ?? limitMv;
  const strap = record(vref.strap);
  const strapState = typeof strap.state === 'string' ? strap.state : null;
  const strapCeilingMv = num(strap.ceiling_mv);
  const strapLoadNs = num(strap.load_nS);
  const strapVerifiedMv = (strapState === 'clear' || strapState === 'loaded') && strapCeilingMv !== null ? strapCeilingMv : null;
  // D13 is not a scanned column: Vref may go past 700 mV once the firmware has
  // checked D13 (it only checks while the operator's limit is above 700 mV).
  const strapOpen = strapState !== null && strapState !== 'column_selected';
  const eepromMv = num(vref.eeprom_mv);
  const calibrationOn = vref.calibration_on === true;
  const modeNow: RangeMode = (range.mode === 'conductance' || range.mode === 'auto') && range.output_unit === 'uS' ? range.mode : 'raw';
  const leakNow = range.leak_compensation !== false;
  const rfbTable = numbers(range.rfb_ohm);
  const rfbOffsets = numbers(range.offset_mv);
  const rfbStatuses = Array.isArray(range.rfb_status) ? range.rfb_status.map((v) => (typeof v === 'string' ? v : '')) : [];
  const autoCeilingMv = num(range.auto_ceiling_mv);
  // v2.9: what holds auto range down, and how far the table reaches.
  const autoCeilingBy = typeof range.auto_ceiling_by === 'string' ? range.auto_ceiling_by : null;
  const calTableTopMv = num(range.cal_table_top_mv);
  // v2.11: auto range's rule and same-frame re-reads (set_range auto_policy).
  const autoPolicy = range.auto_policy && typeof range.auto_policy === 'object' ? (range.auto_policy as Record<string, unknown>) : null;
  const ruleNow: 'v2' | 'legacy' = autoPolicy?.rule === 'legacy' ? 'legacy' : 'v2';
  const hdrNow = autoPolicy?.hdr !== false;
  const knownRows = num(range.rfb_known_rows) ?? 0;
  const saturatedRows = num(range.saturated_rows);

  const [error, setError] = useState<string | null>(null);
  const [vrefDraft, setVrefDraft] = useState('330');
  const [limitDraft, setLimitDraft] = useState(String(DEFAULT_LIMIT_MV));
  const [measureVref, setMeasureVref] = useState('');
  const [rfbRows, setRfbRows] = useState<RfbRow[] | null>(null);
  // The last calibration ran on USB power (rfb_measure: usb_power).
  const [usbPowerWarning, setUsbPowerWarning] = useState(false);
  // A table that came back from this very measurement counts even if `range` did not.
  const rfbValid = knownRows > 0 || (rfbRows?.some((row) => row.rfb_ohm > 0) ?? false);
  // What conductance and smart Vref need: the calibration table (rfb_measure).
  // Firmware before it reports no cal_table_rows; there Rfb is enough.
  const calTableRows = num(range.cal_table_rows);
  const calibrated = calTableRows !== null ? calTableRows > 0 : rfbValid;
  const [leakDraft, setLeakDraft] = useState(leakNow);
  const [ruleDraft, setRuleDraft] = useState<'v2' | 'legacy'>(ruleNow);
  const [hdrDraft, setHdrDraft] = useState(hdrNow);
  useEffect(() => { setRuleDraft(ruleNow); }, [ruleNow]);
  useEffect(() => { setHdrDraft(hdrNow); }, [hdrNow]);
  // The reading mode is chosen from a menu and sent with Apply.
  const [modeDraft, setModeDraft] = useState<RangeMode>(modeNow);
  const [sweepStart, setSweepStart] = useState('100');
  const [sweepStop, setSweepStop] = useState(String(DEFAULT_LIMIT_MV));
  const [sweepStep, setSweepStep] = useState('100');
  const [sweepSettle, setSweepSettle] = useState('150');
  const [sweepSolderedRfb, setSweepSolderedRfb] = useState('');
  const [sweep, setSweep] = useState<SweepResult | null>(null);

  useEffect(() => setLeakDraft(leakNow), [leakNow]);
  useEffect(() => setModeDraft(modeNow), [modeNow]);
  useEffect(() => {
    if (currentMv !== null) setVrefDraft(String(currentMv));
  }, [currentMv]);
  useEffect(() => {
    if (limitSetMv !== null) setLimitDraft(String(limitSetMv));
  }, [limitSetMv]);

  // retry: an error the device clears by itself (the D13 check runs every 2 s).
  async function ask(label: string, payload: Record<string, unknown>, retry?: { error: string; tries: number; delayMs: number }) {
    setError(null);
    let outcome = await send(label, payload as never, { success: false });
    for (let attempt = 0; retry && attempt < retry.tries && !outcome.ok && String((outcome as { message?: string }).message) === retry.error; attempt += 1) {
      await new Promise((resolve) => window.setTimeout(resolve, retry.delayMs));
      outcome = await send(label, payload as never, { success: false });
    }
    if (!outcome.ok) {
      const message = String((outcome as { message?: string }).message || 'no_response');
      setError(
        message === 'calibration_required' || message === 'range_rfb_required'
          ? ds('rangeNeedsRfb')
          : message === 'vref_above_strap_ceiling'
            ? ds('vrefAboveStrapCeiling')
            : message,
      );
      return null;
    }
    const result = body(outcome.data);
    if (result.vref !== undefined) setVrefOverride({ at: Date.now(), value: record(result.vref) });
    if (result.range !== undefined) setRangeOverride({ at: Date.now(), value: record(result.range) });
    return result;
  }

  /** The typed numbers, or null (and an error shown) when a field is empty or not a number. */
  function typed(fields: Record<string, string>): Record<string, number> | null {
    const out: Record<string, number> = {};
    for (const [key, text] of Object.entries(fields)) {
      const value = fieldNumber(text);
      if (value === null) {
        setError(ds('fieldNumberRequired'));
        return null;
      }
      out[key] = value;
    }
    return out;
  }

  const working = disabled;

  async function setVref(label: string, fields: Record<string, string>) {
    const values = typed(fields);
    if (values) await ask(label, { command: 'set_vref', ...values });
  }

  async function applyVref() {
    const values = typed({ mv: vrefDraft });
    if (!values || values.mv === undefined) return;
    const mv = values.mv;
    const payload: Record<string, unknown> = { command: 'set_vref', mv };
    // Above the operator's limit: raise it in the same command. The firmware
    // then checks D13 within ~2 s and only lets Vref past 700 mV once it is free.
    if (strapOpen && limitSetMv !== null && mv > limitSetMv) payload.limit_mv = Math.min(VREF_MAX_MV, Math.ceil(mv / 10) * 10);
    await ask(ds('vrefApply'), payload, strapOpen ? { error: 'vref_above_strap_ceiling', tries: 3, delayMs: 2500 } : undefined);
  }

  async function measureRfb() {
    const mv = fieldNumber(measureVref);
    const result = await ask(ds('rfbMeasure'), { command: 'rfb_measure', ...(mv !== null ? { vref_mv: mv } : {}) });
    if (result) setUsbPowerWarning(rfbMeasuredOnUsbPower(result));
    if (result && Array.isArray(result.rows)) setRfbRows(result.rows as RfbRow[]);
  }

  async function applyMode() {
    if (modeDraft !== 'raw' && !calibrated) return;
    if (modeDraft === modeNow) return;
    await ask(ds('rangeApply'), { command: 'set_range', mode: modeDraft });
  }

  async function applyRangeSettings() {
    await ask(ds('rangeApply'), { command: 'set_range', leak_comp: leakDraft });
  }

  async function clearRfb() {
    // The table measured here is gone on the device too.
    if (await ask(ds('rfbClear'), { command: 'set_range', clear_rfb: true })) setRfbRows(null);
  }

  async function runSweep() {
    const values = typed({ start_mv: sweepStart, stop_mv: sweepStop, step_mv: sweepStep, settle_ms: sweepSettle });
    if (!values) return;
    const result = await ask(ds('sweepTitle'), { command: 'vref_sweep', ...values });
    if (result && Array.isArray(result.steps)) {
      const soldered = fieldNumber(sweepSolderedRfb) ?? 0;
      setSweep({
        rows: num(result.rows) ?? 0,
        cols: num(result.cols) ?? 0,
        steps: result.steps as SweepStep[],
        calibration: { rfb_ohm: Array.isArray(result.rfb_ohm) ? numbers(result.rfb_ohm) : undefined, offset_mv: Array.isArray(result.offset_mv) ? numbers(result.offset_mv) : undefined },
        fallbackRfbOhm: soldered > 0 ? soldered : 0,
      });
    }
  }

  const summary: SweepSummary[] = sweep ? summarizeSweep(sweep.steps, sweep.rows, sweep.cols, sweep.calibration, sweep.fallbackRfbOhm || undefined) : [];
  const spread = rsSpreadFraction(summary);
  const rsProblem = sweep ? sweepRsProblem(summary, sweep.calibration, sweep.fallbackRfbOhm || undefined) : null;
  const running = (name: string) => busy === name;
  const rfbDisplay: RfbRow[] = rfbRows ?? rfbTable.map((value, row) => ({ row, off_mv: 0, on_mv: 0, rfb_ohm: value, offset_mv: rfbOffsets[row], status: rfbStatuses[row] || (value > 0 ? 'ok' : '') }));

  // The status tiles.
  // Rfb0-13 on the back of the board; rows follow the matrix layout.
  const board = rfbBoard(
    pinsOf(status)?.analog ?? null,
    rfbDisplay.map((row) => row.rfb_ohm),
    rfbDisplay.map((row) => row.status),
  );
  const measuredRfb = rfbDisplay.map((row) => row.rfb_ohm).filter((value) => value > 0).sort((a, b) => a - b);
  const rfbMedian = measuredRfb[Math.floor(measuredRfb.length / 2)] ?? null;
  const zone = vrefZone(currentMv, modeNow, strapVerifiedMv);
  // D13 checked free: green up to the verified ceiling instead of 700 / 800 mV.
  const marginMv = strapVerifiedMv !== null ? Math.max(STRAP_MARGIN_MV, strapVerifiedMv) : STRAP_MARGIN_MV;
  const riskMv = strapVerifiedMv !== null ? Math.max(STRAP_RISK_MV, strapVerifiedMv) : STRAP_RISK_MV;
  // The slider runs from 100 mV to the ceiling; the bar under it marks the GPIO45 strap risk.
  // With D13 free the slider reaches 2000 mV (a load on D13: its ceiling).
  const sliderMax = strapOpen
    ? Math.max(SAFE_VREF_MV + 10, strapState === 'loaded' && strapCeilingMv !== null ? strapCeilingMv : VREF_MAX_MV)
    : Math.max(SAFE_VREF_MV + 10, limitMv ?? DEFAULT_LIMIT_MV);
  const draftMv = fieldNumber(vrefDraft) ?? SAFE_VREF_MV;
  const span = sliderMax - MIN_VREF_MV;
  const share = (from: number, to: number) => Math.max(0, Math.min(to, sliderMax) - Math.max(from, MIN_VREF_MV)) / span;

  const autoSteps = num(range.auto_steps);
  // Rows without a measured Rfb read 0 in conductance: fine where none is soldered.
  const unmeasuredRows = rfbDisplay.length - measuredRfb.length;

  if (vref.supported !== true) return null;
  return (
    <Card title={ds('vrefTitle')} copy={ds('vrefCopy')}>
      {usbPowerWarning ? <Notice>{ds('rfbUsbPowerWarning')}</Notice> : null}
      {error ? (
        <div role="alert">
          <Notice kind="error">{error}</Notice>
        </div>
      ) : null}

      <div className="metric-row vref-status">
        <div className={`metric vref-zone-${zone}`}>
          <span className="metric-label">{ds('vrefMv')}</span>
          <div className="metric-value">{currentMv !== null ? `${currentMv} mV` : '-'}</div>
          <span className="field-note">{ds(`vrefZone_${zone}`)}</span>
        </div>
        <div className="metric">
          <span className="metric-label">{ds('rfbValue')}</span>
          <div className="metric-value">{kOhm(rfbMedian)}</div>
          <span className="field-note">{rfbValid ? `${measuredRfb.length}/${rfbDisplay.length} ${ds('rfbRowsMeasured')}` : ds('rfbNotMeasured')}</span>
        </div>
        <div className="metric">
          <span className="metric-label">{ds('rangeSaturatedShort')}</span>
          <div className="metric-value">{saturatedRows ?? '-'}</div>
          <span className="field-note">{calibrationOn ? ds('calSwitchStateOn') : ds('calSwitchStateOff')}</span>
        </div>
      </div>

      <div className="settings-subsection">
        <h4>{ds('vrefReadingTitle')}</h4>
        <div className="field-grid three">
          <Field
            label={ds('rangeMode')}
            hint={
              modeDraft === 'raw'
                ? ds('rangeReadingRawHint')
                : modeDraft === 'conductance'
                  ? ds('rangeReadingConductanceHint')
                  : ds('rangeReadingAutoHint', { ceil: autoCeilingMv ?? DEFAULT_LIMIT_MV })
            }
          >
            {(id) => (
              <ChoiceSegment<RangeMode>
                label={ds('rangeMode')}
                value={modeDraft}
                disabled={working}
                options={RANGE_MODES.map((mode) => ({ value: mode, label: ds(`rangeModeShort_${mode}`), disabled: mode !== 'raw' && !calibrated }))}
                onChange={setModeDraft}
                classic={
                  <Select id={id} value={modeDraft} disabled={working} onChange={(e) => setModeDraft(e.target.value as RangeMode)}>
                    {RANGE_MODES.map((mode) => (
                      <option key={mode} value={mode} disabled={mode !== 'raw' && !calibrated}>
                        {ds(`rangeModeShort_${mode}`)}
                      </option>
                    ))}
                  </Select>
                }
              />
            )}
          </Field>
          <div className="vref-check">
            <button
              className="button primary"
              type="button"
              disabled={working || modeDraft === modeNow || (modeDraft !== 'raw' && !calibrated)}
              onClick={() => void applyMode()}
            >
              {running('set_range') ? t('running') : ds('rangeApply')}
            </button>
          </div>
        </div>
        {!calibrated ? (
          <div className="vref-needs-rfb">
            <Notice>{ds('rangeNeedsRfb')}</Notice>
            <button className="button" type="button" disabled={working} onClick={() => void measureRfb()}>
              {running('rfb_measure') ? t('running') : ds('rfbMeasure')}
            </button>
          </div>
        ) : null}
        {modeNow !== 'raw' ? <Notice>{ds('rangeConductanceCalibrationHint')}</Notice> : null}
        {modeNow !== 'raw' && rfbValid && unmeasuredRows > 0 ? <p className="field-note">{ds('rfbUnmeasuredRowsHint', { n: unmeasuredRows })}</p> : null}
      </div>

      <div className="settings-subsection">
        <h4>{ds('vrefControlTitle')}</h4>
        {modeNow === 'auto' ? (
          <>
            <p className="field-note">{ds('vrefSmartStatus', { mv: currentMv ?? '-', ceil: autoCeilingMv ?? '-', steps: autoSteps ?? 0 })}</p>
            {autoCeilingBy === 'table' && strapCeilingMv !== null && calTableTopMv !== null && strapCeilingMv > calTableTopMv ? (
              <div className="vref-needs-rfb">
                <Notice>{ds('vrefAutoTableShort', { top: calTableTopMv, strap: strapCeilingMv })}</Notice>
                <button className="button" type="button" disabled={working} onClick={() => void measureRfb()}>
                  {running('rfb_measure') ? t('running') : ds('rfbMeasure')}
                </button>
              </div>
            ) : null}
            {autoPolicy ? (
              <>
                <div className="field-grid three">
                  <Field label={ds('autoPolicyRule')}>
                    {(id) => (
                      <Select id={id} value={ruleDraft} disabled={working} onChange={(e) => setRuleDraft(e.target.value === 'legacy' ? 'legacy' : 'v2')}>
                        <option value="v2">{ds('autoPolicyRule_v2')}</option>
                        <option value="legacy">{ds('autoPolicyRule_legacy')}</option>
                      </Select>
                    )}
                  </Field>
                  <div className="vref-check">
                    <OnOffRow checked={hdrDraft} disabled={working || ruleDraft === 'legacy'} onChange={setHdrDraft} title={ds('autoPolicyHdr')} />
                  </div>
                  <div className="vref-check">
                    <button
                      className="button"
                      type="button"
                      disabled={working || (ruleDraft === ruleNow && hdrDraft === hdrNow)}
                      onClick={() => void ask(ds('rangeApply'), { command: 'set_range', auto_policy: { rule: ruleDraft, hdr: hdrDraft } })}
                    >
                      {ds('rangeApply')}
                    </button>
                  </div>
                </div>
                <p className="field-note">{ds('autoPolicyHint')}</p>
                {ruleNow === 'v2' ? (
                  <p className="field-note">
                    {ds('autoPolicyStatus', {
                      clip: num(range.auto_clip_drops) ?? 0,
                      early: num(range.auto_early_drops) ?? 0,
                      raise: num(range.auto_raises) ?? 0,
                      hdr: num(range.hdr_frames) ?? 0,
                      us: num(range.hdr_last_us) ?? 0,
                      out: num(range.out_of_range_cells) ?? 0,
                    })}
                  </p>
                ) : null}
              </>
            ) : null}
            {autoCeilingBy === 'strap' && strapState && strapState !== 'clear' ? (
              <p className={strapState === 'loaded' || strapState === 'unverified' ? 'notice warning' : 'field-note'}>
                {ds(`vrefStrapStatus_${strapState}`)
                  .split('{ceil}').join(strapCeilingMv !== null ? String(strapCeilingMv) : '-')
                  .split('{load}').join(strapLoadNs !== null ? (strapLoadNs / 1000).toFixed(1) : '-')}
              </p>
            ) : null}
          </>
        ) : (
          <>
            <div className="vref-slider">
              <Slider
                min={MIN_VREF_MV}
                max={sliderMax}
                step={10}
                value={Math.min(Math.max(draftMv, MIN_VREF_MV), sliderMax)}
                disabled={working}
                aria-label={ds('vrefInputLabel')}
                onChange={(e) => setVrefDraft(e.target.value)}
              />
              <NumberInput min={MIN_VREF_MV} max={sliderMax} step={10} value={vrefDraft} aria-label={ds('vrefInputLabel')} onChange={(e) => setVrefDraft(e.target.value)} />
              <span>mV</span>
            </div>
            <div className="vref-zone-bar" aria-hidden="true">
              <span className="safe" style={{ flexGrow: share(MIN_VREF_MV, marginMv) }} />
              <span className="near" style={{ flexGrow: share(marginMv, riskMv) }} />
              <span className="risk" style={{ flexGrow: share(riskMv, sliderMax) }} />
            </div>
            <p className="field-note">{ds(strapVerifiedMv !== null && strapVerifiedMv > STRAP_MARGIN_MV ? 'vrefZoneLegendVerified' : 'vrefZoneLegend')}</p>
            {strapOpen && draftMv > (limitMv ?? DEFAULT_LIMIT_MV) ? <p className="field-note">{ds('vrefAboveLimitApplyHint')}</p> : null}
            <div className="form-footer">
              <button className="button" type="button" disabled={working || currentMv === SAFE_VREF_MV} onClick={() => void ask(ds('vrefReset'), { command: 'set_vref', mv: SAFE_VREF_MV })}>
                {ds('vrefReset')}
              </button>
              <button className="button primary" type="button" disabled={working} onClick={() => void applyVref()}>
                {running('set_vref') ? t('running') : ds('vrefApply')}
              </button>
            </div>
          </>
        )}
      </div>

      <Disclosure summary={ds('vrefToolsTitle')}>
        <div className="settings-subsection">
          <h4>{ds('vrefAdvancedRangeTitle')}</h4>
          <div className="field-grid three">
            <div className="vref-check">
              <OnOffRow checked={leakDraft} disabled={working} onChange={setLeakDraft} title={ds('rangeLeak')} />
            </div>
            <div className="vref-check">
              <button className="button" type="button" disabled={working || leakDraft === leakNow} onClick={() => void applyRangeSettings()}>
                {ds('rangeApply')}
              </button>
            </div>
          </div>
        </div>
        <div className="settings-subsection">
          <h4>{ds('rfbTitle')}</h4>
          <p className="field-note">{ds('rfbCopy')}</p>
          <div className="field-grid">
            <Field label={ds('rfbMeasureVref')}>
              {(id) => <NumberInput id={id} min={100} step={10} value={measureVref} placeholder={String(currentMv ?? SAFE_VREF_MV)} onChange={(e) => setMeasureVref(e.target.value)} />}
            </Field>
          </div>
          <div className="form-footer">
            <button className="button" type="button" disabled={working || !rfbValid} onClick={() => void clearRfb()}>
              {ds('rfbClear')}
            </button>
            <button className="button" type="button" disabled={working} onClick={() => void measureRfb()}>
              {running('rfb_measure') ? t('running') : ds('rfbMeasure')}
            </button>
          </div>
          <RfbBoardMap board={board} ds={ds} />
          {rfbValid || rfbRows ? (
            <table className="vref-table">
              <thead>
                <tr>
                  <th>{ds('rfbRow')}</th>
                  <th>{ds('rfbValue')}</th>
                  <th>{ds('rfbOffset')}</th>
                  <th>{ds('rfbStatus')}</th>
                </tr>
              </thead>
              <tbody>
                {rfbDisplay.map((item) => (
                  <tr key={item.row}>
                    <td title={`${ds('rfbRowIndex')} ${item.row}`}>{rfbRowPin(pinsOf(status)?.analog ?? null, item.row)}</td>
                    <td>{kOhm(item.rfb_ohm)}</td>
                    <td>{item.offset_mv !== undefined && item.rfb_ohm > 0 ? `${item.offset_mv > 0 ? '+' : ''}${item.offset_mv.toFixed(1)} mV` : '-'}</td>
                    <td>
                      {item.status && item.status !== 'unknown' ? ds(`rfbStatus_${item.status}`) : ds('rfbNotMeasured')}
                      {item.c_extrapolated_from_mv ? <span className="field-note"> · {ds('rfbExtrapolatedFrom', { mv: item.c_extrapolated_from_mv })}</span> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
        </div>

        <div className="settings-subsection">
          <h4>{ds('vrefCalibrationSwitch')}</h4>
          <div className="form-footer">
            <button className="button" type="button" disabled={working || vref.calibration_available === false} onClick={() => void ask(ds('vrefCalibrationSwitch'), { command: 'calibration_switch', on: !calibrationOn })}>
              {calibrationOn ? ds('calSwitchTurnOff') : ds('calSwitchTurnOn')}
            </button>
          </div>
        </div>

        <div className="settings-subsection">
          <h4>{ds('vrefLimitMv')}</h4>
          <p className="field-note">{ds('vrefLimitWarn')}</p>
          {strapState ? (
            <p className={strapState === 'loaded' || strapState === 'unverified' ? 'notice warning' : 'field-note'}>
              {ds(`vrefStrapStatus_${strapState}`)
                .split('{ceil}').join(strapCeilingMv !== null ? String(strapCeilingMv) : '-')
                .split('{load}').join(strapLoadNs !== null ? (strapLoadNs / 1000).toFixed(1) : '-')}
            </p>
          ) : null}
          <div className="field-grid">
            <Field label={ds('vrefLimitInputLabel')}>{(id) => <NumberInput id={id} min={SAFE_VREF_MV} max={2000} step={10} value={limitDraft} onChange={(e) => setLimitDraft(e.target.value)} />}</Field>
          </div>
          <div className="form-footer">
            <button className="button" type="button" disabled={working} onClick={() => void setVref(ds('vrefLimitApply'), { limit_mv: limitDraft })}>
              {ds('vrefLimitApply')}
            </button>
          </div>
          <p className="field-note">
            {ds('vrefEepromMv')}: {eepromMv !== null ? `${eepromMv} mV` : '-'}
            {vref.eeprom_ok === false ? ' ⚠' : ''}
          </p>
        </div>

        <div className="settings-subsection">
          <h4>{ds('sweepTitle')}</h4>
          <p className="field-note">{ds('sweepCopy')}</p>
          {!rfbValid ? <Notice>{ds('sweepNeedsRfb')}</Notice> : null}
          <div className="field-grid three">
            <Field label={ds('sweepStart')}>{(id) => <NumberInput id={id} min={100} step={10} value={sweepStart} onChange={(e) => setSweepStart(e.target.value)} />}</Field>
            <Field label={ds('sweepStop')}>{(id) => <NumberInput id={id} min={100} step={10} value={sweepStop} onChange={(e) => setSweepStop(e.target.value)} />}</Field>
            <Field label={ds('sweepStep')}>{(id) => <NumberInput id={id} min={10} step={10} value={sweepStep} onChange={(e) => setSweepStep(e.target.value)} />}</Field>
            <Field label={ds('sweepSettle')}>{(id) => <NumberInput id={id} min={20} max={1000} step={10} value={sweepSettle} onChange={(e) => setSweepSettle(e.target.value)} />}</Field>
            <Field label={ds('sweepSolderedRfb')}>{(id) => <NumberInput id={id} min={0} step={100} value={sweepSolderedRfb} onChange={(e) => setSweepSolderedRfb(e.target.value)} />}</Field>
          </div>
          <div className="form-footer">
            {sweep ? (
              <button className="button" type="button" onClick={() => download(`vref-sweep-${Date.now()}.csv`, sweepCsv(sweep.steps, sweep.rows, sweep.cols, sweep.calibration))}>
                {ds('sweepDownload')}
              </button>
            ) : null}
            <button className="button" type="button" disabled={working} onClick={() => void runSweep()}>
              {running('vref_sweep') ? ds('sweepRunning') : ds('sweepRun')}
            </button>
          </div>
          {sweep ? (
            <>
              <table className="vref-table">
                <thead>
                  <tr>
                    <th>Vref</th>
                    <th>{ds('sweepRfbMean')}</th>
                    <th>{ds('sweepRsMedian')}</th>
                    <th>{ds('sweepUsedCells')}</th>
                    <th>{ds('sweepSaturatedCells')}</th>
                  </tr>
                </thead>
                <tbody>
                  {summary.map((item) => (
                    <tr key={item.vrefMv}>
                      <td>{item.vrefMv} mV</td>
                      <td>{kOhm(item.rfbMeanOhm)}</td>
                      <td>{kOhm(item.rsMedianOhm)}</td>
                      <td>{item.usedCells}</td>
                      <td>{item.saturatedCells}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="field-note">{spread !== null ? `${ds('sweepSpread')}: ${(spread * 100).toFixed(1)}%` : ds(rsProblem === 'no_rfb' ? 'sweepNoRs' : 'sweepFewSteps')}</p>
            </>
          ) : null}
        </div>
      </Disclosure>
    </Card>
  );
}
