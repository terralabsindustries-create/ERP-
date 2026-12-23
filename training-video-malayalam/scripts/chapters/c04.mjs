// Payment accounts: where money is received (needed before recording payments).
const dlg = (p) => p.getByRole('dialog');
async function addAccount(R, { kind, name, bank, holder, number, ifsc, opening, sayKind, sayName, sayOpening, saySave }) {
  await R.click('', (p) => p.getByRole('button', { name: 'Add account' }).first(), { wait: 800 });
  if (kind) await R.pick(sayKind, '#pa-kind', kind);
  await R.fill(sayName, '#pa-name', name);
  if (bank) {
    await R.fill('', '#pa-bank', bank, { noBefore: true });
    await R.fill('', '#pa-holder', holder, { noBefore: true });
    await R.fill('', '#pa-number', number, { noBefore: true });
    await R.fill('', '#pa-ifsc', ifsc, { noBefore: true });
  }
  await R.fill(sayOpening, '#pa-opening', opening, { zoom: 1.4 });
  await R.click(saySave, (p) => dlg(p).getByRole('button', { name: 'Add account' }), { wait: 1200 });
}
export default {
  title: 'പേയ്മെന്റ് അക്കൗണ്ടുകൾ — ക്യാഷ്, ബാങ്ക്, UPI',
  titleEn: 'Payment accounts',
  async run(R) {
    await R.go('/accounts');
    await R.show('കസ്റ്റമറിൽ നിന്ന് കിട്ടുന്ന പണം എവിടേക്കാണ് വരുന്നത് എന്ന് Carbon-ന് അറിയണം. കടയിലെ ക്യാഷ് ഡ്രോയർ, ബാങ്ക് അക്കൗണ്ട്, Paytm പോലുള്ള വാലറ്റ്. ഇവയെയാണ് പേയ്മെന്റ് അക്കൗണ്ടുകൾ എന്ന് പറയുന്നത്. പേയ്മെന്റ് റെക്കോർഡ് ചെയ്യുന്നതിന് മുൻപ് ഇവ ഒരിക്കൽ സെറ്റ് ചെയ്യണം. സൈഡ് മെനുവിൽ Billing and Finance-ന് താഴെ Accounts തുറക്കുക.');
    await R.click('Payment accounts എന്ന ടാബ് ക്ലിക്ക് ചെയ്യുക.', (p) => p.getByRole('tab', { name: 'Payment accounts' }), { wait: 900 });
    await addAccount(R, {
      kind: 'Cash', sayKind: 'Add account ക്ലിക്ക് ചെയ്യുമ്പോൾ ഈ ഫോം വരും. Type-ൽ Cash തിരഞ്ഞെടുക്കുക. ഇത് കടയിലെ ക്യാഷ് ഡ്രോയറിനുള്ളതാണ്.',
      name: 'Shop cash', sayName: 'Name-ൽ സ്റ്റാഫിന് മനസ്സിലാകുന്ന ഒരു പേര് കൊടുക്കുക. പേയ്മെന്റ് എടുക്കുമ്പോൾ സ്റ്റാഫ് ഈ പേരാണ് തിരഞ്ഞെടുക്കുക.',
      opening: '5000', sayOpening: 'Opening balance എന്നത് ഇന്ന് ഡ്രോയറിൽ ഉള്ള തുകയാണ്. നമ്മൾ അയ്യായിരം രൂപ കൊടുക്കുന്നു.',
      saySave: 'Add account ക്ലിക്ക് ചെയ്താൽ ക്യാഷ് അക്കൗണ്ട് റെഡി.',
    });
    await addAccount(R, {
      kind: 'Bank account', sayKind: 'ഇനി ബാങ്ക് അക്കൗണ്ട്. വീണ്ടും Add account, Type-ൽ Bank account.',
      name: 'Federal Bank current', sayName: 'പേര്, ബാങ്കിന്റെ പേര്, അക്കൗണ്ട് ഉടമ, അക്കൗണ്ട് നമ്പർ, IFSC എന്നിവ കൊടുക്കുക. UPI വഴിയും NEFT വഴിയും വരുന്ന പണം സാധാരണ ഈ അക്കൗണ്ടിലേക്കാണ് വരുക.',
      bank: 'Federal Bank', holder: 'Nila Print House', number: '10230200099999', ifsc: 'FDRL0001023',
      opening: '50000', sayOpening: 'ഇന്നത്തെ ബാങ്ക് ബാലൻസ് ഓപ്പണിംഗ് ബാലൻസ് ആയി കൊടുക്കാം.',
      saySave: 'സേവ് ചെയ്യുക.',
    });
    await addAccount(R, {
      kind: 'Wallet / UPI (Paytm…)', sayKind: 'Paytm പോലുള്ള വാലറ്റ് ഉണ്ടെങ്കിൽ Wallet / UPI എന്ന ടൈപ്പിൽ ചേർക്കാം.',
      name: 'Paytm wallet', sayName: '',
      opening: '0', sayOpening: '',
      saySave: '',
    });
    await R.show('ഇപ്പോൾ മൂന്ന് അക്കൗണ്ടുകൾ ആയി. ഓരോ അക്കൗണ്ടിലും എത്ര പണം ഉണ്ട് എന്ന് ഇവിടെ കാണാം. പേയ്മെന്റ്, റീഫണ്ട്, ട്രാൻസ്ഫർ എന്നിവ റെക്കോർഡ് ചെയ്യുന്നതനുസരിച്ച് ബാലൻസ് തനിയെ മാറും.', (p) => p.locator('table').first());
  },
};
