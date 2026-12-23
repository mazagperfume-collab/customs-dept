/**
 * دعم الصادرات والرقابة المالية: الشهادات الجمركية، التحصيلات، تحويلات العملاء،
 * ودليل العملاء والأصناف بنسب المكون المحلي ودعم مجلس الوزراء.
 */
import {
  fmtDate, fmtNum, fmtQty, fmtEGP, fmtDays, daysKind, daysUntil, parseNum, todayISO,
  supportAmount, collectionBreakdown, collectedNetForCert, certSupportTotal, addMonthsISO
} from '../calc.js';
import {
  SUBSIDY_STATUS, SHIPPING_TYPES, COLLECTION_METHODS, SUBSIDY_CURRENCIES, CUSTOMS_OFFICES, PORTS
} from '../schema.js';
import {
  icon, esc, pill, dash, dataTable, formModal, confirmAction, toast, searchMatch, debounce, importModal,
  openModal, fieldsHTML, readForm, openDocsManager, docsBadges, openDoc, printHTML,
  downloadTemplate, bindBulk, yearOptions, invalidDateField, letterhead, docFooter, withFocusKept
} from '../ui.js';
import { systemYears } from './inbounds.js';
import { bindLabelButton, bulkLabels, qrLabelButton } from '../certificate-qr.js';
import { bindCertificateRate } from '../exchange-rate.js';
import { certificateHasAudit, certificateLocked } from '../certificate-audit.js';
import { showAudit, startCertificateReview } from './certificate-review.js';

const state = { tab: 'certs', q: '' };
let shownCertHash = null;
window.addEventListener('hashchange', () => {
  if (shownCertHash !== window.location.hash) shownCertHash = null;
});

/** قوالب الاستيراد لكل تبويب — نفس أسماء الأعمدة التي يقرأها الاستيراد. */
const TEMPLATES = {
  certs: {
    filename: 'قالب_الشهادات_الجمركية.xlsx',
    columns: ['رقم التسلسل', 'السنة', 'رقم الشهادة', 'تاريخ الشهادة', 'نهاية المهلة القانونية', 'العميل',
      'بلد التصدير', 'رقم الفاتورة', 'رقم الطلبية', 'قيمة الشهادة بالعملة', 'الكمية (طن)', 'العملة',
      'سعر الصرف', 'القيمة (ج.م)', 'نظام الشحن', 'الجمرك', 'ميناء الشحن', 'رقم بوليصة الشحن',
      'رقم الملف الوارد', 'رقم استمارة المجلس التصديري', 'الحالة', 'نسبة دعم مجلس الوزراء %',
      'كود الصنف', 'نسبة المكون المحلي %'],
    sample: {
      'رقم التسلسل': 1, 'السنة': 2026, 'رقم الشهادة': '00000 / 2026', 'تاريخ الشهادة': '01/10/2026',
      'نهاية المهلة القانونية': '01/01/2027', 'العميل': 'عميل تجريبي', 'بلد التصدير': 'دولة تجريبية',
      'رقم الفاتورة': 'INV-TEST-000', 'رقم الطلبية': 'PO-TEST-000', 'قيمة الشهادة بالعملة': 10000,
      'الكمية (طن)': 25, 'العملة': 'USD', 'سعر الصرف': 50, 'القيمة (ج.م)': 500000,
      'نظام الشحن': 'بحري', 'الجمرك': CUSTOMS_OFFICES[0], 'ميناء الشحن': PORTS[0],
      'رقم بوليصة الشحن': 'BL-TEST-000', 'رقم الملف الوارد': 'IN-TEST-000',
      'رقم استمارة المجلس التصديري': 'CF-TEST-000', 'الحالة': SUBSIDY_STATUS[0],
      'نسبة دعم مجلس الوزراء %': 10, 'كود الصنف': 'ITEM-TEST', 'نسبة المكون المحلي %': 60
    }
  },
  collections: {
    filename: 'قالب_التحصيلات.xlsx',
    columns: ['رقم الشهادة', 'طريقة التحصيل', 'رقم الشيك', 'البنك', 'التاريخ', 'القيمة المحصلة',
      'ضريبة أ/ت/ص', 'ضريبة الدمغة', 'مديونية الضرائب', 'مصروفات تمويلية', 'ملاحظات'],
    sample: {
      'رقم الشهادة': '00000 / 2026', 'طريقة التحصيل': COLLECTION_METHODS[0], 'رقم الشيك': 'CHQ-TEST-000',
      'البنك': 'بنك تجريبي', 'التاريخ': '01/12/2026', 'القيمة المحصلة': 50000,
      'ضريبة أ/ت/ص': 0, 'ضريبة الدمغة': 0, 'مديونية الضرائب': 0, 'مصروفات تمويلية': 0, 'ملاحظات': 'صف مثال'
    }
  },
  transfers: {
    filename: 'قالب_تحويلات_العملاء.xlsx',
    columns: ['العميل', 'أرقام الفواتير', 'أرقام الشهادات', 'القيمة', 'العملة', 'البنك', 'تاريخ التحويل', 'تاريخ الاستلام', 'ملاحظات'],
    sample: {
      'العميل': 'عميل تجريبي', 'أرقام الفواتير': 'INV-TEST-000', 'أرقام الشهادات': '00000 / 2026',
      'القيمة': 10000, 'العملة': 'USD', 'البنك': 'بنك تجريبي', 'تاريخ التحويل': '01/12/2026',
      'تاريخ الاستلام': '05/12/2026', 'ملاحظات': 'صف مثال'
    }
  },
  data: {
    filename: 'قالب_العملاء_والأصناف.xlsx',
    columns: ['اسم العميل', 'بلد التصدير', 'ملاحظات', 'السنة المالية', 'كود الصنف', 'اسم الصنف',
      'نسبة المكون المحلي %', 'نسبة دعم مجلس الوزراء %'],
    sample: [
      { 'اسم العميل': 'عميل تجريبي', 'بلد التصدير': 'دولة تجريبية', 'ملاحظات': 'صف مثال لعميل' },
      { 'السنة المالية': 2026, 'كود الصنف': 'ITEM-TEST', 'اسم الصنف': 'صنف تجريبي',
        'نسبة المكون المحلي %': 60, 'نسبة دعم مجلس الوزراء %': 10 }
    ]
  }
};

const STATUS_KIND = {
  'تجهيز مستندات': 'muted',
  'تم التقديم': 'info',
  'ملاحظات واستيفاءات': 'warn',
  'معتمد للصرف': 'primary',
  'تم الصرف جزئياً': 'warn',
  'تم الصرف بالكامل': 'ok'
};

function itemFor(data, code, year) {
  return (data.subsidyItems || []).find((i) => String(i.code) === String(code) && String(i.year) === String(year))
    || (data.subsidyItems || []).find((i) => String(i.code) === String(code))
    || null;
}

function addOneYear(dateStr) {
  const parts = String(dateStr).slice(0, 10).split('-').map(Number);
  if (parts.length !== 3) return '';
  return `${parts[0] + 1}-${String(parts[1]).padStart(2, '0')}-${String(parts[2]).padStart(2, '0')}`;
}

function blankItemLine() {
  return { code: '', netTon: 0, totalForeign: 0, localPercent: 0, supportPercent: 0 };
}

