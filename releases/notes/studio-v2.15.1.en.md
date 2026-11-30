# studio-v2.15.1

**NH Studio's Rfb measurement table now shows the actual analog pin (A3, A5, …) instead of the matrix row index.**

## Rfb measurement table (NH Studio)

- In the Vref section of Device Settings, the first column of the table under the solder map showed the matrix row index (0, 1, 2, …), which did not match where the resistors are soldered. With A3, A5, A7, A10 and A13 fitted, the table showed 0–4.
- The rows are now mapped through the matrix layout to the real pins and shown as A3, A5, A7, A10, A13; the column is renamed from "Row" to "Pin". Hovering a cell still shows the matrix row index.
- A pin without an Rfb shows its GPIO number, and an unknown matrix layout shows #row.

## Other

- NH Pocket is unchanged and stays at 2.15.0; NH Studio headless only gets the new version number. Pairs with Desktop v1.18.1.
