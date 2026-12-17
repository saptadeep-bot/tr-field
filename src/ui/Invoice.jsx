import React, { useState } from 'react';
import { useApp, Icon, Field, Sheet, Empty, Chips } from './kit.jsx';
import * as S from '../data/store.js';
import { useStore } from '../data/store.js';
import { can } from '../data/catalog.js';
import { STATES, draftInvoice, invoiceSums, invoiceProblems, money, placeLabel, dmy, r2, draftProforma, proformaNumber, discountLabel } from '../data/invoice.js';
import { today, inr, fmtDate, addDays } from '../data/util.js';

const sellerState = st => ((st && st.seller && st.seller.gstin) || '').slice(0, 2) || (st && st.seller && st.seller.stateCode) || '30';

// ---------- the PDF: download or share ----------
async function makePdf(inv, order) {
  const m = await import('../data/invoicePdf.js');
  // The advance and any other payments so far print on the invoice, with the balance left.
  const blob = m.invoiceBlob(inv.data, { payments: order && inv.status !== 'cancelled' ? order.payments || [] : [], cancelled: inv.status === 'cancelled', reason: inv.cancelReason });
  return { blob, name: m.invoiceFileName(inv.data) };
}
function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
export async function downloadInvoice(inv, order) { const { blob, name } = await makePdf(inv, order); download(blob, name); }
// On a phone this opens the share sheet (WhatsApp, Gmail…) with the PDF attached.
export async function shareInvoice(inv, order) {
  const { blob, name } = await makePdf(inv, order);
  const file = new File([blob], name, { type: 'application/pdf' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: `Tax invoice ${inv.number}` }); return 'shared'; }
    catch (e) { if (e && e.name === 'AbortError') return 'cancelled'; }
  }
  download(blob, name); return 'downloaded';
}

export function InvoiceButtons({ inv, order, small }) {
  const app = useApp();
  const [busy, setBusy] = useState('');
  const run = (k, fn) => async () => {
    setBusy(k);
    try { const r = await fn(inv, order); if (r === 'downloaded') app.toast('Saved to your downloads'); }
    catch (e) { console.error(e); app.toast("Couldn't make the PDF"); }
    setBusy('');
  };
  const cls = small ? 'btn small ghost' : 'btn ghost';
  return (
    <div className="row wrap">
      <button className={cls} id={`inv-share-${inv.number}`} disabled={!!busy} onClick={run('share', shareInvoice)}>{busy === 'share' ? 'Making the PDF…' : 'Send the PDF'}</button>
      <button className={cls} id={`inv-dl-${inv.number}`} disabled={!!busy} onClick={run('dl', downloadInvoice)}>{busy === 'dl' ? 'Making the PDF…' : 'Download'}</button>
    </div>
  );
}

// ---------- on the order screen ----------
export function InvoiceSection({ o }) {
  const app = useApp();
  const s = useStore();
  const me = S.me(s);
  const st = s.invoiceSettings;
  if (!st) return null; // step 9 not run yet
  const list = S.orderInvoices(o.id, s);
  const liveOne = list.find(i => i.status === 'issued');
  const canIssue = can(me, 'editOrders');
  return (
    <section className="sec" id="inv-sec">
      <div className="sec-h"><h2 className="h2">Tax invoice</h2>{liveOne && <span className="count">{liveOne.number}</span>}</div>
      {liveOne ? (
        <div className="stack-s">
          <div className="small">{liveOne.number} · {fmtDate(liveOne.date)} · {inr(liveOne.total)} · {placeLabel(liveOne.data.placeOfSupply)}</div>
          {S.paid(o) > 0 && <div className="tiny muted" id="inv-sec-paid">The PDF shows {inr(S.paid(o))} paid and {inr(Math.max(0, liveOne.total - S.paid(o)))} due, as of today.</div>}
          {Math.abs((+o.total || 0) - liveOne.total) > 1 && <p className="small" style={{ color: 'var(--late)', margin: 0 }}>The order value is now {inr(o.total)}, but the invoice is for {inr(liveOne.total)}. {me.role === 'owner' ? 'Cancel the invoice and issue a new one.' : 'Ask Saptadeep to cancel it so a new one can be issued.'}</p>}
          <InvoiceButtons inv={liveOne} order={o} />
          {me.role === 'owner' && <button className="link" style={{ alignSelf: 'flex-start' }} onClick={() => app.open(<CancelInvoiceSheet inv={liveOne} />)}>Cancel this invoice</button>}
        </div>
      ) : canIssue ? (
        <div className="stack-s">
          <p className="small muted" style={{ margin: 0 }}>No invoice yet. The next number is {S.nextInvoiceNumber(s)}.</p>
          <button className="btn primary" id="inv-make" disabled={!(+o.total > 0)} onClick={() => app.open(<IssueInvoiceSheet orderId={o.id} />)}>Make the GST invoice</button>
        </div>
      ) : <p className="small muted" style={{ margin: 0 }}>No invoice yet. Saptadeep or the coordinator issues it.</p>}
      {list.filter(i => i.status === 'cancelled').map(i => (
        <div key={i.id} className="row wrap tiny muted" style={{ gap: 8 }}>
          <span><s>{i.number}</s> cancelled{i.cancelReason ? ` — ${i.cancelReason}` : ''}</span>
          <button className="link tiny" onClick={() => downloadInvoice(i, o)}>PDF</button>
        </div>
      ))}
    </section>
  );
}

