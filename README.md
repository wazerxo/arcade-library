# Arcade Library

A Windows and Linux desktop library and launcher for your emulator games, with favorites, collections and playtime tracking.

## Download

**Windows:** get the installer (`Arcade-Library_…_x64-setup.exe`) from the [latest release](https://github.com/wazerxo/arcade-library/releases/latest). Windows may say "Windows protected your PC" because the installer isn't code-signed: click **More info**, then **Run anyway**. Then follow [Setting up](#setting-up).

**Linux:** get the AppImage (`Arcade-Library_…_x86_64.AppImage`) from the same release, make it executable (right-click → Properties → *Allow executing as program*, or `chmod +x Arcade-Library_*.AppImage`) and open it. It runs on Ubuntu 22.04 and newer, and other distributions of the same age; if it doesn't start, install `libfuse2` (Ubuntu: `sudo apt install libfuse2t64`, or `libfuse2` on 22.04). On Linux:
- Emulators can be AppImages, installed programs (`/usr/bin/pcsx2-qt`) or Flatpaks (`/var/lib/flatpak/exports/bin/net.pcsx2.PCSX2`); choose the file in Settings like on Windows. An AppImage must be executable too.
- RetroArch cores are found in RetroArch's own config folder (AppImage, Flatpak or Snap) or the system's `libretro` folder.
- Deleted games go to the Trash. Arcade's library and art are in `~/.local/share/com.arcade.library`.
- Controllers are read through Linux's own drivers; Xbox, PlayStation and most other pads work, home button included.
- Playtime that emulators record on their own is read from their Linux folders (`~/.config`, `~/.local/share`, and Flatpak or Snap installs) as well as portable folders next to them.

Arcade checks for a new version each time it opens and shows its patch notes, with **Update now**, **Remind me later** (asks again next time) and **Skip this version** (not offered again until a newer one is out; **Check for updates** in Settings still finds it).

## Setting up

Put your games in one folder, with a subfolder for each console you use. The emulators here are only examples, any other works too:

| Console | Subfolder | Game files | Emulator |
| --- | --- | --- | --- |
| 3DS | `3DS` | `.cci`, `.3ds`, `.cia` | Azahar |
| DS | `DS` | `.nds`, `.dsi`, `.srl` | melonDS |
| GameCube | `gamecube` | `.iso`, `.ciso`, `.gcm`, `.rvz`, `.gcz` | Dolphin |
| Wii | `wii` | `.iso`, `.wbfs`, `.rvz`, `.gcz` | Dolphin |
| Wii U | `wiiu` | one folder per game, with its `.rpx` in `code\` | Cemu |
| Switch | `switch` | `.xci`, `.nsp` | Eden |
| Switch 2 | `switch 2` | `.nup` | Fritchii or Lichii |
| PS2 | `ps2` | `.iso`, `.chd`, `.cso`, `.zso`, `.cue` | PCSX2 |
| PS3 | `ps3` | game folders, or `.iso` | RPCS3 |
| Xbox | `xbox` | `.iso`, `.xiso` | xemu |
| Xbox 360 | `xbox 360` | `.iso`, `.zar`, `.xex`, or game folders | Xenia |

Then, in Arcade’s **Settings**:

1. Next to **ROM root folder**, press **Browse** and pick that folder.
2. Under **Consoles and emulators**, press **Add a console**, choose the console (or several), then the program that runs it.
3. Press **Scan for games**.

Arcade doesn’t include any emulators or games.

### Any emulator, any console

- Any program can run any console. Arcade knows how to start games in Cemu, PCSX2, RPCS3, xemu, MAME and RetroArch; every other program gets the game's file, which is what most emulators expect.
- **More options › Launch options** adds words for the program (`--fullscreen`). With `{game}` in it, it's the whole command line: `--run {game}`. `{name}` is the file's name without its extension and `{folder}` its folder.
- A console can have several emulators: Play then asks which one.
- For a console Arcade doesn't know, type its name, choose the folder of its games and the file types. PSP, Dreamcast, Saturn, Sega CD and a few others come with their file types filled in.
- Pressing Play on a game with no emulator yet opens the same window for its console.

### Retro consoles through RetroArch

In **Add a console**, choose `retroarch.exe` and press **Tick every console RetroArch plays**, then put each retro console's games in a subfolder named after it: `Nintendo Entertainment System` or `nes`, `Super Nintendo Entertainment System` or `snes`, `Nintendo 64` or `n64`, `Nintendo Game Boy Advance` or `gba`, `Sega Genesis` or `mega drive`, `ps1`, `Arcade`, `Neo Geo`, `Sega Naomi`, Atari, Commodore, Amstrad, WonderSwan, PC Engine and about 45 consoles in all (the full list is in `src-tauri/src/retro.rs`).

- Each game starts in RetroArch with the best of that console's cores you have installed (cores come from RetroArch's **Online Updater › Core Downloader**).
- When a game is there in several versions (USA, Europe, Japan, betas, hacks), one is kept: the released USA / World copy when there is one.
- Arcade games (`sf2.zip`) get their full names from a `gamelist.xml` in the folder, or from RetroArch's own game databases.
- Some consoles need BIOS files in RetroArch's `system` folder (Famicom Disk System, Intellivision, Neo Geo, Naomi, Atomiswave, PS1…).

The home page offers installed Steam and Epic games that aren't in the library yet, and **Settings › Steam and Epic Games** shows what Arcade sees of each store.

### Choosing which games to add

When a scan finds more than 10 new games, Arcade asks before adding them: **Add all**, or **Choose games** to tick them by console, with a search. Games you leave out aren't offered again; **Choose games to add** in Settings lists every game in your folders that isn't in your library.

In the sidebar, right-click a console and choose **Remove from sidebar** to hide it; **New collection › Console** brings it back.

### Storage

**STORAGE** in the top bar shows how much space each console's games take, biggest first. Pick a console to see its games with their size, last played and playtime (sorted by size, name, last played or most played), tick them (or **Select all**), and **Remove from library** or **Delete files** (to the Recycle Bin) in one go.

To take a game out, right-click it and choose **Delete game**. Tick **Also delete the game's files** to send them to the Recycle Bin; otherwise the files stay and scans skip the game until you press **Bring them back** in Settings. **F11** switches full screen on and off.

### Recomps

Recomps (PC versions of console games rebuilt from the game's own code) installed with [Recomp Launcher](https://recomplauncher.com) work in Arcade on Windows and Linux. Arcade finds every recomp the launcher has installed, and any recomp folder with a `recomplauncher.json` in your game folder.
- A recomp of a game you have joins that game: *Mario Kart World* stays one game, and **Play** asks whether to use your emulator (Fritchii or Lichii for Switch 2) or the recomp. Arcade finds the game from the dump the recomp was built from, else the same IGDB game or name, on the console the recomp was made from.
- A recomp of a game you don't have is a game of its own, named after the original game, so it gets that game's info and art.
- The **Recomp** console lists every game that has a recomp. A recomp's playtime adds to the game's emulator playtime.
- The recomp starts through Recomp Launcher, which sets it up, keeps it updated and times it. Arcade shows the playtime the launcher records, and refreshes it when you close the game. Arcade finds the launcher where its installer puts it; if it's somewhere else (an AppImage on Linux), set its path under **Recomp Launcher** in Settings. Without the launcher, Arcade starts the recomp's own program when it can.
- Arcade only takes recomps out of its library. Uninstall them in Recomp Launcher, since their saves are kept in their folder.

## Playtime

- The library and the Stats page each have a Consoles menu to show or hide consoles; each remembers its own choice.
- The Stats page shows playtime by month, year or all time. Month and year views count the games launched from Arcade (any emulator), since emulator records have no dates; melonDS, xemu and Xenia keep no record, so only that time counts for them.
- Reads the playtime each emulator records itself: Azahar (3DS), Dolphin (GameCube, Wii), Cemu (Wii U), Eden, Fritchii and Lichii (Switch, Switch 2), PCSX2 (PS2, .iso discs), RPCS3 (PS3) and RetroArch (runtime logs). Games are matched by the title or disc ID in the ROM file, so games started directly in an emulator count too. Fritchii and Lichii start from a copy of Eden’s data, so when several emulators know a game, the largest playtime is used.
- Also times games launched through Arcade until the emulator closes, and shows the higher of the two totals. If you close Arcade while a game is running, it stays open in the background until the emulator closes, so that session is still saved.

Your library is saved on your PC, in `%APPDATA%\com.arcade.library`.

## Game info and art

Arcade can fetch covers, banners, screenshots and descriptions from [IGDB](https://www.igdb.com) with your own free Twitch developer keys. Add the Client ID and Client Secret in **Settings > Game info and art**, then press **Get game info**. Images are saved in the per-user application data folder (`media`), and the Client Secret is stored encrypted with Windows' own data protection. If a game is matched to the wrong entry, open it and use **Wrong game?** to pick the right one.

Wide banners for the game page come from [SteamGridDB](https://www.steamgriddb.com) with your own free API key (also entered in Settings). Use **Change banner** on a game page to pick another one; games without a banner show a blurred cover.

While it downloads, the box at the top right shows how far it is. Click it to see the time left and how many games were updated or failed. The pause button holds the download and the play button carries on. **Show failed games** (there and in Settings) lists the games that need a look, with a search and filters, so you can find them on IGDB or retry the downloads that failed. Games IGDB had no match for (or with no banner) are remembered and skipped next time, so new games don't wait behind them; tick **Also refetch games that already have info or had no match** to try them again.

## Version and DLC

A game page shows the game's version, and **Add-ons** opens its updates and DLC (click it again to close).

- **Switch and Switch 2:** update and DLC files in the console's folder (matched by title ID) show **Found** when Eden, Fritchii, Lichii or Ryujinx has them installed, and **Found in folder · Not installed** when it doesn't. Content in a `.rar`, `.zip` or `.7z` shows **Not extracted**. DLC whose file you deleted after installing isn't listed.
- **Wii U, 3DS, PS3, Xbox 360 and Wii:** Arcade reads what Cemu, Azahar, RPCS3, Xenia and Dolphin have installed.
- Other consoles show the version from the file name or the disc header. Arcade can't see inside xemu's virtual hard disk, so original Xbox games list no DLC.

## Launch screen

Pressing Play shows a short launch screen in the console's colours, with the game's box, "Booting GameCube · Starting in Dolphin" and a progress bar, then fades to black as the emulator's window opens. Click it or press **Esc** to skip it; the game still starts.

The console's real photo stands beside it, in front of a wall of its games; the GameCube turns, in pictures of a model measured from a real one. The photos are from Wikimedia Commons (`ui/consoles/CREDITS.md`).

## Inspect

**Inspect** on a game page (or clicking its cover, or pressing **I**) shows the game's case in 3D: drag to turn it, scroll to zoom, **F** to turn it over, **O** to open it, **D** to take out the disc or cartridge (**S** stops a disc spinning), and **M** to read the manual. No account or key is needed.

- Box scans (front, back, spine, disc or cartridge) come from [GameTDB](https://www.gametdb.com) for GameCube and Wii, picked by the disc ID in the game file, and from the [LaunchBox Games Database](https://gamesdb.launchbox-app.com) for everything else. The first lookup downloads LaunchBox's game list once (about 110 MB, refreshed every 60 days) and keeps a small index of it. Scans from your copy's region are preferred.
- Manuals come from the [Internet Archive](https://archive.org). Press **M**, pick an upload, and its pages download in the background while you read. Most Switch games came without a paper manual.
- Games without scans get a case drawn from their cover, screenshots and description.

## Big Picture

**BIG PICTURE** in the top bar, or the **PS** / **Xbox** button on a controller, shows your games as boxes on shelves, one shelf per console, for playing from the couch. The selected box slides off the shelf and turns to show its cover. Real spines come from the box scans above, which Big Picture downloads in the background for games that don't have them yet.

It opens with one console at a time: a list of logos, and the chosen console in front of a wall of its games. **A** / **Enter** opens its shelf, **B** / **Esc** comes back. **Settings › Big Picture** can make it open straight on the shelves instead.

On the home page, **Your consoles** has four looks (cards, cards with games, box sides, turning boxes), chosen in Settings or with the buttons beside the heading.

- **Shelves** (△ / Y, or **S**) chooses which consoles get a shelf, and whether Recently played is shown; □ / X (or **A**) unticks or ticks them all.
- Controller: d-pad or stick to move, **L1 / R1** (**LB / RB**) to change shelf, **✕** (**A**) to open the box in Inspect, **□** (**X**) to play, **○** (**B**) to leave. Inspect works with the controller too, and the button hints switch to your controller's buttons once you use it.
- Big Picture switches to full screen, and goes back to the window when you leave.
- Keyboard: arrows, **Enter** to open, **Space** to play, **Esc** to leave.
- Arcade reads PlayStation (DualShock 4, DualSense) and Xbox-style controllers itself, so they work even when the window can't see them, and the home button brings Arcade to the front. While a game Arcade started is running, the controller is left to the game.
- If the home button opens Steam or the Xbox Game Bar instead, turn that off in Steam's controller settings or in Windows Settings → Gaming → Xbox Game Bar.

## How it runs

Each game page shows how well the game runs, from the emulator projects' public compatibility data: Azahar's compatibility list for 3DS, the Dolphin wiki for GameCube and Wii (rating, known problems, latest test report) and the Cemu wiki for Wii U, [Lichii's community reports](https://lichii.zortos.me) for Switch 2, PCSX2's game database for PS2 (by the disc serial read from the ISO, or the name), RPCS3's compatibility list for PS3, xemu's compatibility reports for Xbox (by the title ID read from the disc image) and Xenia's compatibility tracker for Xbox 360. Results are saved and rechecked weekly. Eden (Switch) and melonDS (DS) have no public compatibility list, so those games only show your own rating.

Arcade never downloads game files. Game scanning and launching use files already on this PC.

## Building it yourself

Arcade is a [Tauri](https://tauri.app) app: the interface in `ui\` runs in Windows' built-in WebView2, and the Rust side is in `src-tauri\`. It needs [Rust](https://rustup.rs) with the Microsoft C++ Build Tools, and Node.js for the Tauri command-line tool. Open PowerShell in this folder and run:

```powershell
npm install
npm start
```

To build a Windows installer (written to `src-tauri\target\release\bundle\nsis\`):

```powershell
npm run dist
```

On Linux (Ubuntu 22.04 or newer) it needs Rust, Node.js and `sudo apt install libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev libudev-dev libssl-dev patchelf`; `npx tauri build --bundles appimage` writes the AppImage to `src-tauri/target/release/bundle/appimage/`.

To run the tests:

```powershell
cargo test --manifest-path src-tauri\Cargo.toml
```

## Releasing an update

```powershell
powershell -ExecutionPolicy Bypass -File scripts\release.ps1 -Version 1.0.1 -Notes "What changed" -Publish
```

This sets the version, builds a signed installer, and publishes a GitHub release with it and `latest.json`, which installed copies read to find the update. The notes are what **What's new** shows in Arcade: plain text where `## ` starts a heading and `- ` a bullet. It needs the signing key at `%USERPROFILE%\.tauri\arcade-updater.key` (keep a backup: without it, installed copies can never be updated again) and the GitHub CLI logged in (`gh auth login`). Leave out `-Publish` to only build the files into `release\`.

Publishing the release starts the **Linux AppImage** GitHub Action (`.github/workflows/linux.yml`), which builds the AppImage on GitHub, signs it and adds it and its `linux-x86_64` entry in `latest.json` to the same release, about 15 minutes later. Until then Linux copies simply see no update. It signs with the same key, kept as the repository secret `TAURI_SIGNING_PRIVATE_KEY`; set it once with:

```powershell
gh secret set TAURI_SIGNING_PRIVATE_KEY --repo wazerxo/arcade-library --body (Get-Content $env:USERPROFILE\.tauri\arcade-updater.key -Raw)
```

To build the AppImage for a release that's already out, run the Action by hand: Actions → Linux AppImage → Run workflow, with the tag (`v2.2.7`).