/** نموذج الشهادة الجمركية — بيانات الشهادة + جدول أصناف متعدد الأسطر. */
function openCertForm(ctx, values = {}) {
  if (certificateLocked(values)) return openCertView(ctx, values);
  const data = ctx.data;
  const clients = (data.subsidyClients || []).map((c) => c.name).filter(Boolean);
  const items = (values.items && values.items.length ? values.items : [blankItemLine()])
    .map((i) => ({
      code: i.code || '',
      netTon: Number(i.netTon) || 0,
      totalForeign: Number(i.totalForeign) || 0,
      localPercent: Number(i.localPercent) || 0,
      supportPercent: Number(i.supportPercent) || 0
    }));

  const fields = [
    { name: 'fileNo', label: 'رقم التسلسل' },
    { name: 'certYear', label: 'سنة الشهادة', type: 'select', options: yearOptions(systemYears(data)), allowBlank: true, blankLabel: 'اختر السنة' },
    { name: 'certNo', label: 'رقم الشهادة الجمركية', required: true },
    { name: 'certDate', label: 'تاريخ الشهادة', type: 'date' },
    { name: 'deadlineDate', label: 'نهاية المهلة القانونية', type: 'date', help: 'اتركه فارغًا ليُحسب سنة من تاريخ الشهادة' },
    { name: 'clientName', label: 'اسم العميل', required: true, placeholder: clients[0] || 'اسم العميل' },
    { name: 'destCountry', label: 'بلد التصدير' },
    { name: 'invNo', label: 'رقم الفاتورة' },
    { name: 'invDate', label: 'تاريخ الفاتورة', type: 'date' },
    { name: 'orderNo', label: 'رقم الطلبية' },
    { name: 'currency', label: 'نوع العملة', type: 'select', options: SUBSIDY_CURRENCIES },
    { name: 'exchangeRate', label: 'سعر الصرف (ج.م لكل وحدة)', type: 'number', step: '0.0001' },
    { name: 'shippingType', label: 'نظام الشحن', type: 'select', options: SHIPPING_TYPES },
    { name: 'customOffice', label: 'الجمرك', type: 'select', options: CUSTOMS_OFFICES, allowBlank: true, blankLabel: 'اختر الجمرك' },
    { name: 'shippingPort', label: 'ميناء الشحن', type: 'select', options: PORTS, allowBlank: true, blankLabel: 'اختر الميناء' },
    { name: 'blNo', label: 'رقم بوليصة الشحن' },
    { name: 'blDate', label: 'تاريخ بوليصة الشحن', type: 'date' },
    { name: 'shippingLine', label: 'الخط الملاحي' },
    { name: 'blNetTon', label: 'كمية بوليصة الشحن الإجمالية (طن)', type: 'number', step: '0.001' },
    { name: 'inwardNo', label: 'رقم الملف الوارد' },
    { name: 'inwardDate', label: 'تاريخ الوارد', type: 'date' },
    { name: 'councilFormNo', label: 'رقم استمارة المجلس التصديري' },
    { name: 'status', label: 'حالة الملف', type: 'select', options: SUBSIDY_STATUS,
      help: certificateHasAudit(values) ? 'من تفاصيل الشهادة تقدر تقفلها مرة تانية بعد التعديل.' : 'اختيار حالة من «تم التقديم» وما بعدها يقفل الشهادة عند الحفظ.' },
    { name: 'notes', label: 'ملاحظات', type: 'textarea', span: 'full' }
  ];

  const modal = openModal({
    title: values.id ? `تعديل الشهادة ${values.certNo || ''}` : 'تسجيل شهادة جمركية جديدة',
    wide: true,
    body: `
      <div id="form-error" class="notice warn" style="display:none;margin-bottom:12px"></div>
      ${fieldsHTML(fields, {
        currency: 'USD', shippingType: SHIPPING_TYPES[0], status: SUBSIDY_STATUS[0],
        certYear: new Date().getFullYear(), ...values
      })}
      <div class="section-title" style="margin-top:18px">أصناف الشهادة</div>
      <div class="small muted" style="margin-bottom:8px">أضف كل صنف في سطر: الكود، الكمية بالطن، قيمته بالعملة، ونسب المكون المحلي والدعم. النسب تُملأ تلقائيًا من دليل الأصناف لنفس السنة عند اختيار الكود.</div>
      <div id="cert-items"></div>
      <button class="btn btn-ghost btn-sm" type="button" id="cert-add-item">${icon('plus', 16)} إضافة صنف</button>
      <div id="cert-totals" class="row" style="margin-top:12px"></div>`,
    footer: `<button class="btn btn-primary" data-save>${values.id ? 'حفظ التعديل' : 'حفظ الشهادة'}</button>
             <button class="btn btn-ghost" data-close>إلغاء</button>`
  });

  const itemsHost = modal.root.querySelector('#cert-items');
  const errorBox = modal.root.querySelector('#form-error');
  const showError = (msg) => {
    errorBox.style.display = 'flex';
    errorBox.innerHTML = `${icon('alert')}<div>${esc(msg)}</div>`;
    errorBox.scrollIntoView({ block: 'nearest' });
  };
  const rate = () => parseNum(modal.root.querySelector('#f_exchangeRate').value);
  const year = () => String(modal.root.querySelector('#f_certYear').value || '');

  const itemOptions = () => {
    const y = year();
    return (data.subsidyItems || []).filter((i) => !y || String(i.year) === y);
  };

  const rowHTML = (item, index) => `
    <div class="row" data-item="${index}" style="align-items:flex-end;gap:8px;margin-bottom:8px;flex-wrap:wrap">
      <div class="field" style="flex:2;min-width:170px">
        <label>كود الصنف</label>
        <input data-f="code" list="cert-item-codes" value="${esc(item.code)}" placeholder="كود الصنف">
      </div>
      <div class="field" style="flex:1;min-width:90px">
        <label>الكمية (طن)</label>
        <input data-f="netTon" type="text" inputmode="decimal" dir="ltr" autocomplete="off" value="${item.netTon || ''}">
      </div>
      <div class="field" style="flex:1;min-width:110px">
        <label>القيمة بالعملة</label>
        <input data-f="totalForeign" type="text" inputmode="decimal" dir="ltr" autocomplete="off" value="${item.totalForeign || ''}">
      </div>
      <div class="field" style="flex:1;min-width:90px">
        <label>مكون محلي %</label>
        <input data-f="localPercent" type="text" inputmode="decimal" dir="ltr" autocomplete="off" value="${item.localPercent || ''}">
      </div>
      <div class="field" style="flex:1;min-width:90px">
        <label>دعم %</label>
        <input data-f="supportPercent" type="text" inputmode="decimal" dir="ltr" autocomplete="off" value="${item.supportPercent || ''}">
      </div>
      <div class="field" style="flex:1;min-width:110px">
        <label>القيمة (ج.م)</label>
        <input data-out="egp" disabled value="${fmtNum(item.totalForeign * rate())}">
      </div>
      <div class="field" style="flex:1;min-width:110px">
        <label>الدعم (ج.م)</label>
        <input data-out="support" disabled value="${fmtNum(supportAmount(item.totalForeign * rate(), item.supportPercent))}">
      </div>
      <button class="icon-btn danger" data-remove="${index}" type="button" aria-label="حذف الصنف">${icon('trash', 16)}</button>
    </div>`;

  const paint = () => {
    itemsHost.innerHTML = `
      <datalist id="cert-item-codes">
        ${itemOptions().map((i) => `<option value="${esc(i.code)}">${esc(i.name || '')}</option>`).join('')}
      </datalist>
      ${items.map(rowHTML).join('')}`;
    itemsHost.querySelectorAll('[data-item]').forEach((rowEl) => {
      const idx = Number(rowEl.dataset.item);
      rowEl.querySelectorAll('input[data-f]').forEach((input) => {
        input.addEventListener('input', () => {
          const key = input.dataset.f;
          items[idx][key] = key === 'code' ? input.value : parseNum(input.value);
          if (key === 'code') {
            const found = itemOptions().find((i) => String(i.code) === String(input.value).trim());
            if (found) {
              items[idx].localPercent = Number(found.localPercent) || 0;
              items[idx].supportPercent = Number(found.supportPercent) || 0;
              const localInput = rowEl.querySelector('[data-f="localPercent"]');
              const supInput = rowEl.querySelector('[data-f="supportPercent"]');
              if (localInput) localInput.value = items[idx].localPercent || '';
              if (supInput) supInput.value = items[idx].supportPercent || '';
            }
          }
          updateRowOutputs(rowEl, items[idx]);
          updateTotals();
        });
      });
    });
    itemsHost.querySelectorAll('[data-remove]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.remove);
        items.splice(idx, 1);
        if (!items.length) items.push(blankItemLine());
        paint();
      });
    });
    updateTotals();
  };

  const updateRowOutputs = (rowEl, item) => {
    const egp = item.totalForeign * rate();
    const egpInput = rowEl.querySelector('[data-out="egp"]');
    const supInput = rowEl.querySelector('[data-out="support"]');
    if (egpInput) egpInput.value = fmtNum(egp);
    if (supInput) supInput.value = fmtNum(supportAmount(egp, item.supportPercent));
  };

  const updateTotals = () => {
    const foreign = items.reduce((a, i) => a + i.totalForeign, 0);
    const egp = foreign * rate();
    const support = items.reduce((a, i) => a + supportAmount(i.totalForeign * rate(), i.supportPercent), 0);
    const tons = items.reduce((a, i) => a + i.netTon, 0);
    const host = modal.root.querySelector('#cert-totals');
    host.innerHTML = `
      ${pill(`إجمالي القيمة بالعملة: ${fmtNum(foreign)}`, 'primary')}
      ${pill(`الإجمالي بالمصري: ${fmtEGP(egp)}`, 'primary')}
      ${pill(`إجمالي الدعم: ${fmtEGP(support)}`, 'ok')}
      ${pill(`إجمالي الكمية: ${fmtQty(tons)} طن`, 'muted')}`;
  };

  paint();

  modal.root.querySelector('#cert-add-item').addEventListener('click', () => {
    items.push(blankItemLine());
    paint();
  });
  ['f_exchangeRate', 'f_certYear'].forEach((id) => {
    const el = modal.root.querySelector(`#${id}`);
    if (el) el.addEventListener('input', () => { withFocusKept(paint)(); });
  });
  const fxReference = bindCertificateRate(modal.root, values);

  modal.root.querySelector('[data-save]').addEventListener('click', async () => {
    const badDate = invalidDateField(fields);
    if (badDate) return showError(`التاريخ في «${badDate.label}» غير صحيح. اكتبه بصيغة يوم/شهر/سنة، مثال: 05/03/2026`);
    const vals = readForm(fields);
    if (!vals.certNo) return showError('رقم الشهادة الجمركية مطلوب.');
    if (!vals.clientName) return showError('اسم العميل مطلوب.');
    const dup = (data.subsidyCerts || []).find((c) => c.id !== values.id && String(c.certNo).trim() === String(vals.certNo).trim());
    if (dup) return showError(`رقم الشهادة (${vals.certNo}) مسجل مسبقًا.`);

    const cleanItems = items
      .filter((i) => i.code || i.netTon || i.totalForeign)
      .map((i) => ({
        code: i.code,
        netTon: i.netTon,
        totalForeign: i.totalForeign,
        localPercent: i.localPercent,
        supportPercent: i.supportPercent,
        totalEGP: Math.round(i.totalForeign * rate() * 100) / 100,
        supportAmount: supportAmount(i.totalForeign * rate(), i.supportPercent)
      }));
    if (!cleanItems.length) return showError('أضف صنفًا واحدًا على الأقل للشهادة.');

    const totForeign = cleanItems.reduce((a, i) => a + i.totalForeign, 0);
    const totEGP = Math.round(totForeign * rate() * 100) / 100;
    const totTons = cleanItems.reduce((a, i) => a + i.netTon, 0);
    const certYear = vals.certYear || (vals.certDate ? String(vals.certDate).slice(0, 4) : '');
    const deadlineDate = vals.deadlineDate || (vals.certDate ? addOneYear(vals.certDate) : '');

    const payload = {
      ...vals,
      certYear,
      deadlineDate,
      totInvForeign: totForeign,
      totInvEGP: totEGP,
      totNetTon: totTons || parseNum(vals.totNetTon),
      exchangeRate: rate(),
      fxReference: fxReference(),
      diffTon: Math.round((parseNum(vals.blNetTon) - (totTons || parseNum(vals.totNetTon))) * 1000) / 1000,
      localPercent: cleanItems[0].localPercent,
      supportPercent: cleanItems[0].supportPercent,
      itemCode: cleanItems[0].code,
      items: cleanItems
    };
    try {
      if (values.id) await ctx.store.update('subsidyCerts', values.id, payload);
      else await ctx.store.insert('subsidyCerts', payload);
    } catch (err) { return showError(err.message || 'تعذر حفظ الشهادة.'); }
    modal.close();
    toast('تم حفظ الشهادة', 'ok');
    ctx.refresh();
  });

  return modal;
}

