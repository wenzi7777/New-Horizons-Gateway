# studio-v2.28.0

**An app's source in NH IDE is now one `app.nhs`, still compiled to `.nha`; `.nhs` / `.nha` files get their own icons. NH Pocket unchanged, no APK.**

## NH IDE (NH Studio)

- An app has one source file, `app.nhs` (the same TypeScript subset as before). Readouts and panels are written as `export const readout = { … }` / `export const panel = { … }`, and the fields of `meta.json` (per-locale name / summary, license, …) moved into the manifest.
- Open, Save As and double-click accept `.nhs` and `.nha` only; `.nhapp`, `app.ts` and readout / panel JSON are no longer accepted, and projects linked to an `.nhapp` are unlinked (link again with "Save as .nhs").
- An old `app.ts` / `readout.json` / `panel.json` in a project folder is converted to `app.nhs` on load and replaced on the next save.
- Export writes `app.nhs`, `app.nha` and `README.md`; App Library sources are read from `apps/<id>/app.nhs`.
- The built-in SDK is now 4.0.

## File icons

- `.nhs`: a page with a folded corner, braces and an `.nhs` label.
- `.nha`: a taped package box with the NH Studio planet printed on its side.
- Shown in Finder / Explorer once this version is installed.

Companion releases: New Horizons OS v2.11.1, NH Desktop v1.28.0.
