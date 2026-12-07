import type { Note, NotesStore } from '@transit/app-core';

/**
 * Notes live only in this browser (IndexedDB database "transit-notes", store "notes"). Nothing is uploaded.
 * Export and import (one JSON file) is the way to back notes up or move them to another device.
 */
const DB_NAME = 'transit-notes';
const STORE = 'notes';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE, { keyPath: 'id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Could not open the notes database.'));
  });
}

function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return open().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(STORE, mode);
        const request = work(tx.objectStore(STORE));
        tx.oncomplete = () => { db.close(); resolve(request.result); };
        tx.onerror = () => { db.close(); reject(tx.error ?? new Error('The notes database failed.')); };
        tx.onabort = () => { db.close(); reject(tx.error ?? new Error('The notes database was blocked.')); };
      }),
  );
}

export const indexedDbNotesStore: NotesStore = {
  list: () => run<Note[]>('readonly', (s) => s.getAll() as IDBRequest<Note[]>),
  put: async (note) => { await run('readwrite', (s) => s.put(note)); },
  remove: async (id) => { await run('readwrite', (s) => s.delete(id)); },
};

export function newNoteId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `n-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}
