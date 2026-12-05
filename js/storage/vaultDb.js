/**
 * Client-Side Storage & IndexedDB Vault (v2)
 * - Graceful fallback to in-memory storage if IndexedDB is blocked (e.g. strict private mode)
 * - Search, Pin/Unpin, and Auto-Pruning (keeps pinned + latest 100 unpinned items)
 * - Persistent Device Identity & Personal Sync Spaces
 */

const DB_NAME = 'CopyPasteUltraVault';
const DB_VERSION = 2;
const MAX_UNPINNED_ITEMS = 100;

let dbInstance = null;
let useMemoryFallback = false;
let memoryVault = [];
let memoryIdCounter = 1;

const SPACES_STORAGE_KEY = 'copypaste_sync_spaces_v2';
const DEVICE_NAME_KEY = 'copypaste_device_name_v2';
const SETTINGS_KEY = 'copypaste_net_settings_v2';

/**
 * Initialize IndexedDB or fall back to memory if unavailable.
 * @returns {Promise<IDBDatabase|null>}
 */
export function initVaultDb() {
  if (dbInstance) return Promise.resolve(dbInstance);
  if (useMemoryFallback || typeof indexedDB === 'undefined') {
    useMemoryFallback = true;
    return Promise.resolve(null);
  }

  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);

      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        let store;
        if (!db.objectStoreNames.contains('vault')) {
          store = db.createObjectStore('vault', { keyPath: 'id', autoIncrement: true });
        } else {
          store = req.transaction.objectStore('vault');
        }
        if (!store.indexNames.contains('createdAt')) {
          store.createIndex('createdAt', 'createdAt', { unique: false });
        }
        if (!store.indexNames.contains('type')) {
          store.createIndex('type', 'type', { unique: false });
        }
      };

      req.onsuccess = (e) => {
        dbInstance = e.target.result;
        dbInstance.onversionchange = () => {
          dbInstance.close();
          dbInstance = null;
        };
        resolve(dbInstance);
      };

      req.onerror = () => {
        useMemoryFallback = true;
        resolve(null);
      };

      req.onblocked = () => {
        useMemoryFallback = true;
        resolve(null);
      };
    } catch {
      useMemoryFallback = true;
      resolve(null);
    }
  });
}

/**
 * Save a clip or file metadata to the local vault (never call for ephemeral/burn items).
 * @param {{ content: string, type: 'text'|'file'|'voice'|'snap', size?: number }} entry
 * @returns {Promise<void>}
 */
