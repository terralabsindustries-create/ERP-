const mongoose = require('mongoose');

const jobComponentSchema = new mongoose.Schema({
  item: { type: String, required: true },
  quantity: { type: Number, required: true },
  unitPrice: { type: Number, required: true },
  total: { type: Number, required: true }
});

// Invoice item schema for new invoice items feature
const invoiceItemSchema = new mongoose.Schema({
  itemName: { type: String, required: true, trim: true },
  // Set when the rate came from a product's quantity slabs (Product Rates): how it was decided, kept as priced.
  productRateId: { type: mongoose.Schema.Types.ObjectId, ref: 'ProductRate' },
  pricingSnapshot: { type: mongoose.Schema.Types.Mixed },
  // A note for this item (finish, colour, instructions); it becomes the
  // line's description on the invoice raised from the job.
  description: { type: String, trim: true, default: '' },
  quantity: { type: Number, default: 1 },
  unitPrice: { type: Number, default: 0 },
  hsnCode: { type: String, trim: true, uppercase: true },
  gstRate: { type: Number, min: 0, max: 100, default: 18 },
  itemTotal: { type: Number, default: 0 },
  itemType: { type: String, enum: ['Numbers', 'Square Feet'], default: 'Numbers' },
  unit: { type: String, default: 'pieces' },
  totalSquareFeet: { type: Number, default: 0 },
  length: { type: Number, default: 0 },
  width: { type: Number, default: 0 },
  // Length and width are stored in feet; "in" keeps that they were entered in
  // inches, so the form, ticket and bill show inches (and sq in).
  dimensionUnit: { type: String, enum: ['ft', 'in'] }
});

// Design charge schema
const designChargeSchema = new mongoose.Schema({
  amount: { type: Number, required: true, default: 0 },
  sacCode: { type: String, trim: true, uppercase: true },
  gstRate: { type: Number, required: true, min: 0, max: 100, default: 18 },
  totalAmount: { type: Number, default: 0 }
});

