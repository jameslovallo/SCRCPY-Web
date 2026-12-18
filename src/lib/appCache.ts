import type { InstalledApp } from "./installedApps";

const DATABASE_NAME = "scrcpy-web-device-apps";
const DATABASE_VERSION = 1;
const APPS_STORE = "apps";
const ICONS_STORE = "icons";

interface StoredDeviceApps {
  deviceId: string;
  apps: InstalledApp[];
  updatedAt: number;
}

interface StoredAppIcon {
  deviceId: string;
  packageName: string;
  blob: Blob;
}

export interface CachedDeviceApps {
  apps: InstalledApp[];
  icons: Map<string, Blob>;
}

export interface CachedLaunchApp {
  label: string | null;
  icon: Blob | null;
}

let databasePromise: Promise<IDBDatabase | null> | null = null;

function openDatabase(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") {
    return Promise.resolve(null);
  }

  if (!databasePromise) {
    databasePromise = new Promise((resolve) => {
      let request: IDBOpenDBRequest;
      try {
        request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
      } catch {
        resolve(null);
        return;
      }

      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains(APPS_STORE)) {
          database.createObjectStore(APPS_STORE, { keyPath: "deviceId" });
        }
        if (!database.objectStoreNames.contains(ICONS_STORE)) {
          const store = database.createObjectStore(ICONS_STORE, {
            keyPath: ["deviceId", "packageName"],
          });
          store.createIndex("deviceId", "deviceId", { unique: false });
        }
      };

      request.onsuccess = () => resolve(request.result);
      request.onerror = () => {
        databasePromise = null;
        resolve(null);
      };
      request.onblocked = () => {
        databasePromise = null;
        resolve(null);
      };
    });
  }

  return databasePromise;
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB request failed."));
  });
}

function transactionComplete(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () =>
      reject(transaction.error ?? new Error("IndexedDB transaction failed."));
    transaction.onabort = () =>
      reject(transaction.error ?? new Error("IndexedDB transaction aborted."));
  });
}

export async function loadCachedDeviceApps(
  deviceId: string,
): Promise<CachedDeviceApps | null> {
  const database = await openDatabase();
  if (!database) {
    return null;
  }

  try {
    const transaction = database.transaction([APPS_STORE, ICONS_STORE], "readonly");
    const appsRequest = transaction.objectStore(APPS_STORE).get(deviceId) as IDBRequest<
      StoredDeviceApps | undefined
    >;
    const iconsRequest = transaction
      .objectStore(ICONS_STORE)
      .index("deviceId")
      .getAll(deviceId) as IDBRequest<StoredAppIcon[]>;

    const [appsRecord, iconRecords] = await Promise.all([
      requestResult(appsRequest),
      requestResult(iconsRequest),
    ]);

    const icons = new Map<string, Blob>();
    for (const record of iconRecords) {
      if (record?.packageName && record.blob instanceof Blob) {
        icons.set(record.packageName, record.blob);
      }
    }

    return {
      apps: appsRecord && Array.isArray(appsRecord.apps) ? appsRecord.apps : [],
      icons,
    };
  } catch {
    return null;
  }
}

export async function loadCachedLaunchApp(
  deviceId: string,
  packageName: string,
): Promise<CachedLaunchApp | null> {
  const database = await openDatabase();
  if (!database) {
    return null;
  }

  try {
    const transaction = database.transaction([APPS_STORE, ICONS_STORE], "readonly");
    const appsRequest = transaction.objectStore(APPS_STORE).get(deviceId) as IDBRequest<
      StoredDeviceApps | undefined
    >;
    const iconRequest = transaction
      .objectStore(ICONS_STORE)
      .get([deviceId, packageName]) as IDBRequest<StoredAppIcon | undefined>;

    const [appsRecord, iconRecord] = await Promise.all([
      requestResult(appsRequest),
      requestResult(iconRequest),
    ]);

    const app = appsRecord?.apps.find((item) => item.packageName === packageName);
    const icon = iconRecord?.blob instanceof Blob ? iconRecord.blob : null;
    if (!app && !icon) {
      return null;
    }

    return {
      label: app?.label ?? null,
      icon,
    };
  } catch {
    return null;
  }
}

export async function saveCachedDeviceApps(
  deviceId: string,
  apps: readonly InstalledApp[],
): Promise<void> {
  const database = await openDatabase();
  if (!database) {
    return;
  }

  try {
    const transaction = database.transaction(APPS_STORE, "readwrite");
    const record: StoredDeviceApps = {
      deviceId,
      apps: [...apps],
      updatedAt: Date.now(),
    };
    transaction.objectStore(APPS_STORE).put(record);
    await transactionComplete(transaction);
  } catch {
    // Cache writes must not interrupt the app list.
  }
}

export async function saveCachedAppIcon(
  deviceId: string,
  packageName: string,
  blob: Blob,
): Promise<void> {
  const database = await openDatabase();
  if (!database) {
    return;
  }

  try {
    const transaction = database.transaction(ICONS_STORE, "readwrite");
    const record: StoredAppIcon = { deviceId, packageName, blob };
    transaction.objectStore(ICONS_STORE).put(record);
    await transactionComplete(transaction);
  } catch {
    // Cache writes must not interrupt icon loading.
  }
}

export async function deleteCachedAppIcons(
  deviceId: string,
  packageNames: readonly string[],
): Promise<void> {
  if (packageNames.length === 0) {
    return;
  }

  const database = await openDatabase();
  if (!database) {
    return;
  }

  try {
    const transaction = database.transaction(ICONS_STORE, "readwrite");
    const store = transaction.objectStore(ICONS_STORE);
    for (const packageName of packageNames) {
      store.delete([deviceId, packageName]);
    }
    await transactionComplete(transaction);
  } catch {
    // Ignore cache cleanup errors.
  }
}
