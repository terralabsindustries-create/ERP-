'use strict';

/**
 * What one stock item (paper, board, stickers…) sells for at a quantity.
 *
 * Four numbers are kept apart and never stand in for each other:
 *   Inventory.quantity       how much is on the shelf (changed only by stock movements)
 *   Inventory.unitCost       what was paid for it (purchase price; never a sale rate)
 *   Inventory.sellingPrice   the flat rate for one unit when nothing better is set
 *   ProductRate slabs        quantity-based selling rates, found through ProductRate.inventoryItemId
 *
 * Order of choice, first that applies:
 *   1 the active product (Product Rates) linked to this stock item: customer rule,
 *     customer type, then the product's own slabs, priced by services/unifiedPricing
 *   2 the stock item's flat sellingPrice
 *   3 the stock item's purchase price (unitCost), flagged, because older documents
 *     did this when no selling price was set
 *
 * A linked product that has no rate for the quantity is an error, not a silent
 * fall back to a different price. This only quotes: it never changes stock.
 * Stock leaves when the invoice (or counter job) is saved, by item name, in
 * services/InventoryService.js, exactly as before.
 */
const mongoose = require('mongoose');
const { orgScope } = require('../utils/accessScope');
const unified = require('./unifiedPricing');
const { lineAmounts } = require('./pricingService');

class StockPricingError extends Error {
  constructor(message, code, status = 400, details) { super(message); this.code = code; this.status = status; this.details = details; }
}

const round4 = (n) => Math.round((Number(n) + Number.EPSILON) * 10000) / 10000;

async function quoteStockItem({ user, inventoryId, customerId, quantity }) {
  if (!mongoose.isValidObjectId(inventoryId)) throw new StockPricingError('Choose a stock item', 'STOCK_ITEM_REQUIRED');
  const qty = Number(quantity);
  if (!Number.isFinite(qty) || qty <= 0) throw new StockPricingError('Quantity must be more than 0', 'INVALID_QUANTITY');
  const Inventory = mongoose.model('Inventory');
  const item = await Inventory.findOne({ _id: inventoryId, ...orgScope(user) }).lean();
  if (!item) throw new StockPricingError('Stock item not found', 'STOCK_ITEM_NOT_FOUND', 404);
  if (item.status && item.status !== 'active') throw new StockPricingError(`${item.name} is not an active stock item`, 'STOCK_ITEM_INACTIVE', 409);

  const stock = { inventoryId: String(item._id), itemName: item.name, unit: item.unit, available: item.quantity, enough: item.quantity >= qty };

  const products = await mongoose.model('ProductRate').find({ inventoryItemId: item._id, isActive: true, ...orgScope(user) }).select('_id').limit(2).lean();
  if (products.length === 1) {
    let q;
    try { q = await unified.quoteProduct({ user, productId: products[0]._id, customerId, quantity: qty }); }
    catch (e) { if (e instanceof unified.UnifiedPricingError) throw new StockPricingError(e.message, e.code, e.status, e.details); throw e; }
    return { ...stock, quantity: qty, source: q.source, rate: q.rate, unitPriceExclTax: q.unitPriceExclTax, gstRate: q.gstRate, taxInclusive: q.taxInclusive, taxable: q.taxable, gst: q.gst, total: q.total, productRateId: q.productId, productName: q.productName, hsnCode: q.hsnCode || item.hsnCode || '', priceUnit: q.unit, warnings: q.warnings || [] };
  }

  const warnings = products.length > 1 ? [{ code: 'AMBIGUOUS_PRODUCT_LINK', message: `More than one active product is linked to ${item.name}; the stock item's own selling price was used.` }] : [];
  const hasSelling = Number(item.sellingPrice) > 0;
  const rate = round4(hasSelling ? item.sellingPrice : item.unitCost || 0);
  if (!hasSelling) warnings.push({ code: 'NO_SELLING_PRICE', message: `${item.name} has no selling price; its purchase price is shown. Set a selling price or a rate in Product Rates.` });
  const gstRate = Number.isFinite(Number(item.gstRate)) ? Number(item.gstRate) : 0;
  const a = lineAmounts({ quantity: qty, rate, gstRate, taxInclusive: false });
  return { ...stock, quantity: qty, source: hasSelling ? 'stock_selling_price' : 'stock_purchase_cost', rate, unitPriceExclTax: rate, gstRate, taxInclusive: false, taxable: a.taxable, gst: a.gst, total: a.total, productRateId: null, hsnCode: item.hsnCode || '', priceUnit: item.unit, warnings };
}

module.exports = { quoteStockItem, StockPricingError };
