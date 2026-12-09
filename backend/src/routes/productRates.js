const express = require('express');
const mongoose = require('mongoose');
const { body, query } = require('express-validator');
const ProductRate = require('../models/ProductRate');
const Customer = require('../models/Customer');
const { validate } = require('../middleware/validate');
const { orgScope } = require('../utils/accessScope');
const { validateRules, UNITS } = require('../utils/productPricing');
const { priceOrderRequest, invalidateProductCache, PricingError } = require('../services/salesOrderPricing');
const { audit } = require('../utils/audit');

const router = express.Router();
const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const productRules = [
  body('materialType').trim().notEmpty().withMessage('Material type is required'),
  body('productName').trim().notEmpty().withMessage('Product name is required'),
  body('unit').optional().isIn(UNITS).withMessage('Choose a valid unit'),
  body('gstRate').optional().isFloat({ min: 0, max: 100 }).withMessage('GST must be 0 to 100%'),
  body('cessRate').optional().isFloat({ min: 0, max: 100 }).withMessage('Cess must be 0 to 100%'),
  body('rules').optional().isArray({ max: 200 }).withMessage('Rules must be a list'),
  body('itemType').optional({ values: 'falsy' }).isIn(['digital', 'flex', 'offset', 'general']).withMessage('Choose a valid item type'),
  body('gsm').optional({ values: 'falsy' }).isFloat({ min: 0, max: 5000 }).withMessage('GSM must be 0 or more'),
  body('sides').optional({ values: 'falsy' }).isIn(['simplex', 'duplex']).withMessage('Sides must be simplex or duplex'),
  body('inventoryItemId').optional({ values: 'falsy' }).isMongoId().withMessage('Choose a valid stock item')
];

// Item attributes of a paper / media product. Only keys present in the request
// are written, so saving a product without them never wipes what is stored.
const TEXT_ATTRS = ['mediaName', 'paperType', 'printSize'];
function attributesOf(b) {
  const f = {};
  for (const k of TEXT_ATTRS) if (b[k] !== undefined) f[k] = String(b[k] || '').trim() || undefined;
  if (b.itemType !== undefined) f.itemType = b.itemType || undefined;
  if (b.gsm !== undefined) f.gsm = b.gsm === '' || b.gsm === null ? undefined : Number(b.gsm);
  if (b.sides !== undefined) f.sides = b.sides || null;
  if (b.inventoryItemId !== undefined) f.inventoryItemId = b.inventoryItemId || null;
  return f;
}

/**
 * The stock item a product sells must be in this business, and one stock item
 * has one active product: the price of a stock item is never a guess between two.
 */
async function checkStockLink(req, inventoryItemId, selfId) {
  if (!inventoryItemId) return null;
  const stock = await mongoose.model('Inventory').exists({ _id: inventoryItemId, ...orgScope(req.user) });
  if (!stock) return { status: 404, code: 'STOCK_ITEM_NOT_FOUND', message: 'Stock item not found' };
  const other = await ProductRate.findOne({ inventoryItemId, isActive: true, ...orgScope(req.user), ...(selfId ? { _id: { $ne: selfId } } : {}) }).select('productName').lean();
  if (other) return { status: 409, code: 'STOCK_ITEM_ALREADY_LINKED', message: `That stock item is already priced by "${other.productName}".` };
  return null;
}

/** A duplicate-key error: the stock link (lost a race with another save) or the product code. */
const duplicateProblem = (error) => (error.keyPattern && error.keyPattern.inventoryItemId
  ? { status: 'error', code: 'STOCK_ITEM_ALREADY_LINKED', message: 'That stock item is already priced by another product.' }
  : { status: 'error', code: 'DUPLICATE_CODE', message: 'Another product already has that product code' });

/** Validates the rule set and that every customer named belongs to this business. */
async function normaliseProduct(req) {
  const gstRate = req.body.taxExempt ? 0 : Number(req.body.gstRate ?? 18);
  const unit = req.body.unit || 'pieces';
  const { rules, errors } = validateRules(req.body.rules || [], { gstRate, unit });
  const ids = rules.map((r) => r.customerId).filter(Boolean).map(String);
  if (ids.some((id) => !mongoose.isValidObjectId(id))) errors.push('A rule names an invalid customer');
  else if (ids.length) {
    const ok = await Customer.countDocuments({ _id: { $in: ids }, ...orgScope(req.user) });
    if (ok !== new Set(ids).size) errors.push('A rule names a customer that is not in this business');
  }
  return { rules, errors, gstRate, unit };
}

