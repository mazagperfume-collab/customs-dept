/**
 * شهادات الوارد (الإفراج المؤقت) — الضمانات والمهل والكميات المتبقية.
 */
import {
  inboundStats, fmtDate, fmtNum, fmtQty, fmtEGP, fmtDays, daysKind, addMonthsISO,
  todayISO, parseNum, refundBreakdown, recalcFIFO
} from '../calc.js';
import { GUARANTEE_TYPES, GUARANTEE_LABELS, CUSTOMS_OFFICES, TEMP_MONTHS, PORTS, INBOUND_SHIPMENT_TYPES, RELEASE_TYPES, CURRENCIES, INCOTERMS, PAYMENT_METHODS } from '../schema.js';
import {
  icon, esc, pill, dash, dataTable, bindRowClicks, formModal, confirmAction, toast, openModal,
  exportXLSX, searchMatch, debounce, importModal, downloadTemplate, bindBulk,
  openDocsManager, docsBadges, openDoc, yearOptions, moneyText, downloadDocs, printDocs, dmyToISO, withFocusKept
} from '../ui.js';
import { bindLabelButton, bulkLabels, certificateHash, qrLabelButton } from '../certificate-qr.js';
import { bindAcidAutofill, inboundFromShipment } from '../acid-autofill.js';
import { getDocRecord, SYNC_DOC_BYTES } from '../docs-store.js';
import { bindCertificateRate } from '../exchange-rate.js';
import { acidNumber, chooseCertificateShipment, clearShipmentLink, findAcidShipments, shipmentLinkCard } from './shipment-links.js';
import { agreementsSummary, dumpLabel, formatHsCode, hsCodeDigits, hsExempt } from './hs.js';

import { inboundChanges, SETTLEMENT_FIELDS } from '../inbound-audit.js';

const state = { q: '', year: '', yearSource: '', guarantee: '' };

/**
 * أعمدة الرسوم في تصدير Excel وقالب الاستيراد — بنفس ترتيب البنود في الشاشة.
 * الأعمدة دي بتتحسب من التطبيق، فالقيم فيها للعرض بس.
 */
export const FEE_COLUMNS = [
  'البند الجمركي', 'العملة', 'قيمة الفاتورة بالعملة', 'مصاريف التفريغ بالعملة', 'سعر التحويل',
  'القيمة المقر عنها (ج.م)', 'ضريبة الوارد', 'ضريبة القيمة المضافة', 'ضريبة أ.ت.ص', 'رسم الإغراق',
  'رسوم أضافية', 'رسوم أخرى', 'إجمالى الرسوم الجمركية', 'قيمة الرسوم قطعى', 'قيمة رسوم الأمانة'
];

/** أعمدة الضمان في تصدير Excel وقالب الاستيراد — بتيجي بعد أعمدة الرسوم. */
export const GUARANTEE_COLUMNS = [
  'نوع الضمان', 'البنك', 'تاريخ بدء الضمان', 'تاريخ انتهاء الضمان', 'رقم الضمان',
  'قيمة الضمان', 'المتبقى من الضمان', 'المتبقى من الكمية', 'الفرق بين قيمة الضمان ورسوم الأمانة'
];

export function guaranteeRow(inb, s, f) {
  return [
    GUARANTEE_LABELS[inb.guaranteeType] || inb.guaranteeType, inb.bankName,
    fmtDate(inb.guaranteeDate), fmtDate(inb.guaranteeExpiry), inb.guaranteeNo,
    parseNum(inb.taxValue), s ? s.remainingTax : 0, s ? s.remainingQty : 0,
    Math.round((parseNum(inb.taxValue) - parseNum(f ? f.amanah : inb.amanah)) * 100) / 100
  ];
}

export function feeRow(inb, f) {
  return [
    inb.hsCode, inb.currency, f.foreign, f.dischargeForeign, parseNum(inb.exchangeRate),
    f.base, f.duty, f.vat, f.atp, f.dump, f.additional, f.other, f.grandTotal, f.cashDue, f.amanah
  ];
}

/** أعمدة قالب الاستيراد — نفس أسماء الأعمدة التي يقرأها الاستيراد. */
export const INBOUND_TEMPLATE = {
  filename: 'قالب_بيانات_الوارد.xlsx',
  columns: ['م', 'رقم الافراج', 'السنة', 'نوع الافراج', 'تاريخ الافراج', 'وصول المصنع', 'أسم المورد', 'رقم الفاتوره',
    'تاريخ الفاتورة', 'الجمرك', 'تاريخ تقديم الرقابة', 'رقم خطاب الرقابة',
    'نوع الخامة', 'نوع المنتج', 'اسم الصنف', 'العملة', 'الكمية بالطن', 'سعر الوحدة بالعملة', 'إجمالى قيمة الفاتورة بالعملة', 'نسبة الاستخدام (%)', 'نسبة الهالك (%)',
    ...FEE_COLUMNS, ...GUARANTEE_COLUMNS],
  sample: {
    'م': 1, 'رقم الافراج': '00000 / 2026', 'السنة': 2026, 'نوع الافراج': 'سماح مؤقت', 'تاريخ الافراج': '01/03/2026',
    'وصول المصنع': '05/03/2026', 'أسم المورد': 'مورد تجريبي', 'رقم الفاتوره': 'INV-TEST-000',
    'تاريخ الفاتورة': '20/02/2026', 'نوع الخامة': 'خامة تجريبية', 'نوع المنتج': 'منتج تجريبي', 'اسم الصنف': 'صنف تجريبي',
    'تاريخ تقديم الرقابة': '28/02/2026', 'رقم خطاب الرقابة': 'CTRL-TEST-1', 'نسبة الاستخدام (%)': 80, 'نسبة الهالك (%)': 0.3,
    'الكمية بالطن': 25, 'العملة': 'USD', 'سعر الوحدة بالعملة': 1000, 'إجمالى قيمة الفاتورة بالعملة': 25000, 'الجمرك': CUSTOMS_OFFICES[0],
    'نوع الضمان': 'خطاب ضمان بنكي', 'البنك': 'بنك تجريبي', 'تاريخ بدء الضمان': '25/02/2026',
    'تاريخ انتهاء الضمان': '01/03/2027', 'رقم الضمان': 'LG-TEST-000', 'قيمة الضمان': 1000
  }
};

function nextSerial(data) {
  return (data.inbounds || []).reduce((m, i) => Math.max(m, parseNum(i.serialNo)), 0) + 1;
}

/** السنوات المستخدمة في المنظومة — لتظهر في قائمة السنة. */
export function systemYears(data = {}) {
  return [
    ...(data.inbounds || []).map((i) => i.year),
    ...(data.outbounds || []).map((o) => o.year),
    ...(data.subsidyCerts || []).map((c) => c.certYear)
  ];
}

/** الحقول الإلزامية بس في حالة سماح مؤقت. */
export const TEMP_REQUIRED = [
  { key: 'materialName', label: 'نوع الخامة' },
  { key: 'productType', label: 'نوع المنتج' },
  { key: 'qty', label: 'الكمية بالطن' },
  { key: 'customsOffice', label: 'الجمرك' },
  { key: 'guaranteeType', label: 'نوع الضمان' }
];

/**
 * تفصيل رسوم الشحنة.
 * القيمة الخاضعة للرسوم = قيمة الفاتورة بالمصري + مصاريف التفريغ بالمصري،
 * والرسوم (وارد/قيمة مضافة/تنمية/إغراق) بتتحسب على الأساس ده.
 */
export function invoiceFees(row = {}) {
  const round = (n) => Math.round(n * 100) / 100;
  const foreign = parseNum(row.invoiceValueForeign);
  const rate = parseNum(row.exchangeRate);
  const egp = round(foreign * rate);
  const dischargeForeign = parseNum(row.dischargeCostForeign);
  const discharge = round(dischargeForeign * rate);
  const base = round(egp + discharge);
  const dutyAuto = round(base * (parseNum(row.dutyRate) / 100));
  const duty = row.dutyManual ? round(parseNum(row.dutyAmount)) : dutyAuto;
  const vatAuto = round((base + duty) * (parseNum(row.vatRate) / 100));
  const vat = row.vatManual ? round(parseNum(row.vatAmount)) : vatAuto;
  const dev = round(base * (parseNum(row.devRate) / 100));
  const atpAuto = round(base * 0.01); // أ.ت.ص = 1% من القيمة المقر عنها
  const atp = row.atpManual ? round(parseNum(row.atpAmount)) : atpAuto;
  const dumpRate = parseNum(row.dumpRate);
  const dumpPerTon = parseNum(row.dumpPerTon);
  const dump = round(dumpRate > 0 ? base * (dumpRate / 100) : dumpPerTon > 0 ? dumpPerTon * parseNum(row.qty) : 0);
  const exempt = parseNum(row.exemptFees);
  const other = parseNum(row.otherFees);
  const inspect = parseNum(row.inspectFee);
  const m82 = parseNum(row.m82Fee);
  const auth = parseNum(row.authFees);
  const additional = parseNum(row.additionalFees);
  const amanah = parseNum(row.amanah);
  const tempRelease = String(row.releaseType || '') === 'سماح مؤقت';
  // زي مستند الجمرك: إجمالي ضرائب البنود = الضرائب والرسوم على البند،
  // وإجمالي الضرائب والرسوم = إجمالي ضرائب البنود + الرسوم الإضافية.
  // الأمانة بره الإجمالي، ونظام التحصيل بيقسمه: قطعي (الباقي) + أمانة.
  const itemsTotal = round(duty + vat + dump + atp + other);
  const grandTotal = round(itemsTotal + additional);
  const cashDue = round(grandTotal - (tempRelease ? amanah : 0));
  return {
    foreign, rate, egp, discharge, dischargeForeign, base,
    duty, vat, dev, atp, dump, dumpRate, dumpPerTon,
    exempt, other, inspect, m82, auth, additional, amanah, tempRelease,
    itemsTotal, grandTotal, cashDue, total: grandTotal
  };
}

/** أسماء مكاتب التخليص المعروفة: المحفوظة في الإعدادات + المستخدمة في الشهادات والشحنات. */
export function clearingOffices(data = {}) {
  const seen = new Map();
  const add = (value) => {
    const name = String(value === null || value === undefined ? '' : value).trim();
    if (!name) return;
    const key = name.replace(/\s+/g, ' ');
    if (!seen.has(key)) seen.set(key, name);
  };
  ((data.settings || {}).brokerOffices || []).forEach(add);
  (data.inbounds || []).forEach((row) => add(row.brokerOffice));
  (data.shipments || []).forEach((row) => add(row.broker));
  return [...seen.values()].sort((a, b) => a.localeCompare(b, 'ar'));
}

