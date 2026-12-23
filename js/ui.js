/**
 * أدوات الواجهة المشتركة: نصوص آمنة، أيقونات، جداول، نماذج، تنبيهات، تصدير.
 */
import { bulkDeletePlan } from './bulk-delete.js';
import { fmtDate, fmtNum, parseNum } from './calc.js';
import { MAX_DOC_BYTES, TOTAL_DOC_BYTES, SYNC_DOC_BYTES, saveDocFile, deleteDocFile, resolveDocBlob, migrateLegacyDoc, docsStorageInfo, docsTotalBytes, requestPersistentStorage } from './docs-store.js';
export { MAX_DOC_BYTES, TOTAL_DOC_BYTES, SYNC_DOC_BYTES };

/* ------------------------------- نصوص آمنة ------------------------------- */

export function esc(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function dash(value) {
  const v = value === 0 ? '0' : value;
  if (v === null || v === undefined || v === '' || v === '-') return '<span class="muted">—</span>';
  return esc(v);
}

/* -------------------------------- التواريخ ------------------------------- */

const pad2 = (n) => String(n).padStart(2, '0');

/** تاريخ محفوظ (ISO أو نص قديم) ← صيغة العرض داخل الحقول dd/mm/yyyy. */
export function isoToDMY(value) {
  const s = String(value === null || value === undefined ? '' : value).trim();
  if (!s) return '';
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
  if (iso) return `${pad2(iso[3])}/${pad2(iso[2])}/${iso[1]}`;
  const dmy = /^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{2,4})$/.exec(s);
  if (dmy) return `${pad2(dmy[1])}/${pad2(dmy[2])}/${dmy[3].length === 2 ? `20${dmy[3]}` : dmy[3]}`;
  return s;
}

/** dd/mm/yyyy أو d/m/yy أو 01032026 أو ISO ← ISO، وفارغ لو التاريخ غير صحيح. */
export function dmyToISO(value) {
  const s = String(value === null || value === undefined ? '' : value).trim();
  if (!s) return '';
  let y = 0; let m = 0; let d = 0;
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  const dmy = /^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{2,4})$/.exec(s);
  const digits = /^(\d{2})(\d{2})(\d{2,4})$/.exec(s.replace(/\s+/g, ''));
  if (iso) { y = Number(iso[1]); m = Number(iso[2]); d = Number(iso[3]); }
  else if (dmy) { d = Number(dmy[1]); m = Number(dmy[2]); y = Number(dmy[3]); }
  else if (digits) { d = Number(digits[1]); m = Number(digits[2]); y = Number(digits[3]); }
  else return '';
  if (y < 100) y += 2000;
  if (!(y >= 1900 && y <= 2200) || !(m >= 1 && m <= 12) || !(d >= 1 && d <= 31)) return '';
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return '';
  return `${y}-${pad2(m)}-${pad2(d)}`;
}

/** أول حقل تاريخ فيه نص غير مفهوم — للتحقق قبل الحفظ. */
export function invalidDateField(fields) {
  return fields.find((f) => {
    if (f.type !== 'date') return false;
    const el = document.getElementById(`f_${f.name}`);
    if (!el) return false;
    const raw = String(el.value || '').trim();
    return raw !== '' && !dmyToISO(raw);
  }) || null;
}

/** خيارات قائمة السنة: سنوات البيانات المسجلة + السنوات القريبة من النهارده. */
export function yearOptions(years = [], { back = 7, forward = 1 } = {}) {
  const now = new Date().getFullYear();
  const set = new Set();
  for (let y = now + forward; y >= now - back; y -= 1) set.add(String(y));
  (years || []).forEach((y) => {
    const s = String(y === null || y === undefined ? '' : y).trim();
    if (/^\d{4}$/.test(s)) set.add(s);
  });
  return [...set].sort((a, b) => Number(b) - Number(a));
}

/* -------------------------------- أيقونات -------------------------------- */

const PATHS = {
  dashboard: '<rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="11" width="7" height="10" rx="1.5"/><rect x="3" y="15" width="7" height="6" rx="1.5"/>',
  box: '<path d="M3 7.5 12 3l9 4.5v9L12 21l-9-4.5z"/><path d="M3 7.5 12 12l9-4.5M12 12v9"/>',
  inbound: '<path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M4 19h16"/>',
  outbound: '<path d="M12 21V9"/><path d="m7 14 5-5 5 5"/><path d="M4 5h16"/>',
  bom: '<path d="M4 6h16M4 12h10M4 18h7"/><circle cx="18" cy="16" r="3"/>',
  wallet: '<rect x="3" y="6" width="18" height="13" rx="2.5"/><path d="M3 10h18"/><circle cx="16.5" cy="14.5" r="1.2"/>',
  tag: '<path d="M20.5 13.3 13 20.8a2 2 0 0 1-2.8 0L3.2 13.8a2 2 0 0 1-.6-1.4V5a2 2 0 0 1 2-2h7.4a2 2 0 0 1 1.4.6l7.1 7.1a2 2 0 0 1 0 2.6z"/><circle cx="7.8" cy="7.8" r="1.3"/>',
  chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  print: '<path d="M6 9V3h12v6"/><rect x="3" y="9" width="18" height="8" rx="2"/><path d="M6 17h12v4H6z"/>',
  download: '<path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M4 21h16"/>',
  upload: '<path d="M12 21V9"/><path d="m7 14 5-5 5 5"/><path d="M4 3h16"/>',
  edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
  trash: '<path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6M14 11v6"/>',
  close: '<path d="M18 6 6 18M6 6l12 12"/>',
  check: '<path d="m4 12 5 5L20 6"/>',
  alert: '<path d="M12 9v4M12 17h.01"/><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  link: '<path d="M10 13a5 5 0 0 0 7 0l2-2a5 5 0 0 0-7-7l-1 1"/><path d="M14 11a5 5 0 0 0-7 0l-2 2a5 5 0 0 0 7 7l1-1"/>',
  file: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>',
  money: '<path d="M12 2v20"/><path d="M17 6.5C17 4.6 14.8 3.5 12 3.5S7 4.6 7 6.5 9.2 9.5 12 9.5s5 1.1 5 3-2.2 3-5 3-5-1.1-5-3"/>',
  lock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
  qr: '<rect x="3" y="3" width="6" height="6"/><rect x="15" y="3" width="6" height="6"/><rect x="3" y="15" width="6" height="6"/><path d="M15 15h3v3h3v3h-6zM21 14v1"/>',
  camera: '<path d="M3 7h4l2-3h6l2 3h4v13H3z"/><circle cx="12" cy="13" r="3"/>',
  more: '<circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/>'
};

export function icon(name, size = 18) {
  const path = PATHS[name] || PATHS.box;
  return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
}

/* -------------------------------- تنبيهات -------------------------------- */

export function toast(message, kind = '') {
  const host = document.getElementById('toasts');
  if (!host) return;
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = message;
  host.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity .2s';
    setTimeout(() => el.remove(), 220);
  }, kind === 'err' ? 5200 : 3000);
}

/* -------------------------------- النوافذ -------------------------------- */

export function openModal({ title, body, footer = '', wide = false, onClose = null, enterSubmit = '[data-submit], [data-save]', dismissible = true }) {
  const root = document.getElementById('modal-root');
  const scrim = document.createElement('div');
  scrim.className = 'modal-scrim';
  scrim.innerHTML = `
    <div class="modal" role="dialog" aria-modal="true" ${wide ? 'style="width:min(880px,100%)"' : ''}>
      <div class="modal-head">
        <h3>${esc(title)}</h3>
        ${dismissible ? `<button class="icon-btn" data-close aria-label="إغلاق">${icon('close')}</button>` : ''}
      </div>
      <div class="modal-body">${body}</div>
      ${footer ? `<div class="modal-foot">${footer}</div>` : ''}
    </div>`;
  root.appendChild(scrim);
  bindDateInputs(scrim);
  bindEnterNavigation(scrim, enterSubmit);
  const close = () => {
    if (!scrim.isConnected) return;
    document.removeEventListener('keydown', onKey);
    scrim.remove();
    if (onClose) onClose();
  };
  scrim.addEventListener('click', (e) => {
    if (!dismissible) return;
    if (e.target === scrim || e.target.closest('[data-close]')) close();
  });
  const onKey = (e) => {
    if (!dismissible) return;
    if (e.key === 'Escape' && root.lastElementChild === scrim) close();
  };
  document.addEventListener('keydown', onKey);
  return { root: scrim, close, body: scrim.querySelector('.modal-body') };
}

