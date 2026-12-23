/**
 * الحسابات ومنطق العمل — التواريخ، التسوية FIFO، الضمانات، الدعم، التنبيهات.
 * لا يوجد أي وصول للواجهة هنا، حتى يمكن اختبار المنطق وحده.
 */
import {
  ALERT_DAYS, COST_FIELDS, DOCUMENTS, TEMP_MONTHS,
  DEADLINE_WARN_DAYS, DEADLINE_CRITICAL_DAYS, SHIPMENT_STATUS
} from './schema.js';

const EPS = 0.000001;

/* -------------------------------- التواريخ ------------------------------- */

export function todayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function parseNum(v) {
  if (v === null || v === undefined || v === '') return 0;
  const n = Number(String(v).replace(/[^\d.\-]/g, ''));
  return Number.isFinite(n) ? n : 0;
}

function toUTC(dateStr) {
  const parts = String(dateStr || '').slice(0, 10).split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return null;
  return Date.UTC(parts[0], parts[1] - 1, parts[2]);
}

export function daysUntil(dateStr) {
  const target = toUTC(dateStr);
  if (target === null) return null;
  const now = new Date();
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((target - today) / 86400000);
}

export function addMonthsISO(dateStr, months) {
  const target = toUTC(dateStr);
  if (target === null) return '';
  const d = new Date(target);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d.toISOString().slice(0, 10);
}

