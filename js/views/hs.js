/**
 * قاعدة البنود الجمركية + حاسبة تقدير الضريبة الجمركية والقيمة المضافة.
 */
import { fmtNum, fmtEGP, parseNum } from '../calc.js';
import { icon, esc, dash, pill, dataTable, formModal, confirmAction, toast, exportXLSX, searchMatch, bindBulk, debounce, withFocusKept } from '../ui.js';

const state = { q: '' };

/** أرقام البند بس — للمقارنة بين «3904.10.00.00» و«3904100000» */
export function hsCodeDigits(value) {
  return String(value === null || value === undefined ? '' : value).replace(/[^\d]/g, '');
}

/** عرض البند بالشكل اللي التعريفة بتستعمله: 3904.10.00.00 */
export function formatHsCode(value) {
  const digits = hsCodeDigits(value);
  if (digits.length !== 10) return String(value === null || value === undefined ? '' : value).trim();
  return `${digits.slice(0, 4)}.${digits.slice(4, 6)}.${digits.slice(6, 8)}.${digits.slice(8, 10)}`;
}

/** البند معفى: ضريبة الوارد اتكتبت 0% صريحة (مش فاضية). */
export function hsExempt(h = {}) {
  const duty = h.duty;
  return String(duty === null || duty === undefined ? '' : duty).trim() !== '' && parseNum(duty) === 0;
}

function parseAgreements(text) {
  return String(text || '').split('\n')
    .map((line) => line.trim()).filter(Boolean)
    .map((line) => {
      const parts = line.split('|');
      const rate = parts.length > 1 ? String(parts[1] || '').trim() : '';
      return { name: String(parts[0] || '').trim(), rate: rate === '' ? '' : parseNum(rate) };
    })
    .filter((a) => a.name);
}

function formatAgreements(list) {
  return (Array.isArray(list) ? list : [])
    .map((a) => `${a.name} | ${a.rate === '' || a.rate === null || a.rate === undefined ? '' : parseNum(a.rate)}`)
    .join('\n');
}

/** ملخص الاتفاقيات التفضيلية للبند */
export function agreementsSummary(h = {}) {
  const list = Array.isArray(h.agreements) ? h.agreements : [];
  if (list.length) {
    return list.map((a) => `${a.name}${a.rate === '' || a.rate === null || a.rate === undefined ? '' : ` ${fmtNum(a.rate)}%`}`).join(' • ');
  }
  return String(h.agr || '').trim();
}

/** نص رسم الإغراق: نسبة أو مبلغ للطن */
export function dumpLabel(h = {}) {
  const rate = parseNum(h.dumpRate);
  const perTon = parseNum(h.dumpPerTon);
  if (rate > 0) return `${fmtNum(rate)}%`;
  if (perTon > 0) return `${fmtNum(perTon)} ج.م/طن`;
  return '';
}

/** وصف البند في القوائم المنسدلة */
export function hsBandLabel(h = {}) {
  const name = h.desc || h.code || 'بند';
  const code = h.num || h.code || '';
  return `${name} — ${code}${hsExempt(h) ? ' (معفى)' : ''}`;
}

