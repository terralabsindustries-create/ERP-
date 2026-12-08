const User = require('../models/User');
const ActivityLog = require('../models/ActivityLog');
const SubscriptionPurchase = require('../models/SubscriptionPurchase');
const { entitlementFrom } = require('./subscriptionService');
const { ownerIdSet } = require('../utils/carbonOwner');

/*
  Platform-wide (cross-business) metrics for the Carbon owner. Only routes/owner.js
  calls this, and only after requireCarbonOwner. Nothing here is scoped to one
  business on purpose; ordinary business routes never import this file.

  Definitions (also returned by /overview so the screen can show them):
  - Business: one workspace, i.e. one dataScope (or the lone user id for accounts that
    predate dataScope). Workspaces made up only of platform-owner logins are not businesses.
  - Enabled user: status 'active' and isActive true. Invited users have not set a
    password yet; disabled users were switched off by their admin.
  - Last used: the user's lastSeenAt, a heartbeat written by authenticated API requests
    (at most once every 5 minutes). Last sign-in: lastLogin. Last active = the later of the two.
  - Active user in N days: an enabled user whose last active time falls inside the window.
    Because only the latest timestamp is stored, windows are "most recent activity", not a
    history of every day a user was seen.
  - Audit action: one ActivityLog entry (a recorded create/update/etc. in the ERP).
  - Subscription: resolved with the app's own rule (subscriptionService.entitlementFrom).
*/

const DAY = 86400000;
const EXPIRING_SOON_DAYS = 14;

const ts = (d) => (d ? new Date(d).getTime() || 0 : 0);
const iso = (n) => (n ? new Date(n).toISOString() : null);
const lastActive = (u) => Math.max(ts(u.lastSeenAt), ts(u.lastLogin));
const isEnabled = (u) => u.isActive !== false && u.status !== 'invited';
const accountStatus = (u) => (u.status === 'invited' ? 'invited' : u.isActive === false ? 'disabled' : 'active');
const tenantKeyOf = (u) => u.dataScope || String(u._id);

const subscriptionView = (ent, now) => {
  const end = ent.endDate ? new Date(ent.endDate) : null;
  const daysLeft = end ? Math.ceil((end.getTime() - now) / DAY) : null;
  return {
    status: ent.status, // paid | trial | legacy | expired
    isActive: ent.isActive,
    plan: ent.status === 'paid' ? (ent.packId || 'prepaid') : (ent.plan || 'none'),
    months: ent.months || null,
    startDate: ent.startDate || null,
    endDate: end,
    daysLeft,
    expiringSoon: ent.isActive && daysLeft !== null && daysLeft <= EXPIRING_SOON_DAYS
  };
};

