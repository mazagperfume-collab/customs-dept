/** قراءة ملف نافذة وتخطيط الاستيراد قبل الكتابة. البيانات تظل على الجهاز. */
import { SHIPMENT_STATUS, SHIPMENT_TYPES } from './schema.js';

export const NAFEZA_HEADERS = Object.freeze([
  '#', 'الرقم المبدئي', 'هل يوجد رقم ACID', 'نوع ACID', 'رقم ٤٦', 'تاريخ رقم ٤٦', 'الحالة',
  'صاحب المستندات', 'مُقدِّم المستندات', 'قيمة الشحنة', 'الغرض', 'النظام الجمركي', 'نوع الشحنة المرتبطة',
  'بوليصة الشحن', 'ميناء الشحن', 'تاريخ الشحن', 'جمرك الوصول', 'ميناء الوصول', 'تاريخ الوصول',
  'تاريخ الفاتورة', 'تاريخ مغادرة الشاحنة', 'بيانات الموردين', 'تاريخ الموافقة', 'رقم الفاتورة', 'المبلغ المطلوب سداده', 'تاريخ السداد'
]);

export const ACID_HEADERS = Object.freeze(['ACID NO', 'Pre-ACID', 'Shipment Type', 'Importer Name', 'Importer TAX No',
  'Foreign Exporter Name', 'Reg. No.', 'VAT No', 'Declarant No', 'Created At', 'Created By', 'Waiver (Assignee)']);
const ACID_KEYS = ['acidNo','preAcid','shipmentType','importerName','importerTaxNo','foreignExporter','registrationNo',
  'vatNo','declarantNo','createdAt','createdBy','waiver'];

const KEYS = ['serial','preliminary','hasAcid','acidType','number46','number46Date','status','documentOwner',
  'submitter','shipmentValue','purpose','customsRegime','relatedType','bl','shippingPort','shippingDate',
  'customsOffice','arrivalPort','arrivalDate','invoiceDate','truckDeparture','supplierDetails','approvalDate',
  'invoiceNo','amountDue','paymentDate'];

const clean = (value) => String(value ?? '').trim();
const digits = (value) => clean(value).replace(/[٠-٩۰-۹]/g, (d) => String(d.charCodeAt(0) & 15));
const arabic = (value) => digits(value).normalize('NFKC').replace(/[\u064B-\u065F\u0670\u0640]/g, '')
  .replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/\s+/g,' ').trim().toLowerCase();
const codeKey = (value) => digits(value).toUpperCase().replace(/\s+/g, '');
const declarationKey = (value) => codeKey(value).replace(/[‐‑‒–—−]/g, '-');
const acidId = (value) => /^\d{19}$/.test(codeKey(value)) ? codeKey(value) : '';
const acidMarker = (value) => /^(?:\[\s*)?ACID\s*:\s*([0-9]{19})(?:\s*\])?$/i.exec(digits(value))?.[1] || '';
const KEEP = '';
const statusDefaults = new Map([
  [arabic('تم تسليم الإفراج الجمركى'), 'مفرج عنها'],
  [arabic('بانتظار سداد صاحب الشأن للرسوم و الضرائب'), 'تحت التخليص'],
  [arabic('لم تحدد بعد'), KEEP]
]);
const MAP_KEY = 'customs_nafeza_status_v1';

export function statusKey(status) { return arabic(status); }
export function readStatusMappings() {
  try { return new Map(JSON.parse(localStorage.getItem(MAP_KEY)) || []); } catch (err) { return new Map(); }
}
export function saveStatusMappings(mapping) {
  try { localStorage.setItem(MAP_KEY, JSON.stringify([...mapping])); } catch (err) { /* الملف نفسه تم حفظه */ }
}
export function proposedStatus(status, saved) {
  const key = statusKey(status);
  const remembered = saved.get(key);
  return (remembered === KEEP || SHIPMENT_STATUS.includes(remembered)) ? remembered : statusDefaults.get(key) || KEEP;
}

function date(value) {
  const match = /^(\d{4})[/-](\d{1,2})[/-](\d{1,2})(?:[ T].*)?$/.exec(digits(value));
  if (!match) return '';
  const stamp = `${match[1]}-${match[2].padStart(2,'0')}-${match[3].padStart(2,'0')}`;
  const asDate = new Date(`${stamp}T00:00:00Z`);
  return Number.isFinite(asDate.getTime()) && asDate.toISOString().slice(0,10) === stamp ? stamp : '';
}

function amount(value) {
  const input = digits(value).replace(/٬/g, ',').replace(/٫/g, '.');
  if (!/^-?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(input)) return undefined;
  const result = Number(input.replace(/,/g, ''));
  return Number.isFinite(result) && Math.abs(result) <= Number.MAX_SAFE_INTEGER ? result : undefined;
}