const jobSchema = new mongoose.Schema({
  title: {
    type: String,
    required: [true, 'Job title is required'],
    trim: true
  },
  description: {
    type: String,
    trim: true
  },
  customerId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Customer',
    required: true
  },
  status: {
    type: String,
    enum: [
      'inquiry',
      'quotation_sent',
      'quotation_approved',
      'design_in_progress',
      'design_approved',
      'production_ready',
      'ready_for_print',
      'quality_check',
      'completed',
      'delivered',
      'cancelled'
    ],
    default: 'inquiry'
  },
  priority: {
    type: String,
    enum: ['low', 'medium', 'high', 'urgent'],
    default: 'medium'
  },
  estimatedCost: {
    type: Number,
    default: 0
  },
  actualCost: {
    type: Number,
    default: 0
  },
  dueDate: {
    type: Date
  },
  completionDate: {
    type: Date
  },
  components: [jobComponentSchema],
  // New invoice items array
  items: [invoiceItemSchema],
  // Design charge
  designCharge: designChargeSchema,
  files: [{
    fileName: String,
    fileUrl: String,
    uploadedAt: { type: Date, default: Date.now },
    uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
  }],
  notes: {
    type: String,
    trim: true
  },
  specialInstructions: {
    type: String,
    trim: true
  },
  pricingDetails: {
    materialCost: { type: Number, default: 0 },
    laborCost: { type: Number, default: 0 },
    overheadCost: { type: Number, default: 0 },
    profitMargin: { type: Number, default: 0 },
    discountAmount: { type: Number, default: 0 },
    discountPercentage: { type: Number, default: 0 },
    taxAmount: { type: Number, default: 0 },
    finalAmount: { type: Number, default: 0 },
    hsnCode: { type: String, trim: true, uppercase: true },
    gstRate: { type: Number, min: 0, max: 100, default: 18 },
    cgstAmount: { type: Number, default: 0 },
    sgstAmount: { type: Number, default: 0 },
    igstAmount: { type: Number, default: 0 },
    isInterState: { type: Boolean, default: false }
  },
  // Walk-in specific fields
  isWalkIn: {
    type: Boolean,
    default: false
  },
  customerName: {
    type: String,
    trim: true
  },
  customerPhone: {
    type: String,
    trim: true
  },
  agentName: {
    type: String,
    trim: true
  },
  assignedOperator: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User' // logins are the staff
  },
  // Print specifications
  printSpecs: {
    paperType: { type: String },
    // Sheets of that paper the job uses, when the paper is a stock item; the
    // job's paper line (items) carries the same count, rate and stock unit.
    sheets: { type: Number, min: 0 },
    colorType: { type: String, enum: ['color', 'black_white'], default: 'color' },
    printSize: { type: String },
    quantity: { type: Number, default: 1 },
    binding: { type: String },
    lamination: { type: String },
    bindingType: { type: String },
    gsm: { type: Number, min: 0 },
    printMethod: { type: String },
    finishing: { type: String },
    imposition: { type: String },
    artworkRef: { type: String },
    productionNotes: { type: String },
    additionalProcesses: { type: String },
    // Every line of a multi-line order, kept apart (lines are never merged).
    lines: { type: [mongoose.Schema.Types.Mixed], default: undefined }
  },

  // ---- Sales order (routes/salesOrders.js). A sales order IS a job ticket:
  // the same record moves through approval and production, so there is one
  // order, one job and one invoice, never copies of each other. Jobs made any
  // other way have none of these fields and behave exactly as before.
  isSalesOrder: { type: Boolean, default: false },
  orderNumber: { type: String, trim: true },
  orderDate: { type: Date },
  projectName: { type: String, trim: true, maxlength: 150 },
  salesType: { type: String, trim: true, maxlength: 40 },
  partyType: { type: String },
  // Whether the customer takes a copy of the order (default) or not.
  copyOption: { type: String, enum: ['copy', 'no_copy'], default: 'copy' },
  quotationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Quotation' },
  // Set while the order is live; unique, so one quotation has one live order.
  activeQuotationKey: { type: String },
  clientRequestId: { type: String }, // a retried create returns the same order
  customerSnapshot: {
    name: String, mobile: String, state: String, gstin: String, address: String
  },
  orderLines: { type: [mongoose.Schema.Types.Mixed], default: undefined },
  otherCharges: { type: [mongoose.Schema.Types.Mixed], default: undefined },
  orderTotals: { type: mongoose.Schema.Types.Mixed },
  // GST type decided when the order was priced (utils/gstPlace.js); the invoice takes it as is.
  // Kept in step with the deliveries by services/deliverySync.js.
  deliveredQuantity: { type: Number, min: 0 },
  deliveryState: { type: String, enum: ['none', 'partial', 'complete'] },
  proofExemption: { active: Boolean, reason: String, by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }, byName: String, at: Date },
  isInterState: { type: Boolean },
  placeOfSupply: { type: String },
  approval: {
    status: { type: String, enum: ['pending', 'approved', 'cancelled'] },
    by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    byName: String,
    at: Date,
    note: String
  },
  production: { type: mongoose.Schema.Types.Mixed },
  salesInvoiceId: { type: mongoose.Schema.Types.ObjectId, ref: 'Invoice' },
  salesInvoiceClaimAt: { type: Date },
  /*
    "Not billed / do not invoice" (utils/jobBillingHold.js). While active, no
    invoice can be raised for or linked to the job. Set and lifted only with
    "Jobs: Billing Hold"; who, when and why are kept (and in the activity log).
  */
  billingHold: {
    active: { type: Boolean, default: undefined },
    reason: { type: String, trim: true, maxlength: 300 },
    setBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    setByName: String,
    setAt: Date,
    clearedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    clearedByName: String,
    clearedAt: Date
  },
  // "Your job is ready" WhatsApp messages (POST /api/jobs/:id/notify-ready).
  // Meta accepts a free-text message and reports later, by webhook, whether it
  // was delivered: outside the 24-hour customer-service window it fails with
  // 131047. routes/whatsapp.js applies those updates here, so the job shows
  // what really happened instead of "sent". Only the last 10 are kept.
  readyNotices: {
    type: [{
      _id: false,
      channel: { type: String, enum: ['whatsapp'], default: 'whatsapp' },
      via: { type: String, enum: ['template', 'text'] },
      template: String,
      messageId: String,
      status: { type: String, enum: ['accepted', 'sent', 'delivered', 'read', 'failed'] },
      failureCode: String,
      failureReason: String,
      at: Date,
      updatedAt: Date,
      byName: String
    }],
    default: undefined
  },
  // Key of the business's own board stage the job sits in (utils/jobStages.js);
  // unset when it is in the built-in stage named by `status`.
  boardStage: { type: String, maxlength: 24 },
  // Flow tracking
  flowStage: {
    type: String,
    enum: [
      'customer_inquiry',
      'job_handler_assigned',
      'accountant_review',
      'quotation_sent',
      'quotation_approved',
      'design_in_progress',
      'design_approved',
      'production_ready',
      'ready_for_print',
      'quality_check',
      'payment_pending',
      'payment_collected',
      'job_complete',
      'product_received',
      'exited'
    ],
    default: 'customer_inquiry'
  },
  flowHistory: [{
    stage: String,
    enteredAt: { type: Date, default: Date.now },
    handlerName: String,
    remarks: String,
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
  }],
  // Assignment info
  assignedTo: {
    handlerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    handlerName: String,
    assignedAt: { type: Date, default: Date.now }
  },
  createdBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  dataScope: {
    type: String,
    index: true,
    description: 'Data scope for multi-tenant isolation. All users with same dataScope share this data.'
  }
}, {
  timestamps: true,
  toJSON: { virtuals: true },
  toObject: { virtuals: true }
});

