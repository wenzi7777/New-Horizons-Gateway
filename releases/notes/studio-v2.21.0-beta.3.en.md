# studio-v2.21.0-beta.3

**Fixes Wi-Fi scan, Wi-Fi apply and the transport setting not working while wired by USB.**

- The cause was in the app: `wifi_scan`, `set_wifi` and `set_transport` are internal commands on the device (not in its public command list), and the app's own command check refused them as unknown, so they never reached the device. The app's own setup pages may now send them; commands typed in the Terminal are still checked as strictly as before.
- A failed scan or apply now shows the error code (e.g. `command_timeout`, `scan_failed`), so it is clear where it broke.
- Needs firmware v2.10.0-beta.2; pairs with Desktop v1.24.0-beta.2 (both unchanged). Not yet tested on hardware.
