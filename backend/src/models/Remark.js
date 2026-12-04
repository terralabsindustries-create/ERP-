const mongoose = require('mongoose');

/*
  Internal notes on a job ticket or a bill: the printing team's (and
  everyone's) edits asked for, doubts and remarks, with who wrote them, when,
  and whether they were resolved. Never printed on a customer document.
  routes/remarks.js decides who may read and write them.
*/
const remarkSchema = new mongoose.Schema({
  entityType: { type: String, enum: ['job', 'invoice'], required: true },
  entityId: { type: mongoose.Schema.Types.ObjectId, required: true },
  kind: { type: String, enum: ['remark', 'doubt', 'edit'], default: 'remark' },
  text: { type: String, required: true, trim: true, maxlength: 1000 },
  authorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  authorName: { type: String, trim: true },
  resolved: { type: Boolean, default: false },
  resolvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  resolvedByName: String,
  resolvedAt: Date,
  // Business scope (orgScope): dataScope, or the login for a business without one.
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  dataScope: { type: String }
}, { timestamps: true });

remarkSchema.index({ dataScope: 1, entityType: 1, entityId: 1, createdAt: 1 });

module.exports = mongoose.model('Remark', remarkSchema);
