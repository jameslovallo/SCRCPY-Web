import { useEffect, useRef, useState } from "react";
import type { AdbServerClient } from "@yume-chan/adb";
import QRCode from "qrcode";
import { CheckCircle2, RotateCw, X } from "lucide-react";

const MDNS_POLL_INTERVAL_MS = 1000;
const CONNECT_FOLLOWUP_ATTEMPTS = 5;
const AUTO_CLOSE_DELAY_MS = 1400;
const ALPHANUM = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";

type PairStatus = "initializing" | "waiting" | "pairing" | "paired" | "no-mdns" | "error";

interface PairCredentials {
  serviceName: string;
  password: string;
  qrText: string;
}

function randomToken(length: number): string {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = "";
  for (let i = 0; i < length; i += 1) {
    out += ALPHANUM[bytes[i] % ALPHANUM.length];
  }
  return out;
}

function createPairCredentials(): PairCredentials {
  const serviceName = `ADB_WIFI_${randomToken(10)}`;
  const password = randomToken(12);
  return {
    serviceName,
    password,
    qrText: `WIFI:T:ADB;S:${serviceName};P:${password};;`,
  };
}

function normalizeServiceType(service: string): string {
  return service.trim().replace(/\.$/, "");
}

function extractHost(address: string): string {
  const trimmed = address.trim();
  if (trimmed.startsWith("[")) {
    const close = trimmed.indexOf("]");
    return close === -1 ? trimmed : trimmed.slice(0, close + 1);
  }
  const colon = trimmed.lastIndexOf(":");
  return colon === -1 ? trimmed : trimmed.slice(0, colon);
}

interface WirelessPairModalProps {
  adbClient: AdbServerClient | null;
  onClose: () => void;
}

