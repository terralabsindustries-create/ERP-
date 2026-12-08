const express = require('express');
const mongoose = require('mongoose');
const { orgScope } = require('../utils/accessScope');

const { idempotent } = require('../middleware/idempotency');

const router = express.Router();
const Inventory = require('../models/Inventory');
const ActivityLog = require('../models/ActivityLog');
const { protect } = require('../middleware/auth');
const { requirePermission, userCan } = require('../middleware/requirePermission');
const InventoryMovement = require('../models/InventoryMovement');
const InventoryService = require('../services/InventoryService');
const { inTransaction } = require('../utils/transactions');

// Apply auth middleware to all routes
router.use(protect);

/*
  "Inventory: View Cost". Purchase costs are hidden from logins that work in
  Inventory without that action. Logins that reach the item list from billing
  or jobs (Invoicing, Quotations, Jobs, Purchase Bills, Counter jobs) keep the
  item rate, because they price lines from it.
*/
const COST_KEYS = new Set(['unitCost', 'totalValue', 'avgUnitCost', 'minValue', 'maxValue', 'totalCost', 'totalValueMoved', 'valueChange']);
const PRICING_MODULES = ['Invoicing', 'Quotations', 'Jobs', 'Purchase Bills', 'Walk-In Jobs'];
const canSeeCost = (user) => userCan(user, 'Inventory: View Cost') || PRICING_MODULES.some((m) => userCan(user, m));
const stripCosts = (value) => {
  if (Array.isArray(value)) return value.map(stripCosts);
  if (value && typeof value === 'object' && !(value instanceof Date) && !(value instanceof mongoose.Types.ObjectId) && !Buffer.isBuffer(value)) {
    const plain = typeof value.toJSON === 'function' ? value.toJSON() : value;
    return Object.fromEntries(Object.entries(plain).filter(([k]) => !COST_KEYS.has(k)).map(([k, v]) => [k, stripCosts(v)]));
  }
  return value;
};
router.use((req, res, next) => {
  if (canSeeCost(req.user)) return next();
  const json = res.json.bind(res);
  res.json = (body) => json(stripCosts(body));
  next();
});

// GET /api/inventory - Get all inventory items for user's dataScope
router.get('/', async (req, res) => {
  try {
    const { category, status, search } = req.query;

    // Build query with dataScope or userId filtering
    let query = req.user.dataScope
      ? { dataScope: req.user.dataScope }
      : { userId: req.user._id };

    // Add filters
    if (category && category !== 'all') {
      query.category = category;
    }
    if (status && status !== 'all') {
      query.status = status;
    }
    if (search) {
      query.$or = [
        { name: { $regex: search, $options: 'i' } },
        { sku: { $regex: search, $options: 'i' } },
        { description: { $regex: search, $options: 'i' } }
      ];
    }

    const inventory = await Inventory.find(query).sort({ createdAt: -1 });
    res.json({ success: true, data: inventory });
  } catch (error) {
    console.error('Error fetching inventory:', error);
    res.status(500).json({ success: false, message: 'Failed to fetch inventory' });
  }
});

// GET /api/inventory/stats - Get inventory statistics for user's dataScope
router.get('/stats', async (req, res) => {
  try {
    // Build query with dataScope or userId filtering
    const query = req.user.dataScope
      ? { dataScope: req.user.dataScope, status: 'active' }
      : { userId: req.user._id, status: 'active' };

    const [totalItems, lowStockItems, criticalItems, totalValue] = await Promise.all([
      Inventory.countDocuments(query),
      Inventory.getLowStockItems(orgScope(req.user)),
      Inventory.getCriticalStockItems(orgScope(req.user)),
      Inventory.getTotalValue(orgScope(req.user))
    ]);

    res.json({
      success: true,
      data: {
        totalItems,
        lowStockItems: lowStockItems.length,
        criticalItems: criticalItems.length,
        totalValue: totalValue[0]?.totalValue || 0
      }
    });
  } catch (error) {
    console.error('Error fetching inventory stats:', error);
    res.status(500).json({ success: false, message: 'Failed to fetch inventory stats' });
  }
});

