/**
 * 移动端本地持久化（IndexedDB）。
 *
 * WebView 没有可用的 Node/文件系统 API，消息快照与媒体字节都走 IndexedDB；
 * 测试或私密模式下不存在 indexedDB 时调用方退化为内存缓存。
 */
const DB_NAME = 'opc-mobile-local';
const DB_VERSION = 1;

export const LOCAL_KV_STORE = 'kv';
export const LOCAL_MEDIA_STORE = 'media';

export function indexedDbAvailable(): boolean {
  return typeof indexedDB !== 'undefined' && indexedDB !== null;
}

let dbPromise: Promise<IDBDatabase> | null = null;

export function openLocalDb(): Promise<IDBDatabase> {
  if (!indexedDbAvailable()) {
    return Promise.reject(new Error('IndexedDB 不可用'));
  }
  if (!dbPromise) {
    dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(LOCAL_KV_STORE)) {
          db.createObjectStore(LOCAL_KV_STORE);
        }
        if (!db.objectStoreNames.contains(LOCAL_MEDIA_STORE)) {
          db.createObjectStore(LOCAL_MEDIA_STORE, { keyPath: 'key' });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error('打开本地数据库失败'));
    }).catch((error) => {
      dbPromise = null;
      throw error;
    });
  }
  return dbPromise;
}

/** 在一笔事务里读写指定仓库；回调返回值会被保留。 */
export async function withLocalStore<T>(
  storeName: string,
  mode: IDBTransactionMode,
  work: (store: IDBObjectStore, done: (value: T) => void) => void,
): Promise<T> {
  const db = await openLocalDb();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    const store = tx.objectStore(storeName);
    let result: T | undefined;
    let hasResult = false;
    const done = (value: T) => {
      result = value;
      hasResult = true;
    };
    tx.oncomplete = () => resolve(hasResult ? result as T : (undefined as T));
    tx.onerror = () => reject(tx.error ?? new Error('本地数据库事务失败'));
    tx.onabort = () => reject(tx.error ?? new Error('本地数据库事务中止'));
    try {
      work(store, done);
    } catch (error) {
      reject(error);
    }
  });
}

/** 单条键值读写（用于 JSON 数据，如聊天快照）。 */
export async function readLocalValue<T>(storeName: string, key: string): Promise<T | null> {
  return withLocalStore<T | null>(storeName, 'readonly', (store, done) => {
    const request = store.get(key);
    request.onsuccess = () => done((request.result as T | undefined) ?? null);
    request.onerror = () => done(null);
  });
}

export async function writeLocalValue(
  storeName: string,
  key: string,
  value: unknown,
): Promise<void> {
  await withLocalStore<void>(storeName, 'readwrite', (store, done) => {
    store.put(value, key);
    done(undefined);
  });
}

export async function deleteLocalValue(storeName: string, key: string): Promise<void> {
  await withLocalStore<void>(storeName, 'readwrite', (store, done) => {
    store.delete(key);
    done(undefined);
  });
}
