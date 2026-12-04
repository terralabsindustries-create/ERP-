const mongoose = require('mongoose');

const quotationItemSchema = new mongoose.Schema({
  item_name: { type: String, required: true, trim: true },
  pricing_snapshot: { type: mongoose.Schema.Types.Mixed },
  description: { type: String, trim: true, default: '' },
  // Filled from the stock item when one is picked; carried onto the invoice.
  hsn_code: { type: String, trim: true, uppercase: true, default: '' },
  quantity: { type: Number, required: true, min: [0.01, 'Quantity must be greater than 0'] },
  unit_price: { type: Number, required: true, min: [0, 'Unit price cannot be negative'] },
  unit: {
    type: String,
    enum: ['pieces', 'boxes', 'reams', 'kg', 'grams', 'liters', 'meters', 'sqft', 'sqm', 'rolls', 'sheets'],
    default: 'pieces'
  },
  // Area pricing (unit sqft/sqm): one piece is length × width, and the rate is
  // charged on area_per_piece × quantity = total_area. See utils/billing.js.
  // An older sq ft line has no dimensions; its quantity is the area.
  length: { type: Number, default: 0, min: 0 },
  width: { type: Number, default: 0, min: 0 },
  area_per_piece: { type: Number, default: 0 },
  total_area: { type: Number, default: 0 },
  // "in": length/width (stored in feet) were entered in inches; shown in inches and sq in.
  dimension_unit: { type: String, enum: ['ft', 'in'] },
  // GST on the line at its rate (utils/billing.js gstTotals).
  tax_rate: { type: Number, default: 0, min: 0, max: 100 },
  tax_amount: { type: Number, default: 0 },
  // The line amount — quantity (or total area) × unit price — plus its GST.
  // Quotations written without GST (Oct–Nov 2026) have no tax in it.
  total_amount: { type: Number, required: true, min: 0 }
});

const quotationSchema = new mongoose.Schema({
  quotationNumber: {
    type: String,
    required: true,
    trim: true
    // Uniqueness is enforced per-tenant below, not globally — see the
    // dataScope/userId compound indexes. A bare `unique: true` here would make
    // it a single shared numbering sequence across every business on Terralabs ERP.
  },
  customer_id: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Customer',
    required: [true, 'Customer is required']
  },
  // A quotation started from a job remains attached when converted to an invoice.
  jobId: { type: mongoose.Schema.Types.ObjectId, ref: 'Job' },
  // 'gst' when the quotation carries any GST. is_interstate: the GST is IGST
  // (supply to another state) rather than CGST + SGST.
  gst_type: {
    type: String,
    enum: ['gst', 'non_gst'],
    default: 'non_gst'
  },
  is_interstate: {
    type: Boolean,
    default: false
  },
  valid_until: {
    type: Date
  },
  // Optional delivery address for this quotation. When empty, use the
  // customer's billing address on the PDF.
  shipping_address: { type: String, trim: true, default: '' },
  items: [quotationItemSchema],
  // Sum of the line amounts.
  subtotal: { type: Number, default: 0 },
  // Design & pre-press work, shown as its own line in the totals. Carried onto
  // the invoice unchanged when the quotation is converted.
  design_charge: { type: Number, default: 0, min: [0, 'Design charge cannot be negative'] },
  design_charge_tax_rate: { type: Number, default: 0, min: 0, max: 100 },
  design_charge_tax_amount: { type: Number, default: 0 },
  // Taken off before tax, shared across the lines and design charge by value
  // (utils/billing.js applyGst); carried onto the invoice.
  discount_amount: { type: Number, default: 0, min: [0, 'Discount cannot be negative'] },
  // All the GST on the quotation (lines and design charge), and its split.
  tax_amount: { type: Number, default: 0 },
  cgst_amount: { type: Number, default: 0 },
  sgst_amount: { type: Number, default: 0 },
  igst_amount: { type: Number, default: 0 },
  // subtotal + design_charge − discount_amount + tax_amount.
  total_amount: { type: Number, default: 0 },
  status: {
    type: String,
    // draft/sent/approved/rejected are the working lifecycle.
    // expired  - validity date passed without a decision
    // converted- an invoice was raised from this quotation (terminal)
    // closed   - manually closed off, no further action (terminal)
    enum: ['draft', 'sent', 'approved', 'rejected', 'expired', 'converted', 'closed'],
    default: 'draft'
  },

  // Set when the quotation is turned into an invoice.
  convertedInvoiceId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Invoice'
  },
  convertedInvoiceNumber: { type: String, trim: true },
  convertedAt: { type: Date },
  // The status the quotation had before it was converted, so it goes back to
  // exactly that when its invoice is deleted (draft) or cancelled.
  // Short-lived claim taken while an invoice is being raised, so two simultaneous
  // conversions cannot both proceed. Always cleared when the attempt ends.
  conversionLockAt: { type: Date },
  statusBeforeConversion: { type: String, enum: ['draft', 'sent', 'approved'] },
  // Audit trail of every invoice this quotation has been converted to. Kept
  // even when an invoice is later deleted/cancelled. Invoice numbers are never
  // reused: a re-conversion always receives a fresh number.
  conversionHistory: [{
    _id: false,
    invoiceId: { type: mongoose.Schema.Types.ObjectId },
    invoiceNumber: { type: String },
    convertedAt: { type: Date },
    releasedAt: { type: Date },
    releasedReason: { type: String, enum: ['invoice_deleted', 'invoice_cancelled'] }
  }],

  payment_link: { type: String, trim: true },
  terms_conditions: { type: String, trim: true },
  notes: { type: String, trim: true },
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  dataScope: {
    type: String,
    index: true
  }
}, { timestamps: true });

