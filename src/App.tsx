import { useCallback, useEffect, useRef, useState } from "react";
import { AdbServerClient } from "@yume-chan/adb";
import {
  AdbDaemonWebUsbDevice,
  AdbDaemonWebUsbDeviceManager,
} from "@yume-chan/adb-daemon-webusb";
import { WebCodecsVideoDecoder } from "@yume-chan/scrcpy-decoder-webcodecs";
import { DeviceList, type ConnectionMode } from "./components/DeviceList";
import { SettingsPage } from "./components/SettingsPage";
import { VirtualDisplayStage } from "./components/VirtualDisplayStage";
import { WirelessPairModal } from "./components/WirelessPairModal";
import {
  dedupeDeviceTargets,
  pickPreferredConnection,
  type DeviceConnectionTarget,
  type DeviceGroup,
  type DeviceSessionMode,
} from "./lib/adbSession";
import { getCanonicalDeviceSerial, isWirelessSerial } from "./lib/deviceId";
import {
  DEVICE_QUERY_PARAM,
  readLaunchParams,
  START_APP_QUERY_PARAM,
  type LaunchParams,
} from "./lib/launchParams";
import { isLaunchHistoryState } from "./lib/useLaunchAppHistory";
import { useLaunchAppTabInfo } from "./lib/useLaunchAppTabInfo";
import {
  DEFAULT_ADB_BRIDGE_URL,
  normalizeBridgeUrl,
  WebSocketAdbServerConnector,
} from "./lib/wsAdbConnector";

const BRIDGE_URL_STORAGE_KEY = "scrcpy_web_adb_bridge_url";
const MODE_STORAGE_KEY = "scrcpy_web_connection_mode";

function formatServerDeviceName(device: AdbServerClient.Device): string {
  if (device.model) {
    return device.model.replace(/_/g, " ");
  }
  if (device.product) {
    return device.product.replace(/_/g, " ");
  }
  return device.device || "Android Device";
}

function getInitialMode(isWebUsbSupported: boolean): ConnectionMode {
  try {
    const saved = window.localStorage.getItem(MODE_STORAGE_KEY);
    if (saved === "server") return "server";
    if (saved === "webusb" && isWebUsbSupported) return "webusb";
  } catch {
    // Ignore storage access errors
  }
  return "server";
}

function getInitialBridgeUrl(): string {
  try {
    return window.localStorage.getItem(BRIDGE_URL_STORAGE_KEY) || DEFAULT_ADB_BRIDGE_URL;
  } catch {
    return DEFAULT_ADB_BRIDGE_URL;
  }
}