// GET /api/inventory/analytics - Get comprehensive inventory analytics for user's dataScope
router.get('/analytics', async (req, res) => {
  try {
    const { category } = req.query;

    // Build query with dataScope or userId filtering
    const filterQuery = req.user.dataScope
      ? { dataScope: req.user.dataScope }
      : { userId: req.user._id };

    const [analytics, categoryDistribution, topMovingItems, trends, categoryAnalytics] = await Promise.all([
      Inventory.getInventoryAnalytics(filterQuery),
      Inventory.getCategoryDistribution(filterQuery),
      Inventory.getTopMovingItems(filterQuery, 10),
      Inventory.getInventoryTrends(filterQuery, 30),
      Inventory.getCategoryAnalytics(filterQuery, category)
    ]);

    res.json({
      success: true,
      data: {
        analytics: analytics[0] || {
          totalItems: 0,
          totalValue: 0,
          totalQuantity: 0,
          avgUnitCost: 0,
          lowStockCount: 0,
          criticalStockCount: 0
        },
        categoryDistribution,
        categoryAnalytics,
        topMovingItems,
        trends
      }
    });
  } catch (error) {
    console.error('Error fetching inventory analytics:', error);
    res.status(500).json({ success: false, message: 'Failed to fetch inventory analytics' });
  }
});

// GET /api/inventory/reports/low-stock - Get low stock report for user's dataScope
router.get('/reports/low-stock', async (req, res) => {
  try {
    const { category } = req.query;

    // Build query with dataScope or userId filtering
    const query = req.user.dataScope
      ? { dataScope: req.user.dataScope }
      : { userId: req.user._id };

    let lowStockItems = await Inventory.find({
      ...query,
      $expr: { $lte: ['$quantity', '$minStockLevel'] }
    });

    // Filter by category if specified
    if (category && category !== 'all') {
      lowStockItems = lowStockItems.filter(item => item.category === category);
    }

    res.json({
      success: true,
      data: {
        items: lowStockItems,
        count: lowStockItems.length,
        totalValue: lowStockItems.reduce((sum, item) => sum + (item.quantity * item.unitCost), 0),
        byCategory: {
          Numbers: lowStockItems.filter(item => item.category === 'Numbers').length,
          'Square Feet': lowStockItems.filter(item => item.category === 'Square Feet').length
        }
      }
    });
  } catch (error) {
    console.error('Error fetching low stock report:', error);
    res.status(500).json({ success: false, message: 'Failed to fetch low stock report' });
  }
});

// GET /api/inventory/reports/critical-stock - Get critical stock report for user's dataScope
router.get('/reports/critical-stock', async (req, res) => {
  try {
    const { category } = req.query;

    // Build query with dataScope or userId filtering
    const query = req.user.dataScope
      ? { dataScope: req.user.dataScope }
      : { userId: req.user._id };

    let criticalItems = await Inventory.find({
      ...query,
      $expr: { $lte: ['$quantity', { $divide: ['$minStockLevel', 2] }] }
    });

    // Filter by category if specified
    if (category && category !== 'all') {
      criticalItems = criticalItems.filter(item => item.category === category);
    }

    res.json({
      success: true,
      data: {
        items: criticalItems,
        count: criticalItems.length,
        totalValue: criticalItems.reduce((sum, item) => sum + (item.quantity * item.unitCost), 0),
        byCategory: {
          Numbers: criticalItems.filter(item => item.category === 'Numbers').length,
          'Square Feet': criticalItems.filter(item => item.category === 'Square Feet').length
        }
      }
    });
  } catch (error) {
    console.error('Error fetching critical stock report:', error);
    res.status(500).json({ success: false, message: 'Failed to fetch critical stock report' });
  }
});