// A status changed from anywhere else takes the job out of the business's own stage.
jobSchema.pre('save', function (next) {
  if (!this.isNew && this.isModified('status') && !this.isModified('boardStage')) this.boardStage = undefined;
  next();
});

// Indexes
jobSchema.index({ title: 'text', description: 'text' });
jobSchema.index({ status: 1, priority: 1 });
jobSchema.index({ customerId: 1 });
jobSchema.index({ 'readyNotices.messageId': 1 }, { sparse: true });
jobSchema.index({ userId: 1 });
// dataScope alone is indexed on the field itself (index: true).
jobSchema.index({ dataScope: 1, status: 1 });
jobSchema.index({ dataScope: 1, createdAt: -1 });
jobSchema.index({ dataScope: 1, status: 1, dueDate: 1 });
jobSchema.index({ dataScope: 1, customerId: 1, createdAt: -1 });
jobSchema.index({ dueDate: 1 });
jobSchema.index({ dataScope: 1, orderNumber: 1 }, { unique: true, partialFilterExpression: { orderNumber: { $type: 'string' } } });
jobSchema.index({ dataScope: 1, activeQuotationKey: 1 }, { unique: true, partialFilterExpression: { activeQuotationKey: { $type: 'string' } } });
jobSchema.index({ dataScope: 1, clientRequestId: 1 }, { unique: true, partialFilterExpression: { clientRequestId: { $type: 'string' } } });
jobSchema.index({ dataScope: 1, isSalesOrder: 1, 'approval.status': 1, orderDate: -1 });
jobSchema.index({ createdAt: -1 });

// Populate virtual relationships
jobSchema.virtual('customer', {
  ref: 'Customer',
  localField: 'customerId',
  foreignField: '_id',
  justOne: true
});

jobSchema.virtual('invoices', {
  ref: 'Invoice',
  localField: '_id',
  foreignField: 'jobId'
});

// Deliveries (dispatch / challans) made for this job; the Job Tickets list shows the latest.
jobSchema.virtual('deliveries', {
  ref: 'Delivery',
  localField: '_id',
  foreignField: 'jobId'
});

jobSchema.virtual('payments', {
  ref: 'Payment',
  localField: '_id',
  foreignField: 'jobId'
});

jobSchema.virtual('proofs', {
  ref: 'Proof',
  localField: '_id',
  foreignField: 'jobId'
});

// Pre-save middleware to calculate totals
jobSchema.pre('save', function(next) {
  if (this.components && this.components.length > 0) {
    this.estimatedCost = this.components.reduce((sum, comp) => sum + comp.total, 0);
  }
  next();
});

// Methods
jobSchema.methods.updateFlowStage = function(newStage, handlerName, remarks, updatedBy) {
  this.flowStage = newStage;
  this.flowHistory.push({
    stage: newStage,
    handlerName: handlerName,
    remarks: remarks,
    updatedBy: updatedBy
  });
  
  // Update status based on flow stage
  if (newStage === 'design_approved') this.status = 'design_approved';
  else if (newStage === 'production_ready') this.status = 'production_ready';
  else if (newStage === 'quality_check') this.status = 'quality_check';
  else if (newStage === 'job_complete') {
    this.status = 'completed';
    this.completionDate = new Date();
  }
  
  return this.save();
};

jobSchema.methods.assignToOperator = function(operatorId, operatorName) {
  this.assignedOperator = operatorId;
  this.assignedTo = {
    handlerId: operatorId,
    handlerName: operatorName,
    assignedAt: new Date()
  };
  return this.save();
};

module.exports = mongoose.model('Job', jobSchema);
