/**
 * شاشة استعلام موحّدة: الشهادات الجمركية، شهادات الوارد، والشحنات — سنة، حالة،
 * وبحث نصي، مع طباعة وتصدير Excel. سجل موحّد يجمع الثلاثة في نتيجة واحدة.
 */
import {
  fmtDate, fmtNum, fmtQty, fmtDays, daysKind, daysUntil, parseNum,
  certSupportTotal, collectedNetForCert, inboundStats
} from '../calc.js';
import { SUBSIDY_STATUS, SHIPMENT_STATUS } from '../schema.js';
import { icon, esc, pill, dash, dataTable, exportXLSX, printHTML, searchMatch, debounce } from '../ui.js';

const state = { scope: 'certs', year: '', status: '', q: '' };

const SCOPES = [
  ['certs', 'الشهادات الجمركية'],
  ['inbounds', 'شهادات الوارد'],
  ['shipments', 'الشحنات'],
  ['all', 'الكل (سجل موحّد)']
];

const INBOUND_STATUS = ['مسواة بالكامل', 'مسواة جزئيًا', 'غير مسواة'];

function settlementLabel(data, inb) {
  const s = inboundStats(data, inb.id);
  if (!s) return '—';
  if (s.settled) return 'مسواة بالكامل';
  return s.exportedQty > 0 ? 'مسواة جزئيًا' : 'غير مسواة';
}

function yearOf(scope, row) {
  if (scope === 'certs') return String(row.certYear || '');
  if (scope === 'inbounds') return String(row.year || '');
  if (scope === 'shipments') return String(row.eta || '').slice(0, 4);
  return '';
}

/* ------------------------------- التصفية -------------------------------- */

function certsRows(data) {
  return (data.subsidyCerts || []).filter((c) => {
    if (state.year && String(c.certYear) !== state.year) return false;
    if (state.status && c.status !== state.status) return false;
    if (state.q) {
      const hay = [c.certNo, c.fileNo, c.clientName, c.invNo, c.blNo, c.orderNo, c.destCountry, c.inwardNo, c.councilFormNo].join(' ');
      if (!searchMatch(hay, state.q)) return false;
    }
    return true;
  }).sort((a, b) => String(b.certDate || '').localeCompare(String(a.certDate || '')));
}

function inboundRows(data) {
  return (data.inbounds || []).filter((i) => {
    if (state.year && String(i.year) !== state.year) return false;
    if (state.status && settlementLabel(data, i) !== state.status) return false;
    if (state.q) {
      const hay = [i.certNo, i.supplierName, i.materialName, i.productType, i.guaranteeNo, i.invoiceNo, i.bankName, i.customsOffice, i.bl, i.acid].join(' ');
      if (!searchMatch(hay, state.q)) return false;
    }
    return true;
  }).sort((a, b) => String(a.releaseDate || '').localeCompare(String(b.releaseDate || '')));
}

function shipmentRows(data) {
  return (data.shipments || []).filter((s) => {
    if (state.year && String(s.eta || '').slice(0, 4) !== state.year) return false;
    if (state.status && s.status !== state.status) return false;
    if (state.q) {
      const hay = [s.code, s.party, s.acid, s.bl, s.port, s.broker, s.goods, s.declaration].join(' ');
      if (!searchMatch(hay, state.q)) return false;
    }
    return true;
  }).sort((a, b) => String(a.eta || '').localeCompare(String(b.eta || '')));
}