// GET /api/inventory/reports/valuation - Get inventory valuation report for user's dataScope
router.get('/reports/valuation', async (req, res) => {
  try {
    const { category } = req.query;

    // Build match query with dataScope or userId filtering
    let matchQuery = req.user.dataScope
      ? { dataScope: req.user.dataScope, status: 'active' }
      : { userId: req.user._id, status: 'active' };

    if (category && category !== 'all') {
      matchQuery.category = category;
    }

    const valuation = await Inventory.aggregate([
      { $match: matchQuery },
      {
        $group: {
          _id: '$category',
          count: { $sum: 1 },
          totalQuantity: { $sum: '$quantity' },
          totalValue: { $sum: { $multiply: ['$quantity', '$unitCost'] } },
          avgUnitCost: { $avg: '$unitCost' },
          minValue: { $min: { $multiply: ['$quantity', '$unitCost'] } },
          maxValue: { $max: { $multiply: ['$quantity', '$unitCost'] } },
          unit: { $first: '$unit' }
        }
      },
      { $sort: { totalValue: -1 } }
    ]);

    const totalValuation = valuation.reduce((sum, cat) => sum + cat.totalValue, 0);

    res.json({
      success: true,
      data: {
        valuation,
        totalValuation,
        summary: {
          totalCategories: valuation.length,
          totalItems: valuation.reduce((sum, cat) => sum + cat.count, 0),
          totalQuantity: valuation.reduce((sum, cat) => sum + cat.totalQuantity, 0)
        }
      }
    });
  } catch (error) {
    console.error('Error fetching valuation report:', error);
    res.status(500).json({ success: false, message: 'Failed to fetch valuation report' });
  }
});

// GET /api/inventory/reports/movement-summary - Get movement summary
router.get('/reports/movement-summary', async (req, res) => {
  try {
    const { days = 30, category } = req.query;

    const since = new Date(Date.now() - (Number(days) || 30) * 864e5);
    const match = { ...(await InventoryService.movementScope(req.user)), createdAt: { $gte: since } };
    if (category && category !== 'all') {
      const ids = await Inventory.find({ ...InventoryService.itemScope(req.user), category }).distinct('_id');
      match.inventoryItem = { $in: ids };
    }
    const byType = await InventoryMovement.aggregate([
      { $match: match },
      { $group: { _id: '$movementType', count: { $sum: 1 }, quantity: { $sum: '$quantity' }, value: { $sum: '$totalCost' } } }
    ]);
    res.json({
      success: true,
      data: {
        period: `${Number(days) || 30} days`,
        category: category || 'all',
        summary: {
          totalMovements: byType.reduce((s, r) => s + r.count, 0),
          totalQuantityMoved: byType.reduce((s, r) => s + r.quantity, 0),
          totalValueMoved: byType.reduce((s, r) => s + r.value, 0),
          movementTypes: Object.fromEntries(byType.map((r) => [r._id, { count: r.count, quantity: r.quantity }]))
        }
      }
    });
  } catch (error) {
    console.error('Error fetching movement summary:', error);
    res.status(500).json({ success: false, message: 'Failed to fetch movement summary' });
  }
});

// GET /api/inventory/reports/category-comparison - Get category comparison report for user's dataScope
router.get('/reports/category-comparison', async (req, res) => {
  try {
    // Build match query with dataScope or userId filtering
    let matchQuery = req.user.dataScope
      ? { dataScope: req.user.dataScope, status: 'active' }
      : { userId: req.user._id, status: 'active' };

    const comparison = await Inventory.aggregate([
      { $match: matchQuery },
      {
        $group: {
          _id: '$category',
          totalItems: { $sum: 1 },
          totalQuantity: { $sum: '$quantity' },
          totalValue: { $sum: { $multiply: ['$quantity', '$unitCost'] } },
          avgUnitCost: { $avg: '$unitCost' },
          lowStockItems: {
            $sum: {
              $cond: [{ $lte: ['$quantity', '$minStockLevel'] }, 1, 0]
            }
          },
          criticalStockItems: {
            $sum: {
              $cond: [{ $lte: ['$quantity', { $divide: ['$minStockLevel', 2] }] }, 1, 0]
            }
          },
          unit: { $first: '$unit' }
        }
      },
      { $sort: { totalValue: -1 } }
    ]);

    res.json({
      success: true,
      data: {
        comparison,
        timestamp: new Date()
      }
    });
  } catch (error) {
    console.error('Error fetching category comparison:', error);
    res.status(500).json({ success: false, message: 'Failed to fetch category comparison' });
  }
});

