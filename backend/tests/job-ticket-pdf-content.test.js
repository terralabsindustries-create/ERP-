/**
 * What the printed job ticket carries (#10 / #15). Every string PDFKit draws is
 * recorded, so the test reads the ticket the way the shop floor would.
 * - Production details the job already holds (GSM, printing method, finishing,
 *   imposition, artwork ref, production notes) are printed when present.
 * - A multi-line sales order prints each line's specs instead of "2 items".
 * - A plain job ticket draws exactly what it drew before.
 */
const PDFDocument = require('pdfkit');
const { jobTicketPdf } = require('../src/services/jobTicketPdf');

function drawn(job, opts) {
  const texts = [];
  const original = PDFDocument.prototype.text;
  PDFDocument.prototype.text = function record(str, ...rest) {
    texts.push(String(str));
    return original.call(this, str, ...rest);
  };
  try {
    jobTicketPdf(job, { name: 'Lotus Prints' }, opts).end();
  } finally {
    PDFDocument.prototype.text = original;
  }
  return texts;
}

const base = {
  _id: '665f1a2b3c4d5e6f7a8b9c0d', orderNumber: 'JOB-2627-0142', title: 'Visiting cards', status: 'ready_for_print', priority: 'high',
  createdAt: new Date('2026-11-28T10:00:00Z'), customerName: 'Anitha Menon',
  items: [{ itemType: 'Quantity', itemName: 'Visiting cards', quantity: 1000, unit: 'pcs', unitPrice: 1.5, itemTotal: 1575 }],
  specialInstructions: 'Match the logo orange'
};

test('a plain job ticket is unchanged: no extra production rows or line table', () => {
  const t = drawn({ ...base, printSpecs: { quantity: 1000, printSize: '3.5 × 2 in', paperType: 'Art card', colorType: 'color' } });
  expect(t).toEqual(expect.arrayContaining(['PRINT SPECIFICATION', '3.5 × 2 in', 'Art card', 'ITEMS', 'Match the logo orange']));
  for (const absent of ['GSM', 'Printing method', 'Imposition', 'LINE SPECIFICATIONS']) expect(t).not.toContain(absent);
});

test('production details the job holds are printed', () => {
  const t = drawn({
    ...base,
    printSpecs: { quantity: 1000, paperType: 'Art card', gsm: 350, printMethod: 'Offset 4+4', finishing: 'Spot UV', imposition: '12-up', artworkRef: 'AM-VC-v2', productionNotes: 'Cut to bleed marks', additionalProcesses: 'Round corners' }
  });
  expect(t).toEqual(expect.arrayContaining(['GSM', '350 gsm', 'Printing method', 'Offset 4+4', 'Finishing', 'Spot UV', 'Imposition', '12-up', 'Artwork ref', 'AM-VC-v2']));
  expect(t.find((s) => s.includes('Production: Cut to bleed marks\nRound corners'))).toBeTruthy();
});

test("a multi-line sales order prints every line's specs", () => {
  const t = drawn({
    ...base, isSalesOrder: true,
    printSpecs: {
      quantity: 1500, paperType: '2 items', colorType: 'color',
      lines: [
        { product: 'Invitation 5×7', quantity: 500, unit: 'pcs', paperType: 'Textured ivory', gsm: 300, printSize: '5 × 7 in', printMethod: 'Offset', colour: 'CMYK', finishing: 'Gold foil', imposition: '8-up', sheetCount: 70, productionNotes: 'Foil on names only' },
        { product: 'RSVP card', quantity: 1000, unit: 'pcs', paperType: 'Art card', gsm: 250, printSize: '4 × 3 in', colour: 'black_white', lamination: 'none' }
      ]
    }
  }, { showPrices: false });
  expect(t).toContain('Per line, below');
  expect(t).toEqual(expect.arrayContaining([
    'LINE SPECIFICATIONS', 'Invitation 5×7', 'Foil on names only', '500 pcs', '5 × 7 in', 'Textured ivory · 300 gsm', 'Offset · CMYK', 'Gold foil', '8-up · 70 sheets',
    'RSVP card', '1,000 pcs', '4 × 3 in', 'Art card · 250 gsm', 'Black & white'
  ]));
  // "none" lamination is not printed as a spec.
  expect(t).not.toContain('none');
});
