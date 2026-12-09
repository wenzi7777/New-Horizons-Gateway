# studio-v2.20.0

**v2.0.F: auto range shows the Vref range it uses, and asks for a new Rfb measurement when the calibration table falls short.**

- Auto range's status now reads "range 100–{ceiling} mV". From firmware v2.9.0 auto range uses the whole range D13 (GPIO45) allows (up to 2000 mV), regardless of the Vref limit setting.
- When the calibration table stops at a lower Vref than D13 allows, the auto range section shows a notice and a Measure Rfb button; measuring once more (nothing pressed) unlocks the whole range. When D13 is selected as a column or cannot be verified, the reason is shown.
- The Vref limit's note says it applies to manual Vref only; the Rfb table marks from which Vref the 10 kΩ readings were extrapolated.
- NH Pocket and NH Studio headless: unchanged. Needs firmware v2.9.0; pairs with Desktop v1.23.0.