// GET /api/inventory/:id - Get specific inventory item
// GET /api/inventory/movements - stock in/out history of the business
//   ?item=<id>&type=sale|purchase|adjustment|return|damage&from=&to=&page=&limit=
router.get('/movements', async (req, res) => {
  try {
    const { item, type, from, to } = req.query;
    if (item && !mongoose.isValidObjectId(item)) return res.status(400).json({ success: false, message: 'Invalid item' });
    if (type && !InventoryMovement.schema.path('movementType').enumValues.includes(type)) return res.status(400).json({ success: false, message: 'Invalid movement type' });
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 25, 1), 100);
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const toDate = to && /^\d{4}-\d{2}-\d{2}$/.test(to) ? new Date(new Date(`${to}T00:00:00`).getTime() + 864e5 - 1) : to;
    const { movements, total } = await InventoryService.getMovementHistory(req.user, {
      inventoryItemId: item,
      movementType: type,
      startDate: from || undefined,
      endDate: toDate || undefined,
      limit,
      skip: (page - 1) * limit,
      withTotal: true
    });
    res.json({ success: true, data: { movements, pagination: { page, limit, total, pages: Math.ceil(total / limit) } } });
  } catch (error) {
    console.error('Error fetching stock movements:', error);
    res.status(500).json({ success: false, message: 'Failed to fetch stock movements' });
  }
});

// POST /api/inventory/quote { inventoryId, quantity, customerId? }
// The selling rate of a stock item at a quantity (see services/stockPricing.js).
// Read-only: it prices, it never moves stock.
router.post('/quote', async (req, res) => {
  try {
    const { quoteStockItem, StockPricingError } = require('../services/stockPricing');
    try {
      const data = await quoteStockItem({ user: req.user, inventoryId: req.body?.inventoryId, customerId: req.body?.customerId, quantity: req.body?.quantity });
      return res.json({ success: true, status: 'success', data });
    } catch (e) {
      if (e instanceof StockPricingError) return res.status(e.status).json({ success: false, status: 'error', code: e.code, message: e.message, details: e.details });
      throw e;
    }
  } catch (error) {
    console.error('Stock quote error:', error);
    res.status(500).json({ success: false, status: 'error', message: 'Server error while pricing the stock item' });
  }
});

router.get('/:id', async (req, res) => {
  try {
    // Build query with dataScope or userId filtering
    const findQuery = req.user.dataScope
      ? { _id: req.params.id, dataScope: req.user.dataScope }
      : { _id: req.params.id, userId: req.user._id };

    const item = await Inventory.findOne(findQuery);
    if (!item) {
      return res.status(404).json({ success: false, message: 'Inventory item not found' });
    }
    res.json({ success: true, data: item });
  } catch (error) {
    console.error('Error fetching inventory item:', error);
    res.status(500).json({ success: false, message: 'Failed to fetch inventory item' });
  }
});

