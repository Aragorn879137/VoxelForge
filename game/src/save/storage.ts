import { DEFAULT_SETTINGS, Difficulty, GameMode, GameSettings } from '../voxel/constants';
import { SerializedPlayer } from '../player/player';
import { SerializedInventory } from '../inventory/inventory';
import { FurnaceState } from '../inventory/furnace';

export interface WorldSummary {
  id: string;
  name: string;
  seed: string;
  gameMode: GameMode;
  difficulty: Difficulty;
  createdAt: number;
  updatedAt: number;
}

export interface WorldSaveData {
  version: number;
  meta: WorldSummary;
  timeOfDay: number;
  spawn: { x: number; y: number; z: number };
  player: SerializedPlayer;
  inventory: SerializedInventory;
  furnaces: FurnaceState[];
  /** Chunk deltas: key "cx,cz" -> array of [blockIndex, blockId] */
  deltas: Record<string, [number, number][]>;
}

interface NativeWebView {
  postMessage: (msg: string) => void;
  addEventListener: (event: string, handler: (ev: { data: unknown }) => void) => void;
}

function getNativeWebView(): NativeWebView | null {
  const w = window as unknown as { chrome?: { webview?: NativeWebView } };
  return w.chrome?.webview ?? null;
}

export function isNativeHost(): boolean {
  return getNativeWebView() !== null;
}

// ---------- Native WebView2 RPC Bridge ----------
let nextRpcId = 1;
const pendingRpcs = new Map<number, { resolve: (v: unknown) => void; reject: (e: unknown) => void }>();
let bridgeInitialized = false;

function initNativeBridge() {
  if (bridgeInitialized) return;
  const wv = getNativeWebView();
  if (!wv) return;
  bridgeInitialized = true;
  wv.addEventListener('message', (ev) => {
    try {
      const msg = typeof ev.data === 'string' ? JSON.parse(ev.data) : ev.data;
      if (msg && typeof msg.id === 'number') {
        const entry = pendingRpcs.get(msg.id);
        if (entry) {
          pendingRpcs.delete(msg.id);
          if (msg.error) entry.reject(new Error(msg.error));
          else entry.resolve(msg.result);
        }
      }
    } catch {
      // ignore malformed host event
    }
  });
}

function callNative<T>(action: string, payload?: unknown): Promise<T> {
  initNativeBridge();
  const wv = getNativeWebView();
  if (!wv) return Promise.reject(new Error('Native WebView2 host not available'));
  const id = nextRpcId++;
  return new Promise<T>((resolve, reject) => {
    pendingRpcs.set(id, { resolve: resolve as (v: unknown) => void, reject });
    wv.postMessage(JSON.stringify({ id, action, payload }));
    setTimeout(() => {
      if (pendingRpcs.has(id)) {
        pendingRpcs.delete(id);
        reject(new Error(`Native host timeout for ${action}`));
      }
    }, 10_000);
  });
}

// ---------- IndexedDB Fallback for Vite Dev / Browser Mode ----------
const IDB_NAME = 'VoxelForgeDB';
const IDB_VERSION = 1;

function openIdb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, IDB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('worlds')) db.createObjectStore('worlds');
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbGet<T>(store: 'worlds' | 'meta', key: string): Promise<T | null> {
  const db = await openIdb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readonly');
    const req = tx.objectStore(store).get(key);
    req.onsuccess = () => resolve((req.result as T | undefined) ?? null);
    req.onerror = () => reject(req.error);
  });
}

async function idbSet(store: 'worlds' | 'meta', key: string, value: unknown): Promise<void> {
  const db = await openIdb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite');
    tx.objectStore(store).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function idbDelete(store: 'worlds' | 'meta', key: string): Promise<void> {
  const db = await openIdb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite');
    tx.objectStore(store).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

// ---------- Unified Storage API ----------

export async function listWorlds(): Promise<WorldSummary[]> {
  if (isNativeHost()) {
    const list = await callNative<WorldSummary[]>('listWorlds');
    return (list ?? []).sort((a, b) => b.updatedAt - a.updatedAt);
  }
  const index = (await idbGet<WorldSummary[]>('meta', 'world_index')) ?? [];
  return index.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function saveWorld(data: WorldSaveData): Promise<void> {
  data.meta.updatedAt = Date.now();
  if (isNativeHost()) {
    await callNative('saveWorld', { worldId: data.meta.id, data });
    return;
  }
  await idbSet('worlds', data.meta.id, data);
  const index = (await idbGet<WorldSummary[]>('meta', 'world_index')) ?? [];
  const filtered = index.filter((w) => w.id !== data.meta.id);
  filtered.push(data.meta);
  await idbSet('meta', 'world_index', filtered);
}

export async function loadWorld(worldId: string): Promise<WorldSaveData | null> {
  if (isNativeHost()) {
    return callNative<WorldSaveData | null>('loadWorld', { worldId });
  }
  return idbGet<WorldSaveData>('worlds', worldId);
}

export async function deleteWorld(worldId: string): Promise<void> {
  if (isNativeHost()) {
    await callNative('deleteWorld', { worldId });
    return;
  }
  await idbDelete('worlds', worldId);
  const index = (await idbGet<WorldSummary[]>('meta', 'world_index')) ?? [];
  await idbSet(
    'meta',
    'world_index',
    index.filter((w) => w.id !== worldId),
  );
}

export async function loadSettings(): Promise<GameSettings> {
  try {
    if (isNativeHost()) {
      const s = await callNative<Partial<GameSettings> | null>('loadSettings');
      return { ...DEFAULT_SETTINGS, ...(s ?? {}) };
    }
    const s = await idbGet<Partial<GameSettings>>('meta', 'settings');
    return { ...DEFAULT_SETTINGS, ...(s ?? {}) };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export async function saveSettings(settings: GameSettings): Promise<void> {
  try {
    if (isNativeHost()) {
      await callNative('saveSettings', { settings });
      return;
    }
    await idbSet('meta', 'settings', settings);
  } catch {
    // non-fatal
  }
}

export async function setHostFullscreen(fullscreen: boolean): Promise<void> {
  if (isNativeHost()) {
    await callNative('setFullscreen', { fullscreen }).catch(() => {});
    return;
  }
  try {
    if (fullscreen && !document.fullscreenElement) {
      await document.documentElement.requestFullscreen();
    } else if (!fullscreen && document.fullscreenElement) {
      await document.exitFullscreen();
    }
  } catch {
    // browser fullscreen gesture restriction
  }
}

export function quitToDesktop() {
  if (isNativeHost()) {
    callNative('quitToDesktop').catch(() => {});
  } else {
    window.close();
  }
}
