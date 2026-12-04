const mongoose = require('mongoose');
const Customer = require('../models/Customer');
const ProductRate = require('../models/ProductRate');
const Quotation = require('../models/Quotation');
const HsnDefault = require('../models/HsnDefault');
const { businessSettings } = require('../utils/businessSettings');
const { orgScope } = require('../utils/accessScope');
const { userCan } = require('../middleware/requirePermission');
const { stateCodeOf, stateName } = require('../utils/gstStates');
const pricing = require('../utils/productPricing');
const { determinePlace } = require('../utils/gstPlace');

class PricingError extends Error {
  constructor(status, message, code, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/*
  Short-lived cache of product rate documents, so typing a quantity does not
  re-read the master on every keystroke. Writes to the master clear the
  business's entries at once (invalidateProductCache); saving an order always
  reads fresh (fresh: true), so a stale cache can only affect a preview, and
  only for a few seconds on another server process.
*/
const CACHE_MS = 15 * 1000;
const cache = new Map(); // `${scopeKey}:${productId}` -> { at, doc }
const scopeKey = (user) => user.dataScope || String(user._id);
function invalidateProductCache(user) {
  const prefix = `${scopeKey(user)}:`;
  for (const k of cache.keys()) if (k.startsWith(prefix)) cache.delete(k);
}

async function loadProducts(user, ids, { fresh = false } = {}) {
  const wanted = [...new Set(ids.map(String))];
  const found = new Map();
  const missing = [];
  for (const id of wanted) {
    const hit = !fresh && cache.get(`${scopeKey(user)}:${id}`);
    if (hit && Date.now() - hit.at < CACHE_MS) found.set(id, hit.doc);
    else missing.push(id);
  }
  if (missing.length) {
    const docs = await ProductRate.find({ _id: { $in: missing.filter((i) => mongoose.isValidObjectId(i)) }, ...orgScope(user) }).lean();
    for (const d of docs) {
      found.set(String(d._id), d);
      cache.set(`${scopeKey(user)}:${d._id}`, { at: Date.now(), doc: d });
    }
  }
  return found;
}

/** The business's state code, from its GSTIN, or the state in its address. */
async function companyStateCode(user) {
  const s = await businessSettings(user);
  return stateCodeOf(s.gstNumber) || stateCodeOf(s.companyAddress?.state);
}

/**
 * Prices a whole order on the server: resolves the customer (party type, state,
 * GSTIN), every product's rule and slab, applies discounts / overrides the
 * user is allowed to give, and totals the order. Used by the preview endpoint
 * and by saving an order (with fresh:true), so the two cannot disagree.
 *
 * body: { customerId?, partyType?, salesType, lines[], otherCharges[], isInterState?, advance? }
 * Throws PricingError for things the caller must fix (not for "no rate", which
 * comes back as a line warning so the form can show it).
 */
async function priceOrderRequest(user, body, { fresh = false } = {}) {
  let customer = null;
  if (body.customerId) {
    if (!mongoose.isValidObjectId(body.customerId)) throw new PricingError(400, 'Choose a valid customer', 'BAD_CUSTOMER');
    customer = await Customer.findOne({ _id: body.customerId, ...orgScope(user) }).lean();
    if (!customer) throw new PricingError(404, 'Customer not found', 'CUSTOMER_NOT_FOUND');
  }
  const partyType = customer?.customerType || body.partyType || undefined;
  const salesType = body.salesType ? String(body.salesType).trim() : undefined;
  const lines = Array.isArray(body.lines) ? body.lines : [];
  if (lines.length > 100) throw new PricingError(400, 'An order can have at most 100 lines', 'TOO_MANY_LINES');

  // Lines taken from an approved quotation keep the quoted rate, quantity cap
  // and (shared) discount. The client only names the quotation line; the rate
  // always comes from the stored quotation, never from the request.
  let quotation = null;
  const quotedByLine = new Map();
  const sharedDiscount = new Set();
  if (body.quotationId) {
    if (!mongoose.isValidObjectId(body.quotationId)) throw new PricingError(400, 'Invalid quotation', 'BAD_QUOTATION');
    quotation = await Quotation.findOne({ _id: body.quotationId, ...orgScope(user) }).lean();
    if (!quotation) throw new PricingError(404, 'Quotation not found', 'QUOTATION_NOT_FOUND');
    if (customer && String(quotation.customer_id) !== String(customer._id)) throw new PricingError(400, 'The quotation belongs to a different customer', 'QUOTATION_CUSTOMER');
    if (['rejected', 'expired', 'cancelled'].includes(quotation.status)) throw new PricingError(409, `A ${quotation.status} quotation cannot be converted`, 'QUOTATION_CLOSED');
    const items = quotation.items || [];
    const linkedValue = [];
    lines.forEach((raw, i) => {
      const idx = raw.quotationLine;
      if (idx === undefined || idx === null || idx === '') return;
      const item = items[Number(idx)];
      if (!item) throw new PricingError(400, `Line ${i + 1}: that quotation line does not exist`, 'QUOTATION_LINE');
      if (Number(raw.copies) > Number(item.quantity) && !userCan(user, 'Sales Orders: Override Rate')) {
        throw new PricingError(400, `Line ${i + 1}: ${raw.copies} is more than the ${item.quantity} quoted on ${quotation.quotationNumber}`, 'QUANTITY_EXCEEDS_QUOTATION');
      }
      quotedByLine.set(i, { hsnCode: item.hsn_code || undefined, number: quotation.quotationNumber, quotationId: quotation._id, lineIndex: Number(idx), rate: item.unit_price, quantity: item.quantity });
      linkedValue.push({ i, value: Number(raw.copies) * Number(item.unit_price) });
    });
    // The quotation's discount is shared over its lines by value, as an amount.
    const disc = Number(quotation.discount_amount) || 0;
    const total = linkedValue.reduce((s, x) => s + x.value, 0);
    if (disc > 0 && total > 0 && linkedValue.length === items.length) {
      let left = disc;
      linkedValue.forEach((x, n) => {
        const share = n === linkedValue.length - 1 ? left : pricing.round2((disc * x.value) / total);
        left = pricing.round2(left - share);
        lines[x.i] = { ...lines[x.i], discountType: 'amount', discountValue: share };
        sharedDiscount.add(x.i);
      });
    }
  }

  const products = await loadProducts(user, lines.map((l) => l.productId).filter(Boolean), { fresh });
  const canDiscount = userCan(user, 'Sales Orders: Apply Discount');
  const canOverride = userCan(user, 'Sales Orders: Override Rate');

  const priced = lines.map((raw, i) => {
    const product = raw.productId ? products.get(String(raw.productId)) : null;
    if (raw.productId && (!product || product.isActive === false)) {
      throw new PricingError(400, `Line ${i + 1}: the product is not available`, 'PRODUCT_NOT_FOUND');
    }
    if (Number(raw.discountValue) > 0 && !canDiscount && !sharedDiscount.has(i)) {
      throw new PricingError(403, `Line ${i + 1}: you are not allowed to give a discount`, 'DISCOUNT_NOT_ALLOWED');
    }
    const quoted = quotedByLine.get(i) || null;
    const hasOverride = !quoted && raw.rateOverride && raw.rateOverride.rate !== undefined && raw.rateOverride.rate !== null && raw.rateOverride.rate !== '';
    if (hasOverride) {
      if (!canOverride) throw new PricingError(403, `Line ${i + 1}: you are not allowed to change the rate`, 'OVERRIDE_NOT_ALLOWED');
      if (!String(raw.rateOverride.reason || '').trim()) throw new PricingError(400, `Line ${i + 1}: give a reason for changing the rate`, 'OVERRIDE_REASON_REQUIRED');
    }
    const result = pricing.priceLine({ product, ctx: { customerId: customer?._id, partyType, salesType }, line: { ...raw, quoted } });
    if (result.snapshot && result.snapshot.override) {
      result.snapshot.override = { ...result.snapshot.override, by: user._id, byName: user.fullName };
    }
    return { raw, product, result, quotedHsn: quoted?.hsnCode };
  });

  // HSN/SAC of each line: the quotation's, else the product's, else the category default. Never a universal code.
  const defaults = new Map((await HsnDefault.find(orgScope(user)).lean()).map((d) => [d.categoryKey, d.code]));
  const hsnWarnings = [];
  priced.forEach((p, i) => {
    p.hsnCode = p.quotedHsn || p.product?.hsnCode || defaults.get(HsnDefault.keyOf(p.product?.materialType)) || '';
    if (!p.hsnCode) hsnWarnings.push({ code: 'HSN_MISSING', line: i + 1, message: `Line ${i + 1}: no HSN/SAC code for ${p.product?.productName || 'this product'}. Set one on the product or as a category default.` });
  });

  // Inter-state: the customer's GSTIN/state against the business's. Unknown
  // on either side means the caller's explicit choice, else intra-state.
  const settings = await businessSettings(user);
  const place = determinePlace({
    supplierState: settings.gstNumber || settings.companyAddress?.state, customer: customer || {},
    explicitPlace: body.customerState, explicitInterState: typeof body.isInterState === 'boolean' ? body.isInterState : undefined
  });
  const customerState = place.placeOfSupply;
  const isInterState = place.isInterState;

  const totals = pricing.priceOrder({
    lines: priced.map((p) => p.result),
    otherCharges: body.otherCharges,
    isInterState,
    advance: body.advance
  });
  return { customer, partyType, salesType, customerState, customerStateName: stateName(customerState), isInterState, gstWarnings: place.warnings, hsnWarnings, lines: priced, totals };
}

module.exports = { priceOrderRequest, invalidateProductCache, loadProducts, PricingError };