const fieldsOf = (b, gstRate, unit) => ({
  materialType: b.materialType, productName: b.productName,
  productCode: b.productCode ? String(b.productCode).trim().toUpperCase() : undefined,
  unit, hsnCode: b.hsnCode || undefined,
  gstRate, taxExempt: !!b.taxExempt, cessRate: b.taxExempt ? 0 : Number(b.cessRate || 0),
  isActive: b.isActive !== false
});

// GET /api/product-rates?search=&materialType=&active=&page=&limit=
// Server-side search and pagination; the rules are only sent with one product.
router.get('/', [
  query('page').optional().isInt({ min: 1 }), query('limit').optional().isInt({ min: 1, max: 100 })
], validate, async (req, res) => {
  try {
    const page = Number(req.query.page) || 1;
    const limit = Number(req.query.limit) || 25;
    const filter = { ...orgScope(req.user) };
    if (req.query.materialType && req.query.materialType !== 'all') filter.materialType = req.query.materialType;
    if (req.query.active === 'true') filter.isActive = true;
    if (req.query.search) {
      const rx = new RegExp(escapeRegex(String(req.query.search).trim()), 'i');
      filter.$or = [{ productName: rx }, { productCode: rx }];
    }
    const [products, total] = await Promise.all([
      ProductRate.find(filter).select('-rules').sort({ materialType: 1, productName: 1 }).skip((page - 1) * limit).limit(limit).lean(),
      ProductRate.countDocuments(filter)
    ]);
    res.json({ status: 'success', data: { products, pagination: { page, limit, total, pages: Math.ceil(total / limit) } } });
  } catch (error) {
    console.error('List product rates error:', error);
    res.status(500).json({ status: 'error', message: 'Server error while loading products' });
  }
});

// POST /api/product-rates/quote { productId, customerId?, quantity, length?, width?, dimUnit?, salesType?, discountType?, discountValue?, override? }
// The one price for a product, from the same engine every document uses (services/unifiedPricing.js).
router.post('/quote', async (req, res) => {
  try {
    const { userCan } = require('../middleware/requirePermission');
    const unified = require('../services/unifiedPricing');
    const b = req.body || {};
    let override = null;
    if (b.override && b.override.rate !== undefined && b.override.rate !== '') {
      if (!(userCan(req.user, 'Pricing Master: Override Price') || userCan(req.user, 'Sales Orders: Override Rate') || userCan(req.user, 'Product Rates: Create & Edit'))) {
        return res.status(403).json({ status: 'error', code: 'OVERRIDE_NOT_ALLOWED', message: 'You are not allowed to override prices.' });
      }
      if (String(b.override.reason || '').trim().length < 3) return res.status(400).json({ status: 'error', code: 'OVERRIDE_REASON_REQUIRED', message: 'Give a reason for the price override' });
      override = b.override;
    }
    const q = await unified.quoteProduct({ user: req.user, productId: b.productId, customerId: b.customerId, partyType: b.partyType, salesType: b.salesType, quantity: b.quantity, length: b.length, width: b.width, dimUnit: b.dimUnit, discountType: b.discountType, discountValue: b.discountValue, override });
    res.json({ status: 'success', data: q });
  } catch (error) {
    if (error instanceof require('../services/unifiedPricing').UnifiedPricingError) return res.status(error.status).json({ status: 'error', code: error.code, message: error.message, details: error.details });
    console.error('Quote product error:', error);
    res.status(500).json({ status: 'error', message: 'Server error while pricing' });
  }
});

// GET /api/product-rates/material-types — for the filter
router.get('/material-types', async (req, res) => {
  try {
    res.json({ status: 'success', data: { materialTypes: (await ProductRate.distinct('materialType', orgScope(req.user))).sort() } });
  } catch (error) {
    res.status(500).json({ status: 'error', message: 'Server error while loading material types' });
  }
});

// POST /api/product-rates/price — the server's price for an order as typed so
// far (same code as saving). Lines without a rate come back as warnings.
router.post('/price', async (req, res) => {
  try {
    const out = await priceOrderRequest(req.user, req.body);
    res.json({
      status: 'success',
      data: {
        partyType: out.partyType, salesType: out.salesType, isInterState: out.isInterState, customerState: out.customerStateName,
        lines: out.lines.map((l) => ({ ...l.result, snapshot: undefined, snapshotSummary: l.result.snapshot && { rule: l.result.snapshot.rule, slab: l.result.snapshot.slab } })),
        totals: out.totals,
        gstWarnings: out.gstWarnings, hsnWarnings: out.hsnWarnings
      }
    });
  } catch (error) {
    if (error instanceof PricingError) return res.status(error.status).json({ status: 'error', code: error.code, message: error.message });
    console.error('Price order error:', error);
    res.status(500).json({ status: 'error', message: 'Server error while pricing the order' });
  }
});

