import { useEffect, useState } from "react";
import {
  AdbDaemonWebUsbDevice,
  AdbDaemonWebUsbDeviceManager,
} from "@yume-chan/adb-daemon-webusb";
import { WebCodecsVideoDecoder } from "@yume-chan/scrcpy-decoder-webcodecs";
import { DeviceList } from "./components/DeviceList";
import { VirtualDisplayStage } from "./components/VirtualDisplayStage";

export default function App() {
  const manager = AdbDaemonWebUsbDeviceManager.BROWSER;
  const isWebUsbSupported = manager !== undefined;
  const isWebCodecsSupported = WebCodecsVideoDecoder.isSupported;

  const [devices, setDevices] = useState<readonly AdbDaemonWebUsbDevice[]>([]);
  const [selectedDevice, setSelectedDevice] = useState<AdbDaemonWebUsbDevice | null>(null);
  const [isPairing, setIsPairing] = useState(false);
  const [pairError, setPairError] = useState<string | null>(null);

  useEffect(() => {
    if (!manager) return;

    let stopped = false;
    let observerDispose: (() => void) | undefined;

    manager
      .trackDevices()
      .then((observer) => {
        if (stopped) {
          observer.stop();
          return;
        }

        setDevices([...observer.current]);
        const removeListener = observer.onListChange((list) => {
          setDevices([...list]);
          setSelectedDevice((prev) => {
            if (!prev) return null;
            const stillPresent = list.some((d) => d.serial === prev.serial);
            return stillPresent ? prev : null;
          });
        });

        observerDispose = () => {
          removeListener();
          observer.stop();
        };
      })
      .catch((err) => {
        if (!stopped) {
          setPairError(err instanceof Error ? err.message : String(err));
        }
      });

    return () => {
      stopped = true;
      observerDispose?.();
    };
  }, [manager]);

  const handlePairDevice = async () => {
    if (!manager) return;
    setPairError(null);
    setIsPairing(true);
    try {
      const device = await manager.requestDevice();
      if (device) {
        const current = await manager.getDevices();
        setDevices(current);
      }
    } catch (err) {
      if (err instanceof Error && err.name !== "NotFoundError") {
        setPairError(err.message);
      }
    } finally {
      setIsPairing(false);
    }
  };

  if (selectedDevice) {
    return (
      <VirtualDisplayStage
        device={selectedDevice}
        onDisconnect={() => setSelectedDevice(null)}
      />
    );
  }

  return (
    <DeviceList
      devices={devices}
      isWebUsbSupported={isWebUsbSupported}
      isWebCodecsSupported={isWebCodecsSupported}
      isPairing={isPairing}
      pairError={pairError}
      onPairDevice={() => void handlePairDevice()}
      onSelectDevice={(device) => setSelectedDevice(device)}
    />
  );
}
