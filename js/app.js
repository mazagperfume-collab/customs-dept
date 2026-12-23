/**
 * الهيكل العام: التنقل، المسارات، وشريط الصفحة.
 */
import { openStore } from './store.js';
import { GitHubSync } from './sync.js';
import { APP } from './schema.js';
import { setRemoteDocFetcher, requestPersistentStorage } from './docs-store.js';
import { icon, esc, toast, yearOptions } from './ui.js';
import { needsSetup, openSetupWizard } from './onboarding.js';
import { certificateCollection, scanCertificate } from './certificate-qr.js';
import dashboard from './views/dashboard.js';
import shipments from './views/shipments.js';
import inbounds from './views/inbounds.js';
import boms from './views/boms.js';
import outbounds from './views/outbounds.js';
import costs from './views/costs.js';
import hs from './views/hs.js';
import subsidy from './views/subsidy.js';
import reports from './views/reports.js';
import query from './views/query.js';
import settings from './views/settings.js';
import offices from './views/offices.js';

const VIEWS = { dashboard, shipments, inbounds, boms, outbounds, costs, hs, offices, subsidy, query, reports, settings };

const NAV = [
  { id: 'dashboard', label: 'لوحة المتابعة', icon: 'dashboard' },
  { id: 'shipments', label: 'الشحنات', icon: 'box' },
  { id: 'inbounds', label: 'شهادات الوارد', icon: 'inbound' },
  { id: 'boms', label: 'معادلات التصنيع', icon: 'bom' },
  { id: 'outbounds', label: 'شهادات الصادر', icon: 'outbound' },
  { id: 'costs', label: 'العهد والتكاليف', icon: 'wallet' },
  { id: 'hs', label: 'البنود الجمركية', icon: 'tag' },
  { id: 'offices', label: 'مكاتب التخليص', icon: 'link' },
  { id: 'subsidy', label: 'دعم الصادرات', icon: 'money' },
  { id: 'query', label: 'استعلام', icon: 'search' },
  { id: 'reports', label: 'التقارير', icon: 'chart' },
  { id: 'settings', label: 'الإعدادات', icon: 'gear' }
];

const MOBILE_NAV = ['dashboard', 'shipments', 'inbounds', 'outbounds'];

let store = null;
let sync = null;
let current = { view: 'dashboard', params: [] };

/**
 * يربط كتابات المخزن بطابور المزامنة: كل إضافة أو تعديل أو حذف يُسجَّل
 * ليُرفع كملف مستقل. لا يعمل شيء من هذا إن لم تكن المزامنة مرتبطة.
 */
function instrumentStore(target, engine) {
  const wrapInsert = target.insert.bind(target);
  target.insert = async (coll, values) => {
    const row = await wrapInsert(coll, values);
    engine.enqueuePut(coll, row);
    return row;
  };
  const wrapInsertMany = target.insertMany.bind(target);
  target.insertMany = async (coll, rows) => {
    const created = await wrapInsertMany(coll, rows);
    (created || []).forEach((row) => engine.enqueuePut(coll, row));
    return created;
  };
  const wrapShipmentLink = target.createShipmentAndLink.bind(target);
  target.createShipmentAndLink = async (id, values) => {
    const { shipment, inbound } = await wrapShipmentLink(id, values);
    engine.enqueuePut('shipments', shipment);
    engine.enqueuePut('inbounds', inbound);
    return { shipment, inbound };
  };
  const wrapNafeza = target.applyNafezaShipments.bind(target);
  target.applyNafezaShipments = async (additions, updates) => {
    const changed = await wrapNafeza(additions, updates);
    engine.enqueueManyPuts('shipments', changed);
    return changed;
  };
  const wrapUpdate = target.update.bind(target);
  target.update = async (coll, id, patch, options) => {
    const row = await wrapUpdate(coll, id, patch, options);
    if (row) engine.enqueuePut(coll, row);
    return row;
  };
  const wrapBulkDelete = target.commitBulkDelete.bind(target);
  target.commitBulkDelete = async (coll, ids, next) => {
    const result = await wrapBulkDelete(coll, ids, next);
    engine.enqueueManyDeletes(coll, result.removed.map((r) => r.id));
    engine.enqueueManyPuts('outbounds', result.changedExports);
    return result;
  };
  const wrapRemove = target.remove.bind(target);
  target.remove = async (coll, id) => {
    const res = await wrapRemove(coll, id);
    engine.enqueueDelete(coll, id);
    return res;
  };
  const wrapReplace = target.replaceCollection.bind(target);
  target.replaceCollection = async (coll, rows) => {
    const prev = new Map((target.state[coll] || []).map((row) => [row.id, JSON.stringify(row)]));
    const res = await wrapReplace(coll, rows);
    if (!engine.applying) {
      rows.forEach((row) => {
        if (row && row.id && prev.get(row.id) !== JSON.stringify(row)) engine.enqueuePut(coll, row);
      });
    }
    return res;
  };
  const wrapSettings = target.setSettings.bind(target);
  target.setSettings = async (patch) => {
    const res = await wrapSettings(patch);
    target.state.settings.updatedAt = new Date().toISOString();
    await target.persist();
    engine.enqueuePut('settings', { ...target.state.settings, id: 'main' });
    return res;
  };
}

