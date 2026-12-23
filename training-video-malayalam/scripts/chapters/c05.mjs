// Users, roles and permissions.
const dlg = (p) => p.getByRole('dialog');
async function invite(R, { name, email, dept, role, sayStart, sayName, sayRole, sayView, saySend, sayConfirm }) {
  await R.click(sayStart, (p) => p.getByRole('button', { name: 'Invite user' }), { wait: 900 });
  await R.fill(sayName, '#um-name', name);
  await R.fill('', '#um-email', email, { noBefore: true });
  if (dept) await R.fill('', '#um-dept', dept, { noBefore: true });
  await R.pick(sayRole, '#um-role', (p) => p.getByRole('option', { name: new RegExp('^' + role) }));
  if (sayView) await R.show(sayView, '#um-viewall', { zoom: 1.4 });
  await R.click(saySend, (p) => dlg(p).getByRole('button', { name: 'Send invitation' }), { wait: 900 });
  await R.click(sayConfirm || '', (p) => p.getByRole('button', { name: 'Yes, give access' }), { wait: 1500 });
}
export default {
  title: 'യൂസർമാർ, റോളുകൾ, പെർമിഷനുകൾ',
  titleEn: 'Users & roles',
  async run(R) {
    await R.go('/users');
    await R.show('ഷോപ്പിലെ ഓരോ സ്റ്റാഫിനും സ്വന്തം ലോഗിൻ കൊടുക്കാം. Setup-ന് താഴെ Users and Roles തുറക്കുക. ഇപ്പോൾ ഒരാൾ മാത്രമേ ഉള്ളൂ, ഷോപ്പ് ഉടമ രാജേഷ്. Owner-ന് എല്ലാ സ്ക്രീനുകളും എല്ലാ അധികാരങ്ങളും ഉണ്ട്.', (p) => p.locator('table').first());
    await R.click('ആദ്യം റോളുകൾ എന്താണ് എന്ന് നോക്കാം. Roles ടാബ് ക്ലിക്ക് ചെയ്യുക.', (p) => p.getByRole('tab', { name: /Roles/ }), { wait: 900 });
    await R.show('റോൾ എന്നാൽ ഒരു കൂട്ടം പെർമിഷനുകൾക്ക് കൊടുക്കുന്ന പേരാണ്. Shop manager, Accountant, Front desk, Designer, Printing team, Press operator, Dispatch എന്നിങ്ങനെ പ്രിന്റിംഗ് ഷോപ്പിന് വേണ്ട റോളുകൾ ആദ്യമേ തയ്യാറാണ്. ഓരോ റോളിനും ഏതൊക്കെ സെക്ഷനുകൾ തുറക്കാം എന്ന് ഇവിടെ എഴുതിയിട്ടുണ്ട്.', (p) => p.locator('table').first());
    await R.click('ഒരു റോളിൽ എന്തൊക്കെ ഉണ്ട് എന്ന് കാണാൻ, ആ വരിയിലെ മൂന്ന് കുത്തുള്ള ബട്ടൺ ക്ലിക്ക് ചെയ്യുക.', (p) => p.locator('tr', { hasText: 'Pre-press: works' }).getByRole('button', { name: 'Actions for Designer' }), { wait: 700 });
    await R.click('Edit role തിരഞ്ഞെടുക്കുക.', (p) => p.getByRole('menuitem', { name: 'Edit role' }), { wait: 1200 });
    await R.show('ഇതാണ് Designer റോൾ. Account type-ൽ Staff എന്നാണ്. അതായത് ഈ ആൾക്ക് സ്വന്തമായി ഉണ്ടാക്കിയ റെക്കോർഡുകൾ മാത്രമേ കാണാൻ പറ്റൂ. Can view all staff data ഓൺ ചെയ്താൽ എല്ലാവരുടെയും റെക്കോർഡുകൾ കാണാം.', (p) => dlg(p).getByText('Account type', { exact: true }).locator('xpath=..'));
    await R.scroll('താഴെ Permissions-ൽ ഓരോ സെക്ഷനും ഓൺ ചെയ്ത്, അതിനുള്ളിലെ View, Create and Edit, Delete പോലുള്ള ആക്ഷനുകൾ ടിക്ക് ചെയ്യാം. ഡിസൈനർക്ക് Job Tickets, Proofing, Design Time എന്നിവയാണ് ഉള്ളത്. ഒരു റോൾ മാറ്റിയാൽ ആ റോളിലുള്ള എല്ലാവർക്കും മാറ്റം വരും.', (p) => dlg(p).getByText('PRODUCTION', { exact: false }).first(), { block: 'start' });
    await R.click('ഇപ്പോൾ മാറ്റം ഒന്നും വേണ്ട. Cancel ചെയ്യാം.', (p) => dlg(p).getByRole('button', { name: 'Cancel' }), { wait: 800 });
    await R.click('ഇനി സ്റ്റാഫിനെ ചേർക്കാം. Users ടാബിലേക്ക് തിരിച്ചു പോകുക.', (p) => p.getByRole('tab', { name: /Users/ }), { wait: 800 });
    await invite(R, {
      name: 'Arjun Das', email: 'arjun@nilaprint.test', dept: 'Pre-press', role: 'Designer',
      sayStart: 'Invite user ക്ലിക്ക് ചെയ്യുക.',
      sayName: 'ഡിസൈനർ അർജുന്റെ പേരും ഇമെയിലും കൊടുക്കുക. Department-ൽ Pre-press.',
      sayRole: 'Role-ൽ Designer തിരഞ്ഞെടുക്കുക.',
      sayView: 'Can view all data ഓഫ് ആണെങ്കിൽ അർജുന് സ്വന്തം ജോലികൾ മാത്രം കാണാം. ഡിസൈനർക്ക് അത് മതി.',
      saySend: 'Send invitation ക്ലിക്ക് ചെയ്യുക. അർജുന് ഒരു ഇമെയിൽ ലിങ്ക് പോകും. ആ ലിങ്ക് തുറന്ന് അർജുൻ സ്വന്തം പാസ്‌വേഡ് സെറ്റ് ചെയ്യും. ഉടമ പാസ്‌വേഡ് അറിയേണ്ട കാര്യമില്ല. ഇത് പ്രവർത്തിക്കാൻ സെർവറിൽ ഇമെയിൽ സെറ്റപ്പ് ഉണ്ടായിരിക്കണം.',
      sayConfirm: 'ഈ ആൾക്ക് ഏതൊക്കെ സെക്ഷനുകൾ തുറക്കാം എന്ന് ഒരിക്കൽ കൂടി കാണിക്കും. ശരിയാണെങ്കിൽ Yes, give access ക്ലിക്ക് ചെയ്യുക.',
    });
    await invite(R, {
      name: 'Nisha Thomas', email: 'nisha@nilaprint.test', dept: 'Accounts', role: 'Accountant',
      sayStart: 'അതുപോലെ അക്കൗണ്ട്സ് നോക്കുന്ന നിഷയെ ചേർക്കാം.',
      sayName: '', sayRole: 'Role-ൽ Accountant.', saySend: '',
    });
    await invite(R, {
      name: 'Sreeja K', email: 'sreeja@nilaprint.test', dept: 'Front desk', role: 'Front desk',
      sayStart: 'കൗണ്ടറിൽ ഇരിക്കുന്ന ശ്രീജയ്ക്ക് Front desk റോൾ.',
      sayName: '', sayRole: '', saySend: '',
    });
    await R.show('ഇപ്പോൾ മൂന്ന് പേർക്ക് ഇൻവിറ്റേഷൻ പോയി. അവർ പാസ്‌വേഡ് സെറ്റ് ചെയ്യുന്നത് വരെ Invited എന്ന് കാണിക്കും. ആരെങ്കിലും ജോലി വിട്ടാൽ, ആ വരിയിലെ മെനുവിൽ നിന്ന് ലോഗിൻ ഡീആക്ടിവേറ്റ് ചെയ്യാം.', (p) => p.locator('table').first());
    await R.click('Teams ടാബിൽ ഒരുമിച്ച് ജോലി ചെയ്യുന്നവരെ ഒരു ടീമാക്കി ഗ്രൂപ്പ് ചെയ്യാം. ടീം ആക്സസ് മാറ്റില്ല; ലിസ്റ്റുകൾ ഫിൽറ്റർ ചെയ്യാൻ മാത്രമാണ്.', (p) => p.getByRole('tab', { name: /Teams/ }), { wait: 800 });
  },
};
