# studio-v2.21.0-beta.2

**USB wired link, second beta: wired only while plugged in, wireless once unplugged; fixes "Not streaming", the empty Wi-Fi scan and the Desktop not showing USB.**

- While plugged in the device turns Wi-Fi off and streams over USB only; a few seconds after unplugging, the same app takes it over on Wi-Fi. A device that was on another app or relay is taken over directly, and that relay is told.
- Plugging in or unplugging during a recording (the transport changes) stops the recording, saves it and shows a notice; start it again to go on.
- Fixed the dock showing "Not streaming" (the firmware dropped whole frames).
- Wi-Fi setup: while wired, a scan turns the device's radio on for the scan; a failed scan shows an error with retry. Applying a network makes the device join it once to verify, then shows "works (IP), used once unplugged".
- Messages relayed to the server mark the device `link: "usb"`, so the Desktop shows the "USB wired" badge, gone once unplugged.
- The device is asked for its status as soon as it is plugged in.
- Needs firmware v2.10.0-beta.2; pairs with Desktop v1.24.0-beta.2. Not yet tested on hardware.
