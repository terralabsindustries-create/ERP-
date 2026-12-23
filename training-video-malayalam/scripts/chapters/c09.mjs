// Product & Pricing (product rates with slabs) and Discounts.
const dlg = (p) => p.getByRole('dialog');
export default {
  title: 'ഉൽപ്പന്ന നിരക്കുകളും ഡിസ്കൗണ്ടുകളും',
  titleEn: 'Product & Pricing, Discounts',
  async run(R) {
    await R.go('/product-rates');
    await R.show('സ്ഥിരമായി വിൽക്കുന്ന ഉൽപ്പന്നങ്ങൾക്ക് ഓരോ തവണയും വില കണക്കാക്കേണ്ടതില്ല. Product and Pricing പേജിൽ ഉൽപ്പന്നവും അതിന്റെ നിരക്കും ഒരിക്കൽ സെറ്റ് ചെയ്യാം. മുകളിലെ വിവരണം ശ്രദ്ധിക്കുക: ഈ നിരക്കുകൾ Sales Orders-ൽ ആണ് ഉപയോഗിക്കുന്നത്. ഒരു കസ്റ്റമർക്ക് പ്രത്യേക നിരക്ക് ഉണ്ടെങ്കിൽ അതാണ് ആദ്യം എടുക്കുക, പിന്നെ പാർട്ടി ടൈപ്പ്, അതിനു ശേഷം ഡിഫോൾട്ട്.', (p) => p.getByText(/Used by Sales Orders/).first(), { zoom: 1.3 });
    await R.click('New product ക്ലിക്ക് ചെയ്യുക.', (p) => p.getByRole('button', { name: 'New product' }).first(), { wait: 1000 });
    await R.fill('Material type-ൽ ഉൽപ്പന്നത്തിന്റെ വിഭാഗം. നമ്മൾ Brochures എന്ന് കൊടുക്കുന്നു. Product name-ൽ A4 Tri-fold Brochure. Product code ചെറിയ ഒരു കോഡ്.', '#pr-material', 'Brochures');
    await R.fill('', '#pr-name', 'A4 Tri-fold Brochure', { noBefore: true });
    await R.fill('', '#pr-code', 'BRO-A4-TRI', { noBefore: true });
    await R.fill('GST ശതമാനം ഡെമോയ്ക്ക് 18. HSN/SAC-ൽ നമ്മൾ നേരത്തെ ചേർത്ത 4911.', '#pr-hsn', '4911', { zoom: 1.4 });
    await R.selectNative('Item type-ൽ Offset. Paper, GSM, Print size എന്നിവ കൊടുക്കാം. ഇവ ജോബ് ടിക്കറ്റിലേക്ക് സ്പെസിഫിക്കേഷൻ ആയി പോകും.', '#pr-itemtype', 'Offset');
    await R.fill('', '#pr-paper', 'Art paper', { noBefore: true });
    await R.fill('', '#pr-gsm', '130', { noBefore: true });
    await R.fill('', '#pr-size', 'A4 (210 × 297 mm)', { noBefore: true });
    await R.scroll('ഇനി Rate rule. ഇതാണ് ഡിഫോൾട്ട് നിരക്ക്. ഓർഡർ ചെയ്യുന്ന എണ്ണം അനുസരിച്ച് വില മാറ്റാൻ സ്ലാബുകൾ ഉപയോഗിക്കാം.', (p) => p.getByText('Rate rule 1 — default'), { block: 'start' });
    await R.fill('Minimum billable quantity അഞ്ഞൂറ്. അതായത് അഞ്ഞൂറിൽ കുറവ് ഓർഡർ ചെയ്താലും അഞ്ഞൂറിന്റെ ബിൽ വരും.', '#pr-mq-0', '500', { zoom: 1.4 });
    await R.fill('ആദ്യ സ്ലാബ്: ഒന്ന് മുതൽ തൊള്ളായിരത്തി തൊണ്ണൂറ്റി ഒമ്പത് വരെ ഒന്നിന് പന്ത്രണ്ട് രൂപ. ഇത് GST ഇല്ലാത്ത നിരക്കാണ്, അതായത് Exclusive.', (p) => p.getByRole('spinbutton', { name: 'Slab 1 to' }), '999', { zoom: 1.3 });
    await R.fill('', (p) => p.getByRole('spinbutton', { name: 'Slab 1 exclusive rate' }), '12', { noBefore: true, zoom: 1.3 });
    await R.click('Add slab ക്ലിക്ക് ചെയ്ത് രണ്ടാമത്തെ സ്ലാബ് ചേർക്കാം.', (p) => p.getByRole('button', { name: 'Add slab' }), { wait: 600, zoom: 1.3 });
    await R.fill('ആയിരം മുതൽ നാലായിരത്തി തൊള്ളായിരത്തി തൊണ്ണൂറ്റി ഒമ്പത് വരെ ഒമ്പത് രൂപ.', (p) => p.getByRole('spinbutton', { name: 'Slab 2 to' }), '4999', { zoom: 1.3 });
    await R.fill('', (p) => p.getByRole('spinbutton', { name: 'Slab 2 exclusive rate' }), '9', { noBefore: true, zoom: 1.3 });
    await R.click('', (p) => p.getByRole('button', { name: 'Add slab' }), { wait: 600, zoom: 1.3 });
    await R.fill('അയ്യായിരത്തിന് മുകളിൽ ഏഴ് രൂപ. To ഒഴിച്ചിട്ടാൽ പരിധി ഇല്ല എന്നാണ് അർത്ഥം.', (p) => p.getByRole('spinbutton', { name: 'Slab 3 exclusive rate' }), '7', { zoom: 1.3 });
    await R.show('ഒരു പ്രത്യേക കസ്റ്റമർക്കോ, ഏജൻസികൾക്കോ വേറെ നിരക്ക് വേണമെങ്കിൽ Add rate rule വഴി പുതിയ റൂൾ ചേർക്കാം.', (p) => p.getByRole('button', { name: 'Add rate rule' }), { zoom: 1.3 });
    await R.click('Save rates ക്ലിക്ക് ചെയ്യുക.', (p) => p.getByRole('button', { name: 'Save rates' }), { wait: 1500 });
    await R.go('/discounts');
    await R.show('ഇനി Discounts. ഇൻവോയ്സ് ഉണ്ടാക്കുമ്പോൾ ആ കസ്റ്റമർക്ക് ബാധകമായ ഏറ്റവും നല്ല ഡിസ്കൗണ്ട് Carbon നിർദ്ദേശിക്കും. ഓഫറുകൾ Discount rules-ലും, ഒരു കസ്റ്റമർക്ക് മാത്രമുള്ള സ്ഥിരം ഡിസ്കൗണ്ട് Customer rates-ലും ആണ്.');
    await R.click('New discount ക്ലിക്ക് ചെയ്യുക.', (p) => p.getByRole('button', { name: 'New discount' }).first(), { wait: 900 });
    await R.fill('ഓഫറിന് ഒരു പേര് കൊടുക്കുക. ഉദാഹരണത്തിന്, സ്ഥിരം കസ്റ്റമർമാർക്ക് അഞ്ച് ശതമാനം.', '#rule-name', 'Regular customers 5%');
    await R.fill('Kind-ൽ ശതമാനം ആണോ ഒരു നിശ്ചിത തുക ആണോ എന്ന് തിരഞ്ഞെടുക്കാം. Discount അഞ്ച് ശതമാനം.', '#rule-value', '5', { zoom: 1.4 });
    await R.fill('പതിനായിരം രൂപയ്ക്ക് മുകളിലുള്ള ഓർഡറിന് മാത്രം. പരമാവധി ആയിരം രൂപ വരെ.', '#rule-min', '10000', { zoom: 1.4 });
    await R.fill('', '#rule-max', '1000', { noBefore: true, zoom: 1.4 });
    await R.click('Who gets it-ൽ Returning customers, അതായത് മുമ്പ് ഓർഡർ ചെയ്തിട്ടുള്ളവർക്ക്.', (p) => dlg(p).getByRole('button', { name: 'Returning customers' }), { zoom: 1.3 });
    await R.click('തുടങ്ങുന്ന തീയതിയും വേണമെങ്കിൽ അവസാനിക്കുന്ന തീയതിയും കൊടുത്ത് Add discount ക്ലിക്ക് ചെയ്യുക.', (p) => dlg(p).getByRole('button', { name: 'Add discount' }), { wait: 1500 });
    await R.click('ഒരു കസ്റ്റമർക്ക് മാത്രം സ്ഥിരം ഡിസ്കൗണ്ട് കൊടുക്കാൻ Customer rates ടാബിൽ New customer rate ഉപയോഗിക്കാം.', (p) => p.getByRole('button', { name: /^Customer rates/ }), { wait: 900 });
  },
};
