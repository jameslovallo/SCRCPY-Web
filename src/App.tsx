import { useCallback, useEffect, useRef, useState } from "react";
import { AdbServerClient } from "@yume-chan/adb";
import {
  AdbDaemonWebUsbDevice,
  AdbDaemonWebUsbDeviceManager,
} from "@yume-chan/adb-daemon-webusb";
import { WebCodecsVideoDecoder } from "@yume-chan/scrcpy-decoder-webcodecs";
import { DeviceList, type ConnectionMode } from "./components/DeviceList";
import { VirtualDisplayStage } from "./components/VirtualDisplayStage";
import type { ConnectedDeviceTarget } from "./lib/adbSession";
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
  return isWebUsbSupported ? "webusb" : "server";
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
  const [webUsbDevices, setWebUsbDevices] = useState<readonly ConnectedDeviceTarget[]>([]);
  const [serverDevices, setServerDevices] = useState<readonly ConnectedDeviceTarget[]>([]);
  const [selectedTarget, setSelectedTarget] = useState<ConnectedDeviceTarget | null>(null);
  const [isPairing, setIsPairing] = useState(false);
  const [bridgeUrl, setBridgeUrl] = useState<string>(getInitialBridgeUrl);
  const [bridgeStatus, setBridgeStatus] = useState<"disconnected" | "connecting" | "connected">(
    "disconnected",
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const serverCleanupRef = useRef<(() => void) | null>(null);

  const stopBridgeObserver = useCallback(() => {
    serverCleanupRef.current?.();
    serverCleanupRef.current = null;
    setServerDevices([]);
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

  const handleBridgeUrlChange = (url: string) => {
    setBridgeUrl(url);
    try {
      window.localStorage.setItem(BRIDGE_URL_STORAGE_KEY, url);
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
    ): ConnectedDeviceTarget[] =>
      list.map((device) => ({
        kind: "webusb",
        id: `webusb:${device.serial}`,
        name: device.name || "Android Device",
        serial: device.serial,
        transportLabel: "USB",
        device,
      }));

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
            const stillPresent = mapped.some((d) => d.id === prev.id);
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
    return () => {
      serverCleanupRef.current?.();
      serverCleanupRef.current = null;
    };
  }, []);

  const handleConnectBridge = async () => {
    stopBridgeObserver();
    setErrorMessage(null);

    let normalizedUrl: string;
    try {
      normalizedUrl = normalizeBridgeUrl(bridgeUrl);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
      return;
    }

    setBridgeStatus("connecting");

    try {
      const connector = new WebSocketAdbServerConnector(normalizedUrl);
      const client = new AdbServerClient(connector);
      const observer = await client.trackDevices({
        includeStates: ["device", "unauthorized", "offline"],
      });

      const mapServerDevices = (
        list: readonly AdbServerClient.Device[],
      ): ConnectedDeviceTarget[] =>
        list.map((device) => ({
          kind: "server",
          id: `server:${device.transportId.toString()}`,
          name: formatServerDeviceName(device),
          serial: device.serial,
          transportLabel: device.serial.includes(":") ? "Wi-Fi" : "USB",
          state: device.state,
          client,
          device,
        }));

      const initial = mapServerDevices(observer.current);
      setServerDevices(initial);
      setBridgeStatus("connected");

      const removeList = observer.onListChange((list) => {
        const mapped = mapServerDevices(list);
        setServerDevices(mapped);
        setSelectedTarget((prev) => {
          if (!prev || prev.kind !== "server") return prev;
          const stillReady = mapped.some(
            (d) => d.kind === "server" && d.id === prev.id && d.state === "device",
          );
          return stillReady ? prev : null;
        });
      });

      const removeError = observer.onError((err) => {
        setErrorMessage(
          err instanceof Error ? err.message : "Lost connection to local ADB bridge.",
        );
        stopBridgeObserver();
        setSelectedTarget((prev) => (prev?.kind === "server" ? null : prev));
      });

      serverCleanupRef.current = () => {
        removeList();
        removeError();
        observer.stop();
      };
    } catch (err) {
      setBridgeStatus("disconnected");
      setErrorMessage(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDisconnectBridge = () => {
    stopBridgeObserver();
    setSelectedTarget((prev) => (prev?.kind === "server" ? null : prev));
    setErrorMessage(null);
  };

  const handlePairDevice = async () => {
    if (!manager) return;
    setErrorMessage(null);
    setIsPairing(true);
    try {
      const device = await manager.requestDevice();
      if (device) {
        const current = await manager.getDevices();
        setWebUsbDevices(
          current.map((d) => ({
            kind: "webusb",
            id: `webusb:${d.serial}`,
            name: d.name || "Android Device",
            serial: d.serial,
            transportLabel: "USB",
            device: d,
          })),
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

  if (selectedTarget) {
    return (
      <VirtualDisplayStage
        target={selectedTarget}
        onDisconnect={() => setSelectedTarget(null)}
      />
    );
  }

  return (
    <DeviceList
      mode={mode}
      devices={mode === "webusb" ? webUsbDevices : serverDevices}
      isWebUsbSupported={isWebUsbSupported}
      isWebCodecsSupported={isWebCodecsSupported}
      isPairing={isPairing}
      bridgeUrl={bridgeUrl}
      bridgeStatus={bridgeStatus}
      errorMessage={errorMessage}
      onModeChange={handleModeChange}
      onBridgeUrlChange={handleBridgeUrlChange}
      onConnectBridge={() => void handleConnectBridge()}
      onDisconnectBridge={handleDisconnectBridge}
      onPairDevice={() => void handlePairDevice()}
      onSelectDevice={(target) => setSelectedTarget(target)}
    />
  );
}
