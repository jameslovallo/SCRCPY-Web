import { AndroidKeyCode, AndroidKeyEventMeta } from "@yume-chan/scrcpy";

export const UHID_KEYBOARD_ID = 1;
export const UHID_MOUSE_ID = 2;

/**
 * Standard USB HID Keyboard report descriptor (6-key rollover + 8 modifier bits + 5 LED bits),
 * matching scrcpy's -K / --keyboard=uhid virtual keyboard.
 */
export const HID_KEYBOARD_REPORT_DESC = new Uint8Array([
  0x05, 0x01, // Usage Page (Generic Desktop)
  0x09, 0x06, // Usage (Keyboard)
  0xa1, 0x01, // Collection (Application)
  0x05, 0x07, //   Usage Page (Key Codes)
  0x19, 0xe0, //   Usage Minimum (224)
  0x29, 0xe7, //   Usage Maximum (231)
  0x15, 0x00, //   Logical Minimum (0)
  0x25, 0x01, //   Logical Maximum (1)
  0x75, 0x01, //   Report Size (1)
  0x95, 0x08, //   Report Count (8)
  0x81, 0x02, //   Input (Data, Variable, Absolute) - Modifier byte
  0x95, 0x01, //   Report Count (1)
  0x75, 0x08, //   Report Size (8)
  0x81, 0x01, //   Input (Constant) - Reserved byte
  0x95, 0x05, //   Report Count (5)
  0x75, 0x01, //   Report Size (1)
  0x05, 0x08, //   Usage Page (LEDs)
  0x19, 0x01, //   Usage Minimum (1)
  0x29, 0x05, //   Usage Maximum (5)
  0x91, 0x02, //   Output (Data, Variable, Absolute) - LED report
  0x95, 0x01, //   Report Count (1)
  0x75, 0x03, //   Report Size (3)
  0x91, 0x01, //   Output (Constant) - LED padding
  0x95, 0x06, //   Report Count (6)
  0x75, 0x08, //   Report Size (8)
  0x15, 0x00, //   Logical Minimum (0)
  0x26, 0xff, 0x00, // Logical Maximum (255)
  0x05, 0x07, //   Usage Page (Key Codes)
  0x19, 0x00, //   Usage Minimum (0)
  0x2a, 0xff, 0x00, // Usage Maximum (255)
  0x81, 0x00, //   Input (Data, Array) - Key array (6 keys)
  0xc0,       // End Collection
]);

/**
 * Standard relative USB HID Mouse report descriptor (5 buttons, X, Y, vertical wheel, AC Pan).
 * Input report layout (5 bytes): [buttons, dx, dy, vScroll, hScroll].
 */
export const HID_MOUSE_REPORT_DESC = new Uint8Array([
  0x05, 0x01,       // Usage Page (Generic Desktop)
  0x09, 0x02,       // Usage (Mouse)
  0xa1, 0x01,       // Collection (Application)
  0x09, 0x01,       //   Usage (Pointer)
  0xa1, 0x00,       //   Collection (Physical)
  0x05, 0x09,       //     Usage Page (Buttons)
  0x19, 0x01,       //     Usage Minimum (Button 1)
  0x29, 0x05,       //     Usage Maximum (Button 5)
  0x15, 0x00,       //     Logical Minimum (0)
  0x25, 0x01,       //     Logical Maximum (1)
  0x95, 0x05,       //     Report Count (5)
  0x75, 0x01,       //     Report Size (1)
  0x81, 0x02,       //     Input (Data, Variable, Absolute) - 5 button bits
  0x95, 0x01,       //     Report Count (1)
  0x75, 0x03,       //     Report Size (3)
  0x81, 0x01,       //     Input (Constant) - 3 padding bits
  0x05, 0x01,       //     Usage Page (Generic Desktop)
  0x09, 0x30,       //     Usage (X)
  0x09, 0x31,       //     Usage (Y)
  0x09, 0x38,       //     Usage (Wheel)
  0x15, 0x81,       //     Logical Minimum (-127)
  0x25, 0x7f,       //     Logical Maximum (127)
  0x75, 0x08,       //     Report Size (8)
  0x95, 0x03,       //     Report Count (3)
  0x81, 0x06,       //     Input (Data, Variable, Relative) - X, Y, Wheel
  0x05, 0x0c,       //     Usage Page (Consumer)
  0x0a, 0x38, 0x02, //     Usage (AC Pan)
  0x15, 0x81,       //     Logical Minimum (-127)
  0x25, 0x7f,       //     Logical Maximum (127)
  0x75, 0x08,       //     Report Size (8)
  0x95, 0x01,       //     Report Count (1)
  0x81, 0x06,       //     Input (Data, Variable, Relative) - Horizontal Wheel
  0xc0,             //   End Collection (Physical)
  0xc0,             // End Collection (Application)
]);

