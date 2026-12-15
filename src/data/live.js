// The live app's link to the database. Loads everything the signed-in person
// is allowed to see (the database decides that) into the same shape the
// screens already use, and writes each change back.
import { createClient } from '@supabase/supabase-js';
import { SUPABASE_URL, SUPABASE_KEY } from '../config.js';
import { DEFAULT_PRICING } from './pricing.js';
import { iso } from './util.js';

export const sb = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: 'tr-field-auth' }
});

// [screen name, column, kind]. Kinds: d = date ('' on screen, null in the
// database), u = person id (same), j = json, n = number, b = yes/no.
const MAPS = {
  clients: [['id'], ['name'], ['phone'], ['email'], ['city'], ['address'], ['source'], ['sourceDetail', 'source_detail'],
    ['occasion'], ['eventDate', 'event_date', 'd'], ['budget'], ['assignedTo', 'assigned_to', 'u'], ['stage'],
    ['stageSince', 'stage_since', 'd'], ['lostReason', 'lost_reason'], ['followUpOn', 'follow_up_on', 'd'],
    ['telecrmId', 'telecrm_id'], ['notes'], ['createdAt', 'created_at', 'd'], ['company'], ['gstin']],
  appointments: [['id'], ['clientId', 'client_id'], ['type'], ['date', 'date', 'd'], ['time'], ['assignedTo', 'assigned_to', 'u'],
    ['status'], ['notes'], ['outcome']],
  orders: [['id'], ['number'], ['clientId', 'client_id'], ['createdAt', 'created_at', 'd'], ['status'], ['by', 'created_by', 'u'],
    ['items', 'items', 'j'], ['dates', 'dates', 'j'], ['total', 'total', 'n'], ['gstPct', 'gst_pct', 'n'],
    ['priceIncomplete', 'price_incomplete', 'b'], ['imported', 'imported', 'b'], ['notes'], ['discount', 'discount', 'j']],
  payments: [['id'], ['orderId', 'order_id'], ['stage'], ['amount', 'amount', 'n'], ['date', 'date', 'd'], ['method'], ['reference']],
  quotes: [['id'], ['clientId', 'client_id'], ['createdAt', 'created_at', 'd'], ['by', 'created_by', 'u'], ['status'], ['items', 'items', 'j'], ['adjust', 'adjust', 'j']],
  tasks: [['id'], ['clientId', 'client_id'], ['title'], ['due', 'due', 'd'], ['assignedTo', 'assigned_to', 'u'], ['done', 'done', 'b']],
  activity: [['id'], ['clientId', 'client_id'], ['text']],
  measure_forms: [['id'], ['clientId', 'client_id'], ['reason'], ['form', 'form', 'j'], ['changes', 'changes', 'j'], ['photos', 'photos', 'j']],
  profiles: [['id'], ['name'], ['role'], ['city'], ['phone'], ['active', 'active', 'b'], ['email']]
};

function fromRow(table, row) {
  const o = {};
  MAPS[table].forEach(([k, col = k, kind]) => {
    if (!(col in row)) return;
    let v = row[col];
    if ((kind === 'd' || kind === 'u') && v == null) v = '';
    else if (kind === 'n' && v != null) v = +v;
    else if (v == null && !kind) v = '';
    o[k] = v;
  });
  return o;
}
export function toRow(table, obj) {
  const r = {};
  const skipEmpty = ['discount', 'adjust'];
  MAPS[table].forEach(([k, col = k, kind]) => {
    if (!(k in obj)) return;
    if (skipEmpty.includes(k) && obj[k] == null) return;
    let v = obj[k];
    if ((kind === 'd' || kind === 'u') && (v === '' || v == null)) v = null;
    else if (kind === 'n') v = v === '' || v == null ? null : +v;
    else if (!kind && v == null) v = '';
    r[col] = v;
  });
  return r;
}

// Read a whole table, a thousand rows at a time.
async function all(table, cols = '*', order = 'id') {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.from(table).select(cols).order(order).range(from, from + 999);
    if (error) throw error;
    out.push(...data);
    if (data.length < 1000) return out;
  }
}

function localDate(ts) { return ts ? iso(new Date(ts)) : ''; }
function localTime(ts) { const d = new Date(ts); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; }

