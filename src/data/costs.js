// What each order cost, and the profit on it. Owner only: the rules and the
// per-order figures come from tables the database gives to no one else.
//
// Cloth:     dealer's rate per metre × metres × quantity. From the cloth
//            library when the garment's cloth is in it; otherwise the dealer,
//            rate and metres typed on the order.
// Stitching: the city's rate for that garment and construction × quantity.
// Travel:    one amount per order for the client's city.
// Other:     anything else, typed on the order.
// Commission: a market's vendor share of the cloth price the client pays
//            (Delhi: 20%), on orders made since it began. The client's cloth
//            price in that market is raised to cover it (see pricingFor).
// Floor:     the profit margin below which a quote is flagged (40%).
// Any of cloth, stitching or travel can be set by hand on an order instead.
// Profit is on the order value without GST.
import { GARMENTS, garment, TIERS, priceQuote, pricingFor } from './pricing.js';
import { CITIES, market } from './catalog.js';

export const DEFAULT_DEALERS = ['Echelon', 'M/S Enterprises', 'KBS', 'Valenzo'];
export const DEFAULT_FLOOR = 40;
export function emptyRules() { return { dealers: [...DEFAULT_DEALERS], travel: {}, stitching: {}, commission: {}, floorPct: DEFAULT_FLOOR }; }
export function rulesOf(s) {
  const r = s.costRules || {};
  return { dealers: r.dealers && r.dealers.length ? r.dealers : [...DEFAULT_DEALERS], travel: r.travel || {}, stitching: r.stitching || {},
    commission: r.commission || {}, floorPct: r.floorPct != null && r.floorPct !== '' ? +r.floorPct : DEFAULT_FLOOR };
}
// The cloth price uplift that leaves the profit in rupees unchanged after
// paying a share of the cloth price: 20% commission → cloth 25% dearer.
export function upliftForCommission(pct) { return +pct > 0 && +pct < 90 ? Math.round((100 / (1 - pct / 100) - 100) * 100) / 100 : 0; }
// The commission due on an order: pct of the cloth part of the price the
// client pays (after any discount, in proportion).
export function commissionOn(o, s, client, net) {
  const rules = rulesOf(s);
  const mkt = market((client || {}).city);
  const c = rules.commission[mkt];
  const day = o.createdAt || new Date().toISOString().slice(0, 10);
  if (!c || !(+c.pct > 0) || (c.since && day < c.since)) return null;
  const pq = priceQuote(o.items || [], s.fabrics, pricingFor(s.pricing || {}, mkt, day));
  if (!pq.complete) return null;
  const cloth = pq.lines.reduce((t, l) => t + (l.custom || l.own ? 0 : l.cloth * l.qty), 0);
  const scale = pq.subtotal && net != null ? Math.min(1, net / pq.subtotal) : 1;
  const base = Math.round(cloth * scale);
  return { pct: +c.pct, base, amount: Math.round(base * c.pct / 100), market: mkt };
}
export const COST_CITIES = CITIES.filter(c => c !== 'Other');

const num = v => (v === '' || v == null || !isFinite(+v) ? null : +v);

export function stitchRate(rules, city, tier, g) {
  return num(((rules.stitching[city] || {})[tier] || {})[g]);
}

