import { renderVaultMarkdown } from '../lib/vault.js';

const DB_NAME = 'deepwork-vault-db';
const STORE = 'handles';
const HANDLE_KEY = 'shelfFile';

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function getStoredHandle() {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readonly');
    const req = tx.objectStore(STORE).get(HANDLE_KEY);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}

async function setStoredHandle(handle) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    if (handle) tx.objectStore(STORE).put(handle, HANDLE_KEY);
    else tx.objectStore(STORE).delete(HANDLE_KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export function supportsFileSystemVault() {
  return typeof window !== 'undefined' && typeof window.showSaveFilePicker === 'function';
}

export async function getVaultStatus() {
  if (!supportsFileSystemVault()) return { supported: false, connected: false, name: '', permission: 'unsupported' };
  try {
    const handle = await getStoredHandle();
    if (!handle) return { supported: true, connected: false, name: '', permission: 'none' };
    const perm = (await handle.queryPermission?.({ mode: 'readwrite' })) || 'prompt';
    return { supported: true, connected: true, name: handle.name || 'deepwork-shelf.md', permission: perm };
  } catch {
    return { supported: true, connected: false, name: '', permission: 'none' };
  }
}

export async function connectVaultFile(snapshotState) {
  if (!supportsFileSystemVault()) return { ok: false, reason: 'unsupported' };
  const handle = await window.showSaveFilePicker({
    suggestedName: 'deepwork-shelf.md',
    types: [{ description: 'Markdown file (Obsidian / iCloud / Dropbox)', accept: { 'text/markdown': ['.md'] } }]
  });
  await setStoredHandle(handle);
  const wrote = await writeToHandle(handle, snapshotState);
  return { ok: wrote, name: handle.name || 'deepwork-shelf.md' };
}

export async function disconnectVaultFile() {
  await setStoredHandle(null);
}

async function writeToHandle(handle, state) {
  const md = renderVaultMarkdown(state);
  const writable = await handle.createWritable();
  await writable.write(md);
  await writable.close();
  return true;
}

/**
 * Best-effort sync to the connected local Markdown file without prompting unexpectedly.
 * Pass requestPermission = true only from an explicit user click gesture.
 */
export async function syncVaultNow(state, { requestPermission = false } = {}) {
  if (!supportsFileSystemVault()) return { ok: false, reason: 'unsupported' };
  try {
    const handle = await getStoredHandle();
    if (!handle) return { ok: false, reason: 'unconnected' };
    let perm = await handle.queryPermission({ mode: 'readwrite' });
    if (perm !== 'granted' && requestPermission) {
      perm = await handle.requestPermission({ mode: 'readwrite' });
    }
    if (perm !== 'granted') return { ok: false, reason: 'needs_permission', name: handle.name };
    await writeToHandle(handle, state);
    return { ok: true, name: handle.name };
  } catch {
    return { ok: false, reason: 'write_failed' };
  }
}
