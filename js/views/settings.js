/**
 * الإعدادات: بيانات الجهة، النسخ الاحتياطي والاستعادة، واستيراد النسخ القديمة.
 */
import { APP, COLLECTIONS, CURRENCIES } from '../schema.js';
import { getSyncConfig, saveSyncConfig, maskToken } from '../sync.js';
import { detectLegacy, legacyToState, readLegacyFromBrowser } from '../store.js';
import { recalcFIFO, fmtNum } from '../calc.js';
import {
  icon, esc, toast, downloadBlob, readJSONFile, confirmAction, openModal, exportXLSX, readLogoFile
} from '../ui.js';
import { hasDemo, clearDemo } from '../onboarding.js';

const state = { busy: false };

function counts(data) {
  return Object.keys(COLLECTIONS).map((key) => ({
    key,
    label: COLLECTIONS[key].label,
    count: (data[key] || []).length
  }));
}

function backupPayload(store) {
  const snapshot = store.snapshot();
  return {
    app: APP.name,
    version: APP.version,
    schemaVersion: APP.schemaVersion,
    exportedAt: new Date().toISOString(),
    ...snapshot
  };
}

function isOwnBackup(raw) {
  return Boolean(raw && (raw.schemaVersion || raw.shipments || raw.inbounds || raw.subsidyCerts) && !raw.certs && !raw.finance && !raw.temp);
}

async function importLegacy(ctx, raw, sourceLabel) {
  const converted = legacyToState(raw);
  const countsText = Object.keys(converted.counts).map((k) => `${COLLECTIONS[k] ? COLLECTIONS[k].label : k}: ${converted.counts[k]}`).join(' — ');
  const ok = await confirmAction({
    title: 'استيراد نسخة قديمة',
    message: `المصدر: ${sourceLabel}. سيتم إضافة: ${countsText}. البيانات الحالية لن تُحذف.`,
    confirmLabel: 'استيراد'
  });
  if (!ok) return;
  for (const coll of Object.keys(converted.collections)) {
    if (coll === 'settings') continue;
    await ctx.store.insertMany(coll, converted.collections[coll]);
  }
  if (converted.collections.settings) {
    const st = converted.collections.settings;
    const patch = {};
    if (st.org) patch.org = st.org;
    if (st.dept) patch.dept = st.dept;
    if (st.preparedBy) patch.preparedBy = st.preparedBy;
    if (st.preparedRole) patch.preparedRole = st.preparedRole;
    if (Object.keys(patch).length) await ctx.store.setSettings(patch);
  }
  const recalculated = recalcFIFO(ctx.store.state);
  await ctx.store.replaceCollection('outbounds', recalculated.outbounds);
  toast('تم الاستيراد بنجاح', 'ok');
  if (converted.notes.length) {
    openModal({
      title: 'ملاحظات الاستيراد',
      body: `<ul style="margin:0;padding-inline-start:18px;font-size:13px;line-height:1.9">${converted.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>`,
      footer: `<button class="btn btn-primary" data-close>تمام</button>`
    });
  }
  ctx.refresh();
}

