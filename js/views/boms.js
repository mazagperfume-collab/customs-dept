/**
 * معادلات التصنيع والهالك (BOM) — تربط كل منتج تام الصنع بالخامات المستوردة.
 */
import { recalcFIFO, fmtNum, fmtQty, parseNum } from '../calc.js';
import { icon, esc, pill, dash, dataTable, formModal, confirmAction, toast, exportXLSX, searchMatch, importModal, downloadTemplate, bindBulk } from '../ui.js';

function openBomForm(ctx, values = {}) {
  const data = ctx.data;
  const materials = [...new Set((data.inbounds || []).map((i) => i.materialName).filter(Boolean))];
  const products = [...new Set((data.boms || []).map((b) => b.prodCode).filter(Boolean))];
  return formModal({
    title: values.id ? 'تعديل معادلة تصنيع' : 'إضافة معادلة تصنيع وهالك معتمدة (BOM)',
    fields: [
      { name: 'prodCode', label: 'كود المنتج النهائي', required: true, placeholder: 'مثال: PIPE-PVC-WHT' },
      { name: 'prodName', label: 'اسم المنتج التام (الصادر)', required: true, placeholder: 'مثال: مواسير صرف أبيض UPVC' },
      { name: 'productType', label: 'نوع المنتج', placeholder: 'مثال: مواسير أبيض / مواسير رمادي' },
      { name: 'materialName', label: 'الخامة المستوردة المرتبطة', required: true, placeholder: materials[0] || 'اسم الخامة كما في شهادة الوارد' },
      { name: 'consumptionPct', label: 'نسبة استهلاك الخامة من وزن المنتج (%)', type: 'number', step: '0.01', help: 'مثال: 80 يعني كل طن منتج يستهلك 0.8 طن خامة' },
      { name: 'wastePct', label: 'نسبة الهالك المسموحة (%)', type: 'number', step: '0.01', required: true },
      { name: 'netQty', label: 'الاستهلاك الصافي للوحدة (للمعادلات القديمة)', type: 'number', step: '0.0001' }
    ],
    values: { wastePct: 0, ...values },
    note: materials.length ? `الخامات المتاحة في شهادات الوارد: ${materials.slice(0, 6).join(' — ')}` : 'لا توجد خامات مسجلة بعد؛ سجّل شهادة وارد أولًا.',
    submitLabel: values.id ? 'حفظ التعديل' : 'حفظ المعادلة',
    onSubmit: async (vals, helpers) => {
      const pct = Number(vals.consumptionPct);
      if (!pct && !Number(vals.netQty)) {
        helpers.error('أدخل نسبة استهلاك الخامة من وزن المنتج أو الاستهلاك الصافي.');
        return true;
      }
      if (pct > 100) {
        helpers.error('نسبة استهلاك الخامة لا يمكن أن تتجاوز 100%.');
        return true;
      }
      const totalQtyPerUnit = Number(vals.netQty) * (1 + Number(vals.wastePct) / 100);
      const payload = {
        ...vals,
        unit: 'طن',
        consumptionPct: pct > 0 ? pct : null,
        totalQtyPerUnit: Math.round(totalQtyPerUnit * 100000) / 100000
      };
      if (values.id) await ctx.store.update('boms', values.id, payload);
      else await ctx.store.insert('boms', payload);
      const recalculated = recalcFIFO(ctx.store.state);
      await ctx.store.replaceCollection('outbounds', recalculated.outbounds);
      toast('تم حفظ المعادلة وإعادة حساب التسويات', 'ok');
      ctx.refresh();
      return false;
    }
  });
}

