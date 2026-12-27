import type { SavedTripsState, SavedTripsStore } from '@transit/app-core';

/**
 * The saved trips live only in this browser (IndexedDB database "transit-saved-trips", store "kv"). Nothing is uploaded and
 * nothing is shared with the iPhone app (docs/saved-trips.md).
 */
const DB_NAME = 'transit-saved-trips';
const STORE = 'kv';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Could not open the saved trips database.'));
  });
}

function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return open().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(STORE, mode);
        const request = work(tx.objectStore(STORE));
        tx.oncomplete = () => { db.close(); resolve(request.result); };
        tx.onerror = () => { db.close(); reject(tx.error ?? new Error('The saved trips database failed.')); };
        tx.onabort = () => { db.close(); reject(tx.error ?? new Error('The saved trips database was blocked.')); };
      }),
  );
}

export const indexedDbSavedTripsStore: SavedTripsStore = {
  read: () => run<unknown>('readonly', (s) => s.get('trips')),
  write: async (value: SavedTripsState) => { await run('readwrite', (s) => s.put(value, 'trips')); },
};
