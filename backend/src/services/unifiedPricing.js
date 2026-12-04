'use strict';

/**
 * The single pricing entry point for documents (Estimator, Quotations, Sales
 * Orders, Counter Jobs, Invoices): ProductRate (the product master) priced by
 * utils/productPricing.priceLine. services/pricingService.js (the old Pricing
 * Master items) is kept only to read legacy documents and to price lines that
 * still name an un-migrated item.
 *
 * Precedence, first that applies (docs/pricing-engine.md):
 *   1 authorised manual override         { rate, reason }
 *   2 customer-specific rule              rule.customerId = this customer
 *   3 customer-category rule              rule.partyType = customer type
 *   4 sales-type rule                     rule.salesType
 *   5 product default rule                rule with no customer/type/sales type
 * A more specific rule that has no rate for the quantity falls through to the
 * next one. Within a rule: quantity/area slab, then minimum quantity, minimum
 * amount, then discount, then GST (inclusive or exclusive).
 */
const mongoose = require('mongoose');
const { priceLine, round2 } = require('../utils/productPricing');
const { orgScope } = require('../utils/accessScope');

const round8 = (n) => Math.round((Number(n) + Number.EPSILON) * 1e8) / 1e8;

class UnifiedPricingError extends Error {
  constructor(message, code = 'PRICING_ERROR', status = 400, details) { super(message); this.code = code; this.status = status; this.details = details; }
}

/**
 * @param {object} a { user, productId, customerId?, partyType?, salesType?, quantity, length?, width?, dimUnit?, discountType?, discountValue?, override? }
 * @returns {Promise<object>} same shape the document routes use from pricingService.quote
 */
async function quoteProduct(a) {
  const { user, productId } = a;
  if (!mongoose.isValidObjectId(productId)) throw new UnifiedPricingError('Choose a product', 'PRODUCT_REQUIRED');
  const product = await mongoose.model('ProductRate').findOne({ _id: productId, ...orgScope(user) }).lean();
  if (!product) throw new UnifiedPricingError('A priced item on this document was not found', 'PRICE_ITEM_NOT_FOUND', 404);
  if (product.isActive === false) throw new UnifiedPricingError(`${product.productName} is inactive`, 'PRICE_ITEM_INACTIVE', 409);
  let partyType = a.partyType;
  if (a.customerId && mongoose.isValidObjectId(a.customerId)) {
    const c = await mongoose.model('Customer').findOne({ _id: a.customerId, ...orgScope(user) }).select('customerType').lean();
    partyType = partyType || c?.customerType;
  }
  const hasOverride = a.override && a.override.rate !== undefined && a.override.rate !== null && a.override.rate !== '';
  const r = priceLine({
    product,
    ctx: { customerId: a.customerId, partyType, salesType: a.salesType },
    line: { copies: Number(a.quantity), length: a.length, width: a.width, dimUnit: a.dimUnit, unit: a.unit, discountType: a.discountType, discountValue: a.discountValue, rateOverride: hasOverride ? a.override : undefined }
  });
  if (!r.priced) {
    const w = r.warnings[0] || { code: 'NO_RATE', message: `${product.productName} has no rate` };
    throw new UnifiedPricingError(w.message, w.code === 'NO_QUANTITY' ? 'INVALID_QUANTITY' : 'NO_RATE_FOR_QUANTITY', 422, { warnings: r.warnings });
  }
  const denom = r.area ? r.area.total : r.quantity;
  return {
    source: r.snapshot.source, quantity: r.quantity, productId: String(product._id), gstRate: r.gstRate, taxInclusive: r.rateBasis === 'inclusive',
    rate: r.rate, unitPriceExclTax: denom > 0 ? round8(r.taxable / denom) : 0,
    taxable: r.taxable, gst: r.gst + r.cess, total: r.total, discount: r.discount, area: r.area, adjustments: r.adjustments, warnings: r.warnings,
    hsnCode: product.hsnCode, unit: r.unit, productName: product.productName,
    snapshot: { ...r.snapshot, engine: 'product-rate', itemId: String(product._id), itemName: product.productName, quantity: r.quantity, unitPriceExclTax: denom > 0 ? round8(r.taxable / denom) : 0, pricedAt: new Date() }
  };
}

module.exports = { quoteProduct, UnifiedPricingError, round2 };
