const express = require('express');
const mongoose = require('mongoose');
const { body, query } = require('express-validator');
const Remark = require('../models/Remark');
const Job = require('../models/Job');
const Invoice = require('../models/Invoice');
const { validate } = require('../middleware/validate');
const { userCan } = require('../middleware/requirePermission');
const { orgScope } = require('../utils/accessScope');
const { jobWorkScope } = require('../utils/jobAccess');
const { invoiceReadScope } = require('../utils/invoiceScope');
const { notify } = require('../utils/notify');
const { canApprove } = require('../utils/invoiceApproval');

/*
  Remarks, doubts and edit requests on a job ticket or a bill.

    GET   /?entityType=job|invoice&entityId=…[&includeJob=1]
    POST  /   { entityType, entityId, kind: remark|doubt|edit, text }
    PATCH /:id { resolved }

  Reading needs the job or bill to be visible to the login (its usual scope;
  the printing team — "Invoicing: Approve" — sees the whole business). Writing
  also needs a working permission on it: for jobs "Jobs: Create & Edit" or
  "Jobs: Change Status"; for bills "Invoicing: Create & Edit" or
  "Invoicing: Approve". Resolving: the author, a reviewer or the admin.
*/
const router = express.Router();
const NOT_FOUND = { status: 'error', message: 'Not found' };

async function visible(user, entityType, entityId) {
  if (!mongoose.isValidObjectId(entityId)) return null;
  if (entityType === 'job') {
    const scope = canApprove(user) ? orgScope(user) : jobWorkScope(user);
    return Job.findOne({ $and: [{ _id: entityId }, scope] }).select('_id title userId assignedTo.handlerId').lean();
  }
  const scope = canApprove(user) ? orgScope(user) : await invoiceReadScope(user);
  const noGst = userCan(user, 'Invoicing (View No GST)') ? {} : { noGst: { $ne: true } };
  return Invoice.findOne({ $and: [{ _id: entityId }, scope, noGst] }).select('_id invoiceNumber jobId userId').lean();
}

const mayWrite = (user, entityType) =>
  entityType === 'job'
    ? userCan(user, 'Jobs: Create & Edit') || userCan(user, 'Jobs: Change Status') || canApprove(user)
    : userCan(user, 'Invoicing: Create & Edit') || canApprove(user);

router.get('/', [
  query('entityType').isIn(['job', 'invoice']),
  query('entityId').isMongoId()
], validate, async (req, res) => {
  try {
    const { entityType, entityId } = req.query;
    const target = await visible(req.user, entityType, entityId);
    if (!target) return res.status(404).json(NOT_FOUND);
    const ids = [{ entityType, entityId: target._id }];
    // A bill's thread can show its job ticket's remarks too.
    if (entityType === 'invoice' && req.query.includeJob === '1' && target.jobId) ids.push({ entityType: 'job', entityId: target.jobId });
    const remarks = await Remark.find({ ...orgScope(req.user), $or: ids }).sort({ createdAt: 1 }).lean();
    res.json({ status: 'success', data: { remarks, canWrite: mayWrite(req.user, entityType) } });
  } catch (error) {
    console.error('List remarks error:', error);
    res.status(500).json({ status: 'error', message: 'Could not load the remarks' });
  }
});

router.post('/', [
  body('entityType').isIn(['job', 'invoice']).withMessage('Remarks are on a job or a bill'),
  body('entityId').isMongoId().withMessage('Choose the job or bill'),
  body('kind').optional().isIn(['remark', 'doubt', 'edit']),
  body('text').isString().trim().isLength({ min: 1, max: 1000 }).withMessage('Write the remark (up to 1,000 characters)')
], validate, async (req, res) => {
  try {
    const { entityType, entityId } = req.body;
    if (!mayWrite(req.user, entityType)) return res.status(403).json({ status: 'error', code: 'PERMISSION_DENIED', message: 'You can read these remarks but not add one.' });
    const target = await visible(req.user, entityType, entityId);
    if (!target) return res.status(404).json(NOT_FOUND);
    const remark = await Remark.create({
      entityType, entityId: target._id, kind: req.body.kind || 'remark', text: req.body.text,
      authorId: req.user._id, authorName: req.user.fullName || req.user.email, userId: req.user._id, dataScope: req.user.dataScope
    });
    // Tell the people on this job or bill: who made it, its handler, and
    // whoever wrote on it before — so a doubt raised by the printing team
    // reaches the bill's maker, and their answer reaches the printing team.
    const earlier = await Remark.distinct('authorId', { ...orgScope(req.user), entityType, entityId: target._id });
    const label = entityType === 'invoice' ? target.invoiceNumber : target.title;
    const KIND = { remark: 'Remark', doubt: 'Doubt', edit: 'Edit request' };
    await notify({
      recipients: [target.userId, target.assignedTo?.handlerId, ...earlier],
      actor: req.user,
      type: 'remark',
      title: `${KIND[remark.kind] || 'Remark'} on ${label}`,
      message: remark.text.length > 140 ? `${remark.text.slice(0, 139)}…` : remark.text,
      link: entityType === 'invoice' ? `/invoices?q=${encodeURIComponent(label)}` : `/jobs?q=${encodeURIComponent(label)}`,
      entityType,
      entityId: target._id
    });
    res.status(201).json({ status: 'success', data: { remark } });
  } catch (error) {
    console.error('Add remark error:', error);
    res.status(500).json({ status: 'error', message: 'Could not save the remark' });
  }
});

router.patch('/:id', [body('resolved').isBoolean().toBoolean()], validate, async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json(NOT_FOUND);
    const remark = await Remark.findOne({ _id: req.params.id, ...orgScope(req.user) });
    if (!remark || !(await visible(req.user, remark.entityType, remark.entityId))) return res.status(404).json(NOT_FOUND);
    const own = String(remark.authorId) === String(req.user._id);
    if (!own && !canApprove(req.user)) return res.status(403).json({ status: 'error', code: 'PERMISSION_DENIED', message: 'Only its author or the printing team can resolve this.' });
    remark.resolved = req.body.resolved;
    remark.resolvedBy = req.body.resolved ? req.user._id : undefined;
    remark.resolvedByName = req.body.resolved ? req.user.fullName || req.user.email : undefined;
    remark.resolvedAt = req.body.resolved ? new Date() : undefined;
    await remark.save();
    res.json({ status: 'success', data: { remark } });
  } catch (error) {
    console.error('Resolve remark error:', error);
    res.status(500).json({ status: 'error', message: 'Could not update the remark' });
  }
});

module.exports = router;
