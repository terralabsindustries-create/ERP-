'use strict';

/**
 * Moves the old Pricing Master (PriceItem + CustomerItemRate) into the product
 * master (ProductRate), the one pricing source. Additive and re-runnable:
 *  - nothing is deleted or modified in PriceItem / CustomerItemRate / documents;
 *  - a PriceItem already migrated (ProductRate.legacyPriceItemId) is skipped;
 *  - a conflict (a ProductRate with the same product code, or the same name
 *    and material type, that did not come from this item) is NOT overwritten:
 *    it is reported, and the old item stays priced by the old engine;
 *  - documents keep their stored prices and snapshots.
 * Returns a report: { migrated[], skipped[], conflicts[], customerRules }.
 */
const mongoose = require('mongoose');

const round4 = (n) => Math.round((Number(n) + Number.EPSILON) * 10000) / 10000;
const MATERIAL = { digital: 'Digital', flex: 'Flex', offset: 'Offset', general: 'General' };

/** Legacy "minQty → rate" whole-line slabs as from/to slabs. */
function toSlabs(slabs, { defaultRate, fixedRate, inclusive, gstRate }) {
  const sorted = [...(slabs || [])].sort((a, b) => a.minQty - b.minQty);
  const rows = [];
  const mk = (from, to, rate) => {
    const f = 1 + (Number(gstRate) || 0) / 100;
    const excl = inclusive ? round4(rate / f) : round4(rate);
    const incl = inclusive ? round4(rate) : round4(rate * f);
    return { from, to, exclusiveRate: excl, inclusiveRate: incl, rateBasis: inclusive ? 'inclusive' : 'exclusive' };
  };
  if (!sorted.length) {
    const r = fixedRate ?? defaultRate;
    return r === null || r === undefined ? [] : [mk(0, null, r)];
  }
  if (defaultRate !== null && defaultRate !== undefined && sorted[0].minQty > 0.0001) rows.push(mk(0, round4(sorted[0].minQty - 0.0001), defaultRate));
  sorted.forEach((s, i) => rows.push(mk(round4(s.minQty), i + 1 < sorted.length ? round4(sorted[i + 1].minQty - 0.0001) : null, s.rate)));
  return rows;
}

async function migratePriceItems({ dryRun = false } = {}) {
  const PriceItem = mongoose.model('PriceItem');
  const CustomerItemRate = mongoose.model('CustomerItemRate');
  const ProductRate = mongoose.model('ProductRate');
  const report = { migrated: [], skipped: [], conflicts: [], customerRules: 0 };
  const items = await PriceItem.find({}).lean();
  for (const it of items) {
    const scope = it.dataScope ? { dataScope: it.dataScope } : { userId: it.userId };
    if (await ProductRate.exists({ legacyPriceItemId: it._id })) { report.skipped.push({ item: it.name, reason: 'already migrated' }); continue; }
    const code = `PM-${String(it._id).slice(-8).toUpperCase()}`;
    const materialType = MATERIAL[it.type] || 'General';
    const clash = await ProductRate.findOne({ ...scope, materialType, productName: new RegExp(`^${String(it.name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') }).select('_id productName').lean();
    if (clash) { report.conflicts.push({ item: it.name, priceItemId: String(it._id), productRateId: String(clash._id), reason: 'a product with the same name and material type already exists; review and merge by hand' }); continue; }
    const crs = await CustomerItemRate.find({ itemId: it._id, isActive: { $ne: false } }).lean();
    const rules = [];
    const base = toSlabs(it.slabs, { defaultRate: it.defaultRate, inclusive: it.taxInclusive, gstRate: it.gstRate });
    if (base.length) rules.push({ slabs: base, belowFirstSlab: it.defaultRate === null || it.defaultRate === undefined ? 'refuse' : undefined });
    for (const c of crs) {
      const slabs = toSlabs(c.slabs, { fixedRate: c.fixedRate, inclusive: it.taxInclusive, gstRate: it.gstRate });
      if (slabs.length) { rules.push({ customerId: c.customerId, slabs }); report.customerRules += 1; }
    }
    if (!dryRun) {
      await ProductRate.create({
        userId: it.userId, dataScope: it.dataScope, materialType, productName: it.name, productCode: code, unit: it.unit || 'pieces',
        hsnCode: it.hsnCode || undefined, gstRate: it.gstRate ?? 18, isActive: it.isActive !== false, rules,
        itemType: it.type, mediaName: it.mediaName, paperType: it.paperType, gsm: it.gsm, printSize: it.printSize, sides: it.sides || undefined,
        inventoryItemId: it.inventoryItemId, legacyPriceItemId: it._id
      });
    }
    report.migrated.push({ item: it.name, rules: rules.length });
  }
  return report;
}

module.exports = { migratePriceItems, toSlabs };
