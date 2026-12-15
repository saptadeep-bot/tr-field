// GST tax invoices: the draft the app proposes for an order, and the sums.
// The layout follows the Zoho Books invoices Turn & River issued up to
// INV-000148, so the series carries on looking the same.
import { garment, priceQuote, OWN, CUSTOM, tierLabel, customCloth } from './pricing.js';

// GST state codes, for "Place of supply".
export const STATES = [
  ['01', 'Jammu and Kashmir'], ['02', 'Himachal Pradesh'], ['03', 'Punjab'], ['04', 'Chandigarh'], ['05', 'Uttarakhand'],
  ['06', 'Haryana'], ['07', 'Delhi'], ['08', 'Rajasthan'], ['09', 'Uttar Pradesh'], ['10', 'Bihar'], ['11', 'Sikkim'],
  ['12', 'Arunachal Pradesh'], ['13', 'Nagaland'], ['14', 'Manipur'], ['15', 'Mizoram'], ['16', 'Tripura'], ['17', 'Meghalaya'],
  ['18', 'Assam'], ['19', 'West Bengal'], ['20', 'Jharkhand'], ['21', 'Odisha'], ['22', 'Chhattisgarh'], ['23', 'Madhya Pradesh'],
  ['24', 'Gujarat'], ['26', 'Dadra and Nagar Haveli and Daman and Diu'], ['27', 'Maharashtra'], ['29', 'Karnataka'], ['30', 'Goa'],
  ['31', 'Lakshadweep'], ['32', 'Kerala'], ['33', 'Tamil Nadu'], ['34', 'Puducherry'], ['35', 'Andaman and Nicobar Islands'],
  ['36', 'Telangana'], ['37', 'Andhra Pradesh'], ['38', 'Ladakh']
].map(([code, name]) => ({ code, name }));
export function stateByCode(code) { return STATES.find(s => s.code === code) || null; }

// The client's city → the state for place of supply. Gurgaon is Haryana and
// Noida is Uttar Pradesh, even though both sit under the Delhi tab.
const CITY_STATE = [
  [['gurgaon', 'gurugram', 'faridabad', 'sonipat', 'panipat'], '06'],
  [['noida', 'greater noida', 'ghaziabad'], '09'],
  [['delhi', 'new delhi', 'dwarka', 'ncr'], '07'],
  [['mumbai', 'bombay', 'navi mumbai', 'thane', 'pune', 'kharghar', 'powai', 'bandra', 'vikhroli', 'malad'], '27'],
  [['bangalore', 'bengaluru', 'blr', 'whitefield', 'mysore', 'mysuru'], '29'],
  [['goa', 'panaji', 'margao', 'vasco'], '30'],
  [['hyderabad', 'secunderabad'], '36'], [['chennai'], '33'], [['kolkata', 'calcutta'], '19'], [['ahmedabad', 'surat'], '24'],
  [['jaipur'], '08'], [['chandigarh'], '04'], [['lucknow'], '09'], [['kochi', 'cochin', 'trivandrum'], '32']
];
export function stateForCity(city, address = '') {
  const t = ` ${String(city || '').toLowerCase()} `;
  const a = ` ${String(address || '').toLowerCase()} `;
  for (const hay of [t, a]) {
    // longer names first, so "new delhi" or "navi mumbai" win over shorter matches
    let best = null;
    CITY_STATE.forEach(([names, code]) => names.forEach(n => { if (hay.includes(n) && (!best || n.length > best.n.length)) best = { n, code }; }));
    if (best) return best.code;
  }
  return '';
}

