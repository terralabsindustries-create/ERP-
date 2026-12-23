// Fictional GSTINs with a valid check digit (for demo data only).
const C = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
export function gstin(body14) {
  let sum = 0;
  for (let i = 0; i < 14; i++) { const v = C.indexOf(body14[i]) * (i % 2 ? 2 : 1); sum += Math.floor(v / 36) + (v % 36); }
  return body14 + C[(36 - (sum % 36)) % 36];
}
if (process.argv[2]) console.log(gstin(process.argv[2]));
