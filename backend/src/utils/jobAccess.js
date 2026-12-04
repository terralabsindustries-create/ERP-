const { orgScope } = require('./accessScope');
const { canViewAllStaffData } = require('./dataScopeHelper');

/*
  Which job tickets a login may see.

  The admin, and every login with "Can view all staff data" (canViewAllData,
  set on the Shop manager, Accountant and Printing team starter roles), see
  all of the business's job tickets. Every other login — designers, front
  desk, press operators, dispatch — sees the job tickets it created, and
  where it works on a job (jobWorkScope) also those it is the handler of.
  The creator is the job's `userId` (with `createdBy`), set from the
  authenticated login when the job is created and never taken from a request.

  Seeing a job is not permission to change it: editing, status changes,
  invoicing and deleting still need their own permissions on top of this.
*/
const ownJobsOnly = (user) => user.role !== 'admin' && !canViewAllStaffData(user);

/** Filter for the job tickets a login may see (spread into a query or a $match). */
// No $or/$and here: callers spread this next to their own $or (search) or $and.
const jobScope = (user) => (ownJobsOnly(user) ? { ...orgScope(user), userId: user._id } : orgScope(user));

/**
 * Working scope for one login: what jobScope allows, plus — for logins that
 * see only their own — the job tickets they are the handler of (assigned to
 * them). Returned as an $and-safe object; use it as one element of an $and
 * (never spread it next to another $or). Used where a designer works on a job:
 * the list, opening, editing, printing and moving it on.
 */
const jobWorkScope = (user) =>
  ownJobsOnly(user) ? { ...orgScope(user), $or: [{ userId: user._id }, { 'assignedTo.handlerId': user._id }] } : orgScope(user);

module.exports = { jobScope, ownJobsOnly, jobWorkScope };