// How each garment is described on the invoice, and its HSN code.
// 6203: men's suits, jackets, trousers. 6205: men's shirts. 6201: overcoats.
// 9988: stitching only, on the client's own cloth (a service, so SAC).
const DESC = {
  twoPiece: ['Bespoke 2 Piece Suit', '6203'],
  threePiece: ['Bespoke 3 Piece Suit', '6203'],
  jacket: ['Jacket/Blazer', '6203'],
  bandhgala: ['Bespoke Bandhgala', '6203'],
  nehru: ['Bespoke Nehru Jacket', '6203'],
  overcoat: ['Bespoke Overcoat', '6201'],
  trouser: ['Bespoke Trousers', '6203'],
  shirt: ['Bespoke Shirt', '6205']
};
export const SAC_STITCHING = '9988';
export function lineFor(item) {
  const [d, hsn] = DESC[item.garment] || [`Bespoke ${garment(item.garment).label}`, '6203'];
  if (item.fabricId === OWN) return { desc: `${d} (stitching, client's fabric)`, hsn: SAC_STITCHING };
  return { desc: d, hsn };
}

export const r2 = n => Math.round((+n + Number.EPSILON) * 100) / 100;

// The invoice the app proposes for an order. The order value (GST included)
// is what the client agreed; the lines share it out in proportion to the
// quote, before GST, like the Zoho invoices.
export function draftInvoice(order, client, fabrics, pricing, settings) {
  const pct = settings && settings.gstPct != null ? +settings.gstPct : (order.gstPct != null ? +order.gstPct : 5);
  const total = +order.total || 0;
  const items = (order.items || []).filter(Boolean);
  const pq = items.length ? priceQuote(items, fabrics || [], pricing || {}) : null;
  const taxable = r2(total / (1 + pct / 100));
  // A corporate client: bill the company, print its GSTIN, and take the place
  // of supply from the GSTIN's state code (the rule for registered buyers).
  const gstin = String(client.gstin || '').trim().toUpperCase();
  const company = String(client.company || '').trim();
  const stateCode = (validGstin(gstin) && stateByCode(gstin.slice(0, 2)) ? gstin.slice(0, 2) : '') || stateForCity(client.city, client.address);
  const base = {
    date: '',
    buyer: { name: company || client.name || '', address: [company && client.name ? `Attn: ${client.name}` : '', client.address || ''].filter(Boolean).join('\n'), gstin },
    placeOfSupply: stateCode,
    gstPct: pct,
    notes: '',
    orderTotal: total,
    discount: null
  };
  // A discounted order: the lines at their list price, then the discount
  // shown on its own, then GST on what is left.
  const listed = pq && pq.complete ? r2(pq.lines.reduce((t, l) => t + l.lineTotal, 0)) : 0;
  const d = order.discount;
  if (d && +d.amount > 0 && listed > taxable) {
    const lines = items.map((it, i) => {
      const qty = Math.max(1, parseInt(it.qty || 1, 10));
      return { ...lineFor(it), qty, rate: r2(pq.lines[i].lineTotal / qty) };
    });
    const listedExact = r2(lines.reduce((t, l) => t + r2(l.qty * l.rate), 0));
    // A quote's discount is known exactly; an order's comes from the agreed value.
    const amount = d.exact ? r2(+d.amount) : r2(listedExact - taxable);
    return { ...base, lines, discount: { amount, label: d.label || 'Discount', note: d.note || '' } };
  }
  // Otherwise the agreed value is shared out over the lines in proportion to
  // the quote (equal shares by quantity if the quote is incomplete).
  const weights = items.map((it, i) => {
    const l = pq && pq.lines[i];
    if (pq && pq.complete && l && l.lineTotal > 0) return l.lineTotal;
    return Math.max(1, parseInt(it.qty || 1, 10));
  });
  const sum = weights.reduce((a, b) => a + b, 0) || 1;
  let left = taxable;
  const lines = items.map((it, i) => {
    const qty = Math.max(1, parseInt(it.qty || 1, 10));
    const share = i === items.length - 1 ? left : r2(taxable * weights[i] / sum);
    left = r2(left - share);
    return { ...lineFor(it), qty, rate: r2(share / qty) };
  });
  if (!lines.length) lines.push({ desc: 'Bespoke tailoring', hsn: '6203', qty: 1, rate: taxable });
  return { ...base, lines };
}