export function inboundFields(data = {}) {
  const years = yearOptions(systemYears(data));
  const hsCodeOptions = (data.hs || []).map((h) => h.num || h.code).filter(Boolean);
  const officeOptions = (data.offices || [])
    .slice().sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'ar'))
    .map((o) => ({ value: o.id, label: o.name }));
  return [
    { name: 'serialNo', label: 'م (المسلسل)', type: 'number', help: 'يُترك فارغًا ليُسند تلقائيًا' },
    { name: 'certNo', label: 'رقم الافراج', required: true },
    { name: 'year', label: 'السنة', type: 'select', required: true, options: years, allowBlank: true, blankLabel: 'اختر السنة' },
    { name: 'releaseType', label: 'نوع الإفراج', type: 'select', required: true, options: RELEASE_TYPES, help: 'الحقول الإلزامية بتتغير حسب نوع الإفراج: سماح مؤقت يلزم الخامة والمنتج والكمية والجمرك والضمان.' },
    { name: 'releaseDate', label: 'تاريخ الافراج', type: 'date', required: true },
    { name: 'factoryArrival', label: 'وصول المصنع', type: 'date' },
    { name: 'supplierName', label: 'أسم المورد', required: true },
    { name: 'invoiceNo', label: 'رقم الفاتوره' },
    { name: 'invoiceDate', label: 'تاريخ الفاتورة', type: 'date' },
    { name: 'incoterm', label: 'شرط التسليم (Incoterms)', type: 'select', options: INCOTERMS, allowBlank: true, blankLabel: 'اختر شرط التسليم' },
    { name: 'paymentMethod', label: 'طريقة الشراء / الدفع', type: 'select', options: PAYMENT_METHODS, allowBlank: true, blankLabel: 'اختر طريقة الدفع' },
    { name: 'officeId', label: 'اسم مكتب التخليص', type: 'select', options: officeOptions, allowBlank: true, blankLabel: 'اختر مكتب التخليص', help: 'المكاتب بتتضاف وتتعدل من شاشة «مكاتب التخليص».' },
    { name: 'brokerDocsDate', label: 'تاريخ استلام مكتب التخليص للمستندات', type: 'date' },
    { name: 'bankDocsDate', label: 'تاريخ استلام المستندات من البنك', type: 'date' },
    { type: 'note', label: 'الرسوم الجمركية', help: 'الترتيب زي مستند الجمرك: الفاتورة والتفريغ ← القيمة المقر عنها بالمصري ← الضرائب والرسوم ← الإجمالي ← الأمانة ← القطعي.' },
    { name: 'hsCode', label: 'البند الجمركي', type: 'combo', options: hsCodeOptions, placeholder: '3904.10.00.00', help: 'اختار بند من المكتبة أو اكتب رقم البند بالعشرة أرقام. الضرائب والاتفاقيات بتتقرأ من البند الجمركي.' },
    { name: 'dischargeCostForeign', label: 'مصاريف التفريغ بالعملة', type: 'number', step: '0.01', help: 'بنفس عملة الفاتورة، وبتتحول بنفس سعر التحويل.' },
    { name: 'exchangeRate', label: 'سعر التحويل', type: 'number', step: '0.0001', help: 'سعر واحد لقيمة الفاتورة ومصاريف التفريغ مع بعض.' },
    { name: 'declaredValueView', label: 'القيمة المقر عنها (ج.م)', type: 'number', readonly: true, help: '= (قيمة الفاتورة + مصاريف التفريغ) × سعر التحويل — بتتحسب لوحدها.' },
    { name: 'dutyAmount', label: 'ضريبة الوارد (ج.م)', type: 'number', step: '0.01', help: 'بتتحسب من البند الجمركي، وتقدر تعدلها بنفسك.' },
    { name: 'vatAmount', label: 'ضريبة القيمة المضافة (ج.م)', type: 'number', step: '0.01', help: 'بتتحسب من البند الجمركي، وتقدر تعدلها بنفسك.' },
    { name: 'atpAmount', label: 'ضريبة أ.ت.ص (ج.م)', type: 'number', step: '0.01', help: '1% من القيمة المقر عنها، وتقدر تعدلها بنفسك.' },
    { name: 'dumpRate', label: 'رسم الإغراق %', type: 'number', step: '0.01', help: 'بيتقرأ أوتوماتيك من البند لو مسجل عليه نسبة، وتقدر تعدله أو تكتبه بنفسك.' },
    { name: 'dumpPerTon', label: 'رسم الإغراق (ج.م / طن)', type: 'number', step: '0.01', help: 'لو القرار بالمبلغ للطن مش بنسبة.' },
    { name: 'additionalFees', label: 'رسوم أضافية (ج.م)', type: 'number', step: '0.01' },
    { name: 'otherFees', label: 'رسوم أخرى (ج.م)', type: 'number', step: '0.01' },
    { name: 'grandTotalView', label: 'إجمالى الرسوم الجمركية (ج.م)', type: 'number', readonly: true, help: '= ضريبة الوارد + القيمة المضافة + أ.ت.ص + الإغراق + رسوم أضافية + رسوم أخرى.' },
    { name: 'amanah', label: 'قيمة رسوم الأمانة (ج.م)', type: 'number', step: '0.01', help: '= ضريبة القيمة المضافة + ضريبة الوارد + رسم الإغراق. بتتحسب أوتوماتيك، ولو كتبتها بنفسك بتفضل زي ما هي. في السماح المؤقت بس.' },
    { name: 'cashDueView', label: 'قيمة الرسوم قطعى (ج.م)', type: 'number', readonly: true, help: '= إجمالى الرسوم الجمركية − قيمة رسوم الأمانة.' },
    { name: 'importerName', label: 'المستورد' },
    { name: 'bl', label: 'رقم بوليصة الشحن' },
    { name: 'port', label: 'ميناء الوصول / المنفذ', type: 'select', options: PORTS.filter((p) => p !== 'أخرى'), allowBlank: true, blankLabel: 'اختر الميناء' },
    { name: 'arrivalDate', label: 'تاريخ الوصول للميناء', type: 'date' },
    { name: 'shipmentType', label: 'نوع الشحن', type: 'select', options: INBOUND_SHIPMENT_TYPES, allowBlank: true, blankLabel: 'اختر نوع الشحن' },
    { name: 'shippingPort', label: 'ميناء الشحن', type: 'select', options: PORTS.filter((p) => p !== 'أخرى'), allowBlank: true, blankLabel: 'اختر الميناء' },
    { name: 'shippingDate', label: 'تاريخ الشحن', type: 'date' },
    { name: 'customsOffice', label: 'الجمرك', type: 'select', options: CUSTOMS_OFFICES, allowBlank: true, blankLabel: 'اختر الجمرك' },
    { name: 'guaranteeType', label: 'نوع الضمان', type: 'select', options: GUARANTEE_TYPES.map((g) => ({ value: g, label: GUARANTEE_LABELS[g] })) },
    { name: 'bankName', label: 'البنك' },
    { name: 'guaranteeDate', label: 'تاريخ الضمان', type: 'date' },
    { name: 'guaranteeExpiry', label: 'تاريخ انتهاء الضمان', type: 'date', required: true },
    { name: 'guaranteeNo', label: 'رقم خطاب الضمان' },
    { name: 'taxValue', label: 'قيمة الضمان (ج.م)', type: 'number', required: true, step: '0.01' },
    { name: 'guaranteeGapView', label: 'الفرق بين قيمة الضمان ورسوم الأمانة (ج.م)', type: 'number', readonly: true, help: '= قيمة الضمان − قيمة رسوم الأمانة. لو الأمانة أكبر من الضمان بيظهر بالسالب.' },
    { name: 'controlSubDate', label: 'تاريخ تقديم الرقابة', type: 'date' },
    { name: 'controlLetterNo', label: 'رقم خطاب الرقابة' },
    { name: 'notes', label: 'ملاحظات', type: 'textarea', span: 'full' }
  ];
}

/** نموذج إضافة/تعديل شهادة وارد — يُستخدم أيضًا من شاشة الشحنات. */
/** شهادة قديمة مكتوب فيها اسم مكتب مش مسجل: يظهر كاختيار منفصل بدل ما يضيع. */
function withLegacyOffice(fields, values) {
  if (values.officeId || !String(values.brokerOffice || '').trim()) return fields;
  return fields.map((field) => field.name === 'officeId'
    ? { ...field, options: [{ value: 'legacy', label: `${values.brokerOffice} (غير مسجل في المكاتب)` }, ...(field.options || [])] }
    : field);
}