export function readNafeza(buffer) {
  if (!window.XLSX) throw new Error('قارئ Excel مش متاح. أعد تحميل التطبيق.');
  const book = window.XLSX.read(buffer, { type: 'array', cellFormula: false, cellHTML: false, cellDates: false });
  if (book.SheetNames.length !== 1) throw new Error('ملف نافذة المطلوب فيه ورقة واحدة. استخدم الملف الأصلي.');
  const sheet = book.Sheets[book.SheetNames[0]];
  const range = window.XLSX.utils.decode_range(sheet['!ref'] || 'A1');
  if (range.e.r > 10000 || range.e.c > 25) throw new Error('عدد الصفوف أو الأعمدة أكبر من المتوقع.');
  const matrix = window.XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '', blankrows: true, raw: false });
  const headers = matrix.shift() || [];
  const matches = (shape) => headers.length === shape.length && shape.every((header, i) => arabic(headers[i]) === arabic(header));
  const kind = matches(ACID_HEADERS) ? 'registry' : matches(NAFEZA_HEADERS) ? 'declaration' : '';
  if (!kind) throw new Error('عناوين الملف لا تطابق ملف نافذة المطلوب: سجل ACID (١٢ عمود) أو ملف البيانات الجمركية (٢٦ عمود).');
  const rows = [];
  for (const [index, values] of matrix.entries()) {
    if (values.every((v) => !clean(v))) continue;
    const rowNo = index + 2;
    if (kind === 'registry') {
      const row = Object.fromEntries(ACID_KEYS.map((key, i) => [key, clean(values[i])]));
      const acid = acidId(row.acidNo);
      const noAcid = !row.acidNo;
      const error = noAcid ? 'الطلب لسه من غير ACID. رقم Pre-ACID مش رقم شحنة.' :
        sheet[`A${rowNo}`]?.t === 'n' || !acid ? 'رقم ACID مش محفوظ كنص صحيح من ١٩ رقم.' : '';
      rows.push({ row, rowNo, kind, code: acid, acid, declaration: '', error, noAcid });
      continue;
    }
    const row = Object.fromEntries(KEYS.map((key, i) => [key, clean(values[i])]));
    const prelimCell = sheet[`B${rowNo}`];
    const cell46 = sheet[`E${rowNo}`];
    let error = '';
    const has = /^(yes|نعم)$/i.test(row.hasAcid);
    const none = /^(no|لا)$/i.test(row.hasAcid);
    const prelimAcid = has ? acidId(row.preliminary) : '';
    const explicitAcid = acidMarker(row.number46);
    if ([prelimCell, cell46].some((c) => c?.t === 'n' && !Number.isSafeInteger(c.v))) {
      error = 'رقم طويل محفوظ كرقم في Excel وقد تكون أرقامه اتغيرت. استخدم الملف الأصلي كنص.';
    } else if ((none && explicitAcid) || (prelimAcid && explicitAcid && prelimAcid !== explicitAcid)) {
      error = 'فيه تعارض في رقم ACID داخل نفس الصف.';
    } else if (has && !prelimAcid && !explicitAcid) {
      error = 'مذكور أن للشحنة ACID لكن لا يوجد رقم كامل يمكن تأكيده.';
    }
    const acid = none ? '' : explicitAcid || prelimAcid;
    const declaration = !explicitAcid && !/^\[?\s*ACID\b/i.test(row.number46) ? row.number46 : '';
    const code = row.preliminary || acid || declaration;
    if (!error && (!code || (!acid && !declaration))) error = 'رقم ACID ورقم البيان غير متاحين للمطابقة.';
    rows.push({ row, rowNo, kind, code, acid, declaration, error });
  }
  if (!rows.length) throw new Error('الملف لا يحتوي على شحنات.');
  return { kind, rows };
}

function desiredFields(entry, existing, status, override) {
  const { row } = entry;
  if (entry.kind === 'registry') {
    const importedDate = date(row.createdAt);
    return {
      code: existing?.code || entry.acid,
      acid: entry.acid,
      preAcid: row.preAcid || existing?.preAcid || '',
      shipmentType: row.shipmentType || existing?.shipmentType || '',
      importerName: row.importerName || existing?.importerName || '',
      party: row.foreignExporter || existing?.party || '',
      declarantNo: row.declarantNo || existing?.declarantNo || '',
      nafezaCreatedDate: importedDate || existing?.nafezaCreatedDate || '',
      nafezaCreatedBy: row.createdBy || existing?.nafezaCreatedBy || '',
      ...(!existing ? { id: `shi_aci_${entry.acid}`, type: '', status: '', currency: '', inco: '', invoiceValue: null } : {}),
      nafeza: { ...existing?.nafeza, registry: { ...row } }
    };
  }
  // لا تُمسح قيمة أدخلها المستخدم لمجرد أن خلية نافذة فارغة.
  const keep = (value, previous) => value || previous || '';
  const raw = { ...row };
  const party = existing?.nafeza?.registry?.foreignExporter || row.supplierDetails;
  const system = arabic(row.customsRegime);
  const type = new Map([[arabic('إستيراد برسم وارد'), 'استيراد نهائي'], ...SHIPMENT_TYPES.map((type) => [arabic(type), type])]).get(system);
  return {
    code: existing?.code || entry.code,
    acid: keep(entry.acid, existing?.acid),
    declaration: keep(entry.declaration, existing?.declaration),
    party: keep(party, existing?.party),
    ...(type ? { type } : existing ? {} : { type: '' }),
    bl: keep(row.bl, existing?.bl),
    broker: keep(row.submitter, existing?.broker),
    port: keep(row.arrivalPort || row.shippingPort, existing?.port),
    arrivalPort: keep(row.arrivalPort, existing?.arrivalPort),
    shippingPort: keep(row.shippingPort, existing?.shippingPort),
    customsOffice: keep(row.customsOffice, existing?.customsOffice),
    eta: keep(date(row.arrivalDate), existing?.eta),
    shippingDate: keep(date(row.shippingDate), existing?.shippingDate),
    invoiceDate: keep(date(row.invoiceDate), existing?.invoiceDate),
    invoiceNo: keep(row.invoiceNo, existing?.invoiceNo),
    shipmentValue: amount(row.shipmentValue) ?? existing?.shipmentValue ?? null,
    amountDue: amount(row.amountDue) ?? existing?.amountDue ?? null,
    nafezaNotes: [row.purpose && `الغرض: ${row.purpose}`, row.customsRegime && `النظام الجمركي: ${row.customsRegime}`].filter(Boolean).join('\n'),
    status: status || existing?.status || '',
    ...(!existing ? { ...(entry.acid ? { id: `shi_aci_${entry.acid}` } : {}), currency: '', inco: '', invoiceValue: null } : {}),
    nafeza: { ...existing?.nafeza, raw, statusOverride: override }
  };
}

