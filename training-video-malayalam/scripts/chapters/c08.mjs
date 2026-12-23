// Customers: add the sample customer (Thanal Ayurveda Clinic).
import { api } from '../_lib.mjs';
const dlg = (p) => p.getByRole('dialog');
export default {
  title: 'കസ്റ്റമർമാർ — പുതിയ കസ്റ്റമറെ ചേർക്കാം',
  titleEn: 'Customers',
  async run(R) {
    await R.go('/customers');
    await R.show('ഇനി നമ്മുടെ സാമ്പിൾ ഓർഡറിലേക്ക് വരാം. തൃശ്ശൂരിലെ Thanal Ayurveda Clinic-ൽ നിന്ന് ഡോക്ടർ അഞ്ജലി വിളിച്ചു, ആയിരം ബ്രോഷർ വേണം. ആദ്യം അവരെ കസ്റ്റമർ ആയി ചേർക്കണം. Sales and Estimating-ന് താഴെ Customers തുറക്കുക.');
    await R.click('Add customer ക്ലിക്ക് ചെയ്യുക.', (p) => p.getByRole('button', { name: 'Add customer' }).first(), { wait: 900 });
    await R.show('Customer type-ൽ രണ്ട് തരം ഉണ്ട്. സ്വന്തം ആവശ്യത്തിന് ഓർഡർ ചെയ്യുന്നവർ Walk-in customer. മറ്റുള്ളവർക്ക് വേണ്ടി ഓർഡർ കൊണ്ടുവരുന്ന പരസ്യ ഏജൻസികൾ Agency. ക്ലിനിക് സ്വന്തം ആവശ്യത്തിനാണ്, അതുകൊണ്ട് Walk-in customer.', (p) => dlg(p).getByText('Customer type').locator('xpath=..'), { zoom: 1.3 });
    await R.fill('Customer Name-ൽ ബന്ധപ്പെടാനുള്ള ആളുടെ പേര്. ഇത് നിർബന്ധമാണ്.', '#name', 'Dr. Anjali Varma');
    await R.fill('ഇമെയിൽ, ഫോൺ നമ്പർ.', '#email', 'anjali@thanal.test');
    await R.fill('', '#phone', '90000 22222', { noBefore: true });
    await R.fill('Company-യിൽ സ്ഥാപനത്തിന്റെ പേര്.', '#company', 'Thanal Ayurveda Clinic');
    await R.fill('ബില്ലിൽ വരേണ്ട അഡ്രസ്.', '#address', 'Thanal Ayurveda Clinic, Near Vadakkumnathan Temple, Swaraj Round, Thrissur 680001');
    await R.fill('കസ്റ്റമർക്ക് GST രജിസ്ട്രേഷൻ ഉണ്ടെങ്കിൽ അവരുടെ GSTIN കൊടുക്കുക. ഇല്ലെങ്കിൽ ഒഴിച്ചിടുക. GSTIN ഉള്ള കസ്റ്റമർക്ക് അവർ അടച്ച GST ഇൻപുട്ട് ടാക്സ് ക്രെഡിറ്റ് ആയി എടുക്കാൻ ഇത് ബില്ലിൽ വേണം.', '#gstNumber', '32ABCFT7315M1Z1', { zoom: 1.5 });
    await R.selectNative('State വളരെ പ്രധാനമാണ്. കസ്റ്റമർ കേരളത്തിൽ ആണെങ്കിൽ ബില്ലിൽ CGST-യും SGST-യും. മറ്റൊരു സംസ്ഥാനത്ത് ആണെങ്കിൽ IGST. Kerala തിരഞ്ഞെടുക്കുക.', '#state', 'Kerala', { zoom: 1.5 });
    await R.fill('Payment terms-ൽ ഈ കസ്റ്റമർക്ക് മാത്രമുള്ള ക്രെഡിറ്റ് ദിവസങ്ങൾ കൊടുക്കാം. ഒഴിച്ചിട്ടാൽ സെറ്റിങ്സിലെ ഡിഫോൾട്ട് എടുക്കും. ഇവർക്ക് ഏഴ് ദിവസം.', '#paymentTermsDays', '7', { zoom: 1.5 });
    await R.click('Create Customer ക്ലിക്ക് ചെയ്യുക.', (p) => dlg(p).getByRole('button', { name: 'Create Customer' }), { wait: 1500 });
    await R.act(async () => {
      // A few more fictional customers so lists, reports and the GST-returns split look real.
      const more = [
        { name: 'Suresh Nair', company: 'Vanaja Textiles', phone: '90000 33333', email: 'accounts@vanaja.test', gstNumber: '32AAKFV2208Q1ZV', state: 'Kerala', address: 'MG Road, Thrissur 680004', customerType: 'Business' },
        { name: 'Kavya Menon', company: 'Kerala Kitchen Caterers', phone: '90000 44444', gstNumber: '32AACCK9034P1Z8', state: 'Kerala', address: 'Punkunnam, Thrissur 680002', customerType: 'Business' },
        { name: 'R. Selvam', company: 'Selvam Ad Agency', phone: '90000 55555', gstNumber: '33AAGCS5512R1ZZ', state: 'Tamil Nadu', address: 'Gandhipuram, Coimbatore 641012', customerType: 'Agency' },
        { name: 'Sunrise Tuition Centre', phone: '90000 66666', state: 'Kerala', address: 'Ayyanthole, Thrissur 680003', customerType: 'Individual' },
        { name: 'Hari Prasad', phone: '90000 77777', state: 'Kerala', customerType: 'Walk-in' },
      ];
      for (const c of more) await api('POST', '/customers', c);
      await R.p.reload({ waitUntil: 'networkidle' }); await R.p.waitForTimeout(1500);
    });
    await R.show('കസ്റ്റമർ ലിസ്റ്റിൽ വന്നു. ഡെമോയ്ക്ക് വേണ്ടി വേറെ കുറച്ച് സാങ്കൽപ്പിക കസ്റ്റമർമാരെയും ചേർത്തിട്ടുണ്ട്. മുകളിലെ ടാബുകൾ വഴി Walk-in, Agencies, Businesses എന്നിങ്ങനെ തരം തിരിച്ച് കാണാം. സെർച്ച് ബോക്സിൽ പേര്, ഫോൺ, GSTIN എന്തെങ്കിലും ടൈപ്പ് ചെയ്ത് തിരയാം.', (p) => p.locator('table').first());
    await R.show('മുകളിലെ കാർഡുകളിൽ ആകെ കസ്റ്റമർമാർ, ബിൽ ചെയ്ത തുക, ഇനിയും കിട്ടാനുള്ള തുക എന്നിവ കാണാം. Export ബട്ടൺ വഴി ലിസ്റ്റ് ഡൗൺലോഡ് ചെയ്യാം.', (p) => p.getByRole('button', { name: 'Export' }), { zoom: 1.2 });
    await R.click('ഒരു കസ്റ്റമറുടെ പേരിൽ ക്ലിക്ക് ചെയ്താൽ Edit Customer തുറക്കും. ഇവിടെ എന്തും പിന്നീട് തിരുത്താം.', (p) => p.locator('tr', { hasText: 'Dr. Anjali Varma' }).getByText('Dr. Anjali Varma'), { wait: 1200 });
    await R.pick('Edit-ൽ കൂടുതൽ Customer Type ഓപ്ഷനുകൾ ഉണ്ട്. ക്ലിനിക് ഒരു ബിസിനസ് സ്ഥാപനമാണ്, അതുകൊണ്ട് Business തിരഞ്ഞെടുക്കാം.', (p) => p.getByRole('dialog').getByRole('combobox').first(), 'Business', { exact: true });
    await R.click('Tags-ൽ Regular പോലുള്ള ടാഗുകൾ ചേർക്കാം. കസ്റ്റമർമാരെ ഗ്രൂപ്പ് ചെയ്യാൻ ഇത് ഉപകരിക്കും.', (p) => p.getByRole('dialog').getByText('+ Regular'), { zoom: 1.4 });
    await R.click('Update Customer ക്ലിക്ക് ചെയ്യുക.', (p) => p.getByRole('dialog').getByRole('button', { name: 'Update Customer' }), { wait: 1500 });
    await R.click('ഓരോ വരിയുടെയും അറ്റത്തുള്ള മൂന്ന് കുത്ത് മെനുവിൽ New job ticket, Statement of account എന്നിവയും ഉണ്ട്. സ്റ്റേറ്റ്മെന്റ് ഓഫ് അക്കൗണ്ട് എന്നാൽ ആ കസ്റ്റമർക്ക് കൊടുത്ത ബില്ലുകളും കിട്ടിയ പണവും ബാക്കിയും ഒരുമിച്ച് കാണിക്കുന്ന കണക്കാണ്.', (p) => p.getByRole('button', { name: 'Actions for Dr. Anjali Varma' }), { wait: 700 });
    await R.act(async (p) => { await p.keyboard.press('Escape'); });
  },
};
