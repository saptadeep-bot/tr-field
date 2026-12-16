// Draws a tax invoice as an A4 PDF, laid out like the Zoho Books invoices
// (logo and business details at the top, TAX INVOICE on the right, the item
// table, totals, amount in words, signature box). Loaded only when needed.
import { jsPDF } from 'jspdf';
import { UBUNTU_REG, UBUNTU_BOLD, UBUNTU_BOLDIT, LOGO } from './invoiceAssets.js';
import { invoiceSums, money, inWords, dmy, placeLabel, discountLabel } from './invoice.js';

const L = 39.6, R = 566.5, TOP = 50.4, BOTTOM = 790.4;
const GREY = [165, 165, 165], BAND = [242, 243, 245], INK = [34, 34, 34], SOFT = [80, 80, 80], RED = [214, 40, 40];

function setup(doc) {
  doc.addFileToVFS('Ubuntu-Regular.ttf', UBUNTU_REG); doc.addFont('Ubuntu-Regular.ttf', 'Ubuntu', 'normal');
  doc.addFileToVFS('Ubuntu-Bold.ttf', UBUNTU_BOLD); doc.addFont('Ubuntu-Bold.ttf', 'Ubuntu', 'bold');
  doc.addFileToVFS('Ubuntu-BoldItalic.ttf', UBUNTU_BOLDIT); doc.addFont('Ubuntu-BoldItalic.ttf', 'Ubuntu', 'bolditalic');
  doc.setFont('Ubuntu', 'normal');
  doc.setLineWidth(0.6);
  doc.setDrawColor(...GREY);
}
function font(doc, style, size, color = INK) { doc.setFont('Ubuntu', style); doc.setFontSize(size); doc.setTextColor(...color); }
function hline(doc, y, x1 = L, x2 = R) { doc.line(x1, y, x2, y); }
function vline(doc, x, y1, y2) { doc.line(x, y1, x, y2); }

