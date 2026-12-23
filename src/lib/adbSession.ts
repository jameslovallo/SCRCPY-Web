import { Adb, AdbDaemonTransport, type AdbServerClient } from "@yume-chan/adb";
import { AdbDaemonWebUsbDevice } from "@yume-chan/adb-daemon-webusb";
import AdbWebCredentialStore from "@yume-chan/adb-credential-web";
import { AdbScrcpyClient, AdbScrcpyExitedError } from "@yume-chan/adb-scrcpy";
import {
  AndroidKeyEventAction,
  AndroidKeyEventMeta,
  AndroidMotionEventAction,
  AndroidMotionEventButton,
  DefaultServerPath,
  ScrcpyNewDisplay,
  ScrcpyPointerId,
} from "@yume-chan/scrcpy";
import type { AndroidKeyCode } from "@yume-chan/scrcpy";
import {
  BitmapVideoFrameRenderer,
  WebCodecsVideoDecoder,
  WebGLVideoFrameRenderer,
} from "@yume-chan/scrcpy-decoder-webcodecs";
import { ReadableStream, WritableStream } from "@yume-chan/stream-extra";
import {
  getHidModifierBit,
  HID_KEYBOARD_REPORT_DESC,
  HID_MOUSE_REPORT_DESC,
  mapBrowserCodeToHidUsage,
  UHID_KEYBOARD_ID,
  UHID_MOUSE_ID,
} from "./keyMap";
import { AdbScrcpyOptions5_1, createResizeDisplayMessage } from "./scrcpy5_1";
import { getCanonicalDeviceSerial } from "./deviceId";

interface DeviceConnectionBase {
  id: string;
  deviceId: string;
  name: string;
  serial: string;
}

export type DeviceConnectionTarget =
  | (DeviceConnectionBase & {
      kind: "webusb";
      transportLabel: "USB";
      device: AdbDaemonWebUsbDevice;
    })
  | (DeviceConnectionBase & {
      kind: "server";
      transportLabel: "USB" | "Wi-Fi";
      state: AdbServerClient.ConnectionState;
      client: AdbServerClient;
      device: AdbServerClient.Device;
    });

export interface DeviceGroup {
  id: string;
  deviceId: string;
  name: string;
  serial: string;
  connections: readonly DeviceConnectionTarget[];
}

export function isConnectionReady(target: DeviceConnectionTarget): boolean {
  return target.kind === "webusb" || target.state === "device";
}

export function pickPreferredConnection(
  connections: readonly DeviceConnectionTarget[],
): DeviceConnectionTarget | null {
  const ready = connections.filter(isConnectionReady);
  return ready.find((connection) => connection.transportLabel === "USB") ?? ready[0] ?? null;
}

function connectionSortRank(target: DeviceConnectionTarget): number {
  const ready = isConnectionReady(target);
  const wireless = target.transportLabel === "Wi-Fi";
  return (ready ? 0 : 2) + (wireless ? 1 : 0);
}

export function dedupeDeviceTargets(
  targets: readonly DeviceConnectionTarget[],
): DeviceGroup[] {
  const groups = new Map<string, DeviceConnectionTarget[]>();
  for (const target of targets) {
    const key = target.deviceId || getCanonicalDeviceSerial(target.serial || target.id);
    const connections = groups.get(key);
    if (connections) {
      connections.push(target);
    } else {
      groups.set(key, [target]);
    }
  }

  return Array.from(groups, ([deviceId, connections]) => {
    const sorted = [...connections].sort(
      (a, b) => connectionSortRank(a) - connectionSortRank(b),
    );
    const named = sorted.find((connection) => connection.name) ?? sorted[0];
    return {
      id: `device:${deviceId}`,
      deviceId,
      name: named?.name || "Android Device",
      serial: deviceId,
      connections: sorted,
    };
  });
}

export type DeviceSessionMode = "control" | "mirror" | "new-display" | "desktop";

