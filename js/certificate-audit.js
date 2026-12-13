/** قفل الشهادة الجمركية بعد التقديم وسجل محلي للتعديلات اللاحقة. */
import { SUBSIDY_STATUS } from './schema.js';

export const SUBMISSION_COLL = 'subsidyCerts';
export const LOCK_ERROR = 'الشهادة مقفولة بعد التقديم. فك القفل مع تسجيل السبب أولًا.';
const SUBMITTED = SUBSIDY_STATUS[1];
const postSubmission = (status) => SUBSIDY_STATUS.indexOf(status) >= 1;

const FIELDS = {
  fileNo: 'رقم التسلسل', certYear: 'سنة الشهادة', certNo: 'رقم الشهادة الجمركية', certDate: 'تاريخ الشهادة',
  deadlineDate: 'نهاية المهلة القانونية', clientName: 'اسم العميل', destCountry: 'بلد التصدير', invNo: 'رقم الفاتورة',
  invDate: 'تاريخ الفاتورة', orderNo: 'رقم الطلبية', currency: 'العملة', exchangeRate: 'سعر الصرف',
  shippingType: 'نظام الشحن', customOffice: 'الجمرك', shippingPort: 'ميناء الشحن', blNo: 'رقم بوليصة الشحن',
  blDate: 'تاريخ بوليصة الشحن', shippingLine: 'الخط الملاحي', blNetTon: 'كمية بوليصة الشحن', inwardNo: 'رقم الملف الوارد',
  inwardDate: 'تاريخ الوارد', councilFormNo: 'رقم استمارة المجلس التصديري', status: 'حالة الملف', notes: 'ملاحظات',
  totInvForeign: 'إجمالي القيمة بالعملة', totInvEGP: 'إجمالي القيمة بالجنيه', totNetTon: 'إجمالي الكمية',
  diffTon: 'فرق الكمية', invQtyForeign: 'الكمية بالفاتورة', invValForeign: 'قيمة الفاتورة بالعملة',
  itemCode: 'كود الصنف', localPercent: 'نسبة المكون المحلي', supportPercent: 'نسبة الدعم'
};
const ITEMS = { code:'الكود', netTon:'الكمية', totalForeign:'القيمة بالعملة', localPercent:'نسبة المكون المحلي', supportPercent:'نسبة الدعم', totalEGP:'القيمة بالجنيه', supportAmount:'مبلغ الدعم' };

export function certificateLocked(record) {
  return Boolean(record) && (record.submissionLocked === true || (record.submissionLocked !== false && postSubmission(record.status)));
}

export function certificateHasAudit(record) {
  return Boolean(record && (certificateLocked(record) || Array.isArray(record.auditHistory) && record.auditHistory.length));
}

function historyOf(row) { return Array.isArray(row.auditHistory) ? row.auditHistory.filter((entry) => entry && typeof entry === 'object') : []; }
export function certificateHistory(row) { return historyOf(row); }

function entry(at, by, kind, extra = {}) {
  return { id: globalThis.crypto?.randomUUID?.() || `${at}-${Math.random().toString(36).slice(2)}`, at, by: String(by || '').trim(), kind, ...extra };
}

function text(value) {
  const str = String(value ?? '').trim();
  return str.length > 320 ? str.slice(0, 317) + '…' : str;
}

function changes(before, patch) {
  const out = [];
  const add = (field, a, b) => {
    if (String(a ?? '') !== String(b ?? '')) out.push({ field, from: text(a), to: text(b) });
  };
  for (const [key, label] of Object.entries(FIELDS)) if (key in patch) add(label, before[key], patch[key]);
  if ('fxReference' in patch) {
    const label = (meta) => meta ? `${meta.source || ''} ${meta.date || ''}`.trim() : '';
    add('مصدر سعر الصرف', label(before.fxReference), label(patch.fxReference));
  }
  if ('items' in patch) {
    const a = Array.isArray(before.items) ? before.items : [];
    const b = Array.isArray(patch.items) ? patch.items : [];
    for (let i = 0; i < Math.max(a.length,b.length); i++) {
      for (const [key,label] of Object.entries(ITEMS)) add(`صنف ${i + 1}: ${label}`, a[i]?.[key], b[i]?.[key]);
    }
  }
  if ('docs' in patch && JSON.stringify(before.docs || []) !== JSON.stringify(patch.docs || [])) {
    const names = (docs) => (docs || []).map((d) => d.name || 'مستند').join('، ');
    const from = text(names(before.docs));
    const to = text(names(patch.docs));
    out.push(from === to ? { field: 'تعديل محتوى المستندات', from: '', to: to || 'مستند' } : { field: 'مستندات الشهادة', from, to });
  }
  return out;
}

export function initCertificateLock(row, by, at) {
  return postSubmission(row.status) ? { ...row, submissionLocked: true, auditHistory: [entry(at, by, 'submitted')] } : row;
}

export function applyCertificateChange(row, patch, { action = '', reason = '', by = '', at } = {}) {
  let { submissionLocked: ignoredLock, auditHistory: ignoredHistory, ...next } = patch;
  const locked = certificateLocked(row);
  const history = historyOf(row);
  if (action === 'unlock') {
    if (!locked) return {};
    reason = String(reason || '').trim();
    by = String(by || '').trim();
    if (!reason || !by) throw new Error('اكتب اسمك وسبب فك القفل أولًا.');
    return { submissionLocked: false, auditHistory: [...history, entry(at, by, 'unlocked', { reason })] };
  }
  if (locked) throw new Error(LOCK_ERROR);
  const details = changes(row, next);
  if (history.length && details.length) {
    const lastUnlock = history.slice().reverse().find((e) => e.kind === 'unlocked');
    history.push(entry(at, lastUnlock?.by || by, 'edited', { changes: details }));
  }
  if (action === 'submit' || action === 'relock' || (!certificateHasAudit(row) && postSubmission(next.status))) {
    if (action === 'submit') next.status = SUBMITTED;
    next.submissionLocked = true;
    history.push(entry(at, by, !history.length || action === 'submit' ? 'submitted' : 'relocked'));
  }
  if (history.length) next.auditHistory = history;
  return next;
}
