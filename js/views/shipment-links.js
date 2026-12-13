/** Relates records explicitly. Candidate matches are never written automatically. */
import { inboundAutofillPatch, inboundFromShipment } from '../acid-autofill.js';
import { esc, icon, openModal, toast } from '../ui.js';

const shipmentRoute = (id) => `#/shipments/${encodeURIComponent(id)}`;
export const inboundRoute = (id) => `#/inbounds/${encodeURIComponent(id)}`;
const text = (v) => String(v ?? '').trim();
const normalize = (v) => text(v).normalize('NFKC').toLowerCase()
  .replace(/[٠-٩۰-۹]/g, (d) => String(d.charCodeAt(0) & 15))
  .replace(/[\u064b-\u065f\u0670\u0640]/g, '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي');
export const acidNumber = (v) => /^\d{19}$/.test(normalize(v)) ? normalize(v) : '';
export function findAcidShipments(data, value) {
  const acid = acidNumber(value);
  return acid ? (data.shipments || []).filter((row) => acidNumber(row.acid) === acid) : [];
}
const nameKey = (v) => normalize(v).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const invoiceKey = (v) => normalize(v).replace(/\s+/g, '');
const hasValue = (k) => Boolean(k && !/^(?:[-—0]+|na|n\/a|none|غير متاح|بدون)$/.test(k));

function shipmentTitle(row) {
  return row ? `الشحنة ${row.code || 'بدون رقم'}${row.acid ? ` · ACID ${row.acid}` : ' · بدون ACID'}` : 'شحنة غير متاحة على هذا الجهاز';
}
function reasons(shipment, inbound) {
  const matches = [];
  const supplier = nameKey(inbound.supplierName);
  const shSupplier = shipment.nafeza?.registry?.foreignExporter || shipment.party;
  if (hasValue(supplier) && supplier === nameKey(shSupplier)) matches.push({ label: 'اسم المورد مطابق', value: shSupplier });
  const invoice = invoiceKey(inbound.invoiceNo);
  if (hasValue(invoice) && invoice === invoiceKey(shipment.invoiceNo)) matches.push({ label: 'رقم الفاتورة مطابق', value: shipment.invoiceNo });
  const differentInvoice = hasValue(invoice) && hasValue(invoiceKey(shipment.invoiceNo)) && invoice !== invoiceKey(shipment.invoiceNo);
  const differentSupplier = hasValue(supplier) && hasValue(nameKey(shSupplier)) && supplier !== nameKey(shSupplier);
  return { matches, differentInvoice, differentSupplier };
}

export function linkedShipment(data, cert) {
  if (!cert.shipmentId) return null; // معرف الشحنة يُحفظ بعد التأكيد فقط
  const shipment = (data.shipments || []).find((s) => s.id === cert.shipmentId);
  if (!shipment) return null;
  if (!acidNumber(cert.acid)) return shipment; // روابط الإنشاء القديمة فقط
  const matches = findAcidShipments(data, cert.acid);
  return matches.length === 1 && matches[0].id === shipment.id ? shipment : null;
}

export function shipmentCertificates(data, shipmentId) {
  return (data.inbounds || []).filter((record) => linkedShipment(data, record)?.id === shipmentId);
}

export async function clearShipmentLink(ctx, inbound) {
  if (inbound.shipmentId) openPicker(ctx, { inbound, immediateClear: true });
}

export function attachShipmentCertificate(ctx, shipment) { openPicker(ctx, { shipment }); }
export function chooseCertificateShipment(ctx, inbound) { openPicker(ctx, { inbound }); }

