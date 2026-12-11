# Moonweel Launcher

Official open-source desktop Minecraft launcher for **Moonweel Network** (https://moonweel.net/launcher/).  
Built with Electron, React, TypeScript, and Vite — supporting Fabric, Quilt, NeoForge, Forge, and Vanilla profiles on Windows 10/11 (x64).

---

## Features / Özellikler

- **Multi-Loader & Multi-Version Support:** Fabric, Quilt, NeoForge, Forge, and Vanilla management with automatic Java 21 detection/installation.
- **Dual Launch Mode:** Start straight into the standard Minecraft title screen (to join any server) or quick-connect to `moonweel.net`.
- **In-Game Quick Panel (`F9`):** Borderless-fullscreen companion panel powered by `MoonweelBridge` (`bridge-mod/`):
  - **Custom Sky Studio:** Animated 3-layer seamless HD cubemap sky packs verified by SHA-256.
  - **FPS & Graphics Tweaks:** Live Sodium / Sodium Extra / MoreCulling / EntityCulling / ImmediatelyFast presets without restarting.
  - **Music HUD & 3D Synced Lyrics:** Reads Windows SMTC playback metadata locally (`scripts/MoonweelMedia.cs`), renders a native `F11`-safe corner card and word-by-word 3D floating lyrics via `lrclib.net` with live sync offset adjustment (`±0.25s`).
  - **Content Browser:** Install mods, resource packs, and shaders from Modrinth.
- **Skin Manager:** Built-in interactive 3D skin viewer and curated skin catalog.
- **Verified In-App Updater:** Updates are checked against `https://moonweel.net/launcher/release.json` and SHA-256 verified before running the standalone NSIS helper (`scripts/MoonweelUpdater.cs`).

## Repository Structure

```text
electron/        Electron main process, preload bridge, Minecraft launcher, updater, lyrics & tweaks
src/             React + TypeScript + Tailwind renderer UI
scripts/         Build scripts + C# sources (MoonweelMedia.cs, MoonweelUpdater.cs)
bridge-mod/      Fabric client companion mod source (MoonweelBridgeMod.java, MoonweelNativeOverlay.java)
build/           NSIS installer hook (installer.nsh) and generated packaging icons
assets/          Source brand artwork
```

## Privacy & Security

- This launcher contains **no** malware, adware, telemetry trackers, or obfuscated runtime payloads.
- All user profiles, Minecraft game files, and configs stay locally inside `%APPDATA%\MoonweelLauncher`.
- Local media controls read active playback status exclusively via Windows Global System Media Transport Controls (SMTC); track title/artist queries for synced lyrics go only to `lrclib.net`.
- Build-time signing secrets (`electron/.signing-secret` / `electron/signingKey.ts`) are excluded from source control; community builds automatically compile using a non-privileged local placeholder value.
- See [SECURITY.md](SECURITY.md) for responsible disclosure instructions.

## Code Signing Policy

Official release binaries are built automatically from this public repository via GitHub Actions (`.github/workflows/build-windows.yml`).

- Free code signing policy placeholder: if enrolled in **SignPath Foundation**, official Windows binaries will be signed by SignPath.io using a certificate issued to SignPath Foundation, and this repository will only submit builds produced directly from automated CI workflows matching public commits.
- Maintainers with approval access are strictly limited to core **Moonweel Network** repository administrators.

## Building from Source (Windows x64)

### Prerequisites
- Node.js 20+ (LTS)
- Windows 10/11 with .NET Framework 4.x Developer/Runtime (`csc.exe`) & Windows 10/11 SDK (`Windows.winmd`) for helper binaries

### Steps

```powershell
npm ci
npm run build
npx electron-builder --win nsis --x64 --publish never
```

The NSIS installer will be output to `release/MoonweelLauncher-Setup-<version>.exe`.

## License

This project is licensed under the **GNU General Public License v3.0 or later (`GPL-3.0-or-later`)** — see [LICENSE](LICENSE) for full terms.

Minecraft is a trademark of Mojang Synergies AB. Moonweel Launcher is an independent community project and is not affiliated with or endorsed by Mojang or Microsoft.