export type SessionPhase =
  | "connecting-usb"
  | "connecting-bridge"
  | "authenticating"
  | "pushing-server"
  | "starting-scrcpy"
  | "streaming"
  | "error";

export interface VirtualDisplayDimensions {
  width: number;
  height: number;
}

export function normalizeDisplaySize(rawWidth: number, rawHeight: number): VirtualDisplayDimensions {
  const maxEdge = 1920;
  let w = Math.max(320, Math.floor(rawWidth));
  let h = Math.max(240, Math.floor(rawHeight));

  if (w > maxEdge || h > maxEdge) {
    const scale = Math.min(maxEdge / w, maxEdge / h);
    w = Math.floor(w * scale);
    h = Math.floor(h * scale);
  }

  // Align to multiples of 8 for broad hardware H.264 encoder compatibility
  const alignedW = Math.max(320, Math.floor(w / 8) * 8);
  const alignedH = Math.max(240, Math.floor(h / 8) * 8);
  return { width: alignedW, height: alignedH };
}

export interface ScrcpySessionCallbacks {
  onPhaseChange: (phase: SessionPhase, detail?: string) => void;
  onVideoSizeChange: (width: number, height: number) => void;
  onExit: (reason?: string) => void;
}

export class ScrcpyVirtualDisplaySession {
  #adb?: Adb;
  #client?: AdbScrcpyClient<AdbScrcpyOptions5_1<boolean>>;
  #decoder?: WebCodecsVideoDecoder;
  #disposed = false;
  #videoWidth: number;
  #videoHeight: number;
  #lastRequestedResize: VirtualDisplayDimensions;
  #hidModifiers = 0;
  #hidKeys = new Set<number>();
  #uhidCreated = false;
  #uhidMouseCreated = false;
  #hidMouseButtons = 0;
  #sessionMode: DeviceSessionMode = "desktop";

  constructor(initialSize: VirtualDisplayDimensions) {
    this.#videoWidth = initialSize.width;
    this.#videoHeight = initialSize.height;
    this.#lastRequestedResize = initialSize;
  }

  get videoWidth(): number {
    return this.#videoWidth;
  }

  get videoHeight(): number {
    return this.#videoHeight;
  }

