/** Advance the existing FIFO calculation on a preview copy, never the live records. */
import { recalcFIFO } from './calc.js';

export function bulkDeletePlan(data, coll, choices) {
  const set = new Set(choices.map(String));
  const rows = (data[coll] || []).filter((row) => set.has(String(row.id)));
  const kept = (data[coll] || []).filter((row) => !set.has(String(row.id)));
  const next = { ...data, [coll]: kept };
  const affected = new Map();
  if (coll === 'inbounds' || coll === 'outbounds' || coll === 'boms') {
    const copy = recalcFIFO(next);
    const before = new Map((data.outbounds || []).map((r) => [r.id,r]));
    for (const after of copy.outbounds) {
      const old = before.get(after.id);
      if (JSON.stringify(old?.allocations || []) !== JSON.stringify(after.allocations || []) ||
          JSON.stringify(old?.shortages || []) !== JSON.stringify(after.shortages || [])) affected.set(after.id, after.certNo || 'بدون رقم');
    }
    if (coll === 'outbounds') rows.forEach((row) => { if (row.allocations?.length) affected.set(row.id, row.certNo || 'بدون رقم'); });
    next.outbounds = copy.outbounds;
  }
  return { rows, next, affected: [...affected.values()] };
}