/** عرض تفاصيل شهادة جمركية: الأصناف والتحصيلات. */
/** استمارة تسوية ومطالبة دعم صادرات لشهادة واحدة — للطباعة ووضعها في الملف. */
export function certSettlementDocument(cert, data) {
  const items = cert.items || [];
  const cols = (data.collections || []).filter((c) => String(c.certNo) === String(cert.certNo));
  const support = certSupportTotal(cert);
  const collected = collectedNetForCert(data.collections, cert.certNo);
  const due3 = cert.inwardDate ? addMonthsISO(cert.inwardDate, 3) : '';
  const itemName = (code) => {
    const found = (data.subsidyItems || []).find((i) => String(i.code) === String(code) && String(i.year) === String(cert.certYear))
      || (data.subsidyItems || []).find((i) => String(i.code) === String(code));
    return found ? found.name : '';
  };
  const settings = data.settings || {};
  const itemsTotalEGP = items.reduce((a, i) => a + parseNum(i.totalEGP), 0);
  const itemsTotalForeign = items.reduce((a, i) => a + parseNum(i.totalForeign), 0);

  return `
    <div class="print-doc settlement-sheet">
      ${letterhead(settings, ['إقرار تسوية ومطالبة دعم صادرات', `الشهادة: ${cert.certNo || ''} — تاريخ الطباعة: ${fmtDate(todayISO())}`])}

      <div class="settle-meta">
        <div><span>رقم التسلسل الداخلي</span><b>${esc(cert.fileNo || '—')}</b></div>
        <div><span>سنة الشهادة</span><b>${esc(cert.certYear || '—')}</b></div>
        <div><span>رقم الشهادة الجمركية</span><b>${esc(cert.certNo || '—')}</b></div>
        <div><span>تاريخ الشهادة</span><b>${esc(fmtDate(cert.certDate))}</b></div>
        <div><span>رقم الفاتورة والتاريخ</span><b>${esc(cert.invNo || '—')} (${esc(fmtDate(cert.invDate))})</b></div>
        <div><span>العميل وبلد التصدير</span><b>${esc(cert.clientName || '—')} (${esc(cert.destCountry || '—')})</b></div>
        <div><span>رقم بوليصة الشحن والخط</span><b>${esc(cert.blNo || '—')} (${esc(cert.shippingLine || '—')})</b></div>
        <div><span>رقم الوارد وتاريخه</span><b>${esc(cert.inwardNo || '—')} (${esc(fmtDate(cert.inwardDate))})</b></div>
        <div><span>تاريخ الاستحقاق (+3 شهور من الوارد)</span><b>${esc(fmtDate(due3))}</b></div>
        <div><span>نهاية المهلة القانونية</span><b>${esc(fmtDate(cert.deadlineDate))}</b></div>
        <div><span>العملة وسعر الصرف</span><b>${esc(cert.currency || '')} — ${fmtNum(cert.exchangeRate)}</b></div>
        <div><span>حالة الملف</span><b>${esc(cert.status || '—')}</b></div>
      </div>

      <div class="section-title">أصناف الشهادة</div>
      <table class="data">
        <thead><tr><th>كود الصنف</th><th>اسم الصنف</th><th>الكمية (طن)</th><th>القيمة بالعملة</th><th>القيمة (ج.م)</th><th>مكون محلي %</th><th>نسبة الدعم %</th><th>الدعم (ج.م)</th></tr></thead>
        <tbody>
          ${items.length ? items.map((i) => `<tr>
            <td>${esc(i.code || '')}</td>
            <td>${esc(itemName(i.code))}</td>
            <td class="num">${fmtQty(i.netTon)}</td>
            <td class="num">${fmtNum(i.totalForeign)}</td>
            <td class="num">${fmtNum(i.totalEGP)}</td>
            <td class="num">${fmtNum(i.localPercent)}</td>
            <td class="num">${fmtNum(i.supportPercent)}</td>
            <td class="num">${fmtNum(i.supportAmount)}</td>
          </tr>`).join('') : `<tr><td colspan="8" style="text-align:center">لا توجد أصناف</td></tr>`}
        </tbody>
        <tfoot><tr>
          <td colspan="3">الإجماليات</td>
          <td class="num">${fmtNum(itemsTotalForeign)}</td>
          <td class="num">${fmtNum(itemsTotalEGP)}</td>
          <td></td><td></td>
          <td class="num">${fmtNum(support)}</td>
        </tr></tfoot>
      </table>

      <div class="section-title">التحصيلات</div>
      <table class="data">
        <thead><tr><th>التاريخ</th><th>الطريقة</th><th>الشيك / الإيصال</th><th>البنك</th><th>القيمة</th><th>الخصومات</th><th>صافي المحصل</th></tr></thead>
        <tbody>
          ${cols.length ? cols.map((c) => `<tr>
            <td>${esc(fmtDate(c.date))}</td>
            <td>${esc(c.method || '')}</td>
            <td>${esc(c.chequeNo || '')}</td>
            <td>${esc(c.bankName || '')}</td>
            <td class="num">${fmtNum(c.amount)}</td>
            <td class="num">${fmtNum(collectionBreakdown(c).deductions)}</td>
            <td class="num">${fmtNum(collectionBreakdown(c).netAmount)}</td>
          </tr>`).join('') : `<tr><td colspan="7" style="text-align:center">لا توجد تحصيلات</td></tr>`}
        </tbody>
      </table>

      <div class="settle-summary">
        <div><span>إجمالي الدعم المستحق</span><b>${fmtEGP(support)}</b></div>
        <div><span>إجمالي صافي المحصل</span><b>${fmtEGP(collected)}</b></div>
        <div><span>المتبقي</span><b>${fmtEGP(Math.max(0, support - collected))}</b></div>
      </div>

      <div class="settle-sign">
        <div>المعد: ${esc(settings.preparedBy || '....................')}</div>
        <div>المراجع: ....................</div>
        <div>مدير الإدارة: ....................</div>
      </div>
      ${docFooter(settings)}
    </div>`;
}

