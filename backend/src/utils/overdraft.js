'use strict';

/**
 * Where a payment account's balance may go.
 *  - cash and wallet accounts never go below zero;
 *  - a bank account may only when `allowOverdraft` is on for that account, and
 *    then no further than `overdraftLimit` when one is set (blank = no limit).
 * Used when posting money out of an account (expenses, transfers) and when
 * choosing an opening balance. Pure functions plus one ledger read.
 */
const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

/** The lowest balance this account may reach (0, or minus its overdraft limit; -Infinity when unlimited). */
function floorOf(account) {
  if (account.kind !== 'bank' || !account.allowOverdraft) return 0;
  return account.overdraftLimit === null || account.overdraftLimit === undefined ? -Infinity : -round2(account.overdraftLimit);
}

/** Message when `balanceAfter` breaks the account's floor, else null. */
function overdraftProblem(account, balanceAfter) {
  const floor = floorOf(account);
  if (round2(balanceAfter) >= floor - 0.005) return null;
  if (floor === 0) {
    return account.kind === 'bank'
      ? `${account.nickname} would go below zero (₹${round2(balanceAfter)}). Overdraft is not enabled for this account.`
      : `${account.nickname} would go below zero (₹${round2(balanceAfter)}). A ${account.kind === 'cash' ? 'cash' : 'wallet'} account cannot have a negative balance.`;
  }
  return `${account.nickname} would go to ₹${round2(balanceAfter)}, past its overdraft limit of ₹${-floor}.`;
}

module.exports = { floorOf, overdraftProblem, round2 };
