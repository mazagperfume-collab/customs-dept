/**
 * قاعدة البنود الجمركية + حاسبة تقدير الضريبة الجمركية والقيمة المضافة.
 */
import { fmtNum, fmtEGP, parseNum } from '../calc.js';
import { icon, esc, dash, dataTable, formModal, confirmAction, toast, exportXLSX, searchMatch, bindBulk } from '../ui.js';

const state = { q: '' };

function openHSForm(ctx, values = {}) {
  return formModal({
    title: values.id ? 'تعديل بند جمركي' : 'إضافة صنف وبند جمركي',
    fields: [
      { name: 'code', label: 'كود الصنف', required: true },
      { name: 'desc', label: 'وصف الصنف', required: true },
      { name: 'num', label: 'البند الجمركي (HS Code)', required: true, placeholder: '3923.21.00.00' },
      { name: 'duty', label: 'الضريبة الجمركية %', type: 'number', step: '0.01' },
      { name: 'vat', label: 'القيمة المضافة %', type: 'number', step: '0.01' },
      { name: 'agr', label: 'الاتفاقية التجارية', placeholder: 'أوروبية / عربية / كوميسا / لا يوجد' },
      { name: 'reg', label: 'الجهات الرقابية', placeholder: 'رقابة صناعية / مواصفات وجودة' },
      { name: 'notes', label: 'ملاحظات الفحص', type: 'textarea', span: 'full' }
    ],
    values: { vat: 14, ...values },
    submitLabel: values.id ? 'حفظ التعديل' : 'إضافة الصنف',
    onSubmit: async (vals) => {
      if (values.id) await ctx.store.update('hs', values.id, vals);
      else await ctx.store.insert('hs', vals);
      toast('تم الحفظ', 'ok');
      ctx.refresh();
      return false;
    }
  });
}

