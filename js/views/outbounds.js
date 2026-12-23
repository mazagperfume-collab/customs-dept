/**
 * شهادات الصادر والتسوية الآلية (FIFO) مقابل شهادات الوارد.
 */
import {
  computeItemsFIFO, buildRemainingMap, recalcFIFO, refundBreakdown,
  fmtDate, fmtNum, fmtQty, fmtEGP, parseNum, todayISO
} from '../calc.js';
import {
  icon, esc, pill, dash, dataTable, bindRowClicks, openModal, confirmAction, toast,
  exportXLSX, searchMatch, debounce, bindBulk, importModal, downloadTemplate,
  openDocsManager, docsBadges, openDoc, yearOptions, isoToDMY, dmyToISO
} from '../ui.js';
import { systemYears } from './inbounds.js';
import { bindLabelButton, bulkLabels, certificateHash, qrLabelButton } from '../certificate-qr.js';
import { toISODate } from '../store.js';

const state = { q: '', year: '', yearSource: '' };

/**
 * أعمدة قالب استيراد شهادات الصادر — سطر لكل صنف، وأعمدة الشهادة تتكرر في كل سطر.
 * العمودان الأخيران من صفحته القديمة وللعلم فقط: الاستهلاك يُحسب من معادلة التصنيع.
 */
export const OUTBOUND_COLUMNS = [
  'رقم الصادر', 'السنة', 'تاريخ التصدير', 'العميل',
  'نوع المنتج', 'كود المنتج', 'اسم الصنف', 'الكمية المصدرة بالطن',
  'نسبة استخدام الخامة (%)', 'الكمية المستخدمة من الخامة (طن)'
];

/** قالب الاستيراد: صف مثال واحد من أصنافه ومواده المسجلة، مكتوب عليه أنه يُمسح. */
export function outboundTemplate(ctx) {
  const bom = (ctx.data.boms || [])[0];
  const today = todayISO();
  const dmy = today.split('-').reverse().join('/');
  const qty = 10;
  const pct = bom && parseNum(bom.consumptionPct) > 0 ? parseNum(bom.consumptionPct) : 80;
  return {
    filename: 'قالب_شهادات_الصادر_متعدد_الأصناف.xlsx',
    columns: OUTBOUND_COLUMNS,
    sample: {
      'رقم الصادر': 'مثال-0000',
      'السنة': Number(today.slice(0, 4)),
      'تاريخ التصدير': dmy,
      'العميل': 'عميل مثال — امسح هذا الصف',
      'نوع المنتج': bom ? (bom.productType || '') : 'نوع تجريبي',
      'كود المنتج': bom ? bom.prodCode : 'PROD-TEST',
      'اسم الصنف': bom ? (bom.prodName || '') : 'صنف تجريبي',
      'الكمية المصدرة بالطن': qty,
      'نسبة استخدام الخامة (%)': bom ? `${bom.materialName}: ${pct}%` : 'خامة تجريبية: 80%',
      'الكمية المستخدمة من الخامة (طن)': Math.round(qty * pct) / 100
    }
  };
}

function productOptions(boms) {
  const seen = new Map();
  boms.forEach((b) => {
    const key = `${b.prodCode}||${b.productType || ''}`;
    if (!seen.has(key)) {
      seen.set(key, { code: b.prodCode, name: b.prodName, type: b.productType || '' });
    }
  });
  return [...seen.values()];
}

