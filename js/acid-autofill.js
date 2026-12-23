/** لا تغيّر قيم أدخلها المستخدم، حتى لو مسح بنفسه قيمة كان النظام قد ملأها. */
import { toISODate } from './store.js';
import { moneyText } from './ui.js';

const clean = (value) => String(value ?? '').trim();
const date = (value) => toISODate(clean(value));
export const inboundContextNames = ['importerName','bl','port','arrivalDate','shipmentType','declaration','shippingPort','shippingDate'];
const inboundContext = (shipment) => ({
  importerName: clean(shipment.importerName || shipment.nafeza?.registry?.importerName),
  bl: clean(shipment.bl), port: clean(shipment.arrivalPort || shipment.port), arrivalDate: date(shipment.eta),
  shipmentType: clean(shipment.shipmentType || shipment.nafeza?.registry?.shipmentType),
  declaration: clean(shipment.declaration), shippingPort: clean(shipment.shippingPort), shippingDate: date(shipment.shippingDate)
});
export function inboundFromShipment(shipment) {
  const release = date(shipment.releaseDate);
  return {
    ...inboundContext(shipment),
    supplierName: clean(shipment.nafeza?.registry?.foreignExporter || shipment.party),
    invoiceNo: clean(shipment.invoiceNo), invoiceDate: date(shipment.invoiceDate),
    customsOffice: clean(shipment.customsOffice), materialName: clean(shipment.goods),
    incoterm: clean(shipment.inco),
    releaseDate: release, year: release.slice(0,4)
  };
}

export function shipmentFormValues(shipment) {
  const out = {};
  for (const key of ['code','type','party','bl','inco','port','eta','free','status','broker','goods','invoiceValue','currency','declaration','releaseDate','notes']) {
    out[key] = shipment[key];
  }
  if (shipment.nafeza && !shipment.invoiceValue) delete out.invoiceValue;
  return out;
}

// القيم المحفوظة تظل ملك المستخدم ما لم نكن سجلنا صراحةً أنها من الشحنة.
export function inboundAutofillPatch(record, shipment) {
  const values = shipment ? inboundFromShipment(shipment) : {};
  // تغيير الربط لا يعيد كتابة تاريخ الإفراج والخامة أو أي قيمة تدخل في تسويات موجودة.
  const fields = [...inboundContextNames, 'supplierName', 'invoiceNo', 'invoiceDate', 'customsOffice', 'incoterm'];
  const before = record.acidAutofill || {};
  const source = {};
  const patch = {};
  for (const key of fields) {
    if ((record.acidAutofillManual || []).includes(key)) continue;
    const owned = Object.hasOwn(before,key);
    if (owned ? clean(record[key]) !== clean(before[key]) : clean(record[key]) !== '') continue;
    const value = clean(values[key]);
    if (!owned && !value) continue;
    if (clean(record[key]) !== value) patch[key] = value;
    if (value) source[key] = value;
  }
  for (const key of Object.keys(before)) if (!fields.includes(key) && clean(record[key]) === clean(before[key])) source[key] = before[key];
  return { ...patch, acidAutofill: source };
}

export function bindAcidAutofill(root, fields, initial = {}, initiallyManual = []) {
  const inputs = new Map();
  const auto = new Map();
  const manual = new Set(initiallyManual);
  const show = (key, value) => {
    const input = inputs.get(key);
    if (!input) return;
    const field = input.closest('.field');
    let badge = field?.querySelector('.acid-source');
    if (!value) { badge?.remove(); field?.classList.remove('is-acid-filled'); return; }
    if (!badge) {
      badge = document.createElement('span'); badge.className = 'acid-source'; badge.textContent = 'من بيانات الشحنة';
      field?.appendChild(badge);
    }
    field?.classList.add('is-acid-filled');
  };
  for (const name of fields) {
    const input = root.querySelector(`#f_${name}`);
    if (!input) continue;
    inputs.set(name,input);
    if (!manual.has(name) && Object.hasOwn(initial,name) && input.value && clean(input.value) === clean(initial[name])) {
      auto.set(name,input.value); show(name,input.value);
    }
    const edit = () => { manual.add(name); auto.delete(name); show(name,''); };
    input.addEventListener('input',edit);
    input.addEventListener('change',edit);
  }
  function apply(source, replace = true) {
    for (const [key,input] of inputs) {
      if (manual.has(key) || (input.value !== '' && !auto.has(key))) continue;
      if (auto.has(key) && input.value !== auto.get(key)) { manual.add(key); auto.delete(key); show(key,''); continue; }
      const value = clean(source?.[key]);
      if (!value && !replace) continue;
      if (input.tagName === 'SELECT' && value && !Array.from(input.options).some((opt) => opt.value === value)) {
        input.add(new Option(value,value));
      }
      input.value = input.hasAttribute('data-money') ? moneyText(value) : value;
      if (input.value) auto.set(key,input.value); else auto.delete(key);
      show(key,input.value);
    }
  }
  return { apply, snapshot: () => Object.fromEntries(auto), manual: () => [...manual] };
}
