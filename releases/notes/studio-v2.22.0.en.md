# studio-v2.22.0

**The wired (USB) connection is now off by default and is turned off by this update; turn it on when you need it. With no board plugged in, the floating icon is now a small card with a quick switch. NH Studio and NH Pocket both update (APK attached).**

## Wired connection off by default (NH Studio / NH Pocket)

- New installs start with it off, and the setup wizard's "Wired connection" step selects "Off".
- Updating from an older version turns it off once, whatever it was before; after that it is on only when you turn it on, and later updates leave your choice alone.
- While off, no USB serial port is opened and boards connect over Wi-Fi only.

## Floating quick card

- With no board plugged in, the cable icon in the bottom-right corner (above the tab bar in Pocket) is now a small card: "Wired (USB)", its state (off / on, ready for a board / plugged in but disconnected) and a switch that takes effect at once. It is the same setting as Settings → Devices → Wired connection.
- When a plugged-in board was disconnected by hand, the card offers "Connect again".
