/**
 * التقارير: بناء موحد للتقارير مع طباعة / PDF وتصدير Excel.
 */
import {
  inboundStats, costTotals, fmtDate, fmtNum, fmtQty, fmtEGP, fmtDays, parseNum,
  certSupportTotal, collectedNetForCert, overview
} from '../calc.js';
import { GUARANTEE_LABELS } from '../schema.js';
import { icon, esc, printHTML, exportXLSX, toast } from '../ui.js';

const REPORTS = [
  { id: 'master', label: 'التقرير الشامل الموحد' },
  { id: 'shipments', label: 'تقرير سجل الشحنات' },
  { id: 'inbounds', label: 'تقرير الوارد والضمانات والمهل' },
  { id: 'settlement', label: 'تقرير التسوية (FIFO)' },
  { id: 'boms', label: 'تقرير معادلات التصنيع والهالك' },
  { id: 'cert_register', label: 'سجل الشهادات الجمركية الإجمالي' },
  { id: 'status_position', label: 'موقف التجهيز والتقديم والتحصيل' },
  { id: 'year_compare', label: 'مقارنة سنوية بين السنوات المالية' },
  { id: 'reconciliation', label: 'كشف المطابقة والرقابة المالية' },
  { id: 'subsidy', label: 'تقرير سجل الشهادات ودعم الصادرات' }
];

const state = { type: 'master', year: '' };

function yearOf(dateStr) {
  return dateStr ? String(dateStr).slice(0, 4) : '';
}

export function buildReport(type, data, opts = {}) {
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

function reportTable(report) {
  return `
    <div class="table-wrap">
      <table class="data">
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
      if (!report.rows.length) {
        toast('لا توجد بيانات في هذا التقرير', 'err');
        return;
      }
      printHTML(reportDocument(report), report.title);
    }
    if (action === 'excel') {
      const rows = [[report.title], [`السنة: ${report.year}`], [], report.headers, ...report.rows, ...(report.totals || [])];
      exportXLSX(`${report.title}.xlsx`, [{ name: 'تقرير', rows }]);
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