// POST /api/inventory - Create new inventory item
router.post('/', requirePermission('Inventory: Create & Edit'), async (req, res) => {
  try {
    if (req.body.hsnCode && req.body.sacCode) {
      return res.status(400).json({ success: false, message: 'Choose either an HSN code or a SAC code' });
    }
    if (req.body.hsnCode) req.body.sacCode = '';
    if (req.body.sacCode) req.body.hsnCode = '';
    const inventoryData = {
      ...req.body,
      userId: req.user._id
    };

    // Add dataScope if user has it (post-migration), otherwise skip
    if (req.user.dataScope) {
      inventoryData.dataScope = req.user.dataScope;
    }

    // Auto-generate SKU if not provided
    if (!inventoryData.sku) {
      const timestamp = Date.now().toString().slice(-6);
      const randomStr = Math.random().toString(36).substring(2, 5).toUpperCase();
      // The business's item-code prefix (Settings → Document numbering; STK- by
      // default, so item codes no longer look like invoice numbers). Codes
      // already given are never changed.
      const numbering = await require('../models/DocumentNumbering').findOne(req.user.dataScope ? { dataScope: req.user.dataScope } : { userId: req.user._id }).lean().catch(() => null);
      inventoryData.sku = `${numbering?.stockItemPrefix || 'STK-'}${timestamp}-${randomStr}`;
    }

    const item = new Inventory(inventoryData);
    await item.save();

    ActivityLog.logActivity({
      action: 'Inventory Item Created',
      description: `Inventory item ${item.name} was created`,
      entityType: 'inventory',
      entityId: item._id,
      entityName: item.name,
      performedBy: req.user._id,
      performedByName: req.user.fullName,
      actionType: 'create',
      severity: 'low',
      userId: req.user._id,
      dataScope: req.user.dataScope
    }).catch(err => console.error('Activity log (create inventory) failed:', err.message));

    res.status(201).json({ success: true, data: item });
  } catch (error) {
    console.error('Error creating inventory item:', error);
    res.status(400).json({ success: false, message: 'Failed to create inventory item', error: error.message });
  }
});

/*
  Editing an item changes its description and pricing only. The stock count
  changes through POST /:id/adjust (Inventory: Adjust Stock), purchase-order
  receipts and invoices, each of which records a stock movement. Ownership,
  the business, the SKU and the bookkeeping fields never change here.
*/
const EDITABLE_FIELDS = new Set([
  'name', 'category', 'description', 'unit', 'unitCost', 'isFreeItem', 'sellingPrice',
  'minStockLevel', 'maxStockLevel', 'supplier', 'supplierContact', 'location', 'status',
  'hsnCode', 'sacCode', 'gstRate', 'autoDeduct'
]);
// Sent back unchanged (a client echoing the item) they are ignored; changed, refused.
const PROTECTED_FIELDS = new Set([
  'quantity', 'sku', 'userId', 'dataScope', 'stockStatus', 'lastUpdated',
  '_id', 'id', '__v', 'createdAt', 'updatedAt', 'totalValue', 'displayQuantity'
]);
const sameValue = (key, sent, current) => {
  if (sent === undefined || sent === null || sent === '') return current === undefined || current === null || current === '';
  if (current === undefined || current === null) return false;
  if (key === 'quantity') return Number(sent) === Number(current);
  if (key === 'sku') return String(sent).trim().toUpperCase() === String(current).toUpperCase();
  if (current instanceof Date) return new Date(sent).getTime() === current.getTime();
  return String(sent) === String(current);
};

/**
 * The edit a request may make to `current`, or why it is refused.
 * @returns {{ changes: object } | { status: number, message: string, fields: string[], protectedFields?: string[] }}
 */