export function fmtDate(dateStr) {
  if (!dateStr) return '—';
  const parts = String(dateStr).slice(0, 10).split('-');
  if (parts.length !== 3) return String(dateStr);
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

export function fmtNum(n, digits = 2) {
  const num = Number(n);
  if (!Number.isFinite(num)) return '0';
  const text = num.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  // علامة LTR خفية قبل السالب عشان الإشارة ما تتقلبش في النص العربي
  return num < 0 ? '\u200E' + text : text;
}

export function fmtQty(n) {
  return fmtNum(n, 3);
}

export function fmtEGP(n) {
  return `${fmtNum(n)} ج.م`;
}

export function fmtDays(days) {
  if (days === null || days === undefined) return '—';
  if (days < 0) return `متأخر ${Math.abs(days)} يوم`;
  if (days === 0) return 'اليوم';
  return `${days} يوم`;
}

export function daysKind(days, warnAt = ALERT_DAYS.freePeriod) {
  if (days === null || days === undefined) return 'muted';
  if (days < 0) return 'danger';
  if (days <= warnAt) return 'warn';
  return 'ok';
}

/* --------------------------- مطابقة أسماء الخامات ------------------------ */

export function normalizeMaterialKey(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[()[\]\-_/\\|,،+]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function findMatchingInbounds(inbounds, materialName) {
  const target = normalizeMaterialKey(materialName);
  if (!target) return [];
  let matched = inbounds.filter((i) => normalizeMaterialKey(i.materialName) === target);
  if (!matched.length) {
    const stop = new Set(['pvc', 'upvc', 'resin', 'grade', 'suspension', 'compounds', 'polyvinyl', 'chloride', 'خامه', 'خامات']);
    const tokens = target.split(' ').filter((t) => t.length >= 3 && !stop.has(t));
    matched = inbounds.filter((i) => {
      const key = normalizeMaterialKey(i.materialName);
      if (!key) return false;
      if (key.includes(target) || target.includes(key)) return true;
      return tokens.length > 0 && tokens.some((tok) => key.includes(tok));
    });
  }
  return matched.sort((a, b) => String(a.releaseDate || '').localeCompare(String(b.releaseDate || '')));
}

/* ------------------------------ محرك FIFO -------------------------------- */

/**
 * يحسب تسوية بند أو أكثر من بنود شهادة الصادر مقابل أقدم شهادات الوارد.
 * items: [{productType, prodCode, prodName, qty}]
 * ctx: {boms, inbounds, rem: Map<inboundId, remaining>}
 */
export function computeItemsFIFO(items, ctx) {
  const { boms = [], inbounds = [], rem } = ctx;
  const allocations = [];
  const itemSummaries = [];
  let allSufficient = true;

  for (const item of items) {
    const exportQty = parseNum(item.qty);
    if (!item.prodCode || exportQty <= 0) continue;

    const productBoms = boms.filter((b) => {
      const sameProduct = b.prodCode === item.prodCode;
      const sameType = !item.productType ||
        String(b.productType || '').trim().toLowerCase() === String(item.productType).trim().toLowerCase();
      return sameProduct && sameType;
    });

    if (!productBoms.length) {
      allSufficient = false;
      itemSummaries.push({
        prodCode: item.prodCode, prodName: item.prodName || item.prodCode, exportQty,
        valid: false, error: 'لا توجد معادلة تصنيع (BOM) مسجلة لهذا الصنف', materials: []
      });
      continue;
    }

    const prodName = productBoms[0].prodName || item.prodName || item.prodCode;
    const materials = [];
    let remainingExport = exportQty;

    const ranked = productBoms.map((bom) => {
      const matched = findMatchingInbounds(inbounds, bom.materialName);
      const available = matched.reduce((s, inb) => s + (rem.has(inb.id) ? rem.get(inb.id) : parseNum(inb.qty)), 0);
      return { bom, matched, available };
    }).sort((a, b) => {
      if (a.available > EPS && b.available <= EPS) return -1;
      if (a.available <= EPS && b.available > EPS) return 1;
      return 0;
    });

    for (let idx = 0; idx < ranked.length; idx += 1) {
      const { bom, matched } = ranked[idx];
      const isLast = idx === ranked.length - 1;
      if (remainingExport <= EPS && !isLast) continue;

      // نسبة البند في شهادة الوارد (لو مسجلة) هي الأساس، وإلا نسبة معادلة التصنيع.
      const inbRatio = matched.reduce((found, inb) => {
        if (found) return found;
        const rows = Array.isArray(inb.items) ? inb.items : [];
        return rows.find((row) => parseNum(row.usagePct) > 0 && (
          (item.productType && row.productType && normalizeMaterialKey(row.productType) === normalizeMaterialKey(item.productType)) ||
          (prodName && row.itemName && normalizeMaterialKey(row.itemName) === normalizeMaterialKey(prodName)) ||
          (inb.materialName && row.itemName && normalizeMaterialKey(row.itemName) === normalizeMaterialKey(inb.materialName))
        )) || null;
      }, null);
      const pct = inbRatio ? parseNum(inbRatio.usagePct) : Number(bom.consumptionPct);
      const hasPct = Number.isFinite(pct) && pct > 0;
      const perUnitTotal = hasPct ? pct / 100 : parseNum(bom.totalQtyPerUnit || (parseNum(bom.netQty) * (1 + parseNum(bom.wastePct) / 100)));
      const perUnitNet = hasPct ? perUnitTotal : parseNum(bom.netQty);
      if (perUnitTotal <= 0) continue;

      const availableNow = matched.reduce((s, inb) => s + (rem.has(inb.id) ? rem.get(inb.id) : parseNum(inb.qty)), 0);
      const maxCover = availableNow / perUnitTotal;
      const slice = isLast ? remainingExport : Math.min(remainingExport, maxCover);
      if (slice <= EPS && !isLast) continue;

      const requiredTotal = round6(perUnitTotal * slice);
      const requiredNet = round6(perUnitNet * slice);
      const requiredWaste = round6(requiredTotal - requiredNet);

      let need = requiredTotal;
      const matAllocs = [];

      for (const inb of matched) {
        const currentRem = rem.has(inb.id) ? rem.get(inb.id) : parseNum(inb.qty);
        if (need <= EPS || currentRem <= EPS) continue;
        const takeQty = round6(Math.min(currentRem, need));
        const ratio = requiredTotal > 0 ? takeQty / requiredTotal : 0;
        const taxValue = parseNum(inb.taxValue);
        const taxRefunded = parseNum(inb.qty) > 0 ? Math.round((takeQty / parseNum(inb.qty)) * taxValue * 100) / 100 : 0;

        const alloc = {
          itemProdCode: item.prodCode,
          itemProdName: prodName,
          itemProdType: item.productType || bom.productType || '',
          itemExportQty: exportQty,
          inboundId: inb.id,
          inboundCertNo: inb.certNo,
          inboundReleaseDate: inb.releaseDate || '',
          guaranteeType: inb.guaranteeType || '',
          materialName: inb.materialName,
          bomMaterialName: bom.materialName,
          consumptionPct: hasPct ? pct : 0,
          ratioSource: inbRatio ? 'inbound' : 'bom',
          netUsed: round6(requiredNet * ratio),
          wasteUsed: round6(requiredWaste * ratio),
          totalUsed: takeQty,
          taxRefunded
        };
        allocations.push(alloc);
        matAllocs.push(alloc);
        rem.set(inb.id, round6(Math.max(0, currentRem - takeQty)));
        need = round6(need - takeQty);
      }

      const covered = (requiredTotal - need) / perUnitTotal;
      remainingExport = round6(Math.max(0, remainingExport - covered));

      materials.push({
        materialName: bom.materialName,
        requiredTotal,
        availableNow: round6(availableNow),
        shortage: round6(Math.max(0, need)),
        allocs: matAllocs
      });
    }

    const valid = remainingExport <= 0.0001;
    if (!valid) allSufficient = false;
    itemSummaries.push({ prodCode: item.prodCode, prodName, exportQty, valid, materials });
  }

  return { valid: allSufficient, allocations, itemSummaries };
}

function round6(n) {
  return Math.round((Number(n) || 0) * 1000000) / 1000000;
}

/** خريطة الأرصدة المتبقية من شهادات الوارد، مع استثناء شهادة صادر عند التعديل. */
export function buildRemainingMap(data, excludeOutboundId = null) {
  const rem = new Map();
  (data.inbounds || []).forEach((inb) => rem.set(inb.id, parseNum(inb.qty)));
  const outbounds = [...(data.outbounds || [])]
    .filter((o) => o.id !== excludeOutboundId)
    .sort((a, b) => String(a.exportDate || '').localeCompare(String(b.exportDate || '')));
  outbounds.forEach((out) => {
    computeItemsFIFO(out.items || [], { boms: data.boms, inbounds: data.inbounds, rem });
  });
  return rem;
}

/** يعيد حساب تسويات كل شهادات الصادر بالترتيب الزمني. */
export function recalcFIFO(data) {
  const rem = new Map();
  (data.inbounds || []).forEach((inb) => rem.set(inb.id, parseNum(inb.qty)));
  const outbounds = [...(data.outbounds || [])].sort((a, b) => String(a.exportDate || '').localeCompare(String(b.exportDate || '')));
  const warnings = [];
  const updated = outbounds.map((out) => {
    const result = computeItemsFIFO(out.items || [], { boms: data.boms, inbounds: data.inbounds, rem });
    if (!result.valid) warnings.push(out.certNo || '(بدون رقم)');
    return { ...out, allocations: result.allocations, shortages: result.valid ? [] : result.itemSummaries.filter((i) => !i.valid) };
  });
  const byId = new Map(updated.map((o) => [o.id, o]));
  const merged = (data.outbounds || []).map((o) => byId.get(o.id) || o);
  return { outbounds: merged, warnings };
}

/* --------------------------- إحصاءات شهادة الوارد ------------------------ */

export function inboundStats(data, inboundId) {
  const inb = (data.inbounds || []).find((i) => i.id === inboundId);
  if (!inb) return null;
  let exportedQty = 0;
  let refunded = 0;
  const outboundRefs = [];
  (data.outbounds || []).forEach((out) => {
    let touched = false;
    (out.allocations || []).forEach((alloc) => {
      if (alloc.inboundId === inboundId) {
        exportedQty += parseNum(alloc.totalUsed);
        refunded += parseNum(alloc.taxRefunded);
        touched = true;
      }
    });
    if (touched) outboundRefs.push({ id: out.id, certNo: out.certNo, exportDate: out.exportDate });
  });
  const qty = parseNum(inb.qty);
  const taxValue = parseNum(inb.taxValue);
  const remainingQty = Math.max(0, round6(qty - exportedQty));
  const remainingTax = Math.max(0, Math.round((taxValue - refunded) * 100) / 100);
  const deadline = addMonthsISO(inb.releaseDate, TEMP_MONTHS);
  return {
    inbound: inb,
    qty,
    exportedQty: round6(exportedQty),
    remainingQty,
    taxValue,
    exportedGuaranteeValue: Math.round(refunded * 100) / 100,
    remainingTax,
    settlementDue: deadline,
    settlementDays: daysUntil(deadline),
    guaranteeDays: daysUntil(inb.guaranteeExpiry),
    outboundRefs,
    completion: qty > 0 ? Math.min(100, Math.round((exportedQty / qty) * 100)) : 0,
    settled: remainingQty <= EPS
  };
}

/** تفصيل الاسترداد: خطابات ضمان مقابل تأمين نقدي. */
export function refundBreakdown(allocations, inbounds) {
  const result = { letter: 0, cash: 0, other: 0, total: 0 };
  (allocations || []).forEach((a) => {
    const amount = parseNum(a.taxRefunded);
    result.total += amount;
    const inb = (inbounds || []).find((i) => i.id === a.inboundId);
    const type = String((inb && inb.guaranteeType) || a.guaranteeType || '');
    if (type.includes('خطاب')) result.letter += amount;
    else if (type.includes('تأمين') || type.includes('نقد')) result.cash += amount;
    else result.other += amount;
  });
  result.total = Math.round(result.total * 100) / 100;
  result.letter = Math.round(result.letter * 100) / 100;
  result.cash = Math.round(result.cash * 100) / 100;
  return result;
}

/* ------------------------------ العهد والتكاليف -------------------------- */

export function costTotals(cost) {
  const val = parseNum(cost.val);
  const fx = parseNum(cost.fx) || 1;
  const egp = val * fx;
  const extras = COST_FIELDS.reduce((s, f) => s + parseNum(cost[f.key]), 0);
  return { egp, extras, total: egp + extras };
}

export function shipmentCostSummary(costs, code) {
  const rows = (costs || []).filter((c) => String(c.sh || '').trim() === String(code || '').trim());
  const total = rows.reduce((s, c) => s + costTotals(c).total, 0);
  const penalties = rows.reduce((s, c) => s + parseNum(c.pen), 0);
  return { count: rows.length, total, penalties };
}

/* ------------------------------ دعم الصادرات ---------------------------- */

export function supportAmount(amountEGP, supportPct) {
  const pct = Number(supportPct) > 1 ? Number(supportPct) / 100 : Number(supportPct) || 0;
  return Math.round(parseNum(amountEGP) * pct * 100) / 100;
}

export function collectionBreakdown(col) {
  const amount = parseNum(col.amount);
  const deductions = parseNum(col.whtTax) + parseNum(col.stampDuty) + parseNum(col.taxDebt) + parseNum(col.finExpense);
  return { amount, deductions, netAmount: Math.round((amount - deductions) * 100) / 100 };
}

export function collectedNetForCert(collections, certNo) {
  return Math.round((collections || [])
    .filter((c) => String(c.certNo) === String(certNo))
    .reduce((s, c) => s + collectionBreakdown(c).netAmount, 0) * 100) / 100;
}

export function certSupportTotal(cert) {
  return (cert.items || []).reduce((s, i) => s + parseNum(i.supportAmount), 0);
}

/* -------------------------------- التنبيهات ------------------------------ */

export function buildAlerts(data) {
  const alerts = [];
  const shipments = data.shipments || [];
  const inbounds = data.inbounds || [];
  const certs = data.subsidyCerts || [];
  const costs = data.costs || [];

  shipments.forEach((s) => {
    const closed = ['تم الإغلاق', 'مفرج عنها'].includes(s.status);
    const d = daysUntil(s.free);
    if (!closed && d !== null) {
      if (d < 0) {
        alerts.push({
          severity: 'danger', group: 'فترة سماح منتهية', href: `#/shipments/${s.id}`,
          title: `الشحنة ${s.code || '(بدون رقم)'} — انتهت فترة السماح`,
          meta: `انتهت ${fmtDate(s.free)} — متأخر ${Math.abs(d)} يوم`
        });
      } else if (d <= ALERT_DAYS.freePeriod) {
        alerts.push({
          severity: 'warn', group: 'فترة سماح قاربت على الانتهاء', href: `#/shipments/${s.id}`,
          title: `الشحنة ${s.code || '(بدون رقم)'} — ${fmtDays(d)} متبقي`,
          meta: `نهاية السماح ${fmtDate(s.free)}${s.port ? ' — ' + s.port : ''}`
        });
      }
    }
    if (s.status === 'عرض رقابي') {
      alerts.push({
        severity: 'warn', group: 'عرض رقابي', href: `#/shipments/${s.id}`,
        title: `الشحنة ${s.code || '(بدون رقم)'} في العرض الرقابي`,
        meta: s.party || 'بانتظار قرار الجهة الرقابية'
      });
    }
  });

  inbounds.forEach((inb) => {
    const stats = inboundStats(data, inb.id);
    if (!stats) return;
    const gd = stats.guaranteeDays;
    if (gd !== null && !stats.settled) {
      if (gd < 0) {
        alerts.push({
          severity: 'danger', group: 'ضمان منتهي', href: `#/inbounds/${inb.id}`,
          title: `الضمان ${inb.guaranteeNo || inb.certNo} — انتهت صلاحيته`,
          meta: `متبقي ${fmtEGP(stats.remainingTax)} — انتهى ${fmtDate(inb.guaranteeExpiry)}`
        });
      } else if (gd <= DEADLINE_CRITICAL_DAYS) {
        alerts.push({
          severity: 'danger', group: 'ضمان ينتهي خلال 30 يوم', href: `#/inbounds/${inb.id}`,
          title: `الضمان ${inb.guaranteeNo || inb.certNo} — ${fmtDays(gd)} متبقي`,
          meta: `متبقي ${fmtEGP(stats.remainingTax)} — ينتهي ${fmtDate(inb.guaranteeExpiry)}`
        });
      } else if (gd <= DEADLINE_WARN_DAYS) {
        alerts.push({
          severity: 'warn', group: 'ضمان ينتهي خلال 60 يوم', href: `#/inbounds/${inb.id}`,
          title: `الضمان ${inb.guaranteeNo || inb.certNo} — ${fmtDays(gd)} متبقي`,
          meta: `متبقي ${fmtEGP(stats.remainingTax)} — ينتهي ${fmtDate(inb.guaranteeExpiry)}`
        });
      }
    }
    if (!stats.settled && stats.settlementDays !== null && stats.settlementDays < 0) {
      alerts.push({
        severity: 'danger', group: 'سماح مؤقت مستحق', href: `#/inbounds/${inb.id}`,
        title: `بيان الوارد ${inb.certNo} — انتهت مدة التسوية`,
        meta: `متبقي ${fmtQty(stats.remainingQty)} طن — الاستحقاق كان ${fmtDate(stats.settlementDue)}`
      });
    } else if (!stats.settled && stats.settlementDays !== null && stats.settlementDays <= ALERT_DAYS.tempDue) {
      alerts.push({
        severity: 'warn', group: 'سماح مؤقت يقترب من الاستحقاق', href: `#/inbounds/${inb.id}`,
        title: `بيان الوارد ${inb.certNo} — ${fmtDays(stats.settlementDays)} متبقي للتسوية`,
        meta: `متبقي ${fmtQty(stats.remainingQty)} طن — الاستحقاق ${fmtDate(stats.settlementDue)}`
      });
    }
  });

  certs.forEach((cert) => {
    const d = daysUntil(cert.deadlineDate);
    if (d !== null && !['تم الصرف بالكامل'].includes(cert.status)) {
      if (d < 0) {
        alerts.push({
          severity: 'danger', group: 'مهلة قانونية منتهية', href: `#/subsidy`,
          title: `الشهادة ${cert.certNo} — انتهت المهلة القانونية`,
          meta: `${cert.clientName || ''} — متأخر ${Math.abs(d)} يوم`
        });
      } else if (d <= DEADLINE_CRITICAL_DAYS) {
        alerts.push({
          severity: 'warn', group: 'مهلة قانونية تنتهي قريبًا', href: `#/subsidy`,
          title: `الشهادة ${cert.certNo} — ${fmtDays(d)} متبقي`,
          meta: `${cert.clientName || ''} — تنتهي ${fmtDate(cert.deadlineDate)}`
        });
      }
    }
    if (cert.status === 'ملاحظات واستيفاءات') {
      alerts.push({
        severity: 'warn', group: 'ملاحظات واستيفاءات', href: `#/subsidy`,
        title: `الشهادة ${cert.certNo} تحتاج استيفاء`,
        meta: cert.clientName || ''
      });
    }
  });

  costs.forEach((c) => {
    if (c.st === 'معلقة') {
      alerts.push({
        severity: 'warn', group: 'عهدة معلقة', href: `#/costs`,
        title: `عهدة الشحنة ${c.sh || '(بدون رقم)'} معلقة`,
        meta: `إجمالي ${fmtEGP(costTotals(c).total)}`
      });
    }
  });

  const order = { danger: 0, warn: 1, info: 2 };
  return alerts.sort((a, b) => (order[a.severity] ?? 3) - (order[b.severity] ?? 3));
}

/* -------------------------------- نظرة عامة ----------------------------- */

export function overview(data) {
  const shipments = data.shipments || [];
  const inbounds = data.inbounds || [];
  const outbounds = data.outbounds || [];
  const costs = data.costs || [];
  const certs = data.subsidyCerts || [];
  const collections = data.collections || [];

  let totalQty = 0;
  let exportedQty = 0;
  let guaranteeTotal = 0;
  let guaranteeRemaining = 0;
  let guaranteeLetter = 0;
  let guaranteeCash = 0;
  let expiring30 = 0;
  let expiring60 = 0;
  const byType = { 'خطاب ضمان بنكي': 0, 'تأمين نقدي': 0, 'تعهد مقبول': 0 };

  inbounds.forEach((inb) => {
    const stats = inboundStats(data, inb.id);
    if (!stats) return;
    totalQty += stats.qty;
    exportedQty += stats.exportedQty;
    guaranteeTotal += stats.taxValue;
    guaranteeRemaining += stats.remainingTax;
    byType[inb.guaranteeType] = (byType[inb.guaranteeType] || 0) + stats.remainingTax;
    if (inb.guaranteeType === 'خطاب ضمان بنكي') guaranteeLetter += stats.remainingTax;
    if (inb.guaranteeType === 'تأمين نقدي') guaranteeCash += stats.remainingTax;
    if (!stats.settled && stats.guaranteeDays !== null) {
      if (stats.guaranteeDays <= DEADLINE_CRITICAL_DAYS) expiring30 += 1;
      else if (stats.guaranteeDays <= DEADLINE_WARN_DAYS) expiring60 += 1;
    }
  });

  const supportTotal = certs.reduce((s, c) => s + certSupportTotal(c), 0);
  const collectedTotal = collections.reduce((s, c) => s + collectionBreakdown(c).netAmount, 0);
  const openCustody = costs.filter((c) => c.st === 'مفتوحة' || c.st === 'معلقة');
  const alerts = buildAlerts(data);
  const freeSoon = shipments.filter((s) => {
    const d = daysUntil(s.free);
    return !['تم الإغلاق', 'مفرج عنها'].includes(s.status) && d !== null && d <= ALERT_DAYS.freePeriod;
  });

  return {
    totalShipments: shipments.length,
    activeShipments: shipments.filter((s) => !['تم الإغلاق', 'مفرج عنها'].includes(s.status)).length,
    freeSoon: freeSoon.length,
    totalQty,
    exportedQty,
    remainingQty: Math.max(0, round6(totalQty - exportedQty)),
    completion: totalQty > 0 ? Math.min(100, Math.round((exportedQty / totalQty) * 100)) : 0,
    guaranteeTotal,
    guaranteeRemaining,
    guaranteeLetter,
    guaranteeCash,
    guaranteeByType: byType,
    expiring30,
    expiring60,
    openCustodyCount: openCustody.length,
    openCustodyTotal: openCustody.reduce((s, c) => s + costTotals(c).total, 0),
    penalties: costs.reduce((s, c) => s + parseNum(c.pen), 0),
    certsCount: certs.length,
    supportTotal,
    collectedTotal,
    supportOutstanding: Math.max(0, Math.round((supportTotal - collectedTotal) * 100) / 100),
    outboundsCount: outbounds.length,
    alerts,
    byStatus: SHIPMENT_STATUS.map((st) => ({ status: st, count: shipments.filter((s) => s.status === st).length }))
  };
}

/* ---------------------------- سلسلة الملف الواحد ------------------------- */

/**
 * يربط الشحنة بشهادة الوارد ثم بتسويات الصادر ثم بالشهادة الجمركية والتحصيلات.
 */
export function fileChain(data, shipmentId) {
  const shipment = (data.shipments || []).find((s) => s.id === shipmentId) || null;
  if (!shipment) return null;
  const inbounds = (data.inbounds || []).filter((i) =>
    i.shipmentId === shipment.id ||
    (shipment.acid && String(i.acid || '').trim() === String(shipment.acid).trim()) ||
    (shipment.bl && String(i.bl || '').trim() === String(shipment.bl).trim())
  );
  const outboundMap = new Map();
  inbounds.forEach((inb) => {
    const stats = inboundStats(data, inb.id);
    (stats ? stats.outboundRefs : []).forEach((ref) => {
      if (!outboundMap.has(ref.id)) {
        const out = (data.outbounds || []).find((o) => o.id === ref.id);
        outboundMap.set(ref.id, { ...ref, allocations: [], refund: 0, out });
      }
      const entry = outboundMap.get(ref.id);
      const out = (data.outbounds || []).find((o) => o.id === ref.id);
      const allocs = (out && out.allocations ? out.allocations : []).filter((a) => a.inboundId === inb.id);
      entry.allocations.push(...allocs);
      entry.refund += allocs.reduce((s, a) => s + parseNum(a.taxRefunded), 0);
    });
  });
  const outbounds = [...outboundMap.values()];
  const certs = [];
  outbounds.forEach((o) => {
    (data.subsidyCerts || []).forEach((cert) => {
      if (String(cert.certNo).trim() === String(o.certNo || '').trim()) {
        certs.push({ cert, collected: collectedNetForCert(data.collections, cert.certNo) });
      }
    });
  });
  return {
    shipment,
    inbounds: inbounds.map((i) => inboundStats(data, i.id)).filter(Boolean),
    outbounds,
    certs,
    costs: shipmentCostSummary(data.costs, shipment.code)
  };
}

export function docProgress(shipment) {
  const docs = shipment.docs || {};
  const done = DOCUMENTS.filter((d) => docs[d]).length;
  return { done, total: DOCUMENTS.length, complete: done === DOCUMENTS.length };
}
