/**
 * تعريف البيانات والثوابت — كل الحقول والقوائم والتسميات في مكان واحد.
 * أي تعديل على أسماء الحقول أو الخيارات أو التسميات العربية يتم من هنا فقط.
 */

export const APP = {
  name: 'منظومة قسم التخليص الجمركي',
  subtitle: 'الشحنات • السماح المؤقت • دعم الصادرات',
  version: '4.12.5',
  schemaVersion: 3,
  storageKey: 'mazag_customs_dept_v3',
  defaultOrg: '',
  defaultDept: ''
};

/** مفاتيح النسخ القديمة — تُقرأ تلقائيًا عند أول تشغيل إن وُجدت. */
export const LEGACY_KEYS = {
  shipmentsPage: 'customs_system_v1_data',
  tempPage: 'temp_admission_fifo_v3',
  subsidyPage: ['exp_certs', 'exp_clients', 'exp_items', 'exp_collections', 'exp_client_transfers', 'exp_settings']
};

/* ------------------------------- الشحنات -------------------------------- */

export const SHIPMENT_TYPES = ['استيراد نهائي', 'سماح مؤقت', 'تصدير نهائي', 'دروباك'];
/** نوع الإفراج في شهادات الوارد — سماح مؤقت هو اللي بيشد الحقول الإلزامية. */
export const RELEASE_TYPES = ['سماح مؤقت', 'إفراج نهائي', 'دروباك'];
/** نوع الشحن في شهادات الوارد — نفس مفردات بيانات نافذة (بحري/جوي). */
export const INBOUND_SHIPMENT_TYPES = ['شحن بحرى', 'شحن جوى', 'شحن برى'];
export const SHIPMENT_STATUS = ['قيد الشحن', 'تحت التخليص', 'عرض رقابي', 'مفرج عنها', 'تم الإغلاق'];
export const INCOTERMS = ['FOB', 'CIF', 'EXW', 'CFR', 'DDP', 'FCA', 'CPT', 'DAP'];
export const PORTS = ['الإسكندرية', 'الدخيلة', 'بورسعيد', 'دمياط', 'السخنة', 'الأدبية', 'سفاجا', 'نويبع', 'مطار القاهرة', 'برج العرب', 'أخرى'];
export const CURRENCIES = ['USD', 'EUR', 'GBP', 'SAR', 'AED', 'EGP', 'CNY'];
export const DOCUMENTS = ['بوليصة الشحن', 'الفاتورة التجارية', 'شهادة المنشأ', 'تسجيل ACID', 'إقرار المطابقة'];

/* --------------------------- السماح المؤقت ------------------------------ */

export const GUARANTEE_TYPES = ['خطاب ضمان بنكي', 'تأمين نقدي', 'تعهد مقبول'];
/** طريقة الشراء/الدفع */
export const PAYMENT_METHODS = ['اعتماد مستندي (LC)', 'تحصيل مستندي', 'تحويل بنكي', 'دفع مقدم'];
export const GUARANTEE_LABELS = {
  'خطاب ضمان بنكي': 'خطاب ضمان بنكي (LG)',
  'تأمين نقدي': 'تأمين نقدي (أمانات)',
  'تعهد مقبول': 'تعهد مقبول'
};
export const CUSTOMS_OFFICES = ['جمرك السخنة', 'جمرك الإسكندرية', 'جمرك الدخيلة', 'جمرك بورسعيد', 'جمرك دمياط', 'جمرك الأدبية', 'جمرك مطار القاهرة', 'جمرك برج العرب'];
export const TEMP_MONTHS = 12;
export const DEADLINE_WARN_DAYS = 60;
export const DEADLINE_CRITICAL_DAYS = 30;

/* ----------------------------- العهد والتكاليف --------------------------- */

export const CUSTODY_STATUS = ['مفتوحة', 'معلقة', 'تمت التسوية'];
export const COST_FIELDS = [
  { key: 'duty', label: 'الضريبة الجمركية', short: 'جمارك' },
  { key: 'vat', label: 'القيمة المضافة', short: 'ق.مضافة' },
  { key: 'wht', label: 'أ.ت.ص', short: 'أ.ت.ص' },
  { key: 'ag', label: 'مصاريف توكيل', short: 'توكيل' },
  { key: 'tr', label: 'نقل داخلي', short: 'نقل' },
  { key: 'br', label: 'أتعاب تخليص', short: 'تخليص' },
  { key: 'pen', label: 'غرامات وأرضيات', short: 'غرامات' }
];

