# studio-v2.24.0

**Support for firmware v2.11.0's auto range v2 and same-frame re-reads (HDR). NH Studio and NH Studio headless are updated; NH Pocket is unchanged (stays at v2.23.1, no APK).**

## Device settings (NH Studio)

- In auto mode the Vref card lets you pick the control rule (v2 / legacy v2.10.1) and turn same-frame re-reads on or off; Apply writes it to the device.
- The card shows the current rule, the gears in use, and the counts of early drops, clip drops, raises and re-reads.

## Recording (NH Studio, headless)

- The packet parser understands the range extension's `hdr` and `decision` and the new `range_cells`; CSV gains `hdr_levels` and `cell_codes`, byte-identical to the Desktop's recordings.

Use with New Horizons OS v2.11.0 and NH Desktop v1.26.0.
