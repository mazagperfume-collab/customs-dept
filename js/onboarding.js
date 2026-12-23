/**
 * الإعداد الأول: بيانات الشركة قبل أي شغل، واختيار بداية فاضية أو ببيانات تجريبية.
 * البيانات التجريبية موسومة بـ demo=true وتُمسح من الإعدادات بضغطة.
 */
import { APP, COLLECTIONS, CURRENCIES, blankBom, blankCost, blankHS, blankInbound, blankOutbound, blankShipment } from './schema.js';
import { addMonthsISO, recalcFIFO, todayISO } from './calc.js';
import { esc, icon, openModal, toast } from './ui.js';

export const DEMO_MARK = 'بيانات تجريبية';

/** هل الجهاز جديد تمامًا ولا يعرف اسم شركته بعد؟ */
export function needsSetup(data) {
  const settings = (data && data.settings) || {};
  if (settings.onboarded) return false;
  if (String(settings.org || '').trim()) return false;
  return !Object.keys(COLLECTIONS).some((key) => (data[key] || []).length > 0);
}

/** هل فيه سجلات تجريبية على الجهاز؟ */
export function hasDemo(data) {
  return Object.keys(COLLECTIONS).some((key) => (data[key] || []).some((row) => row && row.demo));
}

/* ----------------------------- البيانات التجريبية ---------------------------- */

function demoRows() {
  const release1 = addMonthsISO(todayISO(), -3);
  const release2 = addMonthsISO(todayISO(), -1);
  const expiry1 = addMonthsISO(release1, 12);
  const expiry2 = addMonthsISO(release2, 12);
  const shipments = [
    { ...blankShipment(), code: 'DEMO-SHP-001', type: 'سماح مؤقت', party: 'مورد تجريبي (ديمو)', bl: 'BL-DEMO-001', inco: 'FOB',
      port: 'الإسكندرية', eta: release1, free: addMonthsISO(release1, 0), status: 'تحت التخليص', broker: 'مخلص تجريبي',
      goods: 'PVC RESIN', invoiceValue: 48000, currency: 'USD', notes: DEMO_MARK },
    { ...blankShipment(), code: 'DEMO-SHP-002', type: 'سماح مؤقت', party: 'مورد تجريبي (ديمو)', bl: 'BL-DEMO-002', inco: 'CIF',
      port: 'الدخيلة', eta: release2, status: 'قيد الشحن', broker: 'مخلص تجريبي',
      goods: 'PVC RESIN', invoiceValue: 31000, currency: 'USD', notes: DEMO_MARK }
  ];
  const inbounds = [
    { ...blankInbound(), serialNo: 1, certNo: 'DEMO-IN-001', year: todayISO().slice(0, 4), releaseType: 'سماح مؤقت',
      releaseDate: release1, factoryArrival: release1, supplierName: 'مورد تجريبي (ديمو)', invoiceNo: 'DEMO-INV-001',
      invoiceDate: release1, importerName: '', materialName: 'PVC RESIN', productType: 'مواسير', itemName: 'PVC RESIN',
      qty: 120, unitPrice: 950, customsOffice: 'جمرك الإسكندرية', guaranteeType: 'خطاب ضمان بنكي', bankName: 'بنك تجريبي',
      guaranteeDate: release1, guaranteeExpiry: expiry1, guaranteeNo: 'LG-DEMO-001', taxValue: 500000, notes: DEMO_MARK },
    { ...blankInbound(), serialNo: 2, certNo: 'DEMO-IN-002', year: todayISO().slice(0, 4), releaseType: 'سماح مؤقت',
      releaseDate: release2, factoryArrival: release2, supplierName: 'مورد تجريبي (ديمو)', invoiceNo: 'DEMO-INV-002',
      invoiceDate: release2, materialName: 'PVC RESIN', productType: 'مواسير', itemName: 'PVC RESIN',
      qty: 80, unitPrice: 980, customsOffice: 'جمرك الدخيلة', guaranteeType: 'تأمين نقدي', bankName: 'بنك تجريبي',
      guaranteeDate: release2, guaranteeExpiry: expiry2, guaranteeNo: 'LG-DEMO-002', taxValue: 350000, notes: DEMO_MARK }
  ];
  const boms = [
    { ...blankBom(), prodCode: 'DEMO-PIPE', prodName: 'مواسير ديمو', productType: 'مواسير',
      materialName: 'PVC RESIN', unit: 'طن', netQty: 0, wastePct: 0, totalQtyPerUnit: 0.8, consumptionPct: 80 }
  ];
  const outbounds = [
    { ...blankOutbound(), certNo: 'DEMO-OUT-001', year: todayISO().slice(0, 4), exportDate: addMonthsISO(todayISO(), -1),
      customer: 'عميل تجريبي (ديمو)',
      items: [{ prodCode: 'DEMO-PIPE', productType: 'مواسير', prodName: 'مواسير ديمو', qty: 40 }], allocations: [] }
  ];
  const costs = [
    { ...blankCost(), sh: 'DEMO-SHP-001', date: release1, val: 48000, cur: 'USD', fx: 48,
      duty: 24000, vat: 33600, wht: 0, ag: 5000, tr: 3000, br: 8000, pen: 0, notes: DEMO_MARK }
  ];
  const hs = [
    { ...blankHS(), code: '3917.23.00', desc: 'مواسير من كلوريد الفينيل', num: '20 بوصة', duty: 30, vat: 14, notes: DEMO_MARK },
    { ...blankHS(), code: '3206.11.00', desc: 'أصباغ ومواد تلوين', num: '', duty: 5, vat: 14, notes: DEMO_MARK }
  ];
  return { shipments, inbounds, boms, outbounds, costs, hs };
}

