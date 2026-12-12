/**
 * التقارير: بناء موحد للتقارير مع طباعة / PDF وتصدير Excel.
 */
import {
  inboundStats, costTotals, fmtDate, fmtNum, fmtQty, fmtEGP, fmtDays, parseNum,
  certSupportTotal, collectedNetForCert, overview, addMonthsISO, collectionBreakdown, daysUntil
} from '../calc.js';
import { GUARANTEE_LABELS } from '../schema.js';
import { icon, esc, printHTML, exportXLSX, toast } from '../ui.js';

const REPORTS = [
  { id: 'certs_single_line', label: 'تقرير سجل الشهادات الجمركية الإجمالي' },
  { id: 'certs_single_line_no_support', label: 'تقرير سجل الشهادات الجمركية الإجمالي بدون القيمة المستحقة' },
  { id: 'status_financial', label: 'تقرير موقف التجهيز والتقديم (مع استحقاق 3 شهور ومتحصلات الاسترداد)' },
  { id: 'master_summary', label: 'التقرير المجمع الشامل (مع إمكانية تحديد سنة محددة)' },
  { id: 'yearly_comparison', label: 'مقارنة سنوية سريعة بين السنوات المالية' },
  { id: 'comprehensive', label: 'التقرير الشامل لدعم الصادرات' },
  { id: 'reconciliation', label: 'كشف المطابقة والرقابة المالية' },
  { id: 'master', label: 'التقرير الشامل الموحد (كل الملف)' },
  { id: 'shipments', label: 'تقرير سجل الشحنات' },
  { id: 'inbounds', label: 'تقرير الوارد والضمانات والمهل' },
  { id: 'settlement', label: 'تقرير التسوية (FIFO)' },
  { id: 'boms', label: 'تقرير معادلات التصنيع والهالك' }
];

const state = { type: 'master', year: '' };

function yearOf(dateStr) {
  return dateStr ? String(dateStr).slice(0, 4) : '';
}

/** تنسيق مطابق لصفحته القديمة: أرقام بثلاث خانات عشرية كحد أقصى، ونسب بدون أصفار زائدة. */
function hisMoney(n) {
  return (Number(n) || 0).toLocaleString('en-US', { maximumFractionDigits: 3 });
}
function hisPct(n) {
  return `${Number((Number(n) || 0).toFixed(2))}%`;
}

