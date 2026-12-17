# studio-v2.25.0

**Install NHOS: NH Studio and NH Pocket can put NHOS on a blank board directly over USB. Both NH Studio and NH Pocket are updated (APK attached).**

## Install NHOS (NH Studio: Tools → Install NHOS; NH Pocket: Settings → Install NHOS)

- Pick the USB port, the board (v2.0.F / v1.5.F / v1.0.F / GCU v2.3.D / v2.2.C / v2.1) and the channel (stable/beta) and press Start: it writes the bootloader, partition table and firmware, checks each part with MD5 and restarts the board. No arduino-cli or esptool needed.
- Download mode: v1.5.F / v2.0.F and GCU switch automatically; on v1.0.F, hold the Action button for the whole flash. If the automatic switch fails, turn on "Board already in download mode" and enter it by hand with BOOT+RST.
- A warning shows when the USB port type doesn't match the chosen board. "Wipe settings" (clears saved Wi-Fi, calibration and other settings) is optional.
- Firmware is downloaded from GitHub and checked with sha256; a downloaded version stays on this computer or phone, so it can be flashed again offline.
- The wired link pauses while flashing; afterwards the board shows up as a wired device by itself.
- Needs New Horizons OS v2.11.1 or later releases (with a factory image).
- NH Pocket's automatic switch needs this new APK; connect the phone with USB OTG.

## Other

- Beta versions (`-beta.N`) get icons with a BETA strip (NH Studio, NH Pocket).

Use with New Horizons OS v2.11.1 and NH Desktop v1.26.1.
