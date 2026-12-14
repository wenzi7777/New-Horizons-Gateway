# studio-v2.21.0-beta.7

**The desktop icon stays where it is after an update; downloaded installers are cleaned up.**

- Windows: the in-app update now runs the installer as an update, so the desktop and Start menu shortcuts are kept in place (they used to be deleted and made again, landing in the next free spot), and it no longer asks for the install folder.
- NH Studio: at start-up it removes installers downloaded by earlier updates (one dmg/exe/zip per version, which piled up). The first start of this version deletes all of them.
- NH Pocket: at start-up it deletes update APKs downloaded earlier.
- Note: shortcuts are kept from the update after this one on (the update to this version is still started by the old version). Not yet tested on hardware.
