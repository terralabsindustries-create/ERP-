const crypto = require('crypto');
const { jwtSecret } = require('../middleware/auth');

/*
  A link to ONE invoice's PDF that opens without an ERP login: what "Share" and
  the WhatsApp message give the customer.

  The link carries the invoice id, an expiry and an HMAC of both made with the
  server secret (domain-separated from the proof links). It names exactly one
  invoice, so it cannot be turned into a link to another invoice or to any page
  of the app; changing a character, the id or the expiry makes it invalid.
  The server only ever answers with that invoice's PDF (routes/invoiceShare.js).
*/
const DOMAIN = 'invoice-share-v1';
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

const signatureFor = (invoiceId, expires) => crypto
  .createHmac('sha256', jwtSecret())
  .update(`${DOMAIN}:${invoiceId}:${expires}`)
  .digest('hex');

/** The path, below the API's /api prefix, of the share link of an invoice. */
function sharePath(invoiceId, now = Date.now()) {
  const expires = now + MAX_AGE_MS;
  return { path: `/invoice-share/${invoiceId}/${expires}/${signatureFor(String(invoiceId), expires)}`, expiresAt: new Date(expires) };
}

function validShare(invoiceId, expiresText, signature, now = Date.now()) {
  const expires = Number(expiresText);
  if (!Number.isSafeInteger(expires) || expires < now || expires > now + MAX_AGE_MS) return false;
  if (typeof signature !== 'string' || !/^[a-f0-9]{64}$/.test(signature)) return false;
  return crypto.timingSafeEqual(Buffer.from(signature, 'hex'), Buffer.from(signatureFor(String(invoiceId), expires), 'hex'));
}

/** The absolute link, on the address the API is served from (BASE_URL when set, as for other customer links). */
function shareUrl(req, invoiceId) {
  const base = (process.env.BASE_URL || `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '');
  const { path, expiresAt } = sharePath(invoiceId);
  return { url: `${base}/api${path}`, expiresAt };
}

module.exports = { sharePath, validShare, shareUrl, MAX_AGE_MS };
