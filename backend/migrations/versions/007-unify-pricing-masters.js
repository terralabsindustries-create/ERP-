/**
 * 007: one pricing source. Copies every Pricing Master item (PriceItem) and
 * customer rate (CustomerItemRate) into the product master (ProductRate) via
 * services/pricingMigration.js. Additive: the old collections and every issued
 * document are untouched (documents keep their stored prices and snapshots).
 * Conflicts (same name + material type already in the product master) are
 * reported, never overwritten.
 */
exports.id = '007-unify-pricing-masters';
exports.description = 'Copy Pricing Master items and customer rates into the product master (ProductRate)';
exports.recovery = 'Delete ProductRate documents that have legacyPriceItemId set; PriceItem and CustomerItemRate were not modified.';

exports.up = async (ctx) => {
  require('../../src/models/PriceItem'); require('../../src/models/CustomerItemRate'); require('../../src/models/ProductRate');
  const { migratePriceItems } = require('../../src/services/pricingMigration');
  const r = await migratePriceItems({ dryRun: ctx.dryRun });
  ctx.count('items.migrated', r.migrated.length);
  ctx.count('items.alreadyMigrated', r.skipped.length);
  ctx.count('items.conflicts', r.conflicts.length);
  ctx.count('customerRules.migrated', r.customerRules);
  r.conflicts.forEach((c) => ctx.log && ctx.log(`CONFLICT ${c.item}: ${c.reason}`));
};

exports.down = async () => {
  const ProductRate = require('../../src/models/ProductRate');
  await ProductRate.deleteMany({ legacyPriceItemId: { $exists: true, $ne: null } });
};
