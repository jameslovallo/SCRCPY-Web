import { useCallback, useEffect, useRef, useState } from "react";
import type React from "react";
import {
  AndroidKeyCode,
  AndroidKeyEventAction,
  AndroidMotionEventAction,
  AndroidMotionEventButton,
} from "@yume-chan/scrcpy";
import { RotateCw } from "lucide-react";
import {
  normalizeDisplaySize,
  ScrcpyVirtualDisplaySession,
  type DeviceConnectionTarget,
  type SessionPhase,
} from "../lib/adbSession";
import {
  getAndroidKeyMetaState,
  getHidModifierBit,
  mapBrowserCodeToAndroidKeyCode,
  mapBrowserCodeToHidUsage,
} from "../lib/keyMap";
import {
  useLaunchAppHistory,
  type LaunchAppHistoryDirection,
} from "../lib/useLaunchAppHistory";

interface VirtualDisplayStageProps {
  target: DeviceConnectionTarget;
  startApp?: string | null;
  onDisconnect: () => void;
}

function getButtonFlag(button: number): AndroidMotionEventButton {
  switch (button) {
    case 0:
      return AndroidMotionEventButton.Primary;
    case 1:
      return AndroidMotionEventButton.Tertiary;
    case 2:
      return AndroidMotionEventButton.Secondary;
    case 3:
      return AndroidMotionEventButton.Back;
    case 4:
      return AndroidMotionEventButton.Forward;
    default:
      return AndroidMotionEventButton.None;
  }
}