export function openInboundForm(ctx, values = {}, options = {}) {
  const data = ctx.data;
  const initial = {
    serialNo: nextSerial(data),
    year: String((data.settings || {}).workYear || new Date().getFullYear()),
    releaseType: values.id ? (values.releaseType || '') : 'سماح مؤقت',
    currency: values.id ? (values.currency || 'USD') : (data.settings.defaultCurrency || 'USD'),
    exchangeRate: values.exchangeRate || '',
    guaranteeExpiry: addMonthsISO(todayISO(), TEMP_MONTHS),
    guaranteeType: GUARANTEE_TYPES[0],
    hsCode: values.hsCode || (values.hsId ? (((data.hs || []).find((h) => h.id === values.hsId) || {}).num || '') : ''),
    ...values
  };
  let autofill;
  let fxRef = null;
  let amanahManual = Boolean(values.amanahManual);
  let dutyManual = Boolean(values.dutyManual);
  let vatManual = Boolean(values.vatManual);
  let atpManual = Boolean(values.atpManual);
  const rates = { duty: parseNum(values.dutyRate), vat: parseNum(values.vatRate), atp: 1 };
  const autofillFields = Object.keys(inboundFromShipment({}));
  // بنود الشهادة بتتعاش جوه onReady؛ onSubmit بيقرأ من نفس المرجع.
  let itemsStateRef = [];
  const itemsValueNow = () => itemsStateRef.reduce((sum, row) => sum + (parseNum(row.qty) * parseNum(row.unitPrice)), 0);
  const itemsCurrencyNow = () => ((itemsStateRef[0] && String(itemsStateRef[0].currency || '').trim()) || 'USD');
  return formModal({
    title: values.id ? `تعديل شهادة الوارد ${values.certNo || ''}` : 'تسجيل شهادة وارد جديدة (إفراج سماح مؤقت)',
    fields: withLegacyOffice([{ name:'acid', label:'رقم ACID', readonly: Boolean(values.id || values.shipmentId), help: values.shipmentId && !values.id ? 'الرقم من الشحنة الحالية.' : values.id ? 'لتغيير الرقم أو فك الربط، استخدم قسم الشحنة المرتبطة.' : 'اختياري. إذا كتبته، يتم تحديد الشحنة بنفس الرقم قبل الحفظ.' }, ...inboundFields(data).map((field) => ({ ...field,
      ...(Array.isArray(field.options) && field.options.length && typeof field.options[0] === 'string' && values[field.name] && !field.options.includes(values[field.name]) ? { options: [values[field.name], ...field.options] } : {}),
      required: field.required && (!values.id || (values[field.name] !== '' && values[field.name] != null))
    }))], values),
    values: initial,
    submitLabel: values.id ? 'حفظ التعديل' : 'حفظ الشهادة',
    onReady: (modal) => {
      const input = modal.root.querySelector('#f_acid');
      autofill = bindAcidAutofill(modal.root, autofillFields, values.acidAutofill, values.acidAutofillManual);
      fxRef = bindCertificateRate(modal.root, values);
      // قسم بنود الشهادة (كل بند ليه نسبة استخدام ونسبة هالك) — بيتحط لوحده تحت
      const itemsSection = document.createElement('div');
      itemsSection.className = 'card inb-items-card';
      itemsSection.style.marginTop = '14px';
      itemsSection.style.gridColumn = '1 / -1';
      itemsSection.style.width = '100%';
      itemsSection.innerHTML = `<div class="card-head"><h2>بنود الشهادة (الخامات) والنسب</h2><span class="hint">سطر لكل صنف</span></div><div class="card-body"><div id="inb-items"></div></div>`;
      const notesField = modal.root.querySelector('#f_notes');
      const notesWrap = notesField && notesField.closest('.field');
      if (notesWrap && notesWrap.parentNode) notesWrap.parentNode.insertBefore(itemsSection, notesWrap);
      else {
        const formEl = modal.root.querySelector('#modal-form');
        if (formEl) formEl.appendChild(itemsSection);
      }
      const itemsHost = itemsSection.querySelector('#inb-items');
      const itemsSeed = Array.isArray(values.items) && values.items.length
        ? values.items.map((row) => ({ ...row }))
        : [{
            materialType: values.materialName || '',
            productType: values.productType || '',
            itemName: values.itemName || '',
            hsCode: values.hsCode || '',
            currency: values.currency || 'USD',
            qty: values.qty || '',
            unitPrice: values.unitPrice || '',
            usagePct: values.usagePct || '',
            wastePct: values.wastePct || ''
          }];
      let itemsState = itemsSeed;
      itemsStateRef = itemsState;
      const paintItemsTotals = () => {
        if (!itemsHost) return;
        const totalEl = itemsHost.querySelector('[data-items-total]');
        if (!totalEl) return;
        const totalQty = itemsState.reduce((sum, row) => sum + parseNum(row.qty), 0);
        const totalVal = itemsState.reduce((sum, row) => sum + (parseNum(row.qty) * parseNum(row.unitPrice)), 0);
        const cur = (itemsState[0] && String(itemsState[0].currency || '').trim()) || 'USD';
        totalEl.textContent = `إجمالي الكمية: ${fmtNum(totalQty)} طن — إجمالي الشهادة: ${fmtNum(totalVal)} ${cur} — ${itemsState.length} بند`;
      };
      const paintItems = () => {
        if (!itemsHost) return;
        itemsHost.innerHTML = `<div class="table-wrap"><table class="data inb-items-table"><colgroup><col style="width:13%"><col style="width:14%"><col style="width:14%"><col style="width:9%"><col style="width:10%"><col style="width:11%"><col style="width:11%"><col style="width:9%"><col style="width:9%"><col style="width:6%"></colgroup><thead><tr>
            <th>نوع الخامة</th><th>نوع المنتج</th><th>اسم الصنف</th><th>العملة</th><th class="num">الكمية بالطن</th><th class="num">سعر الوحدة بالعملة</th><th class="num">إجمالى قيمة الفاتورة</th><th class="num">نسبة الاستخدام %</th><th class="num">نسبة الهالك %</th><th></th>
          </tr></thead><tbody>${itemsState.map((row, index) => `<tr data-item-row="${index}">
            <td><input class="input" data-k="materialType" value="${esc(row.materialType || '')}" placeholder="اسم الخامة"></td>
            <td><input class="input" data-k="productType" value="${esc(row.productType || '')}" placeholder="نوع المنتج"></td>
            <td><input class="input" data-k="itemName" value="${esc(row.itemName || '')}" placeholder="اسم الصنف"></td>
            <td><select class="input" data-k="currency">${CURRENCIES.map((cur) => `<option value="${cur}"${(row.currency || 'USD') === cur ? ' selected' : ''}>${cur}</option>`).join('')}</select></td>
            <td><input class="input num" data-k="qty" inputmode="decimal" value="${esc(row.qty === 0 || row.qty ? String(row.qty) : '')}"></td>
            <td><input class="input num" data-k="unitPrice" inputmode="decimal" value="${esc(row.unitPrice === 0 || row.unitPrice ? String(row.unitPrice) : '')}"></td>
            <td class="num" data-row-total>${fmtNum(parseNum(row.qty) * parseNum(row.unitPrice))}</td>
            <td><input class="input num" data-k="usagePct" inputmode="decimal" value="${esc(row.usagePct === 0 || row.usagePct ? String(row.usagePct) : '')}"></td>
            <td><input class="input num" data-k="wastePct" inputmode="decimal" value="${esc(row.wastePct === 0 || row.wastePct ? String(row.wastePct) : '')}"></td>
            <td><button class="btn btn-danger btn-sm" type="button" data-del-row="${index}">حذف</button></td>
          </tr>`).join('')}</tbody></table></div>
          <div class="row between" style="margin-top:8px">
            <button class="btn btn-ghost btn-sm" type="button" data-add-row>+ إضافة بند</button>
            <span class="small muted" data-items-total></span>
          </div>`;
        itemsHost.querySelectorAll('[data-k]').forEach((input) => {
          input.addEventListener('input', () => {
            const rowEl = input.closest('[data-item-row]');
            const index = Number(rowEl.dataset.itemRow);
            itemsState[index][input.dataset.k] = input.value;
            // تحديث موضعي بس: قيمة السطر والإجماليات — من غير إعادة بناء الجدول
            if (input.dataset.k === 'qty' || input.dataset.k === 'unitPrice') {
              const cell = rowEl.querySelector('[data-row-total]');
              if (cell) cell.textContent = fmtNum(parseNum(itemsState[index].qty) * parseNum(itemsState[index].unitPrice));
              paintItemsTotals();
            }
          });
        });
        itemsHost.querySelectorAll('[data-del-row]').forEach((btn) => btn.addEventListener('click', () => {
          itemsState.splice(Number(btn.dataset.delRow), 1);
          if (!itemsState.length) itemsState.push({ materialType: '', productType: '', itemName: '', currency: (itemsState[0] && itemsState[0].currency) || 'USD', qty: '', unitPrice: '', usagePct: '', wastePct: '' });
          paintItems();
        }));
        paintItemsTotals();
        const add = itemsHost.querySelector('[data-add-row]');
        if (add) add.addEventListener('click', () => {
          itemsState.push({ materialType: '', productType: '', itemName: '', currency: (itemsState[0] && itemsState[0].currency) || 'USD', qty: '', unitPrice: '', usagePct: '', wastePct: '' });
          paintItems();
        });
      };
      paintItems();
      const feePanel = document.createElement('div');
      feePanel.id = 'inb-fees';
      feePanel.className = 'notice inb-fees';
      const feeAnchor = modal.root.querySelector('#f_additionalFees');
      if (feeAnchor && feeAnchor.closest('.field')) feeAnchor.closest('.field').after(feePanel);
      const fieldNum = (id) => parseNum((modal.root.querySelector(`#${id}`) || {}).value);
      const fieldVal = (id) => String((modal.root.querySelector(`#${id}`) || {}).value || '').trim();
      const amanahEl = modal.root.querySelector('#f_amanah');
      let settingAmanah = false;
      const paintFees = () => {
        const f = invoiceFees({
          invoiceValueForeign: itemsValueNow(), currency: itemsCurrencyNow(), exchangeRate: fieldNum('f_exchangeRate'),
          dutyRate: rates.duty, vatRate: rates.vat, devRate: fieldNum('f_devRate'), atpRate: rates.atp,
          dutyManual, dutyAmount: fieldNum('f_dutyAmount'),
          vatManual, vatAmount: fieldNum('f_vatAmount'),
          atpManual, atpAmount: fieldNum('f_atpAmount'),
          otherFees: fieldNum('f_otherFees'),
          additionalFees: fieldNum('f_additionalFees'),
          amanah: fieldNum('f_amanah'),
          dumpRate: fieldNum('f_dumpRate'), dumpPerTon: fieldNum('f_dumpPerTon'), qty: itemsState.reduce((sum, row) => sum + parseNum(row.qty), 0),
          dischargeCostForeign: fieldNum('f_dischargeCostForeign'),
          releaseType: fieldVal('f_releaseType')
        });
        if (!f.egp && !f.total) {
          feePanel.innerHTML = `${icon('money', 16)}<div class="small muted">اكتب قيمة الفاتورة وسعر التحويل لعرض تفصيل الرسوم.</div>`;
          return;
        }
        const tempRelease = String(fieldVal('f_releaseType')) === 'سماح مؤقت';
        if (amanahEl && !tempRelease) {
          const prevAmanah = parseNum(amanahEl.value);
          if (prevAmanah !== 0) {
            settingAmanah = true;
            amanahEl.value = '';
            settingAmanah = false;
          }
          f.amanah = 0;
        }
        if (amanahEl && tempRelease && !amanahManual) {
          const auto = Math.round((f.duty + f.vat + f.dump) * 100) / 100;
          const prev = parseNum(amanahEl.value);
          if (prev !== auto) {
            settingAmanah = true;
            amanahEl.value = auto ? String(auto) : '';
            settingAmanah = false;
          }
          f.amanah = auto;
        }
        f.cashDue = Math.round((f.grandTotal - (f.tempRelease ? f.amanah : 0)) * 100) / 100;
        const putView = (id, v) => {
          const el = modal.root.querySelector(`#${id}`);
          if (el && el.value !== String(v)) el.value = String(v);
        };
        putView('f_declaredValueView', f.base ? moneyText(f.base) : '');
        putView('f_grandTotalView', f.grandTotal ? moneyText(f.grandTotal) : '');
        putView('f_cashDueView', f.tempRelease ? (f.cashDue ? moneyText(f.cashDue) : '') : '');
        const gapEl = modal.root.querySelector('#f_guaranteeGapView');
        if (gapEl) {
          const taxNow = fieldVal('f_taxValue');
          const gap = Math.round((parseNum(taxNow) - parseNum(f.amanah)) * 100) / 100;
          gapEl.value = taxNow === '' ? '' : moneyText(gap);
        }
        const putAmount = (id, manual, v) => {
          if (manual) return;
          const el = modal.root.querySelector(`#${id}`);
          if (el && parseNum(el.value) !== v) el.value = v ? moneyText(v) : '';
        };
        putAmount('f_dutyAmount', dutyManual, f.duty);
        putAmount('f_vatAmount', vatManual, f.vat);
        putAmount('f_atpAmount', atpManual, f.atp);
        const exemptDuty = rates.duty === 0;
        const line = (label, value, strong) => `<div class="small" style="display:flex;justify-content:space-between;gap:12px"><span>${esc(label)}</span><b>${strong ? `<span class="strong">${value}</span>` : value}</b></div>`;
        feePanel.innerHTML = `${icon('money', 16)}<div style="flex:1">
          ${line('قيمة الفاتورة بالعملة', `${fmtNum(f.foreign)} ${esc(itemsCurrencyNow())}`)}
          ${line('مصاريف التفريغ بالعملة', `${fmtNum(f.dischargeForeign)} ${esc(itemsCurrencyNow())}`)}
          ${line('سعر التحويل', fmtNum(f.rate, 4))}
          ${line('القيمة المقر عنها (ج.م)', fmtEGP(f.base), true)}
          ${line('ضريبة الوارد', exemptDuty ? 'معفى' : fmtEGP(f.duty))}
          ${line('ضريبة القيمة المضافة', fmtEGP(f.vat))}
          ${line('ضريبة أ.ت.ص', fmtEGP(f.atp))}
          ${line('رسم الإغراق', fmtEGP(f.dump))}
          ${line('رسوم أضافية', fmtEGP(f.additional))}
          ${line('رسوم أخرى', fmtEGP(f.other))}
          ${line('إجمالى الرسوم الجمركية', fmtEGP(f.grandTotal), true)}
          ${f.tempRelease ? line('قيمة رسوم الأمانة', fmtEGP(f.amanah)) : ''}
          ${f.tempRelease ? line('قيمة الرسوم قطعى', fmtEGP(f.cashDue), true) : ''}
        </div>`;
      };
      const hsInput = modal.root.querySelector('#f_hsCode');
      const hsHint = document.createElement('div');
      hsHint.className = 'small muted';
      hsHint.style.marginTop = '4px';
      const findBand = () => {
        const digits = hsCodeDigits(hsInput ? hsInput.value : '');
        if (!digits) return null;
        return (ctx.store.state.hs || []).find((h) => hsCodeDigits(h.num) === digits || hsCodeDigits(h.code) === digits) || null;
      };
      const paintBand = () => {
        if (!hsInput) return;
        const digits = hsCodeDigits(hsInput.value);
        const band = findBand();
        if (!digits) { hsHint.innerHTML = ''; return; }
        if (!band) {
          hsHint.innerHTML = digits.length >= 6
            ? 'البند ده مش في المكتبة. <button type="button" class="btn btn-ghost btn-sm" data-save-band>حفظ البند في المكتبة</button>'
            : 'اكتب البند بالعشرة أرقام أو اختار من القائمة.';
          return;
        }
        const bits = [`<b>${esc(band.desc || band.code || '')}</b>`];
        if (hsExempt(band)) bits.push(pill('معفى', 'ok'));
        const agr = agreementsSummary(band);
        if (agr) bits.push(`اتفاقيات: ${esc(agr)}`);
        const dump = dumpLabel(band);
        if (dump) bits.push(`إغراق: ${esc(dump)}`);
        else if (band.dumpNote) bits.push(`إغراق: ${esc(String(band.dumpNote).slice(0, 120))}`);
        hsHint.innerHTML = bits.join(' — ');
      };
      const applyBand = () => {
        const band = findBand();
        if (!band) return;
        const put = (id, v) => {
          const el = modal.root.querySelector(`#${id}`);
          if (!el) return;
          el.value = v === '' || v === null || v === undefined ? '' : String(parseNum(v));
          el.dispatchEvent(new Event('input', { bubbles: true }));
        };
        rates.duty = parseNum(band.duty);
        rates.vat = parseNum(band.vat);
        dutyManual = false;
        vatManual = false;
        put('f_dumpRate', band.dumpRate);
        put('f_dumpPerTon', band.dumpPerTon);
      };
      if (hsInput) {
        hsInput.after(hsHint);
        hsInput.addEventListener('input', () => { applyBand(); paintBand(); });
        hsInput.addEventListener('change', () => { applyBand(); paintBand(); });
        hsHint.addEventListener('click', async (e) => {
          const btn = e.target.closest('[data-save-band]');
          if (!btn) return;
          const digits = hsCodeDigits(hsInput.value);
          if (digits.length < 6) return;
          btn.disabled = true;
          try {
            await ctx.store.insert('hs', {
              code: digits,
              desc: `بند جمركي ${formatHsCode(digits)}`,
              num: formatHsCode(digits),
              duty: rates.duty,
              vat: rates.vat,
              dumpRate: fieldVal('f_dumpRate') === '' ? '' : fieldNum('f_dumpRate'),
              dumpPerTon: fieldVal('f_dumpPerTon') === '' ? '' : fieldNum('f_dumpPerTon'),
              notes: 'أُضيف من شهادة وارد — راجع الوصف والنِسَب من التعريفة الجمركية.'
            });
            toast('تم حفظ البند في المكتبة — كمّل وصفه من شاشة البنود الجمركية', 'ok');
          } catch (err) {
            toast('تعذر حفظ البند في المكتبة', 'warn');
          }
          paintBand();
        });
        paintBand();
      }
      [['f_dutyAmount', 'duty'], ['f_vatAmount', 'vat'], ['f_atpAmount', 'atp']].forEach(([id, which]) => {
        const el = modal.root.querySelector(`#${id}`);
        if (!el) return;
        el.addEventListener('input', () => {
          if (which === 'duty') dutyManual = true;
          else if (which === 'vat') vatManual = true;
          else atpManual = true;
          paintFees();
        });
      });
      if (amanahEl) {
        amanahEl.addEventListener('input', () => {
          if (settingAmanah) return;
          amanahManual = true;
          paintFees();
        });
      }
      ['f_invoiceValueForeign', 'f_exchangeRate', 'f_devRate', 'f_otherFees', 'f_taxValue', 'f_exemptFees', 'f_inspectFee', 'f_m82Fee', 'f_authFees', 'f_additionalFees', 'f_amanah', 'f_dumpRate', 'f_dumpPerTon', 'f_qty', 'f_dischargeCostForeign'].forEach((id) => {
        const el = modal.root.querySelector(`#${id}`);
        if (!el) return;
        el.addEventListener('input', paintFees);
        el.addEventListener('change', paintFees);
      });
      const curEl = null; // العملة بقت على البنود
      if (curEl) {
        curEl.addEventListener('change', () => {
          if (curEl.value === 'EGP') {
            const el = modal.root.querySelector('#f_exchangeRate');
            if (el) { el.value = '1'; el.dispatchEvent(new Event('input', { bubbles: true })); }
          }
          paintFees();
        });
      }
      paintFees();
      const releaseEl = modal.root.querySelector('#f_releaseType');
      if (releaseEl) {
        const sync = () => {
          const on = releaseEl.value === 'سماح مؤقت';
          if (amanahEl) {
            const wrap = amanahEl.closest('.field');
            if (wrap) wrap.style.display = on ? '' : 'none';
            if (!on && parseNum(amanahEl.value) !== 0) {
              settingAmanah = true;
              amanahEl.value = '';
              settingAmanah = false;
              amanahManual = false;
            }
          }
          paintFees();
          TEMP_REQUIRED.forEach(({ key }) => {
            const el = modal.root.querySelector(`#f_${key}`);
            if (!el) return;
            if (on) el.setAttribute('required', 'required'); else el.removeAttribute('required');
            const wrap = el.closest('.field');
            if (wrap) wrap.classList.toggle('req', on);
          });
        };
        releaseEl.addEventListener('change', sync);
        sync();
      }
      if (!input || values.id) return;
      const note = document.createElement('p'); note.className = 'small muted'; note.setAttribute('role','status'); input.after(note);
      const update = () => {
        const matches = findAcidShipments(ctx.store.state, input.value);
        autofill.apply(matches.length === 1 ? inboundFromShipment(matches[0]) : null);
        note.textContent = !input.value.trim() ? '' : matches.length === 1 ? `هتترتبط بالشحنة ${matches[0].code || ''} عند الحفظ.` : matches.length ? 'أكتر من شحنة بنفس الرقم.' : acidNumber(input.value) ? 'مفيش شحنة بالرقم ده. احفظ الشهادة من غير الرقم، وبعدها تقدر تنشئ الشحنة من قسم الشحنة المرتبطة.' : 'رقم ACID لازم يكون ١٩ رقم.';
      };
      input.addEventListener('input',update); update();
    },
    onSubmit: async (vals, helpers) => {
      if (vals.releaseType === 'سماح مؤقت') {
        // الخامة والمنتج والكمية بقت على بنود الشهادة مش على رأس الشهادة.
        const rows = itemsStateRef.filter((row) => String(row.itemName || '').trim() || parseNum(row.qty) > 0);
        let missing = null;
        if (!rows.length) missing = { label: 'بنود الشهادة (اسم الصنف والكمية)' };
        else if (rows.some((row) => !String(row.materialType || '').trim())) missing = { label: 'نوع الخامة في بنود الشهادة' };
        else if (rows.some((row) => !(parseNum(row.qty) > 0))) missing = { label: 'الكمية بالطن في بنود الشهادة' };
        else {
          missing = TEMP_REQUIRED
            .filter(({ key }) => key === 'customsOffice' || key === 'guaranteeType')
            .find(({ key }) => String(vals[key] === null || vals[key] === undefined ? '' : vals[key]).trim() === '') || null;
        }
        if (missing) {
          helpers.error(`في «سماح مؤقت» الحقل ده إلزامي: ${missing.label}`);
          return true;
        }
      }
      const current = values.id ? ctx.store.find('inbounds', values.id) : null;
      if (!values.id && values.shipmentId && !ctx.store.find('shipments', values.shipmentId)) {
        helpers.error('الشحنة لم تعد موجودة. افتح الشحنة من جديد قبل إنشاء الشهادة.');
        return true;
      }
      let forAcid = null;
      if (!values.id && vals.acid) {
        const candidates = findAcidShipments(ctx.store.state, vals.acid);
        if (candidates.length !== 1) { helpers.error('اختر رقم ACID مطابق لشحنة واحدة، أو احفظ الشهادة من غير الرقم وأنشئ الشحنة من قسم الشحنة المرتبطة.'); return true; }
        forAcid = candidates[0];
      }
      if (!values.id && values.shipmentId && forAcid?.id !== values.shipmentId) {
        helpers.error('رقم ACID في الشهادة لازم يطابق الشحنة اللي بتنشئ الشهادة منها.');
        return true;
      }
      const duplicate = (data.inbounds || []).find((i) =>
        i.id !== values.id && String(i.certNo).trim() === String(vals.certNo).trim()
      );
      if (duplicate) {
        helpers.error(`رقم الافراج (${vals.certNo}) مسجل مسبقًا في شهادة أخرى.`);
        return true;
      }
      const picked = String(vals.officeId || '');
      const officeRow = (data.offices || []).find((o) => o.id === picked);
      const officePatch = picked === 'legacy'
        ? { officeId: '', brokerOffice: String(values.brokerOffice || '').trim() }
        : { officeId: officeRow ? officeRow.id : '', brokerOffice: officeRow ? officeRow.name : '' };
      const fees = invoiceFees(vals);
      const hsDigits = hsCodeDigits(vals.hsCode);
      const hsBand = hsDigits
        ? (data.hs || []).find((h) => hsCodeDigits(h.num) === hsDigits || hsCodeDigits(h.code) === hsDigits) || null
        : null;
      const cleanItems = itemsStateRef
        .map((row) => ({
          itemName: String(row.itemName || '').trim(),
          productType: String(row.productType || '').trim(),
          qty: parseNum(row.qty),
          hsCode: String(row.hsCode || '').trim(),
          materialType: String(row.materialType || '').trim(),
          currency: String(row.currency || '').trim(),
          unitPrice: parseNum(row.unitPrice),
          usagePct: parseNum(row.usagePct),
          wastePct: parseNum(row.wastePct)
        }))
        .filter((row) => row.itemName || row.qty);
      // خانات العرض المحسوبة (…View) مش بتتحفظ في السجل.
      const cleanVals = Object.fromEntries(Object.entries(vals).filter(([key]) => !key.endsWith('View')));
      const itemsInvoiceTotal = cleanItems.reduce((sum, row) => sum + (parseNum(row.qty) * parseNum(row.unitPrice)), 0);
      const payload = {
        ...cleanVals,
        items: cleanItems,
        invoiceValueForeign: cleanItems.length && itemsInvoiceTotal > 0 ? Math.round(itemsInvoiceTotal * 100) / 100 : parseNum(cleanVals.invoiceValueForeign),
        currency: cleanItems.length && cleanItems[0].currency ? cleanItems[0].currency : cleanVals.currency,
        itemName: cleanItems[0] ? cleanItems[0].itemName : cleanVals.itemName,
        materialName: cleanItems[0] ? (cleanItems[0].materialType || cleanItems[0].itemName) : cleanVals.materialName,
        productType: cleanItems[0] ? cleanItems[0].productType : cleanVals.productType,
        qty: cleanItems.length ? cleanItems.reduce((sum, row) => sum + parseNum(row.qty), 0) : parseNum(cleanVals.qty),
        usagePct: cleanItems[0] ? parseNum(cleanItems[0].usagePct) : parseNum(cleanVals.usagePct),
        wastePct: cleanItems[0] ? parseNum(cleanItems[0].wastePct) : parseNum(cleanVals.wastePct),
        hsCode: hsDigits ? formatHsCode(hsDigits) : String(vals.hsCode || '').trim(),
        hsId: hsBand ? hsBand.id : '',
        dumpAmount: fees.dump,
        dutyRate: rates.duty, vatRate: rates.vat, atpRate: rates.atp,
        dutyManual, vatManual, atpManual,
        atpAmount: fees.atp,
        dischargeCostEGP: fees.discharge,
        dischargeCurrency: itemsCurrencyNow(),
        dischargeRate: parseNum(vals.exchangeRate),
        amanahManual,
        year: parseNum(vals.year) || vals.year,
        invoiceValueEGP: fees.egp,
        dutyAmount: fees.duty,
        vatAmount: fees.vat,
        devAmount: fees.dev || 0,
        feesTotal: fees.total,
        fxReference: fxRef ? fxRef() : (values.fxReference || null),
        ...officePatch,
        durationMonths: TEMP_MONTHS,
        shipmentId: current?.shipmentId || forAcid?.id || values.shipmentId || '',
        acidAutofill: autofill?.snapshot() || {},
        acidAutofillManual: autofill?.manual() || [],
        acid: current ? current.acid || '' : acidNumber(vals.acid) || values.acid || ''
      };
      if (values.id) {
        if (!current || (values.updatedAt && current.updatedAt !== values.updatedAt)) {
          helpers.error('الشهادة اتغيرت بعد فتح النموذج. اقفله وافتحها من جديد.');
          return true;
        }
        const changes = inboundChanges(current, payload);
        const recalcs = changes.some(({key}) => SETTLEMENT_FIELDS.includes(key)) && (ctx.store.state.outbounds || []).length;
        if (recalcs) {
          const ok = await confirmAction({ title:'تعديل بيانات التسوية', message:'التعديل ممكن يغيّر تسويات الصادر. هنعيد حسابها بنفس قواعد FIFO الحالية.', confirmLabel:'حفظ وإعادة الحساب' });
          if (!ok) return true;
        }
        await ctx.store.update('inbounds', values.id, payload, { expectedUpdatedAt: current.updatedAt });
        if (recalcs) {
          const result = recalcFIFO(ctx.store.state);
          const now = new Date().toISOString();
          const previous = new Map(ctx.store.list('outbounds').map((row) => [row.id,row]));
          await ctx.store.replaceCollection('outbounds', result.outbounds.map((row) => JSON.stringify(row) === JSON.stringify(previous.get(row.id)) ? row : { ...row, updatedAt: now }));
        }
        toast('تم حفظ التعديل', 'ok');
      } else {
        const created = await ctx.store.insert('inbounds', payload);
        toast('تمت إضافة شهادة الوارد', 'ok');
        if (options.onSaved) options.onSaved(created);
      }
      ctx.refresh();
      return false;
    }
  });
}

