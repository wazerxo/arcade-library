# Arcade Library

A Windows desktop game library for the emulator folders at `E:\roms`, with local favorites, collections, emulator launching, and playtime tracking.

## Download

Get the installer (`Arcade-Library_…_x64-setup.exe`) from the [latest release](https://github.com/wazerxo/arcade-library/releases/latest). Windows may say "Windows protected your PC" because the installer isn't code-signed: click **More info**, then **Run anyway**. Then open **Settings** in Arcade, set your ROM folder and emulator paths, and press **Scan for games**.

Arcade checks for a new version each time it opens and offers to install it.

## Releasing an update

```powershell
powershell -ExecutionPolicy Bypass -File scripts\release.ps1 -Version 0.2.1 -Notes "What changed" -Publish
```

This sets the version, builds a signed installer, and publishes a GitHub release with it and `latest.json`, which installed copies read to find the update. It needs the signing key at `%USERPROFILE%\.tauri\arcade-updater.key` (keep a backup: without it, installed copies can never be updated again) and the GitHub CLI logged in (`gh auth login`). Leave out `-Publish` to only build the files into `release\`.

## Two versions

Arcade is being moved from Electron to Rust ([Tauri](https://tauri.app)). Both versions share the interface in `ui\`:

- **Rust version** (`src-tauri\`): the Rust side replaces everything in `electron\`. The page runs in Windows' built-in WebView2 instead of a bundled copy of Chromium, so the installer is much smaller.
- **Electron version** (`electron\`): kept working until the Rust version has replaced it.

The first time the Rust version starts, it copies the Electron version's library, playtime, images and saved keys into its own folder (`%APPDATA%\com.arcade.library`). The Electron version's data is left as it was. After that the two versions keep separate libraries.

## Rust version

Needs [Rust](https://rustup.rs) with the Microsoft C++ Build Tools, and Node.js for the Tauri command-line tool. Open PowerShell in this folder and run:

```powershell
npm install
npm run rust
```

To build a Windows installer:

```powershell
npm run rust:dist
```

The installer is written to `src-tauri\target\release\bundle\nsis\`.

To run the Rust tests:

```powershell
cargo test --manifest-path src-tauri\Cargo.toml
```

## Electron version

Run `dist\Arcade Library Setup 0.1.0.exe` to install it. The app and its Electron runtime are included in the installer.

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
- Also times games launched through Arcade until the emulator closes, and shows the higher of the two totals. If you close Arcade while a game is running, it stays open in the background until the emulator closes, so that session is still saved. Library data is saved in the per-user application data folder (`%APPDATA%\com.arcade.library` for the Rust version).

Emulator paths can be changed in **Settings**. RetroArch also needs a core DLL selected there; the current RetroArch `cores` folder was empty when checked. The Wii ROM folder is currently empty, so no Wii games will appear until files are added. Azahar was found at `C:\Program Files\Azahar\azahar.exe`.

## Game info and art

Arcade can fetch covers, banners, screenshots and descriptions from [IGDB](https://www.igdb.com) with your own free Twitch developer keys. Add the Client ID and Client Secret in **Settings > Game info and art**, then press **Get game info**. Images are saved in the per-user application data folder (`media`), and the Client Secret is stored encrypted with Windows' own data protection. If a game is matched to the wrong entry, open it and use **Wrong game?** to pick the right one.

Wide banners for the game page come from [SteamGridDB](https://www.steamgriddb.com) with your own free API key (also entered in Settings). Use **Change banner** on a game page to pick another one; games without a banner show a blurred cover.

## Launch screen

Pressing Play shows a short launch screen in the console's colours, with the game's box, "Booting GameCube · Starting in Dolphin" and a progress bar, then fades to black as the emulator's window opens. Click it or press **Esc** to skip it; the game still starts.

## Inspect

**Inspect** on a game page (or clicking its cover, or pressing **I**) shows the game's case in 3D: drag to turn it, scroll to zoom, **F** to turn it over, **O** to open it, **D** to take out the disc or cartridge (**S** stops a disc spinning), and **M** to read the manual. No account or key is needed.

- Box scans (front, back, spine, disc or cartridge) come from [GameTDB](https://www.gametdb.com) for GameCube and Wii, picked by the disc ID in the game file, and from the [LaunchBox Games Database](https://gamesdb.launchbox-app.com) for everything else. The first lookup downloads LaunchBox's game list once (about 110 MB, refreshed every 60 days) and keeps a small index of it. Scans from your copy's region are preferred.
- Manuals come from the [Internet Archive](https://archive.org). Press **M**, pick an upload, and its pages download in the background while you read. Most Switch games came without a paper manual.
- Games without scans get a case drawn from their cover, screenshots and description.

Box scans and manual downloads are in the Rust version only; the Electron version shows the drawn case.

## How it runs

Each game page shows how well the game runs, from the emulator projects' public compatibility data: Azahar's compatibility list for 3DS, the Dolphin wiki for GameCube and Wii (rating, known problems, latest test report) and the Cemu wiki for Wii U, [Lichii's community reports](https://lichii.zortos.me) for Switch 2, PCSX2's game database for PS2 (by the disc serial read from the ISO, or the name), RPCS3's compatibility list for PS3, xemu's compatibility reports for Xbox (by the title ID read from the disc image) and Xenia's compatibility tracker for Xbox 360. Results are saved and rechecked weekly. Eden (Switch) and melonDS (DS) have no public compatibility list, so those games only show your own rating.

Arcade never downloads game files. Game scanning and launching use files already on this PC.
