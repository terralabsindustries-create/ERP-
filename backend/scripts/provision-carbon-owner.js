/**
 * Create (or update) the Carbon platform-owner login.
 *
 *   CARBON_OWNER_EMAIL=owner@example.com CARBON_OWNER_PASSWORD='...' \
 *     node scripts/provision-carbon-owner.js
 *
 * - The password is read from the environment only (never stored in the repo, never
 *   echoed) and is hashed by the User model (bcrypt) before it is saved.
 * - Platform access is granted by user ID: the script prints the ID, which you add to
 *   CARBON_OWNER_USER_IDS in the server environment. Nothing in the database marks an
 *   account as owner, so a business admin can never promote themselves.
 * - Re-running with the same email resets the password; the user ID stays the same.
 * - Uses MONGODB_URI (from the environment or backend/.env). Check which database that
 *   is before running: it writes one user document.
 */
require('dotenv').config();
const crypto = require('crypto');
const mongoose = require('mongoose');
const User = require('../src/models/User');

const MIN_PASSWORD_LENGTH = 8;

async function provisionCarbonOwner({ email, password, fullName = 'Carbon Owner' }) {
  const normalized = String(email || '').trim().toLowerCase();
  if (!/^\S+@\S+\.\S+$/.test(normalized)) throw new Error('CARBON_OWNER_EMAIL must be a valid email address.');
  if (String(password || '').length < MIN_PASSWORD_LENGTH) throw new Error(`CARBON_OWNER_PASSWORD must be at least ${MIN_PASSWORD_LENGTH} characters.`);

  let user = await User.findOne({ email: normalized }).select('+password');
  const created = !user;
  if (!user) {
    user = new User({
      email: normalized, fullName, role: 'admin', status: 'active', isActive: true,
      companyName: 'Carbon Platform', dataScope: `scope_owner_${crypto.randomBytes(8).toString('hex')}`
    });
  } else if (user.status === 'invited') {
    user.status = 'active';
  }
  user.isActive = true;
  user.password = password; // hashed by the model's pre-save hook
  await user.save();
  return { id: String(user._id), email: user.email, created };
}

module.exports = { provisionCarbonOwner };

if (require.main === module) {
  (async () => {
    const uri = process.env.MONGODB_URI;
    if (!uri) throw new Error('MONGODB_URI is not set.');
    await mongoose.connect(uri);
    try {
      const result = await provisionCarbonOwner({ email: process.env.CARBON_OWNER_EMAIL, password: process.env.CARBON_OWNER_PASSWORD });
      const ids = (process.env.CARBON_OWNER_USER_IDS || '').split(',').map((s) => s.trim()).filter(Boolean);
      console.log(`${result.created ? 'Created' : 'Updated'} owner login ${result.email}`);
      console.log(`User ID: ${result.id}`);
      console.log(ids.includes(result.id)
        ? 'CARBON_OWNER_USER_IDS in this environment already includes it.'
        : `Next: add this ID to CARBON_OWNER_USER_IDS on the server (comma-separated), then restart: CARBON_OWNER_USER_IDS=${[...ids, result.id].join(',')}`);
    } finally {
      await mongoose.disconnect();
    }
  })().catch((error) => { console.error(error.message); process.exit(1); });
}