export default function App() {
  const manager = AdbDaemonWebUsbDeviceManager.BROWSER;
  const isWebUsbSupported = manager !== undefined;
  const isWebCodecsSupported = WebCodecsVideoDecoder.isSupported;

  const [mode, setMode] = useState<ConnectionMode>(() => getInitialMode(isWebUsbSupported));
  const [page, setPage] = useState<"devices" | "settings">("devices");
  const [isQrPairOpen, setIsQrPairOpen] = useState(false);
  const [webUsbDevices, setWebUsbDevices] = useState<readonly DeviceGroup[]>([]);
  const [serverDevices, setServerDevices] = useState<readonly DeviceGroup[]>([]);
  const [selectedTarget, setSelectedTarget] = useState<DeviceConnectionTarget | null>(null);
  const [selectedSessionMode, setSelectedSessionMode] = useState<DeviceSessionMode>("desktop");
  const [launchParams, setLaunchParams] = useState<LaunchParams>(() => readLaunchParams());
  const [isPairing, setIsPairing] = useState(false);
  const [bridgeUrl, setBridgeUrl] = useState<string>(() => getInitialBridgeUrl());
  const [bridgeStatus, setBridgeStatus] = useState<
    "disconnected" | "connecting" | "adb-offline" | "connected"
  >("disconnected");
  const [adbServerClient, setAdbServerClient] = useState<AdbServerClient | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const serverCleanupRef = useRef<(() => void) | null>(null);
  const bridgeAttemptIdRef = useRef(0);
  const bridgeProbeInFlightRef = useRef(false);
  const autoStartKeyRef = useRef<string | null>(null);

  const stopBridgeObserver = useCallback(() => {
    bridgeAttemptIdRef.current += 1;
    bridgeProbeInFlightRef.current = false;
    serverCleanupRef.current?.();
    serverCleanupRef.current = null;
    setServerDevices([]);
    setAdbServerClient(null);
    setBridgeStatus("disconnected");
  }, []);

  const handleModeChange = (nextMode: ConnectionMode) => {
    setErrorMessage(null);
    setMode(nextMode);
    try {
      window.localStorage.setItem(MODE_STORAGE_KEY, nextMode);
    } catch {
      // Ignore storage access errors
    }
  };

  useEffect(() => {
    if (!manager) return;

    let stopped = false;
    let observerDispose: (() => void) | undefined;

    const mapDevices = (
      list: readonly AdbDaemonWebUsbDevice[],
    ): DeviceGroup[] =>
      dedupeDeviceTargets(
        list.map((device) => ({
          kind: "webusb",
          id: `webusb:${device.serial}`,
          deviceId: getCanonicalDeviceSerial(device.serial),
          name: device.name || "Android Device",
          serial: device.serial,
          transportLabel: "USB",
          device,
        })),
      );

    manager
      .trackDevices()
      .then((observer) => {
        if (stopped) {
          observer.stop();
          return;
        }

        setWebUsbDevices(mapDevices(observer.current));
        const removeListener = observer.onListChange((list) => {
          const mapped = mapDevices(list);
          setWebUsbDevices(mapped);
          setSelectedTarget((prev) => {
            if (!prev || prev.kind !== "webusb") return prev;
            const stillPresent = mapped.some((group) =>
              group.connections.some((connection) => connection.id === prev.id),
            );
            return stillPresent ? prev : null;
          });
        });

        observerDispose = () => {
          removeListener();
          observer.stop();
        };
      })
      .catch((err) => {
        if (!stopped && mode === "webusb") {
          setErrorMessage(err instanceof Error ? err.message : String(err));
        }
      });

    return () => {
      stopped = true;
      observerDispose?.();
    };
  }, [manager, mode]);

  useEffect(() => {
    const handlePopState = (event: PopStateEvent) => {
      if (isLaunchHistoryState(event.state)) {
        return;
      }
      autoStartKeyRef.current = null;
      setLaunchParams(readLaunchParams());
      setSelectedTarget(null);
      setPage(event.state?.scrcpyPage === "settings" ? "settings" : "devices");
    };
    window.addEventListener("popstate", handlePopState);
    return () => {
      window.removeEventListener("popstate", handlePopState);
      serverCleanupRef.current?.();
      serverCleanupRef.current = null;
    };
  }, []);

  const connectBridge = useCallback(async () => {
    if (bridgeProbeInFlightRef.current) {
      return;
    }

    let normalizedUrl: string;
    try {
      normalizedUrl = normalizeBridgeUrl(bridgeUrl);
    } catch {
      return;
    }

    const attemptId = ++bridgeAttemptIdRef.current;
    bridgeProbeInFlightRef.current = true;
    const connector = new WebSocketAdbServerConnector(normalizedUrl);

    try {
      const client = new AdbServerClient(connector);
      const observer = await client.trackDevices({
        includeStates: ["device", "unauthorized", "offline"],
      });

      if (attemptId !== bridgeAttemptIdRef.current) {
        observer.stop();
        return;
      }

      bridgeProbeInFlightRef.current = false;

      const mapServerDevices = (
        list: readonly AdbServerClient.Device[],
      ): DeviceGroup[] =>
        dedupeDeviceTargets(
          list.map((device) => ({
            kind: "server",
            id: `server:${device.transportId.toString()}`,
            deviceId: getCanonicalDeviceSerial(device.serial),
            name: formatServerDeviceName(device),
            serial: device.serial,
            transportLabel: isWirelessSerial(device.serial) ? "Wi-Fi" : "USB",
            state: device.state,
            client,
            device,
          })),
        );

      setErrorMessage(null);
      setAdbServerClient(client);
      setServerDevices(mapServerDevices(observer.current));
      setBridgeStatus("connected");

      const removeList = observer.onListChange((list) => {
        const mapped = mapServerDevices(list);
        setServerDevices(mapped);
        setSelectedTarget((prev) => {
          if (!prev || prev.kind !== "server") return prev;
          const stillReady = mapped.some((group) =>
            group.connections.some(
              (connection) =>
                connection.kind === "server" &&
                connection.id === prev.id &&
                connection.state === "device",
            ),
          );
          return stillReady ? prev : null;
        });
      });

      const removeError = observer.onError(() => {
        if (attemptId !== bridgeAttemptIdRef.current) return;
        stopBridgeObserver();
        setSelectedTarget((prev) => (prev?.kind === "server" ? null : prev));
      });

      serverCleanupRef.current = () => {
        removeList();
        removeError();
        observer.stop();
      };
    } catch (err) {
      if (attemptId !== bridgeAttemptIdRef.current) return;
      bridgeProbeInFlightRef.current = false;
      if (connector.didOpen) {
        console.warn("[adb-bridge] Bridge is reachable, but system adb failed:", err);
        setBridgeStatus("adb-offline");
      } else {
        setBridgeStatus("disconnected");
      }
    }
  }, [bridgeUrl, stopBridgeObserver]);

  const handleBridgeUrlChange = useCallback(
    (rawUrl: string) => {
      const normalized = normalizeBridgeUrl(rawUrl);
      try {
        window.localStorage.setItem(BRIDGE_URL_STORAGE_KEY, normalized);
        window.localStorage.setItem(MODE_STORAGE_KEY, "server");
      } catch {
        // Ignore storage access errors
      }
      setErrorMessage(null);
      setMode("server");
      stopBridgeObserver();
      setSelectedTarget((prev) => (prev?.kind === "server" ? null : prev));
      if (normalized === bridgeUrl) {
        void connectBridge();
      } else {
        setBridgeUrl(normalized);
      }
    },
    [bridgeUrl, connectBridge, stopBridgeObserver],
  );

  const handleActivateLocalBridge = useCallback(() => {
    if (
      mode === "server" &&
      bridgeStatus === "connected" &&
      normalizeBridgeUrl(bridgeUrl) === normalizeBridgeUrl(DEFAULT_ADB_BRIDGE_URL)
    ) {
      return;
    }
    handleBridgeUrlChange(DEFAULT_ADB_BRIDGE_URL);
  }, [bridgeStatus, bridgeUrl, handleBridgeUrlChange, mode]);

  const handleActivateWebUsb = useCallback(() => {
    handleModeChange("webusb");
  }, []);

  const handleOpenSettings = useCallback(() => {
    if (page !== "settings") {
      window.history.pushState({ scrcpyPage: "settings" }, "");
      setPage("settings");
    }
  }, [page]);

  const handleCloseSettings = useCallback(() => {
    if (window.history.state && window.history.state.scrcpyPage === "settings") {
      window.history.back();
    } else {
      setPage("devices");
    }
  }, []);

  const handleCloseQrPair = useCallback(() => {
    setIsQrPairOpen(false);
  }, []);

  useEffect(() => {
    if (mode !== "server" || bridgeStatus === "connected") {
      return;
    }

    const tryProbe = () => {
      if (document.visibilityState === "visible") {
        void connectBridge();
      }
    };

    tryProbe();

    const intervalId = window.setInterval(tryProbe, 2500);
    window.addEventListener("focus", tryProbe);
    document.addEventListener("visibilitychange", tryProbe);

    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener("focus", tryProbe);
      document.removeEventListener("visibilitychange", tryProbe);
    };
  }, [mode, bridgeStatus, connectBridge]);

  const handlePairDevice = async () => {
    if (!manager) return;
    setErrorMessage(null);
    setIsPairing(true);
    try {
      const device = await manager.requestDevice();
      if (device) {
        const current = await manager.getDevices();
        setWebUsbDevices(
          dedupeDeviceTargets(
            current.map((d) => ({
              kind: "webusb",
              id: `webusb:${d.serial}`,
              deviceId: getCanonicalDeviceSerial(d.serial),
              name: d.name || "Android Device",
              serial: d.serial,
              transportLabel: "USB",
              device: d,
            })),
          ),
        );
      }
    } catch (err) {
      if (err instanceof Error && err.name !== "NotFoundError") {
        setErrorMessage(err.message);
      }
    } finally {
      setIsPairing(false);
    }
  };

  const handleSelectDevice = (
    target: DeviceConnectionTarget,
    sessionMode: DeviceSessionMode,
  ) => {
    window.history.pushState({ scrcpySession: true }, "");
    setSelectedSessionMode(sessionMode);
    setSelectedTarget(target);
  };

  useEffect(() => {
    if (!launchParams.startApp || selectedTarget) {
      return;
    }

    const key = `${launchParams.startApp}\u0000${launchParams.device ?? ""}`;
    if (autoStartKeyRef.current === key) {
      return;
    }

    const available = mode === "webusb" ? webUsbDevices : serverDevices;
    let target: DeviceConnectionTarget | null = null;
    if (launchParams.device) {
      const canonicalWanted = getCanonicalDeviceSerial(launchParams.device);
      const group = available.find(
        (candidate) =>
          candidate.deviceId === canonicalWanted || candidate.serial === canonicalWanted,
      );
      target = group ? pickPreferredConnection(group.connections) : null;
    } else {
      for (const group of available) {
        target = pickPreferredConnection(group.connections);
        if (target) {
          break;
        }
      }
    }
    if (!target) {
      return;
    }

    autoStartKeyRef.current = key;
    setSelectedSessionMode("desktop");
    setSelectedTarget(target);
  }, [launchParams, mode, selectedTarget, serverDevices, webUsbDevices]);

  const launchTabDeviceId = launchParams.startApp
    ? launchParams.device ?? (selectedTarget ? selectedTarget.deviceId : null)
    : null;
  useLaunchAppTabInfo(launchParams.startApp, launchTabDeviceId);

  const handleDisconnectSession = () => {
    const url = new URL(window.location.href);
    const hadLaunchParams =
      url.searchParams.has(START_APP_QUERY_PARAM) ||
      url.searchParams.has(DEVICE_QUERY_PARAM);
    if (hadLaunchParams) {
      url.searchParams.delete(START_APP_QUERY_PARAM);
      url.searchParams.delete(DEVICE_QUERY_PARAM);
      const nextUrl = `${url.pathname}${url.search}${url.hash}`;
      window.history.replaceState(window.history.state, "", nextUrl);
      autoStartKeyRef.current = null;
      setLaunchParams({ startApp: null, device: null });
      setSelectedTarget(null);
      return;
    }

    if (window.history.state && window.history.state.scrcpySession) {
      window.history.back();
    } else {
      setSelectedTarget(null);
    }
  };

  if (selectedTarget) {
    return (
      <VirtualDisplayStage
        target={selectedTarget}
        startApp={launchParams.startApp}
        sessionMode={launchParams.startApp ? "desktop" : selectedSessionMode}
        onDisconnect={handleDisconnectSession}
      />
    );
  }

  const canOpenQrPair =
    mode === "server" && bridgeStatus === "connected" && Boolean(adbServerClient);

  const qrModal =
    isQrPairOpen && mode === "server" ? (
      <WirelessPairModal adbClient={adbServerClient} onClose={handleCloseQrPair} />
    ) : null;

  if (page === "settings") {
    return (
      <>
        <SettingsPage
          mode={mode}
          bridgeUrl={bridgeUrl}
          bridgeStatus={bridgeStatus}
          isWebUsbSupported={isWebUsbSupported}
          isPairing={isPairing}
          errorMessage={errorMessage}
          onBack={handleCloseSettings}
          onActivateLocalBridge={handleActivateLocalBridge}
          onActivateRemoteBridge={handleBridgeUrlChange}
          onActivateWebUsb={handleActivateWebUsb}
          onRetryBridge={() => void connectBridge()}
          onPairDevice={() => void handlePairDevice()}
          onOpenQrPair={() => setIsQrPairOpen(true)}
        />
        {qrModal}
      </>
    );
  }

  return (
    <>
      <DeviceList
        mode={mode}
        devices={mode === "webusb" ? webUsbDevices : serverDevices}
        isWebUsbSupported={isWebUsbSupported}
        isWebCodecsSupported={isWebCodecsSupported}
        isPairing={isPairing}
        bridgeStatus={bridgeStatus}
        bridgeUrl={bridgeUrl}
        canOpenQrPair={canOpenQrPair}
        errorMessage={errorMessage}
        onOpenSettings={handleOpenSettings}
        onOpenQrPair={() => setIsQrPairOpen(true)}
        onPairDevice={() => void handlePairDevice()}
        onSelectDevice={handleSelectDevice}
      />
      {qrModal}
    </>
  );
}