export function VirtualDisplayStage({ target, startApp, onDisconnect }: VirtualDisplayStageProps) {
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sessionRef = useRef<ScrcpyVirtualDisplaySession | null>(null);
  const resizeTimerRef = useRef<number | null>(null);

  const initialPhase: SessionPhase =
    target.kind === "webusb" ? "connecting-usb" : "connecting-bridge";
  const initialDetail =
    target.kind === "webusb"
      ? "Opening USB interface..."
      : "Connecting via local ADB bridge...";

  const [phase, setPhase] = useState<SessionPhase>(initialPhase);
  const [statusDetail, setStatusDetail] = useState<string>(initialDetail);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  const handleBrowserNavigation = useCallback(
    (direction: LaunchAppHistoryDirection) => {
      const session = sessionRef.current;
      if (!session) {
        return;
      }

      if (direction === "back") {
        void (async () => {
          await session.backOrScreenOn(AndroidKeyEventAction.Down);
          await session.backOrScreenOn(AndroidKeyEventAction.Up);
        })();
      } else {
        void session.pressNavKey(AndroidKeyCode.AndroidForward);
      }
    },
    [],
  );

  useLaunchAppHistory(Boolean(startApp), handleBrowserNavigation);

  const startSession = useCallback(() => {
    const canvas = canvasRef.current;
    const stage = stageRef.current;
    if (!canvas || !stage) {
      return () => {};
    }

    const rect = stage.getBoundingClientRect();
    const initialSize = normalizeDisplaySize(
      rect.width > 100 ? rect.width : window.innerWidth,
      rect.height > 100 ? rect.height : window.innerHeight,
    );

    setErrorMsg(null);
    setPhase(target.kind === "webusb" ? "connecting-usb" : "connecting-bridge");
    setStatusDetail(
      target.kind === "webusb"
        ? "Opening USB interface..."
        : "Connecting via local ADB bridge...",
    );

    const session = new ScrcpyVirtualDisplaySession(initialSize);
    sessionRef.current = session;

    let cancelled = false;

    session
      .start(
        target,
        canvas,
        initialSize,
        {
          onPhaseChange(nextPhase, detail) {
            if (cancelled) return;
            setPhase(nextPhase);
            if (detail) setStatusDetail(detail);
          },
          onVideoSizeChange() {
            // Virtual display resizes smoothly to fill the stage
          },
          onExit(reason) {
            if (cancelled) return;
            setPhase("error");
            setErrorMsg(reason || "Connection closed.");
          },
        },
        startApp ?? undefined,
      )
      .catch((err) => {
        if (cancelled) return;
        setPhase("error");
        setErrorMsg(err instanceof Error ? err.message : String(err));
      });

    return () => {
      cancelled = true;
      sessionRef.current = null;
      void session.dispose();
    };
  }, [target, startApp]);

  useEffect(() => {
    return startSession();
  }, [startSession, attempt]);

  // Gracefully resize virtual display via flex-display (-x) when container resizes
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;

    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const { width, height } = entry.contentRect;
      if (width < 120 || height < 120) return;

      const target = normalizeDisplaySize(width, height);

      if (resizeTimerRef.current !== null) {
        window.clearTimeout(resizeTimerRef.current);
      }

      resizeTimerRef.current = window.setTimeout(() => {
        resizeTimerRef.current = null;
        void sessionRef.current?.resizeDisplay(target.width, target.height);
      }, 120);
    });

    observer.observe(stage);

    return () => {
      observer.disconnect();
      if (resizeTimerRef.current !== null) {
        window.clearTimeout(resizeTimerRef.current);
        resizeTimerRef.current = null;
      }
    };
  }, []);

  const getVideoCoords = (e: React.PointerEvent<HTMLCanvasElement> | React.WheelEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    const session = sessionRef.current;
    if (!canvas || !session) return null;

    const rect = canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;

    const x = ((e.clientX - rect.left) / rect.width) * session.videoWidth;
    const y = ((e.clientY - rect.top) / rect.height) * session.videoHeight;
    return { x, y };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const session = sessionRef.current;
    if (!session) return;

    // --mouse-bind=++bn: right (+), middle (+), 4th (b = backOrScreenOn), 5th (n = expandNotificationPanel)
    if (e.button === 3) {
      e.preventDefault();
      e.currentTarget.focus({ preventScroll: true });
      void session.backOrScreenOn(AndroidKeyEventAction.Down);
      return;
    }
    if (e.button === 4) {
      e.preventDefault();
      e.currentTarget.focus({ preventScroll: true });
      void session.expandNotificationPanel();
      return;
    }

    const coords = getVideoCoords(e);
    if (!coords) return;

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore pointer capture errors so touch injection still runs
    }

    const actionButton = getButtonFlag(e.button);
    const buttons = (e.buttons & ~24) || actionButton;

    void session.injectTouch({
      action: AndroidMotionEventAction.Down,
      pointerX: coords.x,
      pointerY: coords.y,
      pressure: 1,
      actionButton,
      buttons,
    });

    e.currentTarget.focus({ preventScroll: true });
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const forwardedButtons = e.buttons & ~24;
    if (forwardedButtons === 0) return;
    const coords = getVideoCoords(e);
    if (!coords || !sessionRef.current) return;

    void sessionRef.current.injectTouch({
      action: AndroidMotionEventAction.Move,
      pointerX: coords.x,
      pointerY: coords.y,
      pressure: 1,
      actionButton: AndroidMotionEventButton.None,
      buttons: forwardedButtons,
    });
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const session = sessionRef.current;
    if (!session) return;

    if (e.button === 3) {
      e.preventDefault();
      void session.backOrScreenOn(AndroidKeyEventAction.Up);
      return;
    }
    if (e.button === 4) {
      e.preventDefault();
      return;
    }

    const coords = getVideoCoords(e);
    if (!coords) return;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore pointer release errors
    }

    void session.injectTouch({
      action: AndroidMotionEventAction.Up,
      pointerX: coords.x,
      pointerY: coords.y,
      pressure: 0,
      actionButton: getButtonFlag(e.button),
      buttons: e.buttons & ~24,
    });
  };

  const preventAuxMouseDefault = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (e.button === 1 || e.button === 3 || e.button === 4) {
      e.preventDefault();
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    const coords = getVideoCoords(e);
    if (!coords || !sessionRef.current) return;
    e.preventDefault();

    void sessionRef.current.injectScroll({
      pointerX: coords.x,
      pointerY: coords.y,
      scrollX: -e.deltaX / 120,
      scrollY: -e.deltaY / 120,
      buttons: e.buttons,
    });
  };

  const isStreaming = phase === "streaming";

  // Capture keyboard by default (-K / --keyboard=uhid) while streaming
  useEffect(() => {
    if (!isStreaming) return;
    canvasRef.current?.focus({ preventScroll: true });

    const passthroughCodes = new Set(["F5", "F11", "F12"]);

    const onKeyDown = (e: KeyboardEvent) => {
      const session = sessionRef.current;
      if (!session || passthroughCodes.has(e.code)) return;

      if (session.sendHidKey(e.code, true)) {
        e.preventDefault();
        return;
      }

      if (getHidModifierBit(e.code) !== undefined || mapBrowserCodeToHidUsage(e.code) !== undefined) {
        const androidCode = mapBrowserCodeToAndroidKeyCode(e.code);
        if (androidCode !== undefined) {
          e.preventDefault();
          void session.injectKeyCode(
            AndroidKeyEventAction.Down,
            androidCode,
            getAndroidKeyMetaState(e),
            e.repeat ? 1 : 0,
          );
        }
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      const session = sessionRef.current;
      if (!session || passthroughCodes.has(e.code)) return;

      if (session.sendHidKey(e.code, false)) {
        e.preventDefault();
        return;
      }

      const androidCode = mapBrowserCodeToAndroidKeyCode(e.code);
      if (androidCode !== undefined) {
        e.preventDefault();
        void session.injectKeyCode(
          AndroidKeyEventAction.Up,
          androidCode,
          getAndroidKeyMetaState(e),
        );
      }
    };

    const releaseAll = () => {
      sessionRef.current?.releaseAllHidKeys();
    };

    const onVisibilityChange = () => {
      if (document.visibilityState !== "visible") {
        releaseAll();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", releaseAll);
    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", releaseAll);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      releaseAll();
    };
  }, [isStreaming]);

  return (
    <main
      ref={stageRef}
      className="h-screen w-screen flex items-center justify-center relative overflow-hidden bg-[#080B12] select-none"
    >
      <canvas
        key={attempt}
        ref={canvasRef}
        tabIndex={0}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onMouseDown={preventAuxMouseDefault}
        onMouseUp={preventAuxMouseDefault}
        onAuxClick={preventAuxMouseDefault}
        onWheel={handleWheel}
        onContextMenu={(e) => e.preventDefault()}
        className={`max-w-full max-h-full outline-none touch-none ${
          isStreaming ? "opacity-100" : "opacity-0 pointer-events-none"
        }`}
      />

        {!isStreaming && phase !== "error" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center px-6 text-center">
            <div className="w-8 h-8 rounded-full border-2 border-slate-700 border-t-blue-500 animate-spin mb-4" />
            <p className="text-sm font-medium text-slate-100">
              {target.name || target.serial}
            </p>
            <p className="mt-1.5 text-xs text-slate-400 max-w-sm">{statusDetail}</p>
          </div>
        )}

        {phase === "error" && (
          <div className="absolute inset-0 flex items-center justify-center px-6">
            <div className="w-full max-w-md rounded-xl border border-slate-800 bg-[#131A26] p-6 text-center">
              <h2 className="text-base font-semibold text-slate-100">
                Connection Failed
              </h2>
              <p className="mt-2 text-sm text-slate-400 break-words">
                {errorMsg || "Unable to start scrcpy virtual display."}
              </p>
              <div className="mt-6 flex items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={onDisconnect}
                  className="px-4 py-2 text-sm font-medium rounded-lg border border-slate-700 text-slate-200 hover:bg-slate-800 transition-colors whitespace-nowrap"
                >
                  Back to Devices
                </button>
                <button
                  type="button"
                  onClick={() => setAttempt((n) => n + 1)}
                  className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-500 transition-colors whitespace-nowrap"
                >
                  <RotateCw className="w-4 h-4" />
                  <span>Retry</span>
                </button>
              </div>
            </div>
          </div>
        )}
    </main>
  );
}