export function confirmAction({ title = 'تأكيد', message = '', confirmLabel = 'تأكيد', danger = false }) {
  return new Promise((resolve) => {
    const m = openModal({
      title,
      body: `<p style="font-size:13.5px;line-height:1.7">${esc(message)}</p>`,
      footer: `<button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-yes>${esc(confirmLabel)}</button>
               <button class="btn btn-ghost" data-close>إلغاء</button>`
    });
    m.root.addEventListener('click', (e) => {
      if (e.target.closest('[data-yes]')) {
        resolve(true);
        m.close();
      } else if (e.target.closest('[data-close]')) {
        resolve(false);
        m.close();
      }
    });
  });
}

/* ------------------------------ التنقل بالمفاتيح ------------------------------ */

/** Enter ينقل للخانة اللي بعدها، وفي آخر خانة يحفظ. Shift+Enter في الملاحظات يكتب سطر جديد. */
export function bindEnterNavigation(root, submitSelector = '[data-submit], [data-save]') {
  const order = () => Array.from(root.querySelectorAll('input, select, textarea')).filter((el) => (
    !el.disabled && !el.readOnly && el.offsetParent !== null
    && !['hidden', 'checkbox', 'radio', 'file', 'button', 'submit', 'reset'].includes(el.type)
  ));
  root.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.isComposing || e.altKey) return;
    const el = e.target;
    if (!el || !el.matches || !el.matches('input, select, textarea')) return;
    if (el.tagName === 'TEXTAREA' && (e.shiftKey || e.ctrlKey || e.metaKey)) return;
    const list = order();
    const index = list.indexOf(el);
    if (index === -1) return;
    e.preventDefault();
    const next = list[index + 1];
    if (next) {
      next.focus();
      if (next.tagName === 'INPUT' && next.select) next.select();
      return;
    }
    const submit = root.querySelector(submitSelector);
    if (submit && !submit.disabled) submit.click();
  });
}

/** حقول التاريخ النصية: تقبل أرقام فقط أثناء الكتابة، وتتظبط على dd/mm/yyyy عند الخروج. */
export function bindDateInputs(root) {
  root.querySelectorAll('[data-date-input]').forEach((el) => {
    if (el.dataset.dateBound) return;
    el.dataset.dateBound = '1';
    el.addEventListener('input', () => {
      const clean = el.value.replace(/[^\d/.\-]/g, '');
      if (clean !== el.value) el.value = clean;
    });
    el.addEventListener('blur', () => {
      const iso = dmyToISO(el.value);
      if (iso) el.value = isoToDMY(iso);
    });
  });
}

/* -------------------------------- النماذج -------------------------------- */

function control(field, value) {
  const id = `f_${field.name}`;
  const common = `id="${id}" name="${field.name}" ${field.required ? 'required' : ''} ${field.disabled ? 'disabled' : ''}`;
  const v = value === null || value === undefined ? '' : value;
  if (field.type === 'select') {
    const opts = (field.options || []).map((opt) => {
      const isObj = typeof opt === 'object';
      const val = isObj ? opt.value : opt;
      const label = isObj ? opt.label : opt;
      return `<option value="${esc(val)}" ${String(val) === String(v) ? 'selected' : ''}>${esc(label)}</option>`;
    }).join('');
    const blank = field.allowBlank ? `<option value="" ${v === '' ? 'selected' : ''}>${esc(field.blankLabel || '—')}</option>` : '';
    return `<select class="input" ${common}>${blank}${opts}</select>`;
  }
  if (field.type === 'textarea') {
    return `<textarea ${common} rows="${field.rows || 3}" placeholder="${esc(field.placeholder || '')}">${esc(v)}</textarea>`;
  }
  if (field.type === 'combo') {
    const listId = `${id}-list`;
    return `<input class="input" type="text" ${common} value="${esc(v)}" list="${listId}" autocomplete="off" placeholder="${esc(field.placeholder || '')}">
      <datalist id="${listId}">${(field.options || []).map((opt) => `<option value="${esc(typeof opt === 'object' ? opt.value : opt)}"></option>`).join('')}</datalist>`;
  }
  if (field.type === 'date') {
    return `<input class="input" type="text" inputmode="numeric" autocomplete="off" maxlength="10" data-date-input ${common} value="${esc(isoToDMY(v))}" placeholder="dd/mm/yyyy">`;
  }
  if (field.type === 'checkbox') {
    return `<label class="check-row"><input type="checkbox" ${common} ${v ? 'checked' : ''}> ${esc(field.checkboxLabel || field.label)}</label>`;
  }
  if (field.type === 'custom' && typeof field.render === 'function') {
    return field.render(v, field);
  }
  if (isMoneyField(field)) {
    return `<input class="input num" type="text" inputmode="decimal" dir="ltr" autocomplete="off" ${common} data-money value="${esc(moneyText(v))}" ${field.readonly ? 'readonly' : ''} placeholder="${esc(field.placeholder || '')}">`;
  }
  // الأرقام بتتكتب في خانة نصية عشان النقطة العشرية ما تمسحش القيمة أثناء الكتابة.
  if (field.type === 'number') {
    return `<input class="input num" type="text" inputmode="decimal" dir="ltr" autocomplete="off" ${common} value="${esc(v)}" ${field.readonly ? 'readonly' : ''} placeholder="${esc(field.placeholder || '')}">`;
  }
  const type = field.type === 'tel' ? 'tel' : 'text';
  return `<input class="input" type="${type}" ${common} value="${esc(v)}" ${field.readonly ? 'readonly' : ''} placeholder="${esc(field.placeholder || '')}" ${field.inputmode ? `inputmode="${field.inputmode}"` : ''}>`;
}

/** حقول المبالغ: تظهر بفاصل آلاف وخانتين عشريتين. */
export function isMoneyField(field) {
  return field && field.type === 'number' && /ج\.م|بالعملة/.test(String(field.label || ''));
}