// ---------- check and issue ----------
export function IssueInvoiceSheet({ orderId }) {
  const app = useApp();
  const s = useStore();
  const o = s.orders.find(x => x.id === orderId);
  const c = o && S.clientById(o.clientId, s);
  const st = s.invoiceSettings;
  const [d, setD] = useState(() => ({ ...draftInvoice(o, c, s.fabrics, S.pricingForClient(c, o.createdAt, s), st), date: today() }));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [done, setDone] = useState(null);
  if (!o || !st) return null;
  const sums = invoiceSums(d, sellerState(st));
  const problems = invoiceProblems(d);
  const off = r2(sums.total - (+o.total || 0));
  const up = (k, v) => setD(x => ({ ...x, [k]: v }));
  const upBuyer = (k, v) => setD(x => ({ ...x, buyer: { ...x.buyer, [k]: v } }));
  const upLine = (i, k, v) => setD(x => ({ ...x, lines: x.lines.map((l, j) => (j === i ? { ...l, [k]: v } : l)) }));
  const issue = async () => {
    setBusy(true); setErr('');
    const data = { buyer: { ...d.buyer, name: d.buyer.name.trim(), gstin: d.buyer.gstin.trim().toUpperCase() }, placeOfSupply: d.placeOfSupply, gstPct: d.gstPct,
      lines: sums.lines.map(l => ({ desc: String(l.desc).trim(), hsn: String(l.hsn).trim(), qty: l.qty, rate: l.rate })), notes: d.notes.trim(), orderTotal: +o.total || 0,
      discount: sums.discount > 0 ? { amount: sums.discount, label: (d.discount && d.discount.label) || 'Discount', note: (d.discount && d.discount.note) || '' } : null };
    try {
      const inv = await S.issueInvoice(o.id, d.date, data, sums.total);
      setDone(inv);
    } catch (e) {
      console.error(e);
      setErr(/fetch|network/i.test(e.message || '') ? "Couldn't reach the database — check the internet and try again." : (e.message || 'Something went wrong.'));
    }
    setBusy(false);
  };
  if (done) {
    return (
      <Sheet eyebrow={c.name} title={`Invoice ${done.number} issued`}
        foot={<button className="btn primary" onClick={app.close}>Done</button>}>
        <div className="stack">
          <p className="lead" style={{ marginTop: 0 }}>{inr(done.total)} · {placeLabel(done.data.placeOfSupply)}. Send it to {c.name.split(' ')[0]} now, or later from the order.</p>
          <InvoiceButtons inv={done} order={o} />
        </div>
      </Sheet>
    );
  }
  return (
    <Sheet eyebrow={`${o.number} · ${c.name}`} title="GST invoice"
      foot={<><button className="btn ghost" onClick={app.close}>Not now</button><button className="btn primary" id="inv-issue" disabled={busy || problems.length > 0} onClick={issue}>{busy ? 'Issuing…' : `Issue ${S.nextInvoiceNumber(s)} · ${inr(sums.total)}`}</button></>}>
      <div className="form">
        <p className="small muted" style={{ margin: 0 }}>Check it before you issue: an issued invoice can't be changed, only cancelled by Saptadeep.</p>
        <div className="grid2">
          <Field label="Invoice date"><input id="inv-date" type="date" value={d.date} onChange={e => up('date', e.target.value)} /></Field>
          <Field label="Place of supply" hint={!d.placeOfSupply ? 'Choose the client\'s state' : sums.inter ? `Outside ${(STATES.find(x => x.code === sellerState(st)) || {}).name || 'your state'}: IGST ${sums.pct}%` : `Same state: CGST + SGST`}>
            <select id="inv-pos" value={d.placeOfSupply} onChange={e => up('placeOfSupply', e.target.value)}>
              <option value="" disabled>Choose the state</option>
              {STATES.map(x => <option key={x.code} value={x.code}>{x.name} ({x.code})</option>)}
            </select>
          </Field>
        </div>
        <div className="eyebrow">Bill to</div>
        <Field label="Name as it should print"><input id="inv-name" value={d.buyer.name} onChange={e => upBuyer('name', e.target.value)} /></Field>
        <Field label="Address"><textarea id="inv-addr" value={d.buyer.address} onChange={e => upBuyer('address', e.target.value)} style={{ minHeight: 56 }} /></Field>
        <Field label="Client's GSTIN" hint="Only if he is billing a business. Leave blank otherwise."><input id="inv-gstin" value={d.buyer.gstin} onChange={e => upBuyer('gstin', e.target.value.toUpperCase())} maxLength={15} /></Field>

        <div className="eyebrow">Lines — before GST</div>
        {d.lines.map((l, i) => (
          <div key={i} className="card" style={{ padding: 12 }}>
            <div className="form">
              <Field label={`Item ${i + 1}`}><input id={`inv-desc-${i}`} value={l.desc} onChange={e => upLine(i, 'desc', e.target.value)} /></Field>
              <div className="grid3">
                <Field label="HSN/SAC"><input id={`inv-hsn-${i}`} inputMode="numeric" value={l.hsn} onChange={e => upLine(i, 'hsn', e.target.value.replace(/[^\d]/g, ''))} /></Field>
                <Field label="Qty"><input id={`inv-qty-${i}`} inputMode="numeric" value={l.qty} onChange={e => upLine(i, 'qty', e.target.value.replace(/[^\d]/g, ''))} /></Field>
                <Field label="Rate (₹)"><input id={`inv-rate-${i}`} inputMode="decimal" value={l.rate} onChange={e => upLine(i, 'rate', e.target.value.replace(/[^\d.]/g, ''))} /></Field>
              </div>
              {d.lines.length > 1 && <button className="link tiny" style={{ alignSelf: 'flex-start' }} onClick={() => up('lines', d.lines.filter((_, j) => j !== i))}>Remove this line</button>}
            </div>
          </div>
        ))}
        <button className="btn small ghost" style={{ alignSelf: 'flex-start' }} onClick={() => up('lines', [...d.lines, { desc: '', hsn: '6203', qty: 1, rate: '' }])}><Icon n="plus" />Add a line</button>
        <Field label="Discount before GST (₹)" hint="Shown on the invoice after the total value, before GST. Leave blank for none.">
          <input id="inv-disc" inputMode="decimal" value={d.discount ? d.discount.amount : ''} onChange={e => {
            const v = e.target.value.replace(/[^\d.]/g, '');
            setD(x => ({ ...x, discount: v ? { label: 'Discount', note: '', ...(x.discount || {}), amount: v } : null }));
          }} />
        </Field>

        <dl className="kv num">
          <dt>Total value</dt><dd>₹{money(sums.subtotal)}</dd>
          {sums.discount > 0 && <><dt>{discountLabel(d.discount)}</dt><dd>−₹{money(sums.discount)}</dd><dt>Taxable value</dt><dd>₹{money(sums.taxable)}</dd></>}
          {sums.inter ? <><dt>IGST {sums.pct}%</dt><dd>₹{money(sums.igst)}</dd></>
            : <><dt>CGST {sums.pct / 2}%</dt><dd>₹{money(sums.cgst)}</dd><dt>SGST {sums.pct / 2}%</dt><dd>₹{money(sums.sgst)}</dd></>}
          {sums.roundOff ? <><dt>Rounding</dt><dd>₹{money(sums.roundOff)}</dd></> : null}
          <dt><b>Total</b></dt><dd><b>₹{money(sums.total)}</b></dd>
        </dl>
        {S.paid(o) > 0 && <p className="small" id="inv-paid" style={{ margin: 0 }}>Paid so far {inr(S.paid(o))} · balance due {inr(Math.max(0, sums.total - S.paid(o)))}. Both print on the invoice, each payment with its date.</p>}
        {Math.abs(off) >= 1
          ? <p className="small" id="inv-mismatch" style={{ color: 'var(--late)', margin: 0 }}>The order value is {inr(o.total)} — this invoice is {inr(Math.abs(off))} {off > 0 ? 'more' : 'less'}. Check the rates.</p>
          : <p className="tiny muted" style={{ margin: 0 }}>Matches the order value of {inr(o.total)}.</p>}
        <Field label="Notes on the invoice"><input id="inv-notes" value={d.notes} placeholder={st.notes} onChange={e => up('notes', e.target.value)} /></Field>
        {problems.length > 0 && <p className="small" style={{ color: 'var(--late)', margin: 0 }}>Still needed: {problems.join(', ')}.</p>}
        {err && <p className="small" id="inv-err" style={{ color: 'var(--late)', margin: 0 }}>{err}</p>}
      </div>
    </Sheet>
  );
}