/** Load every business with its users, subscription and usage. */
async function loadPlatform(now = Date.now()) {
  const since7 = now - 7 * DAY;
  const since30 = now - 30 * DAY;
  const since1 = now - DAY;
  const owners = ownerIdSet();

  const [users, purchases, audit] = await Promise.all([
    User.find({}).select('_id fullName email phone companyName role dataScope status isActive lastLogin lastSeenAt createdAt subscription').lean(),
    SubscriptionPurchase.find({ status: 'paid' }).select('workspaceKey paidAt months packId status amountPaise refundedPaise').lean(),
    ActivityLog.aggregate([
      { $match: { createdAt: { $gte: new Date(since30) } } },
      { $group: {
        _id: { $ifNull: ['$tenantId', { $ifNull: ['$dataScope', { $toString: '$userId' }] }] },
        actions30d: { $sum: 1 },
        actions7d: { $sum: { $cond: [{ $gte: ['$createdAt', new Date(since7)] }, 1, 0] } },
        actions1d: { $sum: { $cond: [{ $gte: ['$createdAt', new Date(since1)] }, 1, 0] } },
        lastActionAt: { $max: '$createdAt' }
      } }
    ])
  ]);

  const auditByTenant = new Map(audit.map((a) => [String(a._id), a]));
  const purchasesByKey = new Map();
  for (const p of purchases) {
    if (!purchasesByKey.has(p.workspaceKey)) purchasesByKey.set(p.workspaceKey, []);
    purchasesByKey.get(p.workspaceKey).push(p);
  }

  const groups = new Map();
  for (const u of users) {
    const key = tenantKeyOf(u);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(u);
  }

  const businesses = [];
  const allUsers = [];
  const excludedTenants = [];
  for (const [key, members] of groups) {
    // A workspace made only of platform-owner logins is the operator's own, not a customer.
    if (members.every((m) => owners.has(String(m._id).toLowerCase()))) { excludedTenants.push(key); continue; }
    const admins = members.filter((m) => m.role === 'admin').sort((a, b) => ts(a.createdAt) - ts(b.createdAt));
    const primary = admins[0] || members.slice().sort((a, b) => ts(a.createdAt) - ts(b.createdAt))[0];
    const workspaceKey = members[0].dataScope ? `scope:${key}` : `user:${members[0]._id}`;
    const ent = entitlementFrom(purchasesByKey.get(workspaceKey) || [], members[0].dataScope ? admins : [primary], new Date(now));
    const enabled = members.filter(isEnabled);
    const a = auditByTenant.get(key);
    const lastUserActivity = members.reduce((m, u) => Math.max(m, lastActive(u)), 0);
    const lastActivity = Math.max(lastUserActivity, ts(a && a.lastActionAt));
    const business = {
      id: key,
      name: (primary && (primary.companyName || primary.fullName)) || 'Unnamed business',
      ownerName: primary ? primary.fullName : null,
      ownerEmail: primary ? primary.email : null,
      subscription: subscriptionView(ent, now),
      users: members.length,
      enabledUsers: enabled.length,
      invitedUsers: members.filter((u) => u.status === 'invited').length,
      disabledUsers: members.filter((u) => u.status !== 'invited' && u.isActive === false).length,
      activeUsers7d: enabled.filter((u) => lastActive(u) >= since7).length,
      activeUsers30d: enabled.filter((u) => lastActive(u) >= since30).length,
      actions7d: a ? a.actions7d : 0,
      actions30d: a ? a.actions30d : 0,
      lastActivityAt: iso(lastActivity),
      createdAt: primary ? primary.createdAt : null
    };
    business.plan = business.subscription.plan;
    businesses.push(business);
    for (const u of members) allUsers.push({ user: u, business });
  }

  return { now, since1, since7, since30, businesses, allUsers, auditByTenant, excludedTenants, purchases };
}

const publicUser = (u, business) => ({
  id: String(u._id),
  fullName: u.fullName,
  email: u.email,
  role: u.role,
  status: accountStatus(u),
  lastSignInAt: u.lastLogin || null,
  lastUsedAt: u.lastSeenAt || null,
  lastActiveAt: iso(lastActive(u)),
  createdAt: u.createdAt,
  business: { id: business.id, name: business.name }
});

const norm = (s) => String(s || '').toLowerCase();

const parsePage = (query, defLimit = 20) => {
  const page = Math.max(1, parseInt(query.page, 10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(query.limit, 10) || defLimit));
  return { page, limit };
};
const paginate = (rows, { page, limit }) => ({
  items: rows.slice((page - 1) * limit, page * limit),
  pagination: { page, limit, total: rows.length, pages: Math.max(1, Math.ceil(rows.length / limit)) }
});

/** Parse an optional date query value. Returns undefined when absent, null when invalid. */
const parseDate = (value, endOfDay = false) => {
  if (value === undefined || value === null || value === '') return undefined;
  const raw = String(value);
  const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(raw) ? `${raw}T${endOfDay ? '23:59:59.999' : '00:00:00.000'}Z` : raw);
  return Number.isNaN(d.getTime()) ? null : d;
};

/* ---------- overview ---------- */

