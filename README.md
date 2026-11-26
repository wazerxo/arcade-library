# Arcade Library

A Windows desktop game library for the emulator folders at `E:\roms`, with local favorites, collections, emulator launching, and playtime tracking.

## Install

Run `dist\Arcade Library Setup 0.1.0.exe`. The app and its Electron runtime are included in the installer.

## Run it

For development, use **Node.js 22.12 or later** on Windows, open PowerShell in this folder, and run:

```powershell
npm install
npm start
```

To build a Windows installer:

```powershell
npm run dist
```

The installer is written to `dist\`.

## Included setup

- Scans `E:\roms\3DS`, `gamecube`, `wii`, `switch`, `switch 2`, and `wiiu`.
- Uses Azahar, Dolphin, Cemu, Eden, Fritchii, Lichii, and RetroArch paths found on this PC. BoxShelf is not configured as an emulator.
- Prompts for Fritchii or Lichii when launching Switch 2 games.
- Reads the playtime each emulator records itself: Azahar (3DS), Dolphin (GameCube, Wii), Cemu (Wii U) and Eden, Fritchii and Lichii (Switch, Switch 2). Games are matched by the title or disc ID in the ROM file, so games started directly in an emulator count too. Fritchii and Lichii start from a copy of Eden's data, so when several emulators know a game, the largest playtime is used.
- Also times games launched through Arcade until the emulator closes, and shows the higher of the two totals. Library data is saved under Electron's per-user application data folder.

Emulator paths can be changed in **Settings**. RetroArch also needs a core DLL selected there; the current RetroArch `cores` folder was empty when checked. The Wii ROM folder is currently empty, so no Wii games will appear until files are added. Azahar was found at `C:\Program Files\Azahar\azahar.exe`.

## Game info and art

Arcade can fetch covers, banners, screenshots and descriptions from [IGDB](https://www.igdb.com) with your own free Twitch developer keys. Add the Client ID and Client Secret in **Settings > Game info and art**, then press **Get game info**. Images are saved under Electron's per-user application data folder (`media`), and the Client Secret is stored encrypted with Windows' own data protection. If a game is matched to the wrong entry, open it and use **Wrong game?** to pick the right one.

Wide banners for the game page come from [SteamGridDB](https://www.steamgriddb.com) with your own free API key (also entered in Settings). Use **Change banner** on a game page to pick another one; games without a banner show a blurred cover.

## How it runs

Each game page shows how well the game runs, from the emulator projects' public compatibility data: Azahar's compatibility list for 3DS, the Dolphin wiki for GameCube and Wii (rating, known problems, latest test report) and the Cemu wiki for Wii U, and [Lichii's community reports](https://lichii.zortos.me) for Switch 2. Results are saved and rechecked weekly. Eden has no public compatibility list, so Switch games only show your own rating.

Arcade never downloads game files. Game scanning and launching use files already on this PC.
