/** معاينة استيراد نافذة وتأكيد المستخدم قبل تطبيق أي تغيير. */
import { SHIPMENT_STATUS } from '../schema.js';
import { esc, icon, openModal, toast } from '../ui.js';
import { planNafeza, proposedStatus, readNafeza, readStatusMappings, saveStatusMappings, statusKey } from '../nafeza.js';

const KEEP = 'بدون تعيين / احتفظ بالحالة الحالية';
const MAX_SIZE = 8 * 1024 * 1024;
const statusOptions = (value, first, emptyValue = '') => [
  `<option value="${emptyValue}" ${value === emptyValue ? 'selected' : ''}>${esc(first)}</option>`,
  ...SHIPMENT_STATUS.map((status) => `<option value="${esc(status)}" ${status === value ? 'selected' : ''}>${esc(status)}</option>`)
].join('');

export function openNafezaImport(ctx) {
  const { root, close } = openModal({
    title: 'استيراد من نافذة',
    wide: true,
    body: `<p class="small muted">اختار ملف نافذة (.xlsx) الأصلي. راجع البيانات والحالات قبل الحفظ. الملف بيتقري على الجهاز، ومفيش كتابة قبل التأكيد.</p>
      <div class="field nafeza-file"><label for="nafeza-file">ملف نافذة</label><input type="file" id="nafeza-file" accept=".xlsx"></div>
      <p class="small nafeza-error" id="nafeza-error" role="alert"></p>
      <div id="nafeza-preview"></div>`,
    footer: `<button class="btn btn-primary" type="button" data-nafeza-confirm disabled>${icon('upload', 16)} تأكيد الاستيراد</button>
      <button class="btn btn-ghost" type="button" data-close>إلغاء</button>`
  });
  const input = root.querySelector('#nafeza-file');
  const error = root.querySelector('#nafeza-error');
  const preview = root.querySelector('#nafeza-preview');
  const confirm = root.querySelector('[data-nafeza-confirm]');
  const saved = readStatusMappings();
  let rows = [], kind = '', page = 0, shown = null, request = 0, writing = false, groups = new Map(), rowChoices = new Map(), changedGroups = new Set();

  function choice(entry, existing) {
    const key = statusKey(entry.row.status);
    const baseChoice = groups.get(key)?.choice || '';
    if (rowChoices.has(entry.rowNo)) {
      const value = rowChoices.get(entry.rowNo);
      if (value === '') return { status: baseChoice, override: null };
      return { status: value === '_' ? '' : value, override: { raw: key, value } };
    }
    const previous = existing?.nafeza?.statusOverride;
    if (!changedGroups.has(key) && previous && previous.raw === key && (previous.value === '_' || SHIPMENT_STATUS.includes(previous.value))) {
      return { status: previous.value === '_' ? '' : previous.value, override: previous };
    }
    return { status: baseChoice, override: null };
  }

  function paint(focus = '') {
    shown = planNafeza(rows, ctx.store.list('shipments'), choice);
    const { plan, counts } = shown;
    const registry = kind === 'registry';
    const onlyPre = registry ? rows.filter((r) => r.noAcid).length : 0;
    const perPage = 40;
    const pages = Math.max(1, Math.ceil(plan.length / perPage));
    confirm.disabled = !(counts.add || counts.update);
    const statusMap = [...groups.values()].map(({ label, count, choice }, i) => `
      <div class="field"><label for="nafeza-map-${i}">${esc(label || 'الحالة فارغة في الملف')} (${count})</label>
        <select id="nafeza-map-${i}" data-group-i="${i}">${statusOptions(choice, KEEP)}</select></div>`).join('');
    const items = plan.slice(page * perPage, (page + 1) * perPage).map(({entry, kind, note, conflict, existing, fields}) => {
      const { row, rowNo } = entry;
      const currentChoice = choice(entry, existing);
      const override = rowChoices.has(rowNo) ? rowChoices.get(rowNo) : currentChoice.override?.value;
      const selection = override || '';
      const rowSelect = `<select aria-label="حالة صف ${rowNo}" id="nafeza-row-${rowNo}" data-nafeza-row="${rowNo}"
          ${conflict ? 'disabled' : ''}>${statusOptions(selection, KEEP, '_')}
          <option value="" ${!override ? 'selected' : ''}>حسب ربط الحالة</option></select>`;
      const party = fields?.party || row.foreignExporter || row.supplierDetails || '';
      const port = fields?.port || row.arrivalPort || row.shippingPort;
      const summary = (registry ? [party && `المورد: ${party}`, row.importerName && `المستورد: ${row.importerName}`, row.shipmentType, row.createdAt] : [party && `المورد: ${party}`, row.customsOffice && `الجمرك: ${row.customsOffice}`, port && `الميناء: ${port}`,
        row.arrivalDate && `الوصول: ${row.arrivalDate}`, row.bl && `البوليصة: ${row.bl}`, row.invoiceNo && `الفاتورة: ${row.invoiceNo}`]).filter(Boolean);
      const status = fields?.status || existing?.status || row.status || 'غير محددة';
      return `<tr data-nafeza-preview-row="${rowNo}">
        <td>${rowNo}</td><td><bdi>${esc(entry.code || '—')}</bdi>
          ${entry.acid ? `<div class="small">ACID: <bdi>${esc(entry.acid)}</bdi></div>` : ''}
          ${entry.declaration ? `<div class="small">البيان: <bdi>${esc(entry.declaration)}</bdi></div>` : ''}
          ${registry && row.preAcid ? `<div class="small">Pre-ACID: <bdi>${esc(row.preAcid)}</bdi></div>` : ''}</td>
        <td>${summary.map((v) => `<div>${esc(v)}</div>`).join('') || '—'}</td>
        ${registry ? '' : `<td><div class="small">نافذة: ${esc(row.status || 'غير محددة')}</div>${rowSelect}
          <div class="small muted" data-result-status>في السجل: ${esc(status)}</div></td>`}
        <td class="${conflict ? 'nafeza-error' : ''}">${esc(note)}</td></tr>`;
    }).join('');
    preview.innerHTML = `<h4 data-nafeza-kind>${registry ? 'سجل طلبات ACID' : 'ملف البيانات الجمركية'}</h4><div class="row nafeza-counts" aria-live="polite">
        <span class="pill primary">${rows.length} صف</span><span class="pill ok">إضافة: <b data-add-count>${counts.add}</b></span>
        <span class="pill info">تحديث: <b data-update-count>${counts.update}</b></span><span class="pill muted">تخطي: <b data-skip-count>${counts.skip}</b></span>
      </div>
      ${onlyPre ? `<div class="notice warn nafeza-skip-note" data-nafeza-pre-only>${icon('alert')}<div><strong>${onlyPre} طلب بدون ACID لن يُستورد.</strong><br>الطلبات دي فيها Pre-ACID فقط. مش هننشئ لها شحنات أو نستخدمه للمطابقة.</div></div>` : ''}
      ${registry ? '' : `<h4>ربط حالات نافذة بحالات البرنامج</h4>
      <p class="small muted">الاختيار العام بيتحفظ للاستيراد الجاي. تقدر تغيّر حالة صف لوحده من الجدول. نص نافذة الأصلي بيظهر في السجل في كل الحالات.</p>
      <div class="form-grid nafeza-status-map">${statusMap}</div>`}
      <div class="table-wrap nafeza-preview-table"><table class="data"><thead><tr>
        <th>صف Excel</th><th>الشحنة</th><th>بيانات مختارة</th>${registry ? '' : '<th>الحالة</th>'}<th>نتيجة الاستيراد</th></tr></thead>
        <tbody>${items}</tbody></table></div>
      ${pages > 1 ? `<div class="row nafeza-counts">
        <button class="btn btn-soft btn-sm" type="button" data-nafeza-page="-1" ${page === 0 ? 'disabled' : ''}>السابق</button>
        <span class="small">صفحة ${page + 1} من ${pages}</span>
        <button class="btn btn-soft btn-sm" type="button" data-nafeza-page="1" ${page + 1 >= pages ? 'disabled' : ''}>التالي</button>
      </div>` : ''}`;
    if (focus) document.getElementById(focus)?.focus({ preventScroll: true });
  }

  input.addEventListener('change', async () => {
    const file = input.files[0];
    const token = ++request;
    shown = null;
    error.textContent = '';
    preview.innerHTML = '';
    confirm.disabled = true;
    if (!file) return;
    if (file.size > MAX_SIZE) { error.textContent = 'الملف أكبر من ٨ ميجابايت.'; return; }
    error.textContent = 'جارٍ قراءة الملف…';
    try {
      const buffer = await file.arrayBuffer();
      if (request !== token || !root.isConnected) return;
      ({ kind, rows } = readNafeza(buffer));
      page = 0;
      groups = new Map(); rowChoices = new Map(); changedGroups = new Set();
      if (kind === 'declaration') rows.forEach(({row}) => {
        const k = statusKey(row.status);
        if (groups.has(k)) groups.get(k).count++;
        else groups.set(k, { label: row.status, count: 1, choice: proposedStatus(row.status, saved) });
      });
      error.textContent = '';
      paint();
    } catch (err) { error.textContent = err.message || 'تعذر قراءة الملف.'; }
  });

  preview.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-nafeza-page]');
    if (!btn || btn.disabled || writing) return;
    page += Number(btn.dataset.nafezaPage);
    paint();
    preview.querySelector('.nafeza-preview-table')?.scrollIntoView({ block: 'start' });
  });

  preview.addEventListener('change', (e) => {
    if (writing) return;
    const option = e.target;
    if (option.dataset.groupI !== undefined) {
      const key = [...groups.keys()][Number(option.dataset.groupI)];
      groups.get(key).choice = option.value;
      changedGroups.add(key);
    } else if (option.dataset.nafezaRow) {
      const number = Number(option.dataset.nafezaRow);
      rowChoices.set(number, option.value);
    } else return;
    paint(option.id);
  });

  confirm.addEventListener('click', async () => {
    if (writing || !shown) return;
    const latest = planNafeza(rows, ctx.store.list('shipments'), choice);
    const signature = ({plan}) => JSON.stringify(plan.map((r) => [r.kind,r.note,r.existing?.id,r.existing?.updatedAt,r.patch,r.fields]));
    if (signature(latest) !== signature(shown)) {
      paint(); error.textContent = 'سجل الشحنات اتغير أثناء المعاينة. راجع الأعداد وأكّد مرة تانية.'; return;
    }
    const { counts, plan } = latest;
    if (!counts.add && !counts.update) return;
    writing = true; confirm.disabled = true; input.disabled = true;
    try {
      await ctx.store.applyNafezaShipments(plan.filter((r) => r.kind === 'add').map((r) => r.fields),
        plan.filter((r) => r.kind === 'update').map((r) => ({ id: r.existing.id, patch: r.patch })));
      groups.forEach(({choice}, key) => saved.set(key, choice)); saveStatusMappings(saved);
      close(); ctx.refresh(); toast(`استيراد نافذة: تمت إضافة ${counts.add}، وتحديث ${counts.update}، وتخطي ${counts.skip}.`, 'ok');
    } catch (err) {
      error.textContent = err.message || 'تعذر حفظ الاستيراد.';
      writing = false; input.disabled = false; paint();
    }
  });
}