export function moneyText(v) {
  const raw = String(v === null || v === undefined ? '' : v).trim();
  if (raw === '') return '';
  const n = Number(raw.replace(/[^\d.\-]/g, ''));
  if (!Number.isFinite(n)) return raw;
  return n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function fieldsHTML(fields, values = {}) {
  return `<form class="form-grid" id="modal-form" novalidate>
    ${fields.map((f) => {
      if (f.type === 'note') {
        return `<div class="form-note" style="grid-column:1/-1">
          <div class="section-title" style="margin:6px 0 2px">${esc(f.label)}</div>
          ${f.help ? `<p class="small muted" style="margin:0">${esc(f.help)}</p>` : ''}
        </div>`;
      }
      if (f.type === 'checkbox') {
        return `<div class="field" style="grid-column:1/-1">${control(f, values[f.name])}</div>`;
      }
      const span = f.span === 'full' ? 'grid-column:1/-1' : f.span === 2 ? 'grid-column:1/-1' : '';
      return `<div class="field ${f.required ? 'req' : ''}" style="${span}">
        <label for="f_${f.name}">${esc(f.label)}</label>
        ${control(f, values[f.name])}
        ${f.help ? `<span class="help">${esc(f.help)}</span>` : ''}
      </div>`;
    }).join('')}
  </form>`;
}

export function readForm(fields) {
  const values = {};
  fields.forEach((f) => {
    const el = document.getElementById(`f_${f.name}`);
    if (!el) return;
    if (f.type === 'checkbox') values[f.name] = el.checked;
    else if (f.type === 'date') values[f.name] = dmyToISO(el.value);
    else if (f.type === 'number') values[f.name] = parseNum(el.value);
    else values[f.name] = el.value.trim();
  });
  return values;
}

/**
 * نافذة نموذج موحّدة.
 * onSubmit(values, helpers) — استخدم helpers.error(msg) لمنع الإغلاق.
 */
export function formModal({ title, fields, values = {}, submitLabel = 'حفظ', onSubmit, onReady = null, wide = true, note = '' }) {
  const m = openModal({
    title,
    wide,
    body: `${note ? `<div class="notice" style="margin-bottom:12px">${icon('alert')}<div>${esc(note)}</div></div>` : ''}
      <div id="form-error" class="notice warn" style="display:none;margin-bottom:12px"></div>
      ${fieldsHTML(fields, values)}`,
    footer: `<button class="btn btn-primary" data-submit>${esc(submitLabel)}</button>
             <button class="btn btn-ghost" data-close>إلغاء</button>`
  });

  const errorBox = m.root.querySelector('#form-error');
  const showError = (msg) => {
    errorBox.style.display = 'flex';
    errorBox.innerHTML = `${icon('alert')}<div>${esc(msg)}</div>`;
    errorBox.scrollIntoView({ block: 'nearest' });
  };

  const submit = async () => {
    const formEl = m.root.querySelector('#modal-form');
    const badDate = invalidDateField(fields);
    if (badDate) {
      showError(`التاريخ في «${badDate.label}» غير صحيح. اكتبه بصيغة يوم/شهر/سنة، مثال: 05/03/2026`);
      return;
    }
    const missing = fields.filter((f) => f.required).find((f) => {
      const el = document.getElementById(`f_${f.name}`);
      return el && !String(el.value || '').trim();
    });
    if (missing) {
      showError(`الحقل مطلوب: ${missing.label}`);
      return;
    }
    const result = readForm(fields);
    try {
      const keepOpen = await onSubmit(result, { error: showError, close: m.close, formEl });
      if (!keepOpen) m.close();
    } catch (err) {
      showError(err && err.message ? err.message : 'حدث خطأ غير متوقع');
    }
  };

  m.root.addEventListener('click', (e) => {
    if (e.target.closest('[data-submit]')) submit();
  });
  if (onReady) onReady(m);
  return m;
}

document.addEventListener('focusout', (event) => {
  const el = event.target;
  if (!el || !el.matches || !el.matches('input[data-money]')) return;
  el.value = moneyText(el.value);
});

/* -------------------------------- الجداول -------------------------------- */

export function dataTable({
  columns, rows, empty = 'لا توجد بيانات', rowKey = 'id', rowHref = null, footer = '',
  selectable = false, bulkCollection = '', bulkNoun = 'سجل', bulkLabel = 'حذف المحدد', bulkNote = ''
}) {
  if (!rows.length) {
    return `<div class="empty">
      <div class="empty-icon">${icon('box', 34)}</div>
      <h3>${esc(empty)}</h3>
      <p class="muted small">ابدأ بإضافة أول سجل من الزر أعلى الصفحة.</p>
    </div>`;
  }
  const head = [
    selectable ? '<th class="check"><input type="checkbox" data-check-all aria-label="تحديد الكل"></th>' : '',
    ...columns.map((c) => `<th class="${c.align === 'end' ? 'num' : ''}" ${c.width ? `style="width:${c.width}"` : ''}>${esc(c.label)}</th>`)
  ].join('');
  const body = rows.map((row, index) => {
    const tds = [
      selectable ? `<td class="check"><input type="checkbox" class="row-check" data-id="${esc(row[rowKey] || '')}" aria-label="تحديد الصف"></td>` : '',
      ...columns.map((c) => {
        const raw = c.render ? c.render(row, index) : dash(row[c.key]);
        const cls = [c.align === 'end' ? 'num' : '', c.className || ''].filter(Boolean).join(' ');
        return `<td class="${cls}">${raw}</td>`;
      })
    ].join('');
    const attrs = rowHref
      ? `class="is-clickable" data-href="${esc(rowHref(row))}"`
      : `data-index="${index}"`;
    return `<tr ${attrs} data-id="${esc(row[rowKey] || '')}">${tds}</tr>`;
  }).join('');
  const table = `<div class="table-wrap"><table class="data"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>${footer}`;
  if (!selectable) return table;
  return `<div class="bulk-wrap" data-bulk data-bulk-coll="${esc(bulkCollection)}" data-bulk-noun="${esc(bulkNoun)}" data-bulk-note="${esc(bulkNote)}">
    <div class="bulk-bar no-print">
      <button class="btn btn-soft btn-sm" type="button" data-bulk-all>تحديد الكل</button>
      <span class="small muted" data-bulk-info>لم يتم تحديد أي صف</span>
      <button class="btn btn-danger btn-sm" data-bulk-del disabled>${icon('trash', 16)} ${esc(bulkLabel)} (<span data-bulk-count>0</span>)</button>
    </div>
    ${table}
  </div>`;
}

/** اختيار كل نتائج الجدول بما فيها الصفحات الأخرى والحذف بعد المعاينة والنسخة الاحتياطية. */
export function bindBulk({ root, ctx, labels = null, canRemove = null, selection = null, scopeIds = null }) {
  root.querySelectorAll('[data-bulk]').forEach((wrap) => {
    if (wrap.dataset.bound) return;
    wrap.dataset.bound = '1';
    const coll = wrap.dataset.bulkColl;
    const noun = wrap.dataset.bulkNoun || 'سجل';
    const boxes = () => Array.from(wrap.querySelectorAll('tbody input.row-check'));
    const ids = [...new Set((scopeIds || boxes().map((b) => b.dataset.id)).map(String).filter(Boolean))];
    const allowed = new Set(ids);
    const chosen = selection || new Set();
    for (const id of chosen) if (!allowed.has(id)) chosen.delete(id);
    const selected = () => ids.filter((id) => chosen.has(id));
    const all = wrap.querySelector('[data-check-all]');
    const allBtn = wrap.querySelector('[data-bulk-all]');
    const btn = wrap.querySelector('[data-bulk-del]');
    const countEl = wrap.querySelector('[data-bulk-count]');
    const infoEl = wrap.querySelector('[data-bulk-info]');
    let printBtn;
    if (labels && labels.collection === coll && btn) {
      printBtn = document.createElement('button');
      printBtn.type = 'button'; printBtn.className = 'btn btn-soft btn-sm';
      printBtn.innerHTML = `${icon('qr', 16)} طباعة ملصقات المحدد`;
      printBtn.addEventListener('click', () => labels.preview(selected()));
      btn.before(printBtn);
    }
    const sync = () => {
      const n = selected().length;
      boxes().forEach((box) => { box.checked = chosen.has(box.dataset.id); });
      if (countEl) countEl.textContent = String(n);
      if (btn) btn.disabled = n === 0;
      if (printBtn) printBtn.disabled = n === 0;
      if (infoEl) infoEl.textContent = n ? `تم تحديد ${n} من ${ids.length}` : `لم يتم تحديد أي صف من ${ids.length}`;
      if (all) { all.checked = n > 0 && n === ids.length; all.indeterminate = n > 0 && n < ids.length; }
      if (allBtn) allBtn.textContent = n > 0 && n === ids.length ? 'إلغاء تحديد الكل' : 'تحديد الكل';
    };
    const chooseAll = (on) => { chosen.clear(); if (on) ids.forEach((id) => chosen.add(id)); sync(); };
    allBtn?.addEventListener('click', () => chooseAll(selected().length !== ids.length));
    wrap.addEventListener('change', (e) => {
      if (e.target === all) chooseAll(all.checked);
      if (e.target.matches('input.row-check')) {
        if (e.target.checked) chosen.add(e.target.dataset.id); else chosen.delete(e.target.dataset.id);
        sync();
      }
    });
    btn?.addEventListener('click', () => {
      const targets = selected();
      if (!targets.length) return;
      if (canRemove && targets.some((id) => !canRemove(coll,id))) {
        toast('المجموعة فيها شهادة مقفولة. فك القفل أو شيل تحديدها قبل الحذف.', 'err'); return;
      }
      const snapshot = ctx.store.snapshot();
      const plan = bulkDeletePlan(snapshot, coll, targets);
      if (plan.rows.length !== targets.length) { toast('السجلات اتغيرت. حدّدها من جديد.', 'err'); ctx.refresh(); return; }
      const note = wrap.dataset.bulkNote || '';
      const { root: modal, close } = openModal({
        title: `حذف ${targets.length} ${noun}`,
        body: `<p>سيتم حذف ${targets.length} ${esc(noun)} من الجدول، بما في ذلك المحدد في الصفحات الأخرى.</p>
          ${note ? `<p class="small muted bulk-confirm-line">${esc(note)}</p>` : ''}
          ${['inbounds','outbounds','boms'].includes(coll) ? `<div class="notice ${plan.affected.length ? 'warn' : ''} bulk-confirm-line" data-bulk-impact>${icon('alert',16)}<div>عدد شهادات الصادر اللي هتتأثر تسوياتها: <strong>${plan.affected.length}</strong>${plan.affected.length ? `<br>${esc(plan.affected.slice(0,6).join('، '))}${plan.affected.length > 6 ? '…' : ''}` : ''}</div></div>` : ''}
          <p class="small bulk-confirm-line">بالضغط على «تأكيد الحذف» يبدأ تنزيل نسخة احتياطية كاملة قبل حذف المحدد. تقدر تستعيدها من الإعدادات.</p>
          ${ctx.sync?.configured ? '<p class="small bulk-confirm-line">المزامنة مفعّلة، فالحذف هيتنقل للأجهزة المتصلة.</p>' : ''}
          <p class="small bulk-confirm-line" role="status" data-bulk-message></p>`,
        footer: `<button class="btn btn-danger" type="button" data-bulk-commit>تأكيد الحذف</button><button class="btn btn-ghost" type="button" data-close>إلغاء</button>`
      });
      const go = modal.querySelector('[data-bulk-commit]');
      const message = modal.querySelector('[data-bulk-message]');
      go.addEventListener('click', async () => {
        if (go.disabled) return;
        go.disabled = true;
        try {
          if (JSON.stringify(ctx.store.snapshot()) !== JSON.stringify(snapshot)) {
            message.textContent = 'البيانات اتغيرت بعد المعاينة. اقفل النافذة وراجع العدد وخد نسخة جديدة.';
            return;
          }
          const filename = `customs-before-delete-${new Date().toISOString().replace(/[:.]/g,'-')}.json`;
          downloadBlob(filename, new Blob([JSON.stringify(snapshot,null,2)], { type:'application/json' }));
          await ctx.store.commitBulkDelete(coll, targets, plan.next);
          chosen.clear(); close(); ctx.refresh(); toast(`تم حذف ${targets.length} ${noun}`, 'ok');
        } catch (err) { message.textContent = err.message || 'تعذر الحذف.'; go.disabled = false; }
      });
    });
    sync();
  });
}

/** يربط النقر على صفوف الجدول داخل عنصر معيّن. */
export function bindRowClicks(container, rows, onRow) {
  container.querySelectorAll('tbody tr[data-index]').forEach((tr) => {
    tr.addEventListener('click', (e) => {
      if (e.target.closest('button, a, input, select')) return;
      const row = rows[Number(tr.dataset.index)];
      if (row) onRow(row, e);
    });
  });
}

export function pill(text, kind = '') {
  return `<span class="pill ${kind}">${esc(text)}</span>`;
}

/* -------------------------------- المطبوعات ------------------------------- */

/** ترويسة موحّدة لكل المطبوعات: لوجو واسم الشركة وبيانات الاتصال والبيانات القانونية. */
export function letterhead(settings = {}, meta = []) {
  const s = settings || {};
  const contact = [s.address, s.phone, s.email, s.website]
    .map((v) => String(v || '').trim()).filter(Boolean).join(' — ');
  const legal = [
    s.crNo ? `س.ت: ${s.crNo}` : '',
    s.taxNo ? `ض.ر: ${s.taxNo}` : ''
  ].filter(Boolean).join(' — ');
  const lines = (Array.isArray(meta) ? meta : [meta]).map((v) => String(v || '').trim()).filter(Boolean);
  return `<header class="print-head">
    <div class="print-brand">
      ${s.logo ? `<img class="print-logo" src="${esc(s.logo)}" alt="">` : ''}
      <div>
        <h1>${esc(s.org || '')}</h1>
        ${s.dept ? `<p>${esc(s.dept)}</p>` : ''}
        ${contact ? `<p class="print-contact">${esc(contact)}</p>` : ''}
        ${legal ? `<p class="print-legal">${esc(legal)}</p>` : ''}
      </div>
    </div>
    ${lines.length ? `<div class="print-meta">${lines.map((line) => `<div>${esc(line)}</div>`).join('')}</div>` : ''}
  </header>`;
}

/** تذييل موحّد للمطبوعات. */
export function docFooter(settings = {}) {
  const s = settings || {};
  const contact = [s.phone, s.email, s.website]
    .map((v) => String(v || '').trim()).filter(Boolean).join(' — ');
  const left = [s.org, s.dept].map((v) => String(v || '').trim()).filter(Boolean).join(' — ');
  return `<footer class="print-foot">
    <span>${esc(left)}</span>
    <span>${esc(contact || s.address || '')}</span>
  </footer>`;
}

/** يقرأ صورة اللوجو ويصغّرها قبل الحفظ حتى لا تتضخم البيانات. */
export function readLogoFile(file, maxWidth = 420) {
  return new Promise((resolve, reject) => {
    if (!file) { reject(new Error('لم يتم اختيار ملف.')); return; }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('تعذر قراءة الملف.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('الملف ليس صورة صالحة.'));
      img.onload = () => {
        const scale = Math.min(1, maxWidth / (img.width || maxWidth));
        const w = Math.max(1, Math.round((img.width || maxWidth) * scale));
        const h = Math.max(1, Math.round((img.height || maxWidth) * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        canvas.getContext('2d').drawImage(img, 0, 0, w, h);
        const type = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
        resolve(canvas.toDataURL(type, 0.9));
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}

/* -------------------------------- التصدير -------------------------------- */

export function downloadBlob(filename, blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function exportCSV(filename, headers, rows) {
  const esc1 = (v) => `"${String(v === null || v === undefined ? '' : v).replace(/"/g, '""')}"`;
  const csv = [headers.map(esc1).join(','), ...rows.map((r) => r.map(esc1).join(','))].join('\r\n');
  downloadBlob(filename, new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' }));
}

/** تصدير Excel حقيقي عبر SheetJS المحمّل محليًا. sheets = [{name, rows:[[...]]}] */
export function exportXLSX(filename, sheets) {
  if (!window.XLSX) {
    toast('مكتبة Excel غير محمّلة', 'err');
    return;
  }
  const wb = window.XLSX.utils.book_new();
  sheets.forEach((sheet) => {
    const ws = window.XLSX.utils.aoa_to_sheet(sheet.rows);
    // خلايا المبالغ بتفضل أرقام حقيقية وبصيغة عرض #,##0.00
    const moneyCols = Array.isArray(sheet.moneyCols) ? sheet.moneyCols : [];
    const colFormats = sheet.colFormats || {};
    if (moneyCols.length || Object.keys(colFormats).length) {
      Object.keys(ws).forEach((key) => {
        if (key.charAt(0) === '!') return;
        const cell = ws[key];
        if (!cell || typeof cell.v !== 'number') return;
        const pos = window.XLSX.utils.decode_cell(key);
        if (Object.prototype.hasOwnProperty.call(colFormats, pos.c)) cell.z = colFormats[pos.c];
        else if (moneyCols.indexOf(pos.c) !== -1) cell.z = '#,##0.00';
      });
    }
    const widths = (sheet.rows[0] || []).map((_, i) => ({
      wch: Math.min(38, Math.max(10, ...sheet.rows.map((r) => String(r[i] === undefined ? '' : r[i]).length + 2)))
    }));
    ws['!cols'] = widths;
    if (Array.isArray(sheet.merges) && sheet.merges.length) ws['!merges'] = sheet.merges;
    window.XLSX.utils.book_append_sheet(wb, ws, sheet.name.slice(0, 31));
  });
  window.XLSX.writeFile(wb, filename);
}

/** ينزّل قالب Excel فارغًا بعناوين الأعمدة التي يتوقعها الاستيراد، مع صف مثال واضح. */
export function downloadTemplate(filename, columns, sample = {}) {
  const header = columns.slice();
  const samples = Array.isArray(sample) ? sample : [sample];
  const rows = [header, ...samples.map((smp) => header.map((c) => (smp[c] === undefined ? '' : smp[c])))];
  exportXLSX(filename, [{ name: 'Template', rows }]);
  toast(`تم تحميل القالب: ${filename}`, 'ok');
}

/** قراءة ملف Excel أو CSV إلى مصفوفة صفوف. */
export function readSheetFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('تعذر قراءة الملف'));
    reader.onload = () => {
      try {
        if (!window.XLSX) throw new Error('مكتبة Excel غير محمّلة');
        const data = new Uint8Array(reader.result);
        const wb = window.XLSX.read(data, { type: 'array' });
        const first = wb.SheetNames[0];
        const rows = window.XLSX.utils.sheet_to_json(wb.Sheets[first], { header: 1, raw: false, defval: '' });
        resolve(rows.filter((r) => r.some((c) => String(c).trim() !== '')));
      } catch (err) {
        reject(err);
      }
    };
    reader.readAsArrayBuffer(file);
  });
}

/** يقرأ أول ورقة في ملف Excel/CSV ككائنات مفتاحها عناوين الأعمدة. */
export function readWorkbook(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('تعذر قراءة الملف'));
    reader.onload = () => {
      try {
        if (!window.XLSX) throw new Error('مكتبة Excel غير محمّلة');
        const data = new Uint8Array(reader.result);
        const wb = window.XLSX.read(data, { type: 'array' });
        const sheets = wb.SheetNames.map((name) => {
          const rows = window.XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: false, defval: '' })
            .filter((r) => r.some((c) => String(c).trim() !== ''));
          return { name, rows };
        });
        resolve({ sheets });
      } catch (err) {
        reject(err);
      }
    };
    reader.readAsArrayBuffer(file);
  });
}