router.get('/:id', async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ status: 'error', message: 'Product not found' });
    const product = await ProductRate.findOne({ _id: req.params.id, ...orgScope(req.user) }).lean();
    if (!product) return res.status(404).json({ status: 'error', message: 'Product not found' });
    res.json({ status: 'success', data: { product } });
  } catch (error) {
    res.status(500).json({ status: 'error', message: 'Server error while loading the product' });
  }
});

router.post('/', productRules, validate, async (req, res) => {
  try {
    const { rules, errors, gstRate, unit } = await normaliseProduct(req);
    if (errors.length) return res.status(400).json({ status: 'error', code: 'INVALID_RATES', message: errors[0], errors });
    const attrs = attributesOf(req.body);
    const linkProblem = await checkStockLink(req, attrs.inventoryItemId);
    if (linkProblem) return res.status(linkProblem.status).json({ status: 'error', code: linkProblem.code, message: linkProblem.message });
    const product = await ProductRate.create({ ...fieldsOf(req.body, gstRate, unit), ...attrs, rules, userId: req.user._id, updatedBy: req.user._id, ...(req.user.dataScope && { dataScope: req.user.dataScope }) });
    invalidateProductCache(req.user);
    audit(req, { action: 'Product Rate Created', entityType: 'product_rate', entityId: product._id, entityName: product.productName, actionType: 'create', after: { rules: rules.length } });
    res.status(201).json({ status: 'success', data: { product } });
  } catch (error) {
    if (error.code === 11000) return res.status(409).json(duplicateProblem(error));
    console.error('Create product rate error:', error);
    res.status(500).json({ status: 'error', message: 'Server error while saving the product' });
  }
});

router.put('/:id', productRules, validate, async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ status: 'error', message: 'Product not found' });
    const existing = await ProductRate.findOne({ _id: req.params.id, ...orgScope(req.user) });
    if (!existing) return res.status(404).json({ status: 'error', message: 'Product not found' });
    const { rules, errors, gstRate, unit } = await normaliseProduct(req);
    if (errors.length) return res.status(400).json({ status: 'error', code: 'INVALID_RATES', message: errors[0], errors });
    const before = { rules: existing.rules.length, gstRate: existing.gstRate };
    const attrs = attributesOf(req.body);
    // A product that stays active keeps its stock link unique; deactivating frees the link.
    if (attrs.inventoryItemId !== undefined || (req.body.isActive !== false && !existing.isActive)) {
      const linkProblem = await checkStockLink(req, req.body.isActive === false ? null : (attrs.inventoryItemId !== undefined ? attrs.inventoryItemId : existing.inventoryItemId), existing._id);
      if (linkProblem) return res.status(linkProblem.status).json({ status: 'error', code: linkProblem.code, message: linkProblem.message });
    }
    existing.set({ ...fieldsOf(req.body, gstRate, unit), ...attrs, rules, updatedBy: req.user._id });
    await existing.save();
    invalidateProductCache(req.user);
    // Rate changes never touch saved orders: they keep their own pricing snapshot.
    audit(req, { action: 'Product Rate Updated', entityType: 'product_rate', entityId: existing._id, entityName: existing.productName, actionType: 'update', before, after: { rules: rules.length, gstRate }, severity: 'medium' });
    res.json({ status: 'success', data: { product: existing } });
  } catch (error) {
    if (error.code === 11000) return res.status(409).json(duplicateProblem(error));
    console.error('Update product rate error:', error);
    res.status(500).json({ status: 'error', message: 'Server error while saving the product' });
  }
});

// DELETE deactivates: past orders keep their snapshot, and the product can be restored with PUT isActive.
router.delete('/:id', async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ status: 'error', message: 'Product not found' });
    const product = await ProductRate.findOneAndUpdate({ _id: req.params.id, ...orgScope(req.user) }, { $set: { isActive: false, updatedBy: req.user._id } }, { new: true });
    if (!product) return res.status(404).json({ status: 'error', message: 'Product not found' });
    invalidateProductCache(req.user);
    audit(req, { action: 'Product Rate Deactivated', entityType: 'product_rate', entityId: product._id, entityName: product.productName, actionType: 'update', severity: 'medium' });
    res.json({ status: 'success', message: `${product.productName} was deactivated. Existing orders keep their prices.`, data: { product } });
  } catch (error) {
    res.status(500).json({ status: 'error', message: 'Server error while deactivating the product' });
  }
});

module.exports = router;
