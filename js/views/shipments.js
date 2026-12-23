/**
 * سجل الشحنات — من التسجيل حتى الإفراج، ومفتاح الربط بشهادة الوارد.
 */
import {
  fmtDate, fmtNum, fmtEGP, fmtQty, fmtDays, daysKind, daysUntil, docProgress,
  fileChain, parseNum, costTotals
} from '../calc.js';
import {
  SHIPMENT_TYPES, SHIPMENT_STATUS, INCOTERMS, PORTS, CURRENCIES, DOCUMENTS
} from '../schema.js';
import {
  icon, esc, pill, dash, dataTable, bindRowClicks, formModal, confirmAction, toast,
  exportXLSX, searchMatch, debounce, bindBulk, openDocsManager, docsBadges, openDoc, withFocusKept
} from '../ui.js';
import { openInboundForm } from './inbounds.js';
import { acidRegistryFields, nafezaRawFields } from '../nafeza.js';
import { openNafezaImport } from './nafeza-import.js';
import { acidNumber, attachShipmentCertificate, clearShipmentLink, findAcidShipments, inboundRoute, shipmentCertificates } from './shipment-links.js';
import { bindAcidAutofill, shipmentFormValues } from '../acid-autofill.js';
import { certificateHash } from '../certificate-qr.js';

const PAGE_SIZE = 60;
const selectedShipments = new Set();
const state = { q: '', status: '', type: '', page: 0 };

const STATUS_KIND = {
  'قيد الشحن': 'muted',
  'تحت التخليص': 'info',
  'عرض رقابي': 'warn',
  'مفرج عنها': 'ok',
  'تم الإغلاق': 'muted'
};

function shipmentFields(values, data = {}) {
  const officeOptions = (data.offices || [])
    .slice().sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'ar'))
    .map((o) => ({ value: o.id, label: o.name }));
  return [
    { name: 'code', label: 'رقم الشحنة', required: true, placeholder: 'SH-2026-001' },
    { name: 'type', label: 'نوع العملية', type: 'select', options: [...new Set([...SHIPMENT_TYPES, ...(values.type ? [values.type] : [])])], allowBlank: !values.id || !!values.nafeza },
    { name: 'party', label: 'المورد / العميل', required: !values.nafeza },
    { name: 'acid', label: 'رقم ACID' },
    { name: 'bl', label: 'رقم البوليصة' },
    { name: 'inco', label: 'شرط التسليم', type: 'select', options: INCOTERMS, allowBlank: !values.id || !!values.nafeza },
    { name: 'port', label: 'الميناء / المنفذ', type: 'select', options: [...new Set([...PORTS, ...(values.port ? [values.port] : [])])], allowBlank: true, blankLabel: 'اختر الميناء' },
    { name: 'eta', label: 'تاريخ الوصول (ETA)', type: 'date' },
    { name: 'free', label: 'نهاية فترة السماح', type: 'date' },
    { name: 'status', label: 'حالة الشحنة', type: 'select', options: SHIPMENT_STATUS, allowBlank: !values.id || !!values.nafeza, blankLabel: values.nafeza?.raw?.status || 'غير محددة' },
    { name: 'officeId', label: 'مكتب التخليص', type: 'select', options: officeOptions, allowBlank: true, blankLabel: 'اختر المكتب' },
    { name: 'broker', label: 'المخلص المسؤول' },
    { name: 'goods', label: 'وصف البضاعة' },
    { name: 'invoiceValue', label: 'قيمة الفاتورة', type: 'number', step: '0.01' },
    { name: 'currency', label: 'العملة', type: 'select', options: CURRENCIES, allowBlank: !values.id || !!values.nafeza },
    { name: 'declaration', label: 'رقم البيان الجمركي' },
    { name: 'releaseDate', label: 'تاريخ الإفراج', type: 'date' },
    { name: 'notes', label: 'ملاحظات', type: 'textarea', span: 'full' }
  ];
}