function itemEdit(body, current) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { status: 400, message: 'Send the fields to change', fields: [] };
  const changes = {};
  const refused = [];
  const unknown = [];
  for (const [key, value] of Object.entries(body)) {
    if (EDITABLE_FIELDS.has(key)) changes[key] = value;
    else if (PROTECTED_FIELDS.has(key)) { if (!sameValue(key, value, current[key])) refused.push(key); }
    else unknown.push(key);
  }
  if (refused.length) {
    const stock = refused.includes('quantity') ? ' Change the stock count with Adjust stock, which records a stock movement.' : '';
    return { status: 400, message: `${refused.join(', ')} cannot be changed by editing the item.${stock}`, fields: refused, protectedFields: refused };
  }
  if (unknown.length) return { status: 400, message: `Unknown field${unknown.length === 1 ? '' : 's'}: ${unknown.join(', ')}`, fields: unknown };
  if (changes.hsnCode && changes.sacCode) return { status: 400, message: 'Choose either an HSN code or a SAC code', fields: ['hsnCode', 'sacCode'] };
  if (changes.hsnCode) changes.sacCode = '';
  if (changes.sacCode) changes.hsnCode = '';
  return { changes };
}

const logRefusedEdit = (req, item, refused) =>
  ActivityLog.logActivity({
    action: 'Inventory Edit Refused',
    description: `Refused a change to ${refused.join(', ')} of ${item.name}`,
    entityType: 'inventory',
    entityId: item._id,
    entityName: item.name,
    performedBy: req.user._id,
    performedByName: req.user.fullName,
    actionType: 'update',
    changes: { fields: refused },
    severity: 'medium',
    userId: req.user._id,
    dataScope: req.user.dataScope
  }).catch((err) => console.error('Activity log (refused inventory edit) failed:', err.message));

const logEdit = (req, before, item, fields) =>
  ActivityLog.logActivity({
    action: 'Inventory Item Updated',
    description: `Inventory item ${item.name} was updated`,
    entityType: 'inventory',
    entityId: item._id,
    entityName: item.name,
    performedBy: req.user._id,
    performedByName: req.user.fullName,
    actionType: 'update',
    changes: {
      fields,
      before: Object.fromEntries(fields.map((f) => [f, before[f]])),
      after: Object.fromEntries(fields.map((f) => [f, item[f]]))
    },
    severity: 'low',
    userId: req.user._id,
    dataScope: req.user.dataScope
  }).catch((err) => console.error('Activity log (update inventory) failed:', err.message));

/** Applies an allowed edit; returns the updated item, or null if it is gone. */
const applyEdit = (req, id, changes) =>
  Inventory.findOneAndUpdate({ _id: id, ...InventoryService.itemScope(req.user) }, { $set: changes }, { new: true, runValidators: true });

// PUT /api/inventory/:id - Update an item's details (never its stock count)
router.put('/:id', requirePermission('Inventory: Create & Edit'), async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ success: false, message: 'Inventory item not found' });
    const current = await Inventory.findOne({ _id: req.params.id, ...InventoryService.itemScope(req.user) }).lean();
    if (!current) return res.status(404).json({ success: false, message: 'Inventory item not found' });

    const edit = itemEdit(req.body, current);
    if (!edit.changes) {
      if (edit.protectedFields) logRefusedEdit(req, current, edit.protectedFields);
      return res.status(edit.status).json({ success: false, message: edit.message, fields: edit.fields });
    }
    const fields = Object.keys(edit.changes);
    if (!fields.length) return res.json({ success: true, data: await Inventory.findById(current._id) });

    const item = await applyEdit(req, current._id, edit.changes);
    if (!item) return res.status(404).json({ success: false, message: 'Inventory item not found' });
    logEdit(req, current, item, fields);
    res.json({ success: true, data: item });
  } catch (error) {
    console.error('Error updating inventory item:', error);
    res.status(400).json({ success: false, message: 'Failed to update inventory item', error: error.message });
  }
});

