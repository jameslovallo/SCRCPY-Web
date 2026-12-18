import { useEffect, useState } from "react";
import { LayoutGrid, Package, RefreshCw } from "lucide-react";
import type { ConnectedDeviceTarget } from "../lib/adbSession";
import {
  openInstalledAppsSession,
  type InstalledApp,
  type InstalledAppsSession,
} from "../lib/installedApps";

const ICON_CONCURRENCY = 4;
const iconCache = new Map<string, Blob>();

interface DeviceAppsPanelProps {
  target: ConnectedDeviceTarget;
}

export function DeviceAppsPanel({ target }: DeviceAppsPanelProps) {
  const [apps, setApps] = useState<InstalledApp[] | null>(null);
  const [iconUrls, setIconUrls] = useState<Record<string, string>>({});
  const [isLoadingIcons, setIsLoadingIcons] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;
    let session: InstalledAppsSession | null = null;
    const createdUrls: string[] = [];

    setApps(null);
    setIconUrls({});
    setIsLoadingIcons(false);
    setError(null);

    void (async () => {
      try {
        session = await openInstalledAppsSession(target, controller.signal);
        if (cancelled) {
          return;
        }

        const list = await session.listApps(controller.signal);
        if (cancelled) {
          return;
        }

        setApps(list);
        setIsLoadingIcons(list.length > 0);

        const queue = [...list];
        const worker = async () => {
          while (!cancelled && queue.length > 0) {
            const app = queue.shift();
            if (!app) {
              return;
            }

            const cacheKey = `${target.id}:${app.packageName}`;
            let blob = iconCache.get(cacheKey);
            if (!blob) {
              try {
                const png = await session?.getIcon(app.packageName, controller.signal);
                if (!png) {
                  continue;
                }
                const copy = new Uint8Array(png.byteLength);
                copy.set(png);
                blob = new Blob([copy.buffer], { type: "image/png" });
                iconCache.set(cacheKey, blob);
              } catch {
                continue;
              }
            }

            if (cancelled) {
              return;
            }

            const url = URL.createObjectURL(blob);
            createdUrls.push(url);
            setIconUrls((prev) => ({ ...prev, [app.packageName]: url }));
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
        if (!cancelled) {
          setIsLoadingIcons(false);
        }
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
  }, [target.id, attempt]);

  return (
    <div className="min-w-0">
      <div className="mb-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-slate-400">
          <LayoutGrid className="h-3.5 w-3.5" />
          <span>Installed apps</span>
          {apps && !error && (
            <span className="font-normal normal-case tracking-normal text-slate-500">
              ({apps.length})
            </span>
          )}
        </div>
        {isLoadingIcons && (
          <span className="text-xs text-slate-500">Loading icons...</span>
        )}
      </div>

      {error ? (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-red-900/60 bg-red-950/30 px-3 py-2 text-sm text-red-200">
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
      ) : apps === null ? (
        <div className="flex items-center gap-2 py-4 text-sm text-slate-400">
          <span className="h-4 w-4 rounded-full border-2 border-slate-700 border-t-blue-500 animate-spin" />
          <span>Reading installed apps...</span>
        </div>
      ) : apps.length === 0 ? (
        <p className="py-2 text-sm text-slate-400">
          No launchable apps were found.
        </p>
      ) : (
        <ul className="grid max-h-80 grid-cols-2 gap-2 overflow-y-auto pr-1 sm:grid-cols-3">
          {apps.map((app) => {
            const iconUrl = iconUrls[app.packageName];

            return (
              <li
                key={app.packageName}
                title={`${app.label} (${app.packageName})`}
                className="flex min-w-0 items-center gap-3 rounded-lg border border-slate-800/70 bg-slate-900/40 px-2.5 py-2"
              >
                {iconUrl ? (
                  <img
                    src={iconUrl}
                    alt=""
                    draggable={false}
                    className="h-8 w-8 shrink-0 rounded-md object-contain"
                  />
                ) : (
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-slate-700/70 bg-slate-800/70 text-slate-500">
                    <Package className="h-4 w-4" />
                  </span>
                )}
                <span className="truncate text-sm text-slate-200">{app.label}</span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