function CancelInvoiceSheet({ inv }) {
  const app = useApp();
  const [reason, setReason] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <Sheet eyebrow={inv.number} title="Cancel this invoice?"
      foot={<><button className="btn ghost" onClick={app.close}>Keep it</button><button className="btn primary" id="inv-cancel-go" disabled={busy || !reason.trim()} onClick={async () => {
        setBusy(true); setErr('');
        try { await S.cancelInvoice(inv.id, reason.trim()); app.close(); app.toast(`${inv.number} cancelled`); }
        catch (e) { setErr(e.message || 'Something went wrong.'); setBusy(false); }
      }}>Cancel {inv.number}</button></>}>
      <div className="form">
        <p className="small" style={{ margin: 0 }}>The number {inv.number} stays used and the invoice stays on record, marked cancelled. You can then issue a new one for this order with the next number.</p>
        <Field label="Why"><input id="inv-cancel-why" value={reason} onChange={e => setReason(e.target.value)} placeholder="e.g. wrong amount, wrong name" /></Field>
        {err && <p className="small" style={{ color: 'var(--late)', margin: 0 }}>{err}</p>}
      </div>
    </Sheet>
  );
}

// ---------- the home-screen reminder ----------
export function InvoiceTodo() {
  const app = useApp();
  const s = useStore();
  const me = S.me(s);
  const list = S.toInvoice(me, s);
  if (!list.length) return null;
  return (
    <section className="sec" id="inv-todo">
      <div className="sec-h"><h2 className="h2">Invoices to issue</h2><span className="count">{list.length}</span></div>
      <div className="list">{list.slice(0, 6).map(o => {
        const c = S.clientById(o.clientId, s) || {};
        return (
          <button className="item" key={o.id} onClick={() => app.open(<IssueInvoiceSheet orderId={o.id} />)}>
            <div className="item-main"><div className="item-title">{c.name}</div><div className="item-sub">{o.number} · confirmed {fmtDate(o.createdAt)}</div></div>
            <div className="item-end num">{inr(o.total)}</div>
          </button>
        );
      })}</div>
      {list.length > 6 && <button className="link" onClick={() => app.push({ view: 'invoices' })}>All {list.length}</button>}
    </section>
  );
}

