# studio-v2.21.0-beta.6

**The wired connection can be turned off; the dock and the plug-in animation show the real board.**

- The setup wizard has a "Wired connection" page (on by default, can be turned off), and Settings → Devices has the same choice (menu + Apply). Off, the app lets go of a connected board, ignores boards plugged in later and hides the "Wired connection ready" marker; on again, it connects at once.
- The dock's icon is now an app-icon-like picture: the board with the cable in it and its status LEDs as on the device, with the family, board version (e.g. v2.0.F), device ID (last 6 characters) and USB port written on it.
- New plug-in animation: v1.0.F / v1.5.F / v2.0.F are drawn as in the IO visualizer, the plug drops into the board's real USB-C port with a ring where it seats, the status LEDs blink white like the device's and turn green once connected; after the check, leader lines label the USB port, ID and board version. GCU boards use a generic board. With reduced motion it only fades in.
- NH Studio and NH Pocket alike.
- Use with firmware v2.10.0-beta.3 (the "Wired" option on the device's Wi-Fi setup page) and Desktop v1.24.0-beta.2. Not yet tested on hardware.
