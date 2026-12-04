'use strict';

/**
 * One place that decides CGST+SGST (within the state) or IGST (between
 * states), used by sales orders, invoices, recurring invoices and the
 * order → invoice conversion, so a document can never be taxed differently
 * from the one it came from.
 *
 * Place of supply, in order: the one chosen on the document, the ship-to
 * state (where goods are delivered), the state in the customer's GSTIN, the
 * customer's state. It is inter-state when that differs from the supplier's
 * state (from the business GSTIN, else its address). When either side is
 * unknown nothing is guessed: an explicit choice on the document is used,
 * else intra-state, and a warning says so.
 *
 * Warnings (never silent): invalid GSTIN, GSTIN state different from the
 * stored state, unknown place of supply, explicit choice that contradicts the
 * rules.
 */
const { stateCodeOf, stateName } = require('./gstStates');
const { gstinError, normalizeGstin } = require('./gstin');

function determinePlace({ supplierState, customer = {}, shipToState, explicitPlace, explicitInterState } = {}) {
  const warnings = [];
  const supplier = stateCodeOf(supplierState);
  const gstin = normalizeGstin(customer.gstNumber);
  const gstinState = gstin ? stateCodeOf(gstin) : null;
  const storedState = stateCodeOf(customer.state);
  if (gstin) {
    const err = gstinError(gstin);
    if (err) warnings.push({ code: 'GSTIN_INVALID', message: `Customer GSTIN: ${err}` });
  }
  if (gstinState && storedState && gstinState !== storedState) {
    warnings.push({ code: 'GSTIN_STATE_MISMATCH', message: `Customer GSTIN is registered in ${stateName(gstinState)} but the customer's state is ${stateName(storedState)}. Check the customer record.` });
  }
  const placeOfSupply = stateCodeOf(explicitPlace) || stateCodeOf(shipToState) || gstinState || storedState || null;
  let isInterState;
  let basis;
  if (placeOfSupply && supplier) {
    isInterState = placeOfSupply !== supplier;
    basis = 'rules';
    if (typeof explicitInterState === 'boolean' && explicitInterState !== isInterState) {
      warnings.push({ code: 'GST_TYPE_OVERRIDDEN', message: `The place of supply (${stateName(placeOfSupply)}) against the business state (${stateName(supplier)}) makes this ${isInterState ? 'inter-state (IGST)' : 'intra-state (CGST+SGST)'}, but ${explicitInterState ? 'IGST' : 'CGST+SGST'} was chosen.` });
      isInterState = explicitInterState;
      basis = 'explicit';
    }
  } else {
    isInterState = explicitInterState === true;
    basis = typeof explicitInterState === 'boolean' ? 'explicit' : 'default';
    warnings.push({ code: 'PLACE_UNKNOWN', message: !supplier ? 'The business state is not set (add the GSTIN or address in Settings), so IGST or CGST+SGST could not be worked out.' : 'The customer has no GSTIN or state, so IGST or CGST+SGST could not be worked out.' });
  }
  return { isInterState, placeOfSupply: placeOfSupply || (isInterState ? null : supplier) || null, supplierState: supplier, basis, warnings };
}

module.exports = { determinePlace };