quotationSchema.index({ userId: 1, status: 1 });

// quotationNumber only needs to be unique within one tenant, not across all of
// them — two businesses each having their own "QUO-202608-0001" is correct,
// not a collision. Split by whether dataScope is the modern per-tenant string
// or absent (pre-dataScope accounts, scoped by userId instead).
quotationSchema.index(
  { dataScope: 1, quotationNumber: 1 },
  { unique: true, partialFilterExpression: { dataScope: { $type: 'string' } } }
);
quotationSchema.index(
  { userId: 1, quotationNumber: 1 },
  { unique: true, partialFilterExpression: { dataScope: null } }
);

quotationSchema.statics.generateQuotationNumber = async function(userId, dataScope) {
  const today = new Date();
  const year = today.getFullYear();
  const month = String(today.getMonth() + 1).padStart(2, '0');

  const startOfMonth = new Date(year, today.getMonth(), 1);
  const endOfMonth = new Date(year, today.getMonth() + 1, 0);

  const countQuery = dataScope
    ? { dataScope, createdAt: { $gte: startOfMonth, $lte: endOfMonth } }
    : { userId, createdAt: { $gte: startOfMonth, $lte: endOfMonth } };

  const count = await this.countDocuments(countQuery);
  let seq = count + 1;
  let quotationNumber = `QUO-${year}${month}-${String(seq).padStart(4, '0')}`;

  // Rebuild the query each pass — reusing one object would keep testing the
  // first number forever and spin here indefinitely.
  const scope = dataScope ? { dataScope } : { userId };
  const MAX_ATTEMPTS = 10000;
  let attempts = 0;

  while (await this.findOne({ ...scope, quotationNumber })) {
    seq++;
    quotationNumber = `QUO-${year}${month}-${String(seq).padStart(4, '0')}`;
    if (++attempts >= MAX_ATTEMPTS) {
      throw new Error(`Could not allocate a unique quotation number after ${MAX_ATTEMPTS} attempts`);
    }
  }

  return quotationNumber;
};

module.exports = mongoose.model('Quotation', quotationSchema);
