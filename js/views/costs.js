/**
 * العهد والتكاليف الفعلية لكل شحنة.
 */
import { costTotals, fmtDate, fmtNum, fmtEGP, parseNum, todayISO } from '../calc.js';
import { COST_FIELDS, CUSTODY_STATUS, CURRENCIES } from '../schema.js';
import { icon, esc, pill, dataTable, formModal, confirmAction, toast, exportXLSX, searchMatch, bindBulk, debounce, withFocusKept } from '../ui.js';

const state = { q: '', st: '' };

function openCostForm(ctx, values = {}) {
  const data = ctx.data;
  const shipmentCodes = [...new Set((data.shipments || []).map((s) => s.code).filter(Boolean))];
  return formModal({
    title: values.id ? 'تعديل سجل عهدة' : 'تسجيل تكلفة وعهدة شحنة',
    fields: [
      { name: 'sh', label: 'رقم الشحنة', required: true, placeholder: shipmentCodes[0] || 'SH-2026-001' },
      { name: 'date', label: 'التاريخ', type: 'date' },
      { name: 'val', label: 'قيمة الفاتورة (عملة)', type: 'number', step: '0.01' },
      { name: 'cur', label: 'العملة', type: 'select', options: CURRENCIES },
      { name: 'fx', label: 'سعر الصرف', type: 'number', step: '0.0001' },
      ...COST_FIELDS.map((f) => ({ name: f.key, label: `${f.label} (ج.م)`, type: 'number', step: '0.01' })),
      { name: 'st', label: 'حالة العهدة', type: 'select', options: CUSTODY_STATUS },
      { name: 'notes', label: 'ملاحظات', type: 'textarea', span: 'full' }
    ],
    values: { date: todayISO(), cur: 'USD', fx: 1, st: CUSTODY_STATUS[0], ...values },
    submitLabel: values.id ? 'حفظ التعديل' : 'حفظ التكلفة',
    onSubmit: async (vals) => {
      if (values.id) await ctx.store.update('costs', values.id, vals);
      else await ctx.store.insert('costs', vals);
      toast('تم حفظ سجل العهدة', 'ok');
      ctx.refresh();
      return false;
    }
  });
}