/* ------------------------------ دعم الصادرات ----------------------------- */

export const SUBSIDY_STATUS = ['تجهيز مستندات', 'تم التقديم', 'ملاحظات واستيفاءات', 'معتمد للصرف', 'تم الصرف جزئياً', 'تم الصرف بالكامل'];
export const SHIPPING_TYPES = ['صادر نهائي', 'سماح مؤقت', 'دروباك'];
export const COLLECTION_METHODS = ['شيك بنكي', 'تحويل بنكي مباشر', 'إيداع نقدي بالخزينة/البنك'];
export const SUBSIDY_CURRENCIES = ['USD', 'EUR', 'GBP', 'SAR'];

/* -------------------------------- الأيام --------------------------------- */

export const ALERT_DAYS = { freePeriod: 7, tempDue: 30 };

/* ------------------------------ أشكال السجلات ---------------------------- */

export function blankShipment() {
  return {
    id: '', code: '', type: SHIPMENT_TYPES[0], party: '', acid: '', bl: '', inco: 'FOB',
    port: '', eta: '', free: '', status: SHIPMENT_STATUS[0], broker: '', goods: '',
    invoiceValue: 0, currency: 'USD', declaration: '', releaseDate: '', docs: {},
    notes: '', inboundId: '', createdAt: '', updatedAt: ''
  };
}

export function blankInbound() {
  return {
    id: '', serialNo: '', certNo: '', year: '', releaseType: '', releaseDate: '', factoryArrival: '',
    supplierName: '', invoiceNo: '', invoiceDate: '', incoterm: '', paymentMethod: '', materialName: '', productType: '', itemName: '',
    brokerOffice: '', brokerDocsDate: '', bankDocsDate: '',
    invoiceValueForeign: 0, currency: 'USD', exchangeRate: 0, invoiceValueEGP: 0, fxReference: null,
    hsId: '', hsCode: '', dutyRate: 0, vatRate: 0, devRate: 0, atpRate: 1, otherFees: 0, flatFees: 0, amanah: 0, amanahManual: false,
    exemptFees: 0, inspectFee: 0, m82Fee: 0, authFees: 0, additionalFees: 0,
    docDeclaredValue: 0, docInvoiceValueForeign: 0, docDischargeForeign: 0, docRate: 0, docFinalValue: 0, docDuty: 0, docVat: 0, docDump: 0, docAtp: 0, docExempt: 0, docOther: 0, docInspect: 0, docM82: 0, docAuth: 0, docItemsTotal: 0, docTotal: 0, docCash: 0, docAmanah: 0,
    docContractRef: '', docTariffDate: '', docPayDate: '', docVouchers: '', docPaymentMethodText: '',
    docItemQtyKg: 0, docItemWeightKg: 0, docItemOrigin: '', docItemAgreement: '', docItemUsage: '', docItemDesc: '',
    dumpRate: 0, dumpPerTon: 0,
    dischargeCostForeign: 0, dischargeCurrency: 'USD', dischargeRate: 0, dischargeCostEGP: 0,
    dutyAmount: 0, vatAmount: 0, devAmount: 0, atpAmount: 0, dumpAmount: 0, feesTotal: 0,
    dutyManual: false, vatManual: false, atpManual: false,
    qty: 0, unitPrice: 0, unit: 'طن', customsOffice: '', guaranteeType: GUARANTEE_TYPES[0],
    bankName: '', guaranteeDate: '', guaranteeExpiry: '', guaranteeNo: '', taxValue: 0,
    controlSubDate: '', controlLetterNo: '', usagePct: 0, wastePct: 0, items: [],
    durationMonths: TEMP_MONTHS, shipmentId: '', bl: '', acid: '', notes: '',
    createdAt: '', updatedAt: ''
  };
}

export function blankBom() {
  return {
    id: '', prodCode: '', prodName: '', productType: '', materialName: '', unit: 'طن',
    netQty: 0, wastePct: 0, totalQtyPerUnit: 0, consumptionPct: null,
    createdAt: '', updatedAt: ''
  };
}

