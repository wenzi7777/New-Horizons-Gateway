# studio-v2.21.1

**NH Studio points out a missing USB driver; use with firmware v2.10.1 (fixes the wired link closing itself).**

## USB driver (NH Studio)

- TIA-CTL v1.0.F and the GCU LTS boards connect by USB through a Silicon Labs CP210x chip, and Windows has no driver for it built in: plugged in, it shows under "Other devices" in Device Manager with no COM port, so the wired link never sees the board.
- On Windows, a CP210x without a driver brings up a prompt that names the boards with this chip and opens Silicon Labs' download page (its licence does not let NH Studio ship the driver).
- Settings → Devices has a new "USB driver" card: whether it is installed, and if not, which boards cannot connect by USB (they still work over Wi-Fi), the download page and how to install it. macOS and Linux have it built in and show nothing to install.
- Linux: an account outside the `dialout` group (`uucp` on Arch) cannot open USB serial ports; the card shows the command to run.
- v1.5.F / v2.0.F use native USB and need no driver anywhere. NH Pocket (Android) needs none either; allow USB access the first time the board is plugged in.

## Compatibility

- Firmware v2.10.0's wired link keeps dropping on v1.0.F and the GCU boards; update to v2.10.1.