export default {
  title: 'العهد والتكاليف',
  subtitle: 'التكاليف الفعلية لكل شحنة وحالة التسوية',

  actions() {
    return `<button class="btn btn-ghost btn-sm" data-action="export">${icon('download', 16)} تصدير Excel</button>
      <button class="btn btn-primary btn-sm" data-action="add">${icon('plus', 16)} سجل عهدة</button>`;
  },

  onAction(action, btn, ctx) {
    if (action === 'add') openCostForm(ctx);
    if (action === 'export') {
      const rows = [['رقم الشحنة', 'التاريخ', 'الفاتورة', 'العملة', 'سعر الصرف', 'بالجنيه', ...COST_FIELDS.map((f) => f.short), 'الإجمالي الفعلي', 'العهدة', 'ملاحظات']];
      (ctx.data.costs || []).forEach((c) => {
        const t = costTotals(c);
        rows.push([c.sh, fmtDate(c.date), parseNum(c.val), c.cur, parseNum(c.fx), t.egp, ...COST_FIELDS.map((f) => parseNum(c[f.key])), t.total, c.st, c.notes]);
      });
      exportXLSX('العهد_والتكاليف.xlsx', [{ name: 'العهد والتكاليف', rows }]);
    }
  },

  render(root, ctx) {
    const data = ctx.data;
    const rows = (data.costs || []).filter((c) => {
      if (state.st && c.st !== state.st) return false;
      if (state.q && !searchMatch([c.sh, c.notes, c.cur].join(' '), state.q)) return false;
      return true;
    });
    const totals = rows.reduce((acc, c) => {
      const t = costTotals(c);
      acc.total += t.total;
      acc.egp += t.egp;
      acc.pen += parseNum(c.pen);
      return acc;
    }, { total: 0, egp: 0, pen: 0 });

    root.innerHTML = `
      <div class="grid kpi" style="margin-bottom:14px">
        <div class="kpi-card"><div class="kpi-num">${fmtNum(totals.total)}</div><div class="kpi-lbl">إجمالي التكاليف الفعلية (ج.م)</div><div class="kpi-sub">منها قيمة فواتير ${fmtEGP(totals.egp)}</div></div>
        <div class="kpi-card warn"><div class="kpi-num">${fmtNum(totals.pen)}</div><div class="kpi-lbl">غرامات وأرضيات</div></div>
        <div class="kpi-card"><div class="kpi-num">${rows.filter((c) => c.st !== 'تمت التسوية').length}</div><div class="kpi-lbl">عهد غير مسواة</div></div>
      </div>

      <div class="card">
        <div class="card-body">
          <div class="filters">
            <div class="search-wrap">${icon('search', 16)}
              <input id="cost-q" type="search" placeholder="ابحث برقم الشحنة" value="${esc(state.q)}">
            </div>
            <select id="cost-st"><option value="">كل حالات العهدة</option>
              ${CUSTODY_STATUS.map((s) => `<option value="${esc(s)}" ${state.st === s ? 'selected' : ''}>${esc(s)}</option>`).join('')}
            </select>
          </div>
        </div>
        <div class="card-head" style="border-top:1px solid var(--line-soft)">
          <h2>سجل العهد والتكاليف الفعلية</h2><span class="hint">${rows.length} سجل</span>
        </div>
        <div class="card-body tight" id="cost-table"></div>
      </div>`;

    const host = root.querySelector('#cost-table');
    host.innerHTML = dataTable({
      columns: [
        { label: 'رقم الشحنة', render: (r) => `<span class="strong">${esc(r.sh || '—')}</span>` },
        { label: 'التاريخ', render: (r) => esc(fmtDate(r.date)) },
        { label: 'الفاتورة', align: 'end', render: (r) => `${fmtNum(r.val)} ${esc(r.cur || '')}` },
        { label: 'سعر الصرف', align: 'end', render: (r) => fmtNum(r.fx) },
        { label: 'بالجنيه', align: 'end', render: (r) => fmtNum(costTotals(r).egp) },
        ...COST_FIELDS.map((f) => ({ label: f.short, align: 'end', render: (r) => fmtNum(r[f.key]) })),
        { label: 'الإجمالي الفعلي', align: 'end', render: (r) => `<span class="strong">${fmtNum(costTotals(r).total)}</span>` },
        { label: 'العهدة', render: (r) => pill(r.st || '—', r.st === 'تمت التسوية' ? 'ok' : r.st === 'معلقة' ? 'warn' : 'info') },
        { label: 'إجراءات', align: 'end', render: (r) => `<div class="row-actions">
            <button class="btn btn-ghost btn-sm" data-edit="${esc(r.id)}">تعديل</button>
            <button class="btn btn-danger btn-sm" data-del="${esc(r.id)}">حذف</button>
          </div>` }
      ],
      rows,
      selectable: true,
      bulkCollection: 'costs',
      bulkNoun: 'سجل عهدة',
      empty: 'لا توجد سجلات عهدة'
    });
    bindBulk({ root, ctx });

    host.addEventListener('click', async (e) => {
      const edit = e.target.closest('[data-edit]');
      const del = e.target.closest('[data-del]');
      if (edit) openCostForm(ctx, data.costs.find((c) => c.id === edit.dataset.edit));
      if (del) {
        const row = data.costs.find((c) => c.id === del.dataset.del);
        if (await confirmAction({ title: 'حذف سجل عهدة', message: `سيتم حذف سجل الشحنة ${row.sh}.`, confirmLabel: 'حذف', danger: true })) {
          await ctx.store.remove('costs', row.id);
          toast('تم الحذف', 'ok');
          ctx.refresh();
        }
      }
    });

    const q = root.querySelector('#cost-q');
    q.addEventListener('input', debounce(() => { state.q = q.value.trim(); withFocusKept(() => this.render(root, ctx))(); }, 200));
    root.querySelector('#cost-st').addEventListener('change', (e) => { state.st = e.target.value; this.render(root, ctx); });
  }
};