// ---------- More → GST invoices: the register, Excel for the CA, settings ----------
export function InvoicesPage() {
  const app = useApp();
  const s = useStore();
  const me = S.me(s);
  const st = s.invoiceSettings;
  // Every month from the one before invoicing started in the app up to now,
  // plus any month with an invoice, newest first.
  const ymAdd = (ym, n) => { const [y, mo] = ym.split('-').map(Number); const d = new Date(y, mo - 1 + n, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
  const nowYm = today().slice(0, 7);
  const sinceYm = st && st.since ? String(st.since).slice(0, 7) : nowYm;
  const span = [];
  for (let x = ymAdd(sinceYm, -1); x <= nowYm && span.length < 60; x = ymAdd(x, 1)) span.push(x);
  const months = [...new Set([...span, ...(s.invoices || []).map(i => (i.date || '').slice(0, 7))])].filter(Boolean).sort().reverse();
  const [m, setM] = useState(months[0] || today().slice(0, 7));
  const [busyAll, setBusyAll] = useState('');
  if (!st) {
    return <Empty title="Invoices aren't switched on yet.">{me.role === 'owner' ? <p className="small">Run 9-invoices.sql in Supabase → SQL Editor, then reopen the app.</p> : null}</Empty>;
  }
  const visible = S.visibleIds(me, s);
  const list = (s.invoices || []).filter(i => visible.has(i.clientId) && (i.date || '').startsWith(m)).sort((a, b) => b.seq - a.seq);
  const live = list.filter(i => i.status === 'issued');
  const todo = S.toInvoice(me, s);
  // The whole month for the GST return: every invoice in number order,
  // cancelled ones included and marked, each with its payments to date.
  const allInvoices = async how => {
    setBusyAll(how);
    try {
      const m2 = await import('../data/invoicePdf.js');
      const items = [...list].sort((a, b) => a.seq - b.seq).map(i => {
        const o = s.orders.find(x => x.id === i.orderId);
        return { inv: i.data, opts: { payments: o && i.status !== 'cancelled' ? o.payments || [] : [], cancelled: i.status === 'cancelled', reason: i.cancelReason } };
      });
      const name = `T&R GST invoices ${monthName(m)}`;
      if (how === 'pdf') download(m2.monthPdf(items, name), `${name}.pdf`);
      else download(await m2.monthZip(items), `${name}.zip`);
      app.toast(`${items.length} invoice${items.length > 1 ? 's' : ''} saved`);
    } catch (e) { console.error(e); app.toast("Couldn't make the file"); }
    setBusyAll('');
  };
  const total = live.reduce((t, i) => t + i.total, 0);
  return (
    <div className="stack">
      <header className="stack-s">
        <h1 className="h1">GST invoices</h1>
        <p className="lead" style={{ marginTop: 0 }}>Next number {S.nextInvoiceNumber(s)}. {live.length} issued in {monthName(m)} · {inr(total)}.</p>
        <Chips wrap value={m} onChange={setM} options={months.map(x => ({ key: x, label: monthName(x) }))} />
        <div className="row wrap">
          <button className="btn ghost" id="inv-xl" disabled={!list.length} onClick={() => exportRegister(list, s, m).then(() => app.toast('Excel saved'), () => app.toast("Couldn't make the Excel"))}>Excel for {monthName(m)}</button>
          <button className="btn ghost" id="inv-allpdf" disabled={!list.length || !!busyAll} onClick={() => allInvoices('pdf')}>{busyAll === 'pdf' ? 'Making…' : 'All invoices in one PDF'}</button>
          <button className="btn ghost" id="inv-allzip" disabled={!list.length || !!busyAll} onClick={() => allInvoices('zip')}>{busyAll === 'zip' ? 'Making…' : 'All invoices as separate PDFs (ZIP)'}</button>
          {me.role === 'owner' && <button className="btn ghost" id="inv-settings" onClick={() => app.open(<InvoiceSettingsSheet />)}>Business details & numbering</button>}
        </div>
      </header>
      {todo.length > 0 && <InvoiceTodo />}
      <section className="sec">
        <div className="sec-h"><h2 className="h2">{monthName(m)}</h2><span className="count">{list.length}</span></div>
        {list.length ? <div className="list">{list.map(i => {
          const o = s.orders.find(x => x.id === i.orderId);
          return (
            <div className="item" key={i.id}>
              <button className="item-main" style={{ textAlign: 'left' }} onClick={() => o && app.push({ view: 'order', id: o.id })}>
                <div className="item-title">{i.status === 'cancelled' ? <s>{i.number}</s> : i.number} · {i.data.buyer && i.data.buyer.name}</div>
                <div className="item-sub">{dmy(i.date)} · {placeLabel(i.data.placeOfSupply)}{i.status === 'cancelled' ? ` · cancelled${i.cancelReason ? ` — ${i.cancelReason}` : ''}` : ''}</div>
              </button>
              <div className="item-end num">{inr(i.total)}<div><button className="link tiny" onClick={() => downloadInvoice(i, o)}>PDF</button></div></div>
            </div>
          );
        })}</div> : m <= sinceYm && !list.length
          ? <Empty title={`No invoices in the app for ${monthName(m)}.`}><p className="small" id="inv-zoho">Invoices up to {(() => { const first = Math.min(...(s.invoices || []).map(i => i.seq), st.nextNumber); return st.prefix + String(first - 1).padStart(st.pad, '0'); })()} were made in Zoho Books before the app started issuing them. Download {monthName(m)} from Zoho Books (Sales → Invoices → filter by date → Export or Print).</p></Empty>
          : <Empty title="No invoices this month." />}
      </section>
    </div>
  );
}
const MON = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
function monthName(ym) { const [y, mm] = ym.split('-'); return `${MON[+mm - 1]} ${y}`; }

// One row per invoice line, as a CA needs for the GST return (GSTR-1):
// number, date, client, GSTIN, place of supply, HSN, taxable value, tax.
async function exportRegister(list, s, m) {
  const XLSX = await import('xlsx');
  const st = s.invoiceSettings;
  const rows = [];
  [...list].sort((a, b) => a.seq - b.seq).forEach(i => {
    const sums = invoiceSums(i.data, sellerState(st));
    const o = s.orders.find(x => x.id === i.orderId) || {};
    sums.lines.forEach((l, k) => rows.push({
      'Invoice no.': i.number, 'Invoice date': dmy(i.date), Status: i.status === 'cancelled' ? 'Cancelled' : 'Issued', Order: o.number || i.data.orderNumber || '',
      Client: i.data.buyer.name, 'Client GSTIN': i.data.buyer.gstin || '', 'Place of supply': placeLabel(i.data.placeOfSupply),
      Line: k + 1, Item: l.desc, 'HSN/SAC': l.hsn, Qty: l.qty, Rate: l.rate, Amount: l.amount, Discount: l.disc, 'Taxable value': l.taxable, 'GST %': sums.pct,
      IGST: sums.inter ? l.tax : 0, CGST: sums.inter ? 0 : l.cgst, SGST: sums.inter ? 0 : l.sgst,
      'Invoice total': k === 0 ? sums.total : '', 'Cancel reason': k === 0 && i.status === 'cancelled' ? i.cancelReason || '' : ''
    }));
  });
  const live = list.filter(i => i.status === 'issued').map(i => invoiceSums(i.data, sellerState(st)));
  const add = k => r2(live.reduce((t, x) => t + x[k], 0));
  const summary = [
    { Item: 'Invoices issued', Value: live.length }, { Item: 'Cancelled', Value: list.length - live.length },
    { Item: 'Total value', Value: add('subtotal') }, { Item: 'Discount', Value: add('discount') }, { Item: 'Taxable value', Value: add('taxable') }, { Item: 'IGST', Value: add('igst') }, { Item: 'CGST', Value: add('cgst') }, { Item: 'SGST', Value: add('sgst') },
    { Item: 'Total invoiced', Value: add('total') }
  ];
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(rows);
  ws['!cols'] = [12, 11, 9, 9, 24, 17, 18, 5, 26, 9, 5, 11, 11, 10, 13, 6, 10, 10, 10, 13, 18].map(w => ({ wch: w }));
  XLSX.utils.book_append_sheet(wb, ws, 'Invoices');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summary), 'Summary');
  XLSX.writeFile(wb, `T&R GST invoices ${monthName(m)}.xlsx`);
}

