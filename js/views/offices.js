/**
 * مكاتب التخليص: بيانات المكاتب، كشف حساب لكل مكتب، الشحنات والشهادات المرتبطة، والتقارير.
 */
import { fmtDate, fmtNum, fmtEGP, fmtDays, daysKind, daysUntil, parseNum, todayISO } from '../calc.js';
import { OFFICE_ENTRY_TYPES, OFFICE_ENTRY_LABELS, SHIPMENT_STATUS } from '../schema.js';
import {
  icon, esc, pill, dash, dataTable, bindRowClicks, formModal, confirmAction, toast, openModal,
  exportXLSX, searchMatch, debounce, printHTML, letterhead, docFooter,
  importModal, downloadTemplate, dmyToISO, withFocusKept
} from '../ui.js';

const state = { q: '' };

const CLOSED_STATUS = ['مفرج عنها', 'تم الإغلاق'];

/** أسماء المكاتب كما تظهر في الشهادات والشحنات. */
export function officeList(data) {
  return (data.offices || []).slice().sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'ar'));
}

export function officeName(data, officeId) {
  const found = (data.offices || []).find((o) => String(o.id) === String(officeId));
  return found ? found.name : '';
}

/** الشحنات المرتبطة بالمكتب: بالمعرّف، أو بالاسم لو السجل قديم. */
export function officeShipments(data, office) {
  if (!office) return [];
  const name = String(office.name || '').trim();
  return (data.shipments || []).filter((s) => String(s.officeId || '') === String(office.id)
    || (!s.officeId && name && String(s.broker || '').trim() === name));
}

/** شهادات الوارد المرتبطة بالمكتب: بالمعرّف، أو باسم المكتب المكتوب قبل ربط الشاشة. */
export function officeCertificates(data, office) {
  if (!office) return [];
  const name = String(office.name || '').trim();
  return (data.inbounds || []).filter((i) => String(i.officeId || '') === String(office.id)
    || (!i.officeId && name && String(i.brokerOffice || '').trim() === name));
}

/** حركات المكتب مرتبة بالتاريخ. */
export function officeEntries(data, officeId) {
  return (data.officeEntries || [])
    .filter((e) => String(e.officeId) === String(officeId))
    .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));
}

/** رصيد المكتب: المستحق − المدفوع. موجب = علينا للمكتب، سالب = مدفوع زيادة. */
export function officeBalance(data, officeId) {
  const entries = officeEntries(data, officeId);
  const claims = entries.filter((e) => e.type !== 'payment').reduce((s, e) => s + parseNum(e.amount), 0);
  const payments = entries.filter((e) => e.type === 'payment').reduce((s, e) => s + parseNum(e.amount), 0);
  return { claims, payments, balance: Math.round((claims - payments) * 100) / 100, entries };
}

/** إجمالي أتعاب التخليص والتوكيل المسجلة في العهد والتكاليف لشحنات المكتب. */
export function officeCosts(data, office) {
  const codes = new Set(officeShipments(data, office).map((s) => String(s.code || '').trim()).filter(Boolean));
  const rows = (data.costs || []).filter((c) => codes.has(String(c.sh || '').trim()));
  const sum = (key) => rows.reduce((s, c) => s + parseNum(c[key]), 0);
  return { count: rows.length, fees: sum('br'), agency: sum('ag'), penalties: sum('pen'), rows };
}

/** الشحنات المتأخرة عند المكتب: لسه مفتوحة وفترة السماح خلصت. */
export function officeLateShipments(data, office) {
  return officeShipments(data, office).filter((s) => {
    if (CLOSED_STATUS.includes(s.status)) return false;
    const days = daysUntil(s.free);
    return days !== null && days < 0;
  });
}

function statusPill(status) {
  return pill(status || '—', CLOSED_STATUS.includes(status) ? 'ok' : 'info');
}

/* -------------------------------- القوالب ------------------------------- */

export const OFFICE_TEMPLATE = {
  filename: 'قالب_مكاتب_التخليص.xlsx',
  columns: ['اسم المكتب', 'المسؤول', 'التليفون', 'تليفون إضافي', 'الإيميل', 'العنوان', 'الرقم الضريبي / السجل', 'البنك والحساب', 'ملاحظات'],
  sample: {
    'اسم المكتب': 'مكتب تجريبي — امسح الصف',
    'المسؤول': 'مسؤول تجريبي',
    'التليفون': '0100-000-0000',
    'تليفون إضافي': '03-000-0000',
    'الإيميل': 'office@example.com',
    'العنوان': 'عنوان تجريبي',
    'الرقم الضريبي / السجل': '000-000-000',
    'البنك والحساب': 'بنك تجريبي — 000000',
    'ملاحظات': 'صف مثال'
  }
};