function sameSource(a, b) {
  if (!a || !b || JSON.stringify(a.statusOverride) !== JSON.stringify(b.statusOverride)) return false;
  // تسلسل صف التصدير ممكن يتبدل في ملف متداخل بدون تغيير بيانات الشحنة.
  return JSON.stringify(a.registry) === JSON.stringify(b.registry) &&
    KEYS.every((key) => key === 'serial' || a.raw?.[key] === b.raw?.[key]);
}

export function planNafeza(rows, shipments, statusFor) {
  const byAcid = new Map(), byDeclaration = new Map(), byId = new Map(shipments.map((record) => [record.id, record]));
  const seenAcid = new Set(), seenDeclaration = new Set(), seenTargets = new Set();
  const add = (map, key, record) => { if (key) map.set(key, [...(map.get(key) || []), record]); };
  for (const item of shipments) {
    const storedAcid = acidId(item.acid) || acidMarker(item.acid) || acidMarker(item.declaration);
    add(byAcid, storedAcid, item);
    // المستند بلا ACID يمكنه فقط مطابقة مستند آخر بلا ACID على رقم البيان الصريح.
    if (!storedAcid && !acidMarker(item.declaration)) add(byDeclaration, declarationKey(item.declaration), item);
  }
  const counts = { add: 0, update: 0, skip: 0 };
  const plan = rows.map((entry) => {
    const skip = (note, conflict = true, existing = null) => ({ entry, existing, kind:'skip', note, conflict });
    const acid = entry.acid;
    const declaration = declarationKey(entry.declaration);
    if (entry.error) return skip(entry.error);
    if (acid ? seenAcid.has(acid) : seenDeclaration.has(declaration)) {
      return skip('رقم مكرر داخل نفس الملف؛ تم اعتماد أول صف قابل للاستيراد.');
    }
    const candidates = (acid ? byAcid.get(acid) : byDeclaration.get(declaration)) || [];
    if (candidates.length > 1) return skip('الرقم بيطابق أكثر من شحنة موجودة. راجع السجلات قبل إعادة الاستيراد.');
    const existing = candidates[0] || null;
    if (acid && !existing && byId.has(`shi_aci_${acid}`)) return skip('معرّف السجل مستخدم لشحنة برقم ACID مختلف؛ راجع السجل قبل الاستيراد.');
    if (existing && seenTargets.has(existing.id)) return skip('الشحنة دي اتطابقت مع صف تاني في نفس الملف.', true, existing);
    if (existing) seenTargets.add(existing.id);
    if (acid) seenAcid.add(acid);
    if (!acid && declaration) seenDeclaration.add(declaration);
    const { status, override } = statusFor(entry, existing);
    const fields = desiredFields(entry, existing, status, override);
    if (!existing) return { entry, fields, kind: 'add', note:'شحنة جديدة' };
    const patch = Object.fromEntries(Object.entries(fields).filter(([key,value]) => (key === 'nafeza' ? !sameSource(existing[key], value) : JSON.stringify(existing[key]) !== JSON.stringify(value))));
    if (!Object.keys(patch).length) return skip('موجودة بدون تغيير', false, existing);
    return { entry, fields, patch, existing, kind:'update', note:'تحديث شحنة موجودة' };
  });
  plan.forEach((r) => counts[r.kind]++);
  return { plan, counts };
}

export function nafezaRawFields(record) {
  const raw = record.nafeza?.raw;
  if (!raw) return [];
  return KEYS.map((key, i) => [NAFEZA_HEADERS[i], clean(raw[key])]);
}

export function acidRegistryFields(record) {
  const raw = record.nafeza?.registry;
  return raw ? ACID_KEYS.map((key, i) => [ACID_HEADERS[i], clean(raw[key])]) : [];
}
