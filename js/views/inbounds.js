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
  openDocsManager, docsBadges, openDoc, yearOptions
} from '../ui.js';
import { bindLabelButton, bulkLabels, certificateHash, qrLabelButton } from '../certificate-qr.js';
import { bindAcidAutofill, inboundFromShipment } from '../acid-autofill.js';
import { bindCertificateRate } from '../exchange-rate.js';
import { acidNumber, chooseCertificateShipment, clearShipmentLink, findAcidShipments, shipmentLinkCard } from './shipment-links.js';
import { agreementsSummary, dumpLabel, formatHsCode, hsCodeDigits, hsExempt } from './hs.js';

import { inboundChanges, SETTLEMENT_FIELDS } from '../inbound-audit.js';

const state = { q: '', year: '', guarantee: '' };

/** أعمدة قالب الاستيراد — نفس أسماء الأعمدة التي يقرأها الاستيراد. */
export const INBOUND_TEMPLATE = {
  filename: 'قالب_بيانات_الوارد.xlsx',
  columns: ['م', 'رقم الافراج', 'السنة', 'نوع الافراج', 'تاريخ الافراج', 'وصول المصنع', 'أسم المورد', 'رقم الفاتوره',
    'تاريخ الفاتورة', 'نوع الخامة', 'نوع المنتج', 'اسم الصنف', 'الكمية بالطن', 'سعر الوحدة', 'الجمرك', 'نوع الضمان',
    'البنك', 'تاريخ الضمان', 'تاريخ انتهاء الضمان', 'رقم خطاب الضمان', 'قيمة الضمان'],
  sample: {
    'م': 1, 'رقم الافراج': '00000 / 2026', 'السنة': 2026, 'نوع الافراج': 'سماح مؤقت', 'تاريخ الافراج': '01/03/2026',
    'وصول المصنع': '05/03/2026', 'أسم المورد': 'مورد تجريبي', 'رقم الفاتوره': 'INV-TEST-000',
    'تاريخ الفاتورة': '20/02/2026', 'نوع الخامة': 'خامة تجريبية', 'نوع المنتج': 'منتج تجريبي', 'اسم الصنف': 'صنف تجريبي',
    'الكمية بالطن': 25, 'سعر الوحدة': 1000, 'الجمرك': CUSTOMS_OFFICES[0],
    'نوع الضمان': 'خطاب ضمان بنكي', 'البنك': 'بنك تجريبي', 'تاريخ الضمان': '25/02/2026',
    'تاريخ انتهاء الضمان': '01/03/2027', 'رقم خطاب الضمان': 'LG-TEST-000', 'قيمة الضمان': 1000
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
  const duty = round(base * (parseNum(row.dutyRate) / 100));
  const vat = round((base + duty) * (parseNum(row.vatRate) / 100));
  const dev = round(base * (parseNum(row.devRate) / 100));
  const atp = round(base * (parseNum(row.atpRate) / 100));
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
  const itemsTotal = round(duty + vat + dump + atp + exempt + other + inspect + m82 + auth);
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
    { type: 'note', label: 'الفاتورة والرسوم', help: 'الرسوم بتتحسب على قيمة الفاتورة بالمصري، وتقدر تراجعها على رسوم الجمرك.' },
    { name: 'invoiceValueForeign', label: 'قيمة الفاتورة بالعملة', type: 'number', step: '0.01' },
    { name: 'currency', label: 'العملة', type: 'select', options: CURRENCIES },
    { name: 'exchangeRate', label: 'سعر التحويل (ج.م لكل وحدة)', type: 'number', step: '0.0001', help: 'سعر واحد بيستخدم لقيمة الفاتورة ومصاريف التفريغ مع بعض.' },
    { name: 'hsCode', label: 'البند الجمركي', type: 'combo', options: hsCodeOptions, placeholder: '3904.10.00.00', help: 'اختار بند من المكتبة أو اكتب رقم البند بالعشرة أرقام. النِسَب والاتفاقيات بتتقرأ من المكتبة، وتقدر تعدلها هنا.' },
    { name: 'dutyRate', label: 'ضريبة الوارد %', type: 'number', step: '0.01' },
    { name: 'vatRate', label: 'القيمة المضافة %', type: 'number', step: '0.01' },
    { name: 'devRate', label: 'رسم التنمية %', type: 'number', step: '0.01' },
    { name: 'atpRate', label: 'ضريبة أ.ت.ص %', type: 'number', step: '0.01', help: 'ضريبة الأرباح التجارية والصناعية — بتتحسب على القيمة الخاضعة للرسوم (الفاتورة + التفريغ). سيبها فاضية لو مش بتتحصل.' },
    { name: 'otherFees', label: 'رسوم أخرى (ج.م)', type: 'number', step: '0.01' },
    { name: 'exemptFees', label: 'رسوم معفاة (ج.م)', type: 'number', step: '0.01' },
    { name: 'inspectFee', label: 'هيئة رسم فحص (ج.م)', type: 'number', step: '0.01' },
    { name: 'm82Fee', label: 'هيئة رسم م82 (ج.م)', type: 'number', step: '0.01' },
    { name: 'authFees', label: 'رسوم الهيئة (ج.م)', type: 'number', step: '0.01' },
    { name: 'additionalFees', label: 'رسوم إضافية (ج.م)', type: 'number', step: '0.01', help: 'بند 36 في مستند الجمرك — بتتضاف بعد إجمالي ضرائب البنود.' },
    { name: 'amanah', label: 'الأمانة (ج.م)', type: 'number', step: '0.01', help: 'بتتحسب أوتوماتيك = ضريبة الوارد + القيمة المضافة + رسم الإغراق. لو كتبتها بنفسك بتفضل زي ما هي.' },
    { name: 'dischargeCostForeign', label: 'مصاريف التفريغ (بنفس عملة الفاتورة)', type: 'number', step: '0.01', help: 'بتتحول بنفس سعر التحويل، وبتتضاف على قيمة الفاتورة قبل حساب الرسوم.' },
    { name: 'dumpRate', label: 'رسم إغراق % (على القيمة الخاضعة)', type: 'number', step: '0.01', help: 'بيتقرأ أوتوماتيك من البند لو مسجل عليه نسبة، وتقدر تعدله أو تكتبه بنفسك. سيبه فاضي لو مفيش إغراق.' },
    { name: 'dumpPerTon', label: 'رسم إغراق (ج.م / طن)', type: 'number', step: '0.01', help: 'لو القرار بالمبلغ للطن مش بنسبة. بيتحسب على الكمية بالطن.' },
    { name: 'importerName', label: 'المستورد' },
    { name: 'bl', label: 'رقم بوليصة الشحن' },
    { name: 'port', label: 'ميناء الوصول / المنفذ', type: 'select', options: PORTS.filter((p) => p !== 'أخرى'), allowBlank: true, blankLabel: 'اختر الميناء' },
    { name: 'arrivalDate', label: 'تاريخ الوصول للميناء', type: 'date' },
    { name: 'shipmentType', label: 'نوع الشحن', type: 'select', options: INBOUND_SHIPMENT_TYPES, allowBlank: true, blankLabel: 'اختر نوع الشحن' },
    { name: 'shippingPort', label: 'ميناء الشحن', type: 'select', options: PORTS.filter((p) => p !== 'أخرى'), allowBlank: true, blankLabel: 'اختر الميناء' },
    { name: 'shippingDate', label: 'تاريخ الشحن', type: 'date' },
    { name: 'materialName', label: 'نوع الخامة' },
    { name: 'productType', label: 'نوع المنتج' },
    { name: 'itemName', label: 'اسم الصنف' },
    { name: 'qty', label: 'الكمية بالطن', type: 'number', step: '0.001' },
    { name: 'unitPrice', label: 'سعر الوحدة (ج.م / طن)', type: 'number', step: '0.01' },
    { name: 'customsOffice', label: 'الجمرك', type: 'select', options: CUSTOMS_OFFICES, allowBlank: true, blankLabel: 'اختر الجمرك' },
    { name: 'guaranteeType', label: 'نوع الضمان', type: 'select', options: GUARANTEE_TYPES.map((g) => ({ value: g, label: GUARANTEE_LABELS[g] })) },
    { name: 'bankName', label: 'البنك' },
    { name: 'guaranteeDate', label: 'تاريخ الضمان', type: 'date' },
    { name: 'guaranteeExpiry', label: 'تاريخ انتهاء الضمان', type: 'date', required: true },
    { name: 'guaranteeNo', label: 'رقم خطاب الضمان' },
    { name: 'taxValue', label: 'قيمة الضمان (ج.م)', type: 'number', required: true, step: '0.01' },
    { type: 'note', label: 'مطابقة مستند الجمرك', help: 'اكتب أرقام مستند الجمرك هنا، والتطبيق يعرض جنبها الرقم اللي حسابه ويقولك مطابق ولا فيه فرق. كله اختياري.' },
    { name: 'docContractRef', label: 'م. التعاقد (31)', placeholder: 'التخريج 2350 دولار أمريكي' },
    { name: 'docTariffDate', label: 'تاريخ التعريفة (26)', placeholder: '15/12/2026 12:41' },
    { name: 'docDeclaredValue', label: 'قيمة مقر عنها (27)', type: 'number', step: '0.01' },
    { name: 'docInvoiceValueForeign', label: 'قيمة الفاتورة بالعملة (28)', type: 'number', step: '0.01' },
    { name: 'docDuty', label: 'ضريبة الوارد في المستند (33)', type: 'number', step: '0.01' },
    { name: 'docVat', label: 'ضريبة قيمة مضافة في المستند (33)', type: 'number', step: '0.01' },
    { name: 'docDump', label: 'رسم إغراق في المستند (33)', type: 'number', step: '0.01' },
    { name: 'docAtp', label: 'ضريبة أ.ت.ص في المستند (33)', type: 'number', step: '0.01' },
    { name: 'docExempt', label: 'رسوم معفاة في المستند (33)', type: 'number', step: '0.01' },
    { name: 'docOther', label: 'رسوم أخرى في المستند (33)', type: 'number', step: '0.01' },
    { name: 'docInspect', label: 'هيئة رسم فحص في المستند (33)', type: 'number', step: '0.01' },
    { name: 'docM82', label: 'هيئة رسم م82 في المستند (33)', type: 'number', step: '0.01' },
    { name: 'docAuth', label: 'رسوم الهيئة في المستند (33)', type: 'number', step: '0.01' },
    { name: 'docFinalValue', label: 'القيمة النهائية (30)', type: 'number', step: '0.01' },
    { name: 'docItemQtyKg', label: 'الكمية كجم (32)', type: 'number', step: '0.01' },
    { name: 'docItemWeightKg', label: 'الوزن كجم (32)', type: 'number', step: '0.01' },
    { name: 'docItemOrigin', label: 'المنشأ (32)', placeholder: 'الولايات المتحدة الأمريكية' },
    { name: 'docItemAgreement', label: 'الاتفاقية (32)', placeholder: 'النظام الأساسي' },
    { name: 'docItemUsage', label: 'الاستخدام (32)', placeholder: 'انتاجي سلعي' },
    { name: 'docItemDesc', label: 'وصف الصنف (32)', placeholder: 'PVC GRADE 190F' },
    { name: 'docItemsTotal', label: 'إجمالي ضرائب البنود (34)', type: 'number', step: '0.01' },
    { name: 'docAdditionalFees', label: 'رسوم إضافية في المستند (36)', type: 'number', step: '0.01' },
    { name: 'docTotal', label: 'إجمالي الضرائب والرسوم (38)', type: 'number', step: '0.01' },
    { name: 'docCash', label: 'قطعي (37)', type: 'number', step: '0.01' },
    { name: 'docAmanah', label: 'أمانة (37)', type: 'number', step: '0.01' },
    { name: 'docPayDate', label: 'تاريخ السداد (35)', placeholder: '12/12/2026' },
    { name: 'docPaymentMethodText', label: 'طريقة السداد (39)', placeholder: 'تغطية رسم أمانة / سداد إلكتروني' },
    { name: 'docVouchers', label: 'قسائم السداد (40)', placeholder: '152850, 152849' },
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
    year: String(new Date().getFullYear()),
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
  const autofillFields = Object.keys(inboundFromShipment({}));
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
          invoiceValueForeign: fieldNum('f_invoiceValueForeign'), exchangeRate: fieldNum('f_exchangeRate'),
          dutyRate: fieldNum('f_dutyRate'), vatRate: fieldNum('f_vatRate'),
          devRate: fieldNum('f_devRate'), atpRate: fieldNum('f_atpRate'), otherFees: fieldNum('f_otherFees'),
          exemptFees: fieldNum('f_exemptFees'), inspectFee: fieldNum('f_inspectFee'), m82Fee: fieldNum('f_m82Fee'),
          authFees: fieldNum('f_authFees'), additionalFees: fieldNum('f_additionalFees'),
          amanah: fieldNum('f_amanah'),
          dumpRate: fieldNum('f_dumpRate'), dumpPerTon: fieldNum('f_dumpPerTon'), qty: fieldNum('f_qty'),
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
        const exemptDuty = fieldNum('f_dutyRate') === 0 && fieldVal('f_dutyRate') !== '';
        feePanel.innerHTML = `${icon('money', 16)}<div>
          <div class="small" style="display:flex;gap:14px;flex-wrap:wrap">
            <span>قيمة الفاتورة: <b>${fmtNum(f.foreign)} ${esc(fieldVal('f_currency'))}</b></span>
            <span>قيمة الفاتورة بالمصري: <b>${fmtEGP(f.egp)}</b></span>
            ${f.discharge ? `<span>مصاريف تفريغ: <b>${fmtEGP(f.discharge)}</b></span>` : ''}
            <span>إجمالي المصري (الفاتورة + التفريغ): <b>${fmtEGP(f.base)}</b></span>
          </div>
          <div class="small" style="display:flex;gap:14px;flex-wrap:wrap;margin-top:4px">
            <span>ضريبة وارد: <b>${exemptDuty ? 'معفى' : fmtEGP(f.duty)}</b></span>
            <span>قيمة مضافة: <b>${fmtEGP(f.vat)}</b></span>
            <span>إغراق: <b>${fmtEGP(f.dump)}</b></span>
            <span>أ.ت.ص: <b>${fmtEGP(f.atp)}</b></span>
            <span>معفاة: <b>${fmtEGP(f.exempt)}</b></span>
            <span>أخرى: <b>${fmtEGP(f.other)}</b></span>
            <span>فحص: <b>${fmtEGP(f.inspect)}</b></span>
            <span>م82: <b>${fmtEGP(f.m82)}</b></span>
            <span>الهيئة: <b>${fmtEGP(f.auth)}</b></span>
            ${f.dev ? `<span>تنمية: <b>${fmtEGP(f.dev)}</b></span>` : ''}
          </div>
          <div class="small" style="display:flex;gap:14px;flex-wrap:wrap;margin-top:4px">
            <span>إجمالي ضرائب البنود: <b>${fmtEGP(f.itemsTotal)}</b></span>
            <span>رسوم إضافية: <b>${fmtEGP(f.additional)}</b></span>
            <span>إجمالي الضرائب والرسوم: <b>${fmtEGP(f.grandTotal)}</b></span>
            ${f.tempRelease ? `<span>أمانة: <b>${fmtEGP(f.amanah)}</b></span><span>قطعي: <b>${fmtEGP(f.cashDue)}</b></span>` : ''}
          </div>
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
        put('f_dutyRate', band.duty);
        put('f_vatRate', band.vat);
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
              duty: fieldVal('f_dutyRate') === '' ? '' : fieldNum('f_dutyRate'),
              vat: fieldVal('f_vatRate') === '' ? '' : fieldNum('f_vatRate'),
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
      if (amanahEl) {
        amanahEl.addEventListener('input', () => {
          if (settingAmanah) return;
          amanahManual = true;
          paintFees();
        });
      }
      ['f_invoiceValueForeign', 'f_exchangeRate', 'f_dutyRate', 'f_vatRate', 'f_devRate', 'f_atpRate', 'f_otherFees', 'f_exemptFees', 'f_inspectFee', 'f_m82Fee', 'f_authFees', 'f_additionalFees', 'f_amanah', 'f_dumpRate', 'f_dumpPerTon', 'f_qty', 'f_dischargeCostForeign'].forEach((id) => {
        const el = modal.root.querySelector(`#${id}`);
        if (!el) return;
        el.addEventListener('input', paintFees);
        el.addEventListener('change', paintFees);
      });
      const curEl = modal.root.querySelector('#f_currency');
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
        const missing = TEMP_REQUIRED.find(({ key }) => {
          const v = vals[key];
          if (key === 'qty') return !(parseNum(v) > 0);
          return String(v === null || v === undefined ? '' : v).trim() === '';
        });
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
      const payload = {
        ...vals,
        hsCode: hsDigits ? formatHsCode(hsDigits) : String(vals.hsCode || '').trim(),
        hsId: hsBand ? hsBand.id : '',
        dumpAmount: fees.dump,
        atpAmount: fees.atp,
        dischargeCostEGP: fees.discharge,
        dischargeCurrency: vals.currency || '',
        dischargeRate: parseNum(vals.exchangeRate),
        amanahManual,
        year: parseNum(vals.year) || vals.year,
        invoiceValueEGP: fees.egp,
        dutyAmount: fees.duty,
        vatAmount: fees.vat,
        devAmount: fees.dev,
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
        help: 'الصف الأول يجب أن يحتوي العناوين: رقم الافراج، السنة، تاريخ الافراج، المورد، الخامة، نوع المنتج، الكمية بالطن، الجمرك، نوع الضمان، البنك، تاريخ انتهاء الضمان، رقم خطاب الضمان، قيمة الضمان.',
        mapRow: (o) => {
          const certNo = pick(o, ['رقم الافراج', 'رقم الإفراج', 'رقم الشهادة', 'certNo']);
          if (!certNo) return null;
          const release = pick(o, ['تاريخ الافراج', 'تاريخ الإفراج', 'releaseDate']);
          return {
            serialNo: parseNum(pick(o, ['م', 'المسلسل', 'serialNo'])) || '',
            certNo,
            year: pick(o, ['السنة', 'year']) || (release ? release.slice(0, 4) : ''),
            releaseType: pick(o, ['نوع الافراج', 'نوع الإفراج', 'releaseType']),
            releaseDate: release,
            factoryArrival: pick(o, ['وصول المصنع', 'factoryArrival']),
            supplierName: pick(o, ['المورد', 'أسم المورد', 'اسم المورد', 'supplierName']),
            invoiceNo: pick(o, ['رقم الفاتوره', 'رقم الفاتورة', 'invoiceNo']),
            invoiceDate: pick(o, ['تاريخ الفاتورة', 'invoiceDate']),
            materialName: pick(o, ['الخامة', 'نوع الخامة', 'materialName']),
            productType: pick(o, ['نوع المنتج', 'productType']),
            itemName: pick(o, ['اسم الصنف', 'الصنف', 'itemName']),
            qty: parseNum(pick(o, ['الكمية بالطن', 'الكمية', 'qty'])),
            unitPrice: parseNum(pick(o, ['سعر الوحدة', 'unitPrice'])),
            customsOffice: pick(o, ['الجمرك', 'customsOffice']),
            guaranteeType: guarantee(pick(o, ['نوع الضمان', 'guaranteeType'])),
            bankName: pick(o, ['البنك', 'bankName']),
            guaranteeDate: pick(o, ['تاريخ الضمان', 'guaranteeDate']),
            guaranteeExpiry: pick(o, ['تاريخ انتهاء الضمان', 'guaranteeExpiry']),
            guaranteeNo: pick(o, ['رقم خطاب الضمان', 'guaranteeNo']),
            taxValue: parseNum(pick(o, ['قيمة الضمان', 'taxValue']))
          };
        },
        onImport: async (records) => {
          await ctx.store.insertMany('inbounds', records);
          toast(`تم استيراد ${records.length} شهادة وارد`, 'ok');
          ctx.refresh();
        }
      });
    }
    if (action === 'export') {
      const rows = [['م', 'رقم الافراج', 'السنة', 'نوع الافراج', 'تاريخ الافراج', 'المورد', 'الخامة', 'نوع المنتج', 'اسم الصنف', 'الكمية بالطن', 'الجمرك', 'نوع الضمان', 'البنك', 'تاريخ انتهاء الضمان', 'رقم خطاب الضمان', 'قيمة الضمان', 'المتبقي من الضمان', 'المتبقي من الكمية', 'مكتب التخليص', 'استلام المكتب للمستندات', 'استلام المستندات من البنك', 'شرط التسليم', 'طريقة الدفع', 'البند الجمركي', 'قيمة الفاتورة', 'العملة', 'سعر التحويل', 'القيمة بالمصري', 'القيمة الخاضعة للرسوم', 'ضريبة الوارد', 'القيمة المضافة', 'رسم التنمية', 'ضريبة أ.ت.ص', 'رسوم معفاة', 'رسوم أخرى', 'هيئة رسم فحص', 'هيئة رسم م82', 'رسوم الهيئة', 'إجمالي ضرائب البنود', 'رسوم إضافية', 'إجمالي الضرائب والرسوم', 'قطعي', 'أمانة', 'مصاريف التفريغ', 'رسم الإغراق']];
      (ctx.data.inbounds || []).forEach((i) => {
        const s = inboundStats(ctx.data, i.id);
        const f = invoiceFees(i);
        rows.push([i.serialNo, i.certNo, i.year, i.releaseType, fmtDate(i.releaseDate), i.supplierName, i.materialName, i.productType, i.itemName,
          parseNum(i.qty), i.customsOffice, GUARANTEE_LABELS[i.guaranteeType] || i.guaranteeType, i.bankName,
          fmtDate(i.guaranteeExpiry), i.guaranteeNo, parseNum(i.taxValue), s ? s.remainingTax : 0, s ? s.remainingQty : 0,
          i.brokerOffice, fmtDate(i.brokerDocsDate), fmtDate(i.bankDocsDate), i.incoterm, i.paymentMethod, i.hsCode, f.foreign, i.currency, parseNum(i.exchangeRate),
          f.egp, f.base, f.duty, f.vat, f.dev, f.atp, f.exempt, f.other, f.inspect, f.m82, f.auth, f.itemsTotal, f.additional, f.grandTotal, f.cashDue, f.amanah, f.discharge, f.dump]);
      });
      exportXLSX('شهادات_الوارد.xlsx', [{ name: 'شهادات الوارد', rows }]);
    }
  },

  render(root, ctx) {
    if (ctx.params[0]) {
      renderInboundDetail(root, ctx, ctx.params[0]);
      return;
    }
    const data = ctx.data;
    const rows = filtered(data);
    const years = [...new Set((data.inbounds || []).map((i) => String(i.year)).filter(Boolean))].sort();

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
          <span class="hint">${rows.length} شهادة</span>
        </div>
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
    q.addEventListener('input', debounce(() => { state.q = q.value.trim(); this.render(root, ctx); }, 220));
    root.querySelector('#inb-year').addEventListener('change', (e) => { state.year = e.target.value; this.render(root, ctx); });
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
  const docNear = (a, b) => Math.abs(parseNum(a) - parseNum(b)) <= 0.05;
  const docRows = [];
  const docRow = (label, docVal, appVal, money = true) => {
    if (parseNum(docVal) === 0) return;
    const diff = parseNum(docVal) - parseNum(appVal);
    docRows.push({
      label,
      doc: money ? fmtEGP(docVal) : fmtNum(docVal),
      app: money ? fmtEGP(appVal) : fmtNum(appVal),
      state: docNear(docVal, appVal) ? pill('مطابق', 'ok') : pill(`فرق ${fmtNum(diff)}`, 'danger')
    });
  };
  docRow('قيمة مقر عنها (27)', inb.docDeclaredValue, fees.base);
  docRow('قيمة الفاتورة بالعملة (28)', inb.docInvoiceValueForeign, fees.foreign, false);
  docRow('القيمة النهائية (30)', inb.docFinalValue, fees.base);
  docRow('ضريبة الوارد (33)', inb.docDuty, fees.duty);
  docRow('ضريبة قيمة مضافة (33)', inb.docVat, fees.vat);
  docRow('رسم إغراق على الوارد (33)', inb.docDump, fees.dump);
  docRow('ضريبة أ.ت.ص (33)', inb.docAtp, fees.atp);
  docRow('رسوم معفاة (33)', inb.docExempt, fees.exempt);
  docRow('رسوم أخرى (33)', inb.docOther, fees.other);
  docRow('هيئة رسم فحص (33)', inb.docInspect, fees.inspect);
  docRow('هيئة رسم م82 (33)', inb.docM82, fees.m82);
  docRow('رسوم الهيئة (33)', inb.docAuth, fees.auth);
  docRow('إجمالي ضرائب البنود (34)', inb.docItemsTotal, fees.itemsTotal);
  docRow('رسوم إضافية (36)', inb.docAdditionalFees, fees.additional);
  docRow('إجمالي الضرائب والرسوم (38)', inb.docTotal, fees.grandTotal);
  docRow('قطعي (37)', inb.docCash, fees.cashDue);
  docRow('أمانة (37)', inb.docAmanah, fees.amanah);
  const docMatched = docRows.filter((r) => r.state.includes('مطابق')).length;
  const docInfo = [
    ['م. التعاقد (31)', inb.docContractRef],
    ['تاريخ التعريفة (26)', inb.docTariffDate],
    ['تاريخ السداد (35)', inb.docPayDate],
    ['طريقة السداد (39)', inb.docPaymentMethodText],
    ['قسائم السداد (40)', inb.docVouchers],
    ['الكمية كجم (32)', inb.docItemQtyKg ? fmtNum(inb.docItemQtyKg) : ''],
    ['الوزن كجم (32)', inb.docItemWeightKg ? fmtNum(inb.docItemWeightKg) : ''],
    ['المنشأ (32)', inb.docItemOrigin],
    ['الاتفاقية (32)', inb.docItemAgreement],
    ['الاستخدام (32)', inb.docItemUsage],
    ['وصف الصنف (32)', inb.docItemDesc]
  ].filter(([, v]) => String(v === null || v === undefined ? '' : v).trim() !== '');
  const docCard = (docRows.length || docInfo.length)
    ? `<div class="card">
        <div class="card-head">
          <h2>مطابقة مستند الجمرك</h2>
          <span class="hint">${docRows.length ? `${docMatched} من ${docRows.length} مطابق` : 'بيانات وصفية بس'}</span>
        </div>
        <div class="card-body tight">
          ${docRows.length ? dataTable({
            columns: [
              { label: 'البند', render: (r) => esc(r.label) },
              { label: 'في المستند', align: 'end', render: (r) => r.doc },
              { label: 'في التطبيق', align: 'end', render: (r) => r.app },
              { label: 'الحالة', align: 'end', render: (r) => r.state }
            ],
            rows: docRows,
            empty: 'مفيش بيانات مستند مسجلة'
          }) : ''}
          ${docInfo.length ? `<div class="card-body"><dl class="dl">${docInfo.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(String(v))}</dd></div>`).join('')}</dl></div>` : ''}
        </div>
      </div>`
    : '';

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
            <div><dt>قيمة الفاتورة</dt><dd>${fees.foreign ? `${fmtNum(fees.foreign)} ${esc(inb.currency || '')}` : '<span class="muted">—</span>'}</dd></div>
            <div><dt>سعر التحويل</dt><dd>${inb.exchangeRate ? fmtNum(inb.exchangeRate, 4) : '<span class="muted">—</span>'}</dd></div>
            <div><dt>القيمة بالمصري</dt><dd>${fmtEGP(fees.egp)}</dd></div>
            <div><dt>مصاريف التفريغ</dt><dd>${fees.dischargeForeign ? `${fmtNum(fees.dischargeForeign)} ${esc(inb.currency || '')} — ${fmtEGP(fees.discharge)}` : '<span class="muted">—</span>'}</dd></div>
            <div><dt>القيمة الخاضعة للرسوم = إجمالي المصري للفاتورة والتفريغ</dt><dd><span class="strong">${fmtEGP(fees.base)}</span></dd></div>
            <div><dt>البند الجمركي</dt><dd>${hsCodeText ? `<span class="mono">${esc(hsCodeText)}</span>${hsBand && hsBand.desc ? ` — ${esc(hsBand.desc)}` : ''}${bandExempt ? ` ${pill('معفى', 'ok')}` : ''}` : '<span class="muted">—</span>'}</dd></div>
            <div><dt>ضريبة الوارد (${fmtNum(inb.dutyRate)}%)</dt><dd>${bandExempt ? pill('معفى', 'ok') : fmtEGP(fees.duty)}</dd></div>
            <div><dt>ضريبة القيمة المضافة (${fmtNum(inb.vatRate)}%)</dt><dd>${fmtEGP(fees.vat)}</dd></div>
            <div><dt>رسم إغراق على الوارد${bandDump ? ` (${esc(bandDump)})` : ''}</dt><dd>${fmtEGP(fees.dump)}</dd></div>
            <div><dt>ضريبة أ.ت.ص (${fmtNum(inb.atpRate)}%)</dt><dd>${fmtEGP(fees.atp)}</dd></div>
            ${fees.dev ? `<div><dt>رسم التنمية (${fmtNum(inb.devRate)}%)</dt><dd>${fmtEGP(fees.dev)}</dd></div>` : ''}
            <div><dt>رسوم معفاة</dt><dd>${fmtEGP(fees.exempt)}</dd></div>
            <div><dt>رسوم أخرى</dt><dd>${fmtEGP(fees.other)}</dd></div>
            <div><dt>هيئة رسم فحص</dt><dd>${fmtEGP(fees.inspect)}</dd></div>
            <div><dt>هيئة رسم م82</dt><dd>${fmtEGP(fees.m82)}</dd></div>
            <div><dt>رسوم الهيئة</dt><dd>${fmtEGP(fees.auth)}</dd></div>
            <div><dt>إجمالي ضرائب البنود</dt><dd><span class="strong">${fmtEGP(fees.itemsTotal)}</span></dd></div>
            <div><dt>رسوم إضافية</dt><dd>${fmtEGP(fees.additional)}</dd></div>
            <div><dt>إجمالي الضرائب والرسوم</dt><dd><span class="strong">${fmtEGP(fees.grandTotal)}</span></dd></div>
            ${fees.tempRelease
              ? `<div><dt>نظام التحصيل — قطعي</dt><dd>${fmtEGP(fees.cashDue)}</dd></div>
            <div><dt>نظام التحصيل — أمانة</dt><dd>${fmtEGP(fees.amanah)}${fees.amanah && !inb.amanahManual ? ' <span class="muted small">(وارد + قيمة مضافة + إغراق)</span>' : ''}</dd></div>`
              : ''}
            ${bandAgreements ? `<div><dt>اتفاقيات تفضيلية</dt><dd>${esc(bandAgreements)}</dd></div>` : ''}
          </dl>
          ${bandExempt && (fees.vat || fees.dev || fees.dump || fees.other)
            ? `<div class="notice" style="margin-top:10px">${icon('alert', 16)}<div class="small">البند معفى من ضريبة الوارد، لكن لسه بيتحصل: ${[fees.vat ? 'قيمة مضافة' : '', fees.dev ? 'رسم تنمية' : '', fees.dump ? 'رسم إغراق' : '', fees.other ? 'رسوم أخرى' : ''].filter(Boolean).join(' + ')}.</div></div>`
            : ''}
        </div>
      </div>
    </div>

    ${docCard}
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

    <div class="card">
      <div class="card-head"><h2>مستندات الشهادة</h2><span class="hint">${(inb.docs || []).length} مستند</span></div>
      <div class="card-body">
        <div class="row" style="gap:8px;flex-wrap:wrap;align-items:center">${docsBadges(inb.docs)}
          <button class="btn btn-ghost btn-sm" data-act="docs">${icon('file', 16)} إدارة المستندات</button>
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