export const OFFICE_ENTRY_TEMPLATE = {
  filename: 'قالب_حركات_مكاتب_التخليص.xlsx',
  columns: ['المكتب', 'التاريخ', 'نوع الحركة', 'المبلغ', 'رقم الشحنة', 'المرجع', 'البيان'],
  sample: {
    'المكتب': 'مكتب تجريبي — امسح الصف',
    'التاريخ': '15/12/2026',
    'نوع الحركة': 'مستحق للمكتب',
    'المبلغ': 5000,
    'رقم الشحنة': 'SH-2026-001',
    'المرجع': 'INV-000',
    'البيان': 'صف مثال'
  }
};

/** يقرأ قيمة عمود بالاسم مهما اختلفت المسافات. */
function pickCell(row, keys) {
  for (const key of keys) {
    const hit = Object.keys(row).find((h) => String(h).replace(/\s+/g, ' ').trim() === key);
    if (hit && String(row[hit]).trim() !== '') return String(row[hit]).trim();
  }
  return '';
}

function importOffices(ctx) {
  const data = ctx.data;
  importModal({
    title: 'استيراد مكاتب التخليص من Excel',
    template: OFFICE_TEMPLATE,
    help: 'الصف الأول لازم يكون فيه عناوين الأعمدة. المكتب الموجود بنفس الاسم بيتحدّث ببيانات الملف، والمكتب الجديد بيتضاف. لو في صف ناقص اسم المكتب، الملف كله بيترفض.',
    mapRow: (row) => {
      const name = pickCell(row, ['اسم المكتب', 'المكتب', 'name']);
      if (!name) return { __error: 'فيه صف من غير اسم مكتب' };
      return {
        name,
        contact: pickCell(row, ['المسؤول', 'مسؤول', 'contact']),
        phone: pickCell(row, ['التليفون', 'الهاتف', 'phone']),
        phone2: pickCell(row, ['تليفون إضافي', 'تليفون 2', 'phone2']),
        email: pickCell(row, ['الإيميل', 'الايميل', 'email']),
        address: pickCell(row, ['العنوان', 'address']),
        taxNo: pickCell(row, ['الرقم الضريبي / السجل', 'الرقم الضريبي', 'taxNo']),
        bank: pickCell(row, ['البنك والحساب', 'البنك', 'bank']),
        notes: pickCell(row, ['ملاحظات', 'notes'])
      };
    },
    onImport: async (records) => {
      const bad = records.filter((r) => r.__error);
      if (bad.length) throw new Error(`الملف مرفوض بالكامل:\n${bad.slice(0, 8).map((b) => `• ${b.__error}`).join('\n')}`);
      let added = 0;
      let updated = 0;
      for (const rec of records) {
        const existing = (data.offices || []).find((o) => String(o.name || '').trim() === rec.name);
        if (existing) {
          await ctx.store.update('offices', existing.id, rec);
          updated += 1;
        } else {
          await ctx.store.insert('offices', rec);
          added += 1;
        }
      }
      toast(`تم استيراد المكاتب: ${added} جديد و${updated} محدّث`, 'ok');
      ctx.refresh();
    }
  });
}

