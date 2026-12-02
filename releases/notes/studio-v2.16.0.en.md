# studio-v2.16.0

**Live card: the reading mode with a live Vref, the magnetometer's actual state, and a compact layout.**

## Reading mode (NH Studio)

- The card names how the values are read: `ADC mV`, `Conductance µS · manual Vref 330 mV`, or `Conductance µS · smart Vref 412 mV`. Boards other than TIA-CTL v2.0.F show `ADC mV`.
- With smart Vref on, the Vref comes from each frame itself, so it follows the device's adjustments live.

## Magnetometer (NH Studio)

- A board that has a magnetometer no longer says it reports none; the panel shows its state instead: off (switch it on under Streaming in the device settings), waiting for the IMU, error, or on and waiting for data.
- While it runs, the title shows when it is not calibrated, due soon, due, or may be off.

## Compact layout (NH Studio)

- Samples, FPS, Max P, the reading mode and COP move onto the toolbar line; the three IMU panels keep their trend lines with smaller gauges and one line of numbers, so the heatmap sits near the top of the card.

## Other

- NH Studio headless: version number only. This release has no NH Pocket APK (Pocket's matching changes ship with its next APK). Pairs with Desktop v1.19.0.