export function buildReport(type, data, opts = {}) {
  if (type === 'master_summary') type = 'master';
  const year = opts.year || '';
  const base = {
    org: opts.org || '',
    dept: opts.dept || '',
    year: year || 'كل السنوات',
    date: fmtDate(new Date().toISOString().slice(0, 10))
  };

  if (type === 'shipments') {
    const rows = (data.shipments || []).filter((s) => !year || yearOf(s.eta) === year || yearOf(s.free) === year);
    return {
      ...base,
      title: 'تقرير سجل الشحنات',
      headers: ['رقم الشحنة', 'نوع العملية', 'المورد / العميل', 'ACID', 'البوليصة', 'شرط التسليم', 'الميناء', 'الوصول', 'نهاية فترة السماح', 'الحالة', 'المخلص'],
      rows: rows.map((s) => [s.code, s.type, s.party, s.acid, s.bl, s.inco, s.port, fmtDate(s.eta), fmtDate(s.free), s.status, s.broker]),
      totals: [['إجمالي الشحنات', String(rows.length)]]
    };
  }

  if (type === 'inbounds') {
    const rows = (data.inbounds || []).filter((i) => !year || String(i.year) === year);
    const stats = rows.map((i) => inboundStats(data, i.id));
    return {
      ...base,
      title: 'تقرير الوارد والضمانات والمهل',
      headers: ['رقم الافراج', 'تاريخ الافراج', 'المورد', 'الخامة', 'الكمية (طن)', 'نوع الضمان', 'قيمة الضمان', 'الضمان المعلق', 'المتبقي (طن)', 'نهاية المهلة', 'أيام متبقية'],
      rows: rows.map((i, idx) => {
        const s = stats[idx] || {};
        return [i.certNo, fmtDate(i.releaseDate), i.supplierName, i.materialName, fmtQty(i.qty),
          GUARANTEE_LABELS[i.guaranteeType] || i.guaranteeType, fmtNum(i.taxValue),
          fmtNum(s.remainingTax), fmtQty(s.remainingQty), fmtDate(s.settlementDue), fmtDays(s.guaranteeDays)];
      }),
      totals: [['الإجماليات', '', '', '',
        fmtQty(rows.reduce((a, i) => a + parseNum(i.qty), 0)), '',
        fmtNum(rows.reduce((a, i) => a + parseNum(i.taxValue), 0)),
        fmtNum(stats.reduce((a, s) => a + parseNum(s && s.remainingTax), 0)),
        fmtQty(stats.reduce((a, s) => a + parseNum(s && s.remainingQty), 0)), '', '']]
    };
  }

  if (type === 'settlement') {
    const rows = [];
    (data.outbounds || []).filter((o) => !year || String(o.year) === year).forEach((o) => {
      (o.allocations || []).forEach((a) => {
        rows.push({
          cells: [o.certNo, fmtDate(o.exportDate), o.customer, a.itemProdName || a.itemProdCode,
            fmtQty(a.itemExportQty), a.inboundCertNo, fmtDate(a.inboundReleaseDate), fmtQty(a.netUsed),
            fmtQty(a.wasteUsed), fmtQty(a.totalUsed), fmtNum(a.taxRefunded)],
          used: parseNum(a.totalUsed),
          refund: parseNum(a.taxRefunded)
        });
      });
    });
    return {
      ...base,
      title: 'تقرير التسوية الآلية (FIFO)',
      headers: ['رقم الصادر', 'تاريخ التصدير', 'العميل', 'الصنف', 'الكمية المصدرة', 'شهادة الوارد', 'تاريخ الإفراج', 'استهلاك صافي', 'هالك', 'إجمالي مخصوم', 'الضمان المسترد'],
      rows: rows.map((r) => r.cells),
      totals: [['الإجماليات', '', '', '', '', '', '', '', '',
        fmtQty(rows.reduce((a, r) => a + r.used, 0)),
        fmtNum(rows.reduce((a, r) => a + r.refund, 0))]]
    };
  }

  if (type === 'boms') {
    const rows = (data.boms || []).map((b) => [b.prodCode, b.prodName, b.productType, b.materialName,
      b.consumptionPct ? fmtNum(b.consumptionPct) : '', fmtNum(b.wastePct),
      fmtQty(b.consumptionPct ? (Number(b.consumptionPct) / 100) * (1 + Number(b.wastePct) / 100) : b.totalQtyPerUnit)]);
    return {
      ...base,
      title: 'تقرير معادلات التصنيع والهالك (BOM)',
      headers: ['كود المنتج', 'اسم المنتج التام', 'نوع المنتج', 'الخامة المستوردة', 'نسبة الاستهلاك %', 'نسبة الهالك %', 'إجمالي الاستهلاك / طن'],
      rows,
      totals: [['عدد المعادلات', String(rows.length)]]
    };
  }

  if (type === 'subsidy') {
    const rows = (data.subsidyCerts || []).filter((c) => !year || String(c.certYear) === year);
    return {
      ...base,
      title: 'تقرير سجل الشهادات الجمركية ودعم الصادرات',
      headers: ['رقم التسلسل', 'رقم الشهادة', 'التاريخ', 'العميل', 'بلد التصدير', 'القيمة (ج.م)', 'الكمية (طن)', 'الدعم المستحق', 'المحصل', 'المتبقي', 'نهاية المهلة', 'الحالة'],
      rows: rows.map((c) => {
        const collected = collectedNetForCert(data.collections, c.certNo);
        const support = certSupportTotal(c);
        return [c.fileNo, c.certNo, fmtDate(c.certDate), c.clientName, c.destCountry, fmtNum(c.totInvEGP),
          fmtQty(c.totNetTon), fmtNum(support), fmtNum(collected), fmtNum(Math.max(0, support - collected)),
          fmtDate(c.deadlineDate), c.status];
      }),
      totals: [['الإجماليات', '', '', '', '',
        fmtNum(rows.reduce((a, c) => a + parseNum(c.totInvEGP), 0)),
        fmtQty(rows.reduce((a, c) => a + parseNum(c.totNetTon), 0)),
        fmtNum(rows.reduce((a, c) => a + certSupportTotal(c), 0)),
        fmtNum(rows.reduce((a, c) => a + collectedNetForCert(data.collections, c.certNo), 0)), '', '', '']]
    };
  }

  if (type === 'cert_register') {
    const rows = (data.subsidyCerts || []).filter((c) => !year || String(c.certYear) === year);
    return {
      ...base,
      title: 'سجل الشهادات الجمركية الإجمالي',
      headers: ['رقم التسلسل', 'رقم الشهادة', 'التاريخ', 'نهاية المهلة', 'العميل', 'بلد التصدير', 'رقم الفاتورة', 'رقم الطلبية', 'العملة', 'سعر الصرف', 'القيمة (ج.م)', 'الكمية (طن)', 'نظام الشحن', 'البوليصة', 'رقم الملف الوارد', 'استمارة المجلس', 'الحالة'],
      rows: rows.map((c) => [c.fileNo, c.certNo, fmtDate(c.certDate), fmtDate(c.deadlineDate), c.clientName, c.destCountry,
        c.invNo, c.orderNo, c.currency, fmtNum(c.exchangeRate), fmtNum(c.totInvEGP), fmtQty(c.totNetTon),
        c.shippingType, c.blNo, c.inwardNo, c.councilFormNo, c.status]),
      totals: [['الإجماليات', '', '', '', '', '', '', '', '', '', fmtNum(rows.reduce((a, c) => a + parseNum(c.totInvEGP), 0)),
        fmtQty(rows.reduce((a, c) => a + parseNum(c.totNetTon), 0)), '', '', '', '', '']]
    };
  }

  if (type === 'status_position') {
    const rows = (data.subsidyCerts || []).filter((c) => !year || String(c.certYear) === year);
    const statuses = [...new Set(rows.map((c) => c.status || 'غير محدد'))];
    return {
      ...base,
      title: 'موقف التجهيز والتقديم والتحصيل',
      headers: ['حالة الملف', 'عدد الشهادات', 'إجمالي القيمة (ج.م)', 'الدعم المستحق', 'المحصل', 'نسبة التحصيل %'],
      rows: statuses.map((st) => {
        const list = rows.filter((c) => (c.status || 'غير محدد') === st);
        const support = list.reduce((a, c) => a + certSupportTotal(c), 0);
        const collected = list.reduce((a, c) => a + collectedNetForCert(data.collections, c.certNo), 0);
        return [st, String(list.length), fmtNum(list.reduce((a, c) => a + parseNum(c.totInvEGP), 0)),
          fmtNum(support), fmtNum(collected), support > 0 ? `${Math.round((collected / support) * 100)}%` : '—'];
      }),
      totals: [['الإجمالي', String(rows.length), fmtNum(rows.reduce((a, c) => a + parseNum(c.totInvEGP), 0)),
        fmtNum(rows.reduce((a, c) => a + certSupportTotal(c), 0)),
        fmtNum(rows.reduce((a, c) => a + collectedNetForCert(data.collections, c.certNo), 0)), '']]
    };
  }

  if (type === 'year_compare') {
    const years = [...new Set((data.subsidyCerts || []).map((c) => String(c.certYear || '')))]
      .filter(Boolean).sort();
    return {
      ...base,
      title: 'مقارنة سنوية بين السنوات المالية',
      headers: ['السنة المالية', 'عدد الشهادات', 'القيمة (ج.م)', 'الكمية (طن)', 'الدعم المستحق', 'المحصل', 'نسبة التحصيل %'],
      rows: years.map((y) => {
        const list = (data.subsidyCerts || []).filter((c) => String(c.certYear) === y);
        const support = list.reduce((a, c) => a + certSupportTotal(c), 0);
        const collected = list.reduce((a, c) => a + collectedNetForCert(data.collections, c.certNo), 0);
        return [y, String(list.length), fmtNum(list.reduce((a, c) => a + parseNum(c.totInvEGP), 0)),
          fmtQty(list.reduce((a, c) => a + parseNum(c.totNetTon), 0)), fmtNum(support), fmtNum(collected),
          support > 0 ? `${Math.round((collected / support) * 100)}%` : '—'];
      }),
      totals: []
    };
  }

  if (type === 'reconciliation') {
    const rows = (data.subsidyCerts || []).filter((c) => !year || String(c.certYear) === year);
    return {
      ...base,
      title: 'كشف المطابقة والرقابة المالية',
      headers: ['رقم الشهادة', 'التاريخ', 'العميل', 'الدعم المستحق', 'المحصل', 'الفرق', 'حالة المطابقة', 'حالة الملف'],
      rows: rows.map((c) => {
        const support = certSupportTotal(c);
        const collected = collectedNetForCert(data.collections, c.certNo);
        const diff = Math.round((support - collected) * 100) / 100;
        return [c.certNo, fmtDate(c.certDate), c.clientName, fmtNum(support), fmtNum(collected), fmtNum(diff),
          Math.abs(diff) < 1 ? 'مطابق' : diff > 0 ? 'غير محصل بالكامل' : 'محصل بزيادة', c.status];
      }),
      totals: [['الإجماليات', '', '', fmtNum(rows.reduce((a, c) => a + certSupportTotal(c), 0)),
        fmtNum(rows.reduce((a, c) => a + collectedNetForCert(data.collections, c.certNo), 0)), '', '', '']]
    };
  }

  if (type === 'certs_single_line' || type === 'certs_single_line_no_support') {
    // مطابق لتقرير صفحته القديمة: نفس الأعمدة ونفس ترتيبها، والفرق بين النسختين
    // هو ثلاث خانات فقط (المكون المحلي ونسبة الدعم والدعم المستحق).
    const withRates = type === 'certs_single_line';
    const all = data.subsidyCerts || [];
    const rows = all.filter((c) => !year || String(c.certYear) === year);

    const blStats = (cert) => {
      const bl = String(cert.blNo || '').trim().toLowerCase();
      const group = bl ? all.filter((c) => String(c.blNo || '').trim().toLowerCase() === bl) : [cert];
      const totalCertsTon = group.reduce((sum, c) => sum + parseNum(c.totNetTon), 0);
      const maxBlTon = group.reduce((max, c) => Math.max(max, parseNum(c.blNetTon)), 0);
      const blTotalTon = maxBlTon > 0 ? maxBlTon : parseNum(cert.blNetTon);
      return { blTotalTon, totalCertsTon, diffTon: Math.round((blTotalTon - totalCertsTon) * 1000) / 1000 };
    };

    const headers = ['رقم التسلسل', 'سنة الشهادة', 'رقم الشهادة', 'تاريخ الشهادة', 'نهاية المهلة',
      'قيمة الشهادة بالعملة', 'كمية الشهادة طن', 'رقم الفاتورة', 'تاريخ الفاتورة', 'رقم الطلبية',
      'اسم العميل', 'بلد التصدير', 'كمية الفاتورة طن', 'قيمة الفاتورة بالعملة', 'نوع العملة',
      'سعر الصرف للعملة', 'قيمة الفاتورة مصري', 'نظام الشحن', 'الجمرك', 'ميناء الشحن',
      'رقم بوليصة الشحن', 'تاريخ البوليصة', 'الخط الملاحي', 'كمية البوليصة',
      'إجمالي كمية الشهادات المشتركة', 'فرق الكمية الفعلي', 'كمية الصنف طن', 'قيمة الصنف عملة',
      'قيمة الصنف مصري', 'رقم الوارد', 'تاريخ الوارد'];
    if (withRates) headers.push('مكون محلي', 'نسبة الدعم', 'الدعم المستحق');
    headers.push('الحالة', 'المستندات');

    const body = rows.map((c) => {
      const items = c.items || [];
      const exRate = parseNum(c.exchangeRate);
      const egpOf = (i) => parseNum(i.totalEGP) || parseNum(i.totalForeign) * exRate;
      const invValEgp = parseNum(c.totInvEGP) || parseNum(c.totInvForeign) * exRate;
      const itemsEgpSum = items.reduce((a, i) => a + egpOf(i), 0);
      const supportSum = certSupportTotal(c);
      const weightedLocal = itemsEgpSum > 0
        ? items.reduce((a, i) => a + parseNum(i.localPercent) * egpOf(i), 0) / itemsEgpSum
        : (items.length ? parseNum(items[0].localPercent) : 0);
      const weightedSupport = itemsEgpSum > 0
        ? (supportSum / itemsEgpSum) * 100
        : (items.length ? parseNum(items[0].supportPercent) : 0);
      const bl = blStats(c);
      const row = [c.fileNo, c.certYear, c.certNo, fmtDate(c.certDate), fmtDate(c.deadlineDate),
        hisMoney(c.totInvForeign), fmtQty(c.totNetTon), c.invNo, fmtDate(c.invDate), c.orderNo,
        c.clientName, c.destCountry, fmtQty(c.invQtyForeign), hisMoney(c.invValForeign), c.currency,
        hisMoney(exRate), hisMoney(invValEgp), c.shippingType, c.customOffice, c.shippingPort,
        c.blNo, fmtDate(c.blDate), c.shippingLine, fmtQty(bl.blTotalTon), fmtQty(bl.totalCertsTon), fmtQty(bl.diffTon),
        fmtQty(items.reduce((a, i) => a + parseNum(i.netTon), 0)),
        hisMoney(items.reduce((a, i) => a + parseNum(i.totalForeign), 0)),
        hisMoney(itemsEgpSum), c.inwardNo, fmtDate(c.inwardDate)];
      if (withRates) row.push(hisPct(weightedLocal), hisPct(weightedSupport), hisMoney(supportSum));
      row.push(c.status, (c.docs || []).map((d) => d.name || d.url || '').filter(Boolean).join(' | ') || 'لا يوجد');
      return row;
    });

    const totalsRow = (() => {
      const t = new Array(headers.length).fill('');
      const sum = (fn) => rows.reduce((a, c) => a + fn(c), 0);
      const itemsOf = (c) => c.items || [];
      t[0] = 'الإجمالي العام:';
      t[3] = `${rows.length} شهادة`;
      t[6] = fmtQty(sum((c) => parseNum(c.totNetTon)));
      t[12] = fmtQty(sum((c) => parseNum(c.invQtyForeign)));
      t[16] = hisMoney(sum((c) => parseNum(c.totInvEGP) || parseNum(c.totInvForeign) * parseNum(c.exchangeRate)));
      t[23] = fmtQty(sum((c) => blStats(c).blTotalTon));
      t[24] = fmtQty(sum((c) => blStats(c).totalCertsTon));
      t[25] = fmtQty(sum((c) => blStats(c).diffTon));
      t[26] = fmtQty(sum((c) => itemsOf(c).reduce((a, i) => a + parseNum(i.netTon), 0)));
      t[28] = hisMoney(sum((c) => itemsOf(c).reduce((a, i) => a + (parseNum(i.totalEGP) || parseNum(i.totalForeign) * parseNum(c.exchangeRate)), 0)));
      if (withRates) t[31] = hisMoney(sum((c) => certSupportTotal(c)));
      return t;
    })();

    return {
      ...base,
      title: withRates ? 'تقرير سجل الشهادات الجمركية الإجمالي' : 'تقرير سجل الشهادات الجمركية الإجمالي بدون القيمة المستحقة',
      headers,
      rows: body,
      totals: [totalsRow]
    };
  }

  if (type === 'status_financial') {
    const rows = (data.subsidyCerts || []).filter((c) => !year || String(c.certYear) === year);
    const prep = rows.filter((c) => ['تجهيز مستندات', 'ملاحظات واستيفاءات'].includes(c.status));
    const submitted = rows.filter((c) => !['تجهيز مستندات', 'ملاحظات واستيفاءات'].includes(c.status));
    const sum = (list, fn) => list.reduce((a, c) => a + fn(c), 0);
    return {
      ...base,
      title: 'تقرير موقف التجهيز والتقديم وتواريخ الاستحقاق ومتحصلات الاسترداد',
      summary: [
        ['شهادات تحت التجهيز — العدد', String(prep.length)],
        ['شهادات تحت التجهيز — إجمالي القيمة', fmtNum(sum(prep, (c) => parseNum(c.totInvForeign)))],
        ['شهادات تحت التجهيز — الدعم المستحق', fmtEGP(sum(prep, (c) => certSupportTotal(c)))],
        ['شهادات تم تقديمها — العدد', String(submitted.length)],
        ['شهادات تم تقديمها — إجمالي القيمة', fmtNum(sum(submitted, (c) => parseNum(c.totInvForeign)))],
        ['شهادات تم تقديمها — الدعم المستحق', fmtEGP(sum(submitted, (c) => certSupportTotal(c)))],
        ['متحصلات الاسترداد (صافي المحصل)', fmtEGP(sum(rows, (c) => collectedNetForCert(data.collections, c.certNo)))]
      ],
      headers: ['رقم الشهادة / التاريخ', 'رقم الوارد / التاريخ', 'رقم الفاتورة / التاريخ', 'كمية الفاتورة (طن)',
        'قيمة الشهادة (عملة)', 'إجمالي الأصناف (عملة)', 'إجمالي الأصناف (ج.م)', 'استحقاق الوارد (+3 شهور)',
        'الدعم المستحق', 'متحصلات الاسترداد (صافي المحصل)', 'الحالة'],
      rows: submitted.map((c) => {
        const items = c.items || [];
        return [`${c.certNo || ''} / ${fmtDate(c.certDate)}`, `${c.inwardNo || '-'} / ${fmtDate(c.inwardDate)}`,
          `${c.invNo || ''} / ${fmtDate(c.invDate)}`, fmtQty(c.invQtyForeign || c.totNetTon),
          `${fmtNum(c.totInvForeign)} ${c.currency || ''}`,
          fmtNum(items.reduce((a, i) => a + parseNum(i.totalForeign), 0)),
          fmtNum(items.reduce((a, i) => a + parseNum(i.totalEGP), 0)),
          fmtDate(c.inwardDate ? addMonthsISO(c.inwardDate, 3) : ''),
          fmtEGP(certSupportTotal(c)), fmtEGP(collectedNetForCert(data.collections, c.certNo)), c.status || ''];
      }),
      totals: [['الإجماليات', '', '', '', '', '', '', '', fmtEGP(sum(submitted, (c) => certSupportTotal(c))),
        fmtEGP(sum(submitted, (c) => collectedNetForCert(data.collections, c.certNo))), '']]
    };
  }

  if (type === 'yearly_comparison') {
    const map = new Map();
    (data.subsidyCerts || []).filter((c) => !year || String(c.certYear) === year).forEach((c) => {
      const y = String(c.certYear || 'غير محدد');
      if (!map.has(y)) map.set(y, { count: 0, value: 0, support: 0, collected: 0, tons: 0 });
      const e = map.get(y);
      e.count += 1;
      e.value += parseNum(c.totInvEGP);
      e.tons += parseNum(c.totNetTon);
      e.support += certSupportTotal(c);
      e.collected += collectedNetForCert(data.collections, c.certNo);
    });
    const years = [...map.keys()].sort().reverse();
    return {
      ...base,
      title: 'مقارنة سنوية سريعة بين السنوات المالية',
      headers: ['السنة المالية', 'عدد الشهادات', 'إجمالي قيمة الصادرات (ج.م)', 'الكمية (طن)', 'الدعم المستحق (ج.م)', 'صافي المحصل (ج.م)', 'نسبة التحصيل'],
      rows: years.map((y) => {
        const e = map.get(y);
        return [y, String(e.count), fmtNum(e.value), fmtQty(e.tons), fmtNum(e.support), fmtNum(e.collected),
          e.support > 0 ? `${((e.collected / e.support) * 100).toFixed(1)}%` : '0.0%'];
      }),
      totals: []
    };
  }

  if (type === 'comprehensive') {
    // التقرير الشامل لدعم الصادرات — بنفس شكل صفحته القديمة: بطاقات أرقام،
    // ملخص التحصيلات، الرقابة الزمنية، ثم جدولا الحالة والعملاء.
    const certs = (data.subsidyCerts || []).filter((c) => !year || String(c.certYear) === year);
    const cols = (data.collections || []).filter((c) => !year || String(c.date || '').slice(0, 4) === year);
    const egpOf = (c) => parseNum(c.totInvEGP) || parseNum(c.totInvForeign) * parseNum(c.exchangeRate);

    const totalCertsVal = certs.reduce((a, c) => a + egpOf(c), 0);
    const totalSupport = certs.reduce((a, c) => a + certSupportTotal(c), 0);
    const totalTon = certs.reduce((a, c) => a + parseNum(c.totNetTon), 0);

    const colSummary = cols.reduce((acc, col) => {
      const b = collectionBreakdown(col);
      acc.gross += b.amount;
      acc.wht += parseNum(col.whtTax);
      acc.stamp += parseNum(col.stampDuty);
      acc.debt += parseNum(col.taxDebt);
      acc.fin += parseNum(col.finExpense);
      acc.deductions += b.deductions;
      acc.net += b.netAmount;
      return acc;
    }, { gross: 0, wht: 0, stamp: 0, debt: 0, fin: 0, deductions: 0, net: 0 });

    const pendingAmount = Math.max(0, totalSupport - colSummary.net);
    const collectionRate = totalSupport > 0 ? ((colSummary.net / totalSupport) * 100).toFixed(1) : '0.0';
    const supportToExportRate = totalCertsVal > 0 ? ((totalSupport / totalCertsVal) * 100).toFixed(2) : '0.00';

    const statuses = ['تجهيز مستندات', 'تم التقديم', 'ملاحظات واستيفاءات', 'معتمد للصرف', 'تم الصرف جزئياً', 'تم الصرف بالكامل'];
    const statusRows = statuses.map((st) => {
      const list = certs.filter((c) => (c.status || 'تجهيز مستندات') === st);
      return [
        st,
        String(list.length),
        `${certs.length > 0 ? ((list.length / certs.length) * 100).toFixed(1) : '0.0'}%`,
        `${hisMoney(list.reduce((a, c) => a + egpOf(c), 0))} ج.م`,
        `${hisMoney(list.reduce((a, c) => a + certSupportTotal(c), 0))} ج.م`
      ];
    });

    let expiredCount = 0;
    let warningCount = 0;
    certs.forEach((c) => {
      const d = daysUntil(c.deadlineDate);
      if (d === null) return;
      if (d < 0) expiredCount += 1;
      else if (d <= 30) warningCount += 1;
    });

    const clientMap = new Map();
    certs.forEach((c) => {
      const key = c.clientName || 'غير محدد';
      if (!clientMap.has(key)) clientMap.set(key, { name: key, country: c.destCountry || '-', certs: 0, val: 0, sup: 0 });
      const e = clientMap.get(key);
      e.certs += 1;
      e.val += egpOf(c);
      e.sup += certSupportTotal(c);
    });
    const topClients = [...clientMap.values()].sort((a, b) => b.val - a.val).slice(0, 5)
      .map((cl) => [cl.name, cl.country, String(cl.certs), `${hisMoney(cl.val)} ج.م`, `${hisMoney(cl.sup)} ج.م`]);

    const card = (label, value, color) => `<div style="flex:1 1 150px;border:1px solid #d9e2ec;border-radius:8px;padding:8px 10px;background:#fbfcfe">
        <div style="font-size:9px;color:#5b6b7c;margin-bottom:3px">${esc(label)}</div>
        <div style="font-size:14px;font-weight:700;color:${color}">${esc(value)}</div>
      </div>`;

    const tableOf = (title, headers, rows, numFrom = 1) => `
      <h4 style="font-size:12px;font-weight:700;margin:14px 0 6px">${esc(title)}</h4>
      <table class="data">
        <thead><tr>${headers.map((h, i) => `<th class="${i >= numFrom ? 'num' : ''}">${esc(h)}</th>`).join('')}</tr></thead>
        <tbody>${rows.length
          ? rows.map((r) => `<tr>${r.map((c, i) => `<td class="${i >= numFrom ? 'num' : ''}">${esc(c)}</td>`).join('')}</tr>`).join('')
          : `<tr><td colspan="${headers.length}" style="text-align:center">لا توجد بيانات</td></tr>`}</tbody>
      </table>`;

    const body = `
      <div style="border-bottom:2px solid #12395c;padding-bottom:10px;margin-bottom:14px;display:flex;justify-content:space-between;align-items:flex-end;gap:12px;flex-wrap:wrap">
        <div>
          <h3 style="font-size:17px;font-weight:700;color:#12395c;margin-bottom:3px">التقرير الشامل لدعم الصادرات${year ? ` — سنة ${esc(year)}` : ' — كل السنوات'}</h3>
          <p style="font-size:11px;color:#475569">${esc(base.org)} — ${esc(base.dept)}</p>
        </div>
        <div style="font-size:11px;color:#334155;text-align:start">
          <div>تاريخ إصدار التقرير: <b>${esc(base.date)}</b></div>
          <div>إجمالي الكميات المصدرة: <b>${fmtQty(totalTon)} طن</b></div>
        </div>
      </div>

      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px">
        ${card('عدد الشهادات الجمركية', String(certs.length), '#12395c')}
        ${card('إجمالي قيمة الشهادات (الفواتير)', `${hisMoney(totalCertsVal)} ج.م`, '#0284c7')}
        ${card('الدعم المستحق', `${hisMoney(totalSupport)} ج.م`, '#15803d')}
        ${card('صافي المتحصلات والإيداعات الفعلية', `${hisMoney(colSummary.net)} ج.م`, '#2563eb')}
        ${card('الرصيد المالي المعلق', `${hisMoney(pendingAmount)} ج.م`, '#b45309')}
        ${card('نسبة التحصيل / الدعم للصادرات', `${collectionRate}% (${supportToExportRate}%)`, '#12395c')}
      </div>

      <div style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:14px">
        <div style="flex:1 1 260px;border:1px solid #d9e2ec;border-radius:8px;padding:9px 11px;background:#f8fafc;font-size:10px">
          <div style="font-weight:700;color:#12395c;margin-bottom:6px">ملخص المتحصلات والخصومات المالية</div>
          <div>إجمالي القيمة المحصلة قبل الخصم: <b>${hisMoney(colSummary.gross)} ج.م</b></div>
          <div style="color:#a9202d;margin-top:3px">إجمالي الخصومات والمصروفات: <b>${hisMoney(colSummary.deductions)} ج.م</b></div>
          <div style="color:#475569;margin-top:3px;line-height:1.7">
            ضريبة أ/ت/ص: <b>${hisMoney(colSummary.wht)} ج.م</b> |
            ضريبة الدمغة: <b>${hisMoney(colSummary.stamp)} ج.م</b><br>
            مديونية مصلحة الضرائب: <b>${hisMoney(colSummary.debt)} ج.م</b> |
            مصروفات تمويلية: <b>${hisMoney(colSummary.fin)} ج.م</b>
          </div>
          <div style="margin-top:6px;padding-top:6px;border-top:1px dashed #cbd5e1;color:#2563eb;font-weight:700">
            صافي المتحصلات الفعلية: ${hisMoney(colSummary.net)} ج.م
          </div>
        </div>
        <div style="flex:1 1 260px;border:1px solid #fcd34d;border-radius:8px;padding:9px 11px;background:#fffbeb;font-size:10px">
          <div style="font-weight:700;color:#b45309;margin-bottom:6px">الرقابة الزمنية والقرارات المقترحة</div>
          <div>شهادات قريبة من انتهاء المهلة (≤ 30 يوم): <b style="color:#b45309">${warningCount} شهادة</b></div>
          <div style="margin-top:3px">شهادات منتهية المهلة القانونية: <b style="color:#a9202d">${expiredCount} شهادة</b></div>
          <ul style="margin:8px 16px 0 0;line-height:1.8;color:#334155">
            <li>تسريع استكمال مستندات الشهادات تحت التجهيز ومتابعة الصرف للرصيد المعلق (${hisMoney(pendingAmount)} ج.م).</li>
            <li>مراجعة تسويات الخصومات الضريبية والتمويلية مطابقةً لكشوف الحساب البنكية.</li>
            <li>إعطاء أولوية قصوى للشهادات القريبة من انتهاء المهلة القانونية لتفادي أي تأخير.</li>
          </ul>
        </div>
      </div>

      ${tableOf('موقف الشهادات حسب الحالة',
        ['حالة الملف', 'عدد الشهادات', 'النسبة من الإجمالي', 'قيمة الفواتير (ج.م)', 'الدعم المستحق (ج.م)'],
        statusRows)}

      ${tableOf('أبرز العملاء من حيث قيمة الصادرات',
        ['اسم العميل', 'بلد التصدير', 'عدد الشهادات', 'إجمالي الصادرات (ج.م)', 'الدعم المستحق (ج.م)'],
        topClients)}

      <div style="display:flex;justify-content:space-between;align-items:flex-end;margin-top:22px;padding-top:10px;border-top:1px solid #cbd5e1;font-size:10.5px;font-weight:700">
        <div>يُعتمد / رئيس مجلس الإدارة<br><span style="color:#94a3b8;font-weight:400">........................................</span></div>
        <div>إعداد ومتابعة: ${esc((data.settings || {}).preparedBy || '')}<br><span style="color:#475569;font-weight:400">${esc((data.settings || {}).preparedRole || '')}</span></div>
      </div>`;

    return {
      ...base,
      title: 'التقرير الشامل لدعم الصادرات',
      headers: ['حالة الملف', 'عدد الشهادات', 'النسبة من الإجمالي', 'قيمة الفواتير (ج.م)', 'الدعم المستحق (ج.م)'],
      rows: statusRows,
      totals: [],
      customBody: body,
      sheets: [
        { name: 'الأرقام', rows: [
          ['البند', 'القيمة'],
          ['عدد الشهادات الجمركية', certs.length],
          ['إجمالي قيمة الشهادات (ج.م)', Math.round(totalCertsVal * 1000) / 1000],
          ['إجمالي الكميات المصدرة (طن)', Math.round(totalTon * 1000) / 1000],
          ['الدعم المستحق (ج.م)', Math.round(totalSupport * 1000) / 1000],
          ['إجمالي المحصل قبل الخصم (ج.م)', colSummary.gross],
          ['إجمالي الخصومات (ج.م)', colSummary.deductions],
          ['صافي المتحصلات (ج.م)', colSummary.net],
          ['الرصيد المالي المعلق (ج.م)', Math.round(pendingAmount * 1000) / 1000],
          ['نسبة التحصيل %', collectionRate],
          ['نسبة الدعم للصادرات %', supportToExportRate],
          ['شهادات قريبة من انتهاء المهلة', warningCount],
          ['شهادات منتهية المهلة', expiredCount]
        ] },
        { name: 'حسب الحالة', rows: [['حالة الملف', 'عدد الشهادات', 'النسبة من الإجمالي', 'قيمة الفواتير (ج.م)', 'الدعم المستحق (ج.م)'], ...statusRows] },
        { name: 'أبرز العملاء', rows: [['اسم العميل', 'بلد التصدير', 'عدد الشهادات', 'إجمالي الصادرات (ج.م)', 'الدعم المستحق (ج.م)'], ...topClients] }
      ]
    };
  }

  const o = overview(data);
  return {
    ...base,
    title: 'التقرير الشامل الموحد',
    headers: ['البند', 'القيمة'],
    rows: [
      ['عدد الشحنات المسجلة', String(o.totalShipments)],
      ['الشحنات النشطة', String(o.activeShipments)],
      ['إجمالي الكميات المستوردة (طن)', fmtQty(o.totalQty)],
      ['إجمالي الكميات المسواة بالصادر (طن)', fmtQty(o.exportedQty)],
      ['المتبقي غير المسوى (طن)', fmtQty(o.remainingQty)],
      ['نسبة إنجاز التسويات', `${o.completion}%`],
      ['إجمالي الضمانات', fmtEGP(o.guaranteeTotal)],
      ['الضمانات المعلقة', fmtEGP(o.guaranteeRemaining)],
      ['ضمانات خطابات بنكية معلقة', fmtEGP(o.guaranteeLetter)],
      ['ضمانات تأمين نقدي معلقة', fmtEGP(o.guaranteeCash)],
      ['ضمانات تنتهي خلال 30 يوم', String(o.expiring30)],
      ['ضمانات تنتهي خلال 60 يوم', String(o.expiring60)],
      ['عهد غير مسواة', String(o.openCustodyCount)],
      ['إجمالي التكاليف الفعلية', fmtEGP(o.openCustodyTotal)],
      ['الغرامات والأرضيات', fmtEGP(o.penalties)],
      ['عدد الشهادات الجمركية', String(o.certsCount)],
      ['إجمالي الدعم المستحق', fmtEGP(o.supportTotal)],
      ['صافي المحصل من الدعم', fmtEGP(o.collectedTotal)],
      ['المتبقي للتحصيل', fmtEGP(o.supportOutstanding)],
      ['عدد التنبيهات المفتوحة', String(o.alerts.length)]
    ],
    totals: []
  };
}

