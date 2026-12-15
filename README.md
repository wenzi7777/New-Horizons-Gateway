# New Horizons Studio

The apps that manage New Horizons OS devices on your own computer or phone and
relay them to the New Horizons Desktop server:

| App | Platforms | What it is |
|---|---|---|
| **NH Studio** | macOS, Windows, Linux (Electron) | The full app: device settings, live view, profiles, recording / CSV, App Library, NH IDE, tools, calibration; relays its devices to the server |
| **NH Pocket** | Android (Expo / React Native) | Studio's smaller sibling. Its core job is offline recording on the phone, exported or synced to the server later |
| **NH Studio headless** (`nh-studio`) | 5 platforms, single executable | Relay only, no sign-in, with a local web UI and TUI -- for screenless lab machines |

Download: <https://wenzi7777.github.io/New-Horizons-Studio/> (also
[GitHub Releases](https://github.com/wenzi7777/New-Horizons-Studio/releases)).

This repository was called **New-Horizons-Gateway** until 2026-12. The old
Python Gateway still lives here as legacy code
([newhorizons_gateway/README.md](newhorizons_gateway/README.md)); NH Studio
replaced it, and the server no longer accepts it.

## How it fits together

```
Device (Wi-Fi / UDP)  ── FindMe 22346 + control/data 13250 ──►  NH Studio / Pocket / headless
                                                                     │  WSS /newhorizons/gateway/ws
                                                                     ▼  REST (app token): recording, label, profile sync
                                                             New Horizons Desktop server
```

- Studio, Pocket and headless are equals: any of them can take a device over
  (adopt). The owner offers at priority 200; a device it was taken from is kept
  as "taken over" and offered only as a fallback (100).
- Studio and Pocket sign in with a Desktop account and get a per-install app
  token; headless needs no sign-in.
- Server modes: **Production** (default,
  `wss://isensing-s1.u-aizu.ac.jp/newhorizons/gateway/ws`), **Local**
  (`ws://127.0.0.1:5051/newhorizons/gateway/ws`) or **Manual**.
- Relays run on the host, never in Docker (Docker rewrites UDP source
  addresses). The Desktop server they talk to may run in Docker.

Protocol details: `NewHorizonsOS-OTA/spec/PROTOCOL.md`. Design:
[docs/studio-pocket-plan.md](docs/studio-pocket-plan.md).

## Repository layout

```
ts/                    TypeScript npm workspaces (everything current)
  packages/core        protocol + relay runtime (FindMe, UDP, upstream WebSocket, updates); I/O injected
  packages/engine      TS port of the Desktop server's device service; recordings byte-identical
  packages/host        AppHost / HostStore shared by Studio and Pocket, sync client, views
  packages/analysis    recording analysis shared by both apps
  packages/ui-tokens   design tokens and strings generated from the Desktop's styles.css
  packages/node        NH Studio headless (nh-studio CLI, web UI, TUI, SEA build, self-update)
  apps/studio          NH Studio (Electron)
  apps/pocket          NH Pocket (Expo Router + Kotlin module modules/nh-gateway-native)
site/                  download page (GitHub Pages)
brand/                 icons (one source for every platform; ts/scripts/build-icons.mjs)
releases/              update manifests (studio-*, pocket-*, gateway-bin-*, legacy gateway-*) and notes
docs/                  design documents
newhorizons_gateway/   legacy Python Gateway (superseded, v1.2.0 is the last release)
```

Studio and Pocket share `packages/host`: apps/studio → packages/host ←
apps/pocket. Studio never depends on Pocket; Pocket is a subset, not a base.

## Development

Node 22. Check out `NewHorizonsOS-OTA`, `New-Horizons-Desktop` and
`NHOS-App-Library` beside this repository: some tests and generators read
them, and skip when they are absent.

```bash
cd ts
npm install
npx vitest run                       # all packages and apps
npx tsc -p tsconfig.json --noEmit    # packages (apps have their own tsconfig)
npm run check:tokens                 # ui-tokens up to date with the Desktop's styles.css
```

React is pinned to exactly 19.3.0 (root `overrides`): Electron and React
Native must share one copy. After changing dependencies,
`find node_modules apps/*/node_modules -path "*/react/package.json"` must list
only the root one.

### NH Studio

```bash
cd ts/apps/studio
npm run dev                          # NH_STUDIO_HOME=<dir> gives a dev run its own userData
npm run dist:mac                     # or dist:win / dist:linux
```

A new install (and a dev run with a fresh `NH_STUDIO_HOME`) gets a random
relay id `studio-<8 hex>` and defaults to the production server.

### NH Pocket

```bash
cd ts/apps/pocket
npx expo start
eas build -p android --profile preview   # never with EAS_NO_VCS in this monorepo
```

### NH Studio headless

```bash
cd ts
npm run build:sea
```

### App SDK

NH IDE uses a vendored copy of the App SDK. `NHOS-App-Library` is the source
of truth; after changing it run, from `ts/`:

```bash
node apps/studio/src/renderer/areas/apps/sdk/sync.mjs
```

## Releases and updates

Push a tag `studio-vX.Y.Z` (or `studio-vX.Y.Z-beta.N`):
`.github/workflows/studio-release.yml` builds Studio (macOS / Windows / Linux)
and headless (5 platforms) and attaches the Pocket APK. Then write the
manifests:

```bash
node ts/scripts/release-manifests.mjs          # releases/studio-*.json, gateway-bin-*.json
node ts/apps/pocket/scripts/pocket-manifest.mjs   # releases/pocket-*.json
```

Each app follows the `stable` channel (`*-latest.json`) or `beta`
(`*-beta.json`). Beta versions sort below their release and leaving beta never
downgrades; `*-latest.json` must never hold a prerelease.

## License

[MPL-2.0](LICENSE)
