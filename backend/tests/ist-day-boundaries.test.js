/**
 * The business works in India time, but the API server runs in UTC (EC2).
 * Days and months must still be India's:
 * - #33 an invoice due yesterday (India) is overdue in the unpaid/overdue list
 *   and on the dashboard alike, also between midnight and 05:30 India time;
 * - #8 the monthly design-charge report and its export put a bill raised just
 *   after midnight on the 1st (India) in the same month.
 * This file runs the server code with TZ=UTC.
 */
process.env.TZ = 'UTC';
delete process.env.REPORT_TIMEZONE;

const request = require('supertest');
const ExcelJS = require('exceljs');
const app = require('../src/app');
const { connectTestDb, disconnectTestDb } = require('./helpers/db');
const { createOrg, auth, uniq } = require('./helpers/fixtures');
const make = require('./helpers/factories');

let org;
let cust;
const IST = 330 * 60000;
const api = () => ({ get: (url) => request(app).get(url).set(auth(org.tokens.admin)) });

beforeAll(async () => {
  await connectTestDb('ist_day_boundaries');
  org = await createOrg('istdays');
  cust = await make.customer(org.admin, { name: 'Night Owl Prints' });
});
afterAll(async () => {
  jest.useRealTimers();
  await disconnectTestDb();
});

test('the server really runs in UTC here', () => {
  expect(new Date(Date.UTC(2026, 0, 1)).getHours()).toBe(0);
  expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toMatch(/UTC|Etc\/UTC/);
});

describe('#33 overdue by India date, whatever the server clock', () => {
  test('at 01:30 India time, a bill due yesterday is overdue in the list and on the dashboard', async () => {
    // The next 01:30 India time from now (20:00 UTC the evening before).
    const istNow = new Date(Date.now() + IST);
    const istToday = istNow.toISOString().slice(0, 10);
    let fakeNow = new Date(Date.parse(`${istToday}T01:30:00Z`) - IST);
    if (fakeNow < new Date()) fakeNow = new Date(fakeNow.getTime() + 864e5);
    const todayIst = new Date(fakeNow.getTime() + IST).toISOString().slice(0, 10);
    const yesterdayIst = new Date(Date.parse(`${todayIst}T00:00:00Z`) - 864e5).toISOString().slice(0, 10);

    // Due dates as the forms store them: the calendar day at 00:00 UTC.
    const dueYesterday = await make.invoice(org.admin, cust, { invoiceNumber: `IST-YDAY-${uniq()}`, dueDate: new Date(`${yesterdayIst}T00:00:00Z`), lines: [{ amount: 100, rate: 0 }] });
    await make.invoice(org.admin, cust, { invoiceNumber: `IST-TODAY-${uniq()}`, dueDate: new Date(`${todayIst}T00:00:00Z`), lines: [{ amount: 200, rate: 0 }] });

    jest.useFakeTimers({
      now: fakeNow,
      doNotFake: ['hrtime', 'nextTick', 'performance', 'queueMicrotask', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout']
    });
    try {
      const overdue = (await api().get('/api/invoices?view=overdue&limit=100')).body.data.invoices.map((i) => i.invoiceNumber);
      expect(overdue).toEqual([dueYesterday.invoiceNumber]);
      const dash = (await api().get('/api/dashboard/stats')).body.stats;
      expect(dash.overdueInvoices).toBe(1);
      const views = (await api().get('/api/invoices/stats/views')).body.data.stats;
      expect(views.overdue).toBe(1);
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('#8 monthly design-charge report by India month', () => {
  test('a bill raised at 00:30 India time on 1 March counts in March in the report and the export', async () => {
    // 00:30 on 1 March in India is 19:00 UTC on 28 February.
    const bill = await make.invoice(org.admin, cust, {
      invoiceNumber: `IST-DESIGN-${uniq()}`,
      invoiceDate: new Date('2026-02-28T19:00:00Z'),
      designCharge: 750, designChargeGstRate: 18, designChargeGstAmount: 135,
      lines: [{ amount: 100, rate: 0 }]
    });
    const report = (await api().get('/api/reports/design-charges?year=2026')).body.data;
    const months = report.months || report.invoicedByMonth || [];
    const march = months.find((m) => m.month === 3);
    const feb = months.find((m) => m.month === 2);
    expect(march.invoiced).toMatchObject({ amount: 750, count: 1 });
    expect(feb.invoiced.count).toBe(0);

    const exp = await request(app).get('/api/reports/design-charges/export?year=2026&month=3&format=xlsx').set(auth(org.tokens.admin))
      .buffer(true).parse((res, done) => { const c = []; res.on('data', (d) => c.push(d)); res.on('end', () => done(null, Buffer.concat(c))); });
    expect(exp.status).toBe(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(exp.body);
    const text = [];
    wb.worksheets[0].eachRow((row) => text.push(row.values.join(' ')));
    expect(text.join('\n')).toContain(bill.invoiceNumber);
  });
});
