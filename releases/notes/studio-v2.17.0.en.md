# studio-v2.17.0

**TIA-CTL v2.0.F: conductance and smart Vref need device calibration; until then they are unavailable, with a prompt to calibrate.**

## Device calibration (NH Studio, NH Pocket)

- For firmware v2.6.0: conductance now comes from a per-Vref calibration table, so a board that only had Rfb measured by older firmware must run "Measure Rfb" again.
- When the device reports `cal_table_rows` 0, "Conductance" and "Smart Vref" cannot be chosen and "Calibrate the device first" is shown; the same text is shown when the firmware answers `calibration_required`. Older firmware is judged by its measured Rfb as before.

## Calibrate on the battery (NH Studio, NH Pocket)

- The calibration text now says to unplug USB and run on the battery while it measures.
- If the device was on USB power during calibration, you are told to unplug USB, wait a minute and calibrate again: USB power shifts the readings by a few mV.

## Other

- NH Studio headless: version only. NH Pocket 2.17.0 (versionCode 31). Pairs with Desktop v1.20.0.