  async start(
    target: DeviceConnectionTarget,
    canvas: HTMLCanvasElement | null,
    initialSize: VirtualDisplayDimensions,
    callbacks: ScrcpySessionCallbacks,
    startApp?: string,
    sessionMode: DeviceSessionMode = "desktop",
  ): Promise<void> {
    const appToLaunch = startApp?.trim() || undefined;
    const effectiveMode: DeviceSessionMode = appToLaunch ? "desktop" : sessionMode;
    this.#sessionMode = effectiveMode;

    if (effectiveMode !== "control" && !WebCodecsVideoDecoder.isSupported) {
      throw new Error(
        "WebCodecs VideoDecoder is not supported in this browser. Use a current Chromium or Firefox browser over HTTPS or localhost.",
      );
    }
    if (effectiveMode !== "control" && !canvas) {
      throw new Error("Video canvas is unavailable.");
    }

    try {
      let adb: Adb;
      if (target.kind === "webusb") {
        callbacks.onPhaseChange("connecting-usb", "Opening USB interface...");
        const connection = await target.device.connect();
        if (this.#disposed) {
          await connection.writable.close().catch(() => {});
          return;
        }

        callbacks.onPhaseChange(
          "authenticating",
          "Authenticating ADB — accept the USB debugging prompt on your device if shown.",
        );
        const credentialStore = new AdbWebCredentialStore("ScrcpyWeb");
        const transport = await AdbDaemonTransport.authenticate({
          serial: target.device.serial,
          connection,
          credentialStore,
        });

        adb = new Adb(transport);
      } else {
        callbacks.onPhaseChange("connecting-bridge", "Connecting via local ADB bridge...");
        adb = await target.client.createAdb({
          transportId: target.device.transportId,
        });
      }

      this.#adb = adb;

      if (this.#disposed) {
        await adb.close().catch(() => {});
        return;
      }

      callbacks.onPhaseChange("pushing-server", "Uploading scrcpy server...");
      const serverResp = await fetch(`${import.meta.env.BASE_URL}scrcpy-server-5.1.bin`);
      if (!serverResp.ok) {
        throw new Error(`Failed to load scrcpy server binary (${serverResp.status}).`);
      }
      const serverBytes = new Uint8Array(await serverResp.arrayBuffer());

      await AdbScrcpyClient.pushServer(
        adb,
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(serverBytes);
            controller.close();
          },
        }),
        DefaultServerPath,
      );

      if (this.#disposed) {
        await adb.close().catch(() => {});
        return;
      }

      const startMessage =
        effectiveMode === "control"
          ? "Starting keyboard and mouse forwarding..."
          : effectiveMode === "mirror"
            ? "Starting display mirror..."
            : effectiveMode === "new-display"
              ? "Starting new virtual display..."
              : `Launching virtual display (${initialSize.width}×${initialSize.height})...`;
      callbacks.onPhaseChange("starting-scrcpy", startMessage);

      const isDesktop = effectiveMode === "desktop";
      const isNewDisplay = effectiveMode === "new-display";
      const isControlOnly = effectiveMode === "control";

      const options = isControlOnly
        ? new AdbScrcpyOptions5_1<boolean>({
            flexDisplay: false,
            tunnelForward: target.kind === "server",
            video: false,
            audio: false,
            control: true,
            sendDeviceMeta: false,
            stayAwake: true,
            clipboardAutosync: false,
          })
        : new AdbScrcpyOptions5_1<boolean>({
            ...(isDesktop
              ? {
                  newDisplay: new ScrcpyNewDisplay(initialSize.width, initialSize.height),
                  vdDestroyContent: true,
                  vdSystemDecorations: !appToLaunch,
                }
              : isNewDisplay
                ? {
                    newDisplay: ScrcpyNewDisplay.Default,
                    vdDestroyContent: true,
                    vdSystemDecorations: true,
                  }
                : {}),
            flexDisplay: isDesktop,
            tunnelForward: target.kind === "server",
            video: true,
            audio: false,
            control: true,
            videoCodec: "h264",
            videoBitRate: 8_000_000,
            maxFps: 60,
            stayAwake: true,
            clipboardAutosync: false,
            onSessionSize: (width, height) => {
              if (width > 0 && height > 0) {
                this.#videoWidth = width;
                this.#videoHeight = height;
                callbacks.onVideoSizeChange(width, height);
              }
            },
          });

      const client = await AdbScrcpyClient.start(adb, DefaultServerPath, options);
      this.#client = client;

      if (this.#disposed) {
        await client.close().catch(() => {});
        await adb.close().catch(() => {});
        return;
      }

      const serverLogs: string[] = [];
      client.output
        .pipeTo(
          new WritableStream<string>({
            write(line) {
              serverLogs.push(line);
              if (serverLogs.length > 30) {
                serverLogs.shift();
              }
              if (line.includes("ERROR:") || line.includes("Exception")) {
                console.error("[scrcpy-server]", line);
              } else if (line.includes("WARN:")) {
                console.warn("[scrcpy-server]", line);
              }
            },
          }),
        )
        .catch(() => {});

      if (options.uHidOutput) {
        options.uHidOutput
          .pipeTo(new WritableStream({ write() {} }))
          .catch(() => {});
      }

      if (client.controller) {
        await client.controller
          .uHidCreate({
            id: UHID_KEYBOARD_ID,
            vendorId: 0,
            productId: 0,
            name: "scrcpy",
            data: HID_KEYBOARD_REPORT_DESC,
          })
          .then(() => {
            this.#uhidCreated = true;
          })
          .catch((err) => {
            console.error("[scrcpy] uHidCreate keyboard failed:", err);
          });

        if (isControlOnly) {
          await client.controller
            .uHidCreate({
              id: UHID_MOUSE_ID,
              vendorId: 0,
              productId: 0,
              name: "scrcpy",
              data: HID_MOUSE_REPORT_DESC,
            })
            .then(() => {
              this.#uhidMouseCreated = true;
            })
            .catch((err) => {
              console.error("[scrcpy] uHidCreate mouse failed:", err);
            });
        }
      }

      if (isControlOnly) {
        if (!client.controller) {
          throw new Error("Scrcpy control channel is unavailable.");
        }
        callbacks.onPhaseChange("streaming");
      } else {
        const videoStream = await client.videoStream;
        if (!videoStream) {
          throw new Error("Scrcpy video stream is unavailable.");
        }

        if (appToLaunch) {
          if (!client.controller) {
            throw new Error("Scrcpy control is unavailable; cannot start the selected app.");
          }
          try {
            await client.controller.startApp(appToLaunch);
          } catch (error) {
            const reason = error instanceof Error ? error.message : String(error);
            throw new Error(`Could not launch ${appToLaunch}: ${reason}`);
          }
        }

        const renderer = WebGLVideoFrameRenderer.isSupported
          ? new WebGLVideoFrameRenderer(canvas!)
          : new BitmapVideoFrameRenderer(canvas!);

        const decoder = new WebCodecsVideoDecoder({
          codec: videoStream.metadata.codec,
          renderer,
        });
        this.#decoder = decoder;

        decoder.sizeChanged(({ width, height }) => {
          if (width > 0 && height > 0) {
            this.#videoWidth = width;
            this.#videoHeight = height;
            callbacks.onVideoSizeChange(width, height);
          }
        });

        callbacks.onPhaseChange("streaming");

        videoStream.stream
          .pipeTo(decoder.writable)
          .catch((err) => {
            if (!this.#disposed) {
              const msg = err instanceof Error ? err.message : String(err);
              callbacks.onExit(msg);
            }
          });
      }

      client.exited
        .then(() => {
          if (!this.#disposed) {
            const lastLog = serverLogs[serverLogs.length - 1];
            callbacks.onExit(lastLog || "Scrcpy session ended.");
          }
        })
        .catch((err) => {
          if (!this.#disposed) {
            const msg = err instanceof Error ? err.message : String(err);
            callbacks.onExit(msg);
          }
        });
    } catch (error) {
      if (this.#disposed) {
        return;
      }

      if (error instanceof AdbDaemonWebUsbDevice.DeviceBusyError) {
        throw new Error(
          "USB interface is busy. Stop desktop adb ('adb kill-server') or close other apps using this phone, then retry.",
        );
      }

      if (error instanceof AdbScrcpyExitedError) {
        const reason = error.output.filter(Boolean).slice(-3).join(" | ");
        throw new Error(reason || "scrcpy server exited unexpectedly.");
      }

      throw error instanceof Error ? error : new Error(String(error));
    }
  }

  async resizeDisplay(width: number, height: number): Promise<void> {
    if (this.#disposed || this.#sessionMode !== "desktop" || !this.#client?.controller) {
      return;
    }

    const normalized = normalizeDisplaySize(width, height);
    if (
      normalized.width === this.#lastRequestedResize.width &&
      normalized.height === this.#lastRequestedResize.height
    ) {
      return;
    }

    this.#lastRequestedResize = normalized;
    const message = createResizeDisplayMessage(normalized.width, normalized.height);
    await this.#client.controller.write(message).catch((err) => {
      console.error("[scrcpy] resizeDisplay failed:", err);
    });
  }

  async injectTouch(params: {
    action: AndroidMotionEventAction;
    pointerX: number;
    pointerY: number;
    pressure: number;
    actionButton: AndroidMotionEventButton;
    buttons: number;
  }): Promise<void> {
    const controller = this.#client?.controller;
    if (!controller || this.#disposed) {
      return;
    }

    await controller
      .injectTouch({
        action: params.action,
        pointerId: ScrcpyPointerId.Mouse,
        pointerX: Math.max(0, Math.min(this.#videoWidth, Math.round(params.pointerX))),
        pointerY: Math.max(0, Math.min(this.#videoHeight, Math.round(params.pointerY))),
        videoWidth: this.#videoWidth,
        videoHeight: this.#videoHeight,
        pressure: params.pressure,
        actionButton: params.actionButton,
        buttons: params.buttons,
      })
      .catch((err) => {
        console.error("[scrcpy] injectTouch failed:", err);
      });
  }

  async injectScroll(params: {
    pointerX: number;
    pointerY: number;
    scrollX: number;
    scrollY: number;
    buttons: number;
  }): Promise<void> {
    const controller = this.#client?.controller;
    if (!controller || this.#disposed) {
      return;
    }

    await controller
      .injectScroll({
        pointerX: Math.max(0, Math.min(this.#videoWidth, Math.round(params.pointerX))),
        pointerY: Math.max(0, Math.min(this.#videoHeight, Math.round(params.pointerY))),
        videoWidth: this.#videoWidth,
        videoHeight: this.#videoHeight,
        scrollX: Math.max(-1, Math.min(1, params.scrollX)),
        scrollY: Math.max(-1, Math.min(1, params.scrollY)),
        buttons: params.buttons,
      })
      .catch((err) => {
        console.error("[scrcpy] injectScroll failed:", err);
      });
  }

  async injectKeyCode(
    action: AndroidKeyEventAction,
    keyCode: AndroidKeyCode,
    metaState: AndroidKeyEventMeta = AndroidKeyEventMeta.None,
    repeat = 0,
  ): Promise<void> {
    const controller = this.#client?.controller;
    if (!controller || this.#disposed) {
      return;
    }

    await controller
      .injectKeyCode({
        action,
        keyCode,
        repeat,
        metaState,
      })
      .catch((err) => {
        console.error("[scrcpy] injectKeyCode failed:", err);
      });
  }

  async pressNavKey(keyCode: AndroidKeyCode): Promise<void> {
    await this.injectKeyCode(AndroidKeyEventAction.Down, keyCode);
    await this.injectKeyCode(AndroidKeyEventAction.Up, keyCode);
  }

  async backOrScreenOn(action: AndroidKeyEventAction): Promise<void> {
    const controller = this.#client?.controller;
    if (!controller || this.#disposed) {
      return;
    }

    await controller.backOrScreenOn(action).catch((err) => {
      console.error("[scrcpy] backOrScreenOn failed:", err);
    });
  }

  async expandNotificationPanel(): Promise<void> {
    const controller = this.#client?.controller;
    if (!controller || this.#disposed) {
      return;
    }

    await controller.expandNotificationPanel().catch((err) => {
      console.error("[scrcpy] expandNotificationPanel failed:", err);
    });
  }

  async #sendHidReport(): Promise<void> {
    const controller = this.#client?.controller;
    if (!controller || this.#disposed || !this.#uhidCreated) {
      return;
    }

    const report = new Uint8Array(8);
    report[0] = this.#hidModifiers;
    let i = 2;
    for (const usage of this.#hidKeys) {
      if (i >= 8) break;
      report[i++] = usage;
    }

    await controller
      .uHidInput({
        id: UHID_KEYBOARD_ID,
        data: report,
      })
      .catch((err) => {
        console.error("[scrcpy] uHidInput failed:", err);
      });
  }

  sendHidKey(code: string, pressed: boolean): boolean {
    if (!this.#uhidCreated || this.#disposed) {
      return false;
    }

    const modBit = getHidModifierBit(code);
    if (modBit !== undefined) {
      const next = pressed ? this.#hidModifiers | modBit : this.#hidModifiers & ~modBit;
      if (next !== this.#hidModifiers) {
        this.#hidModifiers = next;
        void this.#sendHidReport();
      }
      return true;
    }

    const usage = mapBrowserCodeToHidUsage(code);
    if (usage === undefined) {
      return false;
    }

    if (pressed) {
      if (!this.#hidKeys.has(usage) && this.#hidKeys.size < 6) {
        this.#hidKeys.add(usage);
        void this.#sendHidReport();
      }
    } else if (this.#hidKeys.delete(usage)) {
      void this.#sendHidReport();
    }
    return true;
  }

  releaseAllHidKeys(): void {
    if (this.#hidModifiers === 0 && this.#hidKeys.size === 0) {
      return;
    }
    this.#hidModifiers = 0;
    this.#hidKeys.clear();
    void this.#sendHidReport();
  }

  async #sendHidMouseReport(
    buttons: number,
    dx: number,
    dy: number,
    vScroll: number,
    hScroll: number,
  ): Promise<void> {
    const controller = this.#client?.controller;
    if (!controller || this.#disposed || !this.#uhidMouseCreated) {
      return;
    }

    const report = new Uint8Array(5);
    const view = new DataView(report.buffer);
    view.setUint8(0, buttons & 0x1f);
    view.setInt8(1, Math.max(-127, Math.min(127, dx)));
    view.setInt8(2, Math.max(-127, Math.min(127, dy)));
    view.setInt8(3, Math.max(-127, Math.min(127, vScroll)));
    view.setInt8(4, Math.max(-127, Math.min(127, hScroll)));

    await controller
      .uHidInput({
        id: UHID_MOUSE_ID,
        data: report,
      })
      .catch((err) => {
        console.error("[scrcpy] uHidInput mouse failed:", err);
      });
  }

  sendHidMouse(
    buttons: number,
    dx: number,
    dy: number,
    vScroll = 0,
    hScroll = 0,
  ): void {
    if (!this.#uhidMouseCreated || this.#disposed) {
      return;
    }

    const nextButtons = buttons & 0x1f;
    let remX = Math.trunc(dx);
    let remY = Math.trunc(dy);
    let remV = Math.trunc(vScroll);
    let remH = Math.trunc(hScroll);

    const hasMotion = remX !== 0 || remY !== 0 || remV !== 0 || remH !== 0;
    if (!hasMotion && nextButtons === this.#hidMouseButtons) {
      return;
    }
    this.#hidMouseButtons = nextButtons;

    if (!hasMotion) {
      void this.#sendHidMouseReport(nextButtons, 0, 0, 0, 0);
      return;
    }

    while (remX !== 0 || remY !== 0 || remV !== 0 || remH !== 0) {
      const stepX = Math.max(-127, Math.min(127, remX));
      const stepY = Math.max(-127, Math.min(127, remY));
      const stepV = Math.max(-127, Math.min(127, remV));
      const stepH = Math.max(-127, Math.min(127, remH));
      remX -= stepX;
      remY -= stepY;
      remV -= stepV;
      remH -= stepH;
      void this.#sendHidMouseReport(nextButtons, stepX, stepY, stepV, stepH);
    }
  }

  releaseAllHidMouse(): void {
    if (!this.#uhidMouseCreated || this.#hidMouseButtons === 0) {
      return;
    }
    this.#hidMouseButtons = 0;
    void this.#sendHidMouseReport(0, 0, 0, 0, 0);
  }

  async dispose(): Promise<void> {
    if (this.#disposed) {
      return;
    }
    this.#disposed = true;

    try {
      this.#decoder?.dispose();
    } catch {
      // Ignore cleanup errors
    }
    this.#decoder = undefined;

    if (this.#client) {
      if (this.#uhidCreated && this.#client.controller) {
        this.#uhidCreated = false;
        await this.#client.controller.uHidDestroy(UHID_KEYBOARD_ID).catch(() => {});
      }
      if (this.#uhidMouseCreated && this.#client.controller) {
        this.#uhidMouseCreated = false;
        await this.#client.controller.uHidDestroy(UHID_MOUSE_ID).catch(() => {});
      }
      await this.#client.close().catch(() => {});
      this.#client = undefined;
    }

    if (this.#adb) {
      await this.#adb.close().catch(() => {});
      this.#adb = undefined;
    }
  }
}
