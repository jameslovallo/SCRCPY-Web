import { useEffect } from "react";
import { loadCachedLaunchApp } from "./appCache";
import { getCanonicalDeviceSerial } from "./deviceId";

function getFaviconLink(): HTMLLinkElement | null {
  return document.querySelector<HTMLLinkElement>('link[rel~="icon"]');
}

export function useLaunchAppTabInfo(
  startApp: string | null,
  deviceId: string | null,
): void {
  useEffect(() => {
    if (!startApp || !deviceId) {
      return;
    }

    let cancelled = false;
    let iconUrl: string | null = null;
    let faviconLink = getFaviconLink();
    let createdFaviconLink = false;
    const originalTitle = document.title;
    const originalFaviconHref = faviconLink?.getAttribute("href") ?? null;
    const originalFaviconType = faviconLink?.getAttribute("type") ?? null;

    void loadCachedLaunchApp(getCanonicalDeviceSerial(deviceId), startApp)
      .then((cached) => {
        if (cancelled || !cached) {
          return;
        }

        if (cached.label) {
          document.title = cached.label;
        }

        if (!cached.icon) {
          return;
        }

        iconUrl = URL.createObjectURL(cached.icon);
        if (!faviconLink) {
          faviconLink = document.createElement("link");
          faviconLink.rel = "icon";
          document.head.appendChild(faviconLink);
          createdFaviconLink = true;
        }
        faviconLink.setAttribute("href", iconUrl);
        faviconLink.setAttribute("type", "image/png");
      })
      .catch(() => {
        // Keep the default tab title and icon if cache access fails.
      });

    return () => {
      cancelled = true;
      document.title = originalTitle;

      if (createdFaviconLink) {
        faviconLink?.remove();
      } else if (faviconLink) {
        if (originalFaviconHref === null) {
          faviconLink.removeAttribute("href");
        } else {
          faviconLink.setAttribute("href", originalFaviconHref);
        }
        if (originalFaviconType === null) {
          faviconLink.removeAttribute("type");
        } else {
          faviconLink.setAttribute("type", originalFaviconType);
        }
      }

      if (iconUrl) {
        URL.revokeObjectURL(iconUrl);
      }
    };
  }, [startApp, deviceId]);
}
