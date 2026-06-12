/**
 * db.js — IndexedDB wrapper for WalkTracker Pro
 * Stores activities with full GPS track data
 */

const DB = (() => {
  const DB_NAME    = 'walktracker-pro';
  const DB_VERSION = 1;
  const STORE      = 'activities';
  let _db = null;

  /** Open (or upgrade) the database */
  function open() {
    return new Promise((resolve, reject) => {
      if (_db) { resolve(_db); return; }

      const req = indexedDB.open(DB_NAME, DB_VERSION);

      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains(STORE)) {
          const store = db.createObjectStore(STORE, { keyPath: 'id', autoIncrement: true });
          store.createIndex('startTime', 'startTime', { unique: false });
        }
      };

      req.onsuccess = (e) => { _db = e.target.result; resolve(_db); };
      req.onerror   = (e) => reject(e.target.error);
    });
  }

  /** Save a new activity and return its id */
  async function saveActivity(activity) {
    const db   = await open();
    return new Promise((resolve, reject) => {
      const tx   = db.transaction(STORE, 'readwrite');
      const req  = tx.objectStore(STORE).add(activity);
      req.onsuccess = () => resolve(req.result);
      req.onerror   = () => reject(req.error);
    });
  }

  /** Load all activities, newest first */
  async function getAllActivities() {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx    = db.transaction(STORE, 'readonly');
      const req   = tx.objectStore(STORE).index('startTime').getAll();
      req.onsuccess = () => resolve((req.result || []).reverse());
      req.onerror   = () => reject(req.error);
    });
  }

  /** Get a single activity by id */
  async function getActivity(id) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx  = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).get(id);
      req.onsuccess = () => resolve(req.result);
      req.onerror   = () => reject(req.error);
    });
  }

  /** Delete an activity by id */
  async function deleteActivity(id) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx  = db.transaction(STORE, 'readwrite');
      const req = tx.objectStore(STORE).delete(id);
      req.onsuccess = () => resolve();
      req.onerror   = () => reject(req.error);
    });
  }

  return { saveActivity, getAllActivities, getActivity, deleteActivity };
})();