/** سجل موحّد: كل السجلات في جدول واحد بأعمدة مشتركة. */
function allRows(data) {
  const rows = [];
  certsRows(data).forEach((c) => rows.push({
    kind: 'شهادة جمركية',
    kindPill: 'primary',
    ref: c.certNo,
    year: c.certYear,
    date: c.certDate,
    party: c.clientName,
    detail: [c.destCountry, c.invNo ? `فاتورة ${c.invNo}` : ''].filter(Boolean).join(' — '),
    state: c.status,
    href: '#/query'
  }));
  inboundRows(data).forEach((i) => rows.push({
    kind: 'شهادة وارد',
    kindPill: 'info',
    ref: i.certNo,
    year: i.year,
    date: i.releaseDate,
    party: i.supplierName,
    detail: [i.materialName, i.customsOffice].filter(Boolean).join(' — '),
    state: settlementLabel(data, i),
    href: `#/inbounds/${i.id}`
  }));
  shipmentRows(data).forEach((s) => rows.push({
    kind: 'شحنة',
    kindPill: 'muted',
    ref: s.code,
    year: String(s.eta || '').slice(0, 4),
    date: s.eta,
    party: s.party,
    detail: [s.port, s.acid ? `ACID ${s.acid}` : ''].filter(Boolean).join(' — '),
    state: s.status,
    href: `#/shipments/${s.id}`
  }));
  return rows.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
}

/* ------------------------------- الأعمدة -------------------------------- */

const COLUMNS = {
  certs: [
    { label: 'م', get: (r, i) => i + 1, num: true },
    { label: 'رقم الشهادة', get: (r) => r.certNo || '', html: (r) => `<span class="strong">${esc(r.certNo || '—')}</span>` },
    { label: 'التاريخ', get: (r) => fmtDate(r.certDate) },
    { label: 'العميل', get: (r) => r.clientName || '' },
    { label: 'بلد التصدير', get: (r) => r.destCountry || '' },
    { label: 'الفاتورة', get: (r) => r.invNo || '' },
    { label: 'القيمة (ج.م)', get: (r) => parseNum(r.totInvEGP), num: true },
    { label: 'الكمية (طن)', get: (r) => parseNum(r.totNetTon), num: true, qty: true },
    { label: 'الدعم المستحق', get: (r) => certSupportTotal(r), num: true },
    { label: 'المحصل', get: (r, i, data) => collectedNetForCert(data.collections, r.certNo), num: true },
    {
      label: 'نهاية المهلة',
      get: (r) => fmtDate(r.deadlineDate),
      html: (r) => {
        const d = daysUntil(r.deadlineDate);
        return `${esc(fmtDate(r.deadlineDate))}<div class="small">${pill(fmtDays(d), daysKind(d, 30))}</div>`;
      }
    },
    { label: 'الحالة', get: (r) => r.status || '', html: (r) => pill(r.status || '—', 'info') }
  ],
  inbounds: [
    { label: 'م', get: (r, i) => i + 1, num: true },
    { label: 'رقم الافراج', get: (r) => r.certNo || '', html: (r) => `<a class="strong" href="#/inbounds/${esc(r.id)}">${esc(r.certNo || '—')}</a>` },
    { label: 'السنة', get: (r) => r.year || '' },
    { label: 'تاريخ الافراج', get: (r) => fmtDate(r.releaseDate) },
    { label: 'المورد', get: (r) => r.supplierName || '' },
    { label: 'الخامة', get: (r) => r.materialName || '' },
    { label: 'الكمية (طن)', get: (r) => parseNum(r.qty), num: true, qty: true },
    { label: 'المتبقي (طن)', get: (r, i, data) => { const s = inboundStats(data, r.id); return s ? s.remainingQty : 0; }, num: true, qty: true },
    { label: 'قيمة الضمان', get: (r) => parseNum(r.taxValue), num: true },
    { label: 'المتبقي من الضمان', get: (r, i, data) => { const s = inboundStats(data, r.id); return s ? s.remainingTax : 0; }, num: true },
    { label: 'نهاية المهلة', get: (r, i, data) => { const s = inboundStats(data, r.id); return s ? fmtDate(s.settlementDue) : ''; } },
    { label: 'الحالة', get: (r, i, data) => settlementLabel(data, r), html: (r, i, data) => pill(settlementLabel(data, r), settlementLabel(data, r) === 'مسواة بالكامل' ? 'ok' : settlementLabel(data, r) === 'غير مسواة' ? 'warn' : 'info') }
  ],
  shipments: [
    { label: 'م', get: (r, i) => i + 1, num: true },
    { label: 'رقم الشحنة', get: (r) => r.code || '', html: (r) => `<a class="strong" href="#/shipments/${esc(r.id)}">${esc(r.code || '—')}</a>` },
    { label: 'النوع', get: (r) => r.type || '' },
    { label: 'المورد / العميل', get: (r) => r.party || '' },
    { label: 'ACID', get: (r) => r.acid || '' },
    { label: 'البوليصة', get: (r) => r.bl || '' },
    { label: 'الميناء', get: (r) => r.port || '' },
    { label: 'الوصول', get: (r) => fmtDate(r.eta) },
    {
      label: 'نهاية السماح',
      get: (r) => fmtDate(r.free),
      html: (r) => {
        const d = daysUntil(r.free);
        return `${esc(fmtDate(r.free))}<div class="small">${pill(fmtDays(d), daysKind(d))}</div>`;
      }
    },
    { label: 'الحالة', get: (r) => r.status || '', html: (r) => pill(r.status || '—', 'info') },
    { label: 'المخلص', get: (r) => r.broker || '' },
    { label: 'قيمة الفاتورة', get: (r) => `${fmtNum(r.invoiceValue)} ${r.currency || ''}`.trim(), num: true, raw: (r) => parseNum(r.invoiceValue) }
  ],
  all: [
    { label: 'م', get: (r, i) => i + 1, num: true },
    { label: 'النوع', get: (r) => r.kind, html: (r) => pill(r.kind, r.kindPill) },
    { label: 'المرجع', get: (r) => r.ref || '', html: (r) => `<a class="strong" href="${esc(r.href)}">${esc(r.ref || '—')}</a>` },
    { label: 'السنة', get: (r) => r.year || '' },
    { label: 'التاريخ', get: (r) => fmtDate(r.date) },
    { label: 'الطرف', get: (r) => r.party || '' },
    { label: 'البيان', get: (r) => r.detail || '' },
    { label: 'الحالة', get: (r) => r.state || '', html: (r) => pill(r.state || '—', 'info') }
  ]
};