/** يحمّل بيانات تجريبية كاملة (بدون أي لمس للحسابات: التسوية بتتحسب بدالة البرنامج نفسها). */
export async function loadDemo(store) {
  const rows = demoRows();
  const at = new Date().toISOString();
  for (const coll of Object.keys(rows)) {
    if (!rows[coll].length) continue;
    await store.insertMany(coll, rows[coll].map((row) => ({ ...row, demo: true, createdAt: at, updatedAt: at })));
  }
  try {
    const result = recalcFIFO(store.state);
    await store.replaceCollection('outbounds', result.outbounds.map((row) => ({ ...row, demo: true })));
  } catch (err) {
    /* التسوية بتتحسب من البرنامج نفسه؛ لو احتاجت بيانات أكتر السجلات تفضل موجودة */
  }
}

/** يمسح كل السجلات التجريبية فقط، ويعيد حساب التسويات بالدالة الأصلية. */
export async function clearDemo(store) {
  let removed = 0;
  for (const coll of Object.keys(COLLECTIONS)) {
    const ids = (store.state[coll] || []).filter((row) => row && row.demo).map((row) => row.id);
    for (const id of ids) {
      await store.remove(coll, id);
      removed += 1;
    }
  }
  if ((store.state.outbounds || []).length) {
    try {
      const result = recalcFIFO(store.state);
      await store.replaceCollection('outbounds', result.outbounds);
    } catch (err) {
      /* نفس ملاحظة التحميل */
    }
  }
  return removed;
}

/* -------------------------------- شاشة البداية ------------------------------- */