/** يقرأ الملف كله: بيختار الورقة اللي فيها بيانات أكتر، ويلاقي صف العناوين حتى لو مش أول صف. */
export async function readSheetObjectsDetailed(file) {
  const { sheets } = await readWorkbook(file);
  const withData = sheets.filter((s) => s.rows.length);
  if (!withData.length) return { objects: [], sheet: '', sheetCount: sheets.length, headerRow: 0 };
  const best = withData.reduce((a, b) => (b.rows.length > a.rows.length ? b : a), withData[0]);
  const headerIndex = best.rows.findIndex((r) => r.filter((c) => String(c).trim() !== '').length >= 2);
  if (headerIndex < 0) return { objects: [], sheet: best.name, sheetCount: sheets.length, headerRow: 0 };
  const headers = best.rows[headerIndex].map((h) => String(h || '').trim());
  const objects = best.rows.slice(headerIndex + 1).map((r) => {
    const obj = {};
    headers.forEach((h, i) => { if (h) obj[h] = r[i] === undefined ? '' : r[i]; });
    return obj;
  }).filter((o) => Object.values(o).some((v) => String(v).trim() !== ''));
  return { objects, sheet: best.name, sheetCount: sheets.length, headerRow: headerIndex + 1 };
}

export async function readSheetObjects(file) {
  const { objects } = await readSheetObjectsDetailed(file);
  return objects;
}

