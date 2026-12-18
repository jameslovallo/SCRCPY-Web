import { Adb, AdbDaemonTransport } from "@yume-chan/adb";
import { AdbDaemonWebUsbDevice } from "@yume-chan/adb-daemon-webusb";
import AdbWebCredentialStore from "@yume-chan/adb-credential-web";
import { ReadableStream } from "@yume-chan/stream-extra";
import type { DeviceConnectionTarget } from "./adbSession";

/**
 * The on-device helper is built from helper/src/com/scrcpyweb/apphelper/AppHelper.java
 * with helper/build.sh. It runs through `app_process` as the shell user and asks
 * `PackageManager` for labels and rendered launcher icons, which `pm` cannot provide.
 */
const HELPER_DEX_FILE = "adb-app-helper.dex";
const HELPER_CLASS = "com.scrcpyweb.apphelper.AppHelper";
const HELPER_REMOTE_PREFIX = "/data/local/tmp/scrcpyweb-app-helper-";
const ICON_SIZE = 128;

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const PNG_IEND = [0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82];

export interface InstalledApp {
  packageName: string;
  label: string;
  system: boolean;
}

export interface InstalledAppsSession {
  listApps(signal?: AbortSignal): Promise<InstalledApp[]>;
  getIcon(packageName: string, signal?: AbortSignal): Promise<Uint8Array>;
  close(): Promise<void>;
}

let helperDexPromise: Promise<Uint8Array> | null = null;

function loadHelperDex(): Promise<Uint8Array> {
  if (!helperDexPromise) {
    helperDexPromise = fetch(`${import.meta.env.BASE_URL}${HELPER_DEX_FILE}`)
      .then(async (response) => {
        if (!response.ok) {
          throw new Error(`Failed to load the app helper (${response.status}).`);
        }
        return new Uint8Array(await response.arrayBuffer());
      })
      .catch((error) => {
        helperDexPromise = null;
        throw error;
      });
  }
  return helperDexPromise;
}

function fnv1a(bytes: Uint8Array): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i += 1) {
    hash ^= bytes[i];
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new DOMException("Aborted", "AbortError");
  }
}

async function openAdb(target: DeviceConnectionTarget): Promise<Adb> {
  if (target.kind === "webusb") {
    const connection = await target.device.connect();
    try {
      const credentialStore = new AdbWebCredentialStore("ScrcpyWeb");
      const transport = await AdbDaemonTransport.authenticate({
        serial: target.device.serial,
        connection,
        credentialStore,
      });
      return new Adb(transport);
    } catch (error) {
      await connection.writable.close().catch(() => {});
      throw error;
    }
  }

  return target.client.createAdb({ transportId: target.device.transportId });
}

async function ensureHelper(adb: Adb, signal?: AbortSignal): Promise<string> {
  const dex = await loadHelperDex();
  throwIfAborted(signal);

  const remotePath = `${HELPER_REMOTE_PREFIX}${fnv1a(dex)}.dex`;
  const check = await adb.subprocess.noneProtocol.spawnWaitText([
    "test",
    "-f",
    remotePath,
    "&&",
    "echo",
    "present",
    "||",
    "echo",
    "missing",
  ]);
  throwIfAborted(signal);

  if (check.trim() === "present") {
    return remotePath;
  }

  const sync = await adb.sync();
  try {
    await sync.write({
      filename: remotePath,
      file: new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(dex);
          controller.close();
        },
      }),
      permission: 0o644,
    });
  } finally {
    await sync.dispose().catch(() => {});
  }

  throwIfAborted(signal);
  return remotePath;
}

function extractPng(bytes: Uint8Array): Uint8Array | null {
  let start = -1;
  outer: for (let i = 0; i <= bytes.length - PNG_SIGNATURE.length; i += 1) {
    for (let j = 0; j < PNG_SIGNATURE.length; j += 1) {
      if (bytes[i + j] !== PNG_SIGNATURE[j]) {
        continue outer;
      }
    }
    start = i;
    break;
  }
  if (start === -1) {
    return null;
  }

  let end = bytes.length;
  for (let i = start + PNG_SIGNATURE.length; i <= bytes.length - PNG_IEND.length; i += 1) {
    let matches = true;
    for (let j = 0; j < PNG_IEND.length; j += 1) {
      if (bytes[i + j] !== PNG_IEND[j]) {
        matches = false;
        break;
      }
    }
    if (matches) {
      end = i + PNG_IEND.length;
      break;
    }
  }

  return bytes.slice(start, end);
}

function parseLaunchableApps(output: string): InstalledApp[] {
  const apps: InstalledApp[] = [];
  const seen = new Set<string>();

  for (const line of output.split("\n")) {
    const parts = line.split("\t");
    if (parts.length < 3) {
      continue;
    }

    const packageName = parts[0]?.trim() ?? "";
    if (!/^[A-Za-z0-9_]+(\.[A-Za-z0-9_]+)+$/.test(packageName) || seen.has(packageName)) {
      continue;
    }

    const label = parts.slice(2).join("\t").trim() || packageName;
    seen.add(packageName);
    apps.push({
      packageName,
      label,
      system: parts[1]?.trim() === "1",
    });
  }

  return apps;
}

export async function openInstalledAppsSession(
  target: DeviceConnectionTarget,
  signal?: AbortSignal,
): Promise<InstalledAppsSession> {
  throwIfAborted(signal);

  let adb: Adb;
  try {
    adb = await openAdb(target);
  } catch (error) {
    if (error instanceof AdbDaemonWebUsbDevice.DeviceBusyError) {
      throw new Error(
        "USB interface is busy. Stop desktop adb ('adb kill-server') or close other apps using this phone, then retry.",
      );
    }
    throw error instanceof Error ? error : new Error(String(error));
  }

  let closed = false;
  const close = async () => {
    if (closed) {
      return;
    }
    closed = true;
    await adb.close().catch(() => {});
  };

  try {
    const remotePath = await ensureHelper(adb, signal);
    throwIfAborted(signal);

    return {
      async listApps(requestSignal?: AbortSignal) {
        const effectiveSignal = requestSignal ?? signal;
        throwIfAborted(effectiveSignal);

        const output = await adb.subprocess.noneProtocol.spawnWaitText([
          `CLASSPATH=${remotePath}`,
          "exec",
          "app_process",
          "/",
          HELPER_CLASS,
          "apps",
        ]);
        throwIfAborted(effectiveSignal);

        const all = parseLaunchableApps(output);
        if (all.length === 0 && output.trim().length > 0) {
          throw new Error("Could not read installed apps on this device.");
        }

        return all.sort((a, b) =>
          a.label.localeCompare(b.label, undefined, { sensitivity: "base" }),
        );
      },

      async getIcon(packageName: string, requestSignal?: AbortSignal) {
        const effectiveSignal = requestSignal ?? signal;
        throwIfAborted(effectiveSignal);

        const bytes = await adb.subprocess.noneProtocol.spawnWait([
          `CLASSPATH=${remotePath}`,
          "exec",
          "app_process",
          "/",
          HELPER_CLASS,
          "icon",
          packageName,
          String(ICON_SIZE),
        ]);
        throwIfAborted(effectiveSignal);

        const png = extractPng(bytes);
        if (!png) {
          throw new Error(`No icon returned for ${packageName}.`);
        }
        return png;
      },

      close,
    };
  } catch (error) {
    await close();
    throw error;
  }
}
