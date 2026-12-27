/**
 * تخزين ملفات المستندات في IndexedDB (مساحة أكبر بكتير من localStorage).
 * سجل الشهادة بيحفظ الميتاداتا بس: id، الاسم، النوع، الحجم، تاريخ الإضافة، وsha بعد المزامنة.
 */
/** أقصى حجم للملف الواحد: 100 ميجابايت (نفس حد GitHub للملف الواحد). */
export const MAX_DOC_BYTES = 100 * 1024 * 1024;
/** سقف مساحة المستندات على الجهاز: 1 جيجابايت. */
export const TOTAL_DOC_BYTES = 1024 * 1024 * 1024;
/** أقصى حجم بيتراح للمزامنة أوتوماتيك (الملفات الأكبر بتفضل على الجهاز). */
export const SYNC_DOC_BYTES = 25 * 1024 * 1024;

const DB_NAME = 'customs-dept-docs';
const DB_VERSION = 1;
const STORE = 'files';

let dbPromise = null;
let remoteFetcher = null;

/* ------------------------------------------------------------------ */
/* بديل للمتصفحات اللي بتمنع IndexedDB (زي فتح الملف مباشرة من file://) */
/* المستندات بتتحفظ في localStorage بحد صغير، مع رسالة واضحة للمستخدم.  */
/* ------------------------------------------------------------------ */
const LS_KEY = 'customs_dept_docs_v1';
const LS_MAX_TOTAL = 4 * 1024 * 1024;

function lsAll() {
  try { return JSON.parse(localStorage.getItem(LS_KEY) || '{}'); } catch (err) { return {}; }
}

function lsPut(obj) {
  localStorage.setItem(LS_KEY, JSON.stringify(obj));
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('تعذر قراءة الملف'));
    reader.onload = () => resolve(String(reader.result || ''));
    reader.readAsDataURL(blob);
  });
}

function dataUrlToBlob(dataUrl) {
  const [meta, b64] = String(dataUrl).split(',');
  const mime = (meta.match(/data:([^;]+)/) || [])[1] || 'application/octet-stream';
  const bin = atob(b64 || '');
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

async function lsSaveDoc({ id, name, mime, blob }) {
  const all = lsAll();
  const used = Object.values(all).reduce((sum, rec) => sum + (rec.size || 0), 0);
  if (used + blob.size > LS_MAX_TOTAL) {
    throw new Error('مساحة المستندات في نسخة الملف الواحد صغيرة (4 ميجا). شيل مستندات قديمة أو استخدم نسخة الموقع.');
  }
  all[id] = { name, mime, size: blob.size, savedAt: new Date().toISOString(), dataUrl: await blobToDataUrl(blob) };
  try {
    lsPut(all);
  } catch (err) {
    throw new Error('مساحة المتصفح اتملّت. شيل مستندات قديمة أو استخدم نسخة الموقع.');
  }
  return { id, name, mime, size: blob.size, addedAt: new Date().toISOString() };
}


function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) return reject(new Error('المتصفح لا يدعم IndexedDB'));
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('تعذر فتح مخزن المستندات'));
  });
  return dbPromise;
}

function tx(mode, run) {
  return openDb().then((db) => new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE, mode);
    const store = transaction.objectStore(STORE);
    let result;
    try { result = run(store); } catch (err) { reject(err); return; }
    transaction.oncomplete = () => resolve(result && result.__request ? result.__request.result : result);
    transaction.onerror = () => reject(transaction.error || new Error('تعذر تنفيذ العملية'));
    transaction.onabort = () => reject(transaction.error || new Error('تعذر تنفيذ العملية'));
  }));
}

