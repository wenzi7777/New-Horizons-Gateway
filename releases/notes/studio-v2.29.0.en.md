# studio-v2.29.0

**NH IDE's emulator now reads the device's IMU and magnetometer; apps run on a device are remembered, taken back up, and asked about on quit. NH Pocket unchanged, no APK.**

## NH IDE: emulator

- Emulating on a real device's live frames, the IMU (acceleration, rotation) and magnetometer samples now reach the simulator. They used to read 0, so an app reading `imu.accMag` (a pedometer, say) never reacted in the emulator.
- When the app reads the IMU or magnetometer but the device's stream has carried none for about a second, the emulator says to turn them on in the device's settings (Streaming → IMU).
- On the virtual device, such an app is told the virtual device has no IMU or magnetometer.

## NH IDE: apps run on a device

- After Run, the app stays installed and active on the device: it keeps running after you leave NH IDE, close the window or quit Studio, and again after the device restarts, until it is stopped. A note says so while it runs.
- Studio remembers which app it runs on which device, across a project switch, another page or a closed window. Showing the same app's Device tab again asks the device and takes the run back up if it still runs.
- Quitting Studio with an app still running asks: Cancel / Stop and Quit / Leave Running and Quit.
- New "Stop and uninstall" ("Uninstall" once stopped).

Companion releases: New Horizons OS v2.11.1, NH Desktop v1.29.0.