export function WirelessPairModal({ adbClient, onClose }: WirelessPairModalProps) {
  const [attempt, setAttempt] = useState(0);
  const [credentials, setCredentials] = useState<PairCredentials>(() => createPairCredentials());
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [status, setStatus] = useState<PairStatus>("initializing");
  const [statusDetail, setStatusDetail] = useState<string>("");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onCloseRef.current();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  useEffect(() => {
    const nextCredentials = createPairCredentials();
    setCredentials(nextCredentials);
    setQrDataUrl(null);
    setStatus("initializing");
    setStatusDetail("");
    setErrorMessage(null);

    let cancelled = false;
    let pollTimer: number | null = null;
    let closeTimer: number | null = null;

    const clearTimers = () => {
      if (pollTimer !== null) {
        window.clearTimeout(pollTimer);
        pollTimer = null;
      }
      if (closeTimer !== null) {
        window.clearTimeout(closeTimer);
        closeTimer = null;
      }
    };

    void (async () => {
      try {
        const dataUrl = await QRCode.toDataURL(nextCredentials.qrText, {
          width: 240,
          margin: 2,
          errorCorrectionLevel: "M",
          color: {
            dark: "#0B0F17",
            light: "#FFFFFF",
          },
        });
        if (cancelled) return;
        setQrDataUrl(dataUrl);
      } catch (err) {
        if (cancelled) return;
        setStatus("error");
        setErrorMessage(err instanceof Error ? err.message : "Could not generate QR code.");
        return;
      }

      if (!adbClient) {
        setStatus("error");
        setErrorMessage("Local ADB bridge is not connected.");
        return;
      }

      let mdnsAvailable = false;
      try {
        mdnsAvailable = await adbClient.mDns.check();
      } catch {
        mdnsAvailable = false;
      }
      if (cancelled) return;

      if (!mdnsAvailable) {
        setStatus("no-mdns");
        return;
      }

      setStatus("waiting");

      const tryConnectAfterPair = async (pairedAddress: string) => {
        const pairedHost = extractHost(pairedAddress);
        for (let i = 0; i < CONNECT_FOLLOWUP_ATTEMPTS; i += 1) {
          if (cancelled) return;
          try {
            const services = await adbClient.mDns.getServices();
            const match = services.find((entry) => {
              if (!entry.service || !entry.address) return false;
              return (
                normalizeServiceType(entry.service) === "_adb-tls-connect._tcp" &&
                extractHost(entry.address) === pairedHost
              );
            });
            if (match?.address) {
              await adbClient.wireless.connect(match.address.trim()).catch(() => {
                // Already connected or auto-connected by host adb mDNS
              });
              return;
            }
          } catch {
            // Host adb may already have auto-connected the device
          }
          await new Promise((resolve) => window.setTimeout(resolve, 750));
        }
      };

      const pollServices = async () => {
        if (cancelled) return;
        try {
          const services = await adbClient.mDns.getServices();
          if (cancelled) return;

          const match = services.find((entry) => {
            if (!entry.name || !entry.service || !entry.address) return false;
            return (
              normalizeServiceType(entry.service) === "_adb-tls-pairing._tcp" &&
              entry.name.trim() === nextCredentials.serviceName
            );
          });

          if (match?.address) {
            const address = match.address.trim();
            setStatus("pairing");
            setStatusDetail(address);
            try {
              await adbClient.wireless.pair(address, nextCredentials.password);
              if (cancelled) return;
              setStatus("paired");
              setStatusDetail(address);
              void tryConnectAfterPair(address);
              closeTimer = window.setTimeout(() => {
                if (!cancelled) {
                  onCloseRef.current();
                }
              }, AUTO_CLOSE_DELAY_MS);
            } catch (err) {
              if (cancelled) return;
              setStatus("error");
              setErrorMessage(
                err instanceof Error ? err.message : "Wireless pairing failed.",
              );
            }
            return;
          }
        } catch (err) {
          if (cancelled) return;
          setStatus("error");
          setErrorMessage(
            err instanceof Error ? err.message : "Could not query mDNS services from adb.",
          );
          return;
        }

        if (!cancelled) {
          pollTimer = window.setTimeout(() => {
            void pollServices();
          }, MDNS_POLL_INTERVAL_MS);
        }
      };

      void pollServices();
    })();

    return () => {
      cancelled = true;
      clearTimers();
    };
  }, [adbClient, attempt]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="wireless-pair-title"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
    >
      <div
        onClick={(event) => event.stopPropagation()}
        className="w-full max-w-sm rounded-2xl border border-slate-700/80 bg-[#131A26] p-6 shadow-2xl shadow-black/60"
      >
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h2
              id="wireless-pair-title"
              className="text-base font-semibold tracking-tight text-slate-100"
            >
              Pair Wireless Device
            </h2>
            <p className="mt-1 text-xs text-slate-400">
              Developer options → Wireless debugging → Pair device with QR code
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close pairing dialog"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-800 hover:text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-5 flex flex-col items-center">
          <div className="flex h-[256px] w-[256px] items-center justify-center rounded-xl bg-white p-2 shadow-inner">
            {status === "paired" ? (
              <div className="flex flex-col items-center gap-2 text-center px-4">
                <CheckCircle2 className="h-12 w-12 text-emerald-600" />
                <p className="text-sm font-medium text-slate-900">Device paired</p>
                {statusDetail && (
                  <p className="text-xs text-slate-500 font-mono">{statusDetail}</p>
                )}
              </div>
            ) : qrDataUrl ? (
              <img
                src={qrDataUrl}
                alt={`Android wireless debugging QR code for ${credentials.serviceName}`}
                className="h-full w-full select-none"
                draggable={false}
              />
            ) : (
              <div className="h-7 w-7 rounded-full border-2 border-slate-300 border-t-blue-600 animate-spin" />
            )}
          </div>

          <div className="mt-4 min-h-[2.5rem] text-center text-xs text-slate-400">
            {status === "initializing" && <p>Preparing pairing code...</p>}
            {status === "waiting" && (
              <p className="inline-flex items-center gap-2">
                <span className="h-3 w-3 rounded-full border-2 border-slate-600 border-t-blue-400 animate-spin" />
                <span>Waiting for device to scan QR code...</span>
              </p>
            )}
            {status === "pairing" && (
              <p className="inline-flex items-center gap-2 text-blue-300">
                <span className="h-3 w-3 rounded-full border-2 border-blue-800 border-t-blue-300 animate-spin" />
                <span>Pairing with {statusDetail}...</span>
              </p>
            )}
            {status === "paired" && (
              <p className="text-emerald-300">Connected devices will update automatically.</p>
            )}
            {status === "no-mdns" && (
              <p className="text-amber-200">
                mDNS discovery is unavailable on the host ADB server, so scanning cannot
                auto-pair. Pair with a 6-digit code via{" "}
                <span className="font-mono text-amber-100">adb pair</span> or enable mDNS.
              </p>
            )}
            {status === "error" && (
              <p className="text-red-200 break-words">
                {errorMessage || "Wireless pairing failed."}
              </p>
            )}
          </div>

          {(status === "error" || status === "no-mdns") && (
            <button
              type="button"
              onClick={() => setAttempt((n) => n + 1)}
              className="mt-3 inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-800/80 px-3.5 py-2 text-xs font-medium text-slate-100 transition-colors hover:bg-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            >
              <RotateCw className="h-3.5 w-3.5" />
              <span>Generate New Code</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
