const express = require('express');
const HsnDefault = require('../models/HsnDefault');
const { protect } = require('../middleware/auth');
const { orgScope } = require('../utils/accessScope');
const { audit } = require('../utils/audit');

/*
  /api/hsn-defaults — which HSN/SAC a product category gets when the product has none.
  GET lists; PUT /:category sets one { code, kind?, note? }; DELETE /:category removes it.
  Mounted with the HSN Codes permissions (app.js).
*/
const router = express.Router();
router.use(protect);

router.get('/', async (req, res) => {
  const rows = await HsnDefault.find(orgScope(req.user)).sort({ category: 1 }).lean();
  res.json({ status: 'success', data: { defaults: rows } });
});

router.put('/:category', async (req, res) => {
  try {
    const category = String(req.params.category || '').trim();
    if (!category) return res.status(400).json({ status: 'error', message: 'Give the category' });
    const code = String(req.body?.code || '').trim();
    const kind = req.body?.kind === 'sac' ? 'sac' : 'hsn';
    const bad = (msg) => res.status(400).json({ status: 'error', code: 'VALIDATION_FAILED', message: msg, errors: [{ path: 'code', msg }] });
    if (!/^\d{4,8}$/.test(code)) return bad('HSN/SAC must be 4 to 8 digits');
    if (kind === 'sac' && !/^\d{6}$/.test(code)) return bad('A SAC (services) code is 6 digits');
    const key = HsnDefault.keyOf(category);
    const scope = orgScope(req.user);
    const before = await HsnDefault.findOne({ ...scope, categoryKey: key }).lean();
    const row = await HsnDefault.findOneAndUpdate({ ...scope, categoryKey: key }, { $set: { category, kind, code, note: req.body?.note || undefined }, $setOnInsert: { userId: req.user._id, ...(req.user.dataScope && { dataScope: req.user.dataScope }) } }, { upsert: true, new: true, runValidators: true });
    await audit(req, { action: 'HSN Default Set', entityType: 'hsn_code', entityId: row._id, entityName: category, actionType: before ? 'update' : 'create', before: before && { code: before.code }, after: { code } });
    res.json({ status: 'success', data: { default: row } });
  } catch (error) {
    res.status(500).json({ status: 'error', message: 'Could not save the default' });
  }
});

router.delete('/:category', async (req, res) => {
  const r = await HsnDefault.findOneAndDelete({ ...orgScope(req.user), categoryKey: HsnDefault.keyOf(req.params.category) });
  if (!r) return res.status(404).json({ status: 'error', message: 'No default for that category' });
  await audit(req, { action: 'HSN Default Removed', entityType: 'hsn_code', entityId: r._id, entityName: r.category, actionType: 'delete', before: { code: r.code } });
  res.json({ status: 'success' });
});

module.exports = router;