function openPicker(ctx, { shipment = null, inbound = null, immediateClear = false }) {
  const chooseCert = !!shipment;
  const title = immediateClear ? 'فك ربط شهادة الوارد' : (chooseCert ? 'ربط شهادة وارد موجودة' : 'اختيار الشحنة لشهادة الوارد');
  let query = '', page = 0, selected = null, expected = null, busy = false;
  const pageSize = 12;
  const { root, close } = openModal({ title, wide: !immediateClear,
    body: `<div id="link-summary" class="notice">${icon('link')}<div></div></div>
      ${immediateClear ? '' : `<p class="small muted shipment-link-help">الاقتراح مبني على تطابق اسم المورد الأجنبي أو رقم الفاتورة، وليس تأكيدًا. راجع البيانات واختار السجل بنفسك.</p>
        ${chooseCert ? '' : `<div class="field shipment-link-search"><label for="shipment-link-acid">رقم ACID لشهادة الوارد</label>
          <input id="shipment-link-acid" inputmode="numeric" dir="ltr" autocomplete="off" value="${esc(inbound.acid || '')}">
          <p class="small" id="shipment-link-acid-status" role="status"></p>
          <button type="button" class="btn btn-soft btn-sm" data-acid-create hidden>إنشاء شحنة بهذا الرقم</button></div>`}
        <div class="field shipment-link-search"><label for="shipment-link-q">${chooseCert ? 'ابحث برقم الشهادة أو المورد أو الفاتورة' : 'ابحث برقم الشحنة أو ACID أو المورد أو الفاتورة'}</label>
        <input id="shipment-link-q" type="search"></div><div id="link-options"></div>`}
      <div id="link-selection" class="shipment-link-selection" aria-live="polite"></div>
      <p id="link-error" class="shipment-link-error" role="alert"></p>`,
    footer: `<button class="btn ${immediateClear ? 'btn-danger' : 'btn-primary'}" type="button" data-link-save disabled>تأكيد ${immediateClear ? 'فك الربط' : 'الربط'}</button>
      ${!chooseCert && !immediateClear && inbound.shipmentId ? '<button type="button" class="btn btn-ghost" data-link-clear>فك الربط</button>' : ''}
      <button class="btn btn-ghost" type="button" data-close>إلغاء</button>`
  });
  const currentInbound = () => inbound ? ctx.store.find('inbounds', inbound.id) : null;
  const currentShipment = () => shipment ? ctx.store.find('shipments', shipment.id) : null;
  const err = root.querySelector('#link-error');
  const save = root.querySelector('[data-link-save]');
  const summary = root.querySelector('#link-summary div');
  const selection = root.querySelector('#link-selection');
  const options = root.querySelector('#link-options');
  const acidField = root.querySelector('#shipment-link-acid');
  const acidStatus = root.querySelector('#shipment-link-acid-status');
  const create = root.querySelector('[data-acid-create]');
  function owner(row) {
    return row?.shipmentId ? shipmentTitle(linkedShipment(ctx.store.state, row)) : 'لا توجد شحنة مرتبطة';
  }
  function renderSelection() {
    save.disabled = busy || !expected || (!immediateClear && !selected);
    if (!expected) { selection.textContent = ''; return; }
    const cert = ctx.store.find('inbounds', expected.certId);
    const target = expected.shipId ? ctx.store.find('shipments', expected.shipId) : null;
    selection.innerHTML = `<strong>شهادة وارد <bdi>${esc(cert?.certNo || '')}</bdi></strong>
      <div>الربط الحالي: <bdi>${esc(owner(cert))}</bdi></div>
      ${target ? `<div>الربط الجديد: <bdi>${esc(shipmentTitle(target))}</bdi></div><div class="small muted" data-shipment-context>بيانات الشحنة: ${esc([inboundFromShipment(target).supplierName, inboundFromShipment(target).invoiceNo, inboundFromShipment(target).port].filter(Boolean).join(' · ') || 'مفيش بيانات إضافية')}</div>` : '<div>هيتم فك الربط فقط. مش هيتم حذف أي سجل أو تغيير أي تسوية.</div>'}`;
  }
  function paint() {
    const here = chooseCert ? currentShipment() : currentInbound();
    if (!here) { err.textContent = 'السجل لم يعد موجودًا.'; return; }
    summary.textContent = chooseCert ? shipmentTitle(here) : `شهادة وارد ${here.certNo || 'بدون رقم'} · ${owner(here)}`;
    if (!options) { renderSelection(); return; }
    if (chooseCert && findAcidShipments(ctx.store.state, here.acid).length !== 1) {
      options.textContent = 'الربط يحتاج رقم ACID صالح وموجود على شحنة واحدة فقط. أضفه أو صحّحه في بيانات الشحنة أولًا.';
      renderSelection(); return;
    }
    const pool = chooseCert ? ctx.store.list('inbounds').filter((r) => r.shipmentId !== here.id) : ctx.store.list('shipments').filter((r) => r.id !== here.shipmentId && acidNumber(r.acid));
    const result = pool.map((r) => ({ r, info: chooseCert ? reasons(here,r) : reasons(r,here) }))
      .filter(({r}) => !query || normalize([r.code,r.acid,r.party,r.certNo,r.supplierName,r.invoiceNo].join(' ')).includes(query))
      .sort((a,b) => b.info.matches.length - a.info.matches.length || Number(a.info.differentInvoice || a.info.differentSupplier) - Number(b.info.differentInvoice || b.info.differentSupplier) || String(a.r.code || a.r.certNo || '').localeCompare(String(b.r.code || b.r.certNo || ''),'ar'));
    const pages = Math.max(1, Math.ceil(result.length / pageSize));
    page = Math.min(page, pages-1);
    options.innerHTML = `<p class="small muted shipment-link-help">${result.filter((v) => v.info.matches.length).length} اقتراح · ${result.length} نتيجة</p>
      <div class="shipment-link-list">${result.slice(page*pageSize,(page+1)*pageSize).map(({r, info}) => {
        const record = chooseCert ? here : r;
        const cert = chooseCert ? r : here;
        const heading = chooseCert ? `شهادة وارد ${r.certNo || 'بدون رقم'}` : shipmentTitle(r);
        return `<label class="shipment-link-option"><input type="radio" name="shipment-link-pick" value="${esc(r.id)}" ${selected === r.id ? 'checked' : ''}>
          <div><strong><bdi>${esc(heading)}</bdi></strong><div class="small muted">المورد: ${esc(chooseCert ? cert.supplierName || '—' : record.nafeza?.registry?.foreignExporter || record.party || '—')} · الفاتورة: <bdi>${esc(r.invoiceNo || '—')}</bdi></div>
          ${info.matches.length ? `<div class="small shipment-link-match">${info.matches.map(({label,value}) => `${esc(label)}: <bdi>${esc(value)}</bdi>`).join(' · ')}</div>` : '<div class="small muted">مفيش تطابق في البيانات المتاحة. راجع قبل الربط.</div>'}
          ${info.differentInvoice ? '<div class="small shipment-link-error">رقم الفاتورة مختلف.</div>' : ''}
          ${info.differentSupplier ? '<div class="small shipment-link-error">اسم المورد مختلف.</div>' : ''}
          ${chooseCert && cert.shipmentId ? `<div class="small shipment-link-error">مرتبطة حاليًا: <bdi>${esc(owner(cert))}</bdi></div>` : ''}</div></label>`;
      }).join('') || '<p class="small muted">مفيش سجلات مطابقة للبحث.</p>'}</div>
      ${pages > 1 ? `<div class="row shipment-link-help"><button class="btn btn-soft btn-sm" type="button" data-link-page="-1" ${page===0?'disabled':''}>السابق</button><span class="small">${page+1} / ${pages}</span><button class="btn btn-soft btn-sm" type="button" data-link-page="1" ${page+1===pages?'disabled':''}>التالي</button></div>` : ''}`;
    renderSelection();
  }
  if (immediateClear) expected = { certId: inbound.id, shipId: '', acid: '', before: inbound.shipmentId || '', beforeAcid: inbound.acid || '' };
  root.querySelector('#shipment-link-q')?.addEventListener('input', (e) => { query = normalize(e.target.value); page = 0; paint(); });
  options?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-link-page]');
    if (btn && !btn.disabled) { page += Number(btn.dataset.linkPage); paint(); }
  });
  options?.addEventListener('change', (e) => {
    if (e.target.name !== 'shipment-link-pick') return;
    selected = e.target.value;
    const certId = chooseCert ? selected : inbound.id;
    const shipId = chooseCert ? shipment.id : selected;
    const cert = ctx.store.find('inbounds', certId);
    const target = ctx.store.find('shipments', shipId);
    if (!chooseCert && acidField) { acidField.value = target?.acid || ''; resolveTyped(); paint(); return; }
    expected = { certId, shipId, acid: acidNumber(target?.acid), before: cert?.shipmentId || '', beforeAcid: cert?.acid || '' };
    err.textContent = '';
    renderSelection();
  });
  function resolveTyped() {
    const cert = currentInbound();
    const acid = acidNumber(acidField?.value);
    const candidates = findAcidShipments(ctx.store.state, acid);
    if (create) create.hidden = !(cert && acid && candidates.length === 0);
    expected = null;
    selected = candidates[0]?.id || null;
    if (!acidField?.value.trim()) acidStatus.textContent = 'اكتب رقم ACID أو اختار أحد الاقتراحات.';
    else if (!acid) acidStatus.textContent = 'رقم ACID لازم يكون ١٩ رقم، مش Pre-ACID.';
    else if (!candidates.length) acidStatus.textContent = 'مفيش شحنة برقم ACID ده. تقدر تنشئها من بيانات الشهادة.';
    else if (candidates.length > 1) acidStatus.textContent = 'فيه أكتر من شحنة بنفس ACID. راجع الشحنات قبل الربط.';
    else {
      const target = candidates[0];
      acidStatus.textContent = `تم العثور على ${shipmentTitle(target)}.`;
      if (cert && (target.id !== cert.shipmentId || acidNumber(cert.acid) !== acid)) {
        expected = { certId: cert.id, shipId: target.id, acid, before: cert.shipmentId || '', beforeAcid: cert.acid || '' };
      }
    }
    renderSelection();
  }
  acidField?.addEventListener('input', resolveTyped);
  create?.addEventListener('click', () => {
    const cert = currentInbound();
    const acid = acidNumber(acidField.value);
    if (!cert || !acid || findAcidShipments(ctx.store.state, acid).length) { resolveTyped(); return; }
    const before = cert.shipmentId || '';
    const oldAcid = cert.acid || '';
    const modal = openModal({ title: 'إنشاء شحنة من شهادة الوارد', body: `<p>هيتم إنشاء شحنة جديدة برقم <bdi>${esc(acid)}</bdi> من بيانات الشهادة وربطها بيها.</p>
      <p class="small">المورد: ${esc(cert.supplierName || '—')} · الفاتورة: <bdi>${esc(cert.invoiceNo || '—')}</bdi></p>
      <p class="small">الربط الحالي: ${esc(owner(cert))}</p><p role="alert" class="shipment-link-error"></p>`,
      footer: '<button class="btn btn-primary" data-create-and-link>إنشاء الشحنة والربط</button><button class="btn btn-ghost" data-close>إلغاء</button>' });
    const button = modal.root.querySelector('[data-create-and-link]');
    button.addEventListener('click', async () => {
      button.disabled = true;
      const live = currentInbound();
      try {
        if (!live || (live.shipmentId || '') !== before || (live.acid || '') !== oldAcid || findAcidShipments(ctx.store.state, acid).length) {
          throw new Error('حالة الشحنة أو الشهادة اتغيرت. ارجع وراجع الرقم من جديد.');
        }
        const id = `shi_aci_${acid}`;
        if (ctx.store.find('shipments',id)) throw new Error('رقم الشحنة مستخدم في سجل آخر.');
        await ctx.store.createShipmentAndLink(live.id, {
          id, code: acid, acid, party: live.supplierName || '', type: 'سماح مؤقت', status: '', bl: live.bl || '',
          invoiceNo: live.invoiceNo || '', invoiceDate: live.invoiceDate || '', customsOffice: live.customsOffice || '',
          releaseDate: live.releaseDate || '', goods: live.materialName || '', currency: '', inco: '', invoiceValue: null
        });
        modal.close(); close(); ctx.refresh(); toast('تم إنشاء الشحنة وربط شهادة الوارد', 'ok');
      } catch (error) { modal.root.querySelector('[role=alert]').textContent = error.message || 'تعذر إنشاء الشحنة.'; button.disabled = false; }
    });
  });
  root.querySelector('[data-link-clear]')?.addEventListener('click', () => { const cert = currentInbound(); close(); if (cert?.shipmentId) clearShipmentLink(ctx, cert); });
  save.addEventListener('click', async () => {
    if (busy || !expected) return;
    const cert = ctx.store.find('inbounds', expected.certId);
    const matches = expected.shipId ? findAcidShipments(ctx.store.state, expected.acid) : [];
    if (!cert || (cert.shipmentId || '') !== expected.before || (cert.acid || '') !== expected.beforeAcid ||
        (expected.shipId && (matches.length !== 1 || matches[0].id !== expected.shipId))) {
      err.textContent = 'الربط اتغير أو السجل مش متاح. اقفل النافذة وراجع الربط الحالي.';
      save.disabled = true;
      return;
    }
    busy = true; save.disabled = true;
    try {
      const source = expected.shipId ? matches[0] : null;
      await ctx.store.update('inbounds', cert.id, { ...inboundAutofillPatch(cert, source), shipmentId: expected.shipId, acid: expected.shipId ? expected.acid : '' });
      close(); ctx.refresh(); toast(expected.shipId ? 'تم ربط شهادة الوارد بالشحنة' : 'تم فك الربط بدون حذف أي سجل', 'ok');
    } catch (error) { err.textContent = error.message || 'تعذر حفظ الربط.'; busy = false; renderSelection(); }
  });
  paint();
  if (acidField) resolveTyped();
}

export function shipmentLinkCard(data, cert) {
  const shipment = linkedShipment(data, cert);
  return `<div class="card" data-shipment-link-card><div class="card-head"><h2>الشحنة المرتبطة</h2></div>
    <div class="card-body"><div class="row between">
      <div>${shipment ? `<a href="${shipmentRoute(shipment.id)}">${esc(shipmentTitle(shipment))}</a>` : esc(cert.shipmentId ? `الشحنة المرتبطة مش متاحة أو رقمها اتغير.${cert.acid ? ` ACID: ${cert.acid}` : ''}` : 'الشهادة دي لسه مش مرتبطة بشحنة.')}</div>
      <div class="row no-print"><button class="btn btn-soft btn-sm" type="button" data-act="pick-shipment">${icon('link',16)} ${cert.shipmentId ? 'تغيير ACID' : 'إدخال أو اختيار ACID'}</button>
      ${cert.shipmentId ? '<button class="btn btn-ghost btn-sm" type="button" data-act="unlink-shipment">فك الربط</button>' : ''}</div>
    </div></div></div>`;
}
