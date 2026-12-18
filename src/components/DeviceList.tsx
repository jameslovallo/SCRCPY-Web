import { AdbDaemonWebUsbDevice } from "@yume-chan/adb-daemon-webusb";
import { ChevronRight, Plus, Smartphone, Usb } from "lucide-react";

interface DeviceListProps {
  devices: readonly AdbDaemonWebUsbDevice[];
  isWebUsbSupported: boolean;
  isWebCodecsSupported: boolean;
  isPairing: boolean;
  pairError: string | null;
  onPairDevice: () => void;
  onSelectDevice: (device: AdbDaemonWebUsbDevice) => void;
}

export function DeviceList({
  devices,
  isWebUsbSupported,
  isWebCodecsSupported,
  isPairing,
  pairError,
  onPairDevice,
  onSelectDevice,
}: DeviceListProps) {
  const unsupported = !isWebUsbSupported || !isWebCodecsSupported;

  return (
    <div className="min-h-screen bg-[#0B0F17] text-slate-100 flex flex-col">
      <header className="h-14 border-b border-slate-800/90 px-6 flex items-center justify-between gap-8 shrink-0">
        <span className="text-base font-semibold tracking-tight text-slate-100 whitespace-nowrap shrink-0">
          Scrcpy Web
        </span>

        <button
          type="button"
          onClick={onPairDevice}
          disabled={!isWebUsbSupported || isPairing}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-40 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
        >
          <Plus className="w-4 h-4" />
          <span>{isPairing ? "Waiting..." : "Pair USB Device"}</span>
        </button>
      </header>

      <main className="flex-1 w-full max-w-3xl mx-auto px-6 py-12 flex flex-col">
        <div className="mb-8">
          <h1 className="text-2xl font-semibold tracking-tight text-slate-100">
            Connected Devices
          </h1>
          <p className="mt-1.5 text-sm text-slate-400">
            Select an Android device to launch a resizable virtual display session.
          </p>
        </div>

        {unsupported && (
          <div className="mb-6 rounded-lg border border-red-900/70 bg-red-950/40 px-4 py-3 text-sm text-red-200">
            {!isWebUsbSupported && (
              <p>
                WebUSB is unavailable in this browser. Open this app in Chrome or Edge over HTTPS
                (or localhost).
              </p>
            )}
            {!isWebCodecsSupported && (
              <p className={!isWebUsbSupported ? "mt-1" : ""}>
                WebCodecs VideoDecoder is unavailable in this browser.
              </p>
            )}
          </div>
        )}

        {pairError && (
          <div className="mb-6 rounded-lg border border-amber-800/70 bg-amber-950/30 px-4 py-3 text-sm text-amber-200">
            {pairError}
          </div>
        )}

        {devices.length > 0 ? (
          <div className="border border-slate-800 rounded-xl bg-[#131A26] divide-y divide-slate-800/80 overflow-hidden">
            {devices.map((device) => (
              <button
                key={device.serial}
                type="button"
                onClick={() => onSelectDevice(device)}
                disabled={!isWebCodecsSupported}
                className="w-full px-5 py-4 flex items-center justify-between gap-4 text-left hover:bg-slate-800/50 transition-colors focus-visible:outline-none focus-visible:bg-slate-800/60 disabled:opacity-50 disabled:cursor-not-allowed group"
              >
                <div className="flex items-center gap-4 min-w-0">
                  <div className="w-10 h-10 rounded-lg border border-slate-700/70 bg-slate-900/80 flex items-center justify-center shrink-0 text-slate-300">
                    <Smartphone className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-slate-100 truncate">
                      {device.name || "Android Device"}
                    </div>
                    <div className="mt-0.5 flex items-center gap-2 text-xs text-slate-400">
                      <span className="font-mono truncate">{device.serial}</span>
                      <span aria-hidden="true">·</span>
                      <span>USB</span>
                    </div>
                  </div>
                </div>

                <span className="inline-flex items-center gap-1.5 text-sm font-medium text-blue-400 group-hover:text-blue-300 whitespace-nowrap shrink-0">
                  <span>Connect</span>
                  <ChevronRight className="w-4 h-4" />
                </span>
              </button>
            ))}
          </div>
        ) : (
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
              If desktop <span className="font-mono text-slate-400">adb</span> is running, run{" "}
              <span className="font-mono text-slate-400">adb kill-server</span> first so the
              browser can claim the USB interface.
            </p>
          </div>
        )}
      </main>
    </div>
  );
}