export function openOutboundForm(ctx, values = {}) {
  const data = ctx.data;
  const products = productOptions(data.boms || []);
  const isEdit = Boolean(values.id);
  const items = (values.items && values.items.length ? values.items : [{ prodCode: '', productType: '', qty: '' }])
    .map((i) => ({ ...i }));

  if (!products.length) {
    toast('لازم تسجل معادلة تصنيع (BOM) الأول قبل تسجيل صادر', 'err');
    ctx.go('#/boms');
    return;
  }

  const modal = openModal({
    title: isEdit ? `تعديل شهادة الصادر ${values.certNo || ''}` : 'تسجيل شهادة صادر وتسوية FIFO',
    wide: true,
    body: `
      <div class="form-grid" style="margin-bottom:14px">
        <div class="field req"><label>رقم الصادر</label><input id="ob-cert" value="${esc(values.certNo || '')}" placeholder="مثال: EXP-2026-774"></div>
        <div class="field req"><label>السنة</label><select id="ob-year">
          ${yearOptions(systemYears(data)).map((y) => `<option value="${esc(y)}" ${String(values.year || new Date().getFullYear()) === y ? 'selected' : ''}>${esc(y)}</option>`).join('')}
        </select></div>
        <div class="field req"><label>تاريخ التصدير</label><input id="ob-date" data-date-input type="text" inputmode="numeric" autocomplete="off" maxlength="10" placeholder="dd/mm/yyyy" value="${esc(isoToDMY(values.exportDate || todayISO()))}"></div>
        <div class="field req"><label>العميل</label><input id="ob-customer" value="${esc(values.customer || '')}" placeholder="مثال: عميل تصدير مواسير"></div>
      </div>
      <div class="section-title">الأصناف المصدرة</div>
      <div id="ob-items"></div>
      <button class="btn btn-ghost btn-sm" id="ob-add" type="button">${icon('plus', 16)} إضافة صنف</button>
      <div id="ob-preview" style="margin-top:14px"></div>`,
    footer: `<button class="btn btn-primary" data-save>${isEdit ? 'تحديث الشهادة وإعادة حساب FIFO' : 'حفظ وتسوية FIFO'}</button>
             <button class="btn btn-ghost" data-close>إلغاء</button>`
  });

  const itemsHost = modal.root.querySelector('#ob-items');

  const rowHTML = (item, index) => `
    <div class="row" data-item="${index}" style="align-items:flex-end;gap:8px;margin-bottom:8px">
      <div class="field" style="flex:2;min-width:180px">
        <label>الصنف</label>
        <select data-f="prod">
          <option value="">اختر الصنف</option>
          ${products.map((p) => {
            const val = `${p.code}||${p.type}`;
            const sel = item.prodCode === p.code && (item.productType || '') === p.type ? 'selected' : '';
            return `<option value="${esc(val)}" ${sel}>${esc(p.name)}${p.type ? ' — ' + esc(p.type) : ''} (${esc(p.code)})</option>`;
          }).join('')}
        </select>
      </div>
      <div class="field" style="flex:1;min-width:110px">
        <label>الكمية (طن)</label>
        <input data-f="qty" type="number" step="0.001" value="${item.qty === 0 || item.qty ? esc(item.qty) : ''}">
      </div>
      <button class="icon-btn danger" data-remove="${index}" type="button" aria-label="حذف البند">${icon('trash', 16)}</button>
    </div>`;

  const paint = () => {
    itemsHost.innerHTML = items.map(rowHTML).join('');
    itemsHost.querySelectorAll('[data-item]').forEach((rowEl) => {
      const idx = Number(rowEl.dataset.item);
      rowEl.querySelector('[data-f="prod"]').addEventListener('change', (e) => {
        const [code, type] = e.target.value.split('||');
        items[idx].prodCode = code || '';
        items[idx].productType = type || '';
        const product = products.find((p) => p.code === code && p.type === (type || ''));
        items[idx].prodName = product ? product.name : '';
        preview();
      });
      rowEl.querySelector('[data-f="qty"]').addEventListener('input', (e) => {
        items[idx].qty = e.target.value;
        preview();
      });
    });
    itemsHost.querySelectorAll('[data-remove]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.remove);
        items.splice(idx, 1);
        if (!items.length) items.push({ prodCode: '', productType: '', qty: '' });
        paint();
      });
    });
    preview();
  };

  const preview = () => {
    const previewEl = modal.root.querySelector('#ob-preview');
    const cleaned = items.filter((i) => i.prodCode && parseNum(i.qty) > 0);
    if (!cleaned.length) {
      previewEl.innerHTML = `<div class="notice">${icon('alert')}<div>اختر صنفًا وأدخل كمية لعرض التسوية.</div></div>`;
      return;
    }
    const rem = buildRemainingMap(data, isEdit ? values.id : null);
    const result = computeItemsFIFO(cleaned, { boms: data.boms, inbounds: data.inbounds, rem });
    const rows = result.itemSummaries.map((s) => `
      <tr>
        <td>${esc(s.prodName)}</td>
        <td class="num">${fmtQty(s.exportQty)}</td>
        <td>${s.valid ? pill('مغطى بالكامل', 'ok') : pill('عجز في الرصيد', 'danger')}</td>
        <td class="small">${s.materials.map((m) => `${esc(m.materialName)}: ${fmtQty(m.requiredTotal)} طن${m.shortage > 0.0001 ? ` (عجز ${fmtQty(m.shortage)})` : ''}`).join('<br>') || '—'}</td>
      </tr>`).join('');
    const split = refundBreakdown(result.allocations, data.inbounds);
    previewEl.innerHTML = `
      <div class="notice ${result.valid ? '' : 'warn'}" style="margin-bottom:10px">${icon(result.valid ? 'check' : 'alert')}
        <div>${result.valid ? 'الكميات متاحة والتسوية سليمة.' : 'الكميات غير كافية: التسوية هتخصم من أقدم شهادات الوارد، والباقي لازم يتغطى.'}</div>
      </div>
      <div class="table-wrap"><table class="data">
        <thead><tr><th>الصنف</th><th class="num">الكمية (طن)</th><th>التغطية</th><th>الخامات المطلوبة</th></tr></thead>
        <tbody>${rows}</tbody>
      </table></div>
      <div class="row" style="margin-top:10px">
        ${pill(`خامات مخصومة: ${fmtQty(result.allocations.reduce((s, a) => s + a.totalUsed, 0))} طن`, 'primary')}
        ${pill(`استرداد خطابات: ${fmtNum(split.letter)} ج.م`, 'info')}
        ${pill(`استرداد نقدي: ${fmtNum(split.cash)} ج.م`, 'info')}
      </div>`;
  };

  paint();

  modal.root.querySelector('#ob-add').addEventListener('click', () => {
    items.push({ prodCode: '', productType: '', qty: '' });
    paint();
  });

  modal.root.querySelector('[data-save]').addEventListener('click', async () => {
    const certNo = modal.root.querySelector('#ob-cert').value.trim();
    const year = modal.root.querySelector('#ob-year').value.trim();
    const exportDate = dmyToISO(modal.root.querySelector('#ob-date').value);
    const customer = modal.root.querySelector('#ob-customer').value.trim();
    const previewEl = modal.root.querySelector('#ob-preview');

    if (!certNo || !exportDate || !customer) {
      previewEl.innerHTML = `<div class="notice warn">${icon('alert')}<div>${!exportDate && modal.root.querySelector('#ob-date').value.trim() ? 'تاريخ التصدير لازم يكون بصيغة يوم/شهر/سنة، مثال: 05/03/2026.' : 'رقم الصادر وتاريخ التصدير والعميل مطلوبة.'}</div></div>`;
      return;
    }
    const dup = (data.outbounds || []).find((o) => o.id !== values.id && String(o.certNo).trim() === certNo);
    if (dup) {
      previewEl.innerHTML = `<div class="notice warn">${icon('alert')}<div>رقم الصادر (${esc(certNo)}) مسجل مسبقًا.</div></div>`;
      return;
    }
    const cleaned = items
      .filter((i) => i.prodCode && parseNum(i.qty) > 0)
      .map((i) => ({ productType: i.productType || '', prodCode: i.prodCode, prodName: i.prodName || '', qty: parseNum(i.qty) }));
    if (!cleaned.length) {
      previewEl.innerHTML = `<div class="notice warn">${icon('alert')}<div>أضف بندًا واحدًا على الأقل بكمية أكبر من صفر.</div></div>`;
      return;
    }
    const rem = buildRemainingMap(data, isEdit ? values.id : null);
    const sim = computeItemsFIFO(cleaned, { boms: data.boms, inbounds: data.inbounds, rem });
    if (!sim.valid) {
      previewEl.innerHTML = `<div class="notice warn">${icon('alert')}<div>لا يمكن إتمام التسوية: رصيد الخامات المستوردة المتاح غير كافٍ لتغطية كل بنود الصادر. راجع العجز أعلاه.</div></div>`;
      return;
    }

    const payload = { certNo, year: parseNum(year) || year, exportDate, customer, items: cleaned, allocations: sim.allocations };
    if (isEdit) {
      await ctx.store.update('outbounds', values.id, payload);
    } else {
      await ctx.store.insert('outbounds', payload);
    }
    // إعادة حساب كل التسويات بالترتيب الزمني
    const recalculated = recalcFIFO(ctx.store.state);
    await ctx.store.replaceCollection('outbounds', recalculated.outbounds);
    modal.close();
    toast(isEdit ? 'تم تحديث الشهادة وإعادة حساب FIFO' : 'تم تسجيل شهادة الصادر وتسويتها بنظام FIFO', 'ok');
    ctx.refresh();
  });
}