// DELETE /api/inventory/:id - Delete inventory item
router.delete('/:id', requirePermission('Inventory: Delete'), async (req, res) => {
  try {
    // Build query with dataScope or userId filtering
    const findQuery = req.user.dataScope
      ? { _id: req.params.id, dataScope: req.user.dataScope }
      : { _id: req.params.id, userId: req.user._id };

    const item = await Inventory.findOneAndDelete(findQuery);
    if (!item) {
      return res.status(404).json({ success: false, message: 'Inventory item not found' });
    }

    ActivityLog.logActivity({
      action: 'Inventory Item Deleted',
      description: `Inventory item ${item.name} was deleted`,
      entityType: 'inventory',
      entityId: item._id,
      entityName: item.name,
      performedBy: req.user._id,
      performedByName: req.user.fullName,
      actionType: 'delete',
      severity: 'high',
      userId: req.user._id,
      dataScope: req.user.dataScope
    }).catch(err => console.error('Activity log (delete inventory) failed:', err.message));

    res.json({ success: true, message: 'Inventory item deleted successfully' });
  } catch (error) {
    console.error('Error deleting inventory item:', error);
    res.status(500).json({ success: false, message: 'Failed to delete inventory item' });
  }
});

// POST /api/inventory/:id/adjust - Adjust inventory quantity
router.post('/:id/adjust', requirePermission('Inventory: Adjust Stock'), idempotent, async (req, res) => {
  /*
    Body, one of:
      { change: +25, type: 'purchase', reason, reference, notes }   stock in / out (negative = out)
      { quantity: 120, reason, notes }                               a stock count: set the quantity
    Every adjustment is recorded as a stock movement.
  */
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ success: false, message: 'Inventory item not found' });
    const item = await Inventory.findOne({ _id: req.params.id, ...InventoryService.itemScope(req.user) });
    if (!item) return res.status(404).json({ success: false, message: 'Inventory item not found' });

    const { change, quantity, reason, reference, notes } = req.body;
    const hasChange = change !== undefined && change !== null && change !== '';
    const hasQuantity = quantity !== undefined && quantity !== null && quantity !== '';
    if (!hasChange && !hasQuantity) return res.status(400).json({ success: false, message: 'Give the quantity to add, remove or set' });
    const delta = hasChange ? Number(change) : Number(quantity) - item.quantity;
    if (!Number.isFinite(delta) || (hasQuantity && !Number.isFinite(Number(quantity)))) return res.status(400).json({ success: false, message: 'Quantity must be a number' });
    if (hasChange && delta === 0) return res.status(400).json({ success: false, message: 'The change cannot be zero' });

    if (item.quantity + delta < 0) {
      return res.status(400).json({ success: false, message: `Only ${item.quantity} ${item.unit} in stock` });
    }

    // One atomic write, so an invoice or another adjustment made at the same
    // moment is added to, not overwritten. A removal is refused if the stock
    // ran out in the meantime. The count and its movement are written
    // together: if the movement cannot be recorded, the count is put back.
    const scope = { _id: item._id, ...InventoryService.itemScope(req.user) };
    const TYPES = ['purchase', 'adjustment', 'return', 'damage', 'sale'];
    const outcome = await inTransaction(async ({ session, onUndo }) => {
      const result = hasChange
        ? await InventoryService.changeStock(scope, delta, { session })
        : await InventoryService.setStock(scope, Number(quantity), { session });
      if (!result) return null;
      const { previousQuantity, newQuantity } = result;
      // Undone as a change, so a sale made since is not overwritten.
      onUndo(() => InventoryService.revertChange(scope, Math.round((newQuantity - previousQuantity) * 10000) / 10000));
      const moved = Math.abs(Math.round((newQuantity - previousQuantity) * 10000) / 10000);
      const movementType = TYPES.includes(req.body.type) ? req.body.type : newQuantity > previousQuantity ? 'purchase' : 'adjustment';
      await InventoryMovement.create([{
        inventoryItem: item._id,
        itemName: item.name,
        movementType,
        quantity: moved,
        unit: item.unit,
        unitCost: item.unitCost || 0,
        totalCost: moved * (item.unitCost || 0),
        previousQuantity,
        newQuantity,
        referenceType: movementType === 'damage' ? 'damage' : movementType === 'return' ? 'return' : 'adjustment',
        referenceNumber: reference ? String(reference).slice(0, 80) : undefined,
        reason: reason ? String(reason).slice(0, 200) : hasQuantity ? 'Stock count' : undefined,
        notes: notes ? String(notes).slice(0, 500) : undefined,
        userId: req.user._id,
        performedByName: req.user.fullName,
        dataScope: item.dataScope || req.user.dataScope
      }], { session });
      return result;
    }, { label: 'Stock adjustment' });
    if (!outcome) {
      const now = await Inventory.findOne(scope).select('quantity');
      if (!now) return res.status(404).json({ success: false, message: 'Inventory item not found' });
      return res.status(400).json({ success: false, message: `Only ${now.quantity} ${item.unit} in stock` });
    }
    const { previousQuantity, newQuantity } = outcome;
    const updated = outcome.item;

    ActivityLog.logActivity({
      action: 'Inventory Stock Adjusted',
      description: `${item.name}: ${previousQuantity} → ${newQuantity} ${item.unit}${reason ? ` (${reason})` : ''}`,
      entityType: 'inventory',
      entityId: item._id,
      entityName: item.name,
      performedBy: req.user._id,
      performedByName: req.user.fullName,
      actionType: 'update',
      changes: { before: { quantity: previousQuantity }, after: { quantity: newQuantity }, fields: ['quantity'] },
      severity: 'medium',
      userId: req.user._id,
      dataScope: req.user.dataScope
    }).catch(err => console.error('Activity log (adjust inventory) failed:', err.message));

    res.json({ success: true, data: updated, message: 'Stock updated' });
  } catch (error) {
    console.error('Error adjusting inventory:', error);
    res.status(500).json({ success: false, message: 'Failed to adjust inventory' });
  }
});