function openHSForm(ctx, values = {}) {
  const isEdit = Boolean(values.id);
  const blank = (v) => (v === null || v === undefined ? '' : v);
  const formValues = {
    vat: 14,
    ...values,
    duty: blank(values.duty),
    dumpRate: blank(values.dumpRate),
    dumpPerTon: blank(values.dumpPerTon),
    agreementsText: formatAgreements(values.agreements)
  };
  return formModal({
    title: isEdit ? 'تعديل بند جمركي' : 'إضافة صنف وبند جمركي',
    fields: [
      { name: 'code', label: 'كود الصنف', required: true },
      { name: 'desc', label: 'وصف الصنف', required: true },
      { name: 'num', label: 'البند الجمركي (HS Code)', required: true, placeholder: '3904.10.00.00', help: 'عشرة أرقام زي ما التعريفة بتستعملها.' },
      { name: 'duty', label: 'الضريبة الجمركية %', type: 'number', step: '0.01', help: '0% معناها البند معفى، وهتظهر عليه علامة «معفى».' },
      { name: 'vat', label: 'القيمة المضافة %', type: 'number', step: '0.01' },
      { name: 'agreementsText', label: 'الاتفاقيات التفضيلية', type: 'textarea', span: 'full', rows: 2, placeholder: 'اتفاقية الشراكة المصرية الأوروبية | 2.5', help: 'كل اتفاقية في سطر: الاسم | النسبة %. سيبها فاضية لو مش متأكد.' },
      { name: 'dumpRate', label: 'رسم إغراق % من القيمة', type: 'number', step: '0.01', help: 'سيبه فاضي لو مش متأكد — رسوم الإغراق بتتصدر بقرارات وبتتغير.' },
      { name: 'dumpPerTon', label: 'رسم إغراق (ج.م / طن)', type: 'number', step: '0.01' },
      { name: 'dumpNote', label: 'ملاحظة رسوم الإغراق', span: 'full', placeholder: 'مثال: قرار رقم ... — يحتاج تأكيد' },
      { name: 'reg', label: 'الجهات الرقابية', placeholder: 'رقابة صناعية / مواصفات وجودة' },
      { name: 'notes', label: 'ملاحظات الفحص ومصدر النِسَب', type: 'textarea', span: 'full' }
    ],
    values: formValues,
    submitLabel: isEdit ? 'حفظ التعديل' : 'إضافة الصنف',
    onSubmit: async (vals, helpers) => {
      const raw = (id) => {
        const el = helpers && helpers.formEl ? helpers.formEl.querySelector(`#${id}`) : null;
        return el ? String(el.value || '').trim() : '';
      };
      const agreements = parseAgreements(vals.agreementsText);
      const payload = {
        ...vals,
        num: formatHsCode(vals.num),
        duty: raw('f_duty') === '' ? '' : parseNum(vals.duty),
        vat: raw('f_vat') === '' ? '' : parseNum(vals.vat),
        dumpRate: raw('f_dumpRate') === '' ? '' : parseNum(vals.dumpRate),
        dumpPerTon: raw('f_dumpPerTon') === '' ? '' : parseNum(vals.dumpPerTon),
        agreements,
        agr: agreements.map((a) => a.name).join('، ')
      };
      delete payload.agreementsText;
      if (isEdit) await ctx.store.update('hs', values.id, payload);
      else await ctx.store.insert('hs', payload);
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
      const rows = [['كود الصنف', 'الوصف', 'البند الجمركي', 'معفى', 'جمارك %', 'قيمة مضافة %', 'الاتفاقيات التفضيلية', 'إغراق %', 'إغراق ج.م/طن', 'ملاحظة الإغراق', 'الجهات الرقابية', 'ملاحظات']];
      (ctx.data.hs || []).forEach((h) => rows.push([
        h.code, h.desc, h.num, hsExempt(h) ? 'معفى' : '', parseNum(h.duty), parseNum(h.vat),
        agreementsSummary(h), parseNum(h.dumpRate), parseNum(h.dumpPerTon), h.dumpNote, h.reg, h.notes
      ]));
      exportXLSX('البنود_الجمركية.xlsx', [{ name: 'البنود', rows }]);
    }
  },

  render(root, ctx) {
    const data = ctx.data;
    const rows = (data.hs || []).filter((h) => !state.q || searchMatch([h.code, h.desc, h.num, h.agr, agreementsSummary(h), h.dumpNote, h.reg].join(' '), state.q));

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
                  ${(data.hs || []).map((h) => `<option value="${esc(h.id)}">${esc(hsBandLabel(h))}</option>`).join('')}
                </select>
              </div>
              <div class="field"><label>القيمة بالعملة</label><input id="calc-val" type="text" inputmode="decimal" dir="ltr" autocomplete="off" value="0"></div>
              <div class="field"><label>سعر الصرف</label><input id="calc-fx" type="text" inputmode="decimal" dir="ltr" autocomplete="off" value="1"></div>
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
        { label: 'جمارك %', align: 'end', render: (r) => (hsExempt(r) ? pill('معفى', 'ok') : (String(r.duty === null || r.duty === undefined ? '' : r.duty).trim() === '' ? '<span class="muted">—</span>' : fmtNum(r.duty))) },
        { label: 'ق.مضافة %', align: 'end', render: (r) => (String(r.vat === null || r.vat === undefined ? '' : r.vat).trim() === '' ? '<span class="muted">—</span>' : fmtNum(r.vat)) },
        { label: 'الاتفاقية', render: (r) => (agreementsSummary(r) ? esc(agreementsSummary(r)) : '—') },
        { label: 'إغراق', render: (r) => (dumpLabel(r) ? esc(dumpLabel(r)) : '<span class="muted">—</span>') },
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
    q.addEventListener('input', debounce(() => { state.q = q.value.trim(); withFocusKept(() => this.render(root, ctx))(); }, 200));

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
