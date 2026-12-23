const User = require('../models/User');
const mongoose = require('mongoose');
const SubscriptionPurchase = require('../models/SubscriptionPurchase');
const { entitlementFrom } = require('./subscriptionService');
const { ownerIdSet } = require('../utils/carbonOwner');

const DAY = 86400000;
const IST_OFFSET = 330 * 60000;
const time = (value) => value ? new Date(value).getTime() || 0 : 0;
const monthOf = (value) => {
  const date = new Date(time(value) + IST_OFFSET);
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1 };
};
const monthIndex = (year, month) => year * 12 + month - 1;

/** Aggregate-only platform report. Individual accounts are served by the separate, paginated owner-only endpoint. */
async function overview(now = Date.now()) {
  const owners = ownerIdSet();
  const [allUsers, purchases] = await Promise.all([
    User.find({}).select('_id role dataScope status isActive lastLogin lastSeenAt subscription').lean(),
    SubscriptionPurchase.find({ status: 'paid' }).select('workspaceKey paidAt months packId amountPaise refundedPaise status').lean()
  ]);

  const groups = new Map();
  for (const user of allUsers) {
    if (owners.has(String(user._id).toLowerCase())) continue;
    const key = user.dataScope || String(user._id);
    if (!groups.has(key)) groups.set(key, { workspaceKey: user.dataScope ? `scope:${key}` : `user:${key}`, members: [] });
    groups.get(key).members.push(user);
  }

  const byWorkspace = new Map();
  for (const purchase of purchases) {
    if (!byWorkspace.has(purchase.workspaceKey)) byWorkspace.set(purchase.workspaceKey, []);
    byWorkspace.get(purchase.workspaceKey).push(purchase);
  }

  let users = 0; let enabledUsers = 0; let activeUsers7d = 0; let activeUsers30d = 0;
  let activeBusinesses30d = 0; let payingBusinesses = 0; let trialBusinesses = 0;
  for (const { workspaceKey, members } of groups.values()) {
    users += members.length;
    const enabled = members.filter((user) => user.status !== 'invited' && user.isActive !== false);
    enabledUsers += enabled.length;
    const active = enabled.filter((user) => Math.max(time(user.lastLogin), time(user.lastSeenAt)) >= now - 30 * DAY);
    activeUsers30d += active.length;
    activeUsers7d += active.filter((user) => Math.max(time(user.lastLogin), time(user.lastSeenAt)) >= now - 7 * DAY).length;
    if (active.length) activeBusinesses30d += 1;
    const admins = members.filter((user) => user.role === 'admin');
    const entitlement = entitlementFrom(byWorkspace.get(workspaceKey) || [], admins.length ? admins : [members[0]], new Date(now));
    if (entitlement.status === 'paid') payingBusinesses += 1;
    if (entitlement.status === 'trial') trialBusinesses += 1;
  }

  const current = monthOf(now);
  const currentIndex = monthIndex(current.year, current.month);
  const monthly = Array.from({ length: 12 }, (_, offset) => {
    const index = currentIndex - 11 + offset;
    return { period: `${Math.floor(index / 12)}-${String(index % 12 + 1).padStart(2, '0')}`, purchases: 0, revenuePaise: 0 };
  });
  const yearly = Array.from({ length: 3 }, (_, offset) => ({ year: current.year - 2 + offset, purchases: 0, revenuePaise: 0 }));
  const validWorkspaces = new Set([...groups.values()].map((group) => group.workspaceKey));
  const paidPurchases = purchases.filter((purchase) => validWorkspaces.has(purchase.workspaceKey) && time(purchase.paidAt));
  const everPurchased = new Set();
  const packs = { monthly: 0, quarterly: 0, halfYearly: 0, yearly: 0, other: 0 };
  let revenueAllTimePaise = 0;
  for (const purchase of paidPurchases) {
    everPurchased.add(purchase.workspaceKey);
    const amount = Math.max(0, Number(purchase.amountPaise || 0) - Number(purchase.refundedPaise || 0));
    revenueAllTimePaise += amount;
    const { year, month } = monthOf(purchase.paidAt);
    const index = monthIndex(year, month);
    if (index >= currentIndex - 11 && index <= currentIndex) {
      monthly[index - (currentIndex - 11)].purchases += 1;
      monthly[index - (currentIndex - 11)].revenuePaise += amount;
    }
    const yearBucket = yearly.find((bucket) => bucket.year === year);
    if (yearBucket) { yearBucket.purchases += 1; yearBucket.revenuePaise += amount; }
    const pack = Number(purchase.months) === 1 ? 'monthly' : Number(purchase.months) === 3 ? 'quarterly' : Number(purchase.months) === 6 ? 'halfYearly' : Number(purchase.months) === 12 ? 'yearly' : 'other';
    packs[pack] += 1;
  }

  return {
    generatedAt: new Date(now).toISOString(),
    definitions: {
      activeUser: 'An enabled ERP login whose latest sign-in or authenticated app request was in the period. Carbon owner logins are excluded.',
      paidSubscriber: 'A business with a currently active paid Carbon plan. One business plan covers all of its ERP users.',
      purchase: 'A captured subscription purchase that has not been fully refunded or lost in a dispute.',
      revenue: 'Net captured subscription amount after partial refunds, in INR. Purchase month and year use India time.'
    },
    totals: { businesses: groups.size, users, enabledUsers, activeUsers7d, activeUsers30d, activeBusinesses30d },
    subscriptions: {
      payingBusinesses, everPurchasedBusinesses: everPurchased.size, trialBusinesses,
      purchasesAllTime: paidPurchases.length, purchasesThisMonth: monthly[11].purchases, purchasesThisYear: yearly[2].purchases,
      revenueThisMonthPaise: monthly[11].revenuePaise, revenueThisYearPaise: yearly[2].revenuePaise, revenueAllTimePaise,
      packs, monthly, yearly
    }
  };
}

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const boundedInteger = (value, fallback, maximum) => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(maximum, Math.max(1, Math.floor(number))) : fallback;
};

