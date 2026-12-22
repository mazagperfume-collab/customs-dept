/**
 * طبقة البيانات — منفصلة تمامًا عن الواجهة.
 *
 * الواجهة لا تعرف إن كانت البيانات في المتصفح أو على سيرفر:
 * تتعامل فقط مع Store، والـ Store يكتب ويقرأ من "مُهايئ" (adapter).
 * لإضافة عدة مستخدمين لاحقًا: استبدل LocalAdapter بـ RestAdapter (نموذج أدناه)
 * وأضف سيرفرًا — بدون تغيير أي شاشة.
 */
import { APP, COLLECTIONS, LEGACY_KEYS } from './schema.js';
import { SUBMISSION_COLL, LOCK_ERROR, applyCertificateChange, certificateLocked, initCertificateLock } from './certificate-audit.js';

import { withInboundAudit } from './inbound-audit.js';

let counter = 0;
export function uid(prefix = 'r') {
  counter += 1;
  return `${prefix}_${Date.now().toString(36)}${counter.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/* ------------------------------- المُهايئات ------------------------------- */

export class LocalAdapter {
  constructor(key) {
    this.key = key;
  }
  async read() {
    try {
      const raw = localStorage.getItem(this.key);
      return raw ? JSON.parse(raw) : null;
    } catch (err) {
      console.warn('تعذر قراءة البيانات المحلية', err);
      return null;
    }
  }
  async write(data) {
    localStorage.setItem(this.key, JSON.stringify(data));
  }
  describe() {
    return 'محفوظة على هذا الجهاز';
  }
}

export class MemoryAdapter {
  constructor() {
    this.data = null;
  }
  async read() {
    return this.data ? JSON.parse(JSON.stringify(this.data)) : null;
  }
  async write(data) {
    this.data = JSON.parse(JSON.stringify(data));
  }
  describe() {
    return 'مؤقتة — لم يتم حفظها';
  }
}

/**
 * نموذج جاهز للربط بسيرفر (عدة موظفين على نفس البيانات) — غير مستخدم الآن.
 *   GET    /api/state            => { shipments, inbounds, ... , settings }
 *   PUT    /api/state            => استبدال الحالة (نسخة احتياطية)
 *   POST   /api/:collection      => إضافة
 *   PATCH  /api/:collection/:id  => تعديل
 *   DELETE /api/:collection/:id  => حذف
 */
export class RestAdapter {
  constructor(baseUrl, token) {
    this.baseUrl = baseUrl.replace(/\/$/, '');
    this.token = token;
  }
  headers() {
    const h = { 'Content-Type': 'application/json' };
    if (this.token) h.Authorization = `Bearer ${this.token}`;
    return h;
  }
  async read() {
    const res = await fetch(`${this.baseUrl}/state`, { headers: this.headers() });
    if (!res.ok) throw new Error('تعذر تحميل البيانات من السيرفر');
    return res.json();
  }
  async write(data) {
    const res = await fetch(`${this.baseUrl}/state`, {
      method: 'PUT', headers: this.headers(), body: JSON.stringify(data)
    });
    if (!res.ok) throw new Error('تعذر حفظ البيانات على السيرفر');
  }
  describe() {
    return 'محفوظة على السيرفر — مشتركة';
  }
}

/* --------------------------------- المخزن -------------------------------- */

export function emptyState() {
  const state = {
    schemaVersion: APP.schemaVersion,
    settings: {
      org: APP.defaultOrg,
      dept: APP.defaultDept,
      preparedBy: '',
      preparedRole: '',
      defaultCurrency: 'USD',
      defaultVat: 14
    },
    updatedAt: ''
  };
  Object.keys(COLLECTIONS).forEach((key) => { state[key] = []; });
  return state;
}

export class Store {
  constructor(adapter) {
    this.adapter = adapter;
    this.state = emptyState();
    this.listeners = new Set();
    this.saveError = '';
  }

  async init() {
    const loaded = await this.adapter.read();
    this.state = this.migrate(loaded);
    return this.state;
  }

  migrate(raw) {
    const base = emptyState();
    if (!raw || typeof raw !== 'object') return base;
    const out = { ...base, settings: { ...base.settings, ...(raw.settings || {}) } };
    Object.keys(COLLECTIONS).forEach((key) => {
      const rows = Array.isArray(raw[key]) ? raw[key] : [];
      out[key] = rows.map((row) => this.normalize(key, row));
    });
    out.updatedAt = raw.updatedAt || '';
    return out;
  }

  normalize(coll, row) {
    const blank = COLLECTIONS[coll].blank();
    const merged = normalizeDates(coll, { ...blank, ...(row || {}) });
    if (!merged.id) merged.id = uid(coll.slice(0, 3));
    if (!merged.createdAt) merged.createdAt = new Date().toISOString();
    if (!merged.updatedAt) merged.updatedAt = merged.createdAt;
    if (coll === 'shipments') merged.docs = merged.docs && typeof merged.docs === 'object' ? merged.docs : {};
    if (coll === 'outbounds') {
      merged.items = Array.isArray(merged.items) ? merged.items : [];
      merged.allocations = Array.isArray(merged.allocations) ? merged.allocations : [];
    }
    if (coll === 'subsidyCerts') {
      merged.items = Array.isArray(merged.items) ? merged.items : [];
      merged.docs = Array.isArray(merged.docs) ? merged.docs : [];
    }
    if (coll === 'transfers') {
      merged.invoiceNos = Array.isArray(merged.invoiceNos) ? merged.invoiceNos : [];
      merged.certNos = Array.isArray(merged.certNos) ? merged.certNos : [];
      merged.invoiceAllocations = Array.isArray(merged.invoiceAllocations) ? merged.invoiceAllocations : [];
      merged.docs = Array.isArray(merged.docs) ? merged.docs : [];
    }
    return merged;
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  notify() {
    this.listeners.forEach((fn) => {
      try { fn(this.state); } catch (err) { console.error(err); }
    });
  }

  async persist() {
    this.state.updatedAt = new Date().toISOString();
    try {
      await this.adapter.write(this.state);
      this.saveError = '';
    } catch (err) {
      this.saveError = err && err.message ? err.message : 'تعذر حفظ البيانات';
      throw err;
    } finally {
      this.notify();
    }
  }

  list(coll) { return this.state[coll] || []; }

  find(coll, id) { return this.list(coll).find((row) => row.id === id) || null; }

  async insert(coll, values) {
    let row = this.normalize(coll, { ...values, id: values.id || uid(coll.slice(0, 3)) });
    row.createdAt = new Date().toISOString();
    row.updatedAt = row.createdAt;
    if (coll === SUBMISSION_COLL) row = initCertificateLock(row, this.state.settings.preparedBy, row.createdAt);
    this.state[coll] = [row, ...this.list(coll)];
    await this.persist();
    return row;
  }

  async insertMany(coll, rows) {
    const prepared = rows.map((values) => {
      const row = this.normalize(coll, { ...values, id: values.id || uid(coll.slice(0, 3)) });
      row.createdAt = row.createdAt || new Date().toISOString();
      row.updatedAt = new Date().toISOString();
      return coll === SUBMISSION_COLL ? initCertificateLock(row, this.state.settings.preparedBy, row.updatedAt) : row;
    });
    this.state[coll] = [...prepared, ...this.list(coll)];
    await this.persist();
    return prepared;
  }

  /** يطبّق الاستيراد كوحدة واحدة حتى لا يتبقى نصف ملف لو امتلأ التخزين. */
  async createShipmentAndLink(certId, values) {
    const state = this.state, previous = { shipments: state.shipments, inbounds: state.inbounds, updatedAt: state.updatedAt };
    const cert = this.find('inbounds', certId);
    if (!cert || this.find('shipments', values.id)) throw new Error('تعذر الربط؛ أحد السجلات اتغير.');
    const now = new Date().toISOString();
    const shipment = this.normalize('shipments', { ...values, createdAt: now, updatedAt: now });
    const inbound = { ...cert, ...withInboundAudit(cert, { shipmentId: shipment.id, acid: shipment.acid }, { ...state, shipments: [shipment, ...state.shipments] }, now), updatedAt: now };
    state.shipments = [shipment, ...previous.shipments];
    state.inbounds = previous.inbounds.map((row) => row.id === certId ? inbound : row);
    try { await this.persist(); }
    catch (err) { Object.assign(state, previous); throw err; }
    return { shipment, inbound };
  }

  async applyNafezaShipments(additions, updates) {
    const state = this.state;
    const previous = state.shipments;
    const previousTime = state.updatedAt;
    const at = new Date().toISOString();
    const edits = new Map(updates.map(({id, patch}) => [id, patch]));
    const changed = [];
    const existing = previous.map((row) => {
      if (!edits.has(row.id)) return row;
      const next = { ...row, ...edits.get(row.id), id: row.id, createdAt: row.createdAt, updatedAt: at };
      changed.push(next);
      return next;
    });
    const added = additions.map((row) => this.normalize('shipments', { ...row, id: row.id || uid('shi'), createdAt: at, updatedAt: at }));
    state.shipments = [...added, ...existing];
    try { await this.persist(); }
    catch (err) { state.shipments = previous; state.updatedAt = previousTime; throw err; }
    return [...added, ...changed];
  }

  async update(coll, id, patch, audit = {}) {
    if (coll === 'inbounds' && audit.expectedUpdatedAt !== undefined && this.find(coll, id)?.updatedAt !== audit.expectedUpdatedAt) {
      throw new Error('الشهادة اتغيرت على جهاز آخر. افتحها من جديد قبل الحفظ.');
    }
    let updated = null;
    this.state[coll] = this.list(coll).map((row) => {
      if (row.id !== id) return row;
      const at = new Date().toISOString();
      const values = coll === SUBMISSION_COLL ? applyCertificateChange(row, patch, { ...audit, by: audit.by || this.state.settings.preparedBy, at }) : coll === 'inbounds' ? withInboundAudit(row, patch, this.state, at) : patch;
      updated = { ...row, ...values, id: row.id, createdAt: row.createdAt, updatedAt: at };
      return updated;
    });
    await this.persist();
    return updated;
  }

  /** استبدال مجموعة كاملة (تُستخدم بعد إعادة حساب FIFO). */
  async replaceCollection(coll, rows) {
    this.state[coll] = rows;
    await this.persist();
  }

  async commitBulkDelete(coll, ids, next) {
    const previous = this.state;
    const keys = new Set(ids.map(String));
    if (coll === SUBMISSION_COLL && this.list(coll).some((row) => keys.has(String(row.id)) && certificateLocked(row))) throw new Error(LOCK_ERROR);
    const removed = this.list(coll).filter((row) => keys.has(String(row.id)));
    if (removed.length !== keys.size) throw new Error('السجلات اتغيرت؛ راجع التحديد.');
    const changedExports = [];
    const before = new Map((previous.outbounds || []).map((row) => [row.id, row]));
    const outbounds = (next.outbounds || []).map((row) => {
      if (!before.has(row.id) || JSON.stringify(before.get(row.id)) === JSON.stringify(row)) return row;
      const updated = { ...row, updatedAt: new Date().toISOString() };
      changedExports.push(updated);
      return updated;
    });
    this.state = { ...previous, [coll]: next[coll], outbounds };
    try { await this.persist(); }
    catch (err) { this.state = previous; throw err; }
    return { removed, changedExports };
  }

  async remove(coll, id) {
    if (coll === SUBMISSION_COLL && certificateLocked(this.find(coll, id))) throw new Error(LOCK_ERROR);
    this.state[coll] = this.list(coll).filter((row) => row.id !== id);
    await this.persist();
  }

  async setSettings(patch) {
    this.state.settings = { ...this.state.settings, ...patch };
    await this.persist();
  }

  async replaceAll(data) {
    this.state = this.migrate(data);
    await this.persist();
  }

  async clearAll() {
    this.state = emptyState();
    await this.persist();
  }

  snapshot() {
    return JSON.parse(JSON.stringify(this.state));
  }
}

/* --------------------- استيراد النسخ القديمة (الثلاث صفحات) --------------- */

/** يكتشف نوع النسخة القديمة من شكل بياناتها. */
export function detectLegacy(raw) {
  if (!raw || typeof raw !== 'object') return 'unknown';
  if (Array.isArray(raw.inbounds) || Array.isArray(raw.boms) || Array.isArray(raw.outbounds)) return 'temp';
  if (Array.isArray(raw.certs) || Array.isArray(raw.clientTransfers) || Array.isArray(raw.items)) return 'subsidy';
  if (Array.isArray(raw.shipments) || Array.isArray(raw.hs) || Array.isArray(raw.finance) || Array.isArray(raw.temp)) return 'shipments';
  if (raw.data && typeof raw.data === 'object') return detectLegacy(raw.data);
  return 'unknown';
}

/** يقرأ مفاتيح النسخ القديمة من نفس المتصفح إن وُجدت. */
export function readLegacyFromBrowser() {
  const found = [];
  try {
    const a = localStorage.getItem(LEGACY_KEYS.shipmentsPage);
    if (a) found.push({ source: 'صفحة الشحنات القديمة', data: JSON.parse(a) });
  } catch (err) { /* ignore */ }
  try {
    const b = localStorage.getItem(LEGACY_KEYS.tempPage);
    if (b) found.push({ source: 'صفحة السماح المؤقت القديمة', data: JSON.parse(b) });
  } catch (err) { /* ignore */ }
  try {
    const certs = localStorage.getItem('exp_certs');
    if (certs) {
      const read = (k) => {
        try { return JSON.parse(localStorage.getItem(k)) || []; } catch (e) { return []; }
      };
      found.push({
        source: 'صفحة دعم الصادرات القديمة',
        data: {
          certs: JSON.parse(certs),
          clients: read('exp_clients'),
          items: read('exp_items'),
          collections: read('exp_collections'),
          clientTransfers: read('exp_client_transfers'),
          settings: read('exp_settings')
        }
      });
    }
  } catch (err) { /* ignore */ }
  return found;
}

function num(v) { return Number(String(v === undefined || v === null ? 0 : v).replace(/[^\d.\-]/g, '')) || 0; }

/** يحوّل أي تاريخ مكتوب dd/mm/yyyy (أو yyyy-mm-dd) إلى ISO. */
export function toISODate(v) {
  const s = String(v === undefined || v === null ? '' : v).trim();
  if (!s) return '';
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const dmy = s.match(/^(\d{1,2})[/.](\d{1,2})[/.](\d{4})$/);
  if (dmy) return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  return '';
}

/** حقول التاريخ لكل مجموعة — تُطبَّع دائمًا إلى ISO. */
const DATE_FIELDS = {
  shipments: ['eta', 'free', 'releaseDate'],
  inbounds: ['releaseDate', 'factoryArrival', 'invoiceDate', 'guaranteeDate', 'guaranteeExpiry', 'arrivalDate', 'shippingDate', 'brokerDocsDate', 'bankDocsDate'],
  outbounds: ['exportDate'],
  costs: ['date'],
  officeEntries: ['date'],
  subsidyCerts: ['certDate', 'deadlineDate', 'invDate', 'blDate', 'inwardDate'],
  collections: ['date', 'certDate'],
  transfers: ['transferDate', 'receivedDate']
};

export function normalizeDates(coll, row) {
  const fields = DATE_FIELDS[coll] || [];
  const out = { ...row };
  fields.forEach((f) => {
    if (out[f] !== undefined) out[f] = toISODate(out[f]);
  });
  return out;
}

/**
 * يحوّل نسخة قديمة إلى مجموعات المخزن الحالي.
 * ترجع { counts, notes } — counts لكل مجموعة وملاحظات لما لم يكن ممكنًا نقله.
 */
export function legacyToState(raw) {
  const kind = detectLegacy(raw);
  const out = {};
  const notes = [];
  const push = (coll, row) => {
    out[coll] = out[coll] || [];
    out[coll].push(row);
  };

  if (kind === 'shipments') {
    (raw.shipments || []).forEach((s) => push('shipments', {
      code: s.id || s.code || '', type: s.type || '', party: s.party || '', acid: s.acid || '',
      bl: s.bl || '', inco: s.inco || 'FOB', port: s.port || '', eta: s.eta || '', free: s.free || '',
      status: s.status || '', broker: s.broker || '', notes: s.notes || ''
    }));
    (raw.hs || []).forEach((h) => push('hs', {
      code: h.code || '', desc: h.desc || '', num: h.num || '', duty: num(h.duty), vat: num(h.vat),
      agr: h.agr || '', reg: h.reg || '', notes: h.notes || ''
    }));
    (raw.finance || []).forEach((f) => push('costs', {
      sh: f.sh || '', val: num(f.val), fx: num(f.fx) || 1, duty: num(f.duty), vat: num(f.vat),
      wht: num(f.wht), ag: num(f.ag), tr: num(f.tr), br: num(f.br), pen: num(f.pen),
      st: f.st || 'مفتوحة'
    }));
    (raw.temp || []).forEach((t) => push('inbounds', {
      certNo: t.imp || '', releaseDate: t.rel || '', qty: num(t.qtyIn), materialName: '',
      notes: `مستورد من النسخة القديمة — كمية مخصومة سابقًا: ${num(t.qtyOut)} — شهادة الصادر: ${t.exp || '-'} — حالة الدعم: ${t.sup || '-'}`
    }));
    if ((raw.temp || []).length) {
      notes.push('سجلات السماح المؤقت القديمة نُقلت كشهادات وارد بدون بيانات الضمان (الصفحة القديمة لم تكن تحتوي عليها).');
    }
  } else if (kind === 'temp') {
    (raw.inbounds || []).forEach((i) => push('inbounds', {
      serialNo: i.serialNo || '', certNo: i.certNo || '', year: i.year || '', releaseDate: i.releaseDate || '',
      factoryArrival: i.factoryArrival || '', supplierName: i.supplierName || '', invoiceNo: i.invoiceNo || '',
      invoiceDate: i.invoiceDate || '', materialName: i.materialName || '', productType: i.productType || '',
      qty: num(i.qty), unitPrice: num(i.unitPrice), customsOffice: i.customsOffice || '',
      guaranteeType: i.guaranteeType || '', bankName: i.bankName || '', guaranteeDate: i.guaranteeDate || '',
      guaranteeExpiry: i.guaranteeExpiry || '', guaranteeNo: i.guaranteeNo || '', taxValue: num(i.taxValue)
    }));
    (raw.boms || []).forEach((b) => push('boms', {
      prodCode: b.prodCode || '', prodName: b.prodName || '', productType: b.productType || '',
      materialName: b.materialName || '', unit: b.unit || 'طن', netQty: num(b.netQty),
      wastePct: num(b.wastePct), totalQtyPerUnit: num(b.totalQtyPerUnit),
      consumptionPct: b.consumptionPct === null || b.consumptionPct === undefined ? null : num(b.consumptionPct)
    }));
    (raw.outbounds || []).forEach((o) => push('outbounds', {
      certNo: o.certNo || '', year: o.year || '', exportDate: o.exportDate || '', customer: o.customer || '',
      items: (o.items || []).map((it) => ({
        productType: it.productType || '', prodCode: it.prodCode || '', prodName: it.prodName || '', qty: num(it.qty)
      })),
      allocations: []
    }));
    notes.push('تسويات FIFO أُعيد حسابها من جديد بعد الاستيراد.');
  } else if (kind === 'subsidy') {
    (raw.clients || []).forEach((c) => push('subsidyClients', {
      name: c.name || c.clientName || '', country: c.country || '', notes: c.notes || ''
    }));
    (raw.items || []).forEach((i) => push('subsidyItems', {
      year: i.year || '', code: i.code || '', name: i.name || '',
      localPercent: num(i.localPercent), supportPercent: num(i.supportPercent)
    }));
    (raw.certs || []).forEach((c) => push('subsidyCerts', {
      fileNo: c.fileNo || '', certYear: c.certYear || '', certNo: c.certNo || '', certDate: c.certDate || '',
      deadlineDate: c.deadlineDate || '', totInvForeign: num(c.totInvForeign), totNetTon: num(c.totNetTon),
      invNo: c.invNo || '', invDate: c.invDate || '', orderNo: c.orderNo || '', clientName: c.clientName || '',
      destCountry: c.destCountry || '', invQtyForeign: num(c.invQtyForeign), invValForeign: num(c.invValForeign),
      currency: c.currency || 'USD', exchangeRate: num(c.exchangeRate), totInvEGP: num(c.totInvEGP),
      shippingType: c.shippingType || '', customOffice: c.customOffice || '', shippingPort: c.shippingPort || '',
      blNo: c.blNo || '', blDate: c.blDate || '', shippingLine: c.shippingLine || '',
      blNetTon: num(c.blNetTon), inwardNo: c.inwardNo || '', inwardDate: c.inwardDate || '',
      councilFormNo: c.councilFormNo || '', status: c.status || '', docs: c.docs || [],
      items: (c.items || []).map((it) => ({
        code: it.code || '', netTon: num(it.netTon), totalForeign: num(it.totalForeign),
        localPercent: num(it.localPercent), supportPercent: num(it.supportPercent),
        totalEGP: num(it.totalEGP), supportAmount: num(it.supportAmount)
      }))
    }));
    (raw.collections || []).forEach((c) => push('collections', {
      certNo: c.certNo || '', certDate: c.certDate || '', method: c.method || '', chequeNo: c.chequeNo || '',
      bankName: c.bankName || '', date: c.date || '', amount: num(c.amount), whtTax: num(c.whtTax),
      stampDuty: num(c.stampDuty), taxDebt: num(c.taxDebt), finExpense: num(c.finExpense),
      netAmount: num(c.netAmount), notes: c.notes || ''
    }));
    if (raw.settings) {
      out.settings = {
        org: raw.settings.companyName || raw.settings.org || '',
        dept: raw.settings.deptName || raw.settings.dept || '',
        preparedBy: raw.settings.preparedBy || '',
        preparedRole: raw.settings.preparedRole || ''
      };
    }
    (raw.clientTransfers || []).forEach((t) => push('transfers', {
      invoiceNos: t.invoiceNos || (t.invoiceNo ? [t.invoiceNo] : []),
      certNos: t.certNos || (t.certNo ? [t.certNo] : []),
      invoiceAllocations: t.invoiceAllocations || [], clientName: t.clientName || '',
      councilFormNo: t.councilFormNo || '', amount: num(t.amount), currency: t.currency || 'USD',
      bankName: t.bankName || '', transferDate: t.transferDate || '', receivedDate: t.receivedDate || '',
      notes: t.notes || '', docs: t.docs || []
    }));
  } else {
    throw new Error('شكل الملف غير معروف — استخدم نسخة احتياطية من إحدى الصفحات القديمة أو من هذا البرنامج.');
  }

  const counts = {};
  Object.keys(out).forEach((k) => { counts[k] = out[k].length; });
  return { kind, collections: out, counts, notes };
}

/** يفتح المخزن، ويستخدم الذاكرة إذا كان تخزين المتصفح غير متاح. */
export async function openStore() {
  let adapter = new LocalAdapter(APP.storageKey);
  let ok = true;
  try {
    const probe = `${APP.storageKey}__probe`;
    localStorage.setItem(probe, '1');
    localStorage.removeItem(probe);
  } catch (err) {
    ok = false;
  }
  if (!ok) adapter = new MemoryAdapter();
  const store = new Store(adapter);
  await store.init();
  return store;
}