function filtered(data) {
  return (data.inbounds || [])
    .filter((i) => {
      if (state.year && String(i.year) !== state.year) return false;
      if (state.guarantee && i.guaranteeType !== state.guarantee) return false;
      if (state.q) {
        const hay = [i.certNo, i.supplierName, i.materialName, i.productType, i.guaranteeNo, i.invoiceNo, i.bankName, i.customsOffice].join(' ');
        if (!searchMatch(hay, state.q)) return false;
      }
      return true;
    })
    .sort((a, b) => String(a.releaseDate || '').localeCompare(String(b.releaseDate || '')));
}

export default {
  title(params, data) {
    if (params[0]) {
      const inb = (data.inbounds || []).find((i) => String(i.id) === params[0]);
      if (inb) return `شهادة وارد ${inb.certNo || ''}`;
    }
    return 'شهادات الوارد';
  },
  subtitle(params) {
    return params[0] ? 'الضمان والمهلة والتسويات المرتبطة' : 'الإفراج المؤقت، الضمانات، والمهل الجمركية';
  },

  actions() {
    return `<button class="btn btn-ghost btn-sm" data-action="template">${icon('download', 16)} قالب Excel</button>
      <button class="btn btn-ghost btn-sm" data-action="import">${icon('upload', 16)} استيراد Excel</button>
      <button class="btn btn-ghost btn-sm" data-action="export">${icon('download', 16)} تصدير Excel</button>
      <button class="btn btn-primary btn-sm" data-action="add">${icon('plus', 16)} شهادة وارد</button>`;
  },

  onAction(action, btn, ctx) {
    if (action === 'add') openInboundForm(ctx);
    if (action === 'template') downloadTemplate(INBOUND_TEMPLATE.filename, INBOUND_TEMPLATE.columns, INBOUND_TEMPLATE.sample);
    if (action === 'import') {
      const pick = (o, keys) => {
        for (const k of keys) {
          const hit = Object.keys(o).find((h) => h.replace(/\s+/g, ' ').trim() === k);
          if (hit && String(o[hit]).trim() !== '') return String(o[hit]).trim();
        }
        return '';
      };
      const guarantee = (v) => {
        const t = String(v || '');
        if (t.includes('LG') || t.includes('خطاب') || t.toLowerCase().includes('bank')) return 'خطاب ضمان بنكي';
        if (t.includes('نقد') || t.includes('أمان') || t.includes('امان') || t.includes('تأمين')) return 'تأمين نقدي';
        if (t.includes('تعهد')) return 'تعهد مقبول';
        return GUARANTEE_TYPES[0];
      };
      importModal({
        title: 'استيراد شهادات وارد من Excel',
        template: INBOUND_TEMPLATE,
        help: 'الصف الأول لازم يكون فيه العناوين: رقم الافراج، السنة، تاريخ الافراج، المورد، نوع الخامة، نوع المنتج، اسم الصنف، العملة، الكمية بالطن، سعر الوحدة بالعملة، نسبة الاستخدام، نسبة الهالك، الجمرك، نوع الضمان، البنك، تاريخ بدء الضمان، تاريخ انتهاء الضمان، رقم الضمان، قيمة الضمان. كل سطر = بند، والسطور اللي بنفس رقم الافراج تتجمع في شهادة واحدة. الملفات القديمة (سطر واحد لكل شهادة) بتتقرأ عادي.',
        plan: (objects) => {
          // كل سطر = بند. سطور الشهادة الواحدة بتتجمع لو نفس رقم الافراج والسنة ونفس بيانات الشهادة.
          const readItem = (o) => ({
            materialType: pick(o, ['نوع الخامة', 'الخامة', 'materialType', 'materialName']),
            productType: pick(o, ['نوع المنتج', 'productType']),
            itemName: pick(o, ['اسم الصنف', 'الصنف', 'itemName']),
            hsCode: pick(o, ['البند الجمركي', 'hsCode']),
            currency: pick(o, ['العملة', 'currency']),
            qty: parseNum(pick(o, ['الكمية بالطن', 'الكمية', 'qty'])),
            unitPrice: parseNum(pick(o, ['سعر الوحدة بالعملة', 'سعر الوحدة', 'unitPrice'])),
            usagePct: parseNum(pick(o, ['نسبة الاستخدام (%)', 'نسبة الاستخدام', 'usagePct'])),
            wastePct: parseNum(pick(o, ['نسبة الهالك (%)', 'نسبة الهالك', 'wastePct']))
          });
          const yearOf = (release, certNo) => {
            const iso = dmyToISO(release);
            if (iso) return iso.slice(0, 4);
            const m = String(release || certNo || '').match(/(19|20)\d{2}/);
            return m ? m[0] : '';
          };
          const certificates = [];
          const bySignature = new Map();
          const dropped = [];
          let serial = nextSerial(ctx.data);
          objects.forEach((o, index) => {
            const rowNo = index + 2;
            const certNo = pick(o, ['رقم الافراج', 'رقم الإفراج', 'رقم الشهادة', 'certNo']);
            const item = readItem(o);
            const hasItem = Boolean(item.itemName || item.materialType || item.qty);
            if (!certNo) {
              if (!certificates.length || !hasItem) {
                dropped.push({ rowNo, row: o, reason: !certificates.length ? 'من غير رقم افراج (ومفيش شهادة قبله)' : 'من غير رقم افراج ومن غير بيانات بند' });
                return;
              }
              certificates[certificates.length - 1].items.push(item);
              return;
            }
            const release = pick(o, ['تاريخ الافراج', 'تاريخ الإفراج', 'releaseDate']);
            const year = pick(o, ['السنة', 'year']) || yearOf(release, certNo);
            const cert = {
              serialNo: parseNum(pick(o, ['م', 'المسلسل', 'serialNo'])) || serial,
              certNo,
              year,
              releaseType: pick(o, ['نوع الافراج', 'نوع الإفراج', 'releaseType']),
              releaseDate: release,
              factoryArrival: pick(o, ['وصول المصنع', 'factoryArrival']),
              supplierName: pick(o, ['المورد', 'أسم المورد', 'اسم المورد', 'supplierName']),
              invoiceNo: pick(o, ['رقم الفاتوره', 'رقم الفاتورة', 'invoiceNo']),
              invoiceDate: pick(o, ['تاريخ الفاتورة', 'invoiceDate']),
              customsOffice: pick(o, ['الجمرك', 'customsOffice']),
              brokerOffice: pick(o, ['مكتب التخليص', 'brokerOffice']),
              brokerDocsDate: pick(o, ['استلام المكتب للمستندات', 'brokerDocsDate']),
              bankDocsDate: pick(o, ['استلام المستندات من البنك', 'bankDocsDate']),
              incoterm: pick(o, ['شرط التسليم', 'incoterm']),
              paymentMethod: pick(o, ['طريقة الدفع', 'paymentMethod']),
              guaranteeType: guarantee(pick(o, ['نوع الضمان', 'guaranteeType'])),
              bankName: pick(o, ['البنك', 'bankName']),
              guaranteeDate: pick(o, ['تاريخ بدء الضمان', 'تاريخ الضمان', 'guaranteeDate']),
              guaranteeExpiry: pick(o, ['تاريخ انتهاء الضمان', 'guaranteeExpiry']),
              guaranteeNo: pick(o, ['رقم الضمان', 'رقم خطاب الضمان', 'guaranteeNo']),
              taxValue: parseNum(pick(o, ['قيمة الضمان', 'taxValue'])),
              controlSubDate: dmyToISO(pick(o, ['تاريخ تقديم الرقابة', 'controlSubDate'])) || pick(o, ['تاريخ تقديم الرقابة', 'controlSubDate']),
              controlLetterNo: pick(o, ['رقم خطاب الرقابة', 'controlLetterNo']),
              currency: pick(o, ['العملة', 'currency']),
              items: hasItem ? [item] : []
            };
            serial += 1;
            cert.rowNo = rowNo;
            const signature = [certNo, year, cert.supplierName, cert.releaseDate, cert.guaranteeNo, cert.taxValue].join('|');
            const existing = bySignature.get(signature);
            if (existing) {
              if (hasItem) existing.items.push(item);
              return;
            }
            bySignature.set(signature, cert);
            certificates.push(cert);
          });
          // الشهادات اللي موجودة بالفعل بنفس رقم الافراج والسنة والمورد مش هتتكرر.
          const existingKeys = new Set((ctx.data.inbounds || []).map((record) => [
            String(record.certNo || '').trim(), String(record.year || '').trim(), String(record.supplierName || '').trim()
          ].join('|')));
          const fresh = certificates.filter((cert) => {
            const key = [String(cert.certNo || '').trim(), String(cert.year || '').trim(), String(cert.supplierName || '').trim()].join('|');
            if (!existingKeys.has(key)) return true;
            dropped.push({ rowNo: cert.rowNo, row: { 'رقم الافراج': cert.certNo, 'السنة': cert.year, 'المورد': cert.supplierName }, reason: 'موجود بالفعل في التطبيق (نفس رقم الافراج والسنة والمورد)' });
            return false;
          });
          const records = fresh.map((cert) => {
            const items = cert.items.filter((item) => item.itemName || item.materialType || item.qty);
            const first = items[0] || { itemName: '', materialType: '', productType: '', currency: '', qty: 0, unitPrice: 0, usagePct: 0, wastePct: 0 };
            return {
              ...cert,
              items,
              itemName: first.itemName,
              materialName: first.materialType || first.itemName,
              productType: first.productType,
              hsCode: first.hsCode || cert.hsCode,
              currency: first.currency || cert.currency || 'USD',
              qty: items.reduce((sum, item) => sum + parseNum(item.qty), 0),
              unitPrice: parseNum(first.unitPrice),
              usagePct: parseNum(first.usagePct),
              wastePct: parseNum(first.wastePct),
              invoiceValueForeign: Math.round(items.reduce((sum, item) => sum + (parseNum(item.qty) * parseNum(item.unitPrice)), 0) * 100) / 100
            };
          });
          return { records, dropped };
        },
        onImport: async (records) => {
          await ctx.store.insertMany('inbounds', records);
          const itemCount = records.reduce((sum, record) => sum + (record.items || []).length, 0);
          toast(`تم استيراد ${records.length} شهادة وارد (${itemCount} بند)`, 'ok');
          ctx.refresh();
        }
      });
    }
    if (action === 'export') {
      const CERT_COLUMNS = ['م', 'رقم الافراج', 'السنة', 'نوع الافراج', 'تاريخ الافراج', 'المورد', 'الجمرك', 'مكتب التخليص', 'استلام المكتب للمستندات', 'استلام المستندات من البنك', 'شرط التسليم', 'طريقة الدفع', 'تاريخ تقديم الرقابة', 'رقم خطاب الرقابة', 'إجمالي كمية الشهادة (طن)'];
      const ITEM_COLUMNS = ['نوع الخامة', 'نوع المنتج', 'اسم الصنف', 'العملة', 'الكمية بالطن', 'سعر الوحدة بالعملة', 'إجمالى قيمة الفاتورة بالعملة', 'نسبة الاستخدام (%)', 'نسبة الهالك (%)'];
      const rows = [[...CERT_COLUMNS, ...ITEM_COLUMNS, ...FEE_COLUMNS, ...GUARANTEE_COLUMNS]];
      const headerLen = rows[0].length;
      const itemStartCol = CERT_COLUMNS.length;
      const merges = [];
      (ctx.data.inbounds || []).forEach((i) => {
        const s = inboundStats(ctx.data, i.id);
        const f = invoiceFees(i);
        const certCells = [i.serialNo, i.certNo, i.year, i.releaseType, fmtDate(i.releaseDate), i.supplierName, i.customsOffice, i.brokerOffice, fmtDate(i.brokerDocsDate), fmtDate(i.bankDocsDate), i.incoterm, i.paymentMethod, fmtDate(i.controlSubDate), i.controlLetterNo || '', parseNum(i.qty)];
        const certItems = (Array.isArray(i.items) && i.items.length)
          ? i.items
          : [{ itemName: i.itemName, productType: i.productType, hsCode: i.hsCode, qty: parseNum(i.qty), unitPrice: parseNum(i.unitPrice), usagePct: parseNum(i.usagePct), wastePct: parseNum(i.wastePct) }];
        const certStartRow = rows.length; // صف أول بند في الشهادة
        certItems.forEach((row, itemIndex) => {
          // أعمدة الرسوم والضمان على مستوى الشهادة: بتتكتب في أول سطر بس عشان أي جمع يطلع صح.
          const certLevel = itemIndex === 0
            ? [...feeRow(i, f), ...guaranteeRow(i, s, f)]
            : Array(FEE_COLUMNS.length + GUARANTEE_COLUMNS.length).fill('');
          const certPart = itemIndex === 0 ? certCells : certCells.map(() => '');
          rows.push([
            ...certPart,
            row.materialType || '', row.productType || '', row.itemName || '', row.currency || i.currency || '',
            parseNum(row.qty), parseNum(row.unitPrice), Math.round(parseNum(row.qty) * parseNum(row.unitPrice) * 100) / 100,
            parseNum(row.usagePct), parseNum(row.wastePct),
            ...certLevel
          ]);
        });
        const certEndRow = rows.length - 1;
        if (certEndRow > certStartRow) {
          // دمج رأسي لأعمدة الشهادة (كل الأعمدة ما عدا أعمدة البند)
          for (let c = 0; c < headerLen; c += 1) {
            if (c >= itemStartCol && c < itemStartCol + ITEM_COLUMNS.length) continue;
            merges.push({ s: { r: certStartRow, c }, e: { r: certEndRow, c } });
          }
        }
      });
      const feeStart = CERT_COLUMNS.length + ITEM_COLUMNS.length;
      const moneyCols = [];
      const rateCol = feeStart + FEE_COLUMNS.indexOf('سعر التحويل');
      for (let c = 0; c < FEE_COLUMNS.length; c += 1) if (feeStart + c !== rateCol) moneyCols.push(feeStart + c);
      const gStart = feeStart + FEE_COLUMNS.length;
      moneyCols.push(gStart + 5, gStart + 6, gStart + 8); // قيمة الضمان، المتبقى من الضمان، الفرق
      // مبالغ البند كمان بصيغة #,##0.00 (سعر الوحدة وإجمالى قيمة الفاتورة)
      moneyCols.push(itemStartCol + ITEM_COLUMNS.indexOf('سعر الوحدة بالعملة'), itemStartCol + ITEM_COLUMNS.indexOf('إجمالى قيمة الفاتورة بالعملة'));
      const note = [
        ['ملاحظة على تصدير شهادات الوارد'],
        ['كل سطر = بند من بنود الشهادة. الشهادة اللي فيها أكتر من بند بتطلع أكتر من سطر بنفس رقم الافراج.'],
        ['أعمدة الرسوم والضمان (من «البند الجمركي» بعد أعمدة الصنف لحد آخر عمود) على مستوى الشهادة، وبتتكتب في أول سطر بس — باقي سطور نفس الشهادة فاضية فيها عشان الجمع يطلع صح.'],
        ['عمود «إجمالي كمية الشهادة (طن)» = مجموع كميات كل بنود الشهادة، وبيتكرر في كل سطر.']
      ];
      exportXLSX('شهادات_الوارد.xlsx', [
        { name: 'شهادات الوارد', rows, moneyCols, colFormats: { [rateCol]: '#,##0.0000' }, merges },
        { name: 'ملاحظة', rows: note }
      ]);
    }
  },

  render(root, ctx) {
    if (state.yearSource !== String((ctx.data.settings || {}).workYear || new Date().getFullYear())) {
      state.yearSource = String((ctx.data.settings || {}).workYear || new Date().getFullYear());
      state.year = state.yearSource;
    }
    if (ctx.params[0]) {
      renderInboundDetail(root, ctx, ctx.params[0]);
      return;
    }
    const data = ctx.data;
    const rows = filtered(data);
    const years = [...new Set([
      ...(data.inbounds || []).map((i) => String(i.year)),
      state.year,
      String((data.settings || {}).workYear || '')
    ].filter(Boolean))].sort((a, b) => Number(b) - Number(a));

    root.innerHTML = `
      <div class="card">
        <div class="card-body">
          <div class="filters">
            <div class="search-wrap">${icon('search', 16)}
              <input id="inb-q" type="search" placeholder="ابحث برقم الافراج أو المورد أو الخامة أو خطاب الضمان" value="${esc(state.q)}">
            </div>
            <select id="inb-year"><option value="">كل السنوات</option>
              ${years.map((y) => `<option value="${esc(y)}" ${state.year === y ? 'selected' : ''}>${esc(y)}</option>`).join('')}
            </select>
            <select id="inb-guarantee"><option value="">كل أنواع الضمان</option>
              ${GUARANTEE_TYPES.map((g) => `<option value="${esc(g)}" ${state.guarantee === g ? 'selected' : ''}>${esc(GUARANTEE_LABELS[g])}</option>`).join('')}
            </select>
          </div>
        </div>
        <div class="card-head" style="border-top:1px solid var(--line-soft)">
          <h2>سجل شهادات الوارد (مرتبة FIFO)</h2>
          <span class="hint">${rows.length} شهادة${state.year ? ` في سنة ${esc(state.year)} — الإجمالي على كل السنوات ${(data.inbounds || []).length} شهادة` : ` من ${(data.inbounds || []).length}`}</span>
        </div>
        ${state.year && (data.inbounds || []).length !== rows.length ? `<div class="card-body tight"><div class="notice" style="margin:0 0 8px">
          ${icon('alert', 16)}<div>عرض سنة ${esc(state.year)} بس. فيه <b>${(data.inbounds || []).length - rows.length}</b> شهادة في سنوات تانية.
          <button class="btn btn-ghost btn-sm" type="button" id="inb-all-years">اعرض كل السنوات</button></div>
        </div></div>` : ''}
        <div class="card-body tight" id="inb-table"></div>
      </div>`;

    const table = root.querySelector('#inb-table');
    table.innerHTML = dataTable({
      columns: [
        { label: 'م', render: (r) => dash(r.serialNo) },
        { label: 'رقم الافراج', render: (r) => `<a href="#/inbounds/${esc(r.id)}" class="strong">${esc(r.certNo || '—')}</a>` },
        { label: 'تاريخ الافراج', render: (r) => esc(fmtDate(r.releaseDate)) },
        { label: 'المورد', render: (r) => esc(r.supplierName || '—') },
        { label: 'الخامة', render: (r) => esc(r.materialName || '—') },
        { label: 'الكمية', align: 'end', render: (r) => `${fmtQty(r.qty)} طن` },
        { label: 'الضمان', render: (r) => pill(GUARANTEE_LABELS[r.guaranteeType] || r.guaranteeType || '—', 'info') },
        { label: 'قيمة الضمان', align: 'end', render: (r) => fmtNum(r.taxValue) },
        {
          label: 'المتبقي', align: 'end', render: (r) => {
            const s = inboundStats(data, r.id);
            if (!s) return '—';
            return `${fmtNum(s.remainingTax)}<div class="small muted">${fmtQty(s.remainingQty)} طن</div>`;
          }
        },
        {
          label: 'نهاية المهلة', render: (r) => {
            const s = inboundStats(data, r.id);
            if (!s) return '—';
            return `${esc(fmtDate(s.settlementDue))}<div class="small">${pill(fmtDays(s.guaranteeDays), daysKind(s.guaranteeDays, 60))}</div>`;
          }
        },
        { label: 'مستندات', align: 'end', render: (r) => `<button class="btn btn-ghost btn-sm" data-docs="${esc(r.id)}">${(r.docs || []).length ? `${(r.docs || []).length} ملف` : 'إضافة'}</button>` },
        { label: 'إجراءات', align: 'end', render: (r) => `<div class="row-actions">
            <button class="btn btn-ghost btn-sm" data-edit="${esc(r.id)}">تعديل</button>
            <button class="btn btn-danger btn-sm" data-del="${esc(r.id)}">حذف</button>
          </div>` }
      ],
      rows,
      selectable: true,
      bulkCollection: 'inbounds',
      bulkNoun: 'شهادة وارد',
      bulkNote: 'الشهادات المسواة جزئيًا سيُعاد حساب كمياتها المتبقية.',
      empty: 'لا توجد شهادات وارد مسجلة'
    });
    bindBulk({ root, ctx, labels: bulkLabels('inbounds', data) });

    bindRowClicks(table, rows, (row) => ctx.go(`#/inbounds/${row.id}`));
    table.addEventListener('click', async (e) => {
      const edit = e.target.closest('[data-edit]');
      const del = e.target.closest('[data-del]');
      const docsBtn = e.target.closest('[data-docs]');
      if (docsBtn) {
        e.stopPropagation();
        openInboundDocs(ctx, data.inbounds.find((i) => i.id === docsBtn.dataset.docs));
        return;
      }
      if (edit) {
        e.stopPropagation();
        const row = data.inbounds.find((i) => i.id === edit.dataset.edit);
        openInboundForm(ctx, row);
      }
      if (del) {
        e.stopPropagation();
        const row = data.inbounds.find((i) => i.id === del.dataset.del);
        const s = inboundStats(data, row.id);
        const extra = s && s.exportedQty > 0 ? ' هذه الشهادة مسواة جزئيًا بالصادر وسيُعاد حساب التسويات.' : '';
        if (await confirmAction({ title: 'حذف شهادة وارد', message: `سيتم حذف الشهادة ${row.certNo}.${extra}`, confirmLabel: 'حذف', danger: true })) {
          await ctx.store.remove('inbounds', row.id);
          toast('تم الحذف', 'ok');
          ctx.refresh();
        }
      }
    });

    const q = root.querySelector('#inb-q');
    q.addEventListener('input', debounce(() => { state.q = q.value.trim(); withFocusKept(() => this.render(root, ctx))(); }, 220));
    root.querySelector('#inb-year').addEventListener('change', (e) => { state.year = e.target.value; this.render(root, ctx); });
    const allYears = root.querySelector('#inb-all-years');
    if (allYears) allYears.addEventListener('click', () => { state.year = ''; this.render(root, ctx); });
    root.querySelector('#inb-guarantee').addEventListener('change', (e) => { state.guarantee = e.target.value; this.render(root, ctx); });
  }
};