async function overview(now = Date.now()) {
  const p = await loadPlatform(now);
  const { businesses, allUsers } = p;
  const istMonth = (value) => {
    const d = new Date(new Date(value).getTime() + 330 * 60000);
    return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1 };
  };
  const current = istMonth(now);
  const monthIndex = (year, month) => year * 12 + month - 1;
  const currentIndex = monthIndex(current.year, current.month);
  const monthly = Array.from({ length: 12 }, (_, i) => {
    const index = currentIndex - 11 + i;
    const year = Math.floor(index / 12);
    const month = index % 12 + 1;
    return { period: `${year}-${String(month).padStart(2, '0')}`, purchases: 0, revenuePaise: 0 };
  });
  const yearly = Array.from({ length: 3 }, (_, i) => ({ year: current.year - 2 + i, purchases: 0, revenuePaise: 0 }));
  const validWorkspaces = new Set(businesses.flatMap((b) => [`scope:${b.id}`, `user:${b.id}`]));
  const paidPurchases = p.purchases.filter((purchase) => validWorkspaces.has(purchase.workspaceKey) && ts(purchase.paidAt));
  const payingWorkspaces = new Set();
  const packs = { monthly: 0, quarterly: 0, halfYearly: 0, yearly: 0, other: 0 };
  let revenueAllTimePaise = 0;
  for (const purchase of paidPurchases) {
    payingWorkspaces.add(purchase.workspaceKey);
    const amount = Math.max(0, Number(purchase.amountPaise || 0) - Number(purchase.refundedPaise || 0));
    revenueAllTimePaise += amount;
    const { year, month } = istMonth(purchase.paidAt);
    const index = monthIndex(year, month);
    if (index >= currentIndex - 11 && index <= currentIndex) {
      const bucket = monthly[index - (currentIndex - 11)];
      bucket.purchases += 1;
      bucket.revenuePaise += amount;
    }
    const yearBucket = yearly.find((bucket) => bucket.year === year);
    if (yearBucket) { yearBucket.purchases += 1; yearBucket.revenuePaise += amount; }
    const pack = Number(purchase.months) === 1 ? 'monthly' : Number(purchase.months) === 3 ? 'quarterly' : Number(purchase.months) === 6 ? 'halfYearly' : Number(purchase.months) === 12 ? 'yearly' : 'other';
    packs[pack] += 1;
  }
  const currentMonth = monthly[11];
  const currentYear = yearly[2];

  return {
    generatedAt: new Date(now).toISOString(),
    definitions: {
      activeUser: 'An enabled ERP login whose latest sign-in or authenticated app request was in the period. Carbon owner logins are excluded.',
      paidSubscriber: 'A business with a currently active paid Carbon plan. A business buys one plan for all its users.',
      purchase: 'A captured subscription purchase that has not been fully refunded or lost in a dispute.',
      revenue: 'Net captured subscription amount after partial refunds, in INR. Purchase month and year use India time.'
    },
    totals: {
      businesses: businesses.length,
      users: allUsers.length,
      enabledUsers: businesses.reduce((n, b) => n + b.enabledUsers, 0),
      activeUsers7d: businesses.reduce((n, b) => n + b.activeUsers7d, 0),
      activeUsers30d: businesses.reduce((n, b) => n + b.activeUsers30d, 0),
      activeBusinesses30d: businesses.filter((b) => b.activeUsers30d > 0).length
    },
    subscriptions: {
      payingBusinesses: businesses.filter((b) => b.subscription.status === 'paid').length,
      everPurchasedBusinesses: payingWorkspaces.size,
      trialBusinesses: businesses.filter((b) => b.subscription.status === 'trial').length,
      purchasesAllTime: paidPurchases.length,
      purchasesThisMonth: currentMonth.purchases,
      purchasesThisYear: currentYear.purchases,
      revenueThisMonthPaise: currentMonth.revenuePaise,
      revenueThisYearPaise: currentYear.revenuePaise,
      revenueAllTimePaise,
      packs,
      monthly,
      yearly
    }
  };
}

const auditEvent = (e, business) => ({
  id: String(e._id),
  createdAt: e.createdAt,
  business: business ? { id: business.id, name: business.name } : { id: e.tenantId || e.dataScope || null, name: 'Unknown business' },
  actor: e.performedByName || null,
  action: e.action,
  description: e.description,
  entityType: e.entityType,
  actionType: e.actionType,
  severity: e.severity
});

/* ---------- businesses ---------- */

const BUSINESS_SORTS = {
  recent: (a, b) => ts(b.lastActivityAt) - ts(a.lastActivityAt),
  name: (a, b) => a.name.localeCompare(b.name),
  newest: (a, b) => ts(b.createdAt) - ts(a.createdAt),
  users: (a, b) => b.users - a.users,
  actions: (a, b) => b.actions30d - a.actions30d
};