function filtered(data) {
  return (data.outbounds || []).filter((o) => {
    if (state.year && String(o.year) !== state.year) return false;
    if (state.q) {
      const hay = [o.certNo, o.customer, (o.items || []).map((i) => i.prodName).join(' ')].join(' ');
      if (!searchMatch(hay, state.q)) return false;
    }
    return true;
  }).sort((a, b) => String(a.exportDate || '').localeCompare(String(b.exportDate || '')));
}

export function openOutboundDocs(ctx, row) {
  if (!row) return;
  openDocsManager({
    title: `مستندات شهادة الصادر ${row.certNo || ''}`,
    docs: row.docs || [],
    onSave: async (list) => {
      await ctx.store.update('outbounds', row.id, { docs: list });
      toast('تم حفظ المستندات', 'ok');
      ctx.refresh();
    }
  });
}

/**
 * استيراد شهادات صادر من Excel: كل صف صنف، والصفوف التي تحمل نفس رقم الصادر والسنة
 * تُجمَّع في شهادة واحدة، ثم تُسوَّى FIFO كما لو أُدخلت من النموذج.
 * أي عجز في الرصيد يوقف الاستيراد كله برسالة تحدد الصف والصنف والخامة.
 */
export function openOutboundImport(ctx) {
  const data = ctx.data;
  const pick = (o, keys) => {
    for (const k of keys) {
      const hit = Object.keys(o).find((h) => h.replace(/\s+/g, ' ').trim() === k);
      if (hit && String(o[hit]).trim() !== '') return String(o[hit]).trim();
    }
    return '';
  };

  importModal({
    title: 'استيراد شهادات صادر من Excel',
    template: outboundTemplate(ctx),
    help: 'كل صف = صنف واحد. رقم الصادر والسنة وتاريخ التصدير والعميل تتكرر في كل صف، وكل الصفوف بنفس رقم الصادر تُجمَّع في شهادة واحدة ثم تُسوَّى FIFO. عمودا نسبة استخدام الخامة والكمية المستخدمة للعلم فقط؛ الاستهلاك يُحسب من معادلة التصنيع المسجلة.',
    mapRow: (o, i) => {
      const certNo = pick(o, ['رقم الصادر', 'رقم الشهادة', 'certNo']);
      const prodCode = pick(o, ['كود المنتج', 'prodCode']);
      if (!certNo && !prodCode) return null;
      return {
        row: i + 2,
        certNo,
        year: pick(o, ['السنة', 'year']),
        exportDate: pick(o, ['تاريخ التصدير', 'exportDate']),
        customer: pick(o, ['العميل', 'اسم العميل', 'customer']),
        productType: pick(o, ['نوع المنتج', 'productType']),
        prodCode,
        prodName: pick(o, ['اسم الصنف', 'اسم المنتج', 'prodName']),
        qty: parseNum(pick(o, ['الكمية المصدرة بالطن', 'الكمية (طن)', 'qty']))
      };
    },
    onImport: async (records) => {
      if (!(data.boms || []).length) {
        throw new Error('لازم تسجل معادلة تصنيع (BOM) الأول قبل استيراد شهادات صادر.');
      }
      const errors = [];
      const groups = new Map();

      records.forEach((r) => {
        if (!r.certNo) { errors.push(`الصف ${r.row}: رقم الصادر مطلوب.`); return; }
        if (r.certNo.indexOf('مثال') !== -1) { errors.push(`الصف ${r.row}: صف المثال في القالب — امسحه قبل الاستيراد.`); return; }
        if (!r.prodCode) { errors.push(`الصف ${r.row}: كود المنتج مطلوب.`); return; }
        if (!(r.qty > 0)) { errors.push(`الصف ${r.row}: كمية الصنف ${r.prodCode} لازم تكون أكبر من صفر.`); return; }
        if (!r.customer) { errors.push(`الصف ${r.row}: العميل مطلوب.`); return; }
        const iso = toISODate(r.exportDate);
        if (!iso) { errors.push(`الصف ${r.row}: تاريخ التصدير غير مفهوم (${r.exportDate || 'فاضي'}) — اكتبه 15/10/2026 أو 2026-10-15.`); return; }
        const bom = (data.boms || []).find((b) => b.prodCode === r.prodCode
          && (!r.productType || String(b.productType || '').trim().toLowerCase() === r.productType.trim().toLowerCase()));
        if (!bom) {
          errors.push(`الصف ${r.row}: الصنف ${r.prodCode}${r.productType ? ' — ' + r.productType : ''} ليس له معادلة تصنيع مسجلة.`);
          return;
        }
        const year = r.year || iso.slice(0, 4);
        const key = `${r.certNo}||${year}`;
        if (!groups.has(key)) {
          groups.set(key, { certNo: r.certNo, year, exportDate: iso, customer: r.customer, items: [], rows: [] });
        }
        const g = groups.get(key);
        if (g.exportDate !== iso) errors.push(`الصف ${r.row}: تاريخ التصدير مختلف عن باقي صفوف الشهادة ${g.certNo}.`);
        if (g.customer !== r.customer) errors.push(`الصف ${r.row}: العميل مختلف عن باقي صفوف الشهادة ${g.certNo}.`);
        g.items.push({ prodCode: r.prodCode, productType: r.productType || '', prodName: bom.prodName || r.prodName || '', qty: r.qty });
        g.rows.push(r.row);
      });

      groups.forEach((g) => {
        if ((data.outbounds || []).some((o) => String(o.certNo).trim() === g.certNo)) {
          errors.push(`الشهادة ${g.certNo} مسجلة مسبقًا في البرنامج.`);
        }
      });
      if (errors.length) throw new Error(errors.join('\n'));

      // تسوية تجريبية بالترتيب الزمني قبل أي حفظ — لو فيه عجز ما يتغير شيء
      const list = [...groups.values()].sort((a, b) => String(a.exportDate).localeCompare(String(b.exportDate)));
      const work = { ...data, outbounds: [...(data.outbounds || [])] };
      const shortages = [];
      list.forEach((g, idx) => {
        const rem = buildRemainingMap(work);
        const sim = computeItemsFIFO(g.items, { boms: data.boms, inbounds: data.inbounds, rem });
        if (!sim.valid) {
          sim.itemSummaries.filter((s) => !s.valid).forEach((s) => {
            const mats = s.materials.filter((m) => m.shortage > 0.0001);
            const detail = mats.length
              ? mats.map((m) => `الخامة ${m.materialName}: عجز ${fmtQty(m.shortage)} طن`).join('، ')
              : (s.error || 'الرصيد غير كافٍ');
            shortages.push(`الشهادة ${g.certNo} (الصفوف ${g.rows.join('، ')}): الصنف ${s.prodName || s.prodCode} — ${detail}.`);
          });
          return;
        }
        work.outbounds.push({ id: `tmp_${idx}`, certNo: g.certNo, year: g.year, exportDate: g.exportDate, items: g.items, allocations: sim.allocations });
      });
      if (shortages.length) {
        throw new Error(`لم يتم استيراد أي صف — التسوية لا تكتمل:\n${shortages.join('\n')}`);
      }

      await ctx.store.insertMany('outbounds', list.map((g) => ({
        certNo: g.certNo,
        year: g.year,
        exportDate: g.exportDate,
        customer: g.customer,
        items: g.items,
        allocations: []
      })));
      const recalculated = recalcFIFO(ctx.store.state);
      await ctx.store.replaceCollection('outbounds', recalculated.outbounds);
      const lines = list.reduce((n, g) => n + g.items.length, 0);
      toast(`تم استيراد ${list.length} شهادة صادر (${lines} بند) وتسويتها بنظام FIFO`, 'ok');
      ctx.refresh();
    }
  });
}

