# studio-v2.19.0

**v2.0.F: the IO Visualizer and the Vref card show the D13 (GPIO45) rule; with D13 not selected, Vref can go above 700 mV.**

## IO Visualizer (NH Studio, NH Pocket)

- With D13 selected it says: the Vref limit is fixed at 700 mV and the auto range's dynamic range shrinks.
- With D13 not selected it says: raise the Vref limit to use up to 2000 mV (confirmed by the device probing D13).

## Vref card (NH Studio)

- Shows the D13 probe state and the limit in force; the limit field shows the operator's value, and when D13 is verified the bar gets a "verified" zone.
- A setting stopped by the D13 ceiling gets its own explanation.

## Other

- Needs firmware v2.8.0. NH Studio headless: version only. NH Pocket 2.19.0 (versionCode 33). Pairs with Desktop v1.22.0.