export function blankOutbound() {
  return {
    id: '', certNo: '', year: '', exportDate: '', customer: '', items: [], allocations: [],
    createdAt: '', updatedAt: ''
  };
}

export function blankCost() {
  return {
    id: '', sh: '', date: '', val: 0, cur: 'USD', fx: 1,
    duty: 0, vat: 0, wht: 0, ag: 0, tr: 0, br: 0, pen: 0,
    st: CUSTODY_STATUS[0], notes: '', createdAt: '', updatedAt: ''
  };
}

/** مكاتب التخليص: بيانات المكتب وحركات حسابه. */
export const OFFICE_ENTRY_TYPES = ['claim', 'payment'];
export const OFFICE_ENTRY_LABELS = { claim: 'مستحق للمكتب', payment: 'مدفوع للمكتب' };

export function blankOffice() {
  return {
    id: '', name: '', contact: '', phone: '', phone2: '', email: '', address: '',
    taxNo: '', bank: '', notes: '', createdAt: '', updatedAt: ''
  };
}

export function blankOfficeEntry() {
  return {
    id: '', officeId: '', date: '', type: OFFICE_ENTRY_TYPES[0], amount: 0,
    shipmentCode: '', ref: '', notes: '', createdAt: '', updatedAt: ''
  };
}

export function blankHS() {
  return {
    id: '', code: '', desc: '', num: '', duty: '', vat: 14, agr: '', reg: '', notes: '',
    agreements: [], dumpRate: '', dumpPerTon: '', dumpNote: '',
    createdAt: '', updatedAt: ''
  };
}

export function blankSubsidyCert() {
  return {
    id: '', fileNo: '', certYear: '', certNo: '', certDate: '', deadlineDate: '',
    totInvForeign: 0, totNetTon: 0, invNo: '', invDate: '', orderNo: '', clientName: '',
    destCountry: '', invQtyForeign: 0, invValForeign: 0, currency: 'USD', exchangeRate: 0,
    totInvEGP: 0, shippingType: SHIPPING_TYPES[0], customOffice: '', shippingPort: '',
    blNo: '', blDate: '', shippingLine: '', blNetTon: 0, diffTon: 0, inwardNo: '', inwardDate: '',
    councilFormNo: '', status: SUBSIDY_STATUS[0], docs: [], items: [],
    createdAt: '', updatedAt: ''
  };
}

export function blankClient() {
  return { id: '', name: '', country: '', notes: '', createdAt: '', updatedAt: '' };
}

export function blankSubsidyItem() {
  return { id: '', year: '', code: '', name: '', localPercent: 0, supportPercent: 0, createdAt: '', updatedAt: '' };
}

export function blankCollection() {
  return {
    id: '', certNo: '', certDate: '', method: COLLECTION_METHODS[0], chequeNo: '', bankName: '',
    date: '', amount: 0, whtTax: 0, stampDuty: 0, taxDebt: 0, finExpense: 0, netAmount: 0,
    notes: '', createdAt: '', updatedAt: ''
  };
}

export function blankTransfer() {
  return {
    id: '', invoiceNos: [], invoiceAllocations: [], certNos: [], clientName: '', councilFormNo: '',
    amount: 0, currency: 'USD', bankName: '', transferDate: '', receivedDate: '', notes: '',
    docs: [], createdAt: '', updatedAt: ''
  };
}

export const COLLECTIONS = {
  shipments: { label: 'الشحنات', blank: blankShipment },
  inbounds: { label: 'شهادات الوارد', blank: blankInbound },
  boms: { label: 'معادلات التصنيع', blank: blankBom },
  outbounds: { label: 'شهادات الصادر', blank: blankOutbound },
  costs: { label: 'العهد والتكاليف', blank: blankCost },
  hs: { label: 'البنود الجمركية', blank: blankHS },
  offices: { label: 'مكاتب التخليص', blank: blankOffice },
  officeEntries: { label: 'حركات مكاتب التخليص', blank: blankOfficeEntry },
  subsidyCerts: { label: 'الشهادات الجمركية', blank: blankSubsidyCert },
  subsidyClients: { label: 'العملاء', blank: blankClient },
  subsidyItems: { label: 'الأصناف ونسب الدعم', blank: blankSubsidyItem },
  collections: { label: 'التحصيلات', blank: blankCollection },
  transfers: { label: 'تحويلات العملاء', blank: blankTransfer }
};
