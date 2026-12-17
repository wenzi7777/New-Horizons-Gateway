# studio-v2.26.0

**Double-click to open app sources: a new `.nhapp` file opens in NH IDE on double-click, and a `.nha` package installs straight to a device; choices in the Illustrated interface are now large cards. Both NH Studio and NH Pocket are updated (APK attached).**

## `.nhapp`: one app's source in one file (NH Studio)

- A `.nhapp` holds an app.ts's code, or a readout / panel JSON. With the new NH Studio installed, double-clicking a `.nhapp` (or Open With → NH Studio) opens it in NH IDE as a project.
- A project opened from a `.nhapp` is linked to that file: every edit in NH IDE is written back to it. Opening the same file again switches to that project; if the file was changed elsewhere, the file wins.
- NH IDE's editor has a new "Save as .nhapp", which saves an existing project as a `.nhapp` and links it. "Open file" accepts `.nhapp` too.
- The SDK command line (`nhos.mjs compile/simulate`, SDK 3.2) takes `.nhapp` as well, and builds the same package as from an app.ts.

## Double-click a `.nha` to install it (NH Studio)

- Double-clicking an app package (`.nha`) opens the App Library's install dialog; it goes through the same checks as "Import package" before it is installed on a device.

## Illustrated interface: choices as large cards (NH Studio, NH Pocket)

- The chosen option is now filled with the accent colour, without a check mark; many options wrap onto more rows.
- In NH Studio's Illustrated interface, the language, a device's LED brightness / preset / colour, OLED mode / page / rotation, median filter, charge profile, battery capacity, first-run setup, and the board and port in Install NHOS change from drop-downs to cards. The Classic interface keeps its drop-downs.

For New Horizons OS v2.11.1 and NH Desktop v1.27.0.
