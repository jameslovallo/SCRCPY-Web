const ADB_TLS_MDNS_SERIAL = /^adb-(.+)-[a-z0-9]+\._adb-tls-connect\._tcp\.?$/i;
const ADB_TLS_MDNS_SUFFIX = /\._adb-tls-connect\._tcp\.?$/i;

/**
 * Wireless debugging publishes a serial like
 * `adb-38110DLJH0009Z-m4jcle._adb-tls-connect._tcp`, while USB uses the bare
 * hardware serial. Use the hardware serial so both connections share one
 * device entry, cache key, and launch URL.
 */
export function getCanonicalDeviceSerial(serial: string): string {
  const trimmed = serial.trim();
  const match = ADB_TLS_MDNS_SERIAL.exec(trimmed);
  if (match) {
    return match[1];
  }
  return trimmed;
}

export function isWirelessSerial(serial: string): boolean {
  const trimmed = serial.trim();
  return trimmed.includes(":") || ADB_TLS_MDNS_SUFFIX.test(trimmed);
}
