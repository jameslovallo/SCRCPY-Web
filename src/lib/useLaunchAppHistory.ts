import { useEffect, useRef } from "react";
import { DEVICE_QUERY_PARAM, START_APP_QUERY_PARAM } from "./launchParams";

export type LaunchAppHistoryDirection = "back" | "forward";

const LAUNCH_HISTORY_KEY = "__scrcpyLaunchAppHistory";
const HISTORY_BUFFER = 2;
const CENTER_INDEX = HISTORY_BUFFER;
const TOTAL_ENTRIES = HISTORY_BUFFER * 2 + 1;

interface LaunchHistoryState {
  [LAUNCH_HISTORY_KEY]: true;
  index: number;
}

let activeHistoryTraps = 0;

function getLaunchHistoryIndex(state: unknown): number | null {
  if (!state || typeof state !== "object") {
    return null;
  }
  const record = state as Record<string, unknown>;
  if (record[LAUNCH_HISTORY_KEY] !== true) {
    return null;
  }
  const index = record.index;
  return typeof index === "number" && Number.isInteger(index) ? index : null;
}

export function isLaunchHistoryState(state: unknown): boolean {
  return activeHistoryTraps > 0 && getLaunchHistoryIndex(state) !== null;
}

function makeState(index: number): LaunchHistoryState {
  return { [LAUNCH_HISTORY_KEY]: true, index };
}

function getNeutralUrl(): string {
  const url = new URL(window.location.href);
  url.searchParams.delete(START_APP_QUERY_PARAM);
  url.searchParams.delete(DEVICE_QUERY_PARAM);
  return url.toString();
}

export function useLaunchAppHistory(
  enabled: boolean,
  onNavigate: (direction: LaunchAppHistoryDirection) => void,
): void {
  const onNavigateRef = useRef(onNavigate);
  onNavigateRef.current = onNavigate;

  useEffect(() => {
    if (!enabled) {
      return;
    }

    activeHistoryTraps += 1;

    const launchUrl = window.location.href;
    const neutralUrl = getNeutralUrl();

    // Keep the launch view in the middle of a small history buffer. This makes
    // both browser navigation buttons active while keeping them inside the tab.
    window.history.replaceState(makeState(0), "", neutralUrl);
    for (let index = 1; index < TOTAL_ENTRIES; index += 1) {
      window.history.pushState(
        makeState(index),
        "",
        index === CENTER_INDEX ? launchUrl : neutralUrl,
      );
    }

    let ready = false;
    let lastIndex = CENTER_INDEX;

    const handlePopState = (event: PopStateEvent) => {
      const index = getLaunchHistoryIndex(event.state);
      if (index === null) {
        return;
      }

      if (!ready) {
        if (index === CENTER_INDEX) {
          ready = true;
          lastIndex = CENTER_INDEX;
        } else {
          window.history.go(CENTER_INDEX - index);
        }
        return;
      }

      if (index === CENTER_INDEX) {
        lastIndex = CENTER_INDEX;
        return;
      }

      const delta = index - lastIndex;
      lastIndex = index;
      if (delta !== 0) {
        const direction = delta < 0 ? "back" : "forward";
        for (let step = 0; step < Math.abs(delta); step += 1) {
          onNavigateRef.current(direction);
        }
      }
      window.history.go(CENTER_INDEX - index);
    };

    window.addEventListener("popstate", handlePopState);
    window.history.go(CENTER_INDEX - (TOTAL_ENTRIES - 1));

    return () => {
      window.removeEventListener("popstate", handlePopState);
      activeHistoryTraps -= 1;
    };
  }, [enabled]);
}
