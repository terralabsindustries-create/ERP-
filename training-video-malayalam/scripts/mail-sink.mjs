// Local SMTP sink: emails from the demo backend are saved to .work/mail, never delivered.
import { SMTPServer } from 'smtp-server';
import { simpleParser } from 'mailparser';
import fs from 'fs';
const DIR = '/Users/macbookpro/Terra/ERP/Terra Erp/training-video-malayalam/.work/mail';
fs.mkdirSync(DIR, { recursive: true });
new SMTPServer({
  authOptional: true, allowInsecureAuth: true, disabledCommands: ['STARTTLS'],
  onAuth(a, s, cb) { cb(null, { user: a.username }); },
  onData(stream, s, cb) {
    simpleParser(stream).then((m) => {
      const f = `${DIR}/${Date.now()}.json`;
      fs.writeFileSync(f, JSON.stringify({ to: m.to?.text, subject: m.subject, text: m.text, html: m.html }, null, 1));
      console.log('mail', m.to?.text, m.subject); cb();
    }).catch(cb);
  },
}).listen(2525, '127.0.0.1', () => console.log('sink on 2525'));
