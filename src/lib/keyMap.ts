import { AndroidKeyCode, AndroidKeyEventMeta } from "@yume-chan/scrcpy";

const KEY_CODE_MAP: Record<string, AndroidKeyCode> = {
  Backspace: AndroidKeyCode.Backspace,
  Tab: AndroidKeyCode.Tab,
  Enter: AndroidKeyCode.Enter,
  NumpadEnter: AndroidKeyCode.NumpadEnter,
  Escape: AndroidKeyCode.Escape,
  Space: AndroidKeyCode.Space,
  PageUp: AndroidKeyCode.PageUp,
  PageDown: AndroidKeyCode.PageDown,
  End: AndroidKeyCode.End,
  Home: AndroidKeyCode.Home,
  ArrowLeft: AndroidKeyCode.ArrowLeft,
  ArrowUp: AndroidKeyCode.ArrowUp,
  ArrowRight: AndroidKeyCode.ArrowRight,
  ArrowDown: AndroidKeyCode.ArrowDown,
  Delete: AndroidKeyCode.Delete,
  Insert: AndroidKeyCode.Insert,
  Digit0: AndroidKeyCode.Digit0,
  Digit1: AndroidKeyCode.Digit1,
  Digit2: AndroidKeyCode.Digit2,
  Digit3: AndroidKeyCode.Digit3,
  Digit4: AndroidKeyCode.Digit4,
  Digit5: AndroidKeyCode.Digit5,
  Digit6: AndroidKeyCode.Digit6,
  Digit7: AndroidKeyCode.Digit7,
  Digit8: AndroidKeyCode.Digit8,
  Digit9: AndroidKeyCode.Digit9,
  KeyA: AndroidKeyCode.KeyA,
  KeyB: AndroidKeyCode.KeyB,
  KeyC: AndroidKeyCode.KeyC,
  KeyD: AndroidKeyCode.KeyD,
  KeyE: AndroidKeyCode.KeyE,
  KeyF: AndroidKeyCode.KeyF,
  KeyG: AndroidKeyCode.KeyG,
  KeyH: AndroidKeyCode.KeyH,
  KeyI: AndroidKeyCode.KeyI,
  KeyJ: AndroidKeyCode.KeyJ,
  KeyK: AndroidKeyCode.KeyK,
  KeyL: AndroidKeyCode.KeyL,
  KeyM: AndroidKeyCode.KeyM,
  KeyN: AndroidKeyCode.KeyN,
  KeyO: AndroidKeyCode.KeyO,
  KeyP: AndroidKeyCode.KeyP,
  KeyQ: AndroidKeyCode.KeyQ,
  KeyR: AndroidKeyCode.KeyR,
  KeyS: AndroidKeyCode.KeyS,
  KeyT: AndroidKeyCode.KeyT,
  KeyU: AndroidKeyCode.KeyU,
  KeyV: AndroidKeyCode.KeyV,
  KeyW: AndroidKeyCode.KeyW,
  KeyX: AndroidKeyCode.KeyX,
  KeyY: AndroidKeyCode.KeyY,
  KeyZ: AndroidKeyCode.KeyZ,
  Minus: AndroidKeyCode.Minus,
  Equal: AndroidKeyCode.Equal,
  BracketLeft: AndroidKeyCode.BracketLeft,
  BracketRight: AndroidKeyCode.BracketRight,
  Backslash: AndroidKeyCode.Backslash,
  Semicolon: AndroidKeyCode.Semicolon,
  Quote: AndroidKeyCode.Quote,
  Backquote: AndroidKeyCode.Backquote,
  Comma: AndroidKeyCode.Comma,
  Period: AndroidKeyCode.Period,
  Slash: AndroidKeyCode.Slash,
  ShiftLeft: AndroidKeyCode.ShiftLeft,
  ShiftRight: AndroidKeyCode.ShiftRight,
  ControlLeft: AndroidKeyCode.ControlLeft,
  ControlRight: AndroidKeyCode.ControlRight,
  AltLeft: AndroidKeyCode.AltLeft,
  AltRight: AndroidKeyCode.AltRight,
  MetaLeft: AndroidKeyCode.MetaLeft,
  MetaRight: AndroidKeyCode.MetaRight,
};

export function mapBrowserCodeToAndroidKeyCode(code: string): AndroidKeyCode | undefined {
  return KEY_CODE_MAP[code];
}

export function getAndroidKeyMetaState(event: KeyboardEvent): AndroidKeyEventMeta {
  let meta: number = AndroidKeyEventMeta.None;
  if (event.shiftKey) {
    meta |= AndroidKeyEventMeta.Shift;
  }
  if (event.ctrlKey) {
    meta |= AndroidKeyEventMeta.Ctrl;
  }
  if (event.altKey) {
    meta |= AndroidKeyEventMeta.Alt;
  }
  if (event.metaKey) {
    meta |= AndroidKeyEventMeta.Meta;
  }
  return meta as AndroidKeyEventMeta;
}
