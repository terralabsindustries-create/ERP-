// Platform access is granted to explicit account IDs, never to a tenant role.
// Set CARBON_OWNER_USER_IDS to one or more MongoDB User IDs in the server environment.
const isCarbonOwner = (user) => Boolean(user && (process.env.CARBON_OWNER_USER_IDS || '')
  .split(',')
  .map((id) => id.trim().toLowerCase())
  .filter(Boolean)
  .includes(String(user._id).toLowerCase()));

module.exports = { isCarbonOwner };