// Photo links expire, so the app keeps the stored path behind each link.
export const photoPath = new Map();

export async function loadAll(me) {
  const staff = me.role !== 'tailor';
  const owner = me.role === 'owner';
  const [profiles, clients, appts, orders, payments, costs, quotes, fabrics, fcosts, settings, csettings, forms, activity, tasks, dismissed] = await Promise.all([
    all('profiles', '*', 'created_at'),
    staff ? all('clients') : all('workroom_clients'),
    staff ? all('appointments') : Promise.resolve([]),
    staff ? all('orders') : all('workroom_orders'),
    staff ? all('payments', '*', 'created_at') : Promise.resolve([]),
    owner ? all('order_costs', '*', 'order_id') : Promise.resolve([]),
    staff ? all('quotes') : Promise.resolve([]),
    staff ? all('fabrics', '*', 'house') : all('workroom_fabrics', '*', 'house'),
    owner ? all('fabric_costs', '*', 'fabric_id') : Promise.resolve([]),
    staff ? sb.from('settings').select('*').eq('id', 1).maybeSingle() : Promise.resolve({ data: null }),
    owner ? sb.from('cost_settings').select('*').eq('id', 1).maybeSingle() : Promise.resolve({ data: null }),
    all('measure_forms', '*', 'created_at'),
    staff ? all('activity', '*', 'at') : Promise.resolve([]),
    staff ? all('tasks') : Promise.resolve([]),
    staff ? all('dismissed', '*', 'key') : Promise.resolve([])
  ]);
  // GST invoices (step 9). Before that step is run there are none.
  const [invoices, isettings] = staff ? await Promise.all([
    all('invoices', '*', 'seq').catch(() => []),
    sb.from('invoice_settings').select('*').eq('id', 1).maybeSingle().then(r => r.data || null, () => null)
  ]) : [[], null];

  const pricing = JSON.parse(JSON.stringify(DEFAULT_PRICING));
  if (settings && settings.data) Object.assign(pricing, settings.data.pricing);
  if (csettings && csettings.data) { pricing.fx = csettings.data.fx; pricing.landingUpliftPct = +csettings.data.landing_uplift_pct; }
  if (!owner) { delete pricing.fx; delete pricing.landingUpliftPct; }

  const costBy = Object.fromEntries(fcosts.map(c => [c.fabric_id, c]));
  const payBy = {};
  payments.forEach(p => { (payBy[p.order_id] = payBy[p.order_id] || []).push(fromRow('payments', p)); });
  // Owner-only cost figures. A blank one is worked out from the cost rules.
  const n = v => (v == null ? null : +v);
  const orderCost = Object.fromEntries(costs.map(c => [c.order_id, { fabric: n(c.fabric), stitching: n(c.stitching), travel: n(c.logistics), other: +c.delivery || 0, lines: (c.detail || {}).lines || {} }]));

  // Signed links for form photos, one request for all of them.
  const paths = forms.flatMap(f => f.photos || []);
  const urls = {};
  if (paths.length) {
    const { data } = await sb.storage.from('forms').createSignedUrls(paths, 3600);
    (data || []).forEach(x => { if (x.signedUrl) { urls[x.path] = x.signedUrl; photoPath.set(x.signedUrl, x.path); } });
  }

  return {
    version: 1,
    live: true,
    setupMissing: owner ? await setupCheck() : [],
    me: me.id,
    users: profiles.map(p => fromRow('profiles', p)),
    clients: clients.map(c => ({ phone: '', email: '', address: '', source: '', sourceDetail: '', occasion: '', eventDate: '', budget: '', assignedTo: '', stageSince: '', lostReason: '', telecrmId: '', notes: '', createdAt: '', company: '', gstin: '', ...fromRow('clients', c) })),
    appointments: appts.map(a => fromRow('appointments', a)),
    orders: orders.map(o => ({ total: null, gstPct: null, priceIncomplete: false, imported: false, by: '', ...fromRow('orders', o), items: o.items || [], dates: o.dates || {}, payments: payBy[o.id] || [], costs: orderCost[o.id] || { fabric: null, stitching: null, travel: null, other: 0, lines: {} } })),
    quotes: quotes.map(q => fromRow('quotes', q)),
    fabrics: fabrics.map(f => {
      const c = costBy[f.id];
      return { id: f.id, house: f.house, mill: f.mill, design: f.design, colour: f.colour, composition: f.composition, weight: f.weight, weave: f.weave,
        pattern: f.pattern, use: f.use, book: f.book || '', active: f.active !== false, pricePerM: f.price_per_m != null ? +f.price_per_m : null,
        cost: c ? { vendor: c.vendor, ref: c.ref, currency: c.currency, rate: c.rate != null ? +c.rate : null, rateBulk: c.rate_bulk, unit: c.unit, uplift: c.uplift != null ? +c.uplift : null } : null };
    }).filter(f => f.active),
    mforms: forms.map(f => ({ ...fromRow('measure_forms', f), v: f.v, by: f.created_by || '', date: localDate(f.created_at), time: localTime(f.created_at),
      paths: f.photos || [], photos: (f.photos || []).map(p => urls[p]).filter(Boolean) })),
    activity: activity.map(a => ({ ...fromRow('activity', a), at: localDate(a.at), by: a.by || 'system' })).reverse(),
    tasks: tasks.map(t => fromRow('tasks', t)),
    dismissed: Object.fromEntries(dismissed.map(d => [d.key, d.at])),
    invoices: invoices.map(i => ({ id: i.id, seq: i.seq, number: i.number, orderId: i.order_id, clientId: i.client_id, date: i.invoice_date,
      status: i.status, total: +i.total, data: i.data || {}, createdAt: localDate(i.created_at), cancelReason: i.cancel_reason || '' })).reverse(),
    invoiceSettings: isettings ? { prefix: isettings.prefix, pad: isettings.pad, nextNumber: isettings.next_number, gstPct: +isettings.gst_pct,
      seller: isettings.seller || {}, terms: isettings.terms, notes: isettings.notes, since: isettings.since } : null,
    pricing,
    costRules: csettings && csettings.data ? csettings.data.rules || {} : {},
    nextOrder: 0
  };
}