/** A bounded directory for the platform owner. Never select credentials or tokens. */
async function listUsers({ type = 'all', search = '', page = 1, limit = 25 } = {}) {
  const safeType = ['all', 'admins', 'subusers'].includes(type) ? type : 'all';
  const safePage = boundedInteger(page, 1, 1000000);
  const safeLimit = boundedInteger(limit, 25, 100);
  const ownerIds = [...ownerIdSet()];
  const excluded = ownerIds.length ? { _id: { $nin: ownerIds.map((id) => {
    return mongoose.isValidObjectId(id) ? new mongoose.Types.ObjectId(id) : id;
  }) } } : {};
  const filter = { ...excluded };
  if (safeType === 'admins') filter.role = 'admin';
  if (safeType === 'subusers') filter.role = { $ne: 'admin' };
  const term = String(search).trim().slice(0, 100);
  if (term) {
    const pattern = new RegExp(escapeRegex(term), 'i');
    const matchingBusinessAdmins = await User.find({ role: 'admin', companyName: pattern, ...excluded })
      .select('dataScope').lean();
    const matchingScopes = matchingBusinessAdmins.map((admin) => admin.dataScope).filter(Boolean);
    filter.$or = [{ fullName: pattern }, { email: pattern }, { companyName: pattern }, { role: pattern }];
    if (matchingScopes.length) filter.$or.push({ dataScope: { $in: matchingScopes } });
  }

  const [total, rows] = await Promise.all([
    User.countDocuments(filter),
    User.find(filter)
      .select('_id fullName email companyName role accessRoleName dataScope createdBy status isActive lastLogin lastSeenAt invitation.invitedBy')
      .sort({ createdAt: -1, _id: -1 })
      .skip((safePage - 1) * safeLimit)
      .limit(safeLimit)
      .lean()
  ]);
  const scopes = [...new Set(rows.map((row) => row.dataScope).filter(Boolean))];
  const adminIds = [...new Set(rows.filter((row) => !row.dataScope).map((row) => String(row.createdBy || row.invitation?.invitedBy || '')).filter(Boolean))];
  const admins = await User.find({
    role: 'admin',
    ...excluded,
    $or: [{ dataScope: { $in: scopes } }, { _id: { $in: adminIds } }]
  }).select('_id fullName email companyName dataScope').sort({ createdAt: 1, _id: 1 }).lean();
  const adminByScope = new Map();
  const adminById = new Map();
  for (const admin of admins) {
    if (admin.dataScope && !adminByScope.has(admin.dataScope)) adminByScope.set(admin.dataScope, admin);
    adminById.set(String(admin._id), admin);
  }
  return {
    type: safeType, search: term, page: safePage, limit: safeLimit, total,
    totalPages: Math.max(1, Math.ceil(total / safeLimit)),
    users: rows.map((row) => {
      const admin = row.role === 'admin' ? row :
        (row.dataScope ? adminByScope.get(row.dataScope) : adminById.get(String(row.createdBy || row.invitation?.invitedBy || '')));
      const lastActivity = Math.max(time(row.lastLogin), time(row.lastSeenAt));
      return {
        id: String(row._id), fullName: row.fullName, email: row.email,
        business: admin?.companyName || row.companyName || 'Unassigned',
        businessAdmin: admin && row.role !== 'admin' ? { id: String(admin._id), fullName: admin.fullName, email: admin.email } : null,
        role: row.role, accessRoleName: row.accessRoleName || null,
        status: row.status === 'invited' ? 'invited' : row.isActive === false ? 'disabled' : 'active',
        lastActivity: lastActivity ? new Date(lastActivity).toISOString() : null
      };
    })
  };
}

module.exports = { overview, listUsers };