function importEntries(ctx) {
  const data = ctx.data;
  importModal({
    title: 'استيراد حركات كشف الحساب من Excel',
    template: OFFICE_ENTRY_TEMPLATE,
    help: 'اكتب اسم المكتب زي ما هو مسجل بالظبط في شاشة المكاتب. التاريخ بصيغة يوم/شهر/سنة، ونوع الحركة «مستحق للمكتب» أو «مدفوع للمكتب». لو فيه مكتب مش مسجل أو تاريخ أو مبلغ غير صحيح، الملف كله بيترفض.',
    mapRow: (row) => {
      const officeName = pickCell(row, ['المكتب', 'اسم المكتب', 'office']);
      const rawDate = pickCell(row, ['التاريخ', 'date']);
      const iso = dmyToISO(rawDate);
      const typeRaw = pickCell(row, ['نوع الحركة', 'النوع', 'type']);
      const amount = Number(String(pickCell(row, ['المبلغ', 'amount'])).replace(/[^\d.\-]/g, ''));
      if (!officeName) return { __error: 'فيه صف من غير اسم مكتب' };
      if (!iso) return { __error: `تاريخ غير صحيح للمكتب ${officeName}: ${rawDate || 'فاضي'}` };
      if (!(amount > 0)) return { __error: `مبلغ غير صحيح للمكتب ${officeName}` };
      const type = /مدفوع|payment/i.test(typeRaw) ? 'payment' : /مستحق|claim/i.test(typeRaw) ? 'claim' : '';
      if (!type) return { __error: `نوع حركة غير معروف للمكتب ${officeName}: ${typeRaw || 'فاضي'}` };
      return {
        officeName,
        date: iso,
        type,
        amount,
        shipmentCode: pickCell(row, ['رقم الشحنة', 'الشحنة', 'shipmentCode']),
        ref: pickCell(row, ['المرجع', 'reference']),
        notes: pickCell(row, ['البيان', 'ملاحظات', 'notes'])
      };
    },
    onImport: async (records) => {
      const bad = records.filter((r) => r.__error);
      if (bad.length) throw new Error(`الملف مرفوض بالكامل:\n${bad.slice(0, 8).map((b) => `• ${b.__error}`).join('\n')}`);
      const names = new Map((data.offices || []).map((o) => [String(o.name || '').trim(), o]));
      const missing = [...new Set(records.map((r) => r.officeName).filter((n) => !names.has(n)))];
      if (missing.length) {
        throw new Error(`الملف مرفوض بالكامل:\nفيه مكاتب مش مسجلة في البرنامج: ${missing.join('، ')}\nضيفها الأول من «مكتب جديد» أو من استيراد المكاتب.`);
      }
      for (const rec of records) {
        await ctx.store.insert('officeEntries', {
          officeId: names.get(rec.officeName).id,
          date: rec.date,
          type: rec.type,
          amount: rec.amount,
          shipmentCode: rec.shipmentCode,
          ref: rec.ref,
          notes: rec.notes
        });
      }
      toast(`تم استيراد ${records.length} حركة`, 'ok');
      ctx.refresh();
    }
  });
}

/* --------------------------------- النماذج -------------------------------- */

function openOfficeForm(ctx, values = {}) {
  return formModal({
    title: values.id ? `تعديل مكتب ${values.name || ''}` : 'إضافة مكتب تخليص',
    fields: [
      { name: 'name', label: 'اسم المكتب', required: true, placeholder: 'مثال: مكتب النيل للخدمات الجمركية' },
      { name: 'contact', label: 'المسؤول' },
      { name: 'phone', label: 'التليفون' },
      { name: 'phone2', label: 'تليفون إضافي' },
      { name: 'email', label: 'الإيميل' },
      { name: 'address', label: 'العنوان', span: 'full' },
      { name: 'taxNo', label: 'الرقم الضريبي / السجل' },
      { name: 'bank', label: 'البنك والحساب' },
      { name: 'notes', label: 'ملاحظات', type: 'textarea', span: 'full' }
    ],
    values,
    submitLabel: values.id ? 'حفظ التعديل' : 'حفظ المكتب',
    onSubmit: async (vals) => {
      const dup = (ctx.data.offices || []).find((o) => o.id !== values.id
        && String(o.name || '').trim() === String(vals.name || '').trim());
      if (dup) { toast('فيه مكتب بنفس الاسم', 'err'); return true; }
      if (values.id) await ctx.store.update('offices', values.id, vals);
      else await ctx.store.insert('offices', vals);
      toast('تم الحفظ', 'ok');
      ctx.refresh();
      return false;
    }
  });
}