function openCertView(ctx, cert, onClose = null) {
  if (!cert) return;
  const locked = certificateLocked(cert);
  const audited = certificateHasAudit(cert);
  const action = locked ? 'unlock' : audited ? 'relock' : 'submit';
  const actionLabel = locked ? 'فك القفل' : audited ? 'قفل مرة أخرى' : 'تم التقديم: اقفل الشهادة';
  const data = ctx.data;
  const items = cert.items || [];
  const cols = (data.collections || []).filter((c) => String(c.certNo) === String(cert.certNo));
  const support = certSupportTotal(cert);
  const collected = collectedNetForCert(data.collections, cert.certNo);
  const view = openModal({
    title: `الشهادة الجمركية ${cert.certNo}`,
    onClose,
    wide: true,
    body: `
      ${locked ? `<div class="notice" style="margin-bottom:12px">${icon('lock')}<div>الشهادة مقفولة بعد التقديم. العرض والطباعة متاحين، والتعديل يحتاج فك القفل مع تسجيل السبب.</div></div>` : ''}
      <div class="row" style="margin-bottom:12px">
        ${pill(`العميل: ${cert.clientName || '—'}`, 'primary')}
        ${pill(`التاريخ: ${fmtDate(cert.certDate)}`, 'muted')}
        ${pill(`نهاية المهلة: ${fmtDate(cert.deadlineDate)}`, daysKind(daysUntil(cert.deadlineDate), 30))}
        ${pill(cert.status || '—', STATUS_KIND[cert.status] || 'muted')}
      </div>
      <div class="row" style="margin-bottom:12px">
        ${pill(`القيمة: ${fmtEGP(cert.totInvEGP)}`, 'primary')}
        ${pill(`الكمية: ${fmtQty(cert.totNetTon)} طن`, 'muted')}
        ${pill(`الدعم المستحق: ${fmtEGP(support)}`, 'ok')}
        ${pill(`المحصل: ${fmtEGP(collected)}`, 'info')}
        ${pill(`المتبقي: ${fmtEGP(Math.max(0, support - collected))}`, 'warn')}
      </div>
      <div class="section-title">أصناف الشهادة</div>
      ${dataTable({
        columns: [
          { label: 'كود الصنف', render: (r) => esc(r.code || '—') },
          { label: 'الكمية (طن)', align: 'end', render: (r) => fmtQty(r.netTon) },
          { label: 'القيمة بالعملة', align: 'end', render: (r) => fmtNum(r.totalForeign) },
          { label: 'القيمة (ج.م)', align: 'end', render: (r) => fmtNum(r.totalEGP) },
          { label: 'مكون محلي %', align: 'end', render: (r) => fmtNum(r.localPercent) },
          { label: 'نسبة الدعم %', align: 'end', render: (r) => fmtNum(r.supportPercent) },
          { label: 'الدعم (ج.م)', align: 'end', render: (r) => fmtNum(r.supportAmount) }
        ],
        rows: items,
        empty: 'لا توجد أصناف مسجلة على هذه الشهادة'
      })}
      <div class="section-title" style="margin-top:16px">التحصيلات</div>
      ${dataTable({
        columns: [
          { label: 'التاريخ', render: (r) => esc(fmtDate(r.date)) },
          { label: 'طريقة التحصيل', render: (r) => esc(r.method || '—') },
          { label: 'القيمة', align: 'end', render: (r) => fmtNum(r.amount) },
          { label: 'الخصومات', align: 'end', render: (r) => fmtNum(collectionBreakdown(r).deductions) },
          { label: 'صافي المحصل', align: 'end', render: (r) => fmtNum(collectionBreakdown(r).netAmount) }
        ],
        rows: cols,
        empty: 'لا توجد تحصيلات مسجلة'
      })}
      <div class="section-title" style="margin-top:16px">مستندات الشهادة</div>
      <div id="cert-docs" class="row">${docsBadges(cert.docs)}</div>
      ${locked ? '' : `<button class="btn btn-ghost btn-sm" id="cert-docs-btn" style="margin-top:8px">${icon('file', 16)} إدارة المستندات</button>`}
      <div class="row cert-review-actions">
        <button type="button" class="btn btn-soft btn-sm" data-cert-review>${icon('lock', 16)} ${actionLabel}</button>
        ${audited ? `<button type="button" class="btn btn-ghost btn-sm" data-cert-audit>${icon('clock', 16)} سجل التعديلات</button>` : ''}
        ${locked ? '' : `<button type="button" class="btn btn-ghost btn-sm" data-cert-edit>${icon('edit', 16)} تعديل الشهادة</button>`}
      </div>`,
    footer: `${qrLabelButton()}
             <button class="btn btn-primary" data-print-settle>${icon('print', 16)} طباعة استمارة التسوية</button>
             <button class="btn btn-ghost" data-close>إغلاق</button>`
  });

  bindLabelButton(view.root, 'subsidy', cert);
  view.root.querySelector('[data-cert-audit]')?.addEventListener('click', () => showAudit(ctx.store.find('subsidyCerts', cert.id) || cert));
  view.root.querySelector('[data-cert-edit]')?.addEventListener('click', () => {
    const live = ctx.store.find('subsidyCerts', cert.id);
    if (!live) return;
    view.close();
    openCertForm(ctx, live);
  });
  view.root.querySelector('[data-cert-review]').addEventListener('click', () => {
    startCertificateReview(ctx, cert, action, (saved) => {
      const currentHash = window.location.hash;
      view.close();
      ctx.refresh();
      const onMove = () => { if (window.location.hash !== currentHash) refreshed.close(); };
      const refreshed = openCertView(ctx, saved, () => window.removeEventListener('hashchange', onMove));
      if (refreshed) window.addEventListener('hashchange', onMove);
    });
  });
  view.root.querySelector('#cert-docs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-open-doc]');
    if (b) openDoc((cert.docs || [])[Number(b.dataset.openDoc)]);
  });
  view.root.querySelector('#cert-docs-btn')?.addEventListener('click', () => {
    openDocsManager({
      title: `مستندات الشهادة ${cert.certNo}`,
      docs: cert.docs || [],
      onSave: async (list) => {
        await ctx.store.update('subsidyCerts', cert.id, { docs: list });
        toast('تم حفظ المستندات', 'ok');
        ctx.refresh();
      }
    });
  });
  view.root.querySelector('[data-print-settle]').addEventListener('click', () => {
    printHTML(certSettlementDocument(cert, data), `استمارة تسوية ${cert.certNo}`);
  });
  return view;
}

