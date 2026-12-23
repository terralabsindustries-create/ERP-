// Company settings: the first thing a new shop sets up.
export default {
  title: 'കമ്പനി സെറ്റിങ്സ് — ആദ്യത്തെ സെറ്റപ്പ്',
  titleEn: 'Company settings',
  async run(R) {
    await R.go('/settings');
    await R.show('Carbon-ൽ ആദ്യമായി ലോഗിൻ ചെയ്യുമ്പോൾ ആദ്യം ചെയ്യേണ്ടത് നമ്മുടെ ഷോപ്പിന്റെ വിവരങ്ങൾ കൊടുക്കലാണ്. മുകളിൽ വലത് വശത്ത് നിങ്ങളുടെ പേരിൽ ക്ലിക്ക് ചെയ്ത് Settings തുറക്കാം. ഇവിടെ കൊടുക്കുന്ന വിവരങ്ങളാണ് ക്വട്ടേഷനിലും ഇൻവോയ്സിലും പ്രിന്റ് ആയി വരുന്നത്.');
    await R.fill('Company Name-ൽ ഷോപ്പിന്റെ പേര് ടൈപ്പ് ചെയ്യുക. നമ്മുടെ ഡെമോ ഷോപ്പിന്റെ പേര് Nila Print House.', '#companyName', 'Nila Print House');
    await R.fill('ഫോൺ നമ്പറും ഇമെയിലും കൊടുക്കാം. ഇതെല്ലാം ഡെമോയ്ക്ക് വേണ്ടിയുള്ള സാങ്കൽപ്പിക വിവരങ്ങളാണ്.', '#companyPhone', '+91 90000 12345');
    await R.fill('', '#companyEmail', 'billing@nilaprint.test', { noBefore: true });
    await R.fill('GST Number എന്ന ഫീൽഡിൽ ഷോപ്പിന്റെ പതിനഞ്ച് അക്ഷരമുള്ള GSTIN കൊടുക്കുക. GST രജിസ്ട്രേഷൻ ഉണ്ടെങ്കിൽ ഇത് നിർബന്ധമായും കൊടുക്കണം, കാരണം GST ഇൻവോയ്സിൽ ഇത് കാണിക്കണം.', '#gstNumber', '32AAPFN4821K1Z3', { zoom: 1.6 });
    await R.fill('PAN നമ്പറും ഇവിടെ കൊടുക്കാം.', '#panNumber', 'AAPFN4821K', { zoom: 1.6 });
    await R.fill('അടുത്തത് അഡ്രസ്. കെട്ടിടം, സ്ഥലം, പിൻകോഡ്, സംസ്ഥാനം എന്നിവ കൊടുക്കുക.', '#addrStreet', '2nd Floor, Round South');
    await R.fill('', '#addrCity', 'Thrissur', { noBefore: true });
    await R.fill('', '#addrZip', '680001', { noBefore: true });
    await R.fill('State-ൽ Kerala എന്ന് കൃത്യമായി കൊടുക്കണം. കസ്റ്റമർ കേരളത്തിൽ തന്നെയാണോ പുറത്താണോ എന്ന് നോക്കിയാണ് ബില്ലിൽ CGST, SGST ആണോ IGST ആണോ എന്ന് Carbon തീരുമാനിക്കുന്നത്.', '#addrState', 'Kerala', { zoom: 1.5 });
    await R.fill('', '#addrCountry', 'India', { noBefore: true });
    await R.act(async (p) => { await p.locator('#logo-upload').setInputFiles('/Users/macbookpro/Terra/ERP/Terra Erp/training-video-malayalam/assets/demo-files/nila-logo.png'); await p.waitForTimeout(1500); });
    await R.show('Company Logo-യിൽ Browse Files ക്ലിക്ക് ചെയ്ത് ഷോപ്പിന്റെ ലോഗോ അപ്‌ലോഡ് ചെയ്യാം. PNG അല്ലെങ്കിൽ JPG ഫയൽ, രണ്ട് MB-യിൽ താഴെ. ഈ ലോഗോ ക്വട്ടേഷനുകളുടെയും ഇൻവോയ്സുകളുടെയും മുകളിൽ വരും.', (p) => p.getByText('Company Logo', { exact: true }).locator('xpath=ancestor::div[2]'));
    await R.fill('Bank Account Details-ൽ കസ്റ്റമർ പണം അടയ്ക്കേണ്ട ബാങ്ക് വിവരങ്ങൾ കൊടുക്കുക. ഇതും ഇൻവോയ്സിൽ പ്രിന്റ് ആകും.', '#bankName', 'Federal Bank');
    await R.fill('', '#accountNumber', '10230200099999', { noBefore: true });
    await R.fill('', '#ifscCode', 'FDRL0001023', { noBefore: true });
    await R.fill('', '#branchName', 'Thrissur Round South', { noBefore: true });
    await R.fill('UPI ID ഉണ്ടെങ്കിൽ അതും കൊടുക്കാം. പേയ്മെന്റിനുള്ള QR കോഡ് ഇമേജും വേണമെങ്കിൽ അപ്‌ലോഡ് ചെയ്യാം. ഇവ രണ്ടും നിർബന്ധമില്ല.', '#upiId', 'nilaprint@demo', { zoom: 1.5 });
    await R.click('എല്ലാം കൊടുത്ത ശേഷം Save Company Settings ക്ലിക്ക് ചെയ്യുക. Company settings saved successfully എന്ന മെസ്സേജ് മുകളിൽ വലത് വശത്ത് വരും.', (p) => p.getByRole('button', { name: 'Save Company Settings' }), { wait: 600 });
    await R.scroll('അടുത്തത് Document numbering. ഇൻവോയ്സ് നമ്പർ എങ്ങനെ വേണം എന്ന് ഇവിടെ തീരുമാനിക്കാം. Invoice prefix INV- എന്നാണ് ഇപ്പോൾ. ഡ്രാഫ്റ്റ് ആയിരിക്കുമ്പോൾ ഇൻവോയ്സിന് ഫൈനൽ നമ്പർ കിട്ടില്ല; Issue ചെയ്യുമ്പോഴാണ് നമ്പർ കിട്ടുന്നത്. GST നിയമപ്രകാരം ഇൻവോയ്സ് നമ്പർ പതിനാറ് അക്ഷരത്തിൽ കൂടരുത്; ആ പരിധി ഇവിടെ തന്നെ എഴുതിയിട്ടുണ്ട്.', (p) => p.getByText('Document numbering', { exact: true }).locator('xpath=ancestor::div[contains(@class,"rounded")][1]'), { block: 'start' });
    await R.fill('Invoice prefix മാറ്റണമെങ്കിൽ ഇവിടെ മാറ്റാം. നമ്മൾ NPH- എന്ന് കൊടുക്കുന്നു. Series resets എന്നത് നമ്പർ എപ്പോൾ വീണ്ടും ഒന്നിൽ നിന്ന് തുടങ്ങണം എന്നതാണ്.', '#dn-prefix', 'NPH-', { zoom: 1.5 });
    await R.click('Save numbering ക്ലിക്ക് ചെയ്ത് സേവ് ചെയ്യുക.', (p) => p.getByRole('button', { name: 'Save numbering' }), { wait: 600 });
    await R.scroll('Billing policy-യിൽ സാധാരണ ക്രെഡിറ്റ് ദിവസങ്ങൾ കൊടുക്കാം. മുപ്പത് എന്ന് കൊടുത്താൽ ഇൻവോയ്സ് തീയതി മുതൽ മുപ്പത് ദിവസം കഴിഞ്ഞാണ് ഡ്യൂ ഡേറ്റ്. പൂജ്യം കൊടുത്താൽ ബിൽ കിട്ടുമ്പോൾ തന്നെ പണം കൊടുക്കണം. ഓരോ കസ്റ്റമർക്കും വേറെ ദിവസം കൊടുത്തിട്ടുണ്ടെങ്കിൽ അതാണ് എടുക്കുക.', '#bp-terms', { zoom: 1.4 });
    await R.fill('നമ്മൾ പതിനഞ്ച് ദിവസം എന്ന് കൊടുക്കുന്നു.', '#bp-terms', '15', { zoom: 1.5 });
    await R.click('Round invoice totals എന്ന ഓപ്ഷൻ ഓൺ ചെയ്താൽ ബിൽ തുക അടുത്ത രൂപയിലേക്ക് റൗണ്ട് ചെയ്യും. വ്യത്യാസം Round-off എന്ന പ്രത്യേക വരിയായി കാണിക്കും. ശേഷം Save policy ക്ലിക്ക് ചെയ്യുക.', (p) => p.getByRole('checkbox', { name: /Round invoice totals/ }), { zoom: 1.4 });
    await R.click('', (p) => p.getByRole('button', { name: 'Save policy' }), { wait: 600 });
    await R.scroll('ഏറ്റവും താഴെ Delete account എന്ന ബട്ടൺ ഉണ്ട്. ഇത് ഷോപ്പിന്റെ മുഴുവൻ ഡാറ്റയും എന്നേക്കുമായി മായ്ക്കും. അതുകൊണ്ട് ഇത് ഒരിക്കലും അബദ്ധത്തിൽ ക്ലിക്ക് ചെയ്യരുത്.', (p) => p.getByRole('button', { name: 'Delete account' }), { zoom: 1.3 });
  },
};