function openEntryForm(ctx, office, values = {}) {
  const officeCodes = [...new Set(officeShipments(ctx.data, office).map((s) => String(s.code || '').trim()).filter(Boolean))];
  return formModal({
    title: values.id ? 'تعديل حركة مالية' : `حركة مالية — ${office.name}`,
    fields: [
      { name: 'date', label: 'التاريخ', type: 'date', required: true },
      { name: 'type', label: 'نوع الحركة', type: 'select', options: OFFICE_ENTRY_TYPES.map((t) => ({ value: t, label: OFFICE_ENTRY_LABELS[t] })) },
      { name: 'amount', label: 'المبلغ (ج.م)', type: 'number', step: '0.01', required: true },
      {
        name: 'shipmentCode',
        label: 'رقم الشحنة (اختياري)',
        type: 'combo',
        options: officeCodes,
        placeholder: officeCodes.length ? 'اختر شحنة من شحنات المكتب أو اكتب رقم' : 'اكتب رقم الشحنة',
        help: officeCodes.length
          ? 'القائمة فيها شحنات المكتب ده بس. لو الشحنة مش مسجلة على المكتب، اكتب رقمها.'
          : 'مفيش شحنات مسجلة على المكتب ده — اكتب رقم الشحنة أو اربط الشحنة بالمكتب الأول.'
      },
      { name: 'ref', label: 'مرجع / رقم فاتورة' },
      { name: 'notes', label: 'بيان الحركة', type: 'textarea', span: 'full' }
    ],
    values: { date: todayISO(), type: OFFICE_ENTRY_TYPES[0], ...values },
    submitLabel: values.id ? 'حفظ التعديل' : 'حفظ الحركة',
    onSubmit: async (vals) => {
      if (!(parseNum(vals.amount) > 0)) { toast('اكتب مبلغ أكبر من صفر', 'err'); return true; }
      if (values.id) await ctx.store.update('officeEntries', values.id, vals);
      else await ctx.store.insert('officeEntries', { ...vals, officeId: office.id });
      toast('تم حفظ الحركة', 'ok');
      ctx.refresh();
      return false;
    }
  });
}

/* -------------------------------- كشف الحساب ------------------------------ */

function statementDocument(office, data) {
  const s = data.settings || {};
  const { claims, payments, balance, entries } = officeBalance(data, office.id);
  const ships = officeShipments(data, office);
  const certs = officeCertificates(data, office);
  const costs = officeCosts(data, office);
  const rows = entries.map((e) => `<tr>
      <td>${esc(fmtDate(e.date))}</td>
      <td>${esc(OFFICE_ENTRY_LABELS[e.type] || e.type || '')}</td>
      <td>${esc(e.shipmentCode || '')}</td>
      <td>${esc(e.ref || '')}</td>
      <td>${esc(e.notes || '')}</td>
      <td class="num">${e.type === 'payment' ? fmtNum(e.amount) : ''}</td>
      <td class="num">${e.type === 'payment' ? '' : fmtNum(e.amount)}</td>
    </tr>`).join('');
  return `<div class="print-doc">
    ${letterhead(s, ['كشف حساب مكتب تخليص', `التاريخ: ${fmtDate(todayISO())}`])}
    <table class="data" style="width:auto;margin-bottom:10px">
      <tbody>
        <tr><th style="text-align:start">المكتب</th><td>${esc(office.name || '')}</td><th style="text-align:start">المسؤول</th><td>${esc(office.contact || '—')}</td></tr>
        <tr><th style="text-align:start">التليفون</th><td>${esc(office.phone || office.phone2 || '—')}</td><th style="text-align:start">العنوان</th><td>${esc(office.address || '—')}</td></tr>
      </tbody>
    </table>
    <table class="data">
      <thead><tr><th>التاريخ</th><th>نوع الحركة</th><th>الشحنة</th><th>المرجع</th><th>البيان</th><th class="num">مدفوع</th><th class="num">مستحق</th></tr></thead>
      <tbody>${rows || `<tr><td colspan="7" style="text-align:center">لا توجد حركات مالية</td></tr>`}</tbody>
      <tfoot><tr><td colspan="5" style="font-weight:700">الإجمالي</td><td class="num" style="font-weight:700">${fmtNum(payments)}</td><td class="num" style="font-weight:700">${fmtNum(claims)}</td></tr></tfoot>
    </table>
    <p style="margin-top:8px;font-weight:700">المتبقي ${balance >= 0 ? 'للمكتب' : 'لينا عنده'}: ${fmtEGP(Math.abs(balance))}</p>
    <p class="small" style="margin-top:6px">شحنات مرتبطة: ${ships.length} — شهادات وارد مرتبطة: ${certs.length} — أتعاب تخليص مسجلة في العهد: ${fmtEGP(costs.fees)}</p>
    ${docFooter(s)}
  </div>`;
}

/* ------------------------------- شاشة التفاصيل ---------------------------- */

