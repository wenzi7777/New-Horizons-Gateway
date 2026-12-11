# studio-v2.21.0-beta.1

**USB wired link (beta): plug the device into NH Studio / NH Pocket with a USB cable to set it up, stream and record, no Wi-Fi needed.**

- Plugging a device in plays a USB insert animation at the bottom; the device then stays in a dock at the bottom. One wired device at a time; any more show as "waiting".
- Tapping the dock opens the device's connection settings:
  - relay to the server (per device; when off it still shows and records here, only nothing is uploaded) and pause charging while wired;
  - Wi-Fi setup: scan, pick a network, enter the password, apply, and wait until the device joins and shows its IP;
  - the transport it boots with (Wi-Fi / ESP-NOW + Hub).
- On current boards readings are disturbed while USB is plugged in: the dock and settings warn and suggest unplugging and going wireless, and starting a recording while wired asks first.
- After Wi-Fi setup, unplug and this app takes the device over on Wi-Fi (it was added to My devices when it plugged in).
- NH Pocket: connects over Android USB OTG; plugging in asks for USB permission and can open Pocket.
- Analysis: noise spectrum functions (DC, RMS, mains lines) for measuring the interference.
- Needs firmware v2.10.0-beta.1; pairs with Desktop v1.24.0-beta.1. Not yet verified on hardware.
