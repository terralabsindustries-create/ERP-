// WhatsApp connection: prerequisites only (nothing is connected in the demo).
export default {
  title: 'WhatsApp കണക്ഷൻ — എന്താണ് വേണ്ടത്',
  titleEn: 'WhatsApp',
  async run(R) {
    await R.go('/whatsapp');
    await R.show('ഇൻവോയ്സ്, ക്വട്ടേഷൻ, പ്രൂഫ്, പേയ്മെന്റ് റിമൈൻഡർ എന്നിവ നിങ്ങളുടെ സ്വന്തം WhatsApp Business നമ്പറിൽ നിന്ന് നേരിട്ട് അയയ്ക്കാൻ Carbon-ന് കഴിയും. പക്ഷേ അതിന് ആദ്യം ആ നമ്പർ Carbon-മായി കണക്ട് ചെയ്യണം. Setup-ന് താഴെ WhatsApp തുറക്കുക.');
    await R.show('Before you start എന്ന ഭാഗം ശ്രദ്ധിക്കുക. Meta-യിൽ നിങ്ങളുടെ ബിസിനസ് മാനേജ് ചെയ്യുന്ന ഒരു Facebook ലോഗിൻ വേണം. SMS അല്ലെങ്കിൽ കോൾ വഴി വെരിഫിക്കേഷൻ കോഡ് കിട്ടുന്ന ഒരു ഫോൺ നമ്പറും വേണം.', (p) => p.getByText('Before you start').locator('xpath=..'), { zoom: 1.4 });
    await R.show('ഇന്റർനെറ്റ് ഉള്ളപ്പോൾ ഇവിടെ Meta-യുടെ ഒരു വിൻഡോ തുറക്കും. ഫേസ്ബുക്കിൽ സൈൻ ഇൻ ചെയ്യുക, ബിസിനസ് തിരഞ്ഞെടുക്കുക, WhatsApp നമ്പർ തിരഞ്ഞെടുക്കുക, Carbon-മായി ലിങ്ക് ചെയ്യുക. ഈ നാല് സ്റ്റെപ്പുകൾ. ഈ ട്രെയിനിംഗ് ഡെമോ ഇന്റർനെറ്റിൽ നിന്ന് വേർപെടുത്തിയാണ് റെക്കോർഡ് ചെയ്തത്, അതുകൊണ്ടാണ് ഇവിടെ Facebook sign-in couldn\'t load എന്ന് കാണിക്കുന്നത്.', (p) => p.getByText('SET UP WITH META').locator('xpath=..'), { zoom: 1.3 });
    await R.click('Meta ആപ്പിൽ നേരത്തെ സെറ്റപ്പ് ചെയ്ത നമ്പർ ആണെങ്കിൽ Connect with API keys instead ക്ലിക്ക് ചെയ്യാം.', (p) => p.getByRole('button', { name: 'Connect with API keys instead' }), { wait: 900 });
    await R.show('ഇവിടെ WhatsApp Business Account ID, Phone number ID, Permanent access token എന്നിവ കൊടുക്കണം. ഇവ Meta App Dashboard-ൽ നിന്നാണ് കിട്ടുക. താൽക്കാലിക ടോക്കൺ ഒരു ദിവസത്തിനുള്ളിൽ പ്രവർത്തനം നിർത്തും എന്ന് ഇവിടെ തന്നെ പറയുന്നുണ്ട്. ഈ ഡെമോയിൽ നമ്മൾ ഒന്നും കണക്ട് ചെയ്യുന്നില്ല.', '#wa-waba', { zoom: 1.2 });
    await R.card('WhatsApp കണക്ട് ചെയ്തില്ലെങ്കിലും ഇൻവോയ്സ് മെനുവിലെ Share via WhatsApp ഉപയോഗിക്കാം. അത് നിങ്ങളുടെ ഫോണിലെയോ കമ്പ്യൂട്ടറിലെയോ WhatsApp തുറന്ന് ഇൻവോയ്സ് ലിങ്ക് റെഡിയാക്കി തരും; നിങ്ങൾ തന്നെ കസ്റ്റമറെ തിരഞ്ഞെടുത്ത് അയയ്ക്കണം. എന്നാൽ Send on WhatsApp, ഓട്ടോമാറ്റിക് പേയ്മെന്റ് റിമൈൻഡറുകൾ എന്നിവയ്ക്ക് നമ്പർ കണക്ട് ചെയ്തിരിക്കണം. ഈ പേജ് കാണാൻ WhatsApp പെർമിഷനും വേണം.',
      { kind: 'note', title: 'WhatsApp', lines: ['Share via WhatsApp → കണക്ഷൻ ഇല്ലാതെയും (ലിങ്ക്, നിങ്ങൾ തന്നെ അയയ്ക്കണം)', 'Send on WhatsApp → നമ്പർ കണക്ട് ചെയ്യണം', 'ഓട്ടോമാറ്റിക് റിമൈൻഡർ → നമ്പർ കണക്ട് ചെയ്യണം', 'Meta ബിസിനസ് ലോഗിൻ + വെരിഫിക്കേഷൻ കോഡ് കിട്ടുന്ന നമ്പർ'] });
  },
};