// "Discount (10% off)", "Discount (agreed price)", or just "Discount".
export function discountLabel(d) {
  if (!d) return 'Discount';
  const l = String(d.label || '').trim();
  const why = /^agreed price/i.test(l) ? 'agreed price' : /^discount$/i.test(l) ? '' : l;
  return `Discount${why ? ` (${why})` : ''}`;
}

// Work out every figure on the invoice from its lines.
// Inter-state (place of supply outside the seller's state): IGST.
// Within the seller's state: half CGST, half SGST.
export function invoiceSums(inv, sellerStateCode) {
  const pct = +inv.gstPct || 0;
  const inter = !!inv.placeOfSupply && inv.placeOfSupply !== (sellerStateCode || '30');
  const base = (inv.lines || []).map(l => {
    const qty = +l.qty || 0, rate = r2(+l.rate || 0);
    return { ...l, qty, rate, amount: r2(qty * rate) };
  });
  const subtotal = r2(base.reduce((s, l) => s + l.amount, 0));
  // A discount (before GST) comes off the total value; each line carries its
  // share of it, so GST is charged on what the client actually pays.
  const discount = r2(Math.max(0, Math.min(+((inv.discount || {}).amount) || 0, subtotal)));
  let left = discount;
  const lines = base.map((l, i) => {
    const disc = i === base.length - 1 ? left : r2(subtotal ? discount * l.amount / subtotal : 0);
    left = r2(left - disc);
    const taxable = r2(l.amount - disc);
    const tax = r2(taxable * pct / 100);
    return { ...l, disc, taxable, tax, cgst: inter ? 0 : r2(tax / 2), sgst: inter ? 0 : r2(tax - r2(tax / 2)) };
  });
  const taxable = r2(subtotal - discount);
  const tax = r2(lines.reduce((s, l) => s + l.tax, 0));
  let total = r2(taxable + tax);
  // When the agreed value doesn't split into paise exactly, a few paise of
  // rounding make the invoice come to exactly what the client agreed.
  let roundOff = 0;
  if (inv.orderTotal && Math.abs(inv.orderTotal - total) < 1 && Math.abs(inv.orderTotal - total) >= 0.005) {
    roundOff = r2(inv.orderTotal - total);
    total = r2(total + roundOff);
  }
  return {
    inter, pct, lines, subtotal, discount, taxable, tax, roundOff, total,
    igst: inter ? tax : 0,
    cgst: inter ? 0 : r2(lines.reduce((s, l) => s + l.cgst, 0)),
    sgst: inter ? 0 : r2(lines.reduce((s, l) => s + l.sgst, 0))
  };
}

// Indian number formatting with paise: 1,06,575.00
export function money(n) {
  const v = r2(n || 0);
  const neg = v < 0;
  const [i, f] = Math.abs(v).toFixed(2).split('.');
  const last3 = i.slice(-3), rest = i.slice(0, -3);
  return (neg ? '-' : '') + (rest ? rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',') + ',' : '') + last3 + '.' + f;
}

// Amount in words, Indian system: "Indian Rupee One Lakh Six Thousand Five Hundred Seventy-Five Only".
const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen',
  'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
function two(n) { return n < 20 ? ONES[n] : TENS[Math.floor(n / 10)] + (n % 10 ? '-' + ONES[n % 10] : ''); }
function three(n) { const h = Math.floor(n / 100), r = n % 100; return [h ? ONES[h] + ' Hundred' : '', r ? two(r) : ''].filter(Boolean).join(' '); }
export function inWords(n) {
  const v = r2(Math.abs(n || 0));
  let rupees = Math.floor(v);
  const paise = Math.round((v - rupees) * 100);
  const parts = [];
  const crore = Math.floor(rupees / 10000000); rupees %= 10000000;
  const lakh = Math.floor(rupees / 100000); rupees %= 100000;
  const thousand = Math.floor(rupees / 1000); rupees %= 1000;
  if (crore) parts.push((crore >= 100 ? three(Math.floor(crore / 100)) + ' Hundred ' : '') + two(crore % 100).trim() + ' Crore');
  if (lakh) parts.push(two(lakh) + ' Lakh');
  if (thousand) parts.push(two(thousand) + ' Thousand');
  if (rupees) parts.push(three(rupees));
  const words = parts.join(' ').replace(/\s+/g, ' ').trim() || 'Zero';
  return `Indian Rupee ${words}${paise ? ` and ${two(paise)} Paise` : ''} Only`;
}

