import { useState } from "react";
import { Check, ChevronRight, Copy, Plus, Smartphone, Usb, Wifi } from "lucide-react";
import type { ConnectedDeviceTarget } from "../lib/adbSession";

export type ConnectionMode = "webusb" | "server";

interface DeviceListProps {
  mode: ConnectionMode;
  devices: readonly ConnectedDeviceTarget[];
  isWebUsbSupported: boolean;
  isWebCodecsSupported: boolean;
  isPairing: boolean;
  bridgeUrl: string;
  bridgeStatus: "disconnected" | "connecting" | "connected";
  errorMessage: string | null;
  onModeChange: (mode: ConnectionMode) => void;
  onBridgeUrlChange: (url: string) => void;
  onConnectBridge: () => void;
  onDisconnectBridge: () => void;
  onPairDevice: () => void;
  onSelectDevice: (target: ConnectedDeviceTarget) => void;
}

const NODE_BRIDGE_CMD = "node scripts/adb-ws-bridge.mjs";
const WEBSOCKIFY_CMD = "websockify 8037 127.0.0.1:5037";

function CopyCommandRow({ label, command }: { label: string; command: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    void navigator.clipboard?.writeText(command).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    });
  };

  return (
    <div className="flex items-center justify-between gap-3 rounded-lg border border-slate-800 bg-[#0B0F17] px-3 py-2 text-left">
      <div className="min-w-0">
        <div className="text-[11px] text-slate-500">{label}</div>
        <code className="block text-xs font-mono text-slate-200 truncate">{command}</code>
      </div>
      <button
        type="button"
        onClick={handleCopy}
        title="Copy command"
        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md text-slate-300 hover:text-white hover:bg-slate-800 transition-colors shrink-0"
      >
        {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
        <span>{copied ? "Copied" : "Copy"}</span>
      </button>
    </div>
  );
}