function plainCell(col, row, index, data) {
  const v = col.get(row, index, data);
  if (v === null || v === undefined) return '';
  if (col.num) return Number(v) || 0;
  return String(v);
}

function screenCell(col, row, index, data) {
  if (col.html) return col.html(row, index, data);
  const v = plainCell(col, row, index, data);
  if (col.num) return col.qty ? fmtQty(v) : fmtNum(v);
  return v === '' ? '<span class="muted">—</span>' : esc(v);
}

/* ------------------------------- الإجماليات ------------------------------ */

function totalsOf(scope, rows, data) {
  if (scope === 'certs') {
    return rows.reduce((a, c) => {
      a[0].value += 1;
      a[1].value += parseNum(c.totInvEGP);
      a[2].value += parseNum(c.totNetTon);
      a[3].value += certSupportTotal(c);
      a[4].value += collectedNetForCert(data.collections, c.certNo);
      return a;
    }, [
      { label: 'عدد الشهادات', value: 0, num: true },
      { label: 'إجمالي القيمة (ج.م)', value: 0, num: true },
      { label: 'إجمالي الكمية (طن)', value: 0, num: true, qty: true },
      { label: 'إجمالي الدعم المستحق', value: 0, num: true },
      { label: 'إجمالي المحصل', value: 0, num: true }
    ]);
  }
  if (scope === 'inbounds') {
    return rows.reduce((a, i) => {
      const s = inboundStats(data, i.id);
      a[0].value += 1;
      a[1].value += parseNum(i.qty);
      a[2].value += parseNum(i.taxValue);
      a[3].value += s ? s.remainingTax : 0;
      return a;
    }, [
      { label: 'عدد شهادات الوارد', value: 0, num: true },
      { label: 'إجمالي الكمية (طن)', value: 0, num: true, qty: true },
      { label: 'إجمالي الضمانات', value: 0, num: true },
      { label: 'الضمان المتبقي', value: 0, num: true }
    ]);
  }
  if (scope === 'shipments') {
    const released = rows.filter((s) => s.status === 'مفرج عنها').length;
    const open = rows.filter((s) => s.status !== 'مفرج عنها' && s.status !== 'تم الإغلاق').length;
    const late = rows.filter((s) => { const d = daysUntil(s.free); return d !== null && d < 0 && s.status !== 'مفرج عنها'; }).length;
    return [
      { label: 'عدد الشحنات', value: rows.length, num: true },
      { label: 'مفرج عنها', value: released, num: true },
      { label: 'قيد التخليص', value: open, num: true },
      { label: 'تجاوزت فترة السماح', value: late, num: true }
    ];
  }
  const certs = rows.filter((r) => r.kind === 'شهادة جمركية').length;
  const inbs = rows.filter((r) => r.kind === 'شهادة وارد').length;
  const ships = rows.filter((r) => r.kind === 'شحنة').length;
  return [
    { label: 'شهادات جمركية', value: certs, num: true },
    { label: 'شهادات وارد', value: inbs, num: true },
    { label: 'شحنات', value: ships, num: true },
    { label: 'إجمالي السجلات', value: rows.length, num: true }
  ];
}