export async function addVaultEntry({ content, type, size = 0 }) {
  if (!content || !content.trim()) return;
  const now = Date.now();
  const record = {
    content,
    type,
    size,
    pinned: false,
    createdAt: now,
    timestamp: new Date(now).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  };

  const db = await initVaultDb();
  if (!db) {
    // Avoid consecutive duplicates in memory
    if (memoryVault.length > 0 && memoryVault[memoryVault.length - 1].content === content) return;
    memoryVault.push({ id: memoryIdCounter++, ...record });
    if (memoryVault.length > MAX_UNPINNED_ITEMS) {
      memoryVault = memoryVault.slice(-MAX_UNPINNED_ITEMS);
    }
    return;
  }

  await new Promise((resolve) => {
    const tx = db.transaction('vault', 'readwrite');
    const store = tx.objectStore('vault');
    store.add(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });

  await pruneOldEntries();
}

/**
 * Fetch vault entries sorted newest-first, optionally filtered by search query.
 * @param {string} query
 * @returns {Promise<Array<any>>}
 */
export async function getVaultEntries(query = '') {
  const q = query.trim().toLowerCase();
  const db = await initVaultDb();

  let items = [];
  if (!db) {
    items = [...memoryVault];
  } else {
    items = await new Promise((resolve) => {
      const tx = db.transaction('vault', 'readonly');
      const req = tx.objectStore('vault').getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => resolve([]);
    });
  }

  // Sort pinned first, then newest first
  items.sort((a, b) => {
    if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
    return (b.createdAt || b.id) - (a.createdAt || a.id);
  });

  if (!q) return items;
  return items.filter((item) => item.content.toLowerCase().includes(q));
}

/**
 * Toggle pinned state on a vault item.
 * @param {number} id
 * @returns {Promise<void>}
 */
export async function togglePinVaultEntry(id) {
  const db = await initVaultDb();
  if (!db) {
    const target = memoryVault.find((i) => i.id === id);
    if (target) target.pinned = !target.pinned;
    return;
  }

  return new Promise((resolve) => {
    const tx = db.transaction('vault', 'readwrite');
    const store = tx.objectStore('vault');
    const req = store.get(id);
    req.onsuccess = () => {
      const item = req.result;
      if (item) {
        item.pinned = !item.pinned;
        store.put(item);
      }
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}

/**
 * Clear all vault entries.
 * @returns {Promise<void>}
 */
export async function clearVaultEntries() {
  const db = await initVaultDb();
  if (!db) {
    memoryVault = [];
    return;
  }
  return new Promise((resolve) => {
    const tx = db.transaction('vault', 'readwrite');
    tx.objectStore('vault').clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}

async function pruneOldEntries() {
  const db = await initVaultDb();
  if (!db) return;

  const items = await getVaultEntries();
  const unpinned = items.filter((i) => !i.pinned);
  if (unpinned.length <= MAX_UNPINNED_ITEMS) return;

  const toDelete = unpinned.slice(MAX_UNPINNED_ITEMS);
  return new Promise((resolve) => {
    const tx = db.transaction('vault', 'readwrite');
    const store = tx.objectStore('vault');
    for (const item of toDelete) {
      store.delete(item.id);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}

// --- Persistent Sync Spaces & Device Settings ---

/**
 * Get saved Personal Sync Spaces (deterministic room codes).
 * @returns {Array<{ name: string, spaceId: string, createdAt: number }>}
 */
export function getSavedSpaces() {
  try {
    const raw = localStorage.getItem(SPACES_STORAGE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

/**
 * Save a Personal Sync Space for one-click reconnect across sessions.
 * @param {string} name
 * @param {string} spaceId
 */
export function saveSpace(name, spaceId) {
  const spaces = getSavedSpaces();
  const cleanName = name.trim().slice(0, 32) || `Space ${spaceId}`;
  const existing = spaces.find((s) => s.spaceId === spaceId);
  if (existing) {
    existing.name = cleanName;
  } else {
    spaces.unshift({ name: cleanName, spaceId, createdAt: Date.now() });
  }
  localStorage.setItem(SPACES_STORAGE_KEY, JSON.stringify(spaces.slice(0, 10)));
}

/**
 * Remove a saved Sync Space.
 * @param {string} spaceId
 */
export function removeSpace(spaceId) {
  const spaces = getSavedSpaces().filter((s) => s.spaceId !== spaceId);
  localStorage.setItem(SPACES_STORAGE_KEY, JSON.stringify(spaces));
}

export function getDeviceName() {
  return localStorage.getItem(DEVICE_NAME_KEY) || detectDefaultDeviceName();
}

export function setDeviceName(name) {
  localStorage.setItem(DEVICE_NAME_KEY, name.trim().slice(0, 30) || 'My Device');
}

function detectDefaultDeviceName() {
  const ua = navigator.userAgent || '';
  if (/iPhone/i.test(ua)) return 'iPhone';
  if (/iPad/i.test(ua)) return 'iPad';
  if (/Android/i.test(ua)) return 'Android';
  if (/Mac/i.test(ua)) return 'Mac';
  if (/Windows/i.test(ua)) return 'Windows PC';
  if (/Linux/i.test(ua)) return 'Linux PC';
  return 'Web Device';
}

export function getNetworkSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    return raw ? JSON.parse(raw) : { turnUrl: '', turnUser: '', turnPass: '', peerHost: '', peerPort: '' };
  } catch {
    return { turnUrl: '', turnUser: '', turnPass: '', peerHost: '', peerPort: '' };
  }
}

export function saveNetworkSettings(settings) {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}