function summaryBlock(report) {
  if (!report.summary || !report.summary.length) return '';
  return `<div class="table-wrap" style="margin-bottom:10px"><table class="data">
    <tbody>${report.summary.map(([label, value]) => `<tr><td style="width:60%">${esc(label)}</td><td class="num"><b>${esc(value)}</b></td></tr>`).join('')}</tbody>
  </table></div>`;
}

function reportTable(report) {
  if (report.customBody) return `<div class="board-report">${report.customBody}</div>`;
  const dense = report.headers.length > 20 ? ' dense' : '';
  return `${summaryBlock(report)}` + `
    <div class="table-wrap">
      <table class="data${dense}">
        <thead><tr>${report.headers.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead>
        <tbody>
          ${report.rows.length
            ? report.rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c === null || c === undefined ? '' : c)}</td>`).join('')}</tr>`).join('')
            : `<tr><td colspan="${report.headers.length}" style="text-align:center;padding:24px" class="muted">لا توجد بيانات لهذا التقرير</td></tr>`}
        </tbody>
        ${report.totals && report.totals.length
          ? `<tfoot>${report.totals.map((t) => `<tr>${t.map((c) => `<td style="font-weight:700;background:#f7fafd">${esc(c || '')}</td>`).join('')}</tr>`).join('')}</tfoot>`
          : ''}
      </table>
    </div>`;
}