// dd/mm/yyyy, as on the Zoho invoices.
export function dmy(isoDate) { const [y, m, d] = String(isoDate || '').split('-'); return d ? `${d}/${m}/${y}` : ''; }

export function placeLabel(code) { const s = stateByCode(code); return s ? `${s.name} (${s.code})` : ''; }

// What a checked draft needs before it can be issued.
export function invoiceProblems(inv) {
  const p = [];
  if (!String(inv.buyer.name || '').trim()) p.push('the client\'s name');
  if (!inv.placeOfSupply) p.push('the place of supply');
  if (!(inv.lines || []).length) p.push('at least one line');
  (inv.lines || []).forEach((l, i) => {
    if (!String(l.desc || '').trim()) p.push(`a description on line ${i + 1}`);
    if (!/^\d{4,8}$/.test(String(l.hsn || '').trim())) p.push(`an HSN/SAC code on line ${i + 1}`);
    if (!(+l.qty > 0)) p.push(`a quantity on line ${i + 1}`);
    if (!(+l.rate > 0)) p.push(`a rate on line ${i + 1}`);
  });
  if (inv.buyer.gstin && !validGstin(inv.buyer.gstin)) p.push('a valid GSTIN for the client (or leave it blank)');
  return p;
}


// ---------- proforma invoice from a quote ----------
// The lines come from the quote; the cloth and construction are named so the
// client sees what he is paying for. Prices can only change in the quote.
function proformaDesc(item, fabric) {
  const base = lineFor(item).desc;
  const cloth = item.fabricId === CUSTOM ? customCloth(item.custom || {})
    : item.fabricId === OWN ? ''
    : fabric ? [fabric.mill && fabric.mill !== '—' ? fabric.mill : '', fabric.design, fabric.house ? `(${fabric.house})` : ''].filter(Boolean).join(' ') : '';
  return [base, [tierLabel(item.tier), cloth].filter(Boolean).join(', ')].filter(Boolean).join(' — ');
}
export function draftProforma(quote, priced, client, fabrics, pricing, number) {
  const discounted = priced.adjusted && priced.discount > 0;
  const d = draftInvoice({ total: priced.total, items: quote.items, gstPct: priced.gstPct,
    discount: discounted ? { amount: priced.discount, label: priced.adjustLabel, note: priced.adjustNote, exact: true } : null }, client, fabrics, pricing, { gstPct: priced.gstPct });
  (quote.items || []).forEach((it, i) => { if (d.lines[i]) d.lines[i].desc = proformaDesc(it, fabrics.find(f => f.id === it.fabricId)); });
  return { ...d, number, notes: 'Payment terms: 50% to begin, 30% at the trial, 20% on delivery. Includes fittings at home and delivery.' };
}
// PI-YYMMDD-XXXX: the date and a short code from the quote, so the same quote
// on the same day keeps the same number.
export function proformaNumber(quote, date) {
  const code = String(quote.id || '').replace(/[^a-z0-9]/gi, '').slice(-4).toUpperCase() || 'Q';
  return `PI-${String(date).replace(/-/g, '').slice(2)}-${code}`;
}

// GSTIN: 2-digit state code, PAN, entity number, Z, and a check character.
// The check character is verified too, so a mistyped digit is caught.
const B36 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
export function validGstin(g) {
  const v = String(g || '').trim().toUpperCase();
  if (!/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(v)) return false;
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const p = B36.indexOf(v[i]) * (i % 2 ? 2 : 1);
    sum += Math.floor(p / 36) + (p % 36);
  }
  return B36[(36 - (sum % 36)) % 36] === v[14];
}
