# Scrcpy ADB Bridge (Portable Windows System Tray)

A tiny, zero-dependency Windows system-tray utility that exposes your local system `adb` server (`127.0.0.1:5037`) as a loopback WebSocket (`ws://127.0.0.1:8037`) so **Firefox**, **Safari**, **Chrome**, and **Edge** can stream Android virtual displays without USB conflicts.

## Download / Build `ScrcpyAdbBridge.exe`

- **GitHub Actions (recommended):** Push to `main` (or trigger **Actions → Build Windows Tray Bridge → Run workflow**) and download the **`ScrcpyAdbBridge-windows`** artifact containing the portable `ScrcpyAdbBridge.exe`. Tagging a release (`v*`) also attaches the `.exe` to the GitHub Release.
- **Build locally on Windows:** Run `bridge-tray\build.bat`. It uses the built-in .NET Framework 4 compiler (`csc.exe`) with no installs required.

## System Tray Features

- Runs silently in the background (no console window) and prevents duplicate instances on the same port
- Right-click menu to **Open Scrcpy Web**, **Copy Bridge URL**, **Start System ADB**, **Restart Bridge**, toggle **Start with Windows**, or **Exit**
- Shows active WebSocket client count in the menu and tooltip

## Optional Command-Line Flags

```text
ScrcpyAdbBridge.exe --port=8037 --adb-host=127.0.0.1 --adb-port=5037 --url=https://jameslovallo.github.io/SCRCPY-Web/
```