export function readJSONFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('تعذر قراءة الملف'));
    reader.onload = () => {
      try {
        resolve(JSON.parse(reader.result));
      } catch (err) {
        reject(new Error('ملف JSON غير صالح'));
      }
    };
    reader.readAsText(file);
  });
}

/* ------------------------------ مستندات السجل ----------------------------- */



/** يفتح مستندًا محفوظًا (ملف داخلي أو رابط خارجي). */
export async function openDoc(doc) {
  if (!doc) return;
  if (doc.kind === 'link') {
    if (/^https?:\/\//i.test(doc.url || '')) window.open(doc.url, '_blank', 'noopener,noreferrer');
    else toast(`المسار المسجل: ${doc.url || ''}`, '');
    return;
  }
  const blob = await resolveDocBlob(doc);
  if (!blob) {
    toast(doc.sha ? 'المستند مش على الجهاز — هيتنزّل لما تشغّل المزامنة' : 'تعذر فتح المستند', 'err');
    return;
  }
  const url = URL.createObjectURL(blob);
  const win = window.open(url, '_blank', 'noopener');
  if (!win) {
    const a = document.createElement('a');
    a.href = url;
    a.download = doc.name || 'document';
    a.click();
  }
  setTimeout(() => URL.revokeObjectURL(url), 120000);
}

/** تنزيل مستند واحد (ملف داخلي أو رابط خارجي). */
export async function downloadDoc(doc) {
  if (!doc) return;
  if (doc.kind === 'link') {
    openDoc(doc);
    return;
  }
  const blob = await resolveDocBlob(doc);
  if (!blob) {
    toast(doc.sha ? 'المستند مش على الجهاز — هيتنزّل لما تشغّل المزامنة' : 'تعذر تنزيل المستند', 'err');
    return;
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = doc.name || 'مستند';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 120000);
}

/** طباعة مستند واحد. */
export async function printDoc(doc) {
  await printDocs([doc], doc && doc.name ? doc.name : 'مستند');
}

/** طباعة مجموعة مستندات مرة واحدة. */
export async function printDocs(docs, title = 'مستندات') {
  const items = (docs || []).filter((d) => d && (d.kind === 'link' || d.id || d.dataUrl || d.sha));
  const links = items.filter((d) => d.kind === 'link' && d.url);
  const files = items.filter((d) => d.kind !== 'link');
  if (!items.length) {
    toast('مفيش مستندات للطباعة', 'err');
    return;
  }
  const win = window.open('', '_blank');
  if (!win) {
    toast('المتصفح منع فتح نافذة الطباعة — اسمح بالنوافذ المنبثقة', 'err');
    return;
  }
  win.document.write('<!doctype html><html dir="rtl" lang="ar"><head><meta charset="utf-8"><title>طباعة</title></head><body><p style="font-family:system-ui;padding:12px">جاري تجهيز المستندات…</p></body></html>');
  win.document.close();
  const parts = [];
  for (const doc of files) {
    const blob = await resolveDocBlob(doc);
    if (!blob) {
      parts.push(`<section><p class="cap">تعذر تجهيز: ${esc(doc.name || 'مستند')} (مش على الجهاز)</p></section>`);
      continue;
    }
    const url = URL.createObjectURL(blob);
    const isPdf = /pdf/i.test(doc.mime || blob.type || '') || /\.pdf$/i.test(doc.name || '');
    const body = isPdf ? `<iframe src="${url}"></iframe>` : `<img src="${url}" alt="">`;
    parts.push(`<section>${body}<div class="cap">${esc(doc.name || 'مستند')}</div></section>`);
  }
  if (links.length) {
    parts.push(`<section><h3>روابط مستندات</h3><ul>${links.map((d) => `<li>${esc(d.name || d.url)} — ${esc(d.url)}</li>`).join('')}</ul></section>`);
  }
  const target = win.document;
  target.open();
  target.write(`<!doctype html><html dir="rtl" lang="ar"><head><meta charset="utf-8"><title>${esc(title)}</title>
    <style>
      body { font-family: system-ui, sans-serif; margin: 0; padding: 12px; }
      section { page-break-after: always; margin: 0 0 14px; }
      section:last-child { page-break-after: auto; }
      img { max-width: 100%; display: block; margin: 0 auto; }
      iframe { width: 100%; height: 92vh; border: 0; }
      .cap { font-size: 12px; color: #555; margin-top: 6px; text-align: center; }
      h3 { font-size: 14px; }
      ul { font-size: 12px; }
    </style></head><body>${parts.join('')}</body></html>`);
  target.close();
  setTimeout(() => { try { win.focus(); win.print(); } catch (err) { /* المستخدم يقدر يطبع من النافذة */ } }, 1200);
}

/** تنزيل مجموعة مستندات مرة واحدة (ملف ورا ملف). */
export async function downloadDocs(docs, prefix = '') {
  const files = (docs || []).filter((d) => d && d.kind !== 'link');
  if (!files.length) {
    toast('مفيش ملفات محفوظة جوه السجل — الروابط بتتفتح من نفسها', 'err');
    return;
  }
  files.forEach((doc, index) => {
    const renamed = { ...doc, name: prefix ? `${prefix}-${doc.name || 'مستند'}` : (doc.name || 'مستند') };
    setTimeout(() => { downloadDoc(renamed); }, index * 700);
  });
}

export function docsBadges(docs) {
  if (!Array.isArray(docs) || !docs.length) return '<span class="muted small">لا يوجد</span>';
  return docs.map((d, i) => `<button class="pill info" data-open-doc="${i}" style="border:0;cursor:pointer;margin:2px">${d.kind === 'link' ? '🔗' : '📄'} ${esc(d.name || 'مستند')}</button>`).join(' ');
}

/**
 * إدارة مستندات سجل: عرض، فتح، حذف، وإضافة ملف صغير أو رابط.
 * onSave(newDocs) تُنفّذ الحفظ.
 */
/** يضغط صور الموبايل الكبيرة لحد ما تدخل في حد التخزين. يرجّع { blob, name, mime }. */
export function compressImageFile(file, maxBytes = MAX_DOC_BYTES) {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onerror = () => resolve(null);
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => resolve(null);
      img.onload = () => {
        const sizes = [2600, 2200, 1800, 1500, 1200, 1000, 800];
        const qualities = [0.9, 0.8, 0.7, 0.6, 0.5];
        const baseName = String(file.name || 'صورة').replace(/\.[^.]+$/, '') + '.jpg';
        const tryAt = (sizeIndex, qualityIndex) => {
          if (sizeIndex >= sizes.length) { resolve(null); return; }
          const maxSide = sizes[sizeIndex];
          const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(img.width * scale));
          canvas.height = Math.max(1, Math.round(img.height * scale));
          const ctx = canvas.getContext('2d');
          if (!ctx) { resolve(null); return; }
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          canvas.toBlob((blob) => {
            if (!blob) { resolve(null); return; }
            if (blob.size <= maxBytes) { resolve({ blob, name: baseName, mime: 'image/jpeg' }); return; }
            if (qualityIndex + 1 < qualities.length) tryAt(sizeIndex, qualityIndex + 1);
            else tryAt(sizeIndex + 1, 0);
          }, 'image/jpeg', qualities[qualityIndex]);
        };
        tryAt(0, 0);
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}

export function openDocsManager({ title = 'مستندات السجل', docs = [], onSave }) {
  let list = Array.isArray(docs) ? docs.map((d) => ({ ...d })) : [];
  const modal = openModal({
    title,
    enterSubmit: '#doc-add-link',
    body: `
      <div class="notice" style="margin-bottom:12px">${icon('alert')}
        <div>الملفات بتتحفظ جوه التطبيق على الجهاز: حتى 100 ميجابايت للملف، وحتى 1 جيجابايت إجمالي للمستندات. صور الموبايل الكبيرة بتتصغّر أوتوماتيك قبل الحفظ.</div>
        <div class="small muted" id="doc-space" style="margin-top:4px"></div>
      </div>
      <div id="doc-all" class="row" style="display:none;gap:8px;margin-bottom:10px">
        <button class="btn btn-soft btn-sm" id="doc-dl-all" type="button">${icon('download', 16)} تنزيل الكل</button>
        <button class="btn btn-soft btn-sm" id="doc-print-all" type="button">${icon('file', 16)} طباعة الكل</button>
      </div>
      <div id="docs-list"></div>
      <div class="divider"></div>
      <div class="form-grid">
        <div class="field"><label>إضافة رابط مستند</label>
          <input id="doc-link-name" placeholder="اسم المستند">
        </div>
        <div class="field"><label>الرابط</label>
          <input id="doc-link-url" placeholder="https://drive.google.com/...">
        </div>
      </div>
      <div class="row" style="margin-top:10px">
        <button class="btn btn-ghost btn-sm" id="doc-add-link" type="button">${icon('link', 16)} إضافة الرابط</button>
        <label class="btn btn-ghost btn-sm" for="doc-file">${icon('upload', 16)} إضافة ملفات</label>
        <input id="doc-file" type="file" multiple hidden>
        <label class="btn btn-soft btn-sm" for="doc-camera">📷 تصوير بالكاميرا</label>
        <input id="doc-camera" type="file" accept="image/*" capture="environment" hidden>
        <span class="small muted" id="doc-cam-note"></span>
      </div>
      <div id="doc-error" class="notice warn" style="display:none;margin-top:10px"></div>`,
    footer: `<button class="btn btn-primary" data-save>حفظ المستندات</button>
             <button class="btn btn-ghost" data-close>إلغاء</button>`
  });

  const listHost = modal.root.querySelector('#docs-list');
  const errorBox = modal.root.querySelector('#doc-error');
  const showError = (msg) => {
    errorBox.style.display = 'flex';
    errorBox.innerHTML = `${icon('alert')}<div>${esc(msg)}</div>`;
  };

  const refreshSpace = async () => {
    const box = modal.root.querySelector('#doc-space');
    if (!box) return;
    const total = await docsTotalBytes();
    const fmtMb = (bytes) => `${(bytes / (1024 * 1024)).toFixed(1)} ميجا`;
    const pct = Math.round((total / TOTAL_DOC_BYTES) * 100);
    const warn = pct >= 95 ? ' — المساحة شبه خلصت، امسح مستندات قديمة' : pct >= 80 ? ' — قربت من الحد' : '';
    box.textContent = `المستندات على الجهاز: ${fmtMb(total)} من ${fmtMb(TOTAL_DOC_BYTES)} (${pct}%)${warn}`;
    box.style.color = pct >= 95 ? '#b91c1c' : pct >= 80 ? '#b45309' : '';
  };

  const ensureRoom = async (bytes) => {
    const total = await docsTotalBytes();
    const fmtMb = (value) => `${(value / (1024 * 1024)).toFixed(1)} ميجا`;
    if (total + bytes > TOTAL_DOC_BYTES) {
      showError(`مساحة المستندات في التطبيق امتلت: مستخدم ${fmtMb(total)} من ${fmtMb(TOTAL_DOC_BYTES)}. امسح مستندات مش محتاجها من الشهادات القديمة.`);
      return false;
    }
    const info = await docsStorageInfo();
    if (info && info.quota && info.usage !== undefined && info.quota - info.usage < bytes) {
      showError(`مساحة الجهاز مش كافية: المتاح للمتصفح ${fmtMb(Math.max(0, info.quota - info.usage))} والملف ${fmtMb(bytes)}. فضّي مساحة على الموبايل الأول.`);
      return false;
    }
    return true;
  };

  const paint = () => {
    listHost.innerHTML = list.length
      ? `<div class="stack">${list.map((d, i) => `
          <div class="row between" style="border-bottom:1px dashed var(--line-soft);padding:6px 0">
            <span>${d.kind === 'link' ? '🔗' : '📄'} ${esc(d.name || 'مستند')}
              ${d.kind === 'file' && (d.size || d.dataUrl) ? `<span class="small muted">(${d.size ? `${(d.size / (1024 * 1024)).toFixed(2)} ميجا` : `${Math.round((d.dataUrl.length * 0.75) / 1024)} ك.ب`})</span>` : ''}
              ${d.kind === 'file' && d.size > SYNC_DOC_BYTES ? '<span class="small muted">— محلي فقط (أكبر من حد المزامنة)</span>' : ''}
            </span>
            <span class="row" style="gap:6px">
              <button class="btn btn-ghost btn-sm" data-open="${i}">فتح</button>
              <button class="btn btn-ghost btn-sm" data-dl="${i}">تنزيل</button>
              <button class="btn btn-ghost btn-sm" data-print="${i}">طباعة</button>
              <button class="btn btn-danger btn-sm" data-remove="${i}">حذف</button>
            </span>
          </div>`).join('')}</div>`
      : `<p class="small muted">لا توجد مستندات على هذا السجل بعد.</p>`;
    listHost.querySelectorAll('[data-open]').forEach((b) => b.addEventListener('click', () => openDoc(list[Number(b.dataset.open)])));
    listHost.querySelectorAll('[data-dl]').forEach((b) => b.addEventListener('click', () => downloadDoc(list[Number(b.dataset.dl)])));
    listHost.querySelectorAll('[data-print]').forEach((b) => b.addEventListener('click', () => printDoc(list[Number(b.dataset.print)])));
    const allBox = modal.root.querySelector('#doc-all');
    if (allBox) allBox.style.display = list.length ? 'flex' : 'none';
    refreshSpace();
    listHost.querySelectorAll('[data-remove]').forEach((b) => b.addEventListener('click', async () => {
      const [removed] = list.splice(Number(b.dataset.remove), 1);
      if (removed && removed.id) await deleteDocFile(removed.id);
      paint();
    }));
  };

  modal.root.querySelector('#doc-dl-all').addEventListener('click', () => downloadDocs(list));
  modal.root.querySelector('#doc-print-all').addEventListener('click', () => printDocs(list, title));
  let shotCount = 0;
  modal.root.querySelector('#doc-camera').addEventListener('change', async (e) => {
    const file = (e.target.files || [])[0];
    e.target.value = '';
    if (!file) return;
    const note = modal.root.querySelector('#doc-cam-note');
    if (note) note.textContent = 'جاري تجهيز الصورة…';
    let blob = file;
    let mime = file.type || 'image/jpeg';
    if (file.size > MAX_DOC_BYTES || /^image\//i.test(mime)) {
      const shrunk = await compressImageFile(file, MAX_DOC_BYTES);
      if (shrunk) { blob = shrunk.blob; mime = shrunk.mime; }
    }
    if (blob.size > MAX_DOC_BYTES) {
      showError('الصورة أكبر من 100 ميجا حتى بعد الضغط — جرّب تصورها تاني.');
      if (note) note.textContent = '';
      return;
    }
    if (!(await ensureRoom(blob.size))) {
      if (note) note.textContent = '';
      return;
    }
    shotCount += 1;
    const stamp = new Date().toLocaleString('ar-EG', { hour: '2-digit', minute: '2-digit' });
    try {
      const meta = await saveDocFile({ name: `صورة ${shotCount} — ${stamp}.jpg`, mime, blob });
      list.push({ ...meta, kind: 'file' });
      errorBox.style.display = 'none';
      paint();
      if (note) note.textContent = `اتضافت صورة ${shotCount}. اضغط «تصوير بالكاميرا» تاني لو فيه صفحة كمان.`;
    } catch (err) {
      showError('تعذر حفظ الصورة: ' + (err.message || ''));
    }
  });

  modal.root.querySelector('#doc-add-link').addEventListener('click', () => {
    const name = modal.root.querySelector('#doc-link-name').value.trim();
    const url = modal.root.querySelector('#doc-link-url').value.trim();
    if (!url) return showError('أدخل الرابط أولًا.');
    list.push({ name: name || url.slice(0, 40), kind: 'link', url });
    modal.root.querySelector('#doc-link-name').value = '';
    modal.root.querySelector('#doc-link-url').value = '';
    errorBox.style.display = 'none';
    paint();
  });

  modal.root.querySelector('#doc-file').addEventListener('change', async (e) => {
    const files = Array.from((e.target.files || []));
    if (!files.length) return;
    const rejected = [];
    for (const file of files) {
      let blob = file;
      let name = file.name;
      let mime = file.type || 'application/octet-stream';
      if (file.size > MAX_DOC_BYTES && /^image\//i.test(file.type || '')) {
        const shrunk = await compressImageFile(file, MAX_DOC_BYTES);
        if (shrunk && shrunk.blob) { blob = shrunk.blob; name = shrunk.name; mime = shrunk.mime; }
      }
      if (blob.size > MAX_DOC_BYTES) { rejected.push(file.name); continue; }
      if (!(await ensureRoom(blob.size))) continue;
      try {
        const meta = await saveDocFile({ name, mime, blob });
        list.push({ ...meta, kind: 'file' });
      } catch (err) {
        showError('تعذر حفظ الملف على الجهاز: ' + (err.message || ''));
      }
    }
    if (rejected.length) {
      showError(`الملفات دي أكبر من الحد (100 ميجا للملف) فمش اتضافت: ${rejected.join('، ')}. قسّمها على أكتر من ملف أو اضغطها.`);
    } else {
      errorBox.style.display = 'none';
    }
    paint();
    e.target.value = '';
  });

  modal.root.querySelector('[data-save]').addEventListener('click', async () => {
    try {
      await onSave(list);
      modal.close();
    } catch (err) { showError(err.message || 'تعذر حفظ المستندات.'); }
  });

  paint();
  // نقل أي مستند قديم محفوظ جوه السجل (dataUrl) إلى IndexedDB
  (async () => {
    let moved = false;
    for (let i = 0; i < list.length; i += 1) {
      if (list[i] && list[i].dataUrl) {
        const migrated = await migrateLegacyDoc(list[i]);
        if (migrated && migrated.id) { list[i] = { ...migrated, kind: 'file' }; moved = true; }
      }
    }
    if (moved) paint();
  })();
  return modal;
}

/* ------------------------------ استيراد Excel ----------------------------- */

/**
 * نافذة استيراد موحّدة.
 * mapRow(obj) ترجع سجلًا أو null. onImport(records) تنفّذ الحفظ.
 */
export function importModal({ title, help, mapRow, plan = null, onImport, template = null }) {
  const modal = openModal({
    title,
    body: `
      <div class="notice" style="margin-bottom:12px">${icon('alert')}<div>${esc(help)}</div></div>
      ${template ? `<div class="row between" style="margin-bottom:10px">
        <span class="small muted">نزّل القالب، املأه، ثم ارفعه هنا.</span>
        <button class="btn btn-ghost btn-sm" type="button" data-template>${icon('download', 16)} قالب Excel</button>
      </div>` : ''}
      <div class="field"><label>ملف Excel أو CSV</label><input id="imp-file" type="file" accept=".xlsx,.xls,.csv"></div>
      <div id="imp-preview" style="margin-top:12px" class="small muted">لم يتم اختيار ملف بعد.</div>`,
    footer: `<button class="btn btn-primary" data-run disabled>استيراد</button>
             <button class="btn btn-ghost" data-close>إلغاء</button>`
  });

  let records = [];
  const runBtn = modal.root.querySelector('[data-run]');
  const preview = modal.root.querySelector('#imp-preview');

  const tplBtn = modal.root.querySelector('[data-template]');
  if (tplBtn && template) {
    tplBtn.addEventListener('click', () => downloadTemplate(template.filename, template.columns, template.sample));
  }

  const bindDrop = (host, droppedRows) => {
    const dropBtn = host.querySelector('[data-drop]');
    if (!dropBtn || !droppedRows.length) return;
    dropBtn.addEventListener('click', () => {
      const keys = [...new Set(droppedRows.flatMap((d) => Object.keys(d.row || {})))];
      const cellOf = (row, key) => {
        const value = (row || {})[key];
        return value === undefined ? '' : value;
      };
      const body = droppedRows.map((item) => [item.rowNo || '', item.reason, ...keys.map((key) => cellOf(item.row, key))]);
      const rows = [['رقم الصف', 'سبب التخطي', ...keys], ...body];
      const wb = window.XLSX.utils.book_new();
      window.XLSX.utils.book_append_sheet(wb, window.XLSX.utils.aoa_to_sheet(rows), 'صفوف اتخطت');
      window.XLSX.writeFile(wb, 'صفوف_اتخطت.xlsx');
    });
  };

  modal.root.querySelector('#imp-file').addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    preview.textContent = 'جارٍ القراءة…';
    try {
      const read = await readSheetObjectsDetailed(file);
      const objects = read.objects;
      let dropped = [];
      if (plan) {
        const built = plan(objects);
        records = built.records;
        dropped = built.dropped || [];
      } else {
        records = objects.map(mapRow).filter(Boolean);
        dropped = objects.filter((o) => !mapRow(o)).map((o) => ({ row: o, reason: 'صف غير مفهوم' }));
      }
      if (!records.length) {
        preview.innerHTML = dropped.length
          ? `<div style="color:#a9202d;white-space:pre-line">مفيش صفوف جديدة تتضاف. اتخطى ${dropped.length} صف:
              ${dropped.slice(0, 6).map((d) => `• صف ${d.rowNo || ''}: ${esc(d.reason)}`).join('\n')}
              ${dropped.length > 6 ? `\n… و${dropped.length - 6} صف كمان.` : ''}</div>
              <button class="btn btn-ghost btn-sm" type="button" data-drop>تنزيل الصفوف اللي اتخطت</button>`
          : `<div style="color:#a9202d;white-space:pre-line">لم أتعرف على أي صف صالح في الملف. تأكد أن فيه صف عناوين (زي رقم الافراج والكمية).</div>`;
        runBtn.disabled = true;
        bindDrop(preview, dropped);
        return;
      }
      const headers = Object.keys(objects[0] || {}).slice(0, 8).join(' | ');
      const droppedNote = dropped.length
        ? `<div style="margin-top:8px;color:#a9202d">اتخطى ${dropped.length} صف. أول ${Math.min(5, dropped.length)}:
            <ul style="margin:4px 0 0 18px;padding:0">${dropped.slice(0, 5).map((d) => `<li>صف ${d.rowNo ? d.rowNo : ''}: ${esc(d.reason)}</li>`).join('')}</ul>
            <button class="btn btn-ghost btn-sm" type="button" data-drop>تنزيل الصفوف اللي اتخطت</button>
          </div>`
        : '';
      preview.innerHTML = `قرأت <b>${objects.length}</b> صف من ورقة «${esc(read.sheet)}»${read.sheetCount > 1 ? ` (الملف فيه ${read.sheetCount} ورقة، ودي اللي فيها بيانات أكتر)` : ''}.
        هيتعمل <b>${records.length}</b> شهادة/سجل.
        <div class="muted" style="margin-top:6px">الأعمدة: ${esc(headers)}</div>${droppedNote}`;
      bindDrop(preview, dropped);
      runBtn.disabled = false;
    } catch (err) {
      preview.innerHTML = `<div style="color:#a9202d;white-space:pre-line">${esc(err.message || 'تعذر قراءة الملف')}</div>`;
      runBtn.disabled = true;
    }
  });

  runBtn.addEventListener('click', async () => {
    if (!records.length) return;
    runBtn.disabled = true;
    try {
      await onImport(records);
      modal.close();
    } catch (err) {
      preview.innerHTML = `<div style="color:#a9202d;white-space:pre-line">${esc(err.message || 'تعذر الاستيراد')}</div>`;
      runBtn.disabled = false;
    }
  });
}

