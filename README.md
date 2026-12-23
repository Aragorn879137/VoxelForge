# VoxelForge

Standalone, offline-first native Windows 10/11 3D voxel sandbox game built with **TypeScript + Vite + Three.js** (`/game`) hosted inside a lightweight **.NET 8 WinForms + Microsoft Edge WebView2** native launcher (`/launcher`).

## Quick Install (Windows 10/11 — No Admin Required)

```powershell
powershell -ExecutionPolicy Bypass -File .\install.ps1
```

### Prerequisites
- **Node.js 18+ & npm**
- **.NET 8 SDK**
- **Microsoft Edge WebView2 Runtime** (preinstalled on Windows 11 and most Windows 10 systems)

### Uninstall

```powershell
powershell -ExecutionPolicy Bypass -File .\uninstall.ps1
```

## Project Structure

- `/game` — TypeScript + Vite + Three.js voxel engine (`src/voxel`, `src/workers`, `src/world`, `src/player`, `src/inventory`, `src/entities`, `src/audio`, `src/ui`, `src/save`) bundled offline into `/game/dist`.
- `/launcher` — C# (.NET 8) WinForms + WebView2 host (`VoxelForge.exe`) with Per-Monitor V2 DPI (`app.manifest`), Borderless Fullscreen (`F11` / `Alt+Enter`), offline virtual host (`voxelforge.local`), and gzip-compressed world persistence in `%AppData%\VoxelForge\worlds\`.
- `/install.ps1` & `/uninstall.ps1` — Non-admin user-local Windows installer (`%LOCALAPPDATA%\Programs\VoxelForge`) with Desktop and Start Menu shortcuts.

## Controls

| Key / Input | Action |
| --- | --- |
| `W A S D` | Move |
| `Mouse` | Look around (Pointer Lock) |
| `Space` | Jump / Swim up / Double-tap in Creative to Fly |
| `Ctrl` | Sprint |
| `Shift` | Crouch / Sneak (with ledge-safety) / Descend while flying |
| `Left-Click` (hold) | Mine blocks / Attack mobs |
| `Right-Click` | Place block / Open Crafting Table or Furnace / Eat food |
| `1–9` / Scroll Wheel | Select hotbar slot |
| `Q` | Drop held item |
| `E` | Open Inventory (with 2×2 crafting, Recipe Book, & Creative Catalog) |
| `T` or `/` | Open chat & commands (`/locate village`, `/tp village`, `/gamemode`, `/time`, `/tp`, `/give`, `/seed`) |
| `F3` | Toggle debug overlay (FPS, XYZ, Chunk, Biome, Shaders, Nearest Village) |
| `F4` | Toggle Shaders video mode (sun lighting, animated water reflections, 3D clouds) |
| `F11` or `Alt+Enter` | Toggle Borderless Fullscreen |
| `Esc` | Pause menu |