function InvoiceSettingsSheet() {
  const app = useApp();
  const s = useStore();
  const st = s.invoiceSettings;
  const [v, setV] = useState(() => ({ ...st, seller: { ...st.seller }, nextNumber: String(st.nextNumber), gstPct: String(st.gstPct) }));
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const up = (k, x) => setV(o => ({ ...o, [k]: x }));
  const upS = (k, x) => setV(o => ({ ...o, seller: { ...o.seller, [k]: x } }));
  const preview = v.prefix + String(+v.nextNumber || 0).padStart(+v.pad || 6, '0');
  return (
    <Sheet eyebrow="Only you can change these" title="Business details & numbering"
      foot={<><button className="btn ghost" onClick={app.close}>Cancel</button><button className="btn primary" id="is-save" disabled={busy} onClick={async () => {
        setBusy(true); setErr('');
        const gstin = (v.seller.gstin || '').trim().toUpperCase();
        try {
          await S.saveInvoiceSettings({ prefix: v.prefix, pad: +v.pad || 6, nextNumber: parseInt(v.nextNumber, 10) || st.nextNumber, gstPct: +v.gstPct,
            terms: v.terms, notes: v.notes, seller: { ...v.seller, gstin, stateCode: gstin.slice(0, 2) || v.seller.stateCode } });
          app.close(); app.toast('Invoice details saved');
        } catch (e) { setErr(e.message || 'Something went wrong.'); setBusy(false); }
      }}>Save</button></>}>
      <div className="form">
        <div className="eyebrow">As printed on every invoice</div>
        <Field label="Legal name"><input id="is-name" value={v.seller.name || ''} onChange={e => upS('name', e.target.value)} /></Field>
        <Field label="Address" hint="One line per printed line."><textarea id="is-addr" value={v.seller.address || ''} onChange={e => upS('address', e.target.value)} style={{ minHeight: 56 }} /></Field>
        <Field label="GSTIN"><input id="is-gstin" value={v.seller.gstin || ''} maxLength={15} onChange={e => upS('gstin', e.target.value.toUpperCase())} /></Field>
        <div className="grid2">
          <Field label="Phone"><input id="is-phone" value={v.seller.phone || ''} onChange={e => upS('phone', e.target.value)} /></Field>
          <Field label="Email"><input id="is-email" value={v.seller.email || ''} onChange={e => upS('email', e.target.value)} /></Field>
        </div>
        <Field label="Website"><input id="is-web" value={v.seller.website || ''} onChange={e => upS('website', e.target.value)} /></Field>
        <div className="grid2">
          <Field label="Terms"><input id="is-terms" value={v.terms} onChange={e => up('terms', e.target.value)} /></Field>
          <Field label="GST %" hint="Applies to new invoices."><input id="is-gst" inputMode="decimal" value={v.gstPct} onChange={e => up('gstPct', e.target.value.replace(/[^\d.]/g, ''))} /></Field>
        </div>
        <Field label="Note at the bottom"><input id="is-notes" value={v.notes} onChange={e => up('notes', e.target.value)} /></Field>
        <div className="eyebrow">Numbering</div>
        <div className="grid3">
          <Field label="Prefix"><input id="is-prefix" value={v.prefix} onChange={e => up('prefix', e.target.value)} /></Field>
          <Field label="Digits"><input id="is-pad" inputMode="numeric" value={v.pad} onChange={e => up('pad', e.target.value.replace(/[^\d]/g, ''))} /></Field>
          <Field label="Next number"><input id="is-next" inputMode="numeric" value={v.nextNumber} onChange={e => up('nextNumber', e.target.value.replace(/[^\d]/g, ''))} /></Field>
        </div>
        <p className="tiny muted" style={{ margin: 0 }}>The next invoice will be <b>{preview}</b>. Numbers only ever move forward; the database refuses a number already used.</p>
        {err && <p className="small" id="is-err" style={{ color: 'var(--late)', margin: 0 }}>{err}</p>}
      </div>
    </Sheet>
  );
}

