const mongoose = require('mongoose');

const activityLogSchema = new mongoose.Schema({
  action: {
    type: String,
    required: [true, 'Action is required'],
    trim: true
  },
  description: {
    type: String,
    required: [true, 'Description is required'],
    trim: true
  },
  entityType: {
    type: String,
    enum: ['customer', 'job', 'invoice', 'payment', 'inventory', 'vendor', 'staff', 'task', 'delivery', 'emergency_order', 'walk_in_job', 'proof', 'time_entry', 'event', 'discount_rule', 'customer_pricing', 'hsn_code', 'account_transaction', 'cheque', 'cost', 'user', 'access_role', 'team', 'system', 'payroll', 'purchase_order', 'settings', 'product_rate'],
    required: [true, 'Entity type is required']
  },
  entityId: {
    type: mongoose.Schema.Types.ObjectId,
    required: [true, 'Entity ID is required']
  },
  entityName: {
    type: String,
    trim: true
  },
  // User who performed the action
  performedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: [true, 'Performed by is required']
  },
  performedByName: {
    type: String,
    required: [true, 'Performed by name is required'],
    trim: true
  },
  // Action details
  actionType: {
    type: String,
    enum: ['create', 'read', 'update', 'delete', 'login', 'logout', 'export', 'import', 'approve', 'reject', 'assign', 'complete', 'cancel', 'start', 'pause', 'stop', 'upload', 'download', 'send', 'receive', 'reverse', 'correct'],
    required: [true, 'Action type is required']
  },
  // Changes made (for update actions)
  changes: {
    before: mongoose.Schema.Types.Mixed,
    after: mongoose.Schema.Types.Mixed,
    fields: [String]
  },
  // Additional context
  ipAddress: {
    type: String,
    trim: true
  },
  userAgent: {
    type: String,
    trim: true
  },
  // Related entities
  relatedCustomer: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Customer'
  },
  relatedJob: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Job'
  },
  relatedInvoice: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Invoice'
  },
  // Metadata
  metadata: {
    type: mongoose.Schema.Types.Mixed
  },
  // Severity level
  severity: {
    type: String,
    enum: ['low', 'medium', 'high', 'critical'],
    default: 'low'
  },
  // Tags for categorization
  tags: [String],
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  // Tenant isolation: shared by an admin and their staff/managers, same as
  // every other collection in the app (see utils/dataScopeHelper.js). Falls
  // back to userId for records/accounts predating dataScope. Indexed below
  // via the compound { dataScope: 1, createdAt: -1 } index.
  dataScope: {
    type: String
  },
  // Tenant the event belongs to: the dataScope, or the owning user's id for
  // accounts that predate dataScope. Set at write time, never changed.
  tenantId: { type: String, index: true },
  // Ties every record written while one request was handled together (and to
  // the X-Correlation-ID the caller sent, if any). See utils/auditContext.js.
  correlationId: { type: String, index: true },
  // Why a document was cancelled, reversed or corrected.
  reason: { type: String, trim: true, maxlength: 500 },
  // Protected events are the financial / stock / permission / payroll trail.
  // They are kept for the long retention period and can never be removed by
  // the application, only by the retention job once past that period.
  protected: { type: Boolean, default: false }
}, {
  timestamps: true,
  toJSON: { virtuals: true },
  toObject: { virtuals: true }
});

// Indexes for efficient querying
activityLogSchema.index({ userId: 1, createdAt: -1 });
activityLogSchema.index({ dataScope: 1, createdAt: -1 });
activityLogSchema.index({ createdAt: -1, tenantId: 1 });
activityLogSchema.index({ entityType: 1, entityId: 1 });
activityLogSchema.index({ performedBy: 1, createdAt: -1 });
activityLogSchema.index({ actionType: 1, createdAt: -1 });
activityLogSchema.index({ severity: 1, createdAt: -1 });
activityLogSchema.index({ tags: 1 });

// Virtual for formatted timestamp
activityLogSchema.virtual('formattedTime').get(function() {
  return this.createdAt.toLocaleString();
});