export function openInboundDocs(ctx, row) {
  if (!row) return;
  openDocsManager({
    title: `مستندات شهادة الوارد ${row.certNo || ''}`,
    docs: row.docs || [],
    onSave: async (list) => {
      await ctx.store.update('inbounds', row.id, { docs: list });
      toast('تم حفظ المستندات', 'ok');
      ctx.refresh();
      // رفع المستندات للمستودع الخاص في الخلفية (ملف مستقل لكل مستند)
      if (ctx.sync && ctx.sync.configured) {
        list.filter((doc) => doc.kind !== 'link' && (!doc.size || doc.size <= SYNC_DOC_BYTES)).forEach((doc) => ctx.sync.queueDocUpload(row.id, doc));
        ctx.sync.pushDocs(
          async (docId) => { const rec = await getDocRecord(docId); return rec ? rec.blob : null; },
          async (item, sha) => {
            const current = ctx.store.find('inbounds', row.id);
            if (!current) return;
            const docs = (current.docs || []).map((doc) => (doc.id === item.docId ? { ...doc, sha, path: item.path } : doc));
            await ctx.store.update('inbounds', row.id, { docs });
          }
        ).catch((err) => toast(`المستندات اتحفظت على الجهاز، لكن المزامنة: ${err.message}`, 'err'));
      }
    }
  });
}

