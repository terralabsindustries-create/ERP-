'use strict';

/**
 * Proof approval gate. A job cannot move on to "Proof / Design Approved" or
 * any later production stage until its artwork has a proof the customer has
 * approved. Uploading a new version of the proof resets that approval
 * (models/Proof.js), so changed artwork needs approving again.
 *
 * A business that does not approve proofs can switch the whole gate off
 * (Production Board → Customise stages).
 *
 * A job that genuinely needs no proof (reprint of approved artwork, plain
 * stationery) can be exempted by a login with "Jobs: Proof Exemption", with a
 * mandatory reason, recorded on the job and in the audit log.
 */
const Proof = require('../models/Proof');
const { businessSettings } = require('../utils/businessSettings');
const { userCan } = require('../middleware/requirePermission');

// Order of the job stages; the gate is the entry to design_approved.
const ORDER = ['inquiry', 'quotation_sent', 'quotation_approved', 'design_in_progress', 'design_approved', 'production_ready', 'ready_for_print', 'quality_check', 'completed', 'delivered'];
const GATE = ORDER.indexOf('design_approved');
const stageIndex = (s) => ORDER.indexOf(s);

class ProofGateError extends Error {
  constructor(status, code, message, extra) { super(message); this.status = status; this.code = code; this.extra = extra; }
}

/** False when the business has switched proof approval off. */
const proofRequired = async (user) => (await businessSettings(user)).requireProofApproval !== false;

const needsGate = (from, to) => stageIndex(to) >= GATE && stageIndex(from) < GATE;

/**
 * Throws ProofGateError when `job` may not move from its current status to
 * `to`. Resolves { exempted } (true when an authorised exemption was used).
 * `scope` is the business filter for the proof lookup.
 */
/** The latest proof of a job, in the form the screens show it. */
async function proofSummary(jobId, scope = {}) {
  const proof = jobId ? await Proof.findOne({ jobId, ...scope }).sort({ updatedAt: -1 }).select('proofNumber status version approval.status approval.approvedAt approval.approvedByName approval.approvalNotes files').lean() : null;
  const hasArtwork = !!proof && Array.isArray(proof.files) && proof.files.length > 0;
  const approved = hasArtwork && proof.status === 'approved' && proof.approval?.status === 'approved' && !!proof.approval?.approvedAt;
  return {
    exists: !!proof, proofId: proof?._id || null, proofNumber: proof?.proofNumber || null, status: proof?.status || null, version: proof?.version || null,
    hasArtwork, approved, approvedAt: proof?.approval?.approvedAt || null, approvedByName: proof?.approval?.approvedByName || null,
    reason: approved ? null : !proof ? 'There is no proof for this job yet. Upload the artwork and send it for approval.'
      : !hasArtwork ? 'The proof has no artwork. Upload the artwork first.'
        : `The latest proof (v${proof.version || 1}) is ${proof.status}, not approved.`
  };
}

async function assertProofGate({ job, to, user, scope = {}, exemption }) {
  if (!needsGate(job.status, to) || !(await proofRequired(user))) return { exempted: false };
  if (job.proofExemption?.active) return { exempted: true, existing: true };
  const proof = await proofSummary(job._id, scope);
  if (proof.approved) return { exempted: false };

  if (exemption && exemption.requested) {
    if (!userCan(user, 'Jobs: Proof Exemption')) throw new ProofGateError(403, 'PROOF_EXEMPTION_NOT_ALLOWED', 'You are not allowed to skip proof approval.', { required: 'Jobs: Proof Exemption' });
    const reason = String(exemption.reason || '').trim();
    if (reason.length < 5) throw new ProofGateError(400, 'PROOF_EXEMPTION_REASON', 'Give a reason (at least 5 characters) for skipping proof approval.');
    return { exempted: true, reason };
  }
  throw new ProofGateError(409, 'PROOF_APPROVAL_REQUIRED', `${proof.reason} A job cannot move to approved without a customer-approved proof.`, { proofStatus: proof.status, proofId: proof.proofId, proofNumber: proof.proofNumber });
}

module.exports = { proofSummary, proofRequired, assertProofGate, ProofGateError, needsGate, ORDER };
