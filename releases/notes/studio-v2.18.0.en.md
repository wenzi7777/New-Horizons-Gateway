# studio-v2.18.0

**App Studio is now NH IDE, with a Device tab: install, run and debug apps directly on a real device.**

## NH IDE (NH Studio)

- "App Studio" is renamed **NH IDE**. Saved projects and settings are kept.
- New Device tab: pick a connected device with the developer option on and press "Run on device" to install the current build and start it; "Stop" stops the app. It uses Studio's normal device connection; no other tool is needed.
- Console: the app's log, fault and other events, live; a fault shows its `app.ts` line, and clicking it jumps to that line in the editor.
- Variables: the app's objects and top-level variables, refreshed every second while debugging.
- Output: the device's actual OLED / LED view and load.

## Developer option (NH Studio, NH Pocket)

- Device settings gain a "Developer option" (On / Off + Apply). A device with it off cannot be picked in NH IDE.
- While it is on, the app's `log()` lines appear as events; while it is off, the device stream is exactly as before. Needs firmware v2.7.0.

## Other

- Recording `.meta.json` records `adc_linearization` under `range` (firmware v2.6.2+, null before).
- NH Studio headless: version only. NH Pocket 2.18.0 (versionCode 32). Pairs with Desktop v1.21.0.
