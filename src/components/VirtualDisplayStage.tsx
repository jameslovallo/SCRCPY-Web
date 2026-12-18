import { useCallback, useEffect, useRef, useState } from "react";
import type React from "react";
import {
  AndroidKeyCode,
  AndroidKeyEventAction,
  AndroidMotionEventAction,
  AndroidMotionEventButton,
} from "@yume-chan/scrcpy";
import { ArrowLeft, Circle, RotateCw, Square, Triangle } from "lucide-react";
import {
  normalizeDisplaySize,
  ScrcpyVirtualDisplaySession,
  type ConnectedDeviceTarget,
  type SessionPhase,
} from "../lib/adbSession";
import { getAndroidKeyMetaState, mapBrowserCodeToAndroidKeyCode } from "../lib/keyMap";

interface VirtualDisplayStageProps {
  target: ConnectedDeviceTarget;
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

export function VirtualDisplayStage({ target, onDisconnect }: VirtualDisplayStageProps) {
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
  const [displaySize, setDisplaySize] = useState<{ width: number; height: number }>(() =>
    normalizeDisplaySize(
      Math.max(320, window.innerWidth - 32),
      Math.max(240, window.innerHeight - 80),
    ),
  );
  const [attempt, setAttempt] = useState(0);

  const startSession = useCallback(() => {
    const canvas = canvasRef.current;
    const stage = stageRef.current;
    if (!canvas || !stage) {
      return () => {};
    }

    const rect = stage.getBoundingClientRect();
    const initialSize = normalizeDisplaySize(
      rect.width > 100 ? rect.width - 24 : window.innerWidth - 32,
      rect.height > 100 ? rect.height - 24 : window.innerHeight - 80,
    );

    setDisplaySize(initialSize);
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
      .start(target, canvas, initialSize, {
        onPhaseChange(nextPhase, detail) {
          if (cancelled) return;
          setPhase(nextPhase);
          if (detail) setStatusDetail(detail);
        },
        onVideoSizeChange(width, height) {
          if (cancelled) return;
          setDisplaySize({ width, height });
        },
        onExit(reason) {
          if (cancelled) return;
          setPhase("error");
          setErrorMsg(reason || "Connection closed.");
        },
      })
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
  }, [target]);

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

      const target = normalizeDisplaySize(width - 24, height - 24);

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
    const coords = getVideoCoords(e);
    if (!coords || !sessionRef.current) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    e.currentTarget.focus();

    void sessionRef.current.injectTouch({
      action: AndroidMotionEventAction.Down,
      pointerX: coords.x,
      pointerY: coords.y,
      pressure: 1,
      actionButton: getButtonFlag(e.button),
      buttons: e.buttons,
    });
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.buttons === 0) return;
    const coords = getVideoCoords(e);
    if (!coords || !sessionRef.current) return;

    void sessionRef.current.injectTouch({
      action: AndroidMotionEventAction.Move,
      pointerX: coords.x,
      pointerY: coords.y,
      pressure: 1,
      actionButton: AndroidMotionEventButton.None,
      buttons: e.buttons,
    });
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const coords = getVideoCoords(e);
    if (!coords || !sessionRef.current) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }

    void sessionRef.current.injectTouch({
      action: AndroidMotionEventAction.Up,
      pointerX: coords.x,
      pointerY: coords.y,
      pressure: 0,
      actionButton: getButtonFlag(e.button),
      buttons: e.buttons,
    });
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

  const handleKeyDown = (e: React.KeyboardEvent<HTMLCanvasElement>) => {
    const session = sessionRef.current;
    if (!session) return;

    const androidCode = mapBrowserCodeToAndroidKeyCode(e.code);
    if (androidCode !== undefined) {
      e.preventDefault();
      void session.injectKeyCode(
        AndroidKeyEventAction.Down,
        androidCode,
        getAndroidKeyMetaState(e.nativeEvent),
        e.repeat ? 1 : 0,
      );
    }
  };

  const handleKeyUp = (e: React.KeyboardEvent<HTMLCanvasElement>) => {
    const session = sessionRef.current;
    if (!session) return;

    const androidCode = mapBrowserCodeToAndroidKeyCode(e.code);
    if (androidCode !== undefined) {
      e.preventDefault();
      void session.injectKeyCode(
        AndroidKeyEventAction.Up,
        androidCode,
        getAndroidKeyMetaState(e.nativeEvent),
      );
    }
  };

  const isStreaming = phase === "streaming";

  return (
    <div className="h-screen bg-[#0B0F17] text-slate-100 flex flex-col overflow-hidden select-none">
      <header className="h-12 border-b border-slate-800/90 px-4 flex items-center justify-between gap-4 shrink-0 bg-[#0E1420]">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onDisconnect}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md text-slate-300 hover:text-white hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Devices</span>
          </button>

          <span className="text-slate-700" aria-hidden="true">
            /
          </span>

          <span className="text-sm font-medium text-slate-100 truncate">
            {target.name || "Android Device"}
          </span>

          <span className="hidden sm:inline text-xs font-mono text-slate-400 whitespace-nowrap shrink-0">
            {displaySize.width}×{displaySize.height}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            disabled={!isStreaming}
            onClick={() => void sessionRef.current?.pressNavKey(AndroidKeyCode.AndroidBack)}
            title="Back"
            className="p-2 rounded-md text-slate-300 hover:text-white hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
          >
            <Triangle className="w-3.5 h-3.5 -rotate-90" />
          </button>
          <button
            type="button"
            disabled={!isStreaming}
            onClick={() => void sessionRef.current?.pressNavKey(AndroidKeyCode.AndroidHome)}
            title="Home"
            className="p-2 rounded-md text-slate-300 hover:text-white hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
          >
            <Circle className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={!isStreaming}
            onClick={() => void sessionRef.current?.pressNavKey(AndroidKeyCode.AndroidAppSwitch)}
            title="Recents"
            className="p-2 rounded-md text-slate-300 hover:text-white hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
          >
            <Square className="w-3.5 h-3.5" />
          </button>

          <div className="w-px h-4 bg-slate-800 mx-1" aria-hidden="true" />

          <button
            type="button"
            onClick={onDisconnect}
            className="px-3 py-1.5 text-xs font-medium rounded-md border border-slate-700 text-slate-200 hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
          >
            Disconnect
          </button>
        </div>
      </header>

      <main
        ref={stageRef}
        className="flex-1 min-h-0 flex items-center justify-center p-3 relative overflow-hidden bg-[#080B12]"
      >
        <canvas
          key={attempt}
          ref={canvasRef}
          tabIndex={0}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onWheel={handleWheel}
          onKeyDown={handleKeyDown}
          onKeyUp={handleKeyUp}
          onContextMenu={(e) => e.preventDefault()}
          className={`max-w-full max-h-full rounded-lg border border-slate-800/80 shadow-2xl outline-none touch-none ${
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
    </div>
  );
}