export default {
  title: 'شهادات الصادر',
  subtitle: 'التسوية الآلية FIFO مقابل شهادات الوارد',

  actions(params, data) {
    if (params[0]) return `<a class="btn btn-ghost btn-sm" href="#/outbounds">← القائمة</a>`;
    return `<button class="btn btn-ghost btn-sm" data-action="template">${icon('download', 16)} قالب Excel</button>
      <button class="btn btn-ghost btn-sm" data-action="import">${icon('upload', 16)} استيراد Excel</button>
      <button class="btn btn-ghost btn-sm" data-action="export">${icon('download', 16)} تصدير Excel</button>
      <button class="btn btn-primary btn-sm" data-action="add">${icon('plus', 16)} شهادة صادر</button>`;
  },

  onAction(action, btn, ctx) {
    if (action === 'add') openOutboundForm(ctx);
    if (action === 'template') {
      const tpl = outboundTemplate(ctx);
      downloadTemplate(tpl.filename, tpl.columns, tpl.sample);
    }
    if (action === 'import') openOutboundImport(ctx);
    if (action === 'export') {
      const rows = [['رقم الصادر', 'السنة', 'تاريخ التصدير', 'العميل', 'الصنف', 'الكمية المصدرة (طن)', 'شهادة الوارد', 'الكمية المخصومة', 'المسترد']];
      (ctx.data.outbounds || []).forEach((o) => {
        (o.items || []).forEach((item) => {
          const allocs = (o.allocations || []).filter((a) => a.itemProdCode === item.prodCode);
          if (!allocs.length) rows.push([o.certNo, o.year, fmtDate(o.exportDate), o.customer, item.prodName, parseNum(item.qty), '', '', '']);
          allocs.forEach((a) => rows.push([o.certNo, o.year, fmtDate(o.exportDate), o.customer, item.prodName, parseNum(item.qty), a.inboundCertNo, a.totalUsed, a.taxRefunded]));
        });
      });
      exportXLSX('شهادات_الصادر.xlsx', [{ name: 'شهادات الصادر', rows }]);
    }
  },

  render(root, ctx) {
    if (state.yearSource !== String((ctx.data.settings || {}).workYear || new Date().getFullYear())) {
      state.yearSource = String((ctx.data.settings || {}).workYear || new Date().getFullYear());
      state.year = state.yearSource;
    }
    if (ctx.params[0]) {
      renderOutboundDetail(root, ctx, ctx.params[0]);
      return;
    }
    const data = ctx.data;
    const rows = filtered(data);
    const years = [...new Set([
      ...(data.outbounds || []).map((o) => String(o.year)),
      state.year,
      String((data.settings || {}).workYear || '')
    ].filter(Boolean))].sort((a, b) => Number(b) - Number(a));
    const totals = rows.reduce((acc, o) => {
      const split = refundBreakdown(o.allocations, data.inbounds);
      acc.qty += (o.items || []).reduce((s, i) => s + parseNum(i.qty), 0);
      acc.used += (o.allocations || []).reduce((s, a) => s + parseNum(a.totalUsed), 0);
      acc.refund += split.total;
      acc.letter += split.letter;
      acc.cash += split.cash;
      return acc;
    }, { qty: 0, used: 0, refund: 0, letter: 0, cash: 0 });

    root.innerHTML = `
      <div class="grid kpi" style="margin-bottom:14px">
        <div class="kpi-card"><div class="kpi-num">${rows.length}</div><div class="kpi-lbl">شهادات الصادر</div></div>
        <div class="kpi-card"><div class="kpi-num">${fmtQty(totals.qty)}</div><div class="kpi-lbl">إجمالي الكميات المصدرة (طن)</div><div class="kpi-sub">خامات مخصومة ${fmtQty(totals.used)} طن</div></div>
        <div class="kpi-card ok"><div class="kpi-num">${fmtNum(totals.refund)}</div><div class="kpi-lbl">إجمالي الضمانات المستردة</div><div class="kpi-sub">خطابات ${fmtNum(totals.letter)} / نقدي ${fmtNum(totals.cash)}</div></div>
      </div>

      <div class="card">
        <div class="card-body">
          <div class="filters">
            <div class="search-wrap">${icon('search', 16)}
              <input id="ob-q" type="search" placeholder="ابحث برقم الصادر أو العميل أو الصنف" value="${esc(state.q)}">
            </div>
            <select id="ob-year"><option value="">كل السنوات</option>
              ${years.map((y) => `<option value="${esc(y)}" ${state.year === y ? 'selected' : ''}>${esc(y)}</option>`).join('')}
            </select>
          </div>
        </div>
        <div class="card-head" style="border-top:1px solid var(--line-soft)">
          <h2>سجل شهادات الصادر وحركات التسوية</h2>
          <span class="hint">${rows.length} شهادة</span>
        </div>
        <div class="card-body tight" id="ob-table"></div>
      </div>`;

    const table = root.querySelector('#ob-table');
    table.innerHTML = dataTable({
      columns: [
        { label: 'رقم الصادر', render: (r) => `<a href="#/outbounds/${esc(r.id)}" class="strong">${esc(r.certNo || '—')}</a>` },
        { label: 'تاريخ التصدير', render: (r) => esc(fmtDate(r.exportDate)) },
        { label: 'العميل', render: (r) => esc(r.customer || '—') },
        { label: 'الأصناف', render: (r) => (r.items || []).map((i) => esc(i.prodName || i.prodCode)).join('<br>') || '—' },
        { label: 'الكمية (طن)', align: 'end', render: (r) => fmtQty((r.items || []).reduce((s, i) => s + parseNum(i.qty), 0)) },
        { label: 'خامات مخصومة', align: 'end', render: (r) => fmtQty((r.allocations || []).reduce((s, a) => s + parseNum(a.totalUsed), 0)) },
        {
          label: 'المسترد', align: 'end', render: (r) => {
            const split = refundBreakdown(r.allocations, data.inbounds);
            return `${fmtNum(split.total)}<div class="small muted">خطابات ${fmtNum(split.letter)} / نقدي ${fmtNum(split.cash)}</div>`;
          }
        },
        { label: 'التسوية', render: (r) => (r.allocations || []).length ? pill('مسواة FIFO', 'ok') : pill('بدون تسوية', 'warn') },
        { label: 'مستندات', align: 'end', render: (r) => `<button class="btn btn-ghost btn-sm" data-docs="${esc(r.id)}">${(r.docs || []).length ? `${(r.docs || []).length} ملف` : 'إضافة'}</button>` },
        { label: 'إجراءات', align: 'end', render: (r) => `<div class="row-actions">
            <button class="btn btn-ghost btn-sm" data-edit="${esc(r.id)}">تعديل</button>
            <button class="btn btn-danger btn-sm" data-del="${esc(r.id)}">حذف</button>
          </div>` }
      ],
      rows,
      selectable: true,
      bulkCollection: 'outbounds',
      bulkNoun: 'شهادة صادر',
      bulkNote: 'سيتم إرجاع الكميات المخصومة إلى رصيد شهادات الوارد وإعادة حساب التسويات.',
      empty: 'لا توجد شهادات صادر مسجلة'
    });

    bindBulk({
      root,
      ctx,
      labels: bulkLabels('outbounds', data),

    });

    bindRowClicks(table, rows, (row) => ctx.go(`#/outbounds/${row.id}`));
    table.addEventListener('click', async (e) => {
      const edit = e.target.closest('[data-edit]');
      const del = e.target.closest('[data-del]');
      const docsBtn = e.target.closest('[data-docs]');
      if (docsBtn) {
        e.stopPropagation();
        openOutboundDocs(ctx, data.outbounds.find((o) => o.id === docsBtn.dataset.docs));
        return;
      }
      if (edit) {
        e.stopPropagation();
        openOutboundForm(ctx, data.outbounds.find((o) => o.id === edit.dataset.edit));
      }
      if (del) {
        e.stopPropagation();
        const row = data.outbounds.find((o) => o.id === del.dataset.del);
        if (await confirmAction({ title: 'حذف شهادة صادر', message: `سيتم حذف الشهادة ${row.certNo} وإرجاع الكميات لرصيد شهادات الوارد.`, confirmLabel: 'حذف', danger: true })) {
          await ctx.store.remove('outbounds', row.id);
          const recalculated = recalcFIFO(ctx.store.state);
          await ctx.store.replaceCollection('outbounds', recalculated.outbounds);
          toast('تم الحذف وإعادة حساب التسويات', 'ok');
          ctx.refresh();
        }
      }
    });

    const q = root.querySelector('#ob-q');
    q.addEventListener('input', debounce(() => { state.q = q.value.trim(); this.render(root, ctx); }, 220));
    root.querySelector('#ob-year').addEventListener('change', (e) => { state.year = e.target.value; this.render(root, ctx); });
  }
};

