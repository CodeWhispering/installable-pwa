/**
 * IndexedDB com promessas, só o necessário para o caderno.
 * Lojas: notas (por id), fila (mudanças esperando envio, em ordem), conflitos (por id da nota) e meta.
 */
export type StoreName = 'notas' | 'fila' | 'conflitos' | 'meta';

const VERSION = 1;

export function openDb(name: string, factory: IDBFactory = indexedDB): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = factory.open(name, VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      db.createObjectStore('notas', { keyPath: 'id' });
      db.createObjectStore('fila', { keyPath: 'seq', autoIncrement: true });
      db.createObjectStore('conflitos', { keyPath: 'id' });
      db.createObjectStore('meta', { keyPath: 'k' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('Feche as outras abas do caderno para atualizar o banco local.'));
  });
}

const done = <T>(req: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

/** Uma transação: tudo dentro de `fn` grava junto, ou nada grava. */
export function tx<T>(db: IDBDatabase, stores: StoreName[], mode: IDBTransactionMode, fn: (t: Tx) => Promise<T> | T): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = db.transaction(stores, mode);
    let result: T;
    let failed = false;
    const api: Tx = {
      get: (s, key) => done(t.objectStore(s).get(key)),
      all: (s) => done(t.objectStore(s).getAll()),
      put: (s, value) => done(t.objectStore(s).put(value)),
      add: (s, value) => done(t.objectStore(s).add(value)),
      del: (s, key) => done(t.objectStore(s).delete(key)).then(() => undefined),
      clear: (s) => done(t.objectStore(s).clear()).then(() => undefined),
      count: (s) => done(t.objectStore(s).count()),
    };
    Promise.resolve(fn(api)).then(
      (r) => (result = r),
      (e) => {
        failed = true;
        try {
          t.abort();
        } catch {
          /* já terminou */
        }
        reject(e);
      },
    );
    t.oncomplete = () => !failed && resolve(result);
    t.onerror = () => !failed && reject(t.error);
    t.onabort = () => !failed && reject(t.error ?? new Error('Transação cancelada.'));
  });
}

export type Tx = {
  get: <T = unknown>(s: StoreName, key: IDBValidKey) => Promise<T | undefined>;
  all: <T = unknown>(s: StoreName) => Promise<T[]>;
  put: (s: StoreName, value: unknown) => Promise<IDBValidKey>;
  add: (s: StoreName, value: unknown) => Promise<IDBValidKey>;
  del: (s: StoreName, key: IDBValidKey) => Promise<void>;
  clear: (s: StoreName) => Promise<void>;
  count: (s: StoreName) => Promise<number>;
};