/* -------------------------------- الطباعة -------------------------------- */

export function printHTML(html, title = '') {
  const holder = document.createElement('div');
  holder.className = 'print-root';
  holder.innerHTML = html;
  document.body.appendChild(holder);
  document.body.classList.add('is-printing');
  const prevTitle = document.title;
  if (title) document.title = title;
  const cleanup = () => {
    if (!holder.isConnected) return;
    document.body.classList.remove('is-printing');
    holder.remove();
    document.title = prevTitle;
    window.removeEventListener('afterprint', cleanup);
  };
  window.addEventListener('afterprint', cleanup);
  setTimeout(() => {
    window.print();
    setTimeout(cleanup, 1200);
  }, 60);
}

/* ------------------------------- أدوات عامة ------------------------------ */

export function debounce(fn, wait = 220) {
  let t = 0;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), wait);
  };
}

export function searchMatch(haystack, needle) {
  const norm = (s) => String(s || '').toLowerCase().replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه');
  return norm(haystack).includes(norm(needle));
}

export function sum(rows, fn) {
  return rows.reduce((acc, row) => acc + (Number(fn(row)) || 0), 0);
}

export { fmtDate, fmtNum, parseNum };

/* ------------------- حفظ التركيز أثناء إعادة رسم الواجهة ------------------- */
/* بعض الشاشات بتعيد رسم نفسها بعد الكتابة (بحث، إجماليات). لو الخانة اللي المستخدم
   بيكتب فيها اتعاد بناؤها، الفوكس بيروح للحرف التاني. هنا بنرجّع الفوكس والكاريتر. */