function renderOutboundDetail(root, ctx, id) {
  const data = ctx.data;
  const out = (data.outbounds || []).find((o) => String(o.id) === String(id));
  if (!out) {
    root.innerHTML = `<div class="card"><div class="card-body">الشهادة غير موجودة. <a href="#/outbounds">رجوع</a></div></div>`;
    return;
  }
  const split = refundBreakdown(out.allocations, data.inbounds);
  const ref = String(out.certNo || '').trim();
  const subsidies = ref ? (data.subsidyCerts || []).filter((cert) => String(cert.certNo || '').trim() === ref) : [];
  const items = out.items || [];
  const allocs = (out.allocations || []).map((a) => {
    const inb = (data.inbounds || []).find((i) => i.id === a.inboundId);
    return { ...a, releaseDate: inb ? inb.releaseDate : '', guaranteeType: inb ? inb.guaranteeType : '' };
  });

  root.innerHTML = `
    <div class="row between" style="margin-bottom:12px">
      <a class="btn btn-ghost btn-sm" href="#/outbounds">← رجوع لشهادات الصادر</a>
      <div class="row">
        <button class="btn btn-ghost btn-sm" data-act="docs">${icon('file', 16)} المستندات${(out.docs || []).length ? ` (${(out.docs || []).length})` : ''}</button>
        <button class="btn btn-ghost btn-sm" data-act="edit">${icon('edit', 16)} تعديل</button>
        ${qrLabelButton()}
        <button class="btn btn-ghost btn-sm" data-act="print">${icon('print', 16)} طباعة</button>
      </div>
    </div>

    <div class="grid kpi" style="margin-bottom:14px">
      <div class="kpi-card"><div class="kpi-num">${esc(out.certNo)}</div><div class="kpi-lbl">رقم الصادر</div><div class="kpi-sub">${esc(fmtDate(out.exportDate))}</div></div>
      <div class="kpi-card"><div class="kpi-num">${fmtQty(items.reduce((s, i) => s + parseNum(i.qty), 0))}</div><div class="kpi-lbl">الكمية المصدرة (طن)</div></div>
      <div class="kpi-card ok"><div class="kpi-num">${fmtNum(split.total)}</div><div class="kpi-lbl">إجمالي الضمانات المستردة</div><div class="kpi-sub">خطابات ${fmtNum(split.letter)} / نقدي ${fmtNum(split.cash)}</div></div>
      <div class="kpi-card"><div class="kpi-num">${allocs.length}</div><div class="kpi-lbl">قيود تسوية FIFO</div></div>
    </div>

    <div class="card">
      <div class="card-head"><h2>الأصناف المصدرة</h2><span class="hint">${esc(out.customer || '')}</span></div>
      <div class="card-body tight">
        ${dataTable({
          columns: [
            { label: 'كود المنتج', render: (r) => esc(r.prodCode || '—') },
            { label: 'اسم الصنف', render: (r) => esc(r.prodName || '—') },
            { label: 'نوع المنتج', render: (r) => esc(r.productType || '—') },
            { label: 'الكمية (طن)', align: 'end', render: (r) => fmtQty(r.qty) }
          ],
          rows: items,
          empty: 'لا توجد بنود'
        })}
      </div>
    </div>

    <div class="card">
      <div class="card-head"><h2>قيود التسوية (FIFO) وتفصيل الاسترداد</h2></div>
      <div class="card-body tight">
        ${dataTable({
          columns: [
            { label: 'شهادة الوارد', render: (r) => `<a href="#/inbounds/${esc(r.inboundId)}" class="strong">${esc(r.inboundCertNo || '—')}</a>` },
            { label: 'تاريخ الإفراج', render: (r) => esc(fmtDate(r.releaseDate)) },
            { label: 'الخامة', render: (r) => esc(r.materialName || '—') },
            { label: 'الصنف', render: (r) => esc(r.itemProdName || '—') },
            { label: 'استهلاك صافي', align: 'end', render: (r) => fmtQty(r.netUsed) },
            { label: 'هالك', align: 'end', render: (r) => fmtQty(r.wasteUsed) },
            { label: 'إجمالي مخصوم', align: 'end', render: (r) => fmtQty(r.totalUsed) },
            { label: 'الضمان المسترد', align: 'end', render: (r) => fmtNum(r.taxRefunded) },
            { label: 'نوع الضمان', render: (r) => pill(r.guaranteeType || '—', 'info') }
          ],
          rows: allocs,
          empty: 'لا توجد قيود تسوية'
        })}
      </div>
    </div>

    ${subsidies.length ? `<div class="card" data-subsidy-links><div class="card-head"><h2>شهادة الدعم المطابقة لرقم الصادر</h2></div>
      <div class="card-body row">${subsidies.map((cert) => `<a href="${esc(certificateHash('subsidy', cert.id))}">شهادة جمركية <bdi>${esc(cert.certNo)}</bdi></a>`).join('')}</div></div>` : ''}
    <div class="card">
      <div class="card-head"><h2>مستندات الشهادة</h2><span class="hint">${(out.docs || []).length} مستند</span></div>
      <div class="card-body">
        <div class="row" style="gap:8px;flex-wrap:wrap;align-items:center">${docsBadges(out.docs)}
          <button class="btn btn-ghost btn-sm" data-act="docs">${icon('file', 16)} إدارة المستندات</button>
        </div>
      </div>
    </div>
  `;

  root.addEventListener('click', (e) => {
    const act = e.target.closest('[data-act]');
    if (!act) return;
    if (act.dataset.act === 'edit') openOutboundForm(ctx, out);
    if (act.dataset.act === 'docs') openOutboundDocs(ctx, out);
    if (act.dataset.act === 'print') window.print();
  });

  bindLabelButton(root, 'outbounds', out);
  root.querySelectorAll('[data-open-doc]').forEach((b) => {
    b.addEventListener('click', () => openDoc((out.docs || [])[Number(b.dataset.openDoc)]));
  });
}