function openCollectionForm(ctx, values = {}) {
  const data = ctx.data;
  const certs = (data.subsidyCerts || []).map((c) => c.certNo).filter(Boolean);
  return formModal({
    title: values.id ? 'تعديل تحصيل' : 'تسجيل تحصيل / سداد دعم',
    fields: [
      { name: 'certNo', label: 'رقم الشهادة الجمركية', required: true, placeholder: certs[0] || '' },
      { name: 'method', label: 'طريقة التحصيل / السداد', type: 'select', options: COLLECTION_METHODS },
      { name: 'chequeNo', label: 'رقم الشيك أو إيصال التحويل/الإيداع' },
      { name: 'bankName', label: 'اسم البنك أو جهة التحويل' },
      { name: 'date', label: 'تاريخ التحويل / الإيداع', type: 'date' },
      { name: 'amount', label: 'القيمة المحصلة (ج.م)', type: 'number', step: '0.01', required: true },
      { name: 'whtTax', label: 'ضريبة أ/ت/ص (ج.م)', type: 'number', step: '0.01' },
      { name: 'stampDuty', label: 'ضريبة الدمغة (ج.م)', type: 'number', step: '0.01' },
      { name: 'taxDebt', label: 'مديونية مصلحة الضرائب (ج.م)', type: 'number', step: '0.01' },
      { name: 'finExpense', label: 'مصروفات تمويلية (ج.م)', type: 'number', step: '0.01' },
      { name: 'notes', label: 'ملاحظات إضافية', type: 'textarea', span: 'full' }
    ],
    values: { method: COLLECTION_METHODS[0], date: todayISO(), ...values },
    submitLabel: 'حفظ التحصيل',
    onSubmit: async (vals) => {
      const breakdown = collectionBreakdown(vals);
      const payload = { ...vals, netAmount: breakdown.netAmount };
      if (values.id) await ctx.store.update('collections', values.id, payload);
      else await ctx.store.insert('collections', payload);
      toast(`تم الحفظ — صافي المحصل ${fmtEGP(breakdown.netAmount)}`, 'ok');
      ctx.refresh();
      return false;
    }
  });
}

function openTransferForm(ctx, values = {}) {
  return formModal({
    title: values.id ? 'تعديل تحويل عميل' : 'تسجيل تحويل من عميل',
    fields: [
      { name: 'clientName', label: 'اسم العميل', required: true },
      { name: 'invoiceNos', label: 'أرقام الفواتير (مفصولة بفاصلة)', span: 'full' },
      { name: 'certNos', label: 'أرقام الشهادات (مفصولة بفاصلة)', span: 'full' },
      { name: 'amount', label: 'قيمة التحويل', type: 'number', step: '0.01', required: true },
      { name: 'currency', label: 'العملة', type: 'select', options: SUBSIDY_CURRENCIES },
      { name: 'bankName', label: 'البنك' },
      { name: 'transferDate', label: 'تاريخ التحويل', type: 'date' },
      { name: 'receivedDate', label: 'تاريخ استلامه', type: 'date' },
      { name: 'notes', label: 'ملاحظات', type: 'textarea', span: 'full' }
    ],
    values: {
      currency: 'USD',
      invoiceNos: (values.invoiceNos || []).join('، '),
      certNos: (values.certNos || []).join('، '),
      ...values
    },
    submitLabel: 'حفظ التحويل',
    onSubmit: async (vals) => {
      const payload = {
        ...vals,
        invoiceNos: String(vals.invoiceNos || '').split(/[,،]/).map((s) => s.trim()).filter(Boolean),
        certNos: String(vals.certNos || '').split(/[,،]/).map((s) => s.trim()).filter(Boolean)
      };
      if (values.id) await ctx.store.update('transfers', values.id, payload);
      else await ctx.store.insert('transfers', payload);
      toast('تم حفظ التحويل', 'ok');
      ctx.refresh();
      return false;
    }
  });
}

function openClientForm(ctx, values = {}) {
  return formModal({
    title: values.id ? 'تعديل عميل' : 'تسجيل عميل',
    fields: [
      { name: 'name', label: 'اسم العميل', required: true },
      { name: 'country', label: 'بلد التصدير' },
      { name: 'notes', label: 'ملاحظات', type: 'textarea', span: 'full' }
    ],
    values,
    submitLabel: 'حفظ',
    onSubmit: async (vals) => {
      if (values.id) await ctx.store.update('subsidyClients', values.id, vals);
      else await ctx.store.insert('subsidyClients', vals);
      toast('تم الحفظ', 'ok');
      ctx.refresh();
      return false;
    }
  });
}

function openItemForm(ctx, values = {}) {
  return formModal({
    title: values.id ? 'تعديل صنف' : 'تسجيل صنف ونسب الدعم',
    fields: [
      { name: 'year', label: 'السنة المالية', type: 'select', required: true, options: yearOptions(systemYears(ctx.data)) },
      { name: 'code', label: 'كود الصنف', required: true },
      { name: 'name', label: 'اسم الصنف' },
      { name: 'localPercent', label: 'نسبة المكون المحلي %', type: 'number', step: '0.01' },
      { name: 'supportPercent', label: 'نسبة دعم مجلس الوزراء %', type: 'number', step: '0.01' }
    ],
    values: { year: new Date().getFullYear(), ...values },
    submitLabel: 'حفظ',
    onSubmit: async (vals) => {
      if (values.id) await ctx.store.update('subsidyItems', values.id, vals);
      else await ctx.store.insert('subsidyItems', vals);
      toast('تم الحفظ', 'ok');
      ctx.refresh();
      return false;
    }
  });
}

/* --------------------------------- الواجهة -------------------------------- */