function parseHash() {
  const hash = window.location.hash.replace(/^#\/?/, '');
  const parts = hash.split('/').filter(Boolean);
  const view = parts[0] || 'dashboard';
  let params = parts.slice(1);
  if (certificateCollection(view, params)) {
    try { params = params.map(decodeURIComponent); } catch (err) { /* رابط تالف */ }
  }
  return { view: Object.prototype.hasOwnProperty.call(VIEWS, view) ? view : 'dashboard', params };
}

function go(hash) {
  if (window.location.hash === hash) {
    render();
  } else {
    window.location.hash = hash;
  }
}

function navCounts(data) {
  const alerts = data.__alerts || [];
  return {
    shipments: (data.shipments || []).filter((s) => !['تم الإغلاق', 'مفرج عنها'].includes(s.status)).length,
    inbounds: (data.inbounds || []).filter((i) => !i.__settled).length,
    alerts: alerts.filter((a) => a.severity === 'danger').length
  };
}

function renderNav() {
  const counts = navCounts(store.state);
  const desktop = document.getElementById('nav-desktop');
  const mobile = document.getElementById('nav-mobile');
  const activeId = current.view;

  desktop.innerHTML = NAV.map((item) => {
    const count = item.id === 'shipments' ? counts.shipments : 0;
    return `<a href="#/${item.id}" class="${item.id === activeId ? 'is-active' : ''}">
      ${icon(item.icon)}<span>${esc(item.label)}</span>
      ${count ? `<span class="count">${count}</span>` : ''}
    </a>`;
  }).join('');

  mobile.innerHTML = MOBILE_NAV.map((id) => {
    const item = NAV.find((n) => n.id === id);
    return `<a href="#/${id}" class="${id === activeId ? 'is-active' : ''}">
      ${icon(item.icon, 20)}<span>${esc(item.label.replace('شهادات ', ''))}</span>
      ${id === 'dashboard' && counts.alerts ? '<span class="dot"></span>' : ''}
    </a>`;
  }).join('') + `<a href="#/settings" data-more class="${['costs', 'hs', 'subsidy', 'query', 'reports', 'settings', 'boms'].includes(activeId) ? 'is-active' : ''}">
      ${icon('more', 20)}<span>المزيد</span></a>`;
}

function renderActions(view) {
  const actions = view.actions ? view.actions(current.params, store.state) : '';
  document.getElementById('appbar-actions').innerHTML = actions +
    `<button class="btn btn-soft btn-sm" type="button" data-action="scan-certificate">${icon('camera', 16)} مسح QR</button>`;
}

function renderShell() {
  const view = VIEWS[current.view];
  document.getElementById('page-title').textContent = typeof view.title === 'function'
    ? view.title(current.params, store.state)
    : view.title;
  document.getElementById('page-sub').textContent = typeof view.subtitle === 'function'
    ? view.subtitle(current.params, store.state)
    : (view.subtitle || '');
  renderActions(view);
  const org = store.state.settings.org || APP.defaultOrg || 'لم تُضبط بيانات الشركة';
  document.getElementById('brand-org').textContent = org;
  document.getElementById('storage-note').textContent = `${store.adapter.describe()} — نسخة ${APP.version}`;
  renderWorkYear();
  renderNav();
}

/** سنة العمل: بتضبط فلتر السنة الافتراضي في الشاشات والتقارير. */
export function workYear() {
  const value = String((store && store.state.settings && store.state.settings.workYear) || '').trim();
  if (value) return value;
  return String(new Date().getFullYear());
}

function renderWorkYear() {
  const select = document.getElementById('work-year');
  if (!select || !store) return;
  const years = new Set(yearOptions([
    ...(store.state.inbounds || []).map((row) => row.year),
    ...(store.state.outbounds || []).map((row) => row.year),
    ...(store.state.subsidyCerts || []).map((row) => row.certYear)
  ]));
  const current = String(store.state.settings.workYear || new Date().getFullYear());
  select.innerHTML = `<option value="">كل السنوات</option>${[...years].sort((a, b) => Number(b) - Number(a)).map((y) => `<option value="${y}" ${String(y) === current ? 'selected' : ''}>${y}</option>`).join('')}`;
  if (!select.dataset.bound) {
    select.dataset.bound = '1';
    select.addEventListener('change', async () => {
      await store.update('settings', { workYear: select.value });
      render();
    });
  }
}

function ctx() {
  return {
    store,
    sync,
    data: store.state,
    params: current.params,
    go,
    refresh: () => render(),
    setActions: () => renderActions(VIEWS[current.view])
  };
}

// سجلات موجودة على جهاز آخر: اترك المسار مفتوحًا حتى تنتهي المزامنة.
let missingCert = null;
function showMissingCertificate(host) {
  const hash = window.location.hash;
  const list = `#/${current.view}`;
  if (!missingCert || missingCert.hash !== hash) missingCert = { hash, started: false, pending: false };
  const lookup = missingCert;
  function trySync() {
    if (lookup.pending) return;
    lookup.started = lookup.pending = true;
    sync.waitForSync().then((status) => { lookup.error = status.error; }).catch(() => { lookup.error = true; }).finally(() => {
      lookup.pending = false;
      if (window.location.hash === hash) render();
    });
  }
  if (sync.configured && navigator.onLine && !lookup.started) trySync();
  const message = lookup.pending ? 'جارٍ البحث عن الشهادة في البيانات المتزامنة…' :
    !sync.configured ? 'الشهادة غير موجودة على هذا الجهاز. لو مسجلة على جهاز تاني، اربط المزامنة من الإعدادات.' :
    !navigator.onLine ? 'الشهادة غير موجودة على هذا الجهاز. اتصل بالإنترنت لمزامنة البيانات.' :
    lookup.error ? 'تعذرت المزامنة. حاول مرة أخرى أو راجع إعدادات المزامنة.' :
    'الشهادة غير موجودة على هذا الجهاز أو في البيانات المتزامنة.';
  host.innerHTML = `<div class="card"><div class="card-body">
    <p class="small" role="status">${esc(message)}</p>
    <div class="row" style="margin-top:12px">
      <a class="btn btn-ghost btn-sm" href="${list}">رجوع للقائمة</a>
      <a class="btn btn-ghost btn-sm" href="#/settings">إعدادات المزامنة</a>
      ${lookup.pending || !sync.configured ? '' : '<button class="btn btn-soft btn-sm" type="button" data-retry-cert>إعادة البحث</button>'}
    </div></div></div>`;
  host.querySelector('[data-retry-cert]')?.addEventListener('click', () => {
    if (navigator.onLine) trySync();
    render();
  });
}

let rendering = false;
function render() {
  if (rendering) return;
  rendering = true;
  try {
    const parsed = parseHash();
    current = parsed;
    renderShell();
    const view = VIEWS[current.view];
    const root = document.getElementById('view');
    root.innerHTML = '';
    // حاوية جديدة لكل عرض حتى لا تتراكم مستمعات الأحداث
    const host = document.createElement('div');
    host.className = 'view-inner';
    root.appendChild(host);
    const coll = certificateCollection(current.view, current.params);
    if (coll && !(store.state[coll] || []).some((record) => String(record.id) === current.params[0])) {
      showMissingCertificate(host);
    } else {
      missingCert = null;
      view.render(host, ctx());
    }
    window.scrollTo({ top: 0, behavior: 'instant' in window ? 'instant' : 'auto' });
  } catch (err) {
    console.error(err);
    document.getElementById('view').innerHTML = `<div class="card"><div class="card-body">
      <h2 style="color:#a9202d;margin-bottom:8px">حدث خطأ في عرض الصفحة</h2>
      <p class="small muted">${esc(err && err.message ? err.message : String(err))}</p>
      <button class="btn btn-ghost" onclick="location.hash='#/dashboard'">العودة للوحة المتابعة</button>
    </div></div>`;
  } finally {
    rendering = false;
  }
}

function bindShell() {
  const view = document.getElementById('view');
  view.addEventListener('click', (e) => {
    const link = e.target.closest('[data-href]');
    if (link && !e.target.closest('button, input, select')) {
      e.preventDefault();
      go(link.dataset.href);
    }
  });

  document.getElementById('appbar-actions').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    if (btn.dataset.action === 'scan-certificate') { scanCertificate(go); return; }
    const viewObj = VIEWS[current.view];
    if (viewObj && viewObj.onAction) viewObj.onAction(btn.dataset.action, btn, ctx());
  });

  const sidebar = document.querySelector('.sidebar');
  const scrim = document.getElementById('drawer-scrim');
  const closeDrawer = () => {
    sidebar.classList.remove('is-open');
    scrim.hidden = true;
  };
  document.addEventListener('click', (e) => {
    if (e.target.closest('[data-action="open-drawer"]')) {
      sidebar.classList.add('is-open');
      scrim.hidden = false;
      return;
    }
    if (e.target === scrim || (sidebar.classList.contains('is-open') && e.target.closest('.nav a'))) {
      closeDrawer();
    }
  });

  window.addEventListener('hashchange', render);
  window.addEventListener('online', () => { if (missingCert) render(); });
  window.addEventListener('offline', () => { if (missingCert) render(); });
}

