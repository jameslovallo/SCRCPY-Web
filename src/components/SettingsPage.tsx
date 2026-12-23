import { useEffect, useState, type FormEvent } from "react";
import {
  AlertCircle,
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronRight,
  Download,
  Globe,
  Monitor,
  Plus,
  QrCode,
  RotateCw,
  Usb,
} from "lucide-react";
import {
  DEFAULT_ADB_BRIDGE_URL,
  formatBridgeHost,
  isRemoteBridgeUrl,
  normalizeBridgeUrl,
} from "../lib/wsAdbConnector";
import type { ConnectionMode } from "./DeviceList";

export type SetupMethod = "local-bridge" | "remote-bridge" | "webusb";

const TRAY_DOWNLOAD_URL =
  "https://github.com/jameslovallo/SCRCPY-Web/releases/latest/download/ScrcpyAdbBridge.exe";
const TRAY_RELEASES_URL =
  "https://github.com/jameslovallo/SCRCPY-Web/releases";
const TRAY_SOURCE_URL =
  "https://github.com/jameslovallo/SCRCPY-Web/tree/main/bridge-tray";

interface SettingsPageProps {
  mode: ConnectionMode;
  bridgeUrl: string;
  bridgeStatus: "disconnected" | "connecting" | "adb-offline" | "connected";
  isWebUsbSupported: boolean;
  isPairing: boolean;
  errorMessage: string | null;
  onBack: () => void;
  onActivateLocalBridge: () => void;
  onActivateRemoteBridge: (url: string) => void;
  onActivateWebUsb: () => void;
  onRetryBridge: () => void;
  onPairDevice: () => void;
  onOpenQrPair: () => void;
}

const METHODS: readonly {
  id: SetupMethod;
  title: string;
  description: string;
  Icon: typeof Monitor;
}[] = [
  {
    id: "local-bridge",
    title: "Local ADB Bridge",
    description: "This computer · Firefox, Safari, and Chrome",
    Icon: Monitor,
  },
  {
    id: "remote-bridge",
    title: "Remote ADB Bridge",
    description: "Another computer on your network or tunnel",
    Icon: Globe,
  },
  {
    id: "webusb",
    title: "WebUSB",
    description: "Direct USB in Chromium · No bridge needed",
    Icon: Usb,
  },
];

function getActiveMethod(mode: ConnectionMode, bridgeUrl: string): SetupMethod {
  if (mode === "webusb") return "webusb";
  return isRemoteBridgeUrl(bridgeUrl) ? "remote-bridge" : "local-bridge";
}

function StepNumber({ index }: { index: string }) {
  return (
    <span className="font-mono text-xs font-medium tabular-nums text-slate-500 pt-0.5 shrink-0 w-6">
      {index}
    </span>
  );
}