// ---------- proforma invoice from a quote ----------
// For a client who wants a formal quote before he confirms. Nothing is
// recorded as a tax invoice and no number is used up; the PDF is made from the
// quote as it stands. To change a price, change the quote.
export function ProformaSheet({ quote, priced }) {
  const app = useApp();
  const s = useStore();
  const c = S.clientById(quote.clientId, s);
  const st = s.invoiceSettings || S.PREVIEW_INVOICE_SETTINGS;
  const [d, setD] = useState(() => {
    const date = today();
    return { ...draftProforma(quote, priced, c, s.fabrics, S.pricingForClient(c, quote.createdAt, s), proformaNumber(quote, date)), date, validUntil: addDays(date, 15) };
  });
  const [busy, setBusy] = useState('');
  if (!c) return null;
  const sums = invoiceSums(d, sellerState(st));
  const problems = invoiceProblems(d);
  const up = (k, v) => setD(x => ({ ...x, [k]: v }));
  const upBuyer = (k, v) => setD(x => ({ ...x, buyer: { ...x.buyer, [k]: v } }));
  const upLine = (i, k, v) => setD(x => ({ ...x, lines: x.lines.map((l, j) => (j === i ? { ...l, [k]: v } : l)) }));
  const make = async how => {
    setBusy(how);
    try {
      const m = await import('../data/invoicePdf.js');
      const data = { ...d, number: proformaNumber(quote, d.date), seller: st.seller, terms: '50% advance to confirm', buyer: { ...d.buyer, gstin: d.buyer.gstin.trim().toUpperCase() } };
      const blob = m.invoiceBlob(data, { kind: 'proforma' });
      const name = m.invoiceFileName(data);
      let r = 'downloaded';
      const file = new File([blob], name, { type: 'application/pdf' });
      if (how === 'share' && navigator.canShare && navigator.canShare({ files: [file] })) {
        try { await navigator.share({ files: [file], title: `Proforma invoice ${data.number}` }); r = 'shared'; }
        catch (e) { r = e && e.name === 'AbortError' ? 'cancelled' : 'download'; }
      }
      if (r === 'downloaded' || r === 'download') { download(blob, name); app.toast('Saved to your downloads'); }
      if (r !== 'cancelled') S.log(c.id, `Proforma invoice ${data.number} made — ${inr(sums.total)}.`);
    } catch (e) { console.error(e); app.toast("Couldn't make the PDF"); }
    setBusy('');
  };
  return (
    <Sheet eyebrow={c.name} title="Proforma invoice"
      foot={<><button className="btn ghost" id="pi-dl" disabled={!!busy || problems.length > 0} onClick={() => make('dl')}>{busy === 'dl' ? 'Making…' : 'Download'}</button><button className="btn primary" id="pi-share" disabled={!!busy || problems.length > 0} onClick={() => make('share')}>{busy === 'share' ? 'Making…' : `Send the PDF · ${inr(sums.total)}`}</button></>}>
      <div className="form">
        <p className="small muted" style={{ margin: 0 }}>Made from this quote, for {c.name.split(' ')[0]} to see before he confirms. It is not a tax invoice and uses no invoice number; the GST invoice comes when the order is confirmed.</p>
        <div className="grid2">
          <Field label="Date"><input id="pi-date" type="date" value={d.date} onChange={e => up('date', e.target.value)} /></Field>
          <Field label="Valid until"><input id="pi-valid" type="date" value={d.validUntil} onChange={e => up('validUntil', e.target.value)} /></Field>
        </div>
        <Field label="Place of supply">
          <select id="pi-pos" value={d.placeOfSupply} onChange={e => up('placeOfSupply', e.target.value)}>
            <option value="" disabled>Choose the state</option>
            {STATES.map(x => <option key={x.code} value={x.code}>{x.name} ({x.code})</option>)}
          </select>
        </Field>
        <div className="eyebrow">Bill to</div>
        <Field label="Name as it should print"><input id="pi-name" value={d.buyer.name} onChange={e => upBuyer('name', e.target.value)} /></Field>
        <Field label="Address"><textarea id="pi-addr" value={d.buyer.address} onChange={e => upBuyer('address', e.target.value)} style={{ minHeight: 56 }} /></Field>
        <Field label="Client's GSTIN" hint="Only if he is billing a business."><input id="pi-gstin" value={d.buyer.gstin} onChange={e => upBuyer('gstin', e.target.value.toUpperCase())} maxLength={15} /></Field>
        <div className="eyebrow">Items</div>
        {d.lines.map((l, i) => (
          <div key={i} className="card" style={{ padding: 12 }}>
            <Field label={`Item ${i + 1} · ${l.qty} × ₹${money(l.rate)} before GST`}><textarea id={`pi-desc-${i}`} value={l.desc} onChange={e => upLine(i, 'desc', e.target.value)} style={{ minHeight: 44 }} /></Field>
          </div>
        ))}
        <dl className="kv num">
          <dt>Total value</dt><dd>₹{money(sums.subtotal)}</dd>
          {sums.discount > 0 && <><dt>{discountLabel(d.discount)}</dt><dd>−₹{money(sums.discount)}</dd><dt>Taxable value</dt><dd>₹{money(sums.taxable)}</dd></>}
          {sums.inter ? <><dt>IGST {sums.pct}%</dt><dd>₹{money(sums.igst)}</dd></>
            : <><dt>CGST {sums.pct / 2}%</dt><dd>₹{money(sums.cgst)}</dd><dt>SGST {sums.pct / 2}%</dt><dd>₹{money(sums.sgst)}</dd></>}
          {sums.roundOff ? <><dt>Rounding</dt><dd>₹{money(sums.roundOff)}</dd></> : null}
          <dt><b>Total</b></dt><dd><b>₹{money(sums.total)}</b></dd>
        </dl>
        <Field label="Notes on the proforma"><textarea id="pi-notes" value={d.notes} onChange={e => up('notes', e.target.value)} style={{ minHeight: 56 }} /></Field>
        {problems.length > 0 && <p className="small" style={{ color: 'var(--late)', margin: 0 }}>Still needed: {problems.join(', ')}.</p>}
      </div>
    </Sheet>
  );
}
