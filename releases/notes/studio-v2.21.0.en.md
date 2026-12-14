# studio-v2.21.0

**USB wired link, now stable; "Auto" and 0–1500 colour ranges in Live; the desktop icon stays where it is after an update.**

## USB wired link

- Connect a device to NH Studio / NH Pocket with a USB cable to set it up, stream and record, no Wi-Fi needed. While plugged in the device uses only the cable (Wi-Fi off); unplugged, the same app takes it over Wi-Fi within seconds. If the device was on another app / relay, plugging in takes it over and tells the other one.
- Plugging in plays an animation (with the real board drawing), then the device stays in the dock at the bottom. The dock opens the connection settings: relay to the server, pause charging while wired, Wi-Fi setup (scan, password, a real test connection), boot transport.
- Plugging or unplugging while recording stops and saves the recording, with a notice.
- The setup wizard and Settings → Devices can turn the wired link off (menu + Apply). With no wired device, a small "Wired connection ready" marker shows.
- Bigger dock icon: it shows only the family and board version; the device ID and USB port moved to the text beside it.
- Readings on current boards are disturbed while USB is plugged in; the dock and settings say so. NH Pocket connects over USB OTG.

## Live colour range

- New "Auto" (the default): follows the largest value shown, widening at once and narrowing slowly after a release without flickering numbers; with no touch it keeps a minimum span so noise is not painted as pressure. The low end is 300 for mV and 0 for conductance (µS).
- New fixed range 0–1500, for the low values of conductance mode.
- The last choice is kept for next time. NH Studio, NH Pocket and Desktop alike.

## Updates

- Windows: the in-app update runs the installer as an update, so the desktop and Start menu shortcuts stay in place.
- NH Studio / NH Pocket delete installers downloaded by earlier updates at start-up.

Requires firmware v2.10.0; use with Desktop v1.24.0.
