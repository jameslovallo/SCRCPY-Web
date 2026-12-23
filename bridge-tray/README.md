# Scrcpy ADB Bridge (Portable Windows System Tray)

A tiny, zero-dependency Windows system-tray utility that exposes your local system `adb` server (`127.0.0.1:5037`) as a loopback WebSocket (`ws://127.0.0.1:8037`) so **Firefox**, **Safari**, **Chrome**, and **Edge** can stream Android virtual displays without USB conflicts.

## Download / Build `ScrcpyAdbBridge.exe`

- **Latest release (direct download):** [`ScrcpyAdbBridge.exe`](https://github.com/jameslovallo/SCRCPY-Web/releases/latest/download/ScrcpyAdbBridge.exe) — automatically built and updated by the **Build Windows Tray Bridge** GitHub Actions workflow on every push to `main` (and on `v*` tags).
- **Build locally on Windows:** Run `bridge-tray\build.bat`. It uses the built-in .NET Framework 4 compiler (`csc.exe`) with no installs required.

## System Tray Features

- Runs silently in the background with an `asInvoker` manifest (no admin rights, no console window) and prevents duplicate instances on the same port
- Automatically starts your local system `adb` server silently (`adb start-server`) on launch and on incoming browser connections if it is not already running
- Right-click menu to **Open Scrcpy Web**, **Copy Bridge URL**, **Start System ADB**, **Restart Bridge**, toggle **Start with Windows** (adds/removes a standard shortcut in your Startup folder, no Registry edits), or **Exit**
- Shows active WebSocket client count in the menu and tooltip
- Each release includes `ScrcpyAdbBridge.exe.sha256` for integrity verification

## Optional Command-Line Flags

```text
ScrcpyAdbBridge.exe --port=8037 --adb-host=127.0.0.1 --adb-port=5037 --url=https://jameslovallo.github.io/SCRCPY-Web/
```
