import { useEffect, useState } from 'react';

const databaseName = 'wisp-home-data';
const storeName = 'preferences';
const channelName = 'wisp-home-data-changes';

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(databaseName, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(storeName);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function readValue<T>(key: string, fallback: T): Promise<T> {
  const database = await openDatabase();
  try {
    return await new Promise<T>((resolve, reject) => {
      const request = database.transaction(storeName).objectStore(storeName).get(key);
      request.onsuccess = () => resolve(request.result ?? fallback);
      request.onerror = () => reject(request.error);
    });
  } finally {
    database.close();
  }
}

async function updateValue<T>(key: string, fallback: T, update: (current: T) => T): Promise<T> {
  const database = await openDatabase();
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = database.transaction(storeName, 'readwrite');
      const store = transaction.objectStore(storeName);
      const request = store.get(key);
      let next: T;
      request.onsuccess = () => {
        next = update(request.result ?? fallback);
        store.put(next, key);
      };
      transaction.oncomplete = () => resolve(next);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
}

export function useLocalData<T>(key: string, initial: T) {
  const [value, setValue] = useState(initial);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let mounted = true;
    const refresh = () => {
      void readValue(key, initial).then(result => {
        if (mounted) {
          setValue(result);
          setReady(true);
        }
      }).catch(cause => {
        if (mounted) setError(String(cause));
      });
    };
    refresh();
    const channel = new BroadcastChannel(channelName);
    channel.onmessage = event => { if (event.data === key) refresh(); };
    return () => {
      mounted = false;
      channel.close();
    };
  }, [key, initial]);

  async function update(fn: (current: T) => T) {
    try {
      setError('');
      setValue(await updateValue(key, initial, fn));
      const channel = new BroadcastChannel(channelName);
      channel.postMessage(key);
      channel.close();
      return true;
    } catch (cause) {
      setError(String(cause));
      return false;
    }
  }

  return { value, ready, error, update };
}

export function localDate(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}