function openShipmentForm(ctx, values = {}) {
  const data = ctx.data;
  const fields = shipmentFields(values, data);
  let existingId = '';
  return formModal({
    title: values.id ? `تعديل الشحنة ${values.code || ''}` : 'تسجيل شحنة جديدة',
    fields,
    values,
    submitLabel: values.id ? 'حفظ التعديل' : 'حفظ الشحنة',
    onReady: (modal) => {
      if (values.id) return; // لا تنسخ حقول شحنة على سجل مختلف أثناء تعديله.
      const acid = modal.root.querySelector('#f_acid');
      const status = document.createElement('div'); status.className = 'small muted'; status.setAttribute('role','status'); acid.after(status);
      const autofill = bindAcidAutofill(modal.root, fields.map((f) => f.name).filter((name) => name !== 'acid'));
      function resolve() {
        const matches = findAcidShipments(ctx.store.state, acid.value);
        existingId = matches.length === 1 ? matches[0].id : '';
        autofill.apply(existingId ? shipmentFormValues(matches[0]) : null);
        status.textContent = existingId ? 'الشحنة دي مسجلة بالفعل. الحفظ هنا هيحدّث نفس السجل، مش هيضيف نسخة.' : matches.length ? 'أكتر من شحنة بنفس رقم ACID. راجع السجل قبل الحفظ.' : '';
      }
      acid.addEventListener('input',resolve); resolve();
    },
    onSubmit: async (vals, helpers) => {
      const matches = findAcidShipments(ctx.store.state, vals.acid);
      if (matches.length > 1 || (values.id && matches.some((row) => row.id !== values.id)) || (!values.id && matches.length === 1 && matches[0].id !== existingId)) {
        helpers.error('رقم ACID مرتبط بشحنة أخرى. افتح بيانات الشحنة من السجل.');
        return true;
      }
      if (!values.id && existingId && (matches.length !== 1 || matches[0].id !== existingId)) {
        helpers.error('الشحنة المطابقة اتغيرت أثناء فتح النموذج. راجع الرقم من جديد.');
        return true;
      }
      const targetId = values.id || existingId;
      const dup = (data.shipments || []).find((s) => s.id !== targetId && String(s.code).trim() === String(vals.code).trim());
      if (dup) {
        helpers.error(`رقم الشحنة (${vals.code}) مسجل مسبقًا.`);
        return true;
      }
      const pickedOffice = (data.offices || []).find((o) => o.id === String(vals.officeId || ''));
      const officePatch = pickedOffice
        ? { officeId: pickedOffice.id, broker: pickedOffice.name }
        : { officeId: '', broker: vals.broker };
      Object.assign(vals, officePatch);
      if (targetId) {
        if (values.id && acidNumber(values.acid) !== acidNumber(vals.acid) && shipmentCertificates(data, values.id).length) {
          helpers.error('الشحنة مرتبطة بشهادات وارد. فك الربط الأول قبل تغيير رقم ACID.');
          return true;
        }
        if (ctx.store.find('shipments', targetId)?.invoiceValue === null && vals.invoiceValue === 0 && !helpers.formEl.querySelector('#f_invoiceValue')?.value) vals.invoiceValue = null;
        await ctx.store.update('shipments', targetId, vals);
        toast('تم حفظ التعديل', 'ok');
      } else {
        await ctx.store.insert('shipments', { ...vals, docs: {} });
        toast('تم تسجيل الشحنة', 'ok');
      }
      ctx.refresh();
      return false;
    }
  });
}

function filtered(data) {
  return (data.shipments || []).filter((s) => {
    if (state.status && s.status !== state.status) return false;
    if (state.type && s.type !== state.type) return false;
    if (state.q) {
      const hay = [s.code, s.party, s.acid, s.bl, s.port, s.broker, s.goods, s.declaration, s.customsOffice, s.invoiceNo, s.nafeza?.raw?.status, s.preAcid, s.importerName].join(' ');
      if (!searchMatch(hay, state.q)) return false;
    }
    return true;
  }).sort((a, b) => String(a.eta || '').localeCompare(String(b.eta || '')));
}

