// Platform access is granted to explicit account IDs, never to a tenant role.
// Set CARBON_OWNER_USER_IDS to one or more comma-separated MongoDB User IDs in the
// server environment. With nothing configured nobody has platform access.
const ownerIds = () => (process.env.CARBON_OWNER_USER_IDS || '')
  .split(',')
  .map((id) => id.trim().toLowerCase())
  .filter(Boolean);

const isCarbonOwner = (user) => Boolean(user && user._id && ownerIds().includes(String(user._id).toLowerCase()));

/** Express middleware: the caller must already be authenticated (protect) and be a platform owner. */
const requireCarbonOwner = (req, res, next) => {
  if (!isCarbonOwner(req.user)) {
    return res.status(403).json({ status: 'error', message: 'Carbon owner access is required.' });
  }
  res.set('Cache-Control', 'no-store');
  return next();
};

const ownerIdSet = () => new Set(ownerIds());

module.exports = { isCarbonOwner, requireCarbonOwner, ownerIdSet };