const HID_MODIFIER_MAP: Record<string, number> = {
  ControlLeft: 0x01,
  ShiftLeft: 0x02,
  AltLeft: 0x04,
  MetaLeft: 0x08,
  ControlRight: 0x10,
  ShiftRight: 0x20,
  AltRight: 0x40,
  MetaRight: 0x80,
};

// USB HID Usage Page 0x07 (Keyboard/Keypad)
const HID_USAGE_MAP: Record<string, number> = {
  KeyA: 0x04,
  KeyB: 0x05,
  KeyC: 0x06,
  KeyD: 0x07,
  KeyE: 0x08,
  KeyF: 0x09,
  KeyG: 0x0a,
  KeyH: 0x0b,
  KeyI: 0x0c,
  KeyJ: 0x0d,
  KeyK: 0x0e,
  KeyL: 0x0f,
  KeyM: 0x10,
  KeyN: 0x11,
  KeyO: 0x12,
  KeyP: 0x13,
  KeyQ: 0x14,
  KeyR: 0x15,
  KeyS: 0x16,
  KeyT: 0x17,
  KeyU: 0x18,
  KeyV: 0x19,
  KeyW: 0x1a,
  KeyX: 0x1b,
  KeyY: 0x1c,
  KeyZ: 0x1d,
  Digit1: 0x1e,
  Digit2: 0x1f,
  Digit3: 0x20,
  Digit4: 0x21,
  Digit5: 0x22,
  Digit6: 0x23,
  Digit7: 0x24,
  Digit8: 0x25,
  Digit9: 0x26,
  Digit0: 0x27,
  Enter: 0x28,
  Escape: 0x29,
  Backspace: 0x2a,
  Tab: 0x2b,
  Space: 0x2c,
  Minus: 0x2d,
  Equal: 0x2e,
  BracketLeft: 0x2f,
  BracketRight: 0x30,
  Backslash: 0x31,
  IntlHash: 0x32,
  Semicolon: 0x33,
  Quote: 0x34,
  Backquote: 0x35,
  Comma: 0x36,
  Period: 0x37,
  Slash: 0x38,
  CapsLock: 0x39,
  F1: 0x3a,
  F2: 0x3b,
  F3: 0x3c,
  F4: 0x3d,
  F5: 0x3e,
  F6: 0x3f,
  F7: 0x40,
  F8: 0x41,
  F9: 0x42,
  F10: 0x43,
  F11: 0x44,
  F12: 0x45,
  PrintScreen: 0x46,
  ScrollLock: 0x47,
  Pause: 0x48,
  Insert: 0x49,
  Home: 0x4a,
  PageUp: 0x4b,
  Delete: 0x4c,
  End: 0x4d,
  PageDown: 0x4e,
  ArrowRight: 0x4f,
  ArrowLeft: 0x50,
  ArrowDown: 0x51,
  ArrowUp: 0x52,
  NumLock: 0x53,
  NumpadDivide: 0x54,
  NumpadMultiply: 0x55,
  NumpadSubtract: 0x56,
  NumpadAdd: 0x57,
  NumpadEnter: 0x58,
  Numpad1: 0x59,
  Numpad2: 0x5a,
  Numpad3: 0x5b,
  Numpad4: 0x5c,
  Numpad5: 0x5d,
  Numpad6: 0x5e,
  Numpad7: 0x5f,
  Numpad8: 0x60,
  Numpad9: 0x61,
  Numpad0: 0x62,
  NumpadDecimal: 0x63,
  IntlBackslash: 0x64,
  ContextMenu: 0x65,
  NumpadEqual: 0x67,
  IntlRo: 0x87,
  IntlYen: 0x89,
};

export function getHidModifierBit(code: string): number | undefined {
  return HID_MODIFIER_MAP[code];
}

export function mapBrowserCodeToHidUsage(code: string): number | undefined {
  return HID_USAGE_MAP[code];
}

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