export default {
  title: 'البنود الجمركية',
  subtitle: 'قاعدة الأصناف والبنود والضريبة الجمركية',

  actions() {
    return `<button class="btn btn-ghost btn-sm" data-action="export">${icon('download', 16)} تصدير Excel</button>
      <button class="btn btn-primary btn-sm" data-action="add">${icon('plus', 16)} صنف جديد</button>`;
  },

  onAction(action, btn, ctx) {
    if (action === 'add') openHSForm(ctx);
    if (action === 'export') {
      const rows = [['كود الصنف', 'الوصف', 'البند الجمركي', 'جمارك %', 'قيمة مضافة %', 'الاتفاقية', 'الجهات الرقابية', 'ملاحظات']];
      (ctx.data.hs || []).forEach((h) => rows.push([h.code, h.desc, h.num, parseNum(h.duty), parseNum(h.vat), h.agr, h.reg, h.notes]));
      exportXLSX('البنود_الجمركية.xlsx', [{ name: 'البنود', rows }]);
    }
  },

  render(root, ctx) {
    const data = ctx.data;
    const rows = (data.hs || []).filter((h) => !state.q || searchMatch([h.code, h.desc, h.num, h.agr, h.reg].join(' '), state.q));

    root.innerHTML = `
      <div class="grid two">
        <div class="card">
          <div class="card-body">
            <div class="filters" style="grid-template-columns:1fr">
              <div class="search-wrap">${icon('search', 16)}
                <input id="hs-q" type="search" placeholder="ابحث بكود الصنف أو البند أو الوصف" value="${esc(state.q)}">
              </div>
            </div>
          </div>
          <div class="card-head" style="border-top:1px solid var(--line-soft)">
            <h2>قاعدة بيانات البنود الجمركية</h2><span class="hint">${rows.length} صنف</span>
          </div>
          <div class="card-body tight" id="hs-table"></div>
        </div>

        <div class="card">
          <div class="card-head"><h2>حاسبة تقدير الجمارك</h2><span class="hint">تقدير سريع قبل الشحن</span></div>
          <div class="card-body">
            <div class="form-grid">
              <div class="field"><label>الصنف</label>
                <select id="calc-item"><option value="">اختر صنفًا</option>
                  ${(data.hs || []).map((h) => `<option value="${esc(h.id)}">${esc(h.desc)} — ${esc(h.num)}</option>`).join('')}
                </select>
              </div>
              <div class="field"><label>القيمة بالعملة</label><input id="calc-val" type="number" step="0.01" value="0"></div>
              <div class="field"><label>سعر الصرف</label><input id="calc-fx" type="number" step="0.0001" value="1"></div>
            </div>
            <div class="divider"></div>
            <div id="calc-out" class="small muted">اختر صنفًا وأدخل القيمة لعرض التقدير.</div>
          </div>
        </div>
      </div>`;

    const host = root.querySelector('#hs-table');
    host.innerHTML = dataTable({
      columns: [
        { label: 'كود الصنف', render: (r) => `<span class="strong">${esc(r.code || '—')}</span>` },
        { label: 'الوصف', render: (r) => esc(r.desc || '—') },
        { label: 'البند الجمركي', render: (r) => `<span class="mono">${esc(r.num || '—')}</span>` },
        { label: 'جمارك %', align: 'end', render: (r) => fmtNum(r.duty) },
        { label: 'ق.مضافة %', align: 'end', render: (r) => fmtNum(r.vat) },
        { label: 'الاتفاقية', render: (r) => esc(r.agr || '—') },
        { label: 'الجهات الرقابية', render: (r) => esc(r.reg || '—') },
        { label: 'إجراءات', align: 'end', render: (r) => `<div class="row-actions">
            <button class="btn btn-ghost btn-sm" data-edit="${esc(r.id)}">تعديل</button>
            <button class="btn btn-danger btn-sm" data-del="${esc(r.id)}">حذف</button>
          </div>` }
      ],
      rows,
      selectable: true,
      bulkCollection: 'hs',
      bulkNoun: 'بند جمركي',
      empty: 'لا توجد بنود جمركية مسجلة'
    });
    bindBulk({ root, ctx });

    host.addEventListener('click', async (e) => {
      const edit = e.target.closest('[data-edit]');
      const del = e.target.closest('[data-del]');
      if (edit) openHSForm(ctx, data.hs.find((h) => h.id === edit.dataset.edit));
      if (del) {
        const row = data.hs.find((h) => h.id === del.dataset.del);
        if (await confirmAction({ title: 'حذف صنف', message: `سيتم حذف ${row.desc}.`, confirmLabel: 'حذف', danger: true })) {
          await ctx.store.remove('hs', row.id);
          toast('تم الحذف', 'ok');
          ctx.refresh();
        }
      }
    });

    const q = root.querySelector('#hs-q');
    q.addEventListener('input', () => { state.q = q.value.trim(); this.render(root, ctx); });

    const calc = () => {
      const item = (data.hs || []).find((h) => h.id === root.querySelector('#calc-item').value);
      const val = parseNum(root.querySelector('#calc-val').value);
      const fx = parseNum(root.querySelector('#calc-fx').value) || 1;
      const out = root.querySelector('#calc-out');
      if (!item || !val) {
        out.innerHTML = '<span class="muted">اختر صنفًا وأدخل القيمة لعرض التقدير.</span>';
        return;
      }
      const egp = val * fx;
      const duty = egp * (parseNum(item.duty) / 100);
      const vat = (egp + duty) * (parseNum(item.vat) / 100);
      out.innerHTML = `
        <dl class="dl">
          <div><dt>القيمة بالمصري</dt><dd>${fmtEGP(egp)}</dd></div>
          <div><dt>الضريبة الجمركية (${fmtNum(item.duty)}%)</dt><dd>${fmtEGP(duty)}</dd></div>
          <div><dt>القيمة المضافة (${fmtNum(item.vat)}%)</dt><dd>${fmtEGP(vat)}</dd></div>
          <div><dt>إجمالي التقدير</dt><dd><span class="strong">${fmtEGP(egp + duty + vat)}</span></dd></div>
        </dl>
        <p class="small muted" style="margin-top:8px">تقدير مبدئي على أساس البند المسجل — الرسوم النهائية حسب تقييم الجمرك.</p>`;
    };
    ['#calc-item', '#calc-val', '#calc-fx'].forEach((sel) => {
      const el = root.querySelector(sel);
      el.addEventListener('input', calc);
      el.addEventListener('change', calc);
    });
  }
};