export function openSetupWizard({ store, onDone }) {
  const settings = store.state.settings || {};
  const modal = openModal({
    title: 'إعداد البرنامج لأول مرة',
    wide: true,
    dismissible: false,
    enterSubmit: '[data-submit]',
    body: `
      <div class="notice" style="margin-bottom:14px">${icon('alert')}
        <div>دي أول مرة يفتح البرنامج على الجهاز. بيانات الشركة اللي هتكتبها هنا هي اللي بتظهر في كل المطبوعات والتقارير، وتقدر تغيّرها بعدين من الإعدادات.</div>
      </div>
      <div id="setup-error" class="notice warn" style="display:none;margin-bottom:12px"></div>
      <div class="form-grid">
        <div class="field req"><label for="setup-org">اسم الشركة / المنشأة</label><input id="setup-org" value="${esc(settings.org || '')}" placeholder="مثال: شركة النيل للبلاستيك"></div>
        <div class="field"><label for="setup-dept">الإدارة / القسم</label><input id="setup-dept" value="${esc(settings.dept || '')}" placeholder="مثال: قسم التخليص الجمركي"></div>
        <div class="field"><label for="setup-by">اسم المعد / المسئول</label><input id="setup-by" value="${esc(settings.preparedBy || '')}"></div>
        <div class="field"><label for="setup-role">المسمى الوظيفي</label><input id="setup-role" value="${esc(settings.preparedRole || '')}"></div>
        <div class="field"><label for="setup-cur">العملة الافتراضية</label>
          <select id="setup-cur">${CURRENCIES.map((c) => `<option value="${esc(c)}" ${(settings.defaultCurrency || 'USD') === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>
        </div>
        <div class="field"><label for="setup-vat">القيمة المضافة الافتراضية %</label><input id="setup-vat" type="text" inputmode="decimal" dir="ltr" autocomplete="off" value="${esc(settings.defaultVat === undefined ? 14 : settings.defaultVat)}"></div>
      </div>
      <div class="section-title" style="margin-top:16px">تبدأ إزاي؟</div>
      <div class="setup-choice">
        <label class="setup-option is-on">
          <input type="radio" name="setup-start" value="empty" checked>
          <span>
            <b>ابدأ فاضي</b>
            <small>مفيش أي سجلات. تسجل شغلك الحقيقي من الأول.</small>
          </span>
        </label>
        <label class="setup-option">
          <input type="radio" name="setup-start" value="demo">
          <span>
            <b>ابدأ ببيانات تجريبية</b>
            <small>شحنات وشهادات وأصناف بأسماء واضحة إنها تجريبية، تتشال بضغطة من الإعدادات.</small>
          </span>
        </label>
      </div>`,
    footer: `<button class="btn btn-primary" data-submit>ابدأ الشغل</button>`
  });

  const errorBox = modal.root.querySelector('#setup-error');
  const showError = (msg) => {
    errorBox.style.display = 'flex';
    errorBox.innerHTML = `${icon('alert')}<div>${esc(msg)}</div>`;
    errorBox.scrollIntoView({ block: 'nearest' });
  };

  modal.root.querySelectorAll('.setup-option input').forEach((input) => {
    input.addEventListener('change', () => {
      modal.root.querySelectorAll('.setup-option').forEach((label) => {
        label.classList.toggle('is-on', Boolean(label.querySelector('input').checked));
      });
    });
  });

  modal.root.querySelector('[data-submit]').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    if (btn.disabled) return;
    const org = modal.root.querySelector('#setup-org').value.trim();
    if (!org) { showError('اسم الشركة مطلوب، لأنه اللي بيظهر في كل المطبوعات.'); return; }
    btn.disabled = true;
    try {
      await store.setSettings({
        org,
        dept: modal.root.querySelector('#setup-dept').value.trim(),
        preparedBy: modal.root.querySelector('#setup-by').value.trim(),
        preparedRole: modal.root.querySelector('#setup-role').value.trim(),
        defaultCurrency: modal.root.querySelector('#setup-cur').value,
        defaultVat: Number(modal.root.querySelector('#setup-vat').value) || 0,
        onboarded: true,
        onboardedAt: new Date().toISOString(),
        appVersion: APP.version
      });
      const startWithDemo = modal.root.querySelector('input[name="setup-start"]:checked')?.value === 'demo';
      if (startWithDemo) await loadDemo(store);
      modal.close();
      toast(startWithDemo ? 'تم الإعداد وتحميل البيانات التجريبية' : 'تم إعداد البرنامج', 'ok');
      if (onDone) onDone();
    } catch (err) {
      btn.disabled = false;
      showError(err && err.message ? err.message : 'تعذر حفظ الإعدادات.');
    }
  });

  return modal;
}
