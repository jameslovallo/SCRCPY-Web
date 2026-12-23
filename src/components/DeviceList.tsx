import { useEffect, useState } from "react";
import {
  LayoutGrid,
  Monitor,
  MousePointer2,
  Plus,
  QrCode,
  Settings,
  Smartphone,
  SquarePlus,
  Usb,
  Wifi,
} from "lucide-react";
import {
  pickPreferredConnection,
  type DeviceConnectionTarget,
  type DeviceGroup,
  type DeviceSessionMode,
} from "../lib/adbSession";
import { formatBridgeHost, isRemoteBridgeUrl } from "../lib/wsAdbConnector";
import { DeviceAppsPanel } from "./DeviceAppsPanel";

export type ConnectionMode = "webusb" | "server";
type DeviceCapsuleMode = DeviceSessionMode | "apps";

const DRAWER_ANIMATION_MS = 300;

const CAPSULE_OPTIONS: readonly {
  mode: DeviceCapsuleMode;
  label: string;
  Icon: typeof MousePointer2;
}[] = [
  { mode: "apps", label: "Show installed apps", Icon: LayoutGrid },
  { mode: "desktop", label: "Desktop virtual display", Icon: Monitor },
  { mode: "mirror", label: "Mirror phone display", Icon: Smartphone },
  { mode: "new-display", label: "New virtual display", Icon: SquarePlus },
  { mode: "control", label: "Cursor mode (keyboard and mouse only)", Icon: MousePointer2 },
];

const CAPSULE_LEFT_CLASSES = [
  "left-1",
  "left-[38px]",
  "left-[72px]",
  "left-[106px]",
  "left-[140px]",
] as const;
const CAPSULE_RIGHT_CLASSES = [
  "right-[140px]",
  "right-[106px]",
  "right-[72px]",
  "right-[38px]",
  "right-1",
] as const;

interface ModeCapsuleProps {
  deviceName: string;
  selectedMode: DeviceCapsuleMode;
  disabled: boolean;
  appsOpen: boolean;
  appsPanelId: string;
  onModeSelect: (mode: DeviceCapsuleMode) => void;
}

function ModeCapsule({
  deviceName,
  selectedMode,
  disabled,
  appsOpen,
  appsPanelId,
  onModeSelect,
}: ModeCapsuleProps) {
  const [slideDirection, setSlideDirection] = useState<"left" | "right">("right");
  const activeIndex = Math.max(
    0,
    CAPSULE_OPTIONS.findIndex((option) => option.mode === selectedMode),
  );

  return (
    <div
      role="group"
      aria-label={`Connection mode for ${deviceName}`}
      className="relative inline-flex items-center gap-0.5 rounded-full border border-slate-700/80 bg-[#0D131F] p-1 shrink-0"
    >
      <span
        aria-hidden="true"
        className={`pointer-events-none absolute top-1 bottom-1 rounded-full bg-blue-500/20 ring-1 ring-blue-500/45 motion-reduce:transition-none ${
          CAPSULE_LEFT_CLASSES[activeIndex]
        } ${CAPSULE_RIGHT_CLASSES[activeIndex]} ${
          slideDirection === "right"
            ? "[transition:right_170ms_cubic-bezier(0.22,1,0.36,1),left_270ms_cubic-bezier(0.22,1,0.36,1)_55ms]"
            : "[transition:left_170ms_cubic-bezier(0.22,1,0.36,1),right_270ms_cubic-bezier(0.22,1,0.36,1)_55ms]"
        } ${disabled ? "opacity-40" : "opacity-100"}`}
      />

      {CAPSULE_OPTIONS.map(({ mode: optionMode, label, Icon }, index) => {
        const isActive = selectedMode === optionMode;
        return (
          <button
            key={optionMode}
            type="button"
            onClick={() => {
              if (index !== activeIndex) {
                setSlideDirection(index > activeIndex ? "right" : "left");
              }
              onModeSelect(optionMode);
            }}
            disabled={disabled}
            aria-label={label}
            aria-pressed={isActive}
            aria-expanded={optionMode === "apps" ? appsOpen : undefined}
            aria-controls={optionMode === "apps" ? appsPanelId : undefined}
            title={label}
            className={`relative z-10 flex h-8 w-8 items-center justify-center rounded-full transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:cursor-not-allowed disabled:opacity-40 ${
              isActive
                ? "text-blue-300"
                : "text-slate-400 hover:bg-slate-800/60 hover:text-slate-200"
            }`}
          >
            <Icon className="h-4 w-4" />
          </button>
        );
      })}
    </div>
  );
}