let focusMemo = null;

function restoreFocusIfLost() {
  const memo = focusMemo;
  if (!memo) return;
  if (memo.node && memo.node.isConnected) return;
  const el = document.getElementById(memo.id);
  if (!el) { focusMemo = null; return; }
  const active = document.activeElement;
  if (active && active !== document.body && active !== el) return;
  el.focus();
  if (typeof memo.start === 'number' && typeof el.setSelectionRange === 'function') {
    try { el.setSelectionRange(memo.start, memo.end); } catch (err) { /* أنواع مش بتدعم التحديد */ }
  }
  focusMemo = { ...memo, node: el };
}

document.addEventListener('input', (event) => {
  const el = event.target;
  if (!el || !el.id || !el.matches || !el.matches('input,select,textarea')) return;
  let start = null;
  let end = null;
  try { start = el.selectionStart; end = el.selectionEnd; } catch (err) { /* select */ }
  focusMemo = { id: el.id, node: el, start, end };
  requestAnimationFrame(restoreFocusIfLost);
  setTimeout(restoreFocusIfLost, 320);
}, true);

document.addEventListener('focusin', (event) => {
  if (focusMemo && event.target && event.target.id !== focusMemo.id) focusMemo = null;
}, true);

/** يشغّل دالة إعادة رسم مع الحفاظ على الفوكس والكاريتر في الخانة اللي المستخدم بيكتب فيها. */
export function withFocusKept(fn) {
  return (...args) => {
    const active = document.activeElement;
    const id = active && active.id;
    let start = null;
    let end = null;
    try { start = active.selectionStart; end = active.selectionEnd; } catch (err) { /* مش input */ }
    const result = fn(...args);
    if (id) {
      const el = document.getElementById(id);
      if (el && el !== document.activeElement) {
        el.focus();
        if (typeof start === 'number' && typeof el.setSelectionRange === 'function') {
          try { el.setSelectionRange(start, end); } catch (err) { /* أنواع مش بتدعم التحديد */ }
        }
      }
    }
    return result;
  };
}
