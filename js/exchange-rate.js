/** سعر مرجعي عند إدخال شهادة جمركية؛ لا يكتب إلى الشهادة إلا عند حفظ النموذج. */
import { SUBSIDY_CURRENCIES } from './schema.js';

const CACHE_KEY = 'customs_fx_egp_v1';
const PROVIDER = 'Frankfurter';
const MAX_AGE = 30 * 60 * 1000;
const BASE = 'https://api.frankfurter.dev/v2/rate';
let cache = {};
try {
  const raw = JSON.parse(localStorage.getItem(CACHE_KEY));
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) cache = raw;
} catch (err) { /* التخزين غير متاح */ }
const requests = new Map();

function cachedRate(currency) {
  const entry = cache[currency];
  return entry && /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(entry.date) && Number.isFinite(entry.rate) && entry.rate > 0 ? entry : null;
}

async function referenceRate(currency) {
  if (!SUBSIDY_CURRENCIES.includes(currency)) throw new Error('عملة غير مدعومة');
  const saved = cachedRate(currency);
  if (!navigator.onLine || (saved && Date.now() - saved.checkedAt < MAX_AGE)) {
    if (saved) return { ...saved, cached: true };
    throw new Error('السعر غير متاح');
  }
  if (!requests.has(currency)) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5500);
    const task = (async () => {
      try {
        const response = await fetch(`${BASE}/${currency}/EGP`, { credentials: 'omit', signal: controller.signal });
        if (!response.ok) throw new Error('تعذر جلب السعر');
        const { base, quote, rate, date } = await response.json();
        if (base !== currency || quote !== 'EGP' || !Number.isFinite(rate) || rate <= 0 || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
          throw new Error('رد غير صالح');
        }
        const entry = { rate, date, checkedAt: Date.now(), source: PROVIDER };
        cache[currency] = entry;
        try { localStorage.setItem(CACHE_KEY, JSON.stringify(cache)); } catch (err) { /* يعمل في الذاكرة */ }
        return entry;
      } catch (err) {
        if (saved) return { ...saved, cached: true };
        throw err;
      } finally {
        clearTimeout(timeout);
        requests.delete(currency);
      }
    })();
    requests.set(currency, task);
  }
  return requests.get(currency);
}

export function bindCertificateRate(root, record) {
  const field = root.querySelector('#f_exchangeRate');
  const currency = root.querySelector('#f_currency');
  // شهادات الوارد مالهاش حقل عملة في الرأس (العملة على البنود) — نستخدم عملة السجل.
  const currencyValue = () => (currency ? currency.value : String(record.currency || 'USD'));
  const info = document.createElement('div');
  info.className = 'help';
  info.setAttribute('role', 'status');
  info.id = 'cert-fx-info';
  field.setAttribute('aria-describedby', info.id);
  field.after(info);
  const use = document.createElement('button');
  use.type = 'button';
  use.className = 'btn btn-soft btn-sm cert-fx-use';
  use.textContent = 'استخدم السعر المرجعي';
  use.hidden = true;
  info.after(use);

  let applied = record.fxReference || null;
  let offer = null, request = 0, manual = false;
  const existing = Boolean(record.id);
  function apply() {
    if (!offer) return;
    field.value = String(offer.rate);
    applied = { currency: currencyValue(), rate: offer.rate, date: offer.date, source: offer.source };
    manual = false;
    use.hidden = true;
    field.dispatchEvent(new Event('input'));
  }
  function refresh() {
    const chosen = currencyValue();
    const n = ++request;
    offer = null;
    use.hidden = true;
    info.textContent = 'جارٍ جلب السعر المرجعي… السعر الرسمي للجمارك ممكن يختلف.';
    referenceRate(chosen).then((entry) => {
      if (!root.isConnected || n !== request || currencyValue() !== chosen) return;
      offer = entry;
      info.textContent = `مرجعي (Frankfurter): ${entry.rate} ج.م لكل ١ ${chosen}، بتاريخ ${entry.date}${entry.cached ? ' (نسخة محفوظة)' : ''}. مش السعر الرسمي للجمارك.`;
      if (!existing && !manual && !field.value && document.activeElement !== field) apply();
      else use.hidden = field.value !== '' && Number(field.value) === entry.rate;
    }).catch(() => {
      if (!root.isConnected || n !== request) return;
      info.textContent = 'السعر المرجعي مش متاح دلوقتي. اكتب السعر الصحيح يدويًا.';
    });
  }

  use.addEventListener('click', apply);
  // لو السعر جاي من المرجع، أول ما يدخل الخانة يتحدد كله عشان الكتابة تستبدله.
  field.addEventListener('focus', () => {
    if (applied && field.value !== '' && Number(field.value) === applied.rate && typeof field.select === 'function') field.select();
  });
  field.addEventListener('input', () => {
    if (applied?.currency === currencyValue() && field.value !== '' && Number(field.value) === applied.rate) return;
    applied = null;
    manual = true;
    if (offer) use.hidden = field.value !== '' && Number(field.value) === offer.rate;
  });
  if (currency) {
    currency.addEventListener('change', () => {
      applied = null;
      // لا تستخدم سعر العملة القديمة مع العملة الجديدة؛ يمكن كتابة السعر أو اختياره.
      field.value = '';
      field.dispatchEvent(new Event('input'));
      manual = false;
      refresh();
    });
  }
  refresh();
  return () => (applied?.currency === currencyValue() && Number(field.value) === applied.rate ? applied : null);
}