export default {
  title: 'الشحنات',
  subtitle: 'سجل الشحنات من التسجيل حتى الإفراج',

  actions(params, data) {
    if (params[0]) {
      selectedShipments.clear();
      return `<a class="btn btn-ghost btn-sm" href="#/shipments">← القائمة</a>`;
    }
    return `<button class="btn btn-soft btn-sm" data-action="nafeza">${icon('upload', 16)} استيراد من نافذة</button>
      <button class="btn btn-ghost btn-sm" data-action="export">${icon('download', 16)} تصدير Excel</button>
      <button class="btn btn-primary btn-sm" data-action="add">${icon('plus', 16)} شحنة جديدة</button>`;
  },

  onAction(action, btn, ctx) {
    if (action === 'add') openShipmentForm(ctx);
    if (action === 'nafeza') openNafezaImport(ctx);
    if (action === 'export') {
      const rows = [['رقم الشحنة', 'نوع العملية', 'المورد / العميل', 'ACID', 'البوليصة', 'شرط التسليم', 'الميناء', 'الوصول', 'نهاية فترة السماح', 'الحالة', 'المخلص', 'قيمة الفاتورة', 'العملة', 'رقم البيان', 'ملاحظات']];
      (ctx.data.shipments || []).forEach((s) => {
        rows.push([s.code, s.type, s.party, s.acid, s.bl, s.inco, s.port, fmtDate(s.eta), fmtDate(s.free), s.status, s.broker, parseNum(s.invoiceValue), s.currency, s.declaration, s.notes]);
      });
      exportXLSX('الشحنات.xlsx', [{ name: 'الشحنات', rows }]);
    }
  },

  render(root, ctx) {
    if (ctx.params[0]) {
      renderShipmentDetail(root, ctx, ctx.params[0]);
      return;
    }
    const data = ctx.data;
    const matches = filtered(data);
    const pages = Math.max(1, Math.ceil(matches.length / PAGE_SIZE));
    state.page = Math.min(state.page, pages - 1);
    const rows = matches.slice(state.page * PAGE_SIZE, (state.page + 1) * PAGE_SIZE);

    root.innerHTML = `
      <div class="card">
        <div class="card-body">
          <div class="filters">
            <div class="search-wrap">${icon('search', 16)}
              <input id="sh-q" type="search" placeholder="ابحث برقم الشحنة أو ACID أو البوليصة أو المورد" value="${esc(state.q)}">
            </div>
            <select id="sh-status"><option value="">كل الحالات</option>
              ${SHIPMENT_STATUS.map((s) => `<option value="${esc(s)}" ${state.status === s ? 'selected' : ''}>${esc(s)}</option>`).join('')}
            </select>
            <select id="sh-type"><option value="">كل العمليات</option>
              ${SHIPMENT_TYPES.map((s) => `<option value="${esc(s)}" ${state.type === s ? 'selected' : ''}>${esc(s)}</option>`).join('')}
            </select>
          </div>
        </div>
        <div class="card-head" style="border-top:1px solid var(--line-soft)">
          <h2>سجل الشحنات</h2>
          <span class="hint">${matches.length} شحنة</span>
        </div>
        <div class="card-body tight" id="sh-table"></div>
        ${pages > 1 ? `<div class="card-body row" data-shipment-pager>
          <button type="button" class="btn btn-soft btn-sm" data-shipment-page="-1" ${state.page === 0 ? 'disabled' : ''}>السابق</button>
          <span class="small">صفحة ${state.page + 1} من ${pages} · تحديد الكل يشمل كل نتائج البحث</span>
          <button type="button" class="btn btn-soft btn-sm" data-shipment-page="1" ${state.page + 1 >= pages ? 'disabled' : ''}>التالي</button>
        </div>` : ''}
      </div>`;

    const table = root.querySelector('#sh-table');
    table.innerHTML = dataTable({
      columns: [
        { label: 'رقم الشحنة', render: (r) => `<a href="#/shipments/${esc(r.id)}" class="strong">${esc(r.code || '—')}</a>` },
        { label: 'النوع', render: (r) => esc(r.type || '—') },
        { label: 'المورد / العميل', render: (r) => esc(r.party || '—') },
        { label: 'ACID', render: (r) => dash(r.acid) },
        { label: 'البوليصة', render: (r) => dash(r.bl) },
        { label: 'الميناء', render: (r) => esc(r.port || '—') },
        { label: 'الوصول', render: (r) => esc(fmtDate(r.eta)) },
        {
          label: 'نهاية السماح', render: (r) => {
            const d = daysUntil(r.free);
            return `${esc(fmtDate(r.free))}<div class="small">${pill(fmtDays(d), daysKind(d))}</div>`;
          }
        },
        { label: 'الحالة', render: (r) => `${pill(r.status || r.nafeza?.raw?.status || '—', STATUS_KIND[r.status] || '')}
          ${r.status && r.nafeza?.raw?.status ? `<div class="small muted">نافذة: ${esc(r.nafeza.raw.status)}</div>` : ''}` },
        { label: 'المخلص', render: (r) => esc(r.broker || '—') },
        { label: 'مرفقات', align: 'end', render: (r) => `<button class="btn btn-ghost btn-sm" data-files="${esc(r.id)}">${(r.files || []).length ? `${(r.files || []).length} ملف` : 'إضافة'}</button>` },
        { label: 'إجراءات', align: 'end', render: (r) => `<div class="row-actions">
            <button class="btn btn-ghost btn-sm" data-edit="${esc(r.id)}">تعديل</button>
            <button class="btn btn-danger btn-sm" data-del="${esc(r.id)}">حذف</button>
          </div>` }
      ],
      rows,
      selectable: true,
      bulkCollection: 'shipments',
      bulkNoun: 'شحنة',
      bulkNote: 'شهادات الوارد المرتبطة بها لن تُحذف.',
      empty: 'لا توجد شحنات مسجلة'
    });
    bindBulk({ root, ctx, selection: selectedShipments, scopeIds: matches.map((row) => row.id) });

    bindRowClicks(table, rows, (row) => ctx.go(`#/shipments/${row.id}`));
    table.addEventListener('click', async (e) => {
      const edit = e.target.closest('[data-edit]');
      const del = e.target.closest('[data-del]');
      const filesBtn = e.target.closest('[data-files]');
      if (filesBtn) {
        e.stopPropagation();
        openShipmentDocs(ctx, data.shipments.find((s) => s.id === filesBtn.dataset.files));
        return;
      }
      if (edit) {
        e.stopPropagation();
        openShipmentForm(ctx, data.shipments.find((s) => s.id === edit.dataset.edit));
      }
      if (del) {
        e.stopPropagation();
        const row = data.shipments.find((s) => s.id === del.dataset.del);
        if (await confirmAction({ title: 'حذف شحنة', message: `سيتم حذف الشحنة ${row.code}. شهادات الوارد المرتبطة بها لن تُحذف.`, confirmLabel: 'حذف', danger: true })) {
          await ctx.store.remove('shipments', row.id);
          toast('تم الحذف', 'ok');
          ctx.refresh();
        }
      }
    });

    root.querySelectorAll('[data-shipment-page]').forEach((btn) => btn.addEventListener('click', () => {
      state.page += Number(btn.dataset.shipmentPage);
      this.render(root, ctx);
      root.querySelector('.card')?.scrollIntoView({block: 'start'});
    }));
    const q = root.querySelector('#sh-q');
    q.addEventListener('input', debounce(() => { state.q = q.value.trim(); state.page = 0; selectedShipments.clear(); withFocusKept(() => this.render(root, ctx))(); }, 220));
    root.querySelector('#sh-status').addEventListener('change', (e) => { state.status = e.target.value; state.page = 0; selectedShipments.clear(); this.render(root, ctx); });
    root.querySelector('#sh-type').addEventListener('change', (e) => { state.type = e.target.value; state.page = 0; selectedShipments.clear(); this.render(root, ctx); });
  }
};