function filterBusinesses(businesses, q, now) {
  const needle = norm(q.search).trim();
  const since30 = now - 30 * DAY;
  return businesses.filter((b) => {
    if (needle && !norm(`${b.name} ${b.ownerName} ${b.ownerEmail}`).includes(needle)) return false;
    if (q.plan && b.plan !== String(q.plan)) return false;
    if (q.subscription && b.subscription.status !== String(q.subscription)) return false;
    if (q.activity === 'active7d' && !(b.activeUsers7d > 0)) return false;
    if (q.activity === 'active30d' && !(b.activeUsers30d > 0)) return false;
    if (q.activity === 'inactive' && ts(b.lastActivityAt) >= since30) return false;
    if (q.activity === 'never' && b.lastActivityAt) return false;
    return true;
  });
}

async function listBusinesses(query, now = Date.now()) {
  const { businesses } = await loadPlatform(now);
  const sorter = Object.prototype.hasOwnProperty.call(BUSINESS_SORTS, query.sort) ? BUSINESS_SORTS[query.sort] : BUSINESS_SORTS.recent;
  const rows = filterBusinesses(businesses, query, now).sort(sorter);
  const plans = [...new Set(businesses.map((b) => b.plan))].sort();
  return { ...paginate(rows, parsePage(query)), filters: { plans } };
}

async function businessDetail(id, now = Date.now()) {
  const p = await loadPlatform(now);
  const business = p.businesses.find((b) => b.id === String(id));
  if (!business) return null;
  const members = p.allUsers.filter((r) => r.business.id === business.id).map((r) => r.user)
    .sort((a, b) => lastActive(b) - lastActive(a));
  const workspaceKey = members[0].dataScope ? `scope:${business.id}` : `user:${members[0]._id}`;
  const [purchases, recent, byType] = await Promise.all([
    SubscriptionPurchase.find({ workspaceKey }).sort({ createdAt: -1 }).limit(20)
      .select('packId months amountPaise currency status paidAt createdAt refundedPaise disputeStatus').lean(),
    ActivityLog.find({ $or: [{ tenantId: business.id }, { tenantId: null, dataScope: business.id }] })
      .sort({ createdAt: -1 }).limit(15)
      .select('createdAt action description entityType actionType severity performedByName tenantId dataScope userId').lean(),
    ActivityLog.aggregate([
      { $match: { $or: [{ tenantId: business.id }, { tenantId: null, dataScope: business.id }], createdAt: { $gte: new Date(p.since30) } } },
      { $group: { _id: '$entityType', count: { $sum: 1 } } },
      { $sort: { count: -1 } }, { $limit: 8 }
    ])
  ]);
  const byRole = {};
  for (const m of members) byRole[m.role] = (byRole[m.role] || 0) + 1;
  return {
    business,
    usersByRole: byRole,
    users: members.map((u) => publicUser(u, business)),
    purchases: purchases.map((x) => ({
      id: String(x._id), packId: x.packId, months: x.months, amountPaise: x.amountPaise, currency: x.currency,
      status: x.status, paidAt: x.paidAt || null, createdAt: x.createdAt, refundedPaise: x.refundedPaise || 0, disputeStatus: x.disputeStatus
    })),
    topEntities30d: byType.map((t) => ({ entityType: t._id, count: t.count })),
    recentAudit: recent.map((e) => auditEvent(e, business))
  };
}

/* ---------- users ---------- */

async function listUsers(query, now = Date.now()) {
  const { allUsers } = await loadPlatform(now);
  const needle = norm(query.search).trim();
  const rows = allUsers.filter(({ user: u, business: b }) => {
    if (query.businessId && b.id !== String(query.businessId)) return false;
    if (query.role && u.role !== String(query.role)) return false;
    if (query.status && accountStatus(u) !== String(query.status)) return false;
    if (needle && !norm(`${u.fullName} ${u.email} ${b.name}`).includes(needle)) return false;
    return true;
  }).sort((a, b) => lastActive(b.user) - lastActive(a.user) || norm(a.user.fullName).localeCompare(norm(b.user.fullName)))
    .map(({ user, business }) => publicUser(user, business));
  return paginate(rows, parsePage(query));
}

/* ---------- subscriptions ---------- */