export default {
  title: 'دعم الصادرات',
  subtitle: 'الشهادات الجمركية، التحصيلات، وتحويلات العملاء',

  actions() {
    const addLabel = { certs: 'شهادة جمركية', collections: 'تحصيل', transfers: 'تحويل', data: 'عميل' }[state.tab];
    const importBtn = `<button class="btn btn-ghost btn-sm" data-action="import">${icon('upload', 16)} استيراد Excel</button>
      <button class="btn btn-ghost btn-sm" data-action="template">${icon('download', 16)} قالب Excel</button>`;
    return `${importBtn}<button class="btn btn-primary btn-sm" data-action="add">${icon('plus', 16)} ${addLabel} جديد</button>`;
  },

  onAction(action, btn, ctx) {
    const pickIn = (o, keys) => {
      for (const k of keys) {
        const hit = Object.keys(o).find((h) => h.replace(/\s+/g, ' ').trim() === k);
        if (hit && String(o[hit]).trim() !== '') return String(o[hit]).trim();
      }
      return '';
    };

    if (action === 'template') {
      const tpl = TEMPLATES[state.tab] || TEMPLATES.certs;
      downloadTemplate(tpl.filename, tpl.columns, tpl.sample);
      return;
    }

    if (action === 'import' && state.tab === 'collections') {
      importModal({
        title: 'استيراد تحصيلات من Excel',
        template: TEMPLATES.collections,
        help: 'الأعمدة: رقم الشهادة، طريقة التحصيل، رقم الشيك أو الإيصال، البنك، التاريخ، القيمة المحصلة، ضريبة أ/ت/ص، ضريبة الدمغة، مديونية الضرائب، مصروفات تمويلية.',
        mapRow: (o) => {
          const certNo = pickIn(o, ['رقم الشهادة', 'رقم الشهادة الجمركية', 'certNo']);
          const amount = parseNum(pickIn(o, ['القيمة المحصلة', 'القيمة', 'amount']));
          if (!certNo || !amount) return null;
          const row = {
            certNo,
            method: pickIn(o, ['طريقة التحصيل', 'طريقة التحصيل / السداد', 'method']) || COLLECTION_METHODS[0],
            chequeNo: pickIn(o, ['رقم الشيك', 'الشيك / الإيصال', 'chequeNo']),
            bankName: pickIn(o, ['البنك', 'bankName']),
            date: pickIn(o, ['التاريخ', 'تاريخ التحويل', 'date']),
            amount,
            whtTax: parseNum(pickIn(o, ['ضريبة أ/ت/ص', 'whtTax'])),
            stampDuty: parseNum(pickIn(o, ['ضريبة الدمغة', 'stampDuty'])),
            taxDebt: parseNum(pickIn(o, ['مديونية الضرائب', 'taxDebt'])),
            finExpense: parseNum(pickIn(o, ['مصروفات تمويلية', 'finExpense'])),
            notes: pickIn(o, ['ملاحظات', 'notes'])
          };
          row.netAmount = collectionBreakdown(row).netAmount;
          return row;
        },
        onImport: async (records) => {
          await ctx.store.insertMany('collections', records);
          toast(`تم استيراد ${records.length} تحصيل`, 'ok');
          ctx.refresh();
        }
      });
      return;
    }

    if (action === 'import' && state.tab === 'transfers') {
      importModal({
        title: 'استيراد تحويلات عملاء من Excel',
        template: TEMPLATES.transfers,
        help: 'الأعمدة: العميل، أرقام الفواتير، أرقام الشهادات، القيمة، العملة، البنك، تاريخ التحويل، تاريخ الاستلام.',
        mapRow: (o) => {
          const clientName = pickIn(o, ['العميل', 'اسم العميل', 'clientName']);
          const amount = parseNum(pickIn(o, ['القيمة', 'قيمة التحويل', 'amount']));
          if (!clientName || !amount) return null;
          return {
            clientName,
            invoiceNos: pickIn(o, ['الفواتير', 'أرقام الفواتير', 'invoiceNos']).split(/[,،]/).map((x) => x.trim()).filter(Boolean),
            certNos: pickIn(o, ['الشهادات', 'أرقام الشهادات', 'certNos']).split(/[,،]/).map((x) => x.trim()).filter(Boolean),
            amount,
            currency: pickIn(o, ['العملة', 'currency']) || 'USD',
            bankName: pickIn(o, ['البنك', 'bankName']),
            transferDate: pickIn(o, ['تاريخ التحويل', 'transferDate']),
            receivedDate: pickIn(o, ['تاريخ الاستلام', 'receivedDate']),
            notes: pickIn(o, ['ملاحظات', 'notes'])
          };
        },
        onImport: async (records) => {
          await ctx.store.insertMany('transfers', records);
          toast(`تم استيراد ${records.length} تحويل`, 'ok');
          ctx.refresh();
        }
      });
      return;
    }

    if (action === 'import' && state.tab === 'data') {
      importModal({
        title: 'استيراد عملاء وأصناف من Excel',
        template: TEMPLATES.data,
        help: 'للعملاء: اسم العميل، بلد التصدير، ملاحظات. للأصناف: السنة المالية، كود الصنف، اسم الصنف، نسبة المكون المحلي %، نسبة دعم مجلس الوزراء %.',
        mapRow: (o) => {
          const name = pickIn(o, ['اسم العميل', 'العميل', 'name', 'clientName']);
          const code = pickIn(o, ['كود الصنف', 'code']);
          if (name && !code) {
            return {
              __coll: 'subsidyClients',
              name,
              country: pickIn(o, ['بلد التصدير', 'country']),
              notes: pickIn(o, ['ملاحظات', 'notes'])
            };
          }
          if (code) {
            return {
              __coll: 'subsidyItems',
              year: pickIn(o, ['السنة المالية', 'السنة', 'year']),
              code,
              name: pickIn(o, ['اسم الصنف', 'name']),
              localPercent: parseNum(pickIn(o, ['نسبة المكون المحلي %', 'المكون المحلي', 'localPercent'])),
              supportPercent: parseNum(pickIn(o, ['نسبة الدعم %', 'نسبة دعم مجلس الوزراء %', 'supportPercent']))
            };
          }
          return null;
        },
        onImport: async (records) => {
          const clients = records.filter((r) => r.__coll === 'subsidyClients').map(({ __coll, ...r }) => r);
          const items = records.filter((r) => r.__coll === 'subsidyItems').map(({ __coll, ...r }) => r);
          if (clients.length) await ctx.store.insertMany('subsidyClients', clients);
          if (items.length) await ctx.store.insertMany('subsidyItems', items);
          toast(`تم استيراد ${clients.length} عميل و${items.length} صنف`, 'ok');
          ctx.refresh();
        }
      });
      return;
    }

    if (action === 'import' && state.tab === 'certs') {
      const pick = (o, keys) => {
        for (const k of keys) {
          const hit = Object.keys(o).find((h) => h.replace(/\s+/g, ' ').trim() === k);
          if (hit && String(o[hit]).trim() !== '') return String(o[hit]).trim();
        }
        return '';
      };
      importModal({
        title: 'استيراد شهادات جمركية من Excel',
        template: TEMPLATES.certs,
        help: 'الأعمدة: رقم التسلسل، رقم الشهادة، تاريخ الشهادة، نهاية المهلة، العميل، بلد التصدير، رقم الفاتورة، القيمة، الكمية، العملة، سعر الصرف، الحالة.',
        mapRow: (o) => {
          const certNo = pick(o, ['رقم الشهادة', 'رقم الشهادة الجمركية', 'certNo']);
          if (!certNo) return null;
          const certDate = pick(o, ['تاريخ الشهادة', 'certDate']);
          const totForeign = parseNum(pick(o, ['قيمة الشهادة بالعملة', 'القيمة', 'totInvForeign']));
          const rate = parseNum(pick(o, ['سعر الصرف', 'exchangeRate']));
          const supportPct = parseNum(pick(o, ['نسبة دعم مجلس الوزراء %', 'نسبة الدعم %', 'supportPercent']));
          const totEGP = parseNum(pick(o, ['القيمة (ج.م)', 'قيمة الشهادة بالمصري', 'totInvEGP'])) || totForeign * rate;
          return {
            fileNo: pick(o, ['رقم التسلسل', 'م', 'fileNo']),
            certYear: pick(o, ['السنة', 'سنة الشهادة', 'certYear']) || (certDate ? certDate.slice(0, 4) : ''),
            certNo,
            certDate,
            deadlineDate: pick(o, ['نهاية المهلة القانونية', 'نهاية المهلة', 'deadlineDate']),
            clientName: pick(o, ['العميل', 'اسم العميل', 'clientName']),
            destCountry: pick(o, ['بلد التصدير', 'destCountry']),
            invNo: pick(o, ['رقم الفاتورة', 'invNo']),
            orderNo: pick(o, ['رقم الطلبية', 'orderNo']),
            totInvForeign: totForeign,
            totNetTon: parseNum(pick(o, ['الكمية (طن)', 'كمية الشهادة (طن)', 'totNetTon'])),
            currency: pick(o, ['العملة', 'نوع العملة', 'currency']) || 'USD',
            exchangeRate: rate,
            totInvEGP: Math.round(totEGP * 100) / 100,
            shippingType: pick(o, ['نظام الشحن', 'shippingType']),
            customOffice: pick(o, ['الجمرك', 'customOffice']),
            shippingPort: pick(o, ['ميناء الشحن', 'shippingPort']),
            blNo: pick(o, ['رقم بوليصة الشحن', 'البوليصة', 'blNo']),
            inwardNo: pick(o, ['رقم الملف الوارد', 'inwardNo']),
            councilFormNo: pick(o, ['رقم استمارة المجلس التصديري', 'استمارة المجلس', 'councilFormNo']),
            status: pick(o, ['الحالة', 'حالة الملف', 'status']),
            supportPercent: supportPct,
            items: [{
              code: pick(o, ['كود الصنف', 'itemCode']),
              netTon: parseNum(pick(o, ['الكمية (طن)', 'totNetTon'])),
              totalForeign: totForeign,
              localPercent: parseNum(pick(o, ['نسبة المكون المحلي %', 'localPercent'])),
              supportPercent: supportPct,
              totalEGP: Math.round(totEGP * 100) / 100,
              supportAmount: supportAmount(totEGP, supportPct)
            }]
          };
        },
        onImport: async (records) => {
          await ctx.store.insertMany('subsidyCerts', records);
          toast(`تم استيراد ${records.length} شهادة جمركية`, 'ok');
          ctx.refresh();
        }
      });
      return;
    }
    if (action !== 'add') return;
    if (state.tab === 'certs') openCertForm(ctx);
    else if (state.tab === 'collections') openCollectionForm(ctx);
    else if (state.tab === 'transfers') openTransferForm(ctx);
    else openClientForm(ctx);
  },

  render(root, ctx) {
    const data = ctx.data;
    if (ctx.params[0]) {
      const cert = (data.subsidyCerts || []).find((c) => String(c.id) === ctx.params[0]);
      if (cert) {
        const hash = window.location.hash;
        root.innerHTML = `<div class="card"><div class="card-body">
          <h2>الشهادة الجمركية ${esc(cert.certNo)}</h2>
          <div class="row" style="margin-top:12px">
            <button class="btn btn-primary" type="button" data-view-cert>عرض الشهادة</button>
            <a class="btn btn-ghost" href="#/subsidy">رجوع للشهادات الجمركية</a>
          </div></div></div>`;
        const show = () => {
          const view = openCertView(ctx, cert, () => window.removeEventListener('hashchange', closeIfMoved));
          const closeIfMoved = () => { if (window.location.hash !== hash) view.close(); };
          window.addEventListener('hashchange', closeIfMoved);
        };
        root.querySelector('[data-view-cert]').addEventListener('click', show);
        // لا نكرر نافذة التفاصيل عند تحديث البيانات في الخلفية.
        if (shownCertHash !== hash) { shownCertHash = hash; show(); }
        return;
      }
    }
    shownCertHash = null;
    const certs = data.subsidyCerts || [];
    const collections = data.collections || [];
    const supportTotal = certs.reduce((s, c) => s + certSupportTotal(c), 0);
    const collectedTotal = collections.reduce((s, c) => s + collectionBreakdown(c).netAmount, 0);

    root.innerHTML = `
      <div class="grid kpi" style="margin-bottom:14px">
        <div class="kpi-card"><div class="kpi-num">${certs.length}</div><div class="kpi-lbl">شهادات جمركية</div></div>
        <div class="kpi-card"><div class="kpi-num">${fmtNum(supportTotal)}</div><div class="kpi-lbl">إجمالي الدعم المستحق (ج.م)</div></div>
        <div class="kpi-card ok"><div class="kpi-num">${fmtNum(collectedTotal)}</div><div class="kpi-lbl">صافي المحصل (ج.م)</div></div>
        <div class="kpi-card warn"><div class="kpi-num">${fmtNum(Math.max(0, supportTotal - collectedTotal))}</div><div class="kpi-lbl">المتبقي للتحصيل (ج.م)</div></div>
      </div>

      <div class="card">
        <div class="card-body">
          <div class="row" style="gap:6px;margin-bottom:12px">
            ${[['certs', 'الشهادات الجمركية'], ['collections', 'التحصيلات'], ['transfers', 'تحويلات العملاء'], ['data', 'العملاء والأصناف']]
              .map(([id, label]) => `<button class="btn ${state.tab === id ? 'btn-primary' : 'btn-ghost'} btn-sm" data-tab="${id}">${esc(label)}</button>`).join('')}
          </div>
          <div class="filters">
            <div class="search-wrap">${icon('search', 16)}
              <input id="sub-q" type="search" placeholder="بحث نصي" value="${esc(state.q)}">
            </div>
          </div>
        </div>
        <div class="card-head" style="border-top:1px solid var(--line-soft)">
          <h2 id="sub-title"></h2><span class="hint" id="sub-hint"></span>
        </div>
        <div class="card-body tight" id="sub-table"></div>
      </div>`;

    const host = root.querySelector('#sub-table');
    const titleEl = root.querySelector('#sub-title');
    const hintEl = root.querySelector('#sub-hint');

    const paint = () => {
      if (state.tab === 'certs') {
        titleEl.textContent = 'سجل الشهادات الجمركية ودعم الصادرات';
        const rows = certs.filter((c) => !state.q || searchMatch([c.certNo, c.fileNo, c.clientName, c.invNo, c.blNo, c.orderNo, c.destCountry].join(' '), state.q));
        hintEl.textContent = `${rows.length} شهادة`;
        host.innerHTML = dataTable({
          columns: [
            { label: 'م', render: (r) => dash(r.fileNo) },
            { label: 'رقم الشهادة', render: (r) => `<span class="strong">${esc(r.certNo || '—')}</span>` },
            { label: 'التاريخ', render: (r) => esc(fmtDate(r.certDate)) },
            { label: 'العميل', render: (r) => esc(r.clientName || '—') },
            { label: 'بلد التصدير', render: (r) => esc(r.destCountry || '—') },
            { label: 'البوليصة', render: (r) => dash(r.blNo) },
            { label: 'القيمة (ج.م)', align: 'end', render: (r) => fmtNum(r.totInvEGP) },
            { label: 'الكمية (طن)', align: 'end', render: (r) => fmtQty(r.totNetTon) },
            {
              label: 'نهاية المهلة', render: (r) => {
                const d = daysUntil(r.deadlineDate);
                return `${esc(fmtDate(r.deadlineDate))}<div class="small">${pill(fmtDays(d), daysKind(d, 30))}</div>`;
              }
            },
            { label: 'الحالة', render: (r) => pill(r.status || '—', STATUS_KIND[r.status] || '') },
            { label: 'الدعم المستحق', align: 'end', render: (r) => fmtNum(certSupportTotal(r)) },
            { label: 'المحصل', align: 'end', render: (r) => fmtNum(collectedNetForCert(collections, r.certNo)) },
            { label: 'إجراءات', align: 'end', render: (r) => `<div class="row-actions">
                <button class="btn btn-ghost btn-sm" data-view="${esc(r.id)}">عرض</button>
                ${certificateLocked(r) ? pill('مقفولة', 'info') : `<button class="btn btn-ghost btn-sm" data-edit="${esc(r.id)}">تعديل</button>
                <button class="btn btn-danger btn-sm" data-del="${esc(r.id)}">حذف</button>`}
              </div>` }
          ],
          rows,
          selectable: true,
          bulkCollection: 'subsidyCerts',
          bulkNoun: 'شهادة جمركية',
          bulkNote: 'التحصيلات المرتبطة بها لن تُحذف تلقائيًا.',
          empty: 'لا توجد شهادات جمركية مسجلة'
        });
      } else if (state.tab === 'collections') {
        titleEl.textContent = 'التحصيلات والخصومات';
        const rows = collections.filter((c) => !state.q || searchMatch([c.certNo, c.chequeNo, c.bankName].join(' '), state.q));
        hintEl.textContent = `${rows.length} تحصيل`;
        host.innerHTML = dataTable({
          columns: [
            { label: 'رقم الشهادة', render: (r) => esc(r.certNo || '—') },
            { label: 'طريقة التحصيل', render: (r) => esc(r.method || '—') },
            { label: 'الشيك / الإيصال', render: (r) => dash(r.chequeNo) },
            { label: 'البنك', render: (r) => esc(r.bankName || '—') },
            { label: 'التاريخ', render: (r) => esc(fmtDate(r.date)) },
            { label: 'القيمة', align: 'end', render: (r) => fmtNum(r.amount) },
            { label: 'إجمالي الخصومات', align: 'end', render: (r) => fmtNum(collectionBreakdown(r).deductions) },
            { label: 'صافي المحصل', align: 'end', render: (r) => `<span class="strong">${fmtNum(collectionBreakdown(r).netAmount)}</span>` },
            { label: 'إجراءات', align: 'end', render: (r) => `<div class="row-actions">
                <button class="btn btn-ghost btn-sm" data-edit="${esc(r.id)}">تعديل</button>
                <button class="btn btn-danger btn-sm" data-del="${esc(r.id)}">حذف</button>
              </div>` }
          ],
          rows,
          selectable: true,
          bulkCollection: 'collections',
          bulkNoun: 'تحصيل',
          empty: 'لا توجد تحصيلات مسجلة'
        });
      } else if (state.tab === 'transfers') {
        titleEl.textContent = 'تحويلات العملاء';
        const rows = (data.transfers || []).filter((t) => !state.q || searchMatch([t.clientName, (t.invoiceNos || []).join(' '), t.bankName].join(' '), state.q));
        hintEl.textContent = `${rows.length} تحويل`;
        host.innerHTML = dataTable({
          columns: [
            { label: 'العميل', render: (r) => esc(r.clientName || '—') },
            { label: 'الفواتير', render: (r) => esc((r.invoiceNos || []).join('، ') || '—') },
            { label: 'الشهادات', render: (r) => esc((r.certNos || []).join('، ') || '—') },
            { label: 'القيمة', align: 'end', render: (r) => `${fmtNum(r.amount)} ${esc(r.currency || '')}` },
            { label: 'البنك', render: (r) => esc(r.bankName || '—') },
            { label: 'تاريخ التحويل', render: (r) => esc(fmtDate(r.transferDate)) },
            { label: 'تاريخ الاستلام', render: (r) => esc(fmtDate(r.receivedDate)) },
            { label: 'المستندات', render: (r) => `<span class="small">${(r.docs || []).length ? `${(r.docs || []).length} مستند` : '—'}</span>` },
            { label: 'إجراءات', align: 'end', render: (r) => `<div class="row-actions">
                <button class="btn btn-ghost btn-sm" data-docs="${esc(r.id)}">مستندات</button>
                <button class="btn btn-ghost btn-sm" data-edit="${esc(r.id)}">تعديل</button>
                <button class="btn btn-danger btn-sm" data-del="${esc(r.id)}">حذف</button>
              </div>` }
          ],
          rows,
          selectable: true,
          bulkCollection: 'transfers',
          bulkNoun: 'تحويل',
          empty: 'لا توجد تحويلات مسجلة'
        });
      } else {
        titleEl.textContent = 'دليل العملاء والأصناف ونسب الدعم';
        const clients = data.subsidyClients || [];
        const items = (data.subsidyItems || []).slice().sort((a, b) => String(b.year).localeCompare(String(a.year)));
        hintEl.textContent = `${clients.length} عميل — ${items.length} صنف`;
        host.innerHTML = `
          <div style="padding:14px 16px">
            <div class="row between" style="margin-bottom:8px">
              <h3 class="section-title" style="margin:0">العملاء</h3>
              <button class="btn btn-ghost btn-sm" data-add="client">${icon('plus', 14)} عميل</button>
            </div>
            ${dataTable({
              columns: [
                { label: 'اسم العميل', render: (r) => `<span class="strong">${esc(r.name)}</span>` },
                { label: 'بلد التصدير', render: (r) => esc(r.country || '—') },
                { label: 'ملاحظات', render: (r) => esc(r.notes || '—') },
                { label: '', align: 'end', render: (r) => `<div class="row-actions">
                    <button class="btn btn-ghost btn-sm" data-edit-client="${esc(r.id)}">تعديل</button>
                    <button class="btn btn-danger btn-sm" data-del-client="${esc(r.id)}">حذف</button>
                  </div>` }
              ],
              rows: clients,
              selectable: true,
              bulkCollection: 'subsidyClients',
              bulkNoun: 'عميل',
              empty: 'لا يوجد عملاء'
            })}
            <div class="row between" style="margin:18px 0 8px">
              <h3 class="section-title" style="margin:0">الأصناف ونسب الدعم حسب السنة المالية</h3>
              <button class="btn btn-ghost btn-sm" data-add="item">${icon('plus', 14)} صنف</button>
            </div>
            ${dataTable({
              columns: [
                { label: 'السنة المالية', render: (r) => esc(r.year || '—') },
                { label: 'كود الصنف', render: (r) => `<span class="strong">${esc(r.code || '—')}</span>` },
                { label: 'اسم الصنف', render: (r) => esc(r.name || '—') },
                { label: 'المكون المحلي %', align: 'end', render: (r) => fmtNum(r.localPercent) },
                { label: 'نسبة الدعم %', align: 'end', render: (r) => fmtNum(r.supportPercent) },
                { label: '', align: 'end', render: (r) => `<div class="row-actions">
                    <button class="btn btn-ghost btn-sm" data-edit-item="${esc(r.id)}">تعديل</button>
                    <button class="btn btn-danger btn-sm" data-del-item="${esc(r.id)}">حذف</button>
                  </div>` }
              ],
              rows: items,
              selectable: true,
              bulkCollection: 'subsidyItems',
              bulkNoun: 'صنف',
              empty: 'لا توجد أصناف مسجلة'
            })}
          </div>`;
      }
    };

    paint();
    const bindActions = () => bindBulk({ root, ctx, labels: bulkLabels('subsidy', data),
      canRemove: (collection, id) => collection !== 'subsidyCerts' || !certificateLocked(ctx.store.find(collection, id)) });
    bindActions();

    root.querySelectorAll('[data-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.tab = btn.dataset.tab;
        this.render(root, ctx);
      });
    });

    const q = root.querySelector('#sub-q');
    q.addEventListener('input', debounce(() => { state.q = q.value.trim(); withFocusKept(() => { paint(); bindActions(); })(); }, 220));

    host.addEventListener('click', async (e) => {
      const target = e.target.closest('[data-edit],[data-del],[data-view],[data-docs],[data-edit-client],[data-del-client],[data-edit-item],[data-del-item],[data-add]');
      if (!target) return;
      const d = target.dataset;
      if (d.add === 'client') return openClientForm(ctx);
      if (d.add === 'item') return openItemForm(ctx);
      if (d.view) openCertView(ctx, data.subsidyCerts.find((c) => c.id === d.view));
      if (d.docs) {
        const row = (data.transfers || []).find((t) => t.id === d.docs);
        openDocsManager({
          title: `مستندات التحويل ${row.clientName || ''}`,
          docs: row.docs || [],
          onSave: async (list) => {
            await ctx.store.update('transfers', row.id, { docs: list });
            toast('تم حفظ المستندات', 'ok');
            ctx.refresh();
          }
        });
      }
      if (d.edit) openCertForm(ctx, data.subsidyCerts.find((c) => c.id === d.edit));
      if (d.editClient) openClientForm(ctx, data.subsidyClients.find((c) => c.id === d.editClient));
      if (d.editItem) openItemForm(ctx, data.subsidyItems.find((c) => c.id === d.editItem));
      if (d.del) {
        const row = data.subsidyCerts.find((c) => c.id === d.del);
        if (await confirmAction({ title: 'حذف شهادة', message: `سيتم حذف الشهادة ${row.certNo}.`, confirmLabel: 'حذف', danger: true })) {
          try { await ctx.store.remove('subsidyCerts', row.id); }
          catch (err) { toast(err.message || 'تعذر الحذف', 'err'); return; }
          toast('تم الحذف', 'ok');
          ctx.refresh();
        }
      }
      if (d.delClient) {
        const row = data.subsidyClients.find((c) => c.id === d.delClient);
        if (await confirmAction({ title: 'حذف عميل', message: `سيتم حذف ${row.name}.`, confirmLabel: 'حذف', danger: true })) {
          await ctx.store.remove('subsidyClients', row.id);
          ctx.refresh();
        }
      }
      if (d.delItem) {
        const row = data.subsidyItems.find((c) => c.id === d.delItem);
        if (await confirmAction({ title: 'حذف صنف', message: `سيتم حذف ${row.code}.`, confirmLabel: 'حذف', danger: true })) {
          await ctx.store.remove('subsidyItems', row.id);
          ctx.refresh();
        }
      }
    });
  }
};