export function openShipmentDocs(ctx, shipment) {
  if (!shipment) return;
  openDocsManager({
    title: `مرفقات الشحنة ${shipment.code || ''}`,
    docs: shipment.files || [],
    onSave: async (list) => {
      await ctx.store.update('shipments', shipment.id, { files: list });
      toast('تم حفظ المرفقات', 'ok');
      ctx.refresh();
    }
  });
}

/* ------------------------------- شاشة التفاصيل ---------------------------- */

function renderShipmentDetail(root, ctx, id) {
  const data = ctx.data;
  const shipment = (data.shipments || []).find((s) => s.id === id);
  if (!shipment) {
    root.innerHTML = `<div class="card"><div class="card-body">الشحنة غير موجودة. <a href="#/shipments">رجوع</a></div></div>`;
    return;
  }
  const original = nafezaRawFields(shipment);
  const registry = acidRegistryFields(shipment);
  const linkedInbounds = shipmentCertificates(data, id);
  // احتفظ بحسابات السلسلة كما هي، واعرض السجلات المرتبطة صراحةً فقط.
  const chain = fileChain({ ...data, inbounds: linkedInbounds }, id);
  const docs = docProgress(shipment);
  const freeDays = daysUntil(shipment.free);

  const chainRows = [];
  (chain ? chain.inbounds : []).forEach((s) => {
    chainRows.push({
      step: 'شهادة وارد',
      ref: s.inbound.certNo,
      detail: `${fmtQty(s.qty)} طن — ${s.inbound.materialName || ''}`,
      amount: `${fmtNum(s.remainingTax)} ج.م ضمان معلق`,
      href: inboundRoute(s.inbound.id)
    });
  });
  (chain ? chain.outbounds : []).forEach((o) => {
    chainRows.push({
      step: 'شهادة صادر / تسوية',
      ref: o.certNo,
      detail: `${fmtQty(o.allocations.reduce((s, a) => s + parseNum(a.totalUsed), 0))} طن مخصومة`,
      amount: `${fmtNum(o.refund)} ج.م مستردة`,
      href: certificateHash('outbounds', o.id)
    });
  });
  (chain ? chain.certs : []).forEach((c) => {
    chainRows.push({
      step: 'شهادة جمركية / دعم',
      ref: c.cert.certNo,
      detail: `${c.cert.clientName || ''} — ${c.cert.status || ''}`,
      amount: `${fmtNum(c.collected)} ج.م محصل`,
      href: certificateHash('subsidy', c.cert.id)
    });
  });

  root.innerHTML = `
    <div class="row between" style="margin-bottom:12px">
      <a class="btn btn-ghost btn-sm" href="#/shipments">← رجوع للشحنات</a>
      <div class="row">
        <button class="btn btn-ghost btn-sm" data-act="edit">${icon('edit', 16)} تعديل</button>
        <button class="btn btn-ghost btn-sm" data-act="files">${icon('file', 16)} المرفقات${(shipment.files || []).length ? ` (${(shipment.files || []).length})` : ''}</button>
        <button class="btn btn-ghost btn-sm" data-act="print">${icon('print', 16)} طباعة</button>
        <button class="btn btn-danger btn-sm" data-act="del">${icon('trash', 16)} حذف</button>
      </div>
    </div>

    <div class="grid kpi" style="margin-bottom:14px">
      <div class="kpi-card"><div class="kpi-num">${esc(shipment.status || shipment.nafeza?.raw?.status || '—')}</div><div class="kpi-lbl">حالة الشحنة</div><div class="kpi-sub">${shipment.nafeza?.raw?.status ? `نافذة: ${esc(shipment.nafeza.raw.status)}` : esc(shipment.type || '')}</div></div>
      <div class="kpi-card ${freeDays !== null && freeDays <= 7 ? 'danger' : ''}"><div class="kpi-num">${freeDays === null ? '—' : fmtDays(freeDays)}</div><div class="kpi-lbl">المتبقي على نهاية فترة السماح</div><div class="kpi-sub">${esc(fmtDate(shipment.free))}</div></div>
      <div class="kpi-card"><div class="kpi-num">${docs.done}/${docs.total}</div><div class="kpi-lbl">مستندات مكتملة</div><div class="kpi-sub">${docs.complete ? 'الملف كامل' : 'ناقص مستندات'}</div></div>
      <div class="kpi-card"><div class="kpi-num">${fmtNum(chain ? chain.costs.total : 0)}</div><div class="kpi-lbl">إجمالي التكاليف الفعلية</div><div class="kpi-sub">${chain && chain.costs.count ? `${chain.costs.count} سجل عهدة` : 'لا توجد عهدة مسجلة'}</div></div>
    </div>

    <div class="grid two">
      <div class="card">
        <div class="card-head"><h2>بيانات الشحنة</h2></div>
        <div class="card-body">
          <dl class="dl">
            <div><dt>رقم الشحنة</dt><dd>${dash(shipment.code)}</dd></div>
            <div><dt>نوع العملية</dt><dd>${dash(shipment.type)}</dd></div>
            <div><dt>المورد / العميل</dt><dd>${dash(shipment.party)}</dd></div>
            <div><dt>رقم ACID</dt><dd>${dash(shipment.acid)}</dd></div>
            ${registry.length ? `<div><dt>Pre-ACID</dt><dd>${dash(shipment.preAcid)}</dd></div>
              <div><dt>نوع الشحن</dt><dd>${dash(shipment.shipmentType)}</dd></div>
              <div><dt>المستورد</dt><dd>${dash(shipment.importerName)}</dd></div>
              <div><dt>رقم مقدم البيان</dt><dd>${dash(shipment.declarantNo)}</dd></div>
              <div><dt>تاريخ إنشاء طلب ACID</dt><dd>${dash(shipment.nafezaCreatedDate)}</dd></div>
              <div><dt>أنشأه</dt><dd>${dash(shipment.nafezaCreatedBy)}</dd></div>` : ''}
            <div><dt>رقم البوليصة</dt><dd>${dash(shipment.bl)}</dd></div>
            <div><dt>شرط التسليم</dt><dd>${dash(shipment.inco)}</dd></div>
            <div><dt>الميناء / المنفذ</dt><dd>${dash(shipment.port)}</dd></div>
            <div><dt>تاريخ الوصول (ETA)</dt><dd>${esc(fmtDate(shipment.eta))}</dd></div>
            ${original.length ? `<div><dt>جمرك الوصول</dt><dd>${dash(shipment.customsOffice)}</dd></div>
              <div><dt>ميناء الوصول</dt><dd>${dash(shipment.arrivalPort)}</dd></div>
              <div><dt>ميناء الشحن</dt><dd>${dash(shipment.shippingPort)}</dd></div>
              <div><dt>تاريخ الشحن</dt><dd>${dash(shipment.shippingDate)}</dd></div>
              <div><dt>تاريخ الفاتورة</dt><dd>${dash(shipment.invoiceDate)}</dd></div>
              <div><dt>رقم الفاتورة</dt><dd>${dash(shipment.invoiceNo)}</dd></div>
              <div><dt>قيمة الشحنة (نافذة)</dt><dd>${shipment.shipmentValue == null ? dash('') : fmtNum(shipment.shipmentValue)}</dd></div>
              <div><dt>المبلغ المطلوب سداده</dt><dd>${shipment.amountDue == null ? dash('') : fmtNum(shipment.amountDue)}</dd></div>` : ''}
            <div><dt>نهاية فترة السماح</dt><dd>${esc(fmtDate(shipment.free))}</dd></div>
            <div><dt>المخلص المسؤول</dt><dd>${dash(shipment.broker)}</dd></div>
            <div><dt>وصف البضاعة</dt><dd>${dash(shipment.goods)}</dd></div>
            <div><dt>قيمة الفاتورة</dt><dd>${shipment.invoiceValue === null ? dash('') : fmtNum(shipment.invoiceValue)} ${esc(shipment.currency || '')}</dd></div>
            <div><dt>رقم البيان الجمركي</dt><dd>${dash(shipment.declaration)}</dd></div>
            <div><dt>تاريخ الإفراج</dt><dd>${esc(fmtDate(shipment.releaseDate))}</dd></div>
          </dl>
          ${shipment.notes ? `<div class="divider"></div><p class="small muted">${esc(shipment.notes)}</p>` : ''}
          ${shipment.nafezaNotes ? `<div class="divider"></div><p class="small nafeza-notes">${esc(shipment.nafezaNotes)}</p>` : ''}
        </div>
      </div>

      <div class="card">
        <div class="card-head"><h2>المستندات</h2><span class="hint">${docs.done} من ${docs.total}</span></div>
        <div class="card-body">
          ${DOCUMENTS.map((docName) => `
            <label class="check-row" style="padding:7px 0;border-bottom:1px dashed var(--line-soft)">
              <input type="checkbox" data-doc="${esc(docName)}" ${shipment.docs && shipment.docs[docName] ? 'checked' : ''}>
              <span>${esc(docName)}</span>
            </label>`).join('')}
          <div class="divider"></div>
          <div class="row between" style="margin-bottom:8px">
            <strong class="small">مرفقات الملف (صور وفواتير وروابط)</strong>
            <button class="btn btn-ghost btn-sm" data-act="files">${icon('file', 16)} إدارة المرفقات</button>
          </div>
          <div class="row" style="gap:8px;flex-wrap:wrap">${docsBadges(shipment.files)}</div>
        </div>
      </div>
    </div>

    ${registry.length ? `<div class="card">
      <div class="card-body"><details><summary class="strong">بيانات سجل ACID الأصلية</summary>
        <dl class="dl nafeza-raw">${registry.map(([label, value]) => `<div><dt>${esc(label)}</dt><dd>${dash(value)}</dd></div>`).join('')}</dl>
      </details></div></div>` : ''}
    ${original.length ? `<div class="card">
      <div class="card-body"><details><summary class="strong">بيانات ملف نافذة الأصلية</summary>
        <dl class="dl nafeza-raw">${original.map(([label, value]) => `<div><dt>${esc(label)}</dt><dd>${dash(value)}</dd></div>`).join('')}</dl>
      </details></div></div>` : ''}
    <div class="card" data-linked-inbounds>
      <div class="card-head"><h2>شهادات الوارد المرتبطة (${linkedInbounds.length})</h2></div>
      <div class="card-body">
        <div class="row no-print">
          <button class="btn btn-primary btn-sm" type="button" data-act="to-inbound">${icon('inbound',16)} إنشاء شهادة وارد من الشحنة</button>
          <button class="btn btn-soft btn-sm" type="button" data-act="attach-inbound">${icon('link',16)} ربط شهادة وارد موجودة</button>
        </div>
        ${linkedInbounds.length ? `<ul class="shipment-linked-list">${linkedInbounds.map((cert) => `<li class="row between">
          <div><a href="${esc(inboundRoute(cert.id))}">شهادة وارد <bdi>${esc(cert.certNo || '—')}</bdi></a>
          <div class="small muted">${esc(cert.supplierName || '—')} · الفاتورة: <bdi>${esc(cert.invoiceNo || '—')}</bdi></div></div>
          <button type="button" class="btn btn-ghost btn-sm no-print" data-act="unlink-inbound" data-cert="${esc(cert.id)}">فك الربط</button>
        </li>`).join('')}</ul>` : '<p class="small muted shipment-link-help">لسه مفيش شهادات وارد مرتبطة بالشحنة دي.</p>'}
      </div>
    </div>
    <div class="card">
      <div class="card-head">
        <h2>سلسلة الملف</h2>
        <span class="hint">الشحنة ← شهادة الوارد ← التسوية ← الدعم</span>
      </div>
      <div class="card-body tight">
        ${chainRows.length ? dataTable({
          columns: [
            { label: 'المرحلة', render: (r) => pill(r.step, 'primary') },
            { label: 'المرجع', render: (r) => `<a href="${esc(r.href)}" class="strong">${esc(r.ref || '—')}</a>` },
            { label: 'التفاصيل', render: (r) => esc(r.detail) },
            { label: 'القيمة', align: 'end', render: (r) => esc(r.amount) }
          ],
          rows: chainRows,
          empty: ''
        }) : `<div class="empty"><div class="empty-icon">${icon('link', 30)}</div>
            <h3>لسه مفيش شهادة وارد مرتبطة</h3>
            <p class="muted small">اربط شهادة وارد من القسم اللي فوق. التسويات المسجلة على الشهادة هتظهر هنا بعد الربط.</p>
</div>`}
      </div>
    </div>
  `;

  root.querySelectorAll('[data-open-doc]').forEach((b) => {
    b.addEventListener('click', () => openDoc((shipment.files || [])[Number(b.dataset.openDoc)]));
  });

  root.querySelectorAll('[data-doc]').forEach((cb) => {
    cb.addEventListener('change', async () => {
      const docsObj = { ...(shipment.docs || {}), [cb.dataset.doc]: cb.checked };
      await ctx.store.update('shipments', shipment.id, { docs: docsObj });
      ctx.refresh();
    });
  });

  root.addEventListener('click', async (e) => {
    const act = e.target.closest('[data-act]');
    if (!act) return;
    const action = act.dataset.act;
    if (action === 'edit') openShipmentForm(ctx, shipment);
    if (action === 'files') openShipmentDocs(ctx, shipment);
    if (action === 'print') window.print();
    if (action === 'attach-inbound') attachShipmentCertificate(ctx, shipment);
    if (action === 'unlink-inbound') {
      const cert = ctx.store.find('inbounds', act.dataset.cert);
      if (cert?.shipmentId === shipment.id) clearShipmentLink(ctx, cert);
    }
    if (action === 'del') {
      if (await confirmAction({ title: 'حذف شحنة', message: `سيتم حذف الشحنة ${shipment.code}.`, confirmLabel: 'حذف', danger: true })) {
        await ctx.store.remove('shipments', shipment.id);
        toast('تم الحذف', 'ok');
        ctx.go('#/shipments');
      }
    }
    if (action === 'to-inbound') {
      if (findAcidShipments(ctx.store.state, shipment.acid).length !== 1) {
        toast('أضف رقم ACID صحيح وفريد للشحنة قبل إنشاء شهادة وارد مرتبطة.', 'err');
        return;
      }
      openInboundForm(ctx, {
        certNo: linkedInbounds.length ? '' : shipment.acid || shipment.bl || shipment.code,
        shipmentId: shipment.id,
        acid: shipment.acid
      });
    }
  });
}
