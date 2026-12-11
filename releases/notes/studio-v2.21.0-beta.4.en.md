# studio-v2.21.0-beta.4

**USB wired: the plug-in card no longer flashes on unplug or goes missing on plug-in; a "Wired connection ready" marker shows when nothing is plugged in.**

- On unplug the OS reports the port closed about a second before the port list drops it; the app reopened it at once, counted that as a new plug-in and flashed the card, and a quick replug then reused that attach, so the card was skipped. A port that closed now waits until the list drops it (or 3 s if it stays listed) before it is reopened. Applies to Studio and Pocket.
- Plugging in again while the card is settling no longer lets an old timer close the new card early.
- Studio: with no wired board, a small cable icon sits in the bottom-right corner; hovering it says "Wired connection ready". With a board plugged in but disconnected, its dot turns grey and a click reconnects it.
- Needs firmware v2.10.0-beta.2; pairs with Desktop v1.24.0-beta.2 (both unchanged). Not yet tested on hardware.
