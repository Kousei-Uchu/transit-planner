import type { CalibrationState } from '@transit/engine';
import type { CalibrationStore } from '@transit/app-core';

/**
 * The walking log and the learning switch live only in this browser (IndexedDB database "transit-walks", store "kv").
 * The log is a list of how much faster or slower each walk was than planned: no places and no times. Nothing is uploaded.
 */
const DB_NAME = 'transit-walks';
const STORE = 'kv';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Could not open the walking database.'));
  });
}

function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return open().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(STORE, mode);
        const request = work(tx.objectStore(STORE));
        tx.oncomplete = () => { db.close(); resolve(request.result); };
        tx.onerror = () => { db.close(); reject(tx.error ?? new Error('The walking database failed.')); };
        tx.onabort = () => { db.close(); reject(tx.error ?? new Error('The walking database was blocked.')); };
      }),
  );
}

export const indexedDbCalibrationStore: CalibrationStore = {
  read: () => run<unknown>('readonly', (s) => s.get('calibration')),
  write: async (value: CalibrationState) => { await run('readwrite', (s) => s.put(value, 'calibration')); },
};

export const indexedDbWalkSettings = {
  read: () => run<unknown>('readonly', (s) => s.get('settings')),
  write: async (value: unknown) => { await run('readwrite', (s) => s.put(value, 'settings')); },
};