function scopeLabel(scope) {
  const hit = SCOPES.find((s) => s[0] === scope);
  return hit ? hit[1] : '';
}

function statusesFor(scope) {
  if (scope === 'certs') return SUBSIDY_STATUS;
  if (scope === 'inbounds') return INBOUND_STATUS;
  if (scope === 'shipments') return SHIPMENT_STATUS;
  return [];
}

function yearsFor(scope, data) {
  const source = scope === 'certs' ? (data.subsidyCerts || []) : scope === 'inbounds' ? (data.inbounds || []) : (data.shipments || []);
  return [...new Set(source.map((r) => yearOf(scope, r)).filter(Boolean))].sort();
}

function rowsFor(scope, data) {
  if (scope === 'certs') return certsRows(data);
  if (scope === 'inbounds') return inboundRows(data);
  if (scope === 'shipments') return shipmentRows(data);
  return allRows(data);
}

/* -------------------------------- الطباعة ------------------------------- */

function queryDocument(scope, rows, data, totals) {
  const settings = data.settings || {};
  const cols = COLUMNS[scope];
  const filters = [
    state.year ? `السنة: ${state.year}` : 'كل السنوات',
    state.status ? `الحالة: ${state.status}` : 'كل الحالات',
    state.q ? `بحث: ${state.q}` : ''
  ].filter(Boolean).join(' — ');
  const cls = cols.length >= 10 ? ' compact' : '';
  return `
    <div class="print-doc">
      <header class="print-head">
        <div>
          <h1>${esc(settings.org || '')}</h1>
          <p>${esc(settings.dept || '')}</p>
        </div>
        <div class="print-meta">
          <div>نتيجة استعلام ${esc(scopeLabel(scope))}</div>
          <div>${esc(filters)}</div>
        </div>
      </header>
      <table class="data${cls}">
        <thead><tr>${cols.map((c) => `<th class="${c.num ? 'num' : ''}">${esc(c.label)}</th>`).join('')}</tr></thead>
        <tbody>
          ${rows.length ? rows.map((r, i) => `<tr>${cols.map((c) => {
            const v = plainCell(c, r, i, data);
            return `<td class="${c.num ? 'num' : ''}">${c.num ? (c.qty ? fmtQty(v) : fmtNum(v)) : esc(v)}</td>`;
          }).join('')}</tr>`).join('') : `<tr><td colspan="${cols.length}" style="text-align:center">لا توجد نتائج</td></tr>`}
        </tbody>
      </table>
      <table class="data" style="margin-top:10px;width:auto">
        <tbody>
          ${totals.map((t) => `<tr><th style="text-align:start">${esc(t.label)}</th><td class="num">${t.qty ? fmtQty(t.value) : fmtNum(t.value)}</td></tr>`).join('')}
        </tbody>
      </table>
      <footer class="print-foot">
        <span>${esc(settings.org || '')}</span>
        <span>${esc(settings.dept || '')}</span>
      </footer>
    </div>`;
}

/* -------------------------------- الواجهة ------------------------------- */