export function DeviceList({
  mode,
  devices,
  isWebUsbSupported,
  isWebCodecsSupported,
  isPairing,
  bridgeUrl,
  bridgeStatus,
  errorMessage,
  onModeChange,
  onBridgeUrlChange,
  onConnectBridge,
  onDisconnectBridge,
  onPairDevice,
  onSelectDevice,
}: DeviceListProps) {
  const showWebUsbWarning = mode === "webusb" && !isWebUsbSupported;
  const showWebCodecsWarning = !isWebCodecsSupported;

  return (
    <div className="min-h-screen bg-[#0B0F17] text-slate-100 flex flex-col">
      <header className="h-14 border-b border-slate-800/90 px-6 flex items-center justify-between gap-8 shrink-0">
        <span className="text-base font-semibold tracking-tight text-slate-100 whitespace-nowrap shrink-0">
          Scrcpy Web
        </span>

        {mode === "webusb" ? (
          <button
            type="button"
            onClick={onPairDevice}
            disabled={!isWebUsbSupported || isPairing}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-40 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
          >
            <Plus className="w-4 h-4" />
            <span>{isPairing ? "Waiting..." : "Pair USB Device"}</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={bridgeStatus === "connected" ? onDisconnectBridge : onConnectBridge}
            disabled={bridgeStatus === "connecting"}
            className={`inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:opacity-50 disabled:cursor-not-allowed ${
              bridgeStatus === "connected"
                ? "border border-slate-700 text-slate-200 hover:bg-slate-800"
                : "bg-blue-600 text-white hover:bg-blue-500"
            }`}
          >
            <span>
              {bridgeStatus === "connecting"
                ? "Connecting..."
                : bridgeStatus === "connected"
                  ? "Disconnect Bridge"
                  : "Connect Bridge"}
            </span>
          </button>
        )}
      </header>

      <main className="flex-1 w-full max-w-3xl mx-auto px-6 py-12 flex flex-col">
        <div className="mb-8 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-slate-100">
              Connected Devices
            </h1>
            <p className="mt-1.5 text-sm text-slate-400">
              Select an Android device to launch a resizable virtual display session.
            </p>
          </div>

          <div
            role="tablist"
            aria-label="Connection mode"
            className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#131A26] border border-slate-800 self-start sm:self-auto shrink-0"
          >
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
          </div>
        </div>

        {mode === "server" && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (bridgeStatus === "connected") {
                onDisconnectBridge();
              } else {
                onConnectBridge();
              }
            }}
            className="mb-6 flex flex-col sm:flex-row gap-3"
          >
            <input
              type="text"
              value={bridgeUrl}
              onChange={(e) => onBridgeUrlChange(e.target.value)}
              disabled={bridgeStatus === "connected" || bridgeStatus === "connecting"}
              placeholder="ws://127.0.0.1:8037"
              aria-label="Local ADB bridge WebSocket URL"
              className="flex-1 rounded-lg border border-slate-800 bg-[#131A26] px-3.5 py-2.5 text-sm font-mono text-slate-100 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/70 disabled:opacity-60"
            />
            <button
              type="submit"
              disabled={bridgeStatus === "connecting"}
              className={`px-4 py-2.5 text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 ${
                bridgeStatus === "connected"
                  ? "border border-slate-700 text-slate-200 hover:bg-slate-800"
                  : "bg-blue-600 text-white hover:bg-blue-500"
              }`}
            >
              {bridgeStatus === "connecting"
                ? "Connecting..."
                : bridgeStatus === "connected"
                  ? "Disconnect"
                  : "Connect"}
            </button>
          </form>
        )}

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
          <div className="border border-slate-800 rounded-xl bg-[#131A26] divide-y divide-slate-800/80 overflow-hidden">
            {devices.map((target) => {
              const ready = target.kind === "webusb" || target.state === "device";
              const stateLabel =
                target.kind === "server" && target.state !== "device"
                  ? target.state === "unauthorized"
                    ? "Unauthorized"
                    : "Offline"
                  : null;

              return (
                <button
                  key={target.id}
                  type="button"
                  onClick={() => onSelectDevice(target)}
                  disabled={!isWebCodecsSupported || !ready}
                  className="w-full px-5 py-4 flex items-center justify-between gap-4 text-left hover:bg-slate-800/50 transition-colors focus-visible:outline-none focus-visible:bg-slate-800/60 disabled:opacity-55 disabled:cursor-not-allowed group"
                >
                  <div className="flex items-center gap-4 min-w-0">
                    <div className="w-10 h-10 rounded-lg border border-slate-700/70 bg-slate-900/80 flex items-center justify-center shrink-0 text-slate-300">
                      <Smartphone className="w-5 h-5" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-slate-100 truncate">
                        {target.name || "Android Device"}
                      </div>
                      <div className="mt-0.5 flex items-center gap-2 text-xs text-slate-400">
                        <span className="font-mono truncate">{target.serial}</span>
                        <span aria-hidden="true">·</span>
                        <span>{target.transportLabel}</span>
                        {stateLabel && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-amber-300">{stateLabel}</span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>

                  {ready ? (
                    <span className="inline-flex items-center gap-1.5 text-sm font-medium text-blue-400 group-hover:text-blue-300 whitespace-nowrap shrink-0">
                      <span>Connect</span>
                      <ChevronRight className="w-4 h-4" />
                    </span>
                  ) : (
                    <span className="text-xs text-slate-400 whitespace-nowrap shrink-0">
                      {target.kind === "server" && target.state === "unauthorized"
                        ? "Approve on device"
                        : "Unavailable"}
                    </span>
                  )}
                </button>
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
                : "Run either command locally to expose system adb (127.0.0.1:5037) to Firefox, Safari, or Chromium with zero USB conflicts."}
            </p>

            {bridgeStatus !== "connected" && (
              <div className="mt-6 max-w-md mx-auto space-y-2.5">
                <CopyCommandRow label="Included zero-dependency script" command={NODE_BRIDGE_CMD} />
                <CopyCommandRow label="Alternative with websockify" command={WEBSOCKIFY_CMD} />
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
