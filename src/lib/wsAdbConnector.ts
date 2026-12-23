import { AdbReverseNotSupportedError, AdbServerClient } from "@yume-chan/adb";
import {
  MaybeConsumable,
  ReadableStream,
} from "@yume-chan/stream-extra";

export const DEFAULT_ADB_BRIDGE_URL = "ws://127.0.0.1:8037";

export function normalizeBridgeUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error("Enter a WebSocket bridge URL (for example, ws://127.0.0.1:8037).");
  }
  const withScheme = trimmed.includes("://") ? trimmed : `ws://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    throw new Error("Invalid WebSocket URL. Expected ws:// or wss://.");
  }
  if (parsed.protocol !== "ws:" && parsed.protocol !== "wss:") {
    throw new Error("Bridge URL must use ws:// or wss://.");
  }
  return parsed.toString();
}

export function isRemoteBridgeUrl(raw: string): boolean {
  try {
    const normalized = normalizeBridgeUrl(raw);
    const hostname = new URL(normalized).hostname.toLowerCase();
    return hostname !== "127.0.0.1" && hostname !== "localhost" && hostname !== "::1";
  } catch {
    return false;
  }
}

export function formatBridgeHost(raw: string): string {
  try {
    const parsed = new URL(normalizeBridgeUrl(raw));
    return parsed.host || raw;
  } catch {
    return raw;
  }
}

export class WebSocketAdbServerConnector implements AdbServerClient.ServerConnector {
  readonly url: string;
  didOpen = false;

  constructor(url: string) {
    this.url = normalizeBridgeUrl(url);
  }

  async connect(
    options?: AdbServerClient.ServerConnectionOptions,
  ): Promise<AdbServerClient.ServerConnection> {
    if (options?.signal?.aborted) {
      throw new Error("Connection aborted.");
    }

    this.didOpen = false;
    const ws = new WebSocket(this.url);
    ws.binaryType = "arraybuffer";

    let resolveClosed!: () => void;
    const closed = new Promise<undefined>((resolve) => {
      resolveClosed = () => resolve(undefined);
    });

    const signal = options?.signal;
    const onAbort = () => {
      if (ws.readyState === WebSocket.CONNECTING || ws.readyState === WebSocket.OPEN) {
        ws.close();
      }
    };
    signal?.addEventListener("abort", onAbort);

    await new Promise<void>((resolve, reject) => {
      const handleOpen = () => {
        this.didOpen = true;
        cleanup();
        resolve();
      };
      const handleError = () => {
        cleanup();
        reject(
          new Error(
            `Cannot reach ADB bridge at ${this.url}. Start the local bridge and ensure system adb is running.`,
          ),
        );
      };
      const handleClose = () => {
        cleanup();
        reject(new Error(`ADB bridge closed the connection (${this.url}).`));
      };
      const cleanup = () => {
        ws.removeEventListener("open", handleOpen);
        ws.removeEventListener("error", handleError);
        ws.removeEventListener("close", handleClose);
      };

      ws.addEventListener("open", handleOpen, { once: true });
      ws.addEventListener("error", handleError, { once: true });
      ws.addEventListener("close", handleClose, { once: true });
    }).catch((err) => {
      signal?.removeEventListener("abort", onAbort);
      resolveClosed();
      throw err;
    });

    let streamClosed = false;

    const readable = new ReadableStream<Uint8Array>({
      start(controller) {
        ws.addEventListener("message", (event) => {
          if (streamClosed) return;
          if (event.data instanceof ArrayBuffer) {
            controller.enqueue(new Uint8Array(event.data));
          }
        });
        ws.addEventListener("close", (event) => {
          signal?.removeEventListener("abort", onAbort);
          resolveClosed();
          if (event.code !== 1000 && event.code !== 1005) {
            console.warn("[adb-bridge] WebSocket closed:", event.code, event.reason);
          }
          if (!streamClosed) {
            streamClosed = true;
            try {
              controller.close();
            } catch {
              // Already closed or errored
            }
          }
        });
        ws.addEventListener("error", () => {
          signal?.removeEventListener("abort", onAbort);
          resolveClosed();
          if (!streamClosed) {
            streamClosed = true;
            try {
              controller.error(new Error("WebSocket connection error."));
            } catch {
              // Already closed or errored
            }
          }
        });
      },
      cancel(reason) {
        if (reason !== undefined) {
          console.warn("[adb-bridge] Readable stream canceled:", reason);
        }
        streamClosed = true;
        if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
          ws.close();
        }
      },
    });

    const writable = new MaybeConsumable.WritableStream<Uint8Array>({
      write(chunk) {
        if (ws.readyState !== WebSocket.OPEN) {
          throw new Error("ADB bridge socket is closed.");
        }
        const payload =
          chunk.buffer instanceof ArrayBuffer
            ? new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength)
            : chunk.slice();
        ws.send(payload);
      },
      close() {
        if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
          ws.close();
        }
      },
      abort() {
        if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
          ws.close();
        }
      },
    });

    return {
      readable,
      writable,
      closed,
      close() {
        if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
          ws.close();
        }
      },
    };
  }

  addReverseTunnel(): never {
    throw new AdbReverseNotSupportedError();
  }

  removeReverseTunnel(): void {
    // Reverse tunnels are not supported over the WebSocket bridge; forward tunneling is used.
  }

  clearReverseTunnels(): void {
    // Reverse tunnels are not supported over the WebSocket bridge; forward tunneling is used.
  }
}
