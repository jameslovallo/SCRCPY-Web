import { useState } from "react";
import { ChevronRight, Download, LayoutGrid, Plus, Smartphone, Usb, Wifi } from "lucide-react";
import {
  isConnectionReady,
  pickPreferredConnection,
  type DeviceConnectionTarget,
  type DeviceGroup,
} from "../lib/adbSession";
import { DeviceAppsPanel } from "./DeviceAppsPanel";

export type ConnectionMode = "webusb" | "server";

interface DeviceListProps {
  mode: ConnectionMode;
  devices: readonly DeviceGroup[];
  isWebUsbSupported: boolean;
  isWebCodecsSupported: boolean;
  isPairing: boolean;
  bridgeStatus: "disconnected" | "connecting" | "connected";
  errorMessage: string | null;
  onModeChange: (mode: ConnectionMode) => void;
  onPairDevice: () => void;
  onSelectDevice: (target: DeviceConnectionTarget) => void;
}

const TRAY_DOWNLOAD_URL =
  "https://github.com/jameslovallo/SCRCPY-Web/releases/latest/download/ScrcpyAdbBridge.exe";
const TRAY_RELEASES_URL =
  "https://github.com/jameslovallo/SCRCPY-Web/releases";
const TRAY_SOURCE_URL =
  "https://github.com/jameslovallo/SCRCPY-Web/tree/main/bridge-tray";