function paintSyncStatus(status) {
  const host = document.getElementById('sync-status');
  if (!host) return;
  const last = status.lastSync ? new Date(status.lastSync).toLocaleString('ar-EG') : '—';
  const note = status.error || status.progress || '—';
  const dd = host.querySelectorAll('dd');
  if (dd.length >= 4) {
    dd[0].textContent = status.configured ? (status.syncing ? 'جارٍ المزامنة…' : 'مرتبطة') : 'غير مرتبطة';
    dd[1].textContent = last;
    dd[2].textContent = String(status.pending);
    dd[3].textContent = note;
  }
}

async function boot() {
  store = await openStore();
  sync = new GitHubSync({
    store,
    onStatus: (status) => paintSyncStatus(status),
    onApplied: () => render()
  });
  setRemoteDocFetcher((doc) => sync.fetchDocBlob(doc));
  requestPersistentStorage().catch(() => {});
  instrumentStore(store, sync);
  bindShell();
  render();
  if (needsSetup(store.state)) {
    openSetupWizard({ store, onDone: () => render() });
  }
  if (sync.configured) sync.startAuto();
  if (store.saveError) toast(store.saveError, 'err');
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    // نسخة جديدة من عامل الخدمة بتاخد الكنترول على طول، والصفحة بتتحدث مرة واحدة لوحدها.
    const hadController = Boolean(navigator.serviceWorker.controller);
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController || reloaded) return;
      reloaded = true;
      location.reload();
    });
    navigator.serviceWorker.register(`./sw.js?v=${encodeURIComponent(APP.version)}`).catch(() => {});
  }
}

boot();
