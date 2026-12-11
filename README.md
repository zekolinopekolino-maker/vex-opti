# VEX OPTI

A Windows desktop optimization suite built with Electron, React, TypeScript and Vite.

VEX OPTI exposes the real Windows operation behind every action: registry values, service states, power plans, AppX packages, snapshots and undo records. There are no synthetic benchmark scores. When a hardware sensor or PresentMon is unavailable, the UI says so instead of inventing a value.

## Requirements

- Windows 10/11 (x64)
- Node.js 22+
- PowerShell 5.1 (Windows PowerShell)
- Administrator rights for system-level changes

## Run locally

```powershell
npm install
npm run dev
```

`npm install` runs `electron-builder install-app-deps` so `better-sqlite3` is rebuilt for the bundled Electron version.

## Build

```powershell
npm run typecheck
npm run build
npm run dist
```

- `npm run build` typechecks and produces `out/main`, `out/preload` and `out/renderer`.
- `npm run dist` produces an NSIS installer under `release/`.
- The app icon lives at `build/icon.ico` and can be regenerated with `node scripts/generate-icon.cjs`.

## Project layout

```text
src/
  main/
    index.ts            App lifecycle, window, single-instance lock, tray, mode recovery
    ipc.ts              Validated typed IPC handlers
    db.ts               SQLite schema, logs, settings, snapshots, profiles
    powershell/         Allowlisted PowerShell runner with timeout and output limits
    services/           Telemetry, snapshots, optimizations, cleanup, debloat,
                        additional tweaks, extreme/focus/game modes, games,
                        resources, benchmark, license, settings, updater, tray
  preload/
    index.ts            contextBridge surface (contextIsolation, no Node in renderer)
  renderer/
    src/
      App.tsx           Shell, routing, shortcuts, license gates
      components/       Titlebar, sidebar, charts, dialogs, toasts, palette
      pages/            Home, Backup, Optimizations, Cleanup, Games, Additional,
                        Extreme Mode, Focus Mode, Game Mode, Resources, Account, Settings
      store/            Zustand app, telemetry and toast stores
      styles/           Tokenized dark theme
  shared/
    types.ts            Shared API/data model
    api.ts              Typed renderer API contract
build/
  icon.ico, icon.png
scripts/
  generate-icon.cjs     Deterministic icon generator
  capture-ui.cjs        Dev-only CDP screenshot helper
```

## Safety model

- Every reversible optimization writes an undo record containing the previous registry or service value.
- Extreme Mode requires a full safety snapshot before it unlocks and a typed `EXTREME` confirmation before applying changes.
- Restores require `RESTORE`, debloat requires `DEBLOAT`, full revert requires `REVERT`, cleanup requires `CLEAN`, and license deactivation requires `DEACTIVATE`.
- Snapshots live under `%APPDATA%\VEX OPTI\storage\snapshots` by default and can be changed in Settings.
- The renderer runs with `contextIsolation: true`, `nodeIntegration: false` and a sandboxed preload. IPC payloads are validated and the sender is checked against the app window.

## Telemetry and PresentMon

CPU and memory are sampled from Windows once per second. Auxiliary GPU, disk, network, temperature and clock probes refresh every four seconds. Missing sensors are reported as unavailable.

Frame-time capture uses Intel PresentMon. Install PresentMon separately, then choose its executable from Resources. If PresentMon is not present, capture is disabled with an explicit message; no frame data is fabricated.

## Licensing

The local license service keeps a device-bound key and a seven-day offline cache. This development build auto-provisions a Premium key on first launch so the gated pages can be exercised. Replace the activation backend and remove the auto-provision path before distributing paid builds.

## Updates and signing

`electron-updater` uses the generic feed in `electron-builder.config.cjs`. Replace `https://updates.vexopti.app/win` with the production release endpoint. The updater verifies publisher signatures and keeps the previous packaged build for rollback.

For a signed installer, provide a code-signing certificate through electron-builder:

```powershell
$env:CSC_LINK = "C:\path\to\certificate.pfx"
$env:CSC_KEY_PASSWORD = "..."
npm run dist
```

Without these variables electron-builder creates an unsigned development installer. Signing must be configured before publishing updates.

## Keyboard

- `Ctrl+K` command palette
- `Ctrl+1..9` primary navigation
- `Esc` closes the palette or the top dialog
