const express = require('express');
const User = require('../models/User');
const ActivityLog = require('../models/ActivityLog');
const { protect } = require('../middleware/auth');
const { isCarbonOwner } = require('../utils/carbonOwner');

const router = express.Router();

router.get('/overview', protect, async (req, res) => {
  if (!isCarbonOwner(req.user)) {
    return res.status(403).json({ status: 'error', message: 'Carbon owner access is required.' });
  }

  try {
    const now = Date.now();
    const since7 = new Date(now - 7 * 86400000);
    const since30 = new Date(now - 30 * 86400000);
    const [users, activity] = await Promise.all([
      User.find({}).select('_id fullName email companyName role dataScope status isActive lastLogin lastSeenAt createdAt subscription.plan').lean(),
      ActivityLog.aggregate([
        { $match: { createdAt: { $gte: since30 } } },
        { $group: {
          _id: { $ifNull: ['$tenantId', { $ifNull: ['$dataScope', { $toString: '$userId' }] }] },
          actions: { $sum: 1 },
          lastActionAt: { $max: '$createdAt' }
        } }
      ])
    ]);

    const activityByTenant = new Map(activity.map((item) => [String(item._id), item]));
    const tenantMap = new Map();
    const activeAt = (user) => Math.max(new Date(user.lastSeenAt || 0).getTime() || 0, new Date(user.lastLogin || 0).getTime() || 0);

    for (const user of users) {
      const key = user.dataScope || String(user._id);
      if (!tenantMap.has(key)) tenantMap.set(key, { key, users: [], admins: [] });
      const tenant = tenantMap.get(key);
      tenant.users.push(user);
      if (user.role === 'admin') tenant.admins.push(user);
    }

    const businesses = [...tenantMap.values()].map((tenant) => {
      const admin = tenant.admins.sort((a, b) => new Date(a.createdAt || 0) - new Date(b.createdAt || 0))[0];
      const lastUsedAt = tenant.users.reduce((latest, user) => Math.max(latest, activeAt(user)), 0);
      const audit = activityByTenant.get(tenant.key);
      return {
        id: tenant.key,
        name: admin?.companyName || admin?.fullName || 'Unnamed business',
        ownerEmail: admin?.email || null,
        plan: admin?.subscription?.plan || 'unknown',
        users: tenant.users.length,
        enabledUsers: tenant.users.filter((u) => u.isActive && u.status !== 'invited').length,
        activeUsers7d: tenant.users.filter((u) => u.isActive && u.status !== 'invited' && activeAt(u) >= since7.getTime()).length,
        activeUsers30d: tenant.users.filter((u) => u.isActive && u.status !== 'invited' && activeAt(u) >= since30.getTime()).length,
        actions30d: audit?.actions || 0,
        lastUsedAt: lastUsedAt ? new Date(lastUsedAt).toISOString() : null,
        createdAt: admin?.createdAt || null
      };
    }).sort((a, b) => b.activeUsers30d - a.activeUsers30d || b.actions30d - a.actions30d || a.name.localeCompare(b.name));

    res.json({ status: 'success', data: {
      generatedAt: new Date(now).toISOString(),
      definitions: { active: 'A signed-in, enabled user with an authenticated request or login in the period.', actions: 'Recorded audit log events in the last 30 days.' },
      totals: {
        businesses: businesses.length,
        users: users.length,
        enabledUsers: businesses.reduce((n, b) => n + b.enabledUsers, 0),
        activeUsers7d: businesses.reduce((n, b) => n + b.activeUsers7d, 0),
        activeUsers30d: businesses.reduce((n, b) => n + b.activeUsers30d, 0),
        activeBusinesses30d: businesses.filter((b) => b.activeUsers30d > 0).length,
        actions30d: businesses.reduce((n, b) => n + b.actions30d, 0)
      },
      businesses
    } });
  } catch (error) {
    console.error('Carbon owner overview error:', error);
    res.status(500).json({ status: 'error', message: 'Could not load the owner overview.' });
  }
});

module.exports = router;