export default {
  title: 'استعلام',
  subtitle: 'بحث واحد في الشهادات الجمركية وشهادات الوارد والشحنات',

  actions() {
    return `<button class="btn btn-ghost btn-sm" data-action="print">${icon('print', 16)} طباعة / PDF</button>
      <button class="btn btn-primary btn-sm" data-action="excel">${icon('download', 16)} تصدير Excel</button>`;
  },

  onAction(action, btn, ctx) {
    const data = ctx.data;
    const rows = rowsFor(state.scope, data);
    const totals = totalsOf(state.scope, rows, data);
    if (action === 'print') {
      printHTML(queryDocument(state.scope, rows, data, totals), `نتيجة استعلام ${scopeLabel(state.scope)}`);
    }
    if (action === 'excel') {
      const cols = COLUMNS[state.scope];
      const sheet = [cols.map((c) => c.label)];
      rows.forEach((r, i) => sheet.push(cols.map((c) => plainCell(c, r, i, data))));
      sheet.push([]);
      totals.forEach((t) => sheet.push([t.label, t.value]));
      exportXLSX(`نتيجة_الاستعلام_${scopeLabel(state.scope)}.xlsx`, [{ name: 'استعلام', rows: sheet }]);
    }
  },

  render(root, ctx) {
    const data = ctx.data;
    const scope = state.scope;
    const rows = rowsFor(scope, data);
    const totals = totalsOf(scope, rows, data);
    const years = yearsFor(scope, data);
    const statuses = statusesFor(scope);
    const cols = COLUMNS[scope];

    root.innerHTML = `
      <div class="card no-print">
        <div class="card-body">
          <div class="row" style="gap:6px;margin-bottom:12px;flex-wrap:wrap">
            ${SCOPES.map(([id, label]) => `<button class="btn ${state.scope === id ? 'btn-primary' : 'btn-ghost'} btn-sm" data-scope="${id}">${esc(label)}</button>`).join('')}
          </div>
          <div class="filters">
            <div class="search-wrap">${icon('search', 16)}
              <input id="q-text" type="search" placeholder="رقم، اسم، فاتورة، بوليصة، ACID" value="${esc(state.q)}">
            </div>
            <select id="q-year"><option value="">كل السنوات</option>
              ${years.map((y) => `<option value="${esc(y)}" ${state.year === y ? 'selected' : ''}>${esc(y)}</option>`).join('')}
            </select>
            ${statuses.length ? `<select id="q-status"><option value="">كل الحالات</option>
              ${statuses.map((s) => `<option value="${esc(s)}" ${state.status === s ? 'selected' : ''}>${esc(s)}</option>`).join('')}
            </select>` : ''}
          </div>
        </div>
      </div>

      <div class="grid kpi" style="margin-bottom:14px">
        ${totals.map((t) => `<div class="kpi-card"><div class="kpi-num">${t.qty ? fmtQty(t.value) : fmtNum(t.value)}</div><div class="kpi-lbl">${esc(t.label)}</div></div>`).join('')}
      </div>

      <div class="card">
        <div class="card-head">
          <h2>نتيجة الاستعلام — ${esc(scopeLabel(scope))}</h2>
          <span class="hint">${rows.length} سجل</span>
        </div>
        <div class="card-body tight" id="q-table"></div>
      </div>`;

    const host = root.querySelector('#q-table');
    host.innerHTML = dataTable({
      columns: cols.map((c) => ({
        label: c.label,
        align: c.num ? 'end' : '',
        render: (r, i) => screenCell(c, r, i, data)
      })),
      rows,
      empty: 'لا توجد نتائج مطابقة للبحث'
    });

    root.querySelectorAll('[data-scope]').forEach((b) => {
      b.addEventListener('click', () => {
        state.scope = b.dataset.scope;
        state.year = '';
        state.status = '';
        this.render(root, ctx);
      });
    });

    const q = root.querySelector('#q-text');
    q.addEventListener('input', debounce(() => { state.q = q.value.trim(); this.render(root, ctx); }, 220));
    root.querySelector('#q-year').addEventListener('change', (e) => { state.year = e.target.value; this.render(root, ctx); });
    const st = root.querySelector('#q-status');
    if (st) st.addEventListener('change', (e) => { state.status = e.target.value; this.render(root, ctx); });
  }
};