/** أعمدة قالب الاستيراد — مطابقة لما يقرأه الاستيراد. */
export const BOM_TEMPLATE = {
  filename: 'قالب_معادلات_التصنيع_BOM.xlsx',
  columns: ['كود المنتج', 'اسم المنتج', 'نوع المنتج', 'الخامة المستوردة', 'نسبة الاستهلاك %', 'الاستهلاك الصافي', 'نسبة الهالك %'],
  sample: {
    'كود المنتج': 'PROD-TEST', 'اسم المنتج': 'منتج تجريبي', 'نوع المنتج': 'نوع تجريبي',
    'الخامة المستوردة': 'خامة تجريبية', 'نسبة الاستهلاك %': 80, 'الاستهلاك الصافي': '', 'نسبة الهالك %': 0.3
  }
};

export default {
  title: 'معادلات التصنيع',
  subtitle: 'BOM ونسب الهالك المعتمدة',

  actions() {
    return `<button class="btn btn-ghost btn-sm" data-action="template">${icon('download', 16)} قالب Excel</button>
      <button class="btn btn-ghost btn-sm" data-action="import">${icon('upload', 16)} استيراد Excel</button>
      <button class="btn btn-ghost btn-sm" data-action="export">${icon('download', 16)} تصدير Excel</button>
      <button class="btn btn-primary btn-sm" data-action="add">${icon('plus', 16)} معادلة جديدة</button>`;
  },

  onAction(action, btn, ctx) {
    if (action === 'add') openBomForm(ctx);
    if (action === 'template') downloadTemplate(BOM_TEMPLATE.filename, BOM_TEMPLATE.columns, BOM_TEMPLATE.sample);
    if (action === 'import') {
      const pick = (o, keys) => {
        for (const k of keys) {
          const hit = Object.keys(o).find((h) => h.replace(/\s+/g, ' ').trim() === k);
          if (hit && String(o[hit]).trim() !== '') return String(o[hit]).trim();
        }
        return '';
      };
      importModal({
        title: 'استيراد معادلات تصنيع من Excel',
        template: BOM_TEMPLATE,
        help: 'الأعمدة المطلوبة: كود المنتج، اسم المنتج، نوع المنتج، الخامة المستوردة، نسبة الاستهلاك %، نسبة الهالك %.',
        mapRow: (o) => {
          const prodCode = pick(o, ['كود المنتج', 'كود المنتج النهائي', 'prodCode']);
          const materialName = pick(o, ['الخامة المستوردة', 'الخامة', 'materialName']);
          if (!prodCode || !materialName) return null;
          const pct = parseNum(pick(o, ['نسبة الاستهلاك %', 'نسبة الاستهلاك', 'consumptionPct']));
          const waste = parseNum(pick(o, ['نسبة الهالك %', 'نسبة الهالك', 'wastePct']));
          const net = parseNum(pick(o, ['الاستهلاك الصافي', 'netQty']));
          return {
            prodCode,
            prodName: pick(o, ['اسم المنتج', 'اسم المنتج التام', 'prodName']),
            productType: pick(o, ['نوع المنتج', 'productType']),
            materialName,
            unit: 'طن',
            consumptionPct: pct > 0 ? pct : null,
            wastePct: waste,
            netQty: net,
            totalQtyPerUnit: Math.round(net * (1 + waste / 100) * 100000) / 100000
          };
        },
        onImport: async (records) => {
          await ctx.store.insertMany('boms', records);
          const recalculated = recalcFIFO(ctx.store.state);
          await ctx.store.replaceCollection('outbounds', recalculated.outbounds);
          toast(`تم استيراد ${records.length} معادلة وإعادة حساب التسويات`, 'ok');
          ctx.refresh();
        }
      });
    }
    if (action === 'export') {
      const rows = [['كود المنتج', 'اسم المنتج', 'نوع المنتج', 'الخامة المستوردة', 'نسبة الاستهلاك %', 'الاستهلاك الصافي', 'نسبة الهالك %', 'إجمالي الاستهلاك / وحدة']];
      (ctx.data.boms || []).forEach((b) => rows.push([b.prodCode, b.prodName, b.productType, b.materialName, b.consumptionPct || '', parseNum(b.netQty), parseNum(b.wastePct), parseNum(b.totalQtyPerUnit)]));
      exportXLSX('معادلات_التصنيع.xlsx', [{ name: 'BOM', rows }]);
    }
  },

  render(root, ctx) {
    const data = ctx.data;
    const rows = data.boms || [];
    const products = [...new Set(rows.map((b) => b.prodCode))].length;

    root.innerHTML = `
      <div class="grid kpi" style="margin-bottom:14px">
        <div class="kpi-card"><div class="kpi-num">${products}</div><div class="kpi-lbl">منتجات لها معادلة</div></div>
        <div class="kpi-card"><div class="kpi-num">${rows.length}</div><div class="kpi-lbl">معادلات مسجلة</div></div>
        <div class="kpi-card"><div class="kpi-num">${(data.inbounds || []).length}</div><div class="kpi-lbl">شهادات وارد متاحة للربط</div></div>
      </div>
      <div class="card">
        <div class="card-head"><h2>جدول معادلات التصنيع ونسب الهالك</h2><span class="hint">${rows.length} معادلة</span></div>
        <div class="card-body tight" id="bom-table"></div>
      </div>`;

    const host = root.querySelector('#bom-table');
    host.innerHTML = dataTable({
      columns: [
        { label: 'كود المنتج', render: (r) => `<span class="strong">${esc(r.prodCode || '—')}</span>` },
        { label: 'اسم المنتج التام', render: (r) => esc(r.prodName || '—') },
        { label: 'نوع المنتج', render: (r) => esc(r.productType || '—') },
        { label: 'الخامة المستوردة', render: (r) => esc(r.materialName || '—') },
        { label: 'نسبة الاستهلاك %', align: 'end', render: (r) => (r.consumptionPct ? fmtNum(r.consumptionPct) : dash('')) },
        { label: 'نسبة الهالك %', align: 'end', render: (r) => fmtNum(r.wastePct) },
        { label: 'إجمالي الاستهلاك / طن منتج', align: 'end', render: (r) => fmtQty(r.consumptionPct ? (Number(r.consumptionPct) / 100) * (1 + Number(r.wastePct) / 100) : r.totalQtyPerUnit) },
        { label: 'إجراءات', align: 'end', render: (r) => `<div class="row-actions">
            <button class="btn btn-ghost btn-sm" data-edit="${esc(r.id)}">تعديل</button>
            <button class="btn btn-danger btn-sm" data-del="${esc(r.id)}">حذف</button>
          </div>` }
      ],
      rows,
      selectable: true,
      bulkCollection: 'boms',
      bulkNoun: 'معادلة تصنيع',
      bulkNote: 'سيُعاد حساب التسويات بعد الحذف.',
      empty: 'لا توجد معادلات تصنيع — أضف معادلة لكل منتج تصدّره'
    });

    bindBulk({
      root,
      ctx,
      after: async () => {
        const recalculated = recalcFIFO(ctx.store.state);
        await ctx.store.replaceCollection('outbounds', recalculated.outbounds);
      }
    });

    host.addEventListener('click', async (e) => {
      const edit = e.target.closest('[data-edit]');
      const del = e.target.closest('[data-del]');
      if (edit) openBomForm(ctx, data.boms.find((b) => b.id === edit.dataset.edit));
      if (del) {
        const row = data.boms.find((b) => b.id === del.dataset.del);
        if (await confirmAction({ title: 'حذف معادلة', message: `سيتم حذف معادلة ${row.prodName} وإعادة حساب التسويات.`, confirmLabel: 'حذف', danger: true })) {
          await ctx.store.remove('boms', row.id);
          const recalculated = recalcFIFO(ctx.store.state);
          await ctx.store.replaceCollection('outbounds', recalculated.outbounds);
          toast('تم الحذف', 'ok');
          ctx.refresh();
        }
      }
    });
  }
};