async function listSubscriptions(query, now = Date.now()) {
  const { businesses } = await loadPlatform(now);
  const needle = norm(query.search).trim();
  const filter = String(query.status || '');
  const rows = businesses.filter((b) => {
    if (needle && !norm(`${b.name} ${b.ownerEmail}`).includes(needle)) return false;
    if (filter === 'expiring') return b.subscription.expiringSoon;
    if (['paid', 'trial', 'legacy', 'expired'].includes(filter)) return b.subscription.status === filter;
    return true;
  }).sort((a, b) => {
    // Soonest expiry first; businesses with no end date last.
    const ea = a.subscription.endDate ? ts(a.subscription.endDate) : Infinity;
    const eb = b.subscription.endDate ? ts(b.subscription.endDate) : Infinity;
    return ea - eb || a.name.localeCompare(b.name);
  }).map((b) => ({ id: b.id, name: b.name, ownerEmail: b.ownerEmail, users: b.users, ...b.subscription }));
  const count = (fn) => businesses.filter(fn).length;
  return {
    ...paginate(rows, parsePage(query)),
    summary: {
      paid: count((b) => b.subscription.status === 'paid'), trial: count((b) => b.subscription.status === 'trial'),
      legacy: count((b) => b.subscription.status === 'legacy'), expired: count((b) => b.subscription.status === 'expired'),
      expiringSoon: count((b) => b.subscription.expiringSoon), expiringSoonDays: EXPIRING_SOON_DAYS
    }
  };
}

/* ---------- activity ---------- */

class QueryError extends Error { constructor(message) { super(message); this.status = 400; } }

async function listActivity(query, now = Date.now()) {
  const kind = query.kind === 'usage' ? 'usage' : 'audit';
  const from = parseDate(query.from);
  const to = parseDate(query.to, true);
  if (from === null || to === null) throw new QueryError('Dates must look like 2026-01-31.');
  if (from && to && from > to) throw new QueryError('"From" must not be after "To".');
  const range = { from: from || new Date(now - 14 * DAY), to: to || new Date(now) };
  const p = await loadPlatform(now);
  const pageOpts = parsePage(query);
  const businessId = query.businessId ? String(query.businessId) : '';

  if (kind === 'usage') {
    const rows = p.allUsers.filter(({ user, business }) => {
      const t = lastActive(user);
      if (!t || t < range.from.getTime() || t > range.to.getTime()) return false;
      return !businessId || business.id === businessId;
    }).sort((a, b) => lastActive(b.user) - lastActive(a.user))
      .map(({ user, business }) => ({ ...publicUser(user, business), event: ts(user.lastSeenAt) >= ts(user.lastLogin) ? 'app_use' : 'sign_in' }));
    return { kind, range, ...paginate(rows, pageOpts) };
  }

  const match = { createdAt: { $gte: range.from, $lte: range.to }, tenantId: { $nin: p.excludedTenants } };
  if (businessId) { match.tenantId = { $nin: p.excludedTenants, $in: [businessId] }; }
  const byId = new Map(p.businesses.map((b) => [b.id, b]));
  const [total, events, daily] = await Promise.all([
    ActivityLog.countDocuments(match),
    ActivityLog.find(match).sort({ createdAt: -1 }).skip((pageOpts.page - 1) * pageOpts.limit).limit(pageOpts.limit)
      .select('createdAt action description entityType actionType severity performedByName tenantId dataScope userId').lean(),
    ActivityLog.aggregate([
      { $match: match },
      { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt', timezone: 'Asia/Kolkata' } }, actions: { $sum: 1 }, people: { $addToSet: '$performedBy' } } },
      { $project: { _id: 0, date: '$_id', actions: 1, people: { $size: '$people' } } },
      { $sort: { date: 1 } }
    ])
  ]);
  return {
    kind, range,
    items: events.map((e) => auditEvent(e, byId.get(e.tenantId || e.dataScope || String(e.userId)))),
    pagination: { page: pageOpts.page, limit: pageOpts.limit, total, pages: Math.max(1, Math.ceil(total / pageOpts.limit)) },
    daily
  };
}

module.exports = {
  loadPlatform, overview, listBusinesses, businessDetail, listUsers, listSubscriptions, listActivity,
  QueryError
};