// Virtual for time ago
activityLogSchema.virtual('timeAgo').get(function() {
  const now = new Date();
  const diffMs = now.getTime() - this.createdAt.getTime();
  const diffMins = Math.floor(diffMs / (1000 * 60));
  const diffHours = Math.floor(diffMins / 60);
  const diffDays = Math.floor(diffHours / 24);

  if (diffMins < 1) return 'Just now';
  if (diffMins < 60) return `${diffMins}m ago`;
  if (diffHours < 24) return `${diffHours}h ago`;
  if (diffDays < 7) return `${diffDays}d ago`;
  return this.createdAt.toLocaleDateString();
});

/*
  Append-only. Entries are written once and never changed or removed through
  the application: every update/replace/delete path on this model (documents,
  queries, bulk) is refused, whoever the caller is — including admins. The only
  removal is ActivityLog.purgeExpired() (see scripts/audit-retention.js), which
  works at the driver level and only for entries past their retention period.
*/
const IMMUTABLE_MESSAGE = 'Audit log entries are append-only and cannot be modified or deleted.';
const refuse = function refuse(next) {
  const error = new Error(IMMUTABLE_MESSAGE);
  error.code = 'AUDIT_IMMUTABLE';
  error.statusCode = 403;
  next(error);
};
['updateOne', 'updateMany', 'findOneAndUpdate', 'findOneAndReplace', 'replaceOne', 'findOneAndDelete', 'deleteMany'].forEach((op) =>
  activityLogSchema.pre(op, { document: false, query: true }, refuse)
);
activityLogSchema.pre('deleteOne', { document: true, query: true }, refuse);
activityLogSchema.pre('save', function onSave(next) {
  return this.isNew ? next() : refuse(next);
});
activityLogSchema.pre('bulkWrite', function onBulk(next, ops) {
  return (ops || []).every((op) => op.insertOne) ? next() : refuse(next);
});

// Never store credentials or secrets in an audit record, however a caller
// builds `changes` / `metadata`.
const SENSITIVE_KEY = /pass(word|wd)?|secret|token|otp|api[-_]?key|authorization|credential|cvv|card[-_]?number|signature|private[-_]?key|hash/i;
function redact(value, depth = 0) {
  if (value === null || value === undefined || depth > 6) return value;
  if (value instanceof Date || value instanceof mongoose.Types.ObjectId) return value;
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));
  if (typeof value.toObject === 'function') return redact(value.toObject(), depth + 1);
  if (typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = SENSITIVE_KEY.test(k) ? '[redacted]' : redact(v, depth + 1);
    return out;
  }
  return value;
}

// Financial, stock, permission, payroll and approval events. Long retention.
const PROTECTED_ENTITIES = new Set(['invoice', 'payment', 'inventory', 'account_transaction', 'cheque', 'user', 'access_role', 'payroll', 'purchase_order', 'settings', 'proof']);

// Static method to log activity
activityLogSchema.statics.logActivity = async function(data) {
  const { currentContext } = require('../utils/auditContext');
  const ctx = currentContext();
  const {
    action, description, entityType, entityId, entityName, performedBy, performedByName, actionType,
    changes, ipAddress, userAgent, relatedCustomer, relatedJob, relatedInvoice, metadata,
    severity = 'low', tags = [], userId, dataScope, reason, correlationId
  } = data;

  return this.create({
    action,
    description,
    entityType,
    entityId,
    entityName,
    performedBy,
    performedByName,
    actionType,
    changes: changes ? redact(changes) : changes,
    ipAddress: ipAddress || ctx.ipAddress,
    userAgent: userAgent || ctx.userAgent,
    relatedCustomer,
    relatedJob,
    relatedInvoice,
    metadata: metadata ? redact(metadata) : metadata,
    severity,
    tags,
    userId,
    dataScope,
    tenantId: dataScope || (userId ? String(userId) : undefined),
    correlationId: correlationId || ctx.correlationId || require('crypto').randomUUID(),
    reason: reason ? String(reason).slice(0, 500) : undefined,
    protected: data.protected !== undefined ? Boolean(data.protected) : PROTECTED_ENTITIES.has(entityType) || severity === 'critical' || /settings|custom fields/i.test(action || '')
  });
};

