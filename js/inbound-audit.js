const FIELD_NAMES = {
  serialNo:'المسلسل', certNo:'رقم الإفراج', year:'السنة', releaseType:'نوع الإفراج', releaseDate:'تاريخ الإفراج', factoryArrival:'وصول المصنع',
  supplierName:'اسم المورد', invoiceNo:'رقم الفاتورة', invoiceDate:'تاريخ الفاتورة', incoterm:'شروط التسليم', paymentMethod:'طريقة الشراء / الدفع', importerName:'المستورد',
  bl:'البوليصة', port:'ميناء الوصول', arrivalDate:'تاريخ الوصول للميناء', shipmentType:'نوع الشحن',
  declaration:'رقم البيان', shippingPort:'ميناء الشحن', shippingDate:'تاريخ الشحن', materialName:'الخامة',
  productType:'نوع المنتج', itemName:'اسم الصنف', qty:'الكمية بالطن', unitPrice:'سعر الوحدة', customsOffice:'الجمرك',
  brokerOffice:'مكتب التخليص', brokerDocsDate:'استلام المكتب للمستندات', bankDocsDate:'استلام المستندات من البنك',
  invoiceValueForeign:'قيمة الفاتورة بالعملة', currency:'العملة', exchangeRate:'سعر التحويل',
  invoiceValueEGP:'قيمة الفاتورة بالمصري', hsId:'البند الجمركي', hsCode:'رقم البند الجمركي', dutyRate:'ضريبة الوارد %', vatRate:'القيمة المضافة %',
  devRate:'رسم التنمية %', atpRate:'ضريبة أ.ت.ص %', atpAmount:'ضريبة أ.ت.ص', otherFees:'رسوم أخرى', flatFees:'الرسوم القطعية', amanah:'الأمانة', amanahManual:'الأمانة معدلة يدوي',
  exemptFees:'رسوم معفاة', inspectFee:'هيئة رسم فحص', m82Fee:'هيئة رسم م82', authFees:'رسوم الهيئة', additionalFees:'رسوم إضافية', dumpRate:'رسم إغراق %', dumpPerTon:'رسم إغراق ج.م/طن', dumpAmount:'قيمة رسم الإغراق',
  dischargeCostForeign:'مصاريف التفريغ بالعملة', dischargeCurrency:'عملة مصاريف التفريغ', dischargeRate:'سعر تحويل التفريغ', dischargeCostEGP:'مصاريف التفريغ بالمصري', dutyAmount:'ضريبة الوارد', vatAmount:'القيمة المضافة',
  devAmount:'رسم التنمية', feesTotal:'إجمالي الرسوم',
  guaranteeType:'نوع الضمان', bankName:'البنك', guaranteeDate:'تاريخ الضمان', guaranteeExpiry:'انتهاء الضمان',
  guaranteeNo:'رقم الضمان', taxValue:'قيمة الضمان', notes:'الملاحظات', acid:'رقم ACID', shipmentId:'الشحنة المرتبطة', docs:'المستندات'
};
export const SETTLEMENT_FIELDS = ['certNo','releaseDate','materialName','qty','taxValue','guaranteeType'];
const plain = (val) => String(val ?? '').trim();
const clipped = (val) => val.length > 320 ? val.slice(0,317) + '…' : val;
const display = (key,value,shipments) => key === 'docs' ? (Array.isArray(value) ? value.map((doc) => plain(doc.name) || 'مستند').join('، ') : '') :
  key === 'shipmentId' && value ? plain(shipments.find((row) => row.id === value)?.code || value) : plain(value);

export function inboundChanges(before, patch, shipments = []) {
  return Object.entries(FIELD_NAMES).flatMap(([key,label]) => {
    if (!Object.hasOwn(patch,key)) return [];
    const previous = before[key], next = patch[key];
    const changed = key === 'docs' ? JSON.stringify(previous || []) !== JSON.stringify(next || []) : plain(previous) !== plain(next);
    return changed ? [{ key, label, from: clipped(display(key,previous,shipments)), to: clipped(display(key,next,shipments)) }] : [];
  });
}

export function withInboundAudit(before, patch, state, at) {
  const { inboundHistory: ignored, ...values } = patch;
  const changes = inboundChanges(before, values, state.shipments || []);
  if (!changes.length) return values;
  return { ...values, inboundHistory: [...(Array.isArray(before.inboundHistory) ? before.inboundHistory : []), {
    at, by: plain(state.settings?.preparedBy), changes
  }] };
}