export default {
  title: 'الإعدادات',
  subtitle: 'بيانات الجهة، النسخ الاحتياطي، والاستيراد',

  actions() {
    return `<button class="btn btn-ghost btn-sm" data-action="backup">${icon('download', 16)} نسخة احتياطية</button>`;
  },

  onAction(action, btn, ctx) {
    if (action === 'backup') {
      const payload = backupPayload(ctx.store);
      downloadBlob(`نسخة_احتياطية_${new Date().toISOString().slice(0, 10)}.json`,
        new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }));
      toast('تم تنزيل النسخة الاحتياطية', 'ok');
    }
  },

  render(root, ctx) {
    const data = ctx.data;
    const s = data.settings;
    const syncCfg = getSyncConfig();
    const syncStatus = ctx.sync ? ctx.sync.status() : { pending: 0, lastSync: '', error: '', progress: '' };
    const rows = counts(data);
    const total = rows.reduce((a, r) => a + r.count, 0);
    const legacyFound = readLegacyFromBrowser();

    root.innerHTML = `
      <div class="grid two">
        <div class="card">
          <div class="card-head"><h2>بيانات الشركة (تظهر في المطبوعات)</h2></div>
          <div class="card-body">
            <div class="form-grid">
              <div class="field req"><label>اسم الشركة / المنشأة</label><input id="set-org" value="${esc(s.org || '')}" placeholder="اسم الشركة كما يظهر في الأوراق"></div>
              <div class="field"><label>الإدارة / القسم</label><input id="set-dept" value="${esc(s.dept || '')}"></div>
              <div class="field" style="grid-column:1/-1"><label>العنوان</label><input id="set-address" value="${esc(s.address || '')}" placeholder="المدينة — الشارع — رقم المبنى"></div>
              <div class="field"><label>التليفون</label><input id="set-phone" value="${esc(s.phone || '')}"></div>
              <div class="field"><label>الإيميل</label><input id="set-email" value="${esc(s.email || '')}"></div>
              <div class="field"><label>الموقع الإلكتروني</label><input id="set-site" value="${esc(s.website || '')}"></div>
              <div class="field"><label>السجل التجاري</label><input id="set-cr" value="${esc(s.crNo || '')}"></div>
              <div class="field"><label>رقم التسجيل الضريبي</label><input id="set-tax" value="${esc(s.taxNo || '')}"></div>
            </div>
            <div class="section-title" style="margin-top:14px">لوجو الشركة</div>
            <div class="logo-row">
              <div class="logo-preview" id="logo-preview">${s.logo ? `<img src="${esc(s.logo)}" alt="لوجو الشركة">` : '<span class="muted small">لا يوجد لوجو</span>'}</div>
              <div class="row" style="gap:8px;flex-wrap:wrap">
                <label class="btn btn-ghost btn-sm" for="logo-file">${icon('upload', 16)} اختيار لوجو</label>
                <input id="logo-file" type="file" accept="image/*" hidden>
                <button class="btn btn-ghost btn-sm" id="logo-remove" ${s.logo ? '' : 'disabled'}>${icon('trash', 16)} إزالة اللوجو</button>
              </div>
            </div>
            <div class="divider"></div>
            <div class="form-grid">
              <div class="field"><label>اسم المعد / المسئول</label><input id="set-by" value="${esc(s.preparedBy || '')}"></div>
              <div class="field"><label>المسمى الوظيفي</label><input id="set-role" value="${esc(s.preparedRole || '')}"></div>
              <div class="field"><label>العملة الافتراضية</label>
                <select id="set-cur">${CURRENCIES.map((c) => `<option value="${esc(c)}" ${s.defaultCurrency === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>
              </div>
              <div class="field"><label>القيمة المضافة الافتراضية %</label><input id="set-vat" type="text" inputmode="decimal" dir="ltr" autocomplete="off" value="${esc(s.defaultVat || 0)}"></div>
            </div>
            <div class="divider"></div>
            <button class="btn btn-primary btn-sm" id="set-save">حفظ الإعدادات</button>
          </div>
        </div>

        <div class="card">
          <div class="card-head"><h2>حالة البيانات</h2></div>
          <div class="card-body">
            <dl class="dl">
              ${rows.map((r) => `<div><dt>${esc(r.label)}</dt><dd>${fmtNum(r.count, 0)}</dd></div>`).join('')}
              <div><dt>إجمالي السجلات</dt><dd>${fmtNum(total, 0)}</dd></div>
              <div><dt>مكان التخزين</dt><dd>${esc(ctx.store.adapter.describe())}</dd></div>
              <div><dt>آخر حفظ</dt><dd>${data.updatedAt ? esc(new Date(data.updatedAt).toLocaleString('ar-EG')) : '—'}</dd></div>
            </dl>
            <div class="notice" style="margin-top:12px">${icon('alert')}
              <div>البيانات محفوظة على هذا المتصفح على هذا الجهاز. نزّل نسخة احتياطية بانتظام، واستوردها على الجهاز الآخر.</div>
            </div>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-head">
          <h2>المزامنة بين الأجهزة</h2>
          <span class="hint" id="sync-state">${syncCfg ? 'مرتبطة' : 'غير مرتبطة — البرنامج يعمل على هذا الجهاز فقط'}</span>
        </div>
        <div class="card-body">
          <div class="notice" style="margin-bottom:12px">${icon('alert')}
            <div>المزامنة ترفع كل سجل كملف مستقل إلى مستودع GitHub <b>خاص</b> على حسابك، فيقرأ الجهاز الآخر نفس البيانات ولا يطمس سجل أحد. التوكن يُحفظ على هذا الجهاز فقط، ولا يدخل في البيانات ولا في النسخ الاحتياطية.</div>
          </div>
          <div class="form-grid">
            <div class="field"><label>حساب GitHub</label><input id="sync-owner" value="${esc(syncCfg ? syncCfg.owner : 'mazagperfume-collab')}" placeholder="mazagperfume-collab"></div>
            <div class="field"><label>اسم المستودع</label><input id="sync-repo" value="${esc(syncCfg ? syncCfg.repo : 'customs-dept-data')}" placeholder="customs-dept-data"></div>
            <div class="field"><label>الفرع</label><input id="sync-branch" value="${esc(syncCfg ? syncCfg.branch : 'main')}" placeholder="main"></div>
            <div class="field"><label>التوكن (Personal access token)</label>
              <input id="sync-token" type="password" autocomplete="off" placeholder="${syncCfg ? `محفوظ: ${esc(maskToken(syncCfg.token))} — اكتب توكنًا جديدًا لتغييره` : 'ghp_…'}">
            </div>
          </div>
          <div class="row" style="margin-top:10px;flex-wrap:wrap">
            <button class="btn btn-primary btn-sm" id="sync-connect">${icon('link', 16)} ${syncCfg ? 'تحديث الربط ومزامنة' : 'ربط ومزامنة'}</button>
            <button class="btn btn-ghost btn-sm" id="sync-now" ${syncCfg ? '' : 'disabled'}>${icon('download', 16)} مزامنة الآن</button>
            ${syncCfg ? `<button class="btn btn-danger btn-sm" id="sync-off">${icon('close', 16)} فصل المزامنة</button>` : ''}
          </div>
          <p class="notice warn" id="sync-connect-error" role="alert" hidden></p>
          <div class="divider"></div>
          <dl class="dl" id="sync-status">
            <div><dt>حالة الاتصال</dt><dd>${syncCfg ? 'مرتبطة' : 'غير مرتبطة'}</dd></div>
            <div><dt>آخر مزامنة</dt><dd>${syncCfg && syncStatus.lastSync ? esc(new Date(syncStatus.lastSync).toLocaleString('ar-EG')) : '—'}</dd></div>
            <div><dt>تغييرات في انتظار الرفع</dt><dd>${fmtNum(syncStatus.pending, 0)}</dd></div>
            <div><dt>آخر رسالة</dt><dd>${esc(syncStatus.error || syncStatus.progress || '—')}</dd></div>
          </dl>
        </div>
      </div>

      <div class="card">
        <div class="card-head"><h2>النسخ الاحتياطي والاستعادة</h2></div>
        <div class="card-body">
          <div class="row" style="margin-bottom:12px">
            <button class="btn btn-primary btn-sm" id="btn-backup">${icon('download', 16)} تنزيل نسخة احتياطية (JSON)</button>
            <label class="btn btn-ghost btn-sm" for="file-restore">${icon('upload', 16)} استعادة من ملف</label>
            <input id="file-restore" type="file" accept=".json,application/json" hidden>
            <button class="btn btn-ghost btn-sm" id="btn-excel">${icon('file', 16)} تصدير كل البيانات Excel</button>
          </div>
          <p class="small muted">الاستعادة تقبل نسخة هذا البرنامج، وأيضًا النسخ الاحتياطية من الصفحات القديمة الثلاث (الشحنات — السماح المؤقت — دعم الصادرات).</p>
        </div>
      </div>

      <div class="card">
        <div class="card-head">
          <h2>استيراد النسخ القديمة</h2>
          <span class="hint">${legacyFound.length ? `${legacyFound.length} نسخة موجودة على هذا المتصفح` : 'لا توجد نسخ قديمة على هذا المتصفح'}</span>
        </div>
        <div class="card-body">
          ${legacyFound.length
            ? legacyFound.map((item, idx) => `
                <div class="row between" style="padding:8px 0;border-bottom:1px dashed var(--line-soft)">
                  <span>${esc(item.source)}</span>
                  <button class="btn btn-soft btn-sm" data-legacy="${idx}">استيراد</button>
                </div>`).join('')
            : `<p class="small muted">لو الملفات القديمة اتعملت منها نسخة احتياطية، ارفعها من زر «استعادة من ملف» فوق.</p>`}
        </div>
      </div>

      <div class="card">
        <div class="card-head"><h2>منطقة الخطر</h2></div>
        <div class="card-body">
          <button class="btn btn-danger btn-sm" id="btn-clear">${icon('trash', 16)} تصفير كل البيانات</button>
          <p class="small muted" style="margin-top:8px">سيتم حذف كل السجلات من هذا الجهاز. نزّل نسخة احتياطية أولًا.</p>
          ${hasDemo(data) ? `<div class="divider"></div>
          <button class="btn btn-ghost btn-sm" id="btn-demo-clear">${icon('trash', 16)} مسح البيانات التجريبية</button>
          <p class="small muted" style="margin-top:8px">هيحذف السجلات الموسومة كتجريبية بس. سجلاتك الحقيقية مش هتتأثر.</p>` : ''}
        </div>
      </div>
    `;

    let pendingLogo = s.logo || '';
    const preview = root.querySelector('#logo-preview');
    const removeBtn = root.querySelector('#logo-remove');
    const paintLogo = () => {
      preview.innerHTML = pendingLogo ? `<img src="${esc(pendingLogo)}" alt="لوجو الشركة">` : '<span class="muted small">لا يوجد لوجو</span>';
      if (removeBtn) removeBtn.disabled = !pendingLogo;
    };
    root.querySelector('#logo-file').addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      try {
        pendingLogo = await readLogoFile(file);
        paintLogo();
        toast('اللوجو جاهز، اضغط حفظ الإعدادات', 'ok');
      } catch (err) {
        toast(err && err.message ? err.message : 'تعذر قراءة صورة اللوجو', 'err');
      }
      e.target.value = '';
    });
    if (removeBtn) removeBtn.addEventListener('click', () => { pendingLogo = ''; paintLogo(); });

    root.querySelector('#set-save').addEventListener('click', async () => {
      const org = root.querySelector('#set-org').value.trim();
      if (!org) { toast('اسم الشركة مطلوب، لأنه اللي بيظهر في المطبوعات', 'err'); return; }
      await ctx.store.setSettings({
        org,
        dept: root.querySelector('#set-dept').value.trim(),
        address: root.querySelector('#set-address').value.trim(),
        phone: root.querySelector('#set-phone').value.trim(),
        email: root.querySelector('#set-email').value.trim(),
        website: root.querySelector('#set-site').value.trim(),
        crNo: root.querySelector('#set-cr').value.trim(),
        taxNo: root.querySelector('#set-tax').value.trim(),
        logo: pendingLogo,
        preparedBy: root.querySelector('#set-by').value.trim(),
        preparedRole: root.querySelector('#set-role').value.trim(),
        defaultCurrency: root.querySelector('#set-cur').value,
        defaultVat: Number(root.querySelector('#set-vat').value) || 0,
        onboarded: true
      });
      toast('تم حفظ الإعدادات', 'ok');
      ctx.refresh();
    });

    root.querySelector('#btn-backup').addEventListener('click', () => {
      const payload = backupPayload(ctx.store);
      downloadBlob(`نسخة_احتياطية_${new Date().toISOString().slice(0, 10)}.json`,
        new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }));
      toast('تم تنزيل النسخة الاحتياطية', 'ok');
    });

    root.querySelector('#file-restore').addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      try {
        const raw = await readJSONFile(file);
        if (isOwnBackup(raw)) {
          const ok = await confirmAction({
            title: 'استعادة نسخة احتياطية',
            message: 'سيتم استبدال كل البيانات الحالية ببيانات الملف. هل تريد المتابعة؟',
            confirmLabel: 'استعادة',
            danger: true
          });
          if (!ok) return;
          await ctx.store.replaceAll(raw);
          const recalculated = recalcFIFO(ctx.store.state);
          await ctx.store.replaceCollection('outbounds', recalculated.outbounds);
          toast('تمت الاستعادة', 'ok');
          ctx.refresh();
        } else if (detectLegacy(raw) !== 'unknown') {
          await importLegacy(ctx, raw, 'ملف نسخة قديمة');
        } else {
          toast('الملف غير معروف الشكل', 'err');
        }
      } catch (err) {
        toast(err.message || 'تعذر قراءة الملف', 'err');
      }
    });

    root.querySelector('#btn-excel').addEventListener('click', () => {
      const sheets = [];
      sheets.push({
        name: 'الشحنات',
        rows: [['رقم الشحنة', 'النوع', 'المورد/العميل', 'ACID', 'البوليصة', 'الميناء', 'الوصول', 'نهاية السماح', 'الحالة', 'المخلص'],
          ...(data.shipments || []).map((x) => [x.code, x.type, x.party, x.acid, x.bl, x.port, x.eta, x.free, x.status, x.broker])]
      });
      sheets.push({
        name: 'شهادات الوارد',
        rows: [['رقم الافراج', 'السنة', 'تاريخ الافراج', 'المورد', 'الخامة', 'الكمية', 'نوع الضمان', 'قيمة الضمان', 'انتهاء الضمان'],
          ...(data.inbounds || []).map((x) => [x.certNo, x.year, x.releaseDate, x.supplierName, x.materialName, x.qty, x.guaranteeType, x.taxValue, x.guaranteeExpiry])]
      });
      sheets.push({
        name: 'معادلات التصنيع',
        rows: [['كود المنتج', 'اسم المنتج', 'نوع المنتج', 'الخامة', 'نسبة الاستهلاك', 'نسبة الهالك'],
          ...(data.boms || []).map((x) => [x.prodCode, x.prodName, x.productType, x.materialName, x.consumptionPct, x.wastePct])]
      });
      sheets.push({
        name: 'شهادات الصادر',
        rows: [['رقم الصادر', 'السنة', 'تاريخ التصدير', 'العميل', 'عدد البنود'],
          ...(data.outbounds || []).map((x) => [x.certNo, x.year, x.exportDate, x.customer, (x.items || []).length])]
      });
      sheets.push({
        name: 'العهد والتكاليف',
        rows: [['رقم الشحنة', 'الفاتورة', 'سعر الصرف', 'جمارك', 'ق.مضافة', 'أ.ت.ص', 'توكيل', 'نقل', 'تخليص', 'غرامات', 'العهدة'],
          ...(data.costs || []).map((x) => [x.sh, x.val, x.fx, x.duty, x.vat, x.wht, x.ag, x.tr, x.br, x.pen, x.st])]
      });
      sheets.push({
        name: 'البنود الجمركية',
        rows: [['كود الصنف', 'الوصف', 'البند', 'جمارك %', 'ق.مضافة %', 'الاتفاقية', 'الجهات الرقابية'],
          ...(data.hs || []).map((x) => [x.code, x.desc, x.num, x.duty, x.vat, x.agr, x.reg])]
      });
      sheets.push({
        name: 'الشهادات الجمركية',
        rows: [['رقم الشهادة', 'التاريخ', 'العميل', 'القيمة', 'الكمية', 'الحالة'],
          ...(data.subsidyCerts || []).map((x) => [x.certNo, x.certDate, x.clientName, x.totInvEGP, x.totNetTon, x.status])]
      });
      exportXLSX(`بيانات_التخليص_${new Date().toISOString().slice(0, 10)}.xlsx`, sheets);
    });

    root.querySelectorAll('[data-legacy]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const item = legacyFound[Number(btn.dataset.legacy)];
        try {
          await importLegacy(ctx, item.data, item.source);
        } catch (err) {
          toast(err.message || 'تعذر الاستيراد', 'err');
        }
      });
    });

    const syncConnect = root.querySelector('#sync-connect');
    if (syncConnect) {
      syncConnect.addEventListener('click', async () => {
        const errorBox = root.querySelector('#sync-connect-error');
        errorBox.hidden = true;
        if (!ctx.sync) { toast('المزامنة غير متاحة في هذه النسخة', 'err'); return; }
        const owner = root.querySelector('#sync-owner').value.trim();
        const repo = root.querySelector('#sync-repo').value.trim();
        const branch = root.querySelector('#sync-branch').value.trim() || 'main';
        const typed = root.querySelector('#sync-token').value.trim();
        const token = typed || (syncCfg ? syncCfg.token : '');
        if (!owner || !repo || !token) { toast('اكتب الحساب والمستودع والتوكن أولًا', 'err'); return; }
        syncConnect.disabled = true;
        syncConnect.textContent = 'جارٍ التحقق…';
        try {
          const status = await ctx.sync.connect({ owner, repo, branch, token });
          ctx.sync.startAuto();
          toast(status.error || (status.pending ? `تم الربط، باقي ${status.pending} تغيير للرفع` : 'تم الربط والمزامنة'), status.error ? 'err' : 'ok');
          ctx.refresh();
        } catch (err) {
          errorBox.textContent = err.message || 'تعذر الربط';
          errorBox.hidden = false;
          syncConnect.disabled = false;
          syncConnect.textContent = 'ربط ومزامنة';
        }
      });
    }
    const syncNowBtn = root.querySelector('#sync-now');
    if (syncNowBtn) {
      syncNowBtn.addEventListener('click', async () => {
        if (!ctx.sync) return;
        syncNowBtn.disabled = true;
        const st = await ctx.sync.syncNow();
        toast(st.error ? st.error : 'تمت المزامنة', st.error ? 'err' : 'ok');
        ctx.refresh();
      });
    }
    const syncOff = root.querySelector('#sync-off');
    if (syncOff) {
      syncOff.addEventListener('click', async () => {
        const ok = await confirmAction({
          title: 'فصل المزامنة',
          message: 'سيتوقف هذا الجهاز عن المزامنة، وتبقى البيانات عليه كما هي. يمكنك إعادة الربط في أي وقت بنفس التوكن.',
          confirmLabel: 'فصل',
          danger: true
        });
        if (!ok) return;
        if (ctx.sync) ctx.sync.disconnect();
        toast('تم فصل المزامنة', 'ok');
        ctx.refresh();
      });
    }

    root.querySelector('#btn-clear').addEventListener('click', async () => {
      const ok = await confirmAction({
        title: 'تصفير كل البيانات',
        message: syncCfg
          ? 'سيتم حذف كل السجلات من هذا الجهاز فقط. المزامنة مفعّلة، فستعود البيانات من المستودع عند أول مزامنة.'
          : 'سيتم حذف كل السجلات من هذا الجهاز نهائيًا. تأكد أنك نزّلت نسخة احتياطية.',
        confirmLabel: 'حذف كل البيانات',
        danger: true
      });
      if (!ok) return;
      await ctx.store.clearAll();
      toast('تم تصفير البيانات', 'ok');
      ctx.refresh();
    });

    const demoBtn = root.querySelector('#btn-demo-clear');
    if (demoBtn) demoBtn.addEventListener('click', async () => {
      const ok = await confirmAction({
        title: 'مسح البيانات التجريبية',
        message: 'هيتم حذف السجلات التجريبية فقط من كل الشاشات، وبعدها تتساب التسويات على سجلاتك الحقيقية. هل تريد المتابعة؟',
        confirmLabel: 'مسح التجريبي',
        danger: true
      });
      if (!ok) return;
      const removed = await clearDemo(ctx.store);
      toast(removed ? `تم حذف ${removed} سجل تجريبي` : 'لا توجد سجلات تجريبية', 'ok');
      ctx.refresh();
    });
  }
};