export function reportDocument(report) {
  if (report.customBody) {
    return `<div class="print-doc">${report.customBody}</div>`;
  }
  return `
    <div class="print-doc">
      <header class="print-head">
        <div>
          <h1>${esc(report.org || '')}</h1>
          <p>${esc(report.dept || '')}</p>
        </div>
        <div class="print-meta">
          <div>${esc(report.title)}</div>
          <div>السنة: ${esc(report.year)} — تاريخ الطباعة: ${esc(report.date)}</div>
        </div>
      </header>
      ${reportTable(report)}
      <footer class="print-foot">
        <span>${esc(report.org || '')}</span>
        <span>${esc(report.dept || '')}</span>
      </footer>
    </div>`;
}

export default {
  title: 'التقارير',
  subtitle: 'طباعة أو تصدير أي سجل',

  actions() {
    return `<button class="btn btn-ghost btn-sm" data-action="print">${icon('print', 16)} طباعة / PDF</button>
      <button class="btn btn-primary btn-sm" data-action="excel">${icon('download', 16)} تصدير Excel</button>`;
  },

  onAction(action, btn, ctx) {
    const data = ctx.data;
    const report = buildReport(state.type, data, { year: state.year, org: data.settings.org, dept: data.settings.dept });
    if (action === 'print') {
      if (!report.rows.length && !report.customBody) {
        toast('لا توجد بيانات في هذا التقرير', 'err');
        return;
      }
      printHTML(reportDocument(report), report.title);
    }
    if (action === 'excel') {
      const sheets = report.sheets || [{
        name: 'تقرير',
        rows: [[report.title], [`السنة: ${report.year}`], [], report.headers, ...report.rows, ...(report.totals || [])]
      }];
      exportXLSX(`${report.title}.xlsx`, sheets);
    }
  },

  render(root, ctx) {
    const data = ctx.data;
    const years = [...new Set([
      ...(data.inbounds || []).map((i) => String(i.year)),
      ...(data.outbounds || []).map((o) => String(o.year)),
      ...(data.subsidyCerts || []).map((c) => String(c.certYear)),
      ...(data.shipments || []).map((s) => yearOf(s.eta))
    ].filter(Boolean))].sort();

    const report = buildReport(state.type, data, { year: state.year, org: data.settings.org, dept: data.settings.dept });

    root.innerHTML = `
      <div class="card no-print">
        <div class="card-body">
          <div class="form-grid">
            <div class="field"><label>التقرير</label>
              <select id="rep-type">
                ${REPORTS.map((r) => `<option value="${r.id}" ${state.type === r.id ? 'selected' : ''}>${esc(r.label)}</option>`).join('')}
              </select>
            </div>
            <div class="field"><label>السنة</label>
              <select id="rep-year"><option value="">كل السنوات</option>
                ${years.map((y) => `<option value="${esc(y)}" ${state.year === y ? 'selected' : ''}>${esc(y)}</option>`).join('')}
              </select>
            </div>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-head">
          <h2>${esc(report.title)}</h2>
          <span class="hint">${esc(report.org)} — السنة: ${esc(report.year)}</span>
        </div>
        <div class="card-body tight">${reportTable(report)}</div>
      </div>`;

    root.querySelector('#rep-type').addEventListener('change', (e) => {
      state.type = e.target.value;
      this.render(root, ctx);
    });
    root.querySelector('#rep-year').addEventListener('change', (e) => {
      state.year = e.target.value;
      this.render(root, ctx);
    });
  }
};
