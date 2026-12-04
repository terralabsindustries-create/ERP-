const mongoose = require('mongoose');

/**
 * The HSN/SAC a product category gets when the product itself has none
 * (Flex, Offset, Visiting cards, Design service...). Per business. Never a
 * single universal code: a category with no default leaves the line blank and
 * the order shows a warning. Stored on each document line when it is made, so
 * changing a default never alters a document that already exists.
 */
const schema = new mongoose.Schema({
  category: { type: String, required: true, trim: true, maxlength: 80 },
  categoryKey: { type: String, required: true },
  kind: { type: String, enum: ['hsn', 'sac'], default: 'hsn' },
  code: { type: String, required: true, trim: true, uppercase: true, match: [/^\d{4,8}$/, 'HSN/SAC must be 4 to 8 digits'] },
  note: { type: String, trim: true, maxlength: 200 },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  dataScope: { type: String }
}, { timestamps: true });
schema.statics.keyOf = (c) => String(c || '').trim().toLowerCase().replace(/\s+/g, ' ');
schema.index({ dataScope: 1, categoryKey: 1 }, { unique: true, partialFilterExpression: { dataScope: { $type: 'string' } } });
schema.index({ userId: 1, categoryKey: 1 });

module.exports = mongoose.models.HsnDefault || mongoose.model('HsnDefault', schema);
