const express = require('express');
const { protect } = require('../middleware/auth');
const { requireCarbonOwner } = require('../utils/carbonOwner');
const owner = require('../services/ownerService');

/*
  Carbon platform-owner API. Every route below is behind protect + requireCarbonOwner
  (applied once with router.use, so a route added later cannot forget it). Platform access
  is granted by user ID in CARBON_OWNER_USER_IDS; a business admin, whatever their role,
  gets 403. All endpoints are read-only and never return passwords, tokens or the
  before/after content of audit entries.
*/
const router = express.Router();
router.use(protect, requireCarbonOwner);

const handle = (fn) => async (req, res) => {
  try {
    const data = await fn(req);
    if (data === null) return res.status(404).json({ status: 'error', message: 'Not found.' });
    return res.json({ status: 'success', data });
  } catch (error) {
    if (error instanceof owner.QueryError) return res.status(error.status).json({ status: 'error', message: error.message });
    console.error('Carbon owner API error:', req.path, error);
    return res.status(500).json({ status: 'error', message: 'Could not load platform data.' });
  }
};

router.get('/overview', handle(() => owner.overview()));
router.get('/businesses', handle((req) => owner.listBusinesses(req.query)));
router.get('/businesses/:id', handle((req) => owner.businessDetail(req.params.id)));
router.get('/users', handle((req) => owner.listUsers(req.query)));
router.get('/subscriptions', handle((req) => owner.listSubscriptions(req.query)));
router.get('/activity', handle((req) => owner.listActivity(req.query)));

module.exports = router;
