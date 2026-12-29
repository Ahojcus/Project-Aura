# Aura — functionality-only port

A modular Windows desktop overlay rebuilt from Project-Aura with the visual design
stripped out. Behaviour and system integration are kept; surfaces are plain
structural markup with a minimal reset stylesheet.

**Stack:** Tauri 2 (Rust shell, WebView2) + React 18 + TypeScript + Vite 5 + Zustand.

## Modules

| Window label | Entry | Functionality |
| --- | --- | --- |
| `settings` | `index.html` | Editor for every module; tray icon / `Ctrl+Shift+,` |
| `wallpaper` | `wallpaper.html` | Image, video and webpage wallpapers embedded behind desktop icons; library, per-display overrides, fit/scale/offset, playback rate, volume, audio duck, pause when an app is maximized/fullscreen or on battery, resume watchdog, live monitor hotplug |
| `clock` | `clock.html` | Digital / analog / minimal text, 12h/24h, timezone, date, seconds |
| `notch` | `notch.html` | Smart notch: run launcher, media session, CPU/RAM/network monitors, focus timer, Bluetooth battery, clipboard history, quick shortcuts; layout, placement, size, collapsed chips that deep-link into panels, keep-open while typing, fullscreen auto-hide |
| `todo` | `todo.html` | Tasks with categories, priorities, due dates, inline editing, all/open/done filters, search, sorting, clear-done; persisted locally |
| `statusbar` | `statusbar.html` | Edge status bar: CPU / RAM / network / battery / active-window / media / clock chips, top or bottom, height and inset, fullscreen auto-hide, hotplug-aware geometry |

Intentionally not carried over: the Alt+Space start launcher, animated notch
effects, glass/blur surfaces, shadows, gradients and decorative transitions.

## Requirements

At run time:

- Windows 10 version 1809 (build 17763) or newer
- Microsoft Edge WebView2 Runtime (the Tauri installer adds it; a direct
  `aura.exe` start checks it and offers to install it)

To build from source:

- Node.js `^18.0.0 || >=20.0.0` and npm 9 or newer (Vite 5 does not support Node 19)
- Rust 1.90 or newer with the MSVC toolchain (Tauri 2.12 requires it)

Newer versions of Windows, WebView2, Node.js, npm, Rust, Vite, TypeScript and
React are accepted. The checks compare against minimum versions only.

## Install and run

```powershell
# Checks Node.js, Rust, WebView2 and Windows, then installs what is missing.
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\setup.ps1

npm run tauri dev
```

You can also double-click `scripts\setup.cmd`, or run `npm run setup` when
Node.js is already installed. The setup warns about old tools and tries to fix
them with `winget` or `rustup` when possible.

The scripts `dev`, `build`, `check` and `tauri` run `check:deps` first. They
print a warning when a tool or a package is missing or old. Run
`npm run check:deps -- --strict` to make the check fail on warnings.

## Checks

```bash
npm run check   # TypeScript (tsc --noEmit)
npm run build   # Vite multi-page bundle -> dist/
cargo check     # inside src-tauri/
```

## Layout

- `src/modules/<name>/` — one component tree per module.
- `src/store/settings.ts` — central settings store, persisted in localStorage and
  broadcast to all windows via the `aura:settings` event.
- `src/store/todo.ts` — task store, persisted locally.
- `src/lib/bridge.ts` — typed Tauri command bridge with browser fallbacks.
- `src-tauri/src/` — native work only: SMTC media polling, sysinfo polling,
  clipboard/Bluetooth history, Start-Menu scanning, WorkerW wallpaper embedding
  and window geometry.
