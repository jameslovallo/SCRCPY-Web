import { useEffect, useState } from "react";
import { Package, RefreshCw } from "lucide-react";
import type { DeviceConnectionTarget } from "../lib/adbSession";
import {
  deleteCachedAppIcons,
  loadCachedDeviceApps,
  saveCachedAppIcon,
  saveCachedDeviceApps,
} from "../lib/appCache";
import {
  openInstalledAppsSession,
  type InstalledApp,
  type InstalledAppsSession,
} from "../lib/installedApps";
import { buildStartAppUrl } from "../lib/launchParams";
import { normalizeAppIconBlob } from "../lib/normalizeIcon";

const ICON_CONCURRENCY = 4;

function makeIconBlob(png: Uint8Array): Blob {
  const copy = new Uint8Array(png.byteLength);
  copy.set(png);
  return new Blob([copy.buffer], { type: "image/png" });
}

interface DeviceAppsPanelProps {
  target: DeviceConnectionTarget;
}

export function DeviceAppsPanel({ target }: DeviceAppsPanelProps) {
  const [apps, setApps] = useState<InstalledApp[] | null>(null);
  const [iconUrls, setIconUrls] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const deviceId = target.deviceId;
    let cancelled = false;
    let session: InstalledAppsSession | null = null;
    const createdUrls: string[] = [];
    const iconUrlsByPackage = new Map<string, string>();
    const iconBlobsByPackage = new Map<string, Blob>();
    const knownIconPackages = new Set<string>();

    setApps(null);
    setIconUrls({});
    setError(null);

    const createIconUrl = (packageName: string, blob: Blob) => {
      const existing = iconUrlsByPackage.get(packageName);
      if (existing) {
        return existing;
      }
      const url = URL.createObjectURL(blob);
      createdUrls.push(url);
      iconUrlsByPackage.set(packageName, url);
      return url;
    };

    const syncIconUrlsState = () => {
      setIconUrls(Object.fromEntries(iconUrlsByPackage));
    };

    const attachNormalizedIcon = async (packageName: string, rawBlob: Blob) => {
      const normalizedBlob = await normalizeAppIconBlob(rawBlob);
      if (cancelled) {
        return;
      }
      createIconUrl(packageName, normalizedBlob);
      syncIconUrlsState();
    };

    void (async () => {
      try {
        const cached = await loadCachedDeviceApps(deviceId);
        if (cancelled) {
          return;
        }

        if (cached) {
          for (const [packageName, blob] of cached.icons) {
            iconBlobsByPackage.set(packageName, blob);
            knownIconPackages.add(packageName);
          }

          if (cached.apps.length > 0) {
            setApps(cached.apps);
            await Promise.all(
              cached.apps.map(async (app) => {
                const blob = iconBlobsByPackage.get(app.packageName);
                if (blob) {
                  await attachNormalizedIcon(app.packageName, blob);
                }
              }),
            );
            if (cancelled) {
              return;
            }
          }
        }

        session = await openInstalledAppsSession(target, controller.signal);
        if (cancelled) {
          return;
        }

        const list = await session.listApps(controller.signal);
        if (cancelled) {
          return;
        }

        const freshPackages = new Set(list.map((app) => app.packageName));
        const removedPackages: string[] = [];
        for (const packageName of knownIconPackages) {
          if (!freshPackages.has(packageName)) {
            removedPackages.push(packageName);
            iconBlobsByPackage.delete(packageName);
            const url = iconUrlsByPackage.get(packageName);
            if (url) {
              URL.revokeObjectURL(url);
              iconUrlsByPackage.delete(packageName);
            }
          }
        }
        if (removedPackages.length > 0) {
          void deleteCachedAppIcons(deviceId, removedPackages);
        }

        await Promise.all(
          list.map(async (app) => {
            if (iconUrlsByPackage.has(app.packageName)) {
              return;
            }
            const blob = iconBlobsByPackage.get(app.packageName);
            if (blob) {
              await attachNormalizedIcon(app.packageName, blob);
            }
          }),
        );
        if (cancelled) {
          return;
        }

        setApps(list);
        syncIconUrlsState();
        void saveCachedDeviceApps(deviceId, list);

        const queue = list.filter((app) => !iconUrlsByPackage.has(app.packageName));

        const worker = async () => {
          while (!cancelled && queue.length > 0) {
            const app = queue.shift();
            if (!app) {
              return;
            }

            let blob = iconBlobsByPackage.get(app.packageName);
            if (!blob) {
              try {
                const png = await session?.getIcon(app.packageName, controller.signal);
                if (!png || cancelled) {
                  continue;
                }
                blob = makeIconBlob(png);
                iconBlobsByPackage.set(app.packageName, blob);
                knownIconPackages.add(app.packageName);
                void saveCachedAppIcon(deviceId, app.packageName, blob);
              } catch {
                continue;
              }
            }

            if (cancelled) {
              return;
            }

            await attachNormalizedIcon(app.packageName, blob);
          }
        };

        await Promise.all(
          Array.from({ length: Math.min(ICON_CONCURRENCY, queue.length) }, () => worker()),
        );
      } catch (err) {
        if (cancelled) {
          return;
        }
        if (err instanceof DOMException && err.name === "AbortError") {
          return;
        }
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        await session?.close();
      }
    })();

    return () => {
      cancelled = true;
      controller.abort();
      for (const url of createdUrls) {
        URL.revokeObjectURL(url);
      }
      void session?.close();
    };
  }, [target.id, target.deviceId, attempt]);

  return (
    <div className="min-w-0 p-5">
      {error && (
        <div
          className={`flex items-center justify-between gap-3 rounded-lg border border-red-900/60 bg-red-950/30 px-3 py-2 text-sm text-red-200 ${
            apps ? "mb-3" : ""
          }`}
        >
          <span className="min-w-0 break-words">{error}</span>
          <button
            type="button"
            onClick={() => setAttempt((n) => n + 1)}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-red-900/70 px-2.5 py-1.5 text-xs font-medium text-red-100 transition-colors hover:bg-red-900/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Retry</span>
          </button>
        </div>
      )}

      {apps === null ? (
        error ? null : (
          <div className="flex items-center gap-2 py-4 text-sm text-slate-400">
            <span className="h-4 w-4 rounded-full border-2 border-slate-700 border-t-blue-500 animate-spin" />
            <span>Reading installed apps...</span>
          </div>
        )
      ) : apps.length === 0 ? (
        <p className="py-2 text-sm text-slate-400">
          No launchable apps were found.
        </p>
      ) : (
        <ul className="grid grid-cols-2 content-start gap-2 sm:grid-cols-3">
          {apps.map((app) => {
            const iconUrl = iconUrls[app.packageName];
            const startAppUrl = buildStartAppUrl(app.packageName, target.deviceId);

            return (
              <li key={app.packageName} className="min-w-0">
                <a
                  href={startAppUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  title={`${app.label} (${app.packageName})`}
                  className="flex min-w-0 items-center gap-3 rounded-lg border border-slate-800/70 bg-slate-900/40 px-2.5 py-2 transition-colors hover:border-slate-600/80 hover:bg-slate-800/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                >
                  {iconUrl ? (
                    <img
                      src={iconUrl}
                      alt=""
                      draggable={false}
                      className="h-8 w-8 shrink-0 rounded-full object-cover"
                    />
                  ) : (
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-slate-700/70 bg-slate-800/70 text-slate-500">
                      <Package className="h-4 w-4" />
                    </span>
                  )}
                  <span className="truncate text-sm text-slate-200">{app.label}</span>
                </a>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