// Which of the database setup files haven't been run yet (owner only).
let setupDone = false;
export async function setupCheck() {
  if (setupDone) return [];
  const probes = [
    ['3-costs-and-profit.sql', 'costs on orders and the cost rules', () => sb.from('order_costs').select('detail').limit(1)],
    ['3-costs-and-profit.sql', '', () => sb.from('cost_settings').select('rules').limit(1)],
    ['4-notifications.sql', 'phone notifications', () => sb.from('notifications').select('id').limit(1)],
    ['5-notification-check.sql', 'who has notifications on', () => sb.rpc('team_push_status')],
    ['7-discounts.sql', 'discounts on quotes and orders', () => sb.from('orders').select('discount').limit(1)],
    ['7-discounts.sql', '', () => sb.from('quotes').select('adjust').limit(1)],
    ['9-invoices.sql', 'GST invoices', () => sb.from('invoice_settings').select('id').limit(1)],
    ['11-company-gstin.sql', 'company GSTIN', () => sb.from('clients').select('gstin').limit(1)]
  ];
  const res = await Promise.all(probes.map(([, , q]) => q().then(r => !r.error || !/(does not exist|schema cache|Could not find)/i.test(r.error.message || ''), () => true)));
  const out = [];
  probes.forEach(([file, what], i) => { if (!res[i] && !out.some(x => x.file === file)) out.push({ file, what: what || probes.find(p => p[0] === file)[1] }); });
  if (!out.length) setupDone = true;
  return out;
}

