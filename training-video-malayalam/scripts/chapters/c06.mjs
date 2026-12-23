// HSN / SAC codes and category defaults.
const dlg = (p) => p.getByRole('dialog');
export default {
  title: 'HSN, SAC കോഡുകളും GST നിരക്കും',
  titleEn: 'HSN/SAC codes & defaults',
  async run(R) {
    await R.card('GST ബില്ലിൽ ഓരോ ഐറ്റത്തിനും ഒരു ടാക്സ് കോഡ് വേണം. സാധനങ്ങൾക്ക്, അതായത് പ്രിന്റ് ചെയ്ത ബ്രോഷർ, കാർഡ് പോലുള്ളവയ്ക്ക്, HSN കോഡ്. സർവീസുകൾക്ക്, അതായത് ഡിസൈൻ, ജോബ് വർക്ക് പോലുള്ളവയ്ക്ക്, SAC കോഡ്. ഓരോ കോഡിനും ഒരു GST നിരക്കും ഉണ്ട്. ശ്രദ്ധിക്കുക: ഏത് കോഡ്, എത്ര ശതമാനം എന്നത് നിങ്ങളുടെ ടാക്സ് കൺസൾട്ടന്റിനോട് ചോദിച്ച് ഉറപ്പാക്കണം. ഈ വീഡിയോയിലെ നിരക്കുകൾ ഡെമോയ്ക്ക് വേണ്ടി മാത്രമാണ്.',
      { kind: 'note', title: 'HSN & SAC', lines: ['HSN → സാധനങ്ങൾ (Goods): ബ്രോഷർ, കാർഡ്, കലണ്ടർ', 'SAC → സർവീസുകൾ (Services): ഡിസൈൻ, ജോബ് വർക്ക്', 'GST നിരക്ക് → ടാക്സ് കൺസൾട്ടന്റിനോട് ഉറപ്പാക്കുക', 'ഈ വീഡിയോയിലെ 18% → ഡെമോ മാത്രം'] });
    await R.go('/hsn-codes');
    await R.show('Setup-ന് താഴെ HSN Codes തുറക്കുക. ഇപ്പോൾ ഒരു കോഡും ഇല്ല. കോഡുകൾ ഒരുമിച്ച് Import CSV വഴിയും ചേർക്കാം. നമ്മൾ ഒന്ന് കൈകൊണ്ട് ചേർക്കാം.');
    await R.click('Add HSN code ക്ലിക്ക് ചെയ്യുക.', (p) => p.getByRole('button', { name: 'Add HSN code' }).first(), { wait: 900 });
    await R.fill('HSN Code-ൽ കോഡ് ടൈപ്പ് ചെയ്യുക. ഡെമോയ്ക്ക് വേണ്ടി 4911 എന്ന് കൊടുക്കുന്നു.', '#hsnCode', '4911', { zoom: 1.5 });
    await R.fill('GST Rate-ൽ നിങ്ങളുടെ കൺസൾട്ടന്റ് പറയുന്ന നിരക്ക് കൊടുക്കുക. ഡെമോയിൽ 18 ആണ്.', '#gstRate', '18', { zoom: 1.5 });
    await R.fill('Description-ൽ ഈ കോഡ് എന്തിനുള്ളതാണ് എന്ന് എഴുതുക.', '#description', 'Printed matter – brochures, leaflets, cards (demo)');
    await R.fill('Category-യിൽ ഒരു ഗ്രൂപ്പിന്റെ പേര് കൊടുക്കാം. Type Product ആയി തന്നെ ഇരിക്കട്ടെ.', '#category', 'Printed products');
    await R.click('Create HSN Code ക്ലിക്ക് ചെയ്യുക.', (p) => dlg(p).getByRole('button', { name: 'Create HSN Code' }), { wait: 1200 });
    await R.go('/sac-codes');
    await R.click('ഇനി SAC Codes പേജ്. ഡിസൈൻ ചാർജിന് വേണ്ടി ഒരു SAC കോഡ് ചേർക്കാം. Add SAC code ക്ലിക്ക് ചെയ്യുക.', (p) => p.getByRole('button', { name: 'Add SAC code' }).first(), { wait: 900 });
    await R.fill('SAC കോഡ് ആറ് അക്കമാണ്. ഡെമോയ്ക്ക് 998391 എന്ന് കൊടുക്കുന്നു. ഇതും കൺസൾട്ടന്റുമായി ഉറപ്പാക്കണം.', '#sacCode', '998391', { zoom: 1.5 });
    await R.fill('', '#gstRate', '18', { noBefore: true });
    await R.fill('Description, Category എന്നിവ കൊടുത്ത് സേവ് ചെയ്യുക.', '#description', 'Design services (demo)');
    await R.fill('', '#category', 'Services', { noBefore: true });
    await R.click('', (p) => dlg(p).getByRole('button', { name: 'Create SAC Code' }), { wait: 1200 });
    await R.go('/hsn-defaults');
    await R.show('HSN/SAC Defaults പേജ് ഒരു ഷോർട്ട്കട്ട് ആണ്. ഒരു ഉൽപ്പന്ന വിഭാഗത്തിന് സാധാരണ ഏത് കോഡ് വേണം എന്ന് ഇവിടെ സെറ്റ് ചെയ്താൽ, കോഡ് ഇല്ലാത്ത ഉൽപ്പന്നങ്ങൾക്ക് ഈ കോഡ് തനിയെ വരും. ആദ്യം ക്വട്ടേഷനിലെ കോഡ്, പിന്നെ ഉൽപ്പന്നത്തിന്റെ സ്വന്തം കോഡ്, അത് ഇല്ലെങ്കിൽ മാത്രം ഈ ഡിഫോൾട്ട്.');
    await R.show('ഈ നോട്ട് ശ്രദ്ധിക്കുക. എല്ലാത്തിനും ഒരേ കോഡ് ഇടരുത് എന്ന് ഇവിടെ തന്നെ പറയുന്നുണ്ട്. പ്രിന്റ് ചെയ്ത സാധനം വിൽക്കുന്നതും, ജോബ് വർക്ക് ആയി പ്രിന്റ് ചെയ്ത് കൊടുക്കുന്നതും വേറെ വേറെ കോഡുകളാണ്.', (p) => p.getByText(/Do not use 4911 for everything/).first(), { zoom: 1.5 });
    await R.click('Add default ക്ലിക്ക് ചെയ്യുക.', (p) => p.getByRole('button', { name: 'Add default' }).first(), { wait: 900 });
    await R.fill('Product category-യിൽ Brochures എന്ന് കൊടുക്കുന്നു. Type HSN. കോഡ് 4911.', '#hsnd-category', 'Brochures');
    await R.fill('', '#hsnd-code', '4911', { noBefore: true });
    await R.click('Save default ക്ലിക്ക് ചെയ്യുക. ഇനി Brochures വിഭാഗത്തിലെ ഉൽപ്പന്നങ്ങൾക്ക് സ്വന്തം കോഡ് ഇല്ലെങ്കിൽ ഈ കോഡ് എടുക്കും.', (p) => dlg(p).getByRole('button', { name: 'Save default' }), { wait: 1200 });
  },
};