function renderOfficeDetail(root, ctx, id) {
  const data = ctx.data;
  const office = (data.offices || []).find((o) => String(o.id) === String(id));
  if (!office) {
    root.innerHTML = `<div class="card"><div class="card-body">المكتب غير موجود. <a href="#/offices">رجوع</a></div></div>`;
    return;
  }
  const { claims, payments, balance, entries } = officeBalance(data, office.id);
  const ships = officeShipments(data, office);
  const certs = officeCertificates(data, office);
  const costs = officeCosts(data, office);
  const late = officeLateShipments(data, office);

  root.innerHTML = `
    <div class="row between" style="margin-bottom:12px">
      <a class="btn btn-ghost btn-sm" href="#/offices">← رجوع لمكاتب التخليص</a>
      <div class="row">
        <button class="btn btn-soft btn-sm" data-act="print">${icon('print', 16)} طباعة كشف الحساب</button>
        <button class="btn btn-primary btn-sm" data-act="entry">${icon('plus', 16)} حركة مالية</button>
        <button class="btn btn-ghost btn-sm" data-act="edit">${icon('edit', 16)} تعديل المكتب</button>
        <button class="btn btn-danger btn-sm" data-act="del">${icon('trash', 16)} حذف</button>
      </div>
    </div>

    <div class="grid kpi" style="margin-bottom:14px">
      <div class="kpi-card"><div class="kpi-num">${fmtNum(claims)}</div><div class="kpi-lbl">إجمالي المستحق للمكتب</div><div class="kpi-sub">${entries.length} حركة</div></div>
      <div class="kpi-card ok"><div class="kpi-num">${fmtNum(payments)}</div><div class="kpi-lbl">إجمالي المدفوع</div></div>
      <div class="kpi-card ${balance > 0 ? 'warn' : 'ok'}"><div class="kpi-num">${fmtNum(Math.abs(balance))}</div><div class="kpi-lbl">${balance >= 0 ? 'المتبقي للمكتب' : 'مدفوع زيادة (لينا عنده)'}</div></div>
      <div class="kpi-card"><div class="kpi-num">${ships.length}</div><div class="kpi-lbl">شحنات مرتبطة</div><div class="kpi-sub">${late.length} متأخرة</div></div>
    </div>

    <div class="grid two">
      <div class="card">
        <div class="card-head"><h2>بيانات المكتب</h2></div>
        <div class="card-body">
          <dl class="dl">
            <div><dt>اسم المكتب</dt><dd>${dash(office.name)}</dd></div>
            <div><dt>المسؤول</dt><dd>${dash(office.contact)}</dd></div>
            <div><dt>التليفون</dt><dd>${dash([office.phone, office.phone2].filter(Boolean).join(' — '))}</dd></div>
            <div><dt>الإيميل</dt><dd>${dash(office.email)}</dd></div>
            <div><dt>العنوان</dt><dd>${dash(office.address)}</dd></div>
            <div><dt>الرقم الضريبي / السجل</dt><dd>${dash(office.taxNo)}</dd></div>
            <div><dt>البنك والحساب</dt><dd>${dash(office.bank)}</dd></div>
            <div><dt>ملاحظات</dt><dd>${dash(office.notes)}</dd></div>
          </dl>
        </div>
      </div>
      <div class="card">
        <div class="card-head"><h2>من العهد والتكاليف</h2><span class="hint">قراءة فقط — من شاشة العهد والتكاليف</span></div>
        <div class="card-body">
          <dl class="dl">
            <div><dt>أتعاب تخليص مسجلة</dt><dd>${fmtEGP(costs.fees)}</dd></div>
            <div><dt>مصاريف توكيل</dt><dd>${fmtEGP(costs.agency)}</dd></div>
            <div><dt>غرامات وأرضيات</dt><dd>${fmtEGP(costs.penalties)}</dd></div>
            <div><dt>عدد سجلات العهد</dt><dd>${fmtNum(costs.count, 0)}</dd></div>
          </dl>
          <div class="notice" style="margin-top:10px">${icon('alert')}
            <div>الأرقام دي من شاشة «العهد والتكاليف» لشحنات المكتب، مش حركات حساب. الحركات المالية والمدفوعات تتسجل من «حركة مالية».</div>
          </div>
        </div>
      </div>
    </div>

    <div class="card">
      <div class="card-head">
        <h2>كشف الحساب</h2>
        <div class="row" style="gap:6px;flex-wrap:wrap;align-items:center">
          <span class="hint">${entries.length} حركة</span>
          <button class="btn btn-ghost btn-sm" data-act="tpl-entries">${icon('download', 16)} قالب الحركات</button>
          <button class="btn btn-ghost btn-sm" data-act="imp-entries">${icon('upload', 16)} استيراد حركات</button>
        </div>
      </div>
      <div class="card-body tight" id="office-entries"></div>
    </div>

    <div class="card">
      <div class="card-head"><h2>الشحنات المرتبطة</h2><span class="hint">${ships.length} شحنة — ${late.length} متأخرة</span></div>
      <div class="card-body tight" id="office-ships"></div>
    </div>

    <div class="card">
      <div class="card-head"><h2>شهادات الوارد المرتبطة</h2><span class="hint">${certs.length} شهادة</span></div>
      <div class="card-body tight" id="office-certs"></div>
    </div>`;

  root.querySelector('#office-entries').innerHTML = dataTable({
    columns: [
      { label: 'التاريخ', render: (r) => esc(fmtDate(r.date)) },
      { label: 'نوع الحركة', render: (r) => pill(OFFICE_ENTRY_LABELS[r.type] || r.type || '—', r.type === 'payment' ? 'ok' : 'warn') },
      { label: 'المبلغ', align: 'end', render: (r) => fmtNum(r.amount) },
      { label: 'الشحنة', render: (r) => esc(r.shipmentCode || '—') },
      { label: 'المرجع', render: (r) => esc(r.ref || '—') },
      { label: 'البيان', render: (r) => esc(r.notes || '—') },
      { label: 'إجراءات', align: 'end', render: (r) => `<div class="row-actions">
          <button class="btn btn-ghost btn-sm" data-edit-entry="${esc(r.id)}">تعديل</button>
          <button class="btn btn-danger btn-sm" data-del-entry="${esc(r.id)}">حذف</button>
        </div>` }
    ],
    rows: entries.slice().reverse(),
    empty: 'لا توجد حركات مالية على المكتب'
  });

  root.querySelector('#office-ships').innerHTML = dataTable({
    columns: [
      { label: 'رقم الشحنة', render: (r) => `<a href="#/shipments/${esc(r.id)}" class="strong">${esc(r.code || '—')}</a>` },
      { label: 'المورد / العميل', render: (r) => esc(r.party || '—') },
      { label: 'الحالة', render: (r) => statusPill(r.status) },
      { label: 'الوصول', render: (r) => esc(fmtDate(r.eta)) },
      { label: 'نهاية السماح', render: (r) => esc(fmtDate(r.free)) },
      {
        label: 'التأخير', render: (r) => {
          if (CLOSED_STATUS.includes(r.status)) return '<span class="muted">—</span>';
          const d = daysUntil(r.free);
          if (d === null) return '<span class="muted">—</span>';
          return pill(d < 0 ? `متأخرة ${Math.abs(d)} يوم` : `باقي ${d} يوم`, d < 0 ? 'danger' : daysKind(d, 7));
        }
      }
    ],
    rows: ships,
    empty: 'مفيش شحنات مرتبطة بالمكتب ده'
  });

  root.querySelector('#office-certs').innerHTML = dataTable({
    columns: [
      { label: 'رقم الافراج', render: (r) => `<a href="#/inbounds/${esc(r.id)}" class="strong">${esc(r.certNo || '—')}</a>` },
      { label: 'تاريخ الافراج', render: (r) => esc(fmtDate(r.releaseDate)) },
      { label: 'الخامة', render: (r) => esc(r.materialName || '—') },
      { label: 'الكمية', align: 'end', render: (r) => fmtNum(r.qty, 3) },
      { label: 'انتهاء الضمان', render: (r) => esc(fmtDate(r.guaranteeExpiry)) },
      { label: 'نوع الإفراج', render: (r) => esc(r.releaseType || '—') }
    ],
    rows: certs,
    empty: 'مفيش شهادات وارد مرتبطة بالمكتب ده'
  });

  root.addEventListener('click', async (e) => {
    const edit = e.target.closest('[data-edit-entry]');
    const del = e.target.closest('[data-del-entry]');
    if (edit) {
      const row = (data.officeEntries || []).find((x) => x.id === edit.dataset.editEntry);
      if (row) openEntryForm(ctx, office, row);
      return;
    }
    if (del) {
      const row = (data.officeEntries || []).find((x) => x.id === del.dataset.delEntry);
      if (!row) return;
      if (await confirmAction({ title: 'حذف حركة مالية', message: `سيتم حذف حركة ${fmtNum(row.amount)} ج.م بتاريخ ${fmtDate(row.date)}.`, confirmLabel: 'حذف', danger: true })) {
        await ctx.store.remove('officeEntries', row.id);
        toast('تم حذف الحركة', 'ok');
        ctx.refresh();
      }
      return;
    }
    const act = e.target.closest('[data-act]');
    if (!act) return;
    if (act.dataset.act === 'edit') openOfficeForm(ctx, office);
    if (act.dataset.act === 'entry') openEntryForm(ctx, office);
    if (act.dataset.act === 'print') printHTML(statementDocument(office, data), `كشف حساب ${office.name}`);
    if (act.dataset.act === 'tpl-entries') downloadTemplate(OFFICE_ENTRY_TEMPLATE.filename, OFFICE_ENTRY_TEMPLATE.columns, OFFICE_ENTRY_TEMPLATE.sample);
    if (act.dataset.act === 'imp-entries') importEntries(ctx);
    if (act.dataset.act === 'del') {
      const linked = ships.length + certs.length;
      const ok = await confirmAction({
        title: 'حذف مكتب التخليص',
        message: linked
          ? `المكتب مرتبط بـ ${ships.length} شحنة و${certs.length} شهادة. الشحنات والشهادات هتفضل زي ما هي، بس الربط بالمكتب هيتشال. حركات الحساب (${entries.length}) هتتحذف.`
          : `سيتم حذف المكتب وحركات حسابه (${entries.length}).`,
        confirmLabel: 'حذف المكتب',
        danger: true
      });
      if (!ok) return;
      for (const entry of entries) await ctx.store.remove('officeEntries', entry.id);
      for (const s of ships) if (s.officeId) await ctx.store.update('shipments', s.id, { officeId: '' });
      for (const c of certs) if (c.officeId) await ctx.store.update('inbounds', c.id, { officeId: '' });
      await ctx.store.remove('offices', office.id);
      toast('تم حذف المكتب', 'ok');
      ctx.go('#/offices');
    }
  });
}