function useDrawerPresence(isOpen: boolean, durationMs = DRAWER_ANIMATION_MS) {
  const [mounted, setMounted] = useState(isOpen);
  const [visible, setVisible] = useState(isOpen);

  useEffect(() => {
    const prefersReducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

    if (isOpen) {
      setMounted(true);
      if (prefersReducedMotion) {
        setVisible(true);
        return;
      }
      let innerRaf = 0;
      const outerRaf = window.requestAnimationFrame(() => {
        innerRaf = window.requestAnimationFrame(() => {
          setVisible(true);
        });
      });
      return () => {
        window.cancelAnimationFrame(outerRaf);
        if (innerRaf) window.cancelAnimationFrame(innerRaf);
      };
    }

    setVisible(false);
    if (!mounted) return;
    if (prefersReducedMotion) {
      setMounted(false);
      return;
    }

    const timeoutId = window.setTimeout(() => {
      setMounted(false);
    }, durationMs + 20);
    return () => {
      window.clearTimeout(timeoutId);
    };
  }, [isOpen, durationMs, mounted]);

  return { mounted, visible };
}

interface DeviceRowCardProps {
  device: DeviceGroup;
  selectedMode: DeviceCapsuleMode;
  isWebCodecsSupported: boolean;
  isSingleDevice: boolean;
  onModeSelect: (mode: DeviceCapsuleMode) => void;
  onLaunch: (target: DeviceConnectionTarget, sessionMode: DeviceSessionMode) => void;
}