export function DeviceList({
  mode,
  devices,
  isWebUsbSupported,
  isWebCodecsSupported,
  isPairing,
  bridgeStatus,
  errorMessage,
  onModeChange,
  onPairDevice,
  onSelectDevice,
}: DeviceListProps) {
  const showWebUsbWarning = mode === "webusb" && !isWebUsbSupported;
  const showWebCodecsWarning = !isWebCodecsSupported;
  const [expandedApps, setExpandedApps] = useState<Set<string>>(() => new Set());

  const toggleApps = (deviceId: string) => {
    setExpandedApps((prev) => {
      const next = new Set(prev);
      if (next.has(deviceId)) {
        next.delete(deviceId);
      } else {
        next.add(deviceId);
      }
      return next;
    });
  };

  return (
    <div className="min-h-screen bg-[#0B0F17] text-slate-100 flex flex-col">
      <header className="h-14 border-b border-slate-800/90 px-6 flex items-center justify-between gap-8 shrink-0">
        <span className="text-base font-semibold tracking-tight text-slate-100 whitespace-nowrap shrink-0">
          Scrcpy Web
        </span>

        <div
          role="tablist"
          aria-label="Connection mode"
          className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#131A26] border border-slate-800 shrink-0"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mode === "server"}
            onClick={() => onModeChange("server")}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              mode === "server"
                ? "bg-slate-800 text-slate-100"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            Local ADB Bridge
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "webusb"}
            onClick={() => onModeChange("webusb")}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              mode === "webusb"
                ? "bg-slate-800 text-slate-100"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            WebUSB
          </button>
        </div>
      </header>

      <main className="flex-1 w-full max-w-[808px] mx-auto px-6 py-12 flex flex-col">
        <div className="mb-8 flex items-center justify-between gap-4">
          <h1 className="text-2xl font-semibold tracking-tight text-slate-100">
            Connected Devices
          </h1>

          {mode === "webusb" && (
            <button
              type="button"
              onClick={onPairDevice}
              disabled={!isWebUsbSupported || isPairing}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-40 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            >
              <Plus className="w-4 h-4" />
              <span>{isPairing ? "Waiting..." : "Pair USB Device"}</span>
            </button>
          )}
        </div>

        {(showWebUsbWarning || showWebCodecsWarning) && (
          <div className="mb-6 rounded-lg border border-red-900/70 bg-red-950/40 px-4 py-3 text-sm text-red-200">
            {showWebUsbWarning && (
              <p>
                WebUSB is unavailable in this browser (including Firefox). Switch to{" "}
                <button
                  type="button"
                  onClick={() => onModeChange("server")}
                  className="underline font-medium hover:text-white"
                >
                  Local ADB Bridge
                </button>{" "}
                to connect through system <span className="font-mono">adb</span>.
              </p>
            )}
            {showWebCodecsWarning && (
              <p className={showWebUsbWarning ? "mt-1" : ""}>
                WebCodecs VideoDecoder is unavailable in this browser.
              </p>
            )}
          </div>
        )}

        {errorMessage && (
          <div className="mb-6 rounded-lg border border-amber-800/70 bg-amber-950/30 px-4 py-3 text-sm text-amber-200">
            {errorMessage}
          </div>
        )}

        {devices.length > 0 ? (
          <div className="border border-slate-700/70 rounded-2xl bg-gradient-to-b from-[#161F2E] to-[#121926] ring-1 ring-white/[0.04] shadow-xl shadow-black/40 divide-y divide-slate-800/80 overflow-hidden">
            {devices.map((device) => {
              const connections = device.connections;
              const singleConnection = connections.length === 1 ? connections[0] : null;
              const preferredConnection = pickPreferredConnection(connections);
              const hasUnauthorized = connections.some(
                (connection) =>
                  connection.kind === "server" && connection.state === "unauthorized",
              );
              const isWireless = connections.some(
                (connection) => connection.transportLabel === "Wi-Fi",
              );
              const appsOpen = expandedApps.has(device.id);
              const appsPanelId = `device-apps-${device.id}`;

              return (
                <div key={device.id}>
                  <div className="flex items-center gap-2 px-5 py-4 transition-colors hover:bg-slate-800/45">
                    <button
                      type="button"
                      onClick={() => {
                        if (preferredConnection) {
                          onSelectDevice(preferredConnection);
                        }
                      }}
                      disabled={!isWebCodecsSupported || !preferredConnection}
                      className="group flex min-w-0 flex-1 items-center justify-between gap-4 rounded-lg text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:opacity-55 disabled:cursor-not-allowed"
                    >
                      <div className="flex items-center gap-4 min-w-0">
                        <div className="w-10 h-10 rounded-lg border border-slate-700/70 bg-slate-900/80 flex items-center justify-center shrink-0 text-slate-300">
                          <Smartphone className="w-5 h-5" />
                        </div>
                        <span className="flex items-center gap-1.5 min-w-0">
                          <span className="text-sm font-medium text-slate-100 truncate">
                            {device.name || "Android Device"}
                          </span>
                          {isWireless && (
                            <Wifi
                              className="w-3.5 h-3.5 shrink-0 text-slate-400"
                              aria-label="Wi-Fi"
                            />
                          )}
                        </span>
                      </div>

                      {preferredConnection ? (
                        <span className="inline-flex items-center gap-1 text-sm font-medium leading-none text-blue-400 group-hover:text-blue-300 whitespace-nowrap shrink-0">
                          <span>Connect</span>
                          <ChevronRight className="w-4 h-4 shrink-0 translate-y-px" />
                        </span>
                      ) : (
                        <span className="text-xs text-slate-400 whitespace-nowrap shrink-0">
                          {hasUnauthorized ? "Approve on device" : "Unavailable"}
                        </span>
                      )}
                    </button>

                    {!singleConnection && (
                      <div className="flex shrink-0 items-center gap-2">
                        {connections.map((connection) => {
                          const connectionReady = isConnectionReady(connection);
                          const isPreferred = connection.id === preferredConnection?.id;
                          const label = connection.transportLabel;
                          const detail = connectionReady
                            ? `Connect ${label === "USB" ? "with" : "over"} ${label}`
                            : connection.kind === "server" &&
                                connection.state === "unauthorized"
                              ? `${label}: approve on device`
                              : `${label}: unavailable`;
                          return (
                            <button
                              key={connection.id}
                              type="button"
                              onClick={() => onSelectDevice(connection)}
                              disabled={!isWebCodecsSupported || !connectionReady}
                              title={detail}
                              aria-label={detail}
                              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:cursor-not-allowed disabled:opacity-40 ${
                                isPreferred
                                  ? "border-blue-500/60 bg-blue-500/15 text-blue-200 hover:bg-blue-500/25"
                                  : "border-slate-700/70 bg-slate-900/60 text-slate-200 hover:border-blue-500/60 hover:bg-blue-500/15 hover:text-blue-200"
                              }`}
                            >
                              {connection.transportLabel === "USB" ? (
                                <Usb className="h-3.5 w-3.5 shrink-0" />
                              ) : (
                                <Wifi className="h-3.5 w-3.5 shrink-0" />
                              )}
                              <span>{label}</span>
                            </button>
                          );
                        })}
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={() => toggleApps(device.id)}
                      disabled={!preferredConnection}
                      aria-label={appsOpen ? "Hide installed apps" : "Show installed apps"}
                      aria-expanded={appsOpen}
                      aria-controls={appsPanelId}
                      title={appsOpen ? "Hide installed apps" : "Show installed apps"}
                      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:cursor-not-allowed disabled:opacity-40 ${
                        appsOpen
                          ? "border-blue-500/60 bg-blue-500/15 text-blue-300"
                          : "border-slate-700/70 bg-slate-900/60 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
                      }`}
                    >
                      <LayoutGrid className="h-4 w-4" />
                    </button>
                  </div>

                  {appsOpen && (
                    <div
                      id={appsPanelId}
                      className="border-t border-slate-800/80 bg-[#0E1420] px-5 py-4"
                    >
                      <DeviceAppsPanel target={preferredConnection ?? connections[0]} />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ) : mode === "webusb" ? (
          <div className="border border-slate-800 rounded-xl bg-[#131A26] px-6 py-12 text-center">
            <div className="mx-auto w-11 h-11 rounded-lg border border-slate-700/70 bg-slate-900/80 flex items-center justify-center text-slate-400 mb-4">
              <Usb className="w-5 h-5" />
            </div>
            <h2 className="text-base font-medium text-slate-100">
              No USB devices connected
            </h2>
            <p className="mt-1.5 text-sm text-slate-400 max-w-md mx-auto">
              Enable USB Debugging on your Android device, plug it in via USB, and click Pair USB
              Device to authorize access.
            </p>
            <div className="mt-6">
              <button
                type="button"
                onClick={onPairDevice}
                disabled={!isWebUsbSupported || isPairing}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-40 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                <span>Pair USB Device</span>
              </button>
            </div>
            <p className="mt-5 text-xs text-slate-500">
              If desktop <span className="font-mono text-slate-400">adb</span> is running, either
              run <span className="font-mono text-slate-400">adb kill-server</span> or switch to{" "}
              <button
                type="button"
                onClick={() => onModeChange("server")}
                className="underline text-slate-300 hover:text-white"
              >
                Local ADB Bridge
              </button>{" "}
              to share it with no conflict.
            </p>
          </div>
        ) : (
          <div className="border border-slate-800 rounded-xl bg-[#131A26] px-6 py-10 text-center">
            <div className="mx-auto w-11 h-11 rounded-lg border border-slate-700/70 bg-slate-900/80 flex items-center justify-center text-slate-400 mb-4">
              <Wifi className="w-5 h-5" />
            </div>
            <h2 className="text-base font-medium text-slate-100">
              {bridgeStatus === "connected"
                ? "Waiting for ADB devices"
                : "Start the local ADB bridge"}
            </h2>
            <p className="mt-1.5 text-sm text-slate-400 max-w-md mx-auto">
              {bridgeStatus === "connected"
                ? "Connected to system adb. Plug in a USB device or run adb connect <ip>:<port> and it will appear here automatically."
                : "Start the Windows tray utility to expose system adb (127.0.0.1:5037) to Firefox, Safari, or Chromium with zero USB conflicts."}
            </p>

            {bridgeStatus !== "connected" && (
              <div className="mt-6 max-w-sm mx-auto">
                <a
                  href={TRAY_DOWNLOAD_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium rounded-lg bg-slate-800 text-slate-100 border border-slate-700 hover:bg-slate-700/80 transition-colors whitespace-nowrap"
                >
                  <Download className="w-4 h-4" />
                  <span>Get Windows Tray Utility (.exe)</span>
                </a>
                <div className="mt-2.5 flex items-center justify-center gap-2 text-xs text-slate-400">
                  <a
                    href={TRAY_RELEASES_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="hover:text-slate-200 underline-offset-2 hover:underline"
                  >
                    Releases
                  </a>
                  <span aria-hidden="true">·</span>
                  <a
                    href={TRAY_SOURCE_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="hover:text-slate-200 underline-offset-2 hover:underline"
                  >
                    Source &amp; build.bat
                  </a>
                </div>
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