export function orderCost(o, s, client) {
  const rules = rulesOf(s);
  const P = s.pricing || {};
  const k = o.costs || {};
  const entered = (k.lines || {});
  const city = (client || {}).city || '';
  const missing = [];
  const lines = (o.items || []).map(i => {
    const g = garment(i.garment);
    const qty = +i.qty || 1;
    const own = i.fabricId === 'own';
    const f = i.fabricId && !own ? s.fabrics.find(x => x.id === i.fabricId) : null;
    const e = entered[i.id] || {};
    const libRate = f && f.cost ? num(f.cost.rate) : null;
    const rate = num(e.rate) != null ? num(e.rate) : libRate;
    const metres = num(e.metres) != null ? num(e.metres) : num((P.consumption || {})[i.garment]);
    const dealer = e.dealer || (f && f.cost ? f.cost.vendor : '') || '';
    // Fabric is entered by hand: either the total on the order, or a dealer
    // rate typed for this line. The library's rate is only a suggestion.
    const typed = num(e.rate) != null;
    const cloth = own ? 0 : typed && metres != null ? Math.round(rate * metres * qty) : null;
    const estimate = !own && rate != null && metres != null ? Math.round(rate * metres * qty) : null;
    const stRate = stitchRate(rules, city, i.tier, i.garment);
    const stitch = stRate != null ? stRate * qty : null;
    return { estimate, item: i, label: `${qty > 1 ? qty + ' × ' : ''}${g.label || i.garment}`, f, dealer, rate, metres, cloth,
      clothFrom: own ? 'client' : num(e.rate) != null ? 'entered' : libRate != null ? 'library' : 'missing', stRate, stitch, qty };
  });
  const sum = (xs, key) => xs.reduce((t, x) => t + (x[key] || 0), 0);
  const autoCloth = lines.every(l => l.cloth != null) ? sum(lines, 'cloth') : null;
  const clothEstimate = lines.every(l => l.cloth != null || l.estimate != null) ? lines.reduce((t, l) => t + (l.cloth != null ? l.cloth : l.estimate), 0) : null;
  const autoStitch = lines.every(l => l.stitch != null) ? sum(lines, 'stitch') : null;
  const autoTravel = num(rules.travel[city]);
  const cloth = num(k.fabric) != null ? num(k.fabric) : autoCloth;
  const stitching = num(k.stitching) != null ? num(k.stitching) : autoStitch;
  const travel = num(k.travel) != null ? num(k.travel) : autoTravel;
  const other = num(k.other) || 0;
  const gstPct0 = o.gstPct != null ? o.gstPct : 5;
  const com = commissionOn(o, s, client, Math.round((o.total || 0) / (1 + gstPct0 / 100)));
  const commission = com ? com.amount : 0;
  if (cloth == null) missing.push('cloth');
  if (stitching == null) missing.push('stitching');
  if (travel == null) missing.push('travel');
  const gstPct = o.gstPct != null ? o.gstPct : 5;
  const total = o.total || 0;
  const net = Math.round(total / (1 + gstPct / 100));
  const gst = total - net;
  const cost = (cloth || 0) + (stitching || 0) + (travel || 0) + other + commission;
  const profit = net - cost;
  return { clothEstimate, lines, city, cloth, stitching, travel, other, commission, com, cost, total, net, gst, gstPct, profit,
    margin: net ? profit / net : 0, complete: missing.length === 0, missing,
    by: { cloth: num(k.fabric) != null ? 'hand' : 'rules', stitching: num(k.stitching) != null ? 'hand' : 'rules', travel: num(k.travel) != null ? 'hand' : 'rules' } };
}

export function monthKey(d) { return (d || '').slice(0, 7); }

// One row per order for a month (or a run of months), ready for a spreadsheet.
export function profitRows(s, from, to) {
  return s.orders
    .filter(o => o.createdAt >= from && o.createdAt <= to)
    .sort((a, b) => (a.createdAt === b.createdAt ? (a.number < b.number ? -1 : 1) : a.createdAt < b.createdAt ? -1 : 1))
    .map(o => {
      const c = s.clients.find(x => x.id === o.clientId) || {};
      const k = orderCost(o, s, c);
      return { o, c, k };
    });
}