// inv: the stored invoice data (number, date, seller, buyer, placeOfSupply,
// gstPct, lines, terms, notes). paid: money received on the order so far.
// kind 'proforma': a proforma invoice from a quote — not a tax invoice, no
// payment lines, with the date it is valid until.
// payments: what the client has paid on the order so far ({ amount, date,
// stage, method }), each printed on its own line before the balance due.
// into: an existing PDF to add this invoice to, on new pages (for a month's
// invoices in one file).
export function invoicePdf(inv, { paid = 0, payments = null, cancelled = false, reason = '', kind = 'tax', into = null } = {}) {
  const pro = kind === 'proforma';
  let doc = into;
  if (doc) { if (doc.__used) doc.addPage(); doc.__used = true; doc.setLineWidth(0.6); doc.setDrawColor(...GREY); }
  else { doc = new jsPDF({ unit: 'pt', format: 'a4', compress: true }); setup(doc); }
  const seller = inv.seller || {};
  const sums = invoiceSums(inv, (seller.gstin || '').slice(0, 2) || seller.stateCode);
  if (!into) doc.setProperties({ title: `${inv.number} ${inv.buyer.name}`, subject: pro ? 'Proforma invoice' : 'Tax invoice', author: seller.name || '', creator: 'Turn & River Field' });

  let page = 1;
  const frame = () => {
    doc.rect(L, TOP, R - L, BOTTOM - TOP);
    font(doc, 'normal', 7, SOFT); doc.text(String(page), 558, 804, { align: 'right' });
  };
  frame();

  // ---- header: logo, business details, TAX INVOICE
  doc.addImage(LOGO.data, 'JPEG', 47.5, 69.8, 127.5, 127.5 * LOGO.h / LOGO.w);
  font(doc, 'bold', 11.5); doc.text(seller.name || '', 190, 63.5);
  font(doc, 'normal', 7.5);
  const sl = [...String(seller.address || '').split('\n'), seller.gstin ? `GSTIN ${seller.gstin}` : '', seller.phone, seller.email, seller.website]
    .map(x => (x || '').trim()).filter(Boolean);
  sl.forEach((t, i) => doc.text(t, 190, 76 + i * 9.3));
  const headBottom = Math.max(128, 76 + (sl.length - 1) * 9.3 + 7);
  font(doc, 'normal', pro ? 19 : 22); doc.text(pro ? 'PROFORMA INVOICE' : 'TAX INVOICE', 560.7, headBottom - 9.5, { align: 'right' });
  hline(doc, headBottom);

  // ---- invoice details and place of supply
  let y = headBottom + 9;
  const meta = pro
    ? [['Proforma Number', inv.number], ['Date', dmy(inv.date)], ['Valid Until', dmy(inv.validUntil)], ['Terms', inv.terms || '50% advance to confirm']]
    : [['Invoice Number', inv.number], ['Invoice Date', dmy(inv.date)], ['Terms', inv.terms || 'Due on Receipt'], ['Due Date', dmy(inv.date)]];
  if (inv.orderNumber) meta.push(['Order', inv.orderNumber]);
  meta.forEach(([k, v], i) => {
    font(doc, 'normal', 7.5, SOFT); doc.text(k, 44, y + i * 11);
    font(doc, 'bold', 7.5); doc.text(`: ${v || ''}`, 170.6, y + i * 11);
  });
  font(doc, 'normal', 7.5, SOFT); doc.text('Place Of Supply', 307.4, y);
  font(doc, 'bold', 7.5); doc.text(`: ${placeLabel(inv.placeOfSupply)}`, 434, y);
  const metaBottom = y + (meta.length - 1) * 11 + 10;
  vline(doc, 303, headBottom, metaBottom);
  hline(doc, metaBottom);

  // ---- bill to
  doc.setFillColor(...BAND);
  doc.rect(L + 0.3, metaBottom + 0.3, R - L - 0.6, 11, 'F');
  font(doc, 'bold', 7.5); doc.text('Bill To', 44, metaBottom + 8.5);
  hline(doc, metaBottom + 11.5);
  y = metaBottom + 24;
  font(doc, 'bold', 9); doc.text(inv.buyer.name || '', 44, y);
  font(doc, 'normal', 7.5);
  const addr = [...String(inv.buyer.address || '').split('\n').flatMap(t => doc.splitTextToSize(t.trim(), 480)).filter(Boolean), 'India'];
  addr.forEach((t, i) => doc.text(t, 44, y + 11.5 + i * 10.5));
  y = y + 11.5 + (addr.length - 1) * 10.5;
  if (inv.buyer.gstin) {
    y += 11;
    font(doc, 'bold', 7.5); doc.text(`GSTIN: ${inv.buyer.gstin.toUpperCase()}`, 44, y);
  }
  y += 10;

  // ---- item table
  const inter = sums.inter;
  const taxName = inter ? ['IGST'] : ['CGST', 'SGST'];
  // With a discount the table shows each line at its full value, and the
  // discount and GST follow in the totals; per-line tax columns would only confuse.
  const plain = sums.discount > 0;
  const cols = plain
    ? { n: [L, 66.2], item: [66.2, 300], hsn: [300, 358], qty: [358, 405], rate: [405, 480], t: [], amt: [480, R] }
    : inter
    ? { n: [L, 66.2], item: [66.2, 213.8], hsn: [213.8, 266.3], qty: [266.3, 324.6], rate: [324.6, 382.2], t: [[382.2, 439.8, 497.4]], amt: [497.4, R] }
    : { n: [L, 62], item: [62, 200], hsn: [200, 245], qty: [245, 280], rate: [280, 337], t: [[337, 362, 404], [404, 429, 471]], amt: [471, R] };
  const tableTop = y;
  const headH = 26;
  const header = () => {
    doc.setFillColor(...BAND); doc.rect(L + 0.3, y + 0.3, R - L - 0.6, headH - 0.6, 'F');
    hline(doc, y); hline(doc, y + headH);
    font(doc, 'bold', 7.5);
    const by = y + 20.2;
    doc.text('#', (cols.n[0] + cols.n[1]) / 2, by, { align: 'center' });
    doc.text('Item & Description', cols.item[0] + 6, by);
    doc.text('HSN/SAC', cols.hsn[0] + 4, by);
    doc.text('Qty', cols.qty[1] - 4, by, { align: 'right' });
    doc.text('Rate', cols.rate[1] - 4, by, { align: 'right' });
    cols.t.forEach(([a, m, b], i) => {
      doc.text(taxName[i], (a + b) / 2, y + 8, { align: 'center' });
      hline(doc, y + 11.5, a + 6, b - 6);
      doc.text('%', m - 4, by, { align: 'right' });
      doc.text('Amt', b - 4, by, { align: 'right' });
    });
    doc.text('Amount', cols.amt[1] - 6, by, { align: 'right' });
    y += headH;
  };
  const colLines = (y1, y2) => {
    [cols.n[1], cols.item[1], cols.hsn[1], cols.qty[1], cols.rate[1], ...cols.t.map(t => t[2])].forEach(x => vline(doc, x, y1, y2));
    cols.t.forEach(t => vline(doc, t[1], y1 === segTop ? y1 + 11.5 : y1, y2));
  };
  header();
  let segTop = tableTop;
  sums.lines.forEach((l, i) => {
    font(doc, 'normal', 7.5);
    const desc = doc.splitTextToSize(String(l.desc || ''), cols.item[1] - cols.item[0] - 10);
    const h = Math.max(14, 6 + desc.length * 9.5);
    if (y + h > BOTTOM - 150) {
      colLines(segTop, y); hline(doc, y);
      doc.addPage(); page++; frame(); y = TOP + 14; segTop = y; header();
    }
    font(doc, 'normal', 7.5);
    const by = y + 9.8;
    doc.text(String(i + 1), (cols.n[0] + cols.n[1]) / 2, by, { align: 'center' });
    desc.forEach((t, k) => doc.text(t, cols.item[0] + 4, by + k * 9.5));
    doc.text(String(l.hsn || ''), cols.hsn[0] + 4, by);
    doc.text(money(l.qty), cols.qty[1] - 4, by, { align: 'right' });
    doc.text(money(l.rate), cols.rate[1] - 4, by, { align: 'right' });
    const half = inter ? null : sums.pct / 2;
    cols.t.forEach(([a, m, b], k) => {
      doc.text(`${inter ? sums.pct : half}%`, m - 4, by, { align: 'right' });
      doc.text(money(inter ? l.tax : k === 0 ? l.cgst : l.sgst), b - 4, by, { align: 'right' });
    });
    doc.text(money(l.amount), cols.amt[1] - 6, by, { align: 'right' });
    y += h;
  });
  colLines(segTop, y);
  hline(doc, y);

  // ---- totals (right) and words and notes (left)
  if (y > BOTTOM - 150) { doc.addPage(); page++; frame(); y = TOP + 10; hline(doc, y); }
  const boxL = 336, sumTop = y;
  let ty = y + 12;
  const row = (k, v, style = 'normal', size = 7.5, color = INK) => {
    font(doc, style, size, style === 'normal' ? SOFT : INK); doc.text(k, 467, ty, { align: 'right' });
    font(doc, style, size, color); doc.text(v, 560.7, ty, { align: 'right' });
    ty += 12.2;
  };
  row(sums.discount > 0 ? 'Total Value' : 'Sub Total', money(sums.subtotal));
  if (sums.discount > 0) {
    row(discountLabel(inv.discount), `(-) ${money(sums.discount)}`);
    row('Taxable Value', money(sums.taxable), 'bold');
  }
  if (inter) row(`IGST${sums.pct} (${sums.pct}%)`, money(sums.igst));
  else { row(`CGST${sums.pct / 2} (${sums.pct / 2}%)`, money(sums.cgst)); row(`SGST${sums.pct / 2} (${sums.pct / 2}%)`, money(sums.sgst)); }
  if (sums.roundOff) row('Rounding', money(sums.roundOff));
  row('Total', '₹' + money(sums.total), 'bold');
  const pays = pro ? [] : (payments || []).filter(p => +p.amount > 0).sort((a, b) => (a.date || '') < (b.date || '') ? -1 : 1);
  const paidNow = pro ? 0 : Math.min(pays.length ? pays.reduce((t, p) => t + +p.amount, 0) : +paid || 0, sums.total);
  const STAGE = { advance: 'Advance paid', trial: 'Paid at trial', delivery: 'Paid on delivery' };
  if (pays.length && pays.length <= 4) {
    pays.forEach(p => row([STAGE[p.stage] || 'Payment received', dmy(p.date), p.method].filter(Boolean).join(' · '), `(-) ${money(p.amount)}`, 'normal', 7.5, RED));
    if (pays.length > 1) row('Total paid', `(-) ${money(paidNow)}`, 'normal', 7.5, RED);
  } else if (paidNow > 0) row(pays.length ? `Payments received (${pays.length})` : 'Payment Made', `(-) ${money(paidNow)}`, 'normal', 7.5, RED);
  ty += 1;
  row(pro ? 'Amount Payable' : 'Balance Due', '₹' + money(Math.max(0, sums.total - paidNow)), 'bold', 9.5);
  const sumBottom = ty - 5;
  hline(doc, sumBottom, boxL, R);
  vline(doc, boxL, sumTop, sumBottom + 72);
  hline(doc, sumBottom + 72, boxL, R);
  font(doc, 'normal', 7.5, SOFT); doc.text('Authorized Signature', (boxL + R) / 2, sumBottom + 67, { align: 'center' });

  let ly = sumTop + 16;
  font(doc, 'normal', 7.5, SOFT); doc.text('Total In Words', 45, ly);
  font(doc, 'bolditalic', 7.5);
  const words = doc.splitTextToSize(inWords(sums.total), boxL - 52);
  words.forEach((t, i) => doc.text(t, 45, ly + 10 + i * 9.5));
  ly += 10 + words.length * 9.5 + 18;
  if (inv.notes) {
    font(doc, 'normal', 7.5, SOFT); doc.text('Notes', 45, ly);
    font(doc, 'normal', 7.5);
    doc.splitTextToSize(inv.notes, boxL - 52).forEach((t, i) => doc.text(t, 45, ly + 10 + i * 9.5));
  }

  if (pro) {
    font(doc, 'normal', 7, SOFT);
    doc.text('This is a proforma invoice, not a tax invoice. A GST tax invoice is issued when the order is confirmed.', 44, BOTTOM - 10);
  }
    if (cancelled) {
    doc.setTextColor(...RED); doc.setFont('Ubuntu', 'bold'); doc.setFontSize(64);
    doc.setGState && doc.setGState(new doc.GState({ opacity: 0.18 }));
    doc.text('CANCELLED', 150, 600, { angle: 30 });
    doc.setGState && doc.setGState(new doc.GState({ opacity: 1 }));
    if (reason) { font(doc, 'bold', 8, RED); doc.text(`Cancelled: ${reason}`, 44, BOTTOM - 10); }
  }
  return doc;
}

export function invoiceFileName(inv) {
  const who = String((inv.buyer || {}).name || '').replace(/[^\w ]+/g, '').trim().replace(/\s+/g, '-');
  return `${inv.number}${who ? '-' + who : ''}.pdf`;
}

export function invoiceBlob(inv, opts) { return invoicePdf(inv, opts).output('blob'); }

// A month's invoices: items = [{ inv, opts }] in number order.
// One PDF with every invoice starting on a new page.
export function monthPdf(items, title) {
  const doc = new jsPDF({ unit: 'pt', format: 'a4', compress: true });
  setup(doc);
  doc.setProperties({ title, subject: 'Tax invoices', creator: 'Turn & River Field' });
  items.forEach(({ inv, opts }) => invoicePdf(inv, { ...opts, into: doc }));
  return doc.output('blob');
}
// …or a ZIP with one PDF per invoice, named by number.
export async function monthZip(items) {
  const { zipSync } = await import('fflate');
  const files = {};
  for (const { inv, opts } of items) {
    const buf = invoicePdf(inv, opts).output('arraybuffer');
    files[invoiceFileName(inv)] = [new Uint8Array(buf), { level: 0 }];
  }
  return new Blob([zipSync(files)], { type: 'application/zip' });
}
