const mongoose = require('mongoose');

/*
  End-of-day verification of a payment account (cash drawer, wallet, bank):
  what the books expected at the end of the India-calendar day, what was
  actually counted, the variance, a required note, who verified and when.
  A variance is settled with the existing balance adjustment entry
  (routes/paymentAccounts.js), whose id is kept here. One per account per day.
*/
const collectionVerificationSchema = new mongoose.Schema({
  paymentAccountId: { type: mongoose.Schema.Types.ObjectId, ref: 'PaymentAccount', required: true },
  accountName: { type: String, trim: true },
  accountKind: { type: String },
  day: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
  expected: { type: Number, required: true },
  counted: { type: Number, required: true },
  variance: { type: Number, required: true },
  note: { type: String, required: true, trim: true, minlength: 3, maxlength: 500 },
  adjustmentEntryId: { type: mongoose.Schema.Types.ObjectId, ref: 'AccountTransaction' },
  verifiedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  verifiedByName: { type: String, trim: true },
  verifiedAt: { type: Date, default: Date.now },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  dataScope: { type: String }
}, { timestamps: true });

collectionVerificationSchema.index(
  { dataScope: 1, paymentAccountId: 1, day: 1 },
  { unique: true, name: 'one_verification_per_account_day' }
);
collectionVerificationSchema.index({ dataScope: 1, day: -1 });

module.exports = mongoose.model('CollectionVerification', collectionVerificationSchema);