export async function exportProfit(s, from, to, label) {
  const XLSX = await import('xlsx');
  const rows = profitRows(s, from, to);
  const head = ['Month', 'Order date', 'Order', 'Client', 'Phone', 'Address', 'City', 'Stage', 'Order details', 'Order value (incl. GST)', 'GST', 'Value before GST',
    'Fabric cost', 'Stitching cost', 'Travel cost', 'Vendor commission', 'Other cost', 'Total cost', 'Profit', 'Margin %', 'Received so far', 'Invoice no.', 'Costs complete', 'Missing'];
  const detail = l => [l.label, TIERS[l.item.tier] || '', l.item.cloth || (l.f ? [l.f.house, l.f.mill, l.f.design].filter(Boolean).join(' ') : '')].filter(Boolean).join(', ');
  const invNo = id => ((s.invoices || []).find(i => i.orderId === id && i.status === 'issued') || {}).number || '';
  const body = rows.map(({ o, c, k }) => [
    o.createdAt.slice(0, 7), o.createdAt, o.number, c.name || '', c.phone || '', (c.address || '').replace(/\n/g, ', '), c.city || '', o.status,
    k.lines.map(detail).join(' | ') + (o.discount && o.discount.amount ? ` | ${o.discount.label} −${o.discount.amount}` : ''), k.total, k.gst, k.net, k.cloth ?? '', k.stitching ?? '', k.travel ?? '', k.commission || 0, k.other,
    k.cost, k.complete ? k.profit : '', k.complete && k.net ? Math.round(k.margin * 1000) / 10 : '', (o.payments || []).reduce((t, p) => t + (+p.amount || 0), 0),
    invNo(o.id), k.complete ? 'Yes' : 'No', k.missing.join(', ')
  ]);
  const tot = (i, rs = body) => rs.reduce((t, r) => t + (+r[i] || 0), 0);
  const totals = ['', '', '', `Total · ${body.length} orders`, '', '', '', '', '', tot(9), tot(10), tot(11), tot(12), tot(13), tot(14), tot(15), tot(16), tot(17), '', '', tot(20), '', '', ''];
  // Profit only from orders whose costs are all in, so the figure is never flattering.
  const full = body.filter(r => r[22] === 'Yes');
  const profitRow = ['', '', '', `Profit · ${full.length} of ${body.length} orders with full costs`, '', '', '', '', '', tot(9, full), tot(10, full), tot(11, full), tot(12, full), tot(13, full), tot(14, full), tot(15, full), tot(16, full), tot(17, full), tot(18, full),
    tot(11, full) ? Math.round(tot(18, full) / tot(11, full) * 1000) / 10 : '', tot(20, full), '', '', ''];
  const ws = XLSX.utils.aoa_to_sheet([head, ...body, [], totals, profitRow]);
  ws['!cols'] = head.map((h, i) => ({ wch: [8, 11, 9, 22, 15, 36, 10, 10, 50][i] || Math.max(10, h.length + 2) }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Orders');
  // A month-by-month summary when the export covers more than one month.
  const months = [...new Set(rows.map(r => r.o.createdAt.slice(0, 7)))];
  if (months.length > 1) {
    const sh = [['Month', 'Orders', 'Order value (incl. GST)', 'Orders with full costs', 'Their value before GST', 'Their cost', 'Profit', 'Margin %', 'Orders missing costs']];
    months.forEach(m => {
      const rs = rows.filter(r => r.o.createdAt.startsWith(m));
      const fs = rs.filter(r => r.k.complete);
      const v = rs.reduce((t, r) => t + r.k.total, 0), n = fs.reduce((t, r) => t + r.k.net, 0), c = fs.reduce((t, r) => t + r.k.cost, 0), p = fs.reduce((t, r) => t + r.k.profit, 0);
      sh.push([m, rs.length, v, fs.length, n, c, p, n ? Math.round(p / n * 1000) / 10 : '', rs.length - fs.length]);
    });
    const wsm = XLSX.utils.aoa_to_sheet(sh);
    wsm['!cols'] = sh[0].map(h => ({ wch: Math.max(10, h.length + 2) }));
    XLSX.utils.book_append_sheet(wb, wsm, 'By month');
  }
  XLSX.writeFile(wb, `turn-and-river-profit-${label}.xlsx`);
  return rows.length;
}

export { GARMENTS };