/* ------------------------------- شاشة التفاصيل ---------------------------- */

export function renderInboundDetail(root, ctx, id) {
  const data = ctx.data;
  const inb = data.inbounds.find((i) => String(i.id) === String(id));
  if (!inb) {
    root.innerHTML = `<div class="card"><div class="card-body">الشهادة غير موجودة. <a href="#/inbounds">رجوع</a></div></div>`;
    return;
  }
  const s = inboundStats(data, id);
  const fees = invoiceFees(inb);
  const hsBand = (data.hs || []).find((h) =>
    (inb.hsId && h.id === inb.hsId) ||
    (hsCodeDigits(inb.hsCode) && hsCodeDigits(h.num) === hsCodeDigits(inb.hsCode))
  ) || null;
  const hsCodeText = String(inb.hsCode || (hsBand && hsBand.num) || '').trim();
  const bandExempt = Boolean(hsCodeText || inb.hsId) && parseNum(inb.dutyRate) === 0;
  const bandAgreements = hsBand ? agreementsSummary(hsBand) : '';
  const bandDump = hsBand ? dumpLabel(hsBand) : '';
  const allocs = [];
  (data.outbounds || []).forEach((out) => {
    (out.allocations || []).forEach((a) => {
      if (a.inboundId === id) allocs.push({ ...a, outId: out.id, outCertNo: out.certNo, outDate: out.exportDate });
    });
  });
  const split = refundBreakdown(allocs, data.inbounds);

  root.innerHTML = `
    <div class="row between" style="margin-bottom:12px">
      <a class="btn btn-ghost btn-sm" href="#/inbounds">← رجوع لشهادات الوارد</a>
      <div class="row">
        <button class="btn btn-ghost btn-sm" data-act="docs">${icon('file', 16)} المستندات${(inb.docs || []).length ? ` (${(inb.docs || []).length})` : ''}</button>
        ${qrLabelButton()}
        <button class="btn btn-soft btn-sm" type="button" data-act="audit">${icon('clock',16)} سجل التعديلات</button>
        <button class="btn btn-ghost btn-sm" data-act="extend">${icon('clock', 16)} مد مهلة الضمان</button>
        <button class="btn btn-ghost btn-sm" data-act="edit">${icon('edit', 16)} تعديل</button>
        <button class="btn btn-danger btn-sm" data-act="del">${icon('trash', 16)} حذف</button>
      </div>
    </div>

    <div class="grid kpi" style="margin-bottom:14px">
      <div class="kpi-card"><div class="kpi-num">${fmtQty(s.qty)}</div><div class="kpi-lbl">الكمية المستوردة (طن)</div><div class="kpi-sub">مُسوّى ${fmtQty(s.exportedQty)} — متبقي ${fmtQty(s.remainingQty)}</div></div>
      <div class="kpi-card warn"><div class="kpi-num">${fmtNum(s.remainingTax)}</div><div class="kpi-lbl">الضمان المعلق (ج.م)</div><div class="kpi-sub">من إجمالي ${fmtEGP(s.taxValue)}</div></div>
      <div class="kpi-card ${s.settled ? 'ok' : 'danger'}"><div class="kpi-num">${s.completion}%</div><div class="kpi-lbl">نسبة إتمام التسوية</div><div class="kpi-sub">${s.settled ? 'مسواة بالكامل' : 'غير مسواة'}</div></div>
      <div class="kpi-card"><div class="kpi-num">${pill(fmtDays(s.guaranteeDays), daysKind(s.guaranteeDays, 60))}</div><div class="kpi-lbl">المتبقي على انتهاء الضمان</div><div class="kpi-sub">${esc(fmtDate(inb.guaranteeExpiry))}</div></div>
    </div>

    <div class="grid two">
      <div class="card">
        <div class="card-head"><h2>بيانات الشهادة</h2></div>
        <div class="card-body">
          <dl class="dl">
            <div><dt>رقم الافراج</dt><dd>${dash(inb.certNo)}</dd></div>
            <div><dt>السنة</dt><dd>${dash(inb.year)}</dd></div>
            <div><dt>نوع الإفراج</dt><dd>${dash(inb.releaseType)}</dd></div>
            <div><dt>تاريخ الافراج</dt><dd>${esc(fmtDate(inb.releaseDate))}</dd></div>
            <div><dt>وصول المصنع</dt><dd>${esc(fmtDate(inb.factoryArrival))}</dd></div>
            <div><dt>أسم المورد</dt><dd>${dash(inb.supplierName)}</dd></div>
            <div><dt>رقم الفاتوره</dt><dd>${dash(inb.invoiceNo)}</dd></div>
            <div><dt>تاريخ الفاتورة</dt><dd>${esc(fmtDate(inb.invoiceDate))}</dd></div>
            <div><dt>شرط التسليم (Incoterms)</dt><dd>${dash(inb.incoterm)}</dd></div>
            <div><dt>طريقة الشراء / الدفع</dt><dd>${dash(inb.paymentMethod)}</dd></div>
            <div><dt>المستورد</dt><dd>${dash(inb.importerName)}</dd></div>
            <div><dt>رقم بوليصة الشحن</dt><dd>${dash(inb.bl)}</dd></div>
            <div><dt>ميناء الوصول / المنفذ</dt><dd>${dash(inb.port)}</dd></div>
            <div><dt>تاريخ الوصول للميناء</dt><dd>${esc(fmtDate(inb.arrivalDate))}</dd></div>
            <div><dt>نوع الشحن</dt><dd>${dash(inb.shipmentType)}</dd></div>
            <div><dt>ميناء الشحن</dt><dd>${dash(inb.shippingPort)}</dd></div>
            <div><dt>تاريخ الشحن</dt><dd>${esc(fmtDate(inb.shippingDate))}</dd></div>
            <div><dt>نوع الخامة</dt><dd>${dash(inb.materialName)}</dd></div>
            <div><dt>نوع المنتج</dt><dd>${dash(inb.productType)}</dd></div>
            <div><dt>اسم الصنف</dt><dd>${dash(inb.itemName)}</dd></div>
            <div><dt>الكمية بالطن</dt><dd>${fmtQty(inb.qty)}</dd></div>
            <div><dt>سعر الوحدة</dt><dd>${fmtNum(inb.unitPrice)}</dd></div>
            <div><dt>الجمرك</dt><dd>${dash(inb.customsOffice)}</dd></div>
          </dl>
        </div>
      </div>
      <div class="card">
        <div class="card-head"><h2>الضمان والمهلة</h2></div>
        <div class="card-body">
          <dl class="dl">
            <div><dt>نوع الضمان</dt><dd>${pill(GUARANTEE_LABELS[inb.guaranteeType] || inb.guaranteeType || '—', 'info')}</dd></div>
            <div><dt>البنك</dt><dd>${dash(inb.bankName)}</dd></div>
            <div><dt>تاريخ الضمان</dt><dd>${esc(fmtDate(inb.guaranteeDate))}</dd></div>
            <div><dt>تاريخ انتهاء الضمان</dt><dd>${esc(fmtDate(inb.guaranteeExpiry))}</dd></div>
            <div><dt>رقم خطاب الضمان</dt><dd>${dash(inb.guaranteeNo)}</dd></div>
            <div><dt>قيمة الضمان</dt><dd>${fmtEGP(inb.taxValue)}</dd></div>
            <div><dt>الفرق بين قيمة الضمان ورسوم الأمانة</dt><dd>${fmtEGP(parseNum(inb.taxValue) - fees.amanah)}</dd></div>
            <div><dt>تاريخ تقديم الرقابة</dt><dd>${esc(fmtDate(inb.controlSubDate))}</dd></div>
            <div><dt>رقم خطاب الرقابة</dt><dd>${esc(inb.controlLetterNo || '—')}</dd></div>
            <div><dt>عدد بنود الشهادة</dt><dd>${(Array.isArray(inb.items) ? inb.items.length : 0) || '—'}</dd></div>
            <div><dt>المسترد من الضمان</dt><dd>${fmtEGP(s.exportedGuaranteeValue)}</dd></div>
            <div><dt>نهاية مهلة التسوية</dt><dd>${esc(fmtDate(s.settlementDue))}</dd></div>
          </dl>
        </div>
      </div>
      <div class="card">
        <div class="card-head"><h2>الفاتورة والرسوم</h2></div>
        <div class="card-body">
          <dl class="dl">
            <div><dt>مكتب التخليص</dt><dd>${dash(inb.brokerOffice)}</dd></div>
            <div><dt>استلام المكتب للمستندات</dt><dd>${esc(fmtDate(inb.brokerDocsDate))}</dd></div>
            <div><dt>استلام المستندات من البنك</dt><dd>${esc(fmtDate(inb.bankDocsDate))}</dd></div>
            <div><dt>البند الجمركي</dt><dd>${hsCodeText ? `<span class="mono">${esc(hsCodeText)}</span>${hsBand && hsBand.desc ? ` — ${esc(hsBand.desc)}` : ''}${bandExempt ? ` ${pill('معفى', 'ok')}` : ''}` : '<span class="muted">—</span>'}</dd></div>
            <div><dt>قيمة الفاتورة بالعملة</dt><dd>${fees.foreign ? `${fmtNum(fees.foreign)} ${esc(inb.currency || '')}` : '<span class="muted">—</span>'}</dd></div>
            <div><dt>مصاريف التفريغ بالعملة</dt><dd>${fees.dischargeForeign ? `${fmtNum(fees.dischargeForeign)} ${esc(inb.currency || '')}` : '<span class="muted">—</span>'}</dd></div>
            <div><dt>سعر التحويل</dt><dd>${inb.exchangeRate ? fmtNum(inb.exchangeRate, 6) : '<span class="muted">—</span>'}</dd></div>
            <div><dt>القيمة المقر عنها (ج.م)</dt><dd><span class="strong">${fmtEGP(fees.base)}</span></dd></div>
            <div><dt>ضريبة الوارد</dt><dd>${bandExempt ? pill('معفى', 'ok') : fmtEGP(fees.duty)}</dd></div>
            <div><dt>ضريبة القيمة المضافة</dt><dd>${fmtEGP(fees.vat)}</dd></div>
            <div><dt>ضريبة أ.ت.ص</dt><dd>${fmtEGP(fees.atp)}</dd></div>
            <div><dt>رسم الإغراق${bandDump ? ` (${esc(bandDump)})` : ''}</dt><dd>${fmtEGP(fees.dump)}</dd></div>
            <div><dt>رسوم أضافية</dt><dd>${fmtEGP(fees.additional)}</dd></div>
            <div><dt>رسوم أخرى</dt><dd>${fmtEGP(fees.other)}</dd></div>
            <div><dt>إجمالى الرسوم الجمركية</dt><dd><span class="strong">${fmtEGP(fees.grandTotal)}</span></dd></div>
            ${fees.tempRelease
              ? `<div><dt>قيمة رسوم الأمانة (قيمة مضافة + وارد + إغراق)</dt><dd>${fmtEGP(fees.amanah)}${fees.amanah && !inb.amanahManual ? ' <span class="muted small">(محسوبة أوتوماتيك)</span>' : ''}</dd></div>
            <div><dt>قيمة الرسوم قطعى (الإجمالي − الأمانة)</dt><dd><span class="strong">${fmtEGP(fees.cashDue)}</span></dd></div>`
              : ''}
            ${bandAgreements ? `<div><dt>اتفاقيات تفضيلية</dt><dd>${esc(bandAgreements)}</dd></div>` : ''}
          </dl>
          ${bandExempt && (fees.vat || fees.atp || fees.dump || fees.other || fees.additional)
            ? `<div class="notice" style="margin-top:10px">${icon('alert', 16)}<div class="small">البند معفى من ضريبة الوارد، لكن لسه بيتحصل: ${[fees.vat ? 'قيمة مضافة' : '', fees.atp ? 'أ.ت.ص' : '', fees.dump ? 'رسم إغراق' : '', fees.additional ? 'رسوم أضافية' : '', fees.other ? 'رسوم أخرى' : ''].filter(Boolean).join(' + ')}.</div></div>`
            : ''}
        </div>
      </div>
    </div>

    ${shipmentLinkCard(data, inb)}
    <div class="card">
      <div class="card-head">
        <h2>قيود التسوية من شهادات الصادر (FIFO)</h2>
        <span class="hint">${allocs.length} قيد — استرداد خطابات ${fmtNum(split.letter)} / نقدي ${fmtNum(split.cash)}</span>
      </div>
      <div class="card-body tight">
        ${dataTable({
          columns: [
            { label: 'شهادة الصادر', render: (r) => `<a href="${esc(certificateHash('outbounds', r.outId))}">${esc(r.outCertNo || '—')}</a>` },
            { label: 'تاريخ التصدير', render: (r) => esc(fmtDate(r.outDate)) },
            { label: 'الصنف', render: (r) => esc(r.itemProdName || r.itemProdCode || '—') },
            { label: 'الخامة المستخدمة', render: (r) => esc(r.materialName || '—') },
            { label: 'الكمية المخصومة (طن)', align: 'end', render: (r) => fmtQty(r.totalUsed) },
            { label: 'قيمة الضمان المستردة', align: 'end', render: (r) => fmtNum(r.taxRefunded) }
          ],
          rows: allocs,
          empty: 'لم تُخصم من هذه الشهادة أي كميات بعد'
        })}
      </div>
    </div>

    ${(Array.isArray(inb.items) && inb.items.length) ? `<div class="card">
      <div class="card-head"><h2>بنود الشهادة ونسب الاستخدام</h2><span class="hint">${inb.items.length} بند</span></div>
      <div class="card-body tight">
        ${dataTable({
          columns: [
            { label: 'نوع الخامة', render: (r) => esc(r.materialType || '—') },
            { label: 'نوع المنتج', render: (r) => esc(r.productType || '—') },
            { label: 'اسم الصنف', render: (r) => esc(r.itemName || '—') },
            { label: 'العملة', render: (r) => esc(r.currency || '—') },
            { label: 'الكمية بالطن', align: 'end', render: (r) => fmtQty(r.qty) },
            { label: 'سعر الوحدة بالعملة', align: 'end', render: (r) => fmtNum(r.unitPrice) },
            { label: 'إجمالى قيمة الفاتورة', align: 'end', render: (r) => fmtNum(parseNum(r.qty) * parseNum(r.unitPrice)) },
            { label: 'نسبة الاستخدام', align: 'end', render: (r) => (parseNum(r.usagePct) ? `${fmtNum(r.usagePct)}%` : pill('مش مسجلة', 'danger')) },
            { label: 'نسبة الهالك', align: 'end', render: (r) => (r.wastePct === 0 || parseNum(r.wastePct) ? `${fmtNum(r.wastePct)}%` : '—') }
          ],
          rows: inb.items,
          rowKey: 'itemName',
          empty: 'مفيش بنود'
        })}
      </div>
    </div>` : ''}

    <div class="card">
      <div class="card-head"><h2>مستندات الشهادة</h2><span class="hint">${(inb.docs || []).length} مستند</span></div>
      <div class="card-body">
        <div class="row" style="gap:8px;flex-wrap:wrap;align-items:center">${docsBadges(inb.docs)}
          <button class="btn btn-ghost btn-sm" data-act="docs">${icon('file', 16)} إدارة المستندات</button>
          ${(inb.docs || []).length ? `<button class="btn btn-soft btn-sm" data-act="docs-download-all">${icon('download', 16)} تنزيل الكل</button>
          <button class="btn btn-soft btn-sm" data-act="docs-print-all">${icon('file', 16)} طباعة الكل</button>` : ''}
        </div>
      </div>
    </div>

    ${inb.notes ? `<div class="card"><div class="card-head"><h2>ملاحظات</h2></div><div class="card-body"><p class="small">${esc(inb.notes)}</p></div></div>` : ''}
  `;

  bindLabelButton(root, 'inbounds', inb);
  root.querySelectorAll('[data-open-doc]').forEach((b) => {
    b.addEventListener('click', () => openDoc((inb.docs || [])[Number(b.dataset.openDoc)]));
  });

  root.addEventListener('click', async (e) => {
    const act = e.target.closest('[data-act]');
    if (!act) return;
    if (act.dataset.act === 'edit') openInboundForm(ctx, inb);
    if (act.dataset.act === 'audit') openInboundHistory(ctx.store.find('inbounds', inb.id) || inb);
    if (act.dataset.act === 'docs') openInboundDocs(ctx, inb);
    if (act.dataset.act === 'docs-download-all') downloadDocs(inb.docs || [], `مستندات-${inb.certNo || ''}`.trim());
    if (act.dataset.act === 'docs-print-all') printDocs(inb.docs || [], `مستندات شهادة ${inb.certNo || ''}`);
    if (act.dataset.act === 'pick-shipment') chooseCertificateShipment(ctx, inb);
    if (act.dataset.act === 'unlink-shipment') clearShipmentLink(ctx, inb);
    if (act.dataset.act === 'del') {
      if (await confirmAction({ title: 'حذف شهادة وارد', message: `سيتم حذف الشهادة ${inb.certNo} وإعادة حساب التسويات.`, confirmLabel: 'حذف', danger: true })) {
        await ctx.store.remove('inbounds', inb.id);
        toast('تم الحذف', 'ok');
        ctx.go('#/inbounds');
      }
    }
    if (act.dataset.act === 'extend') {
      formModal({
        title: 'مد مهلة الضمان',
        fields: [{ name: 'months', label: 'عدد الأشهر الإضافية', type: 'number', required: true }],
        values: { months: 3 },
        submitLabel: 'مد المهلة',
        onSubmit: async (vals) => {
          const newExpiry = addMonthsISO(inb.guaranteeExpiry || todayISO(), parseNum(vals.months));
          await ctx.store.update('inbounds', inb.id, { guaranteeExpiry: newExpiry });
          toast(`تم مد المهلة إلى ${fmtDate(newExpiry)}`, 'ok');
          ctx.refresh();
          return false;
        }
      });
    }
  });
}