export function SettingsPage({
  mode,
  bridgeUrl,
  bridgeStatus,
  isWebUsbSupported,
  isPairing,
  errorMessage,
  onBack,
  onActivateLocalBridge,
  onActivateRemoteBridge,
  onActivateWebUsb,
  onRetryBridge,
  onPairDevice,
  onOpenQrPair,
}: SettingsPageProps) {
  const activeMethod = getActiveMethod(mode, bridgeUrl);
  const [step, setStep] = useState<1 | 2>(1);
  const [selectedMethod, setSelectedMethod] = useState<SetupMethod>(activeMethod);
  const [draftRemoteUrl, setDraftRemoteUrl] = useState(() =>
    isRemoteBridgeUrl(bridgeUrl) ? bridgeUrl : "",
  );
  const [remoteUrlError, setRemoteUrlError] = useState<string | null>(null);

  useEffect(() => {
    if (isRemoteBridgeUrl(bridgeUrl)) {
      setDraftRemoteUrl(bridgeUrl);
    }
  }, [bridgeUrl]);

  const handleChooseMethod = (method: SetupMethod) => {
    setSelectedMethod(method);
    setRemoteUrlError(null);
    if (method === "local-bridge") {
      onActivateLocalBridge();
    } else if (method === "webusb") {
      onActivateWebUsb();
    }
    setStep(2);
  };

  const handleRemoteSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    try {
      const normalized = normalizeBridgeUrl(draftRemoteUrl);
      setRemoteUrlError(null);
      setDraftRemoteUrl(normalized);
      onActivateRemoteBridge(normalized);
    } catch (err) {
      setRemoteUrlError(err instanceof Error ? err.message : "Enter a valid ws:// or wss:// URL.");
    }
  };

  const activeHostLabel = formatBridgeHost(bridgeUrl);
  const isLocalActive = activeMethod === "local-bridge";
  const isRemoteActive = activeMethod === "remote-bridge";
  const localBridgeReady = isLocalActive && bridgeStatus === "connected";
  const remoteBridgeReady = isRemoteActive && bridgeStatus === "connected";

  const selectedMeta = METHODS.find((m) => m.id === selectedMethod) ?? METHODS[0];

  return (
    <div className="min-h-screen bg-[#0B0F17] text-slate-100 flex flex-col">
      <header className="h-14 border-b border-slate-800/90 px-6 flex items-center justify-between gap-8 shrink-0">
        <button
          type="button"
          onClick={onBack}
          className="text-base font-semibold tracking-tight text-slate-100 hover:text-white transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded-md"
        >
          Scrcpy Web
        </button>

        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md text-slate-300 hover:text-white hover:bg-slate-800/70 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Devices</span>
        </button>
      </header>

      <main className="flex-1 w-full max-w-[680px] mx-auto px-6 py-12">
        <div className="mb-8">
          <h1 className="text-2xl font-semibold tracking-tight text-slate-100">
            Connection Setup
          </h1>

          <nav
            aria-label="Setup steps"
            className="mt-3 flex items-center gap-3 text-xs font-medium"
          >
            <button
              type="button"
              onClick={() => setStep(1)}
              className={`inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded ${
                step === 1 ? "text-blue-300" : "text-slate-400 hover:text-slate-200"
              }`}
            >
              <span className="font-mono tabular-nums">01</span>
              <span>Choose method</span>
            </button>
            <ChevronRight className="w-3.5 h-3.5 text-slate-600 shrink-0" aria-hidden="true" />
            <button
              type="button"
              onClick={() => setStep(2)}
              className={`inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded ${
                step === 2 ? "text-blue-300" : "text-slate-400 hover:text-slate-200"
              }`}
            >
              <span className="font-mono tabular-nums">02</span>
              <span>{step === 2 ? selectedMeta.title : "Configure"}</span>
            </button>
          </nav>
        </div>

        <section className="rounded-2xl border border-slate-800 bg-[#131A26] overflow-hidden">
          {step === 1 ? (
            <div className="divide-y divide-slate-800/80">
              {METHODS.map(({ id, title, description, Icon }) => {
                const isActive = activeMethod === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => handleChooseMethod(id)}
                    className="group w-full px-6 py-5 flex items-center justify-between gap-4 text-left transition-colors hover:bg-slate-800/45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500"
                  >
                    <div className="flex items-center gap-4 min-w-0">
                      <div
                        className={`w-10 h-10 rounded-lg border flex items-center justify-center shrink-0 transition-colors ${
                          isActive
                            ? "border-blue-500/45 bg-blue-500/10 text-blue-300"
                            : "border-slate-700/70 bg-slate-900/70 text-slate-400 group-hover:text-slate-200"
                        }`}
                      >
                        <Icon className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-medium text-slate-100">{title}</span>
                          {isActive && (
                            <span className="text-xs text-blue-300">Active</span>
                          )}
                        </div>
                        <p className="mt-0.5 text-xs text-slate-400">{description}</p>
                      </div>
                    </div>

                    <ChevronRight className="w-4 h-4 text-slate-500 group-hover:text-slate-200 transition-colors shrink-0" />
                  </button>
                );
              })}
            </div>
          ) : (
            <div>
              {selectedMethod === "local-bridge" && (
                <div className="divide-y divide-slate-800/80">
                  <div className="px-6 py-5 flex items-start gap-4">
                    <StepNumber index="01" />
                    <div className="min-w-0 flex-1">
                      <h2 className="text-sm font-medium text-slate-100">
                        Run the local bridge
                      </h2>
                      <p className="mt-1 text-xs text-slate-400 leading-relaxed">
                        Exposes system <span className="font-mono text-slate-300">adb</span> on{" "}
                        <span className="font-mono text-slate-300">{DEFAULT_ADB_BRIDGE_URL}</span>{" "}
                        with no USB conflicts.
                      </p>
                      <div className="mt-3.5 flex flex-wrap items-center gap-4">
                        <a
                          href={TRAY_DOWNLOAD_URL}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg bg-slate-800 text-slate-100 border border-slate-700 hover:bg-slate-700/80 transition-colors whitespace-nowrap"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>Download Windows Tray (.exe)</span>
                        </a>
                        <div className="flex items-center gap-2 text-xs text-slate-400">
                          <a
                            href={TRAY_RELEASES_URL}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="hover:text-slate-200 hover:underline underline-offset-2"
                          >
                            Releases
                          </a>
                          <span aria-hidden="true">·</span>
                          <a
                            href={TRAY_SOURCE_URL}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="hover:text-slate-200 hover:underline underline-offset-2"
                          >
                            Source
                          </a>
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="px-6 py-5 flex items-start gap-4">
                    <StepNumber index="02" />
                    <div className="min-w-0 flex-1">
                      <h2 className="text-sm font-medium text-slate-100">
                        Verify connection
                      </h2>
                      <div className="mt-1.5 flex items-center justify-between gap-4">
                        <p className="inline-flex items-center gap-2 text-xs">
                          {localBridgeReady ? (
                            <>
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                              <span className="text-emerald-300">Connected to local bridge</span>
                            </>
                          ) : isLocalActive && bridgeStatus === "adb-offline" ? (
                            <>
                              <AlertCircle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                              <span className="text-amber-200">
                                Bridge running — start system adb
                              </span>
                            </>
                          ) : (
                            <span className="text-slate-400">
                              Waiting for bridge on 127.0.0.1:8037...
                            </span>
                          )}
                        </p>
                        {!localBridgeReady && (
                          <button
                            type="button"
                            onClick={onRetryBridge}
                            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-300 hover:text-white transition-colors whitespace-nowrap shrink-0"
                          >
                            <RotateCw className="w-3.5 h-3.5" />
                            <span>Retry</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="px-6 py-5 flex items-start gap-4">
                    <StepNumber index="03" />
                    <div className="min-w-0 flex-1">
                      <h2 className="text-sm font-medium text-slate-100">
                        Connect your device
                      </h2>
                      <p className="mt-1 text-xs text-slate-400 leading-relaxed">
                        Plug in via USB and approve debugging, or pair over Wi-Fi with a QR code.
                      </p>
                      <div className="mt-3">
                        <button
                          type="button"
                          onClick={onOpenQrPair}
                          disabled={!localBridgeReady}
                          className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-700/80 bg-slate-900/70 text-slate-200 hover:bg-slate-800 hover:text-white disabled:opacity-40 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
                        >
                          <QrCode className="w-3.5 h-3.5" />
                          <span>Pair via QR</span>
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {selectedMethod === "remote-bridge" && (
                <div className="divide-y divide-slate-800/80">
                  <div className="px-6 py-5 flex items-start gap-4">
                    <StepNumber index="01" />
                    <div className="min-w-0 flex-1">
                      <h2 className="text-sm font-medium text-slate-100">
                        Host the bridge remotely
                      </h2>
                      <p className="mt-1 text-xs text-slate-400 leading-relaxed">
                        Run an ADB WebSocket bridge on the host machine. On HTTPS pages, use{" "}
                        <span className="font-mono text-slate-300">wss://</span> or tunnel it to
                        localhost.
                      </p>
                    </div>
                  </div>

                  <div className="px-6 py-5 flex items-start gap-4">
                    <StepNumber index="02" />
                    <div className="min-w-0 flex-1">
                      <label
                        htmlFor="remote-bridge-url"
                        className="block text-sm font-medium text-slate-100"
                      >
                        Enter bridge address
                      </label>
                      <form onSubmit={handleRemoteSubmit} className="mt-2.5 flex items-center gap-2">
                        <input
                          id="remote-bridge-url"
                          type="text"
                          value={draftRemoteUrl}
                          onChange={(event) => {
                            setDraftRemoteUrl(event.target.value);
                            if (remoteUrlError) setRemoteUrlError(null);
                          }}
                          placeholder="wss://bridge.example.com or 192.168.1.50:8037"
                          spellCheck={false}
                          autoComplete="off"
                          aria-invalid={Boolean(remoteUrlError)}
                          className="min-w-0 flex-1 rounded-lg border border-slate-700/80 bg-[#0B0F17] px-3 py-2 font-mono text-xs text-slate-100 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                        />
                        <button
                          type="submit"
                          className="px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-500 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                        >
                          Connect
                        </button>
                      </form>
                      {remoteUrlError && (
                        <p className="mt-2 text-xs text-red-300">{remoteUrlError}</p>
                      )}
                      {isRemoteActive && !remoteUrlError && (
                        <p className="mt-2.5 inline-flex items-center gap-2 text-xs">
                          {remoteBridgeReady ? (
                            <>
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                              <span className="text-emerald-300">
                                Connected to {activeHostLabel}
                              </span>
                            </>
                          ) : bridgeStatus === "adb-offline" ? (
                            <>
                              <AlertCircle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                              <span className="text-amber-200">
                                {activeHostLabel} reached — system adb isn&apos;t running
                              </span>
                            </>
                          ) : (
                            <span className="text-slate-400">
                              Trying to reach {activeHostLabel}...
                            </span>
                          )}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="px-6 py-5 flex items-start gap-4">
                    <StepNumber index="03" />
                    <div className="min-w-0 flex-1">
                      <h2 className="text-sm font-medium text-slate-100">
                        Attach devices on the host
                      </h2>
                      <p className="mt-1 text-xs text-slate-400 leading-relaxed">
                        Plug phones into that computer or pair via QR once connected.
                      </p>
                    </div>
                  </div>
                </div>
              )}

              {selectedMethod === "webusb" && (
                <div className="divide-y divide-slate-800/80">
                  <div className="px-6 py-5 flex items-start gap-4">
                    <StepNumber index="01" />
                    <div className="min-w-0 flex-1">
                      <h2 className="text-sm font-medium text-slate-100">
                        Use a Chromium browser
                      </h2>
                      {isWebUsbSupported ? (
                        <p className="mt-1 inline-flex items-center gap-1.5 text-xs text-emerald-300">
                          <Check className="w-3.5 h-3.5 shrink-0" />
                          <span>WebUSB is available in this browser.</span>
                        </p>
                      ) : (
                        <p className="mt-1 text-xs text-amber-200 leading-relaxed">
                          WebUSB isn&apos;t supported here. Open in Chrome/Edge or{" "}
                          <button
                            type="button"
                            onClick={() => handleChooseMethod("local-bridge")}
                            className="underline hover:text-white"
                          >
                            use Local ADB Bridge
                          </button>
                          .
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="px-6 py-5 flex items-start gap-4">
                    <StepNumber index="02" />
                    <div className="min-w-0 flex-1">
                      <h2 className="text-sm font-medium text-slate-100">
                        Stop desktop ADB
                      </h2>
                      <p className="mt-1 text-xs text-slate-400 leading-relaxed">
                        If running, run <span className="font-mono text-slate-300">adb kill-server</span>{" "}
                        so the browser can claim the USB port.
                      </p>
                    </div>
                  </div>

                  <div className="px-6 py-5 flex items-start gap-4">
                    <StepNumber index="03" />
                    <div className="min-w-0 flex-1">
                      <h2 className="text-sm font-medium text-slate-100">
                        Pair your device
                      </h2>
                      <p className="mt-1 text-xs text-slate-400 leading-relaxed">
                        Enable USB debugging, plug in your phone, and authorize it below.
                      </p>
                      <div className="mt-3.5">
                        <button
                          type="button"
                          onClick={onPairDevice}
                          disabled={!isWebUsbSupported || isPairing}
                          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-40 disabled:cursor-not-allowed transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>{isPairing ? "Waiting..." : "Pair USB Device"}</span>
                        </button>
                      </div>
                      {errorMessage && (
                        <p className="mt-2.5 text-xs text-amber-200">{errorMessage}</p>
                      )}
                    </div>
                  </div>
                </div>
              )}

              <div className="px-6 py-4 border-t border-slate-800/80 bg-[#0F1520] flex items-center justify-between gap-4">
                <button
                  type="button"
                  onClick={() => setStep(1)}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-400 hover:text-slate-100 transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>All methods</span>
                </button>
                <button
                  type="button"
                  onClick={onBack}
                  className="px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-500 transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                >
                  View Devices
                </button>
              </div>
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
