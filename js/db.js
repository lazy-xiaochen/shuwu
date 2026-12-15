/**
 * IndexedDB storage layer (shuwu-db v4)
 * Stores:
 *  - books:    book metadata, progress, cover thumbnail, reading seconds, readCount, intro
 *  - content:  chapter HTML list & volume headers
 *  - marks:    highlights & bookmarks (indexed by bookId)
 *  - sessions: daily reading duration logs (keyPath: 'date', YYYY-MM-DD)
 *  - lists:    custom booklists (many-to-many via bookIds[])
 *  - notes:    standalone literary notes & writing inspirations
 *  - meta:     app-level key-value settings (goal, dailyGoalMin, prefs)
 */

export const DB_NAME = 'shuwu-db';
export const DB_VER = 4;

let db = null;

export function getDB() {
  return db;
}

export function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VER);
    req.onupgradeneeded = ev => {
      const d = req.result;
      const old = ev.oldVersion || 0;
      if (!d.objectStoreNames.contains('books')) {
        d.createObjectStore('books', { keyPath: 'id' });
      }
      if (!d.objectStoreNames.contains('content')) {
        d.createObjectStore('content', { keyPath: 'id' });
      }
      if (old < 2) {
        if (!d.objectStoreNames.contains('marks')) {
          const m = d.createObjectStore('marks', { keyPath: 'id' });
          m.createIndex('bookId', 'bookId', { unique: false });
        }
        if (!d.objectStoreNames.contains('meta')) {
          d.createObjectStore('meta', { keyPath: 'key' });
        }
      }
      if (old < 3) {
        if (!d.objectStoreNames.contains('sessions')) {
          d.createObjectStore('sessions', { keyPath: 'date' });
        }
      }
      if (old < 4) {
        if (!d.objectStoreNames.contains('lists')) {
          d.createObjectStore('lists', { keyPath: 'id' });
        }
        if (!d.objectStoreNames.contains('notes')) {
          d.createObjectStore('notes', { keyPath: 'id' });
        }
      }
    };
    req.onsuccess = () => {
      db = req.result;
      resolve(db);
    };
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('另一个标签页还开着旧版书屋，请先关闭它再刷新'));
  });
}

export function tx(stores, mode, fn) {
  return new Promise((resolve, reject) => {
    if (!db) {
      reject(new Error('数据库尚未初始化'));
      return;
    }
    const t = db.transaction(stores, mode);
    let out;
    try {
      const target = Array.isArray(stores)
        ? stores.map(name => t.objectStore(name))
        : t.objectStore(stores);
      const r = fn(target, t);
      if (r && typeof r === 'object' && 'onsuccess' in r) {
        r.onsuccess = () => { out = r.result; };
      } else if (r !== undefined) {
        out = r;
      }
    } catch (err) {
      reject(err);
      return;
    }
    t.oncomplete = () => resolve(out);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('存储失败，可能是浏览器空间不足'));
  });
}

export const dbAll = store => tx(store, 'readonly', st => st.getAll());
export const dbGet = (store, id) => tx(store, 'readonly', st => st.get(id));
export const dbPut = (store, val) => tx(store, 'readwrite', st => st.put(val));
export const dbDel = (store, id) => tx(store, 'readwrite', st => st.delete(id));

export function dbMarksByBook(bookId) {
  return tx('marks', 'readonly', st => {
    if (st.indexNames.contains('bookId')) {
      return st.index('bookId').getAll(IDBKeyRange.only(bookId));
    }
    return st.getAll();
  }).then(list => (list || []).filter(m => m.bookId === bookId));
}

export async function dbDeleteBookAtomic(bookId) {
  const marks = await dbMarksByBook(bookId);
  const lists = await dbAll('lists');
  await tx(['books', 'content', 'marks', 'lists'], 'readwrite', ([booksSt, contentSt, marksSt, listsSt]) => {
    booksSt.delete(bookId);
    contentSt.delete(bookId);
    for (const m of marks) {
      marksSt.delete(m.id);
    }
    for (const list of lists) {
      if (Array.isArray(list.bookIds) && list.bookIds.includes(bookId)) {
        list.bookIds = list.bookIds.filter(id => id !== bookId);
        list.updated = Date.now();
        listsSt.put(list);
      }
    }
  });
  return marks.length;
}

export async function dbRecordReading(date, bookId, deltaSec) {
  const sec = Math.max(0, Math.round(deltaSec));
  if (!sec || !db) return;
  await tx('sessions', 'readwrite', st => {
    const req = st.get(date);
    req.onsuccess = () => {
      const cur = req.result || { date, seconds: 0, books: {} };
      cur.seconds = (cur.seconds || 0) + sec;
      if (!cur.books || typeof cur.books !== 'object') cur.books = {};
      if (bookId) cur.books[bookId] = (cur.books[bookId] || 0) + sec;
      st.put(cur);
    };
  });
}

export async function metaGet(key) {
  const r = await dbGet('meta', key);
  return r ? r.value : undefined;
}

export const metaPut = (key, value) => dbPut('meta', { key, value });
