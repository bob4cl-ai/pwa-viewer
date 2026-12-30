const SETTINGS_KEY = 'pwa-viewer-settings-v1';
const DISMISSED_DEMOS_KEY = 'pwa-viewer-dismissed-demos-v1';
const DB_NAME = 'pwa-viewer-storage';
const DB_VERSION = 1;
const STORE_ROOTS = 'mounted_roots';

export const DEFAULT_SETTINGS = {
  defaultZoomMode: 'fit-width', // 'fit-width' | 'fit-both' | 'fit-reduce' | 'actual-size'
  viewerNavigationMode: 'vertical', // 'vertical' | 'horizontal'
  autoDetectOrientation: true,
  ignoreOrientationLock: false,
  startupMode: 'last-used', // 'last-used' | 'default-folder'
  defaultStartupFolder: {
    rootId: 'demo-local',
    path: [],
    label: 'Sample Library',
  },
  lastUsedFolder: {
    rootId: 'demo-local',
    path: [],
  },
  gridDensity: 'comfortable', // 'compact' | 'comfortable' | 'large'
  sortBy: 'name-asc', // 'name-asc' | 'name-desc' | 'size-desc' | 'date-desc'
  showFilenames: true,
  showHiddenFiles: false,
};

export function loadSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return structuredClone(DEFAULT_SETTINGS);
    const parsed = JSON.parse(raw);
    const merged = {
      ...structuredClone(DEFAULT_SETTINGS),
      ...parsed,
      defaultStartupFolder: {
        ...DEFAULT_SETTINGS.defaultStartupFolder,
        ...(parsed.defaultStartupFolder || {}),
      },
      lastUsedFolder: {
        ...DEFAULT_SETTINGS.lastUsedFolder,
        ...(parsed.lastUsedFolder || {}),
      },
    };
    delete merged.externalVideoAppId;
    delete merged.customVideoApps;
    return merged;
  } catch {
    return structuredClone(DEFAULT_SETTINGS);
  }
}

export function saveSettings(settings) {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch (err) {
    console.warn('Could not persist settings:', err);
  }
}

export function loadDismissedDemoRoots() {
  try {
    const raw = localStorage.getItem(DISMISSED_DEMOS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(parsed) ? parsed : []);
  } catch {
    return new Set();
  }
}

export function saveDismissedDemoRoots(idSet) {
  try {
    localStorage.setItem(DISMISSED_DEMOS_KEY, JSON.stringify(Array.from(idSet)));
  } catch {
    // ignore storage errors
  }
}

function openDB() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_ROOTS)) {
        db.createObjectStore(STORE_ROOTS, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function loadPersistedHandles() {
  try {
    const db = await openDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_ROOTS, 'readonly');
      const store = tx.objectStore(STORE_ROOTS);
      const req = store.getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function persistHandleRoot(record) {
  try {
    const db = await openDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_ROOTS, 'readwrite');
      tx.objectStore(STORE_ROOTS).put(record);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    return false;
  }
}

export async function removePersistedHandleRoot(id) {
  try {
    const db = await openDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_ROOTS, 'readwrite');
      tx.objectStore(STORE_ROOTS).delete(id);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    return false;
  }
}