/*
  Retention. Ordinary entries are kept AUDIT_RETENTION_DAYS (default 365);
  protected ones AUDIT_PROTECTED_RETENTION_DAYS (default 2922 ≈ 8 years, the
  period Indian company law expects books and records to be kept). Nothing else
  removes entries. Returns the counts; with dryRun nothing is deleted.
*/
activityLogSchema.statics.purgeExpired = async function({ dryRun = true, now = new Date() } = {}) {
  const days = (name, def) => Math.max(1, Number(process.env[name]) || def);
  const ordinaryBefore = new Date(now.getTime() - days('AUDIT_RETENTION_DAYS', 365) * 864e5);
  const protectedBefore = new Date(now.getTime() - days('AUDIT_PROTECTED_RETENTION_DAYS', 2922) * 864e5);
  // Entries written before the `protected` flag existed are judged by their entity type,
  // so legacy financial/permission history gets the long period without rewriting it.
  const kinds = [...PROTECTED_ENTITIES];
  const filter = {
    $or: [
      { protected: { $ne: true }, entityType: { $nin: kinds }, severity: { $ne: 'critical' }, createdAt: { $lt: ordinaryBefore } },
      { $or: [{ protected: true }, { entityType: { $in: kinds } }, { severity: 'critical' }], createdAt: { $lt: protectedBefore } }
    ]
  };
  const eligible = await this.collection.countDocuments(filter);
  if (dryRun) return { dryRun: true, eligible, deleted: 0, ordinaryBefore, protectedBefore };
  const result = await this.collection.deleteMany(filter);
  return { dryRun: false, eligible, deleted: result.deletedCount, ordinaryBefore, protectedBefore };
};
activityLogSchema.statics.redact = redact;

// Static method to get activity for an entity. scopeQuery is a tenant filter
// built by the caller, e.g. { dataScope } or { userId } as a fallback.
activityLogSchema.statics.getEntityActivity = async function(entityType, entityId, scopeQuery) {
  return this.find({ entityType, entityId, ...scopeQuery })
    .populate('performedBy', 'fullName email')
    .populate('relatedCustomer', 'name')
    .populate('relatedJob', 'title')
    .populate('relatedInvoice', 'invoiceNumber')
    .sort({ createdAt: -1 });
};

// Static method to get user activity
activityLogSchema.statics.getUserActivity = async function(scopeQuery, performedBy, limit = 50) {
  const query = { ...scopeQuery };
  if (performedBy) query.performedBy = performedBy;

  return this.find(query)
    .populate('performedBy', 'fullName email')
    .populate('relatedCustomer', 'name')
    .populate('relatedJob', 'title')
    .populate('relatedInvoice', 'invoiceNumber')
    .sort({ createdAt: -1 })
    .limit(limit);
};

// Static method to get activity statistics
activityLogSchema.statics.getActivityStats = async function(scopeQuery, days = 30) {
  const startDate = new Date();
  startDate.setDate(startDate.getDate() - days);

  const [
    totalActivities,
    activitiesByType,
    activitiesByUser,
    recentActivities,
    criticalActivities
  ] = await Promise.all([
    this.countDocuments({ ...scopeQuery, createdAt: { $gte: startDate } }),
    this.aggregate([
      { $match: { ...scopeQuery, createdAt: { $gte: startDate } } },
      { $group: { _id: '$actionType', count: { $sum: 1 } } },
      { $sort: { count: -1 } }
    ]),
    this.aggregate([
      { $match: { ...scopeQuery, createdAt: { $gte: startDate } } },
      { $group: { _id: '$performedBy', count: { $sum: 1 } } },
      { $lookup: { from: 'users', localField: '_id', foreignField: '_id', as: 'user' } },
      { $unwind: '$user' },
      { $project: { userName: '$user.fullName', count: 1 } },
      { $sort: { count: -1 } }
    ]),
    this.find({ ...scopeQuery, createdAt: { $gte: startDate } })
      .populate('performedBy', 'fullName')
      .sort({ createdAt: -1 })
      .limit(10),
    this.countDocuments({ ...scopeQuery, severity: 'critical', createdAt: { $gte: startDate } })
  ]);

  return {
    totalActivities,
    activitiesByType,
    activitiesByUser,
    recentActivities,
    criticalActivities
  };
};

module.exports = mongoose.model('ActivityLog', activityLogSchema);