// ---------- writes ----------
function check({ error }) { if (error) throw error; }
// Columns added by later setup steps. If the step hasn't been run yet, the
// row is saved without them rather than not at all.
const OPTIONAL = { orders: ['discount'], quotes: ['adjust'], clients: ['company', 'gstin'] };
const missingColumn = e => e && (e.code === 'PGRST204' || e.code === '42703' || /column .* (does not exist|of .* in the schema cache)/i.test(e.message || ''));
async function write(table, row, run) {
  let res = await run(row);
  if (res.error && missingColumn(res.error) && (OPTIONAL[table] || []).some(k => k in row)) {
    const slim = { ...row }; (OPTIONAL[table] || []).forEach(k => delete slim[k]);
    res = await run(slim);
  }
  check(res);
}
export const db = {
  insert: async (table, obj) => write(table, toRow(table, obj), r => sb.from(table).insert(r)),
  update: async (table, id, patch) => {
    const row = toRow(table, patch);
    if (Object.keys(row).length) await write(table, row, r => sb.from(table).update(r).eq('id', id));
  },
  remove: async (table, id) => check(await sb.from(table).delete().eq('id', id)),
  upsert: async (table, obj) => write(table, toRow(table, obj), r => sb.from(table).upsert(r)),
  orderCosts: async (orderId, c) => {
    const n = v => (v === '' || v == null ? null : +v);
    check(await sb.from('order_costs').upsert({ order_id: orderId, fabric: n(c.fabric), stitching: n(c.stitching), logistics: n(c.travel), delivery: +c.other || 0, detail: { lines: c.lines || {} } }));
  },
  costRules: async rules => check(await sb.from('cost_settings').update({ rules }).eq('id', 1)),
  // A cloth added or changed by the owner: what the team sees, then the dealer's rate.
  fabric: async f => {
    check(await sb.from('fabrics').upsert({ id: f.id, house: f.house || '', mill: f.mill || '', design: f.design || '', colour: f.colour || '', composition: f.composition || '', use: f.use || 'suiting', active: true }));
    check(await sb.from('fabric_costs').upsert({ fabric_id: f.id, vendor: f.cost.vendor || '', currency: 'INR', rate: f.cost.rate, unit: 'm' }));
  },
  orderNumber: async id => { const { data, error } = await sb.from('orders').select('number').eq('id', id).single(); if (error) throw error; return data.number; },
  dismiss: async key => check(await sb.from('dismissed').upsert({ key }, { onConflict: 'key', ignoreDuplicates: true })),
  workroomAdvance: async (id, status) => check(await sb.rpc('workroom_advance', { order_id: id, next_status: status })),
  pricing: async p => {
    const { fx, landingUpliftPct, ...pub } = p;
    check(await sb.from('settings').update({ pricing: pub }).eq('id', 1));
    if (fx) check(await sb.from('cost_settings').update({ fx, landing_uplift_pct: landingUpliftPct }).eq('id', 1));
  },
  pushSave: async (endpoint, p256dh, auth, device) => check(await sb.rpc('save_push_subscription', { p_endpoint: endpoint, p_p256dh: p256dh, p_auth: auth, p_device: device })),
  pushRemove: async endpoint => check(await sb.rpc('remove_push_subscription', { p_endpoint: endpoint })),
  notifyTest: async () => check(await sb.rpc('notify_test')),
  notifyPerson: async uid => check(await sb.rpc('notify_person_test', { p_user: uid })),
  // Who has notifications on, and on which phones (owner and coordinator).
  teamPush: async () => { const { data, error } = await sb.rpc('team_push_status'); if (error) throw error; return Object.fromEntries((data || []).map(r => [r.user_id, r])); },
  issueInvoice: async (orderId, date, data, total) => {
    const { data: rows, error } = await sb.rpc('issue_invoice', { p_order: orderId, p_date: date, p_data: data, p_total: total });
    if (error) throw error;
    return Array.isArray(rows) ? rows[0] : rows;
  },
  cancelInvoice: async (id, reason) => check(await sb.rpc('cancel_invoice', { p_id: id, p_reason: reason || '' })),
  invoiceSettings: async st => check(await sb.from('invoice_settings').update({ prefix: st.prefix, pad: st.pad, next_number: st.nextNumber,
    gst_pct: st.gstPct, seller: st.seller, terms: st.terms, notes: st.notes }).eq('id', 1)),
  profile: async (id, patch) => check(await sb.from('profiles').update(toRow('profiles', patch)).eq('id', id)),
  // Each new photo is uploaded under the client; returns the stored paths in order.
  photos: async (clientId, formId, photos) => {
    const out = [];
    for (let i = 0; i < photos.length; i++) {
      const p = photos[i];
      if (!p.startsWith('data:')) { const known = photoPath.get(p); if (known) out.push(known); continue; }
      const blob = await (await fetch(p)).blob();
      const path = `${clientId}/${formId}/${i + 1}.jpg`;
      check(await sb.storage.from('forms').upload(path, blob, { contentType: 'image/jpeg', upsert: false }));
      out.push(path);
    }
    return out;
  }
};