function openInboundHistory(record) {
  const history = Array.isArray(record.inboundHistory) ? [...record.inboundHistory].reverse() : [];
  const timestamp = (stamp) => {
    const time = new Date(stamp);
    return Number.isFinite(time.getTime()) ? time.toLocaleString('ar-EG', { timeZone:'Africa/Cairo', dateStyle:'short', timeStyle:'short' }) : 'وقت غير متاح';
  };
  openModal({ title: `سجل تعديلات الوارد ${record.certNo || ''}`, wide: true,
    body: history.length ? `<ol class="cert-audit-list">${history.map((item) => `<li>
      <div><strong>${esc(timestamp(item.at))}</strong> <span class="small muted">بتوقيت القاهرة · ${esc(item.by || 'الاسم غير مسجل')}</span></div>
      <ul>${(item.changes || []).map((change) => `<li><strong>${esc(change.label)}:</strong> من <bdi>${esc(change.from || 'فارغ')}</bdi> إلى <bdi>${esc(change.to || 'فارغ')}</bdi></li>`).join('')}</ul></li>`).join('')}</ol>` : '<p>لسه مفيش تعديلات مسجلة. التعديلات القديمة قبل إضافة السجل مش هتظهر هنا.</p>',
    footer: '<button class="btn btn-ghost" data-close>إغلاق</button>' });
}