function DeviceRowCard({
  device,
  selectedMode,
  isWebCodecsSupported,
  isSingleDevice,
  onModeSelect,
  onLaunch,
}: DeviceRowCardProps) {
  const connections = device.connections;
  const preferredConnection = pickPreferredConnection(connections);
  const hasUnauthorized = connections.some(
    (connection) => connection.kind === "server" && connection.state === "unauthorized",
  );
  const isWireless = connections.some(
    (connection) => connection.transportLabel === "Wi-Fi",
  );
  const appsOpen = selectedMode === "apps";
  const appsPanelId = `device-apps-${device.id}`;
  const needsWebCodecs =
    selectedMode === "mirror" ||
    selectedMode === "new-display" ||
    selectedMode === "desktop";
  const canLaunch =
    Boolean(preferredConnection) &&
    selectedMode !== "apps" &&
    (!needsWebCodecs || isWebCodecsSupported);
  const { mounted: drawerMounted, visible: drawerVisible } = useDrawerPresence(appsOpen);

  const rowContent = (
    <div className="flex items-center justify-between gap-3 px-5 py-4 shrink-0 transition-colors hover:bg-slate-800/45">
      <button
        type="button"
        onClick={() => {
          if (preferredConnection && selectedMode !== "apps" && canLaunch) {
            onLaunch(preferredConnection, selectedMode);
          }
        }}
        disabled={!canLaunch}
        className={`group flex min-w-0 flex-1 items-center justify-between gap-4 rounded-lg text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
          selectedMode === "apps"
            ? "cursor-default"
            : "disabled:opacity-55 disabled:cursor-not-allowed"
        }`}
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

        {!preferredConnection && (
          <span className="text-xs text-slate-400 whitespace-nowrap shrink-0">
            {hasUnauthorized ? "Approve on device" : "Unavailable"}
          </span>
        )}
      </button>

      <ModeCapsule
        deviceName={device.name || "Android Device"}
        selectedMode={selectedMode}
        disabled={!preferredConnection}
        appsOpen={appsOpen}
        appsPanelId={appsPanelId}
        onModeSelect={onModeSelect}
      />
    </div>
  );

  if (isSingleDevice) {
    return (
      <div className="flex-1 min-h-0 flex flex-col">
        <div
          className={`shrink-0 overflow-hidden border border-slate-700/70 bg-gradient-to-b from-[#161F2E] to-[#121926] shadow-xl shadow-black/40 rounded-t-2xl transition-[border-radius,border-color] duration-150 ${
            drawerMounted
              ? "border-b-slate-800/80 rounded-b-none"
              : "rounded-b-2xl ring-1 ring-white/[0.04]"
          }`}
        >
          {rowContent}
        </div>

        <div
          id={appsPanelId}
          aria-hidden={!appsOpen}
          className={`basis-0 min-h-0 overflow-hidden bg-[#0E1420] border-x shadow-xl shadow-black/40 transition-[flex-grow,border-color] duration-300 ease-in-out motion-reduce:transition-none ${
            drawerVisible ? "grow" : "grow-0"
          } ${
            drawerMounted
              ? "border-slate-700/70"
              : "border-transparent shadow-none pointer-events-none"
          }`}
        >
          <div className="h-full overflow-y-auto">
            {drawerMounted && (
              <DeviceAppsPanel target={preferredConnection ?? connections[0]} />
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div>
      {rowContent}
      <div
        id={appsPanelId}
        aria-hidden={!appsOpen}
        className={`grid transition-[grid-template-rows] duration-300 ease-in-out motion-reduce:transition-none ${
          drawerVisible ? "grid-rows-[1fr]" : "grid-rows-[0fr] pointer-events-none"
        }`}
      >
        <div className="min-h-0 overflow-hidden">
          <div className="max-h-96 overflow-y-auto border-t border-slate-800/80 bg-[#0E1420]">
            {drawerMounted && (
              <DeviceAppsPanel target={preferredConnection ?? connections[0]} />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

interface DeviceListProps {
  mode: ConnectionMode;
  devices: readonly DeviceGroup[];
  isWebUsbSupported: boolean;
  isWebCodecsSupported: boolean;
  isPairing: boolean;
  bridgeStatus: "disconnected" | "connecting" | "adb-offline" | "connected";
  bridgeUrl: string;
  canOpenQrPair: boolean;
  errorMessage: string | null;
  onOpenSettings: () => void;
  onOpenQrPair: () => void;
  onPairDevice: () => void;
  onSelectDevice: (target: DeviceConnectionTarget, sessionMode: DeviceSessionMode) => void;
}

export function DeviceList({
  mode,
  devices,
  isWebUsbSupported,
  isWebCodecsSupported,
  isPairing,
  bridgeStatus,
  bridgeUrl,
  canOpenQrPair,
  errorMessage,
  onOpenSettings,
  onOpenQrPair,
  onPairDevice,
  onSelectDevice,
}: DeviceListProps) {
  const [deviceModes, setDeviceModes] = useState<Record<string, DeviceCapsuleMode>>({});

  const setDeviceCapsuleMode = (deviceId: string, nextMode: DeviceCapsuleMode) => {
    setDeviceModes((prev) => ({ ...prev, [deviceId]: nextMode }));
  };

  const isSingleDevice = devices.length === 1;
  const isRemoteBridge = mode === "server" && isRemoteBridgeUrl(bridgeUrl);
  const bridgeHost = formatBridgeHost(bridgeUrl);

  const emptySummary =
    mode === "webusb"
      ? isWebUsbSupported
        ? "WebUSB · Pair a USB device to get started."
        : "WebUSB isn't available in this browser."
      : bridgeStatus === "connected"
        ? isRemoteBridge
          ? `Remote ADB Bridge (${bridgeHost}) · Waiting for devices.`
          : "Local ADB Bridge · Waiting for devices."
        : bridgeStatus === "adb-offline"
          ? isRemoteBridge
            ? `Remote ADB Bridge (${bridgeHost}) · System adb isn't running.`
            : "Local ADB Bridge · System adb isn't running."
          : isRemoteBridge
            ? `Remote ADB Bridge (${bridgeHost}) · Not reachable.`
            : "Local ADB Bridge · Not running.";

  return (
    <div
      className={`bg-[#0B0F17] text-slate-100 flex flex-col ${
        isSingleDevice ? "h-screen overflow-hidden" : "min-h-screen"
      }`}
    >
      <header className="h-14 border-b border-slate-800/90 px-6 flex items-center justify-between gap-8 shrink-0">
        <span className="text-base font-semibold tracking-tight text-slate-100 whitespace-nowrap shrink-0">
          Scrcpy Web
        </span>

        <button
          type="button"
          onClick={onOpenSettings}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md text-slate-300 hover:text-white hover:bg-slate-800/70 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
        >
          <Settings className="w-3.5 h-3.5" />
          <span>Settings</span>
        </button>
      </header>

      <main
        className={`flex-1 min-h-0 w-full max-w-[808px] mx-auto px-6 flex flex-col ${
          isSingleDevice ? "pt-12 pb-0" : "py-12"
        }`}
      >
        <div className="mb-8 flex items-center justify-between gap-4 shrink-0">
          <h1 className="text-2xl font-semibold tracking-tight text-slate-100">
            Connected Devices
          </h1>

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
              onClick={onOpenQrPair}
              disabled={!canOpenQrPair}
              title={
                !canOpenQrPair
                  ? "Connect an ADB bridge first in Settings"
                  : "Pair a device via Wireless debugging QR code"
              }
              className="inline-flex items-center gap-2 px-3.5 py-2 text-sm font-medium rounded-lg border border-slate-700/80 bg-[#131A26] text-slate-200 hover:bg-slate-800 hover:text-white disabled:opacity-40 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            >
              <QrCode className="w-4 h-4" />
              <span>Pair via QR</span>
            </button>
          )}
        </div>

        {!isWebCodecsSupported && (
          <div className="mb-6 rounded-lg border border-red-900/70 bg-red-950/40 px-4 py-3 text-sm text-red-200 shrink-0">
            WebCodecs VideoDecoder is unavailable in this browser.
          </div>
        )}

        {errorMessage && (
          <div className="mb-6 rounded-lg border border-amber-800/70 bg-amber-950/30 px-4 py-3 text-sm text-amber-200 shrink-0">
            {errorMessage}
          </div>
        )}

        {isSingleDevice ? (
          <DeviceRowCard
            key={devices[0].id}
            device={devices[0]}
            selectedMode={deviceModes[devices[0].id] ?? "apps"}
            isWebCodecsSupported={isWebCodecsSupported}
            isSingleDevice
            onModeSelect={(nextMode) => setDeviceCapsuleMode(devices[0].id, nextMode)}
            onLaunch={onSelectDevice}
          />
        ) : devices.length > 1 ? (
          <div className="border border-slate-700/70 rounded-2xl bg-gradient-to-b from-[#161F2E] to-[#121926] ring-1 ring-white/[0.04] shadow-xl shadow-black/40 divide-y divide-slate-800/80 overflow-hidden">
            {devices.map((device) => (
              <DeviceRowCard
                key={device.id}
                device={device}
                selectedMode={deviceModes[device.id] ?? "apps"}
                isWebCodecsSupported={isWebCodecsSupported}
                isSingleDevice={false}
                onModeSelect={(nextMode) => setDeviceCapsuleMode(device.id, nextMode)}
                onLaunch={onSelectDevice}
              />
            ))}
          </div>
        ) : (
          <div className="border border-slate-800 rounded-2xl bg-[#131A26] px-6 py-12 text-center">
            <div className="mx-auto w-11 h-11 rounded-lg border border-slate-700/70 bg-slate-900/80 flex items-center justify-center text-slate-400 mb-4">
              {mode === "webusb" ? (
                <Usb className="w-5 h-5" />
              ) : (
                <Wifi className="w-5 h-5" />
              )}
            </div>
            <h2 className="text-base font-medium text-slate-100">No devices connected</h2>
            <p className="mt-1.5 text-sm text-slate-400">{emptySummary}</p>
            <div className="mt-6">
              <button
                type="button"
                onClick={onOpenSettings}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-500 transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
              >
                <Settings className="w-4 h-4" />
                <span>Connection Setup</span>
              </button>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
