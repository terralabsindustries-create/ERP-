const express = require('express');
const mongoose = require('mongoose');
const rateLimit = require('express-rate-limit');
const Invoice = require('../models/Invoice');
const PDFService = require('../services/PDFService');
const { validShare } = require('../utils/invoiceShare');

const router = express.Router();

// Anyone with the link can open it, and each open makes a PDF: keep a runaway client from hammering it.
const limiter = rateLimit({ windowMs: 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false, skip: () => process.env.NODE_ENV === 'test' });

// GET /api/invoice-share/:invoiceId/:expires/:signature — the PDF of that one invoice.
// Every failure is the same bare 404, so a guess learns nothing (not whether the invoice exists).
router.get('/:invoiceId/:expires/:signature', limiter, async (req, res) => {
  const { invoiceId, expires, signature } = req.params;
  if (!mongoose.isValidObjectId(invoiceId) || !validShare(invoiceId, expires, signature)) return res.sendStatus(404);
  try {
    const invoice = await Invoice.findById(invoiceId)
      .populate('customerId', 'name email phone address gstNumber')
      .populate('jobId', 'title');
    // A draft is not a bill yet and a cancelled bill is no longer valid: neither is served.
    if (!invoice || ['draft', 'cancelled'].includes(invoice.status)) return res.sendStatus(404);
    const { getCompanyInfo } = require('./invoices');
    const company = await getCompanyInfo(invoice.userId);
    if (!company.isConfigured) return res.sendStatus(404);
    const pdf = await PDFService.generateInvoicePDFFromHTML(invoice, company);
    if (!pdf || !pdf.length) return res.sendStatus(404);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="Invoice_${String(invoice.invoiceNumber).replace(/[^\w.-]+/g, '_')}.pdf"`);
    res.setHeader('Content-Length', pdf.length);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('Referrer-Policy', 'no-referrer');
    return res.send(pdf);
  } catch (error) {
    console.error('Invoice share failed:', error.message);
    return res.sendStatus(404);
  }
});

module.exports = router;