export function newDocId() {
  return `doc_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

/** يحفظ ملف مستند ويرجّع ميتاداتا جاهزة لسجل الشهادة. */
export async function saveDocFile({ id, name, mime, blob }) {
  const docId = id || newDocId();
  try {
    await tx('readwrite', (store) => ({ __request: store.put({ id: docId, name, mime, blob, savedAt: new Date().toISOString() }) }));
  } catch (err) {
    return lsSaveDoc({ id: docId, name, mime, blob });
  }
  return { id: docId, name, mime, size: blob.size, addedAt: new Date().toISOString() };
}

export async function getDocRecord(id) {
  if (!id) return null;
  try {
    return await tx('readonly', (store) => ({ __request: store.get(id) }));
  } catch (err) {
    const rec = lsAll()[id];
    if (!rec || !rec.dataUrl) return null;
    return { id, name: rec.name, mime: rec.mime, blob: dataUrlToBlob(rec.dataUrl) };
  }
}

export async function deleteDocFile(id) {
  if (!id) return;
  try { await tx('readwrite', (store) => ({ __request: store.delete(id) })); } catch (err) { /* تم */ }
  try {
    const all = lsAll();
    if (all[id]) { delete all[id]; lsPut(all); }
  } catch (err) { /* تم */ }
}

/** مجموع أحجام المستندات المحفوظة على الجهاز. */
export async function docsTotalBytes() {
  try {
    const db = await openDb();
    return await new Promise((resolve) => {
      const transaction = db.transaction(STORE, 'readonly');
      const request = transaction.objectStore(STORE).openCursor();
      let total = 0;
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) { resolve(total); return; }
        const value = cursor.value;
        total += (value && value.blob && value.blob.size) || 0;
        cursor.continue();
      };
      request.onerror = () => resolve(total);
    });
  } catch (err) {
    try {
      return Object.values(lsAll()).reduce((sum, rec) => sum + (rec.size || 0), 0);
    } catch (e) { return 0; }
  }
}

/** يطلب من المتصفح إنه ما يمسحش بيانات التطبيق لما المساحة تقل. */
export async function requestPersistentStorage() {
  try {
    if (navigator.storage && navigator.storage.persist) {
      const granted = await navigator.storage.persisted ? await navigator.storage.persisted() : false;
      if (granted) return true;
      return await navigator.storage.persist();
    }
  } catch (err) { /* غير متاح */ }
  return false;
}

export async function docsStorageInfo() {
  try {
    if (navigator.storage && navigator.storage.estimate) {
      const est = await navigator.storage.estimate();
      return { usage: est.usage || 0, quota: est.quota || 0 };
    }
  } catch (err) { /* غير متاح */ }
  return null;
}

/** دالة بتنزّل ملف مستند من المزامنة لو مش موجود على الجهاز. */
export function setRemoteDocFetcher(fn) {
  remoteFetcher = typeof fn === 'function' ? fn : null;
}

export function hasRemoteDocFetcher() {
  return Boolean(remoteFetcher);
}

/**
 * يرجّع Blob للمستند: من IndexedDB، أو من dataUrl قديم، أو من المزامنة لو عنده sha.
 */
export async function resolveDocBlob(doc) {
  if (!doc) return null;
  if (doc.id) {
    const rec = await getDocRecord(doc.id);
    if (rec && rec.blob) return rec.blob;
  }
  if (doc.dataUrl) {
    try {
      const [meta, b64] = String(doc.dataUrl).split(',');
      const mime = (meta.match(/data:([^;]+)/) || [])[1] || doc.mime || 'application/octet-stream';
      const bin = atob(b64 || '');
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
      return new Blob([bytes], { type: mime });
    } catch (err) { return null; }
  }
  if (doc.sha && remoteFetcher) {
    const blob = await remoteFetcher(doc);
    if (blob) {
      if (!doc.id) return blob;
      await saveDocFile({ id: doc.id, name: doc.name || 'مستند', mime: doc.mime || blob.type, blob });
      return blob;
    }
  }
  return null;
}

/** ينقل مستندًا محفوظًا بالطريقة القديمة (dataUrl جوه السجل) إلى IndexedDB. */
export async function migrateLegacyDoc(doc) {
  if (!doc || doc.id || !doc.dataUrl) return doc;
  const blob = await resolveDocBlob(doc);
  if (!blob) return doc;
  const meta = await saveDocFile({ name: doc.name || 'مستند', mime: doc.mime || blob.type || 'application/octet-stream', blob });
  return { ...meta, kind: 'file' };
}