/* --------------------------------- القائمة -------------------------------- */

export default {
  title(params, data) {
    if (params[0]) {
      const office = (data.offices || []).find((o) => String(o.id) === String(params[0]));
      if (office) return office.name || 'مكتب تخليص';
    }
    return 'مكاتب التخليص';
  },
  subtitle(params) {
    return params[0] ? 'بيانات المكتب وحسابه والشحنات المرتبطة' : 'المكاتب وحساباتهم والشحنات المتأخرة عندهم';
  },

  actions(params) {
    if (params[0]) return `<a class="btn btn-ghost btn-sm" href="#/offices">← القائمة</a>`;
    return `<button class="btn btn-ghost btn-sm" data-action="template">${icon('download', 16)} قالب Excel</button>
      <button class="btn btn-ghost btn-sm" data-action="import">${icon('upload', 16)} استيراد Excel</button>
      <button class="btn btn-ghost btn-sm" data-action="export">${icon('download', 16)} تصدير Excel</button>
      <button class="btn btn-primary btn-sm" data-action="add">${icon('plus', 16)} مكتب جديد</button>`;
  },

  onAction(action, btn, ctx) {
    if (action === 'add') openOfficeForm(ctx);
    if (action === 'template') downloadTemplate(OFFICE_TEMPLATE.filename, OFFICE_TEMPLATE.columns, OFFICE_TEMPLATE.sample);
    if (action === 'import') importOffices(ctx);
    if (action === 'export') {
      const rows = [['المكتب', 'المسؤول', 'التليفون', 'العنوان', 'شحنات', 'متأخرة', 'شهادات وارد', 'إجمالي المستحق', 'إجمالي المدفوع', 'المتبقي']];
      officeList(ctx.data).forEach((o) => {
        const b = officeBalance(ctx.data, o.id);
        rows.push([o.name, o.contact, [o.phone, o.phone2].filter(Boolean).join(' — '), o.address,
          officeShipments(ctx.data, o).length, officeLateShipments(ctx.data, o).length, officeCertificates(ctx.data, o).length,
          b.claims, b.payments, b.balance]);
      });
      exportXLSX('مكاتب_التخليص.xlsx', [{ name: 'المكاتب', rows }]);
    }
  },

  render(root, ctx) {
    if (ctx.params[0]) { renderOfficeDetail(root, ctx, ctx.params[0]); return; }
    const data = ctx.data;
    const rows = officeList(data).filter((o) => !state.q
      || searchMatch([o.name, o.contact, o.phone, o.phone2, o.email, o.address, o.notes].join(' '), state.q));
    const totals = rows.reduce((acc, o) => {
      const b = officeBalance(data, o.id);
      acc.claims += b.claims; acc.payments += b.payments; acc.balance += b.balance;
      acc.ships += officeShipments(data, o).length; acc.late += officeLateShipments(data, o).length;
      return acc;
    }, { claims: 0, payments: 0, balance: 0, ships: 0, late: 0 });

    root.innerHTML = `
      <div class="grid kpi" style="margin-bottom:14px">
        <div class="kpi-card"><div class="kpi-num">${rows.length}</div><div class="kpi-lbl">عدد المكاتب</div></div>
        <div class="kpi-card"><div class="kpi-num">${fmtNum(totals.ships)}</div><div class="kpi-lbl">شحنات مرتبطة</div><div class="kpi-sub">${totals.late} متأخرة</div></div>
        <div class="kpi-card ok"><div class="kpi-num">${fmtNum(totals.payments)}</div><div class="kpi-lbl">إجمالي المدفوع</div></div>
        <div class="kpi-card ${totals.balance > 0 ? 'warn' : 'ok'}"><div class="kpi-num">${fmtNum(Math.abs(totals.balance))}</div><div class="kpi-lbl">${totals.balance >= 0 ? 'إجمالي المتبقي للمكاتب' : 'مدفوع زيادة'}</div></div>
      </div>
      <div class="card">
        <div class="card-body">
          <div class="filters">
            <div class="search-wrap">${icon('search', 16)}
              <input id="off-q" type="search" placeholder="ابحث باسم المكتب أو المسؤول أو التليفون" value="${esc(state.q)}">
            </div>
          </div>
        </div>
        <div class="card-head" style="border-top:1px solid var(--line-soft)">
          <h2>مكاتب التخليص</h2><span class="hint">${rows.length} مكتب</span>
        </div>
        <div class="card-body tight" id="off-table"></div>
      </div>`;

    root.querySelector('#off-table').innerHTML = dataTable({
      columns: [
        { label: 'المكتب', render: (r) => `<a href="#/offices/${esc(r.id)}" class="strong">${esc(r.name || '—')}</a>` },
        { label: 'المسؤول', render: (r) => esc(r.contact || '—') },
        { label: 'التليفون', render: (r) => esc([r.phone, r.phone2].filter(Boolean).join(' — ') || '—') },
        { label: 'شحنات', align: 'end', render: (r) => fmtNum(officeShipments(data, r).length, 0) },
        { label: 'متأخرة', align: 'end', render: (r) => { const n = officeLateShipments(data, r).length; return n ? pill(String(n), 'danger') : '<span class="muted">0</span>'; } },
        { label: 'شهادات وارد', align: 'end', render: (r) => fmtNum(officeCertificates(data, r).length, 0) },
        { label: 'المستحق', align: 'end', render: (r) => fmtNum(officeBalance(data, r.id).claims) },
        { label: 'المدفوع', align: 'end', render: (r) => fmtNum(officeBalance(data, r.id).payments) },
        {
          label: 'المتبقي', align: 'end', render: (r) => {
            const b = officeBalance(data, r.id).balance;
            return `<span class="${b > 0 ? 'strong' : ''}">${fmtNum(Math.abs(b))}</span>${b < 0 ? '<div class="small muted">لينا عنده</div>' : ''}`;
          }
        },
        { label: 'إجراءات', align: 'end', render: (r) => `<div class="row-actions">
            <a class="btn btn-ghost btn-sm" href="#/offices/${esc(r.id)}">فتح</a>
            <button class="btn btn-ghost btn-sm" data-edit="${esc(r.id)}">تعديل</button>
          </div>` }
      ],
      rows,
      empty: 'لا توجد مكاتب تخليص مسجلة'
    });

    bindRowClicks(root.querySelector('#off-table'), rows, (row) => ctx.go(`#/offices/${row.id}`));
    root.querySelector('#off-table').addEventListener('click', (e) => {
      const edit = e.target.closest('[data-edit]');
      if (edit) openOfficeForm(ctx, (data.offices || []).find((o) => o.id === edit.dataset.edit));
    });
    const q = root.querySelector('#off-q');
    if (q) q.addEventListener('input', debounce(() => { state.q = q.value.trim(); withFocusKept(() => ctx.refresh())(); }, 240));
  }
};