// POST /api/inventory/bulk-update  { items: [{ id, updates }] }
// The same editable fields as PUT /:id, for several items. Every item is
// checked before any is changed: one refused edit refuses the whole request.
router.post('/bulk-update', requirePermission('Inventory: Create & Edit'), async (req, res) => {
  try {
    const { items } = req.body;
    if (!Array.isArray(items) || items.length === 0 || items.length > 200) {
      return res.status(400).json({ success: false, message: 'Send 1 to 200 items to update' });
    }
    if (items.some((entry) => !entry || !mongoose.isValidObjectId(entry.id))) {
      return res.status(400).json({ success: false, message: 'Every item needs a valid id' });
    }
    const ids = [...new Set(items.map((entry) => String(entry.id)))];
    if (ids.length !== items.length) return res.status(400).json({ success: false, message: 'An item is listed twice' });

    const found = await Inventory.find({ _id: { $in: ids }, ...InventoryService.itemScope(req.user) }).lean();
    const byId = new Map(found.map((item) => [String(item._id), item]));
    if (found.length !== ids.length) return res.status(404).json({ success: false, message: 'Some items were not found' });

    const edits = [];
    for (const { id, updates } of items) {
      const current = byId.get(String(id));
      const edit = itemEdit(updates, current);
      if (!edit.changes) {
        if (edit.protectedFields) logRefusedEdit(req, current, edit.protectedFields);
        return res.status(edit.status).json({ success: false, message: `${current.name}: ${edit.message}`, fields: edit.fields, itemId: String(id) });
      }
      edits.push({ current, changes: edit.changes });
    }

    const updated = [];
    for (const { current, changes } of edits) {
      const fields = Object.keys(changes);
      if (!fields.length) continue;
      const item = await applyEdit(req, current._id, changes);
      if (!item) continue;
      logEdit(req, current, item, fields);
      updated.push(item);
    }
    res.json({ success: true, data: updated, message: 'Bulk update completed successfully' });
  } catch (error) {
    console.error('Error in bulk update:', error);
    res.status(400).json({ success: false, message: 'Failed to bulk update inventory', error: error.message });
  }
});

module.exports = router;
