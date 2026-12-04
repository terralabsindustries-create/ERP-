const Job = require('../models/Job');
const { orgScope } = require('./accessScope');
const { staffScopeQuery, canViewAllStaffData } = require('./dataScopeHelper');
const { isDesigner } = require('./invoiceApproval');

/*
  Which bills a login may READ.

  Everyone keeps the existing rule (staffScopeQuery): the bills they created,
  or the whole business for the admin and "view all data" logins. A designer
  without "view all" also reads the bills of job tickets they created or are
  the handler of — read-only: every write route keeps staffScopeQuery and its
  own permission. Always within the business (dataScope).
*/
async function invoiceReadScope(user) {
  const base = staffScopeQuery(user);
  if (canViewAllStaffData(user) || !isDesigner(user) || !user.dataScope) return base;
  const jobIds = await Job.find({ ...orgScope(user), $or: [{ userId: user._id }, { 'assignedTo.handlerId': user._id }] }).distinct('_id');
  return { dataScope: user.dataScope, $or: [{ userId: user._id }, { jobId: { $in: jobIds } }] };
}

module.exports = { invoiceReadScope };
