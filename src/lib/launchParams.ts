export const START_APP_QUERY_PARAM = "start-app";
export const DEVICE_QUERY_PARAM = "device";

export interface LaunchParams {
  startApp: string | null;
  device: string | null;
}

export function readLaunchParams(): LaunchParams {
  const params = new URLSearchParams(window.location.search);
  return {
    startApp: params.get(START_APP_QUERY_PARAM)?.trim() || null,
    device: params.get(DEVICE_QUERY_PARAM)?.trim() || null,
  };
}

export function buildStartAppUrl(packageName: string, deviceSerial?: string): string {
  const url = new URL(window.location.href);
  url.searchParams.set(START_APP_QUERY_PARAM, packageName);
  if (deviceSerial) {
    url.searchParams.set(DEVICE_QUERY_PARAM, deviceSerial);
  } else {
    url.searchParams.delete(DEVICE_QUERY_PARAM);
  }
  return url.toString();
}
