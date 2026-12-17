import React, { useEffect, useMemo, useState } from 'react';
import { useApp, Icon, Empty, Sheet, Field, Chips, Opt } from './kit.jsx';
import * as S from '../data/store.js';
import { orderCost, rulesOf } from '../data/costs.js';
import { IssueInvoiceSheet, ProformaSheet } from './Invoice.jsx';
import { useStore } from '../data/store.js';
import { can, PAY_METHODS, stageLabel, SCHEDULE, scheduleFrom } from '../data/catalog.js';
import { GARMENTS, garment, tierLabel, priceLine, priceQuote, character, OWN, OWN_LABEL, CUSTOM, customCloth, applyAdjust } from '../data/pricing.js';
import { today, addDays, inr, uid, fmtDate } from '../data/util.js';

// The quote being built survives switching tabs.
let draft = null;
function blank(clientId = '') { return { id: uid('q'), clientId, createdAt: today(), status: 'open', items: [] }; }

export function Quote() {
  const app = useApp();
  const s = useStore();
  const me = S.me(s);
  const [q, setQ] = useState(() => draft || blank());
  useEffect(() => {
    const p = app.params || {};
    if (p.quoteId) { const ex = s.quotes.find(x => x.id === p.quoteId); if (ex) setQ(JSON.parse(JSON.stringify(ex))); }
    else if (p.clientId && p.clientId !== q.clientId) setQ(q.items.length && !q.clientId ? { ...q, clientId: p.clientId } : blank(p.clientId));
  }, [app.params.at]);
  useEffect(() => { draft = q; }, [q]);

  const clients = S.visibleClients(me, s).filter(c => c.stage !== 'lost');
  const client = q.clientId ? S.clientById(q.clientId, s) : null;
  // Priced with the client's market rules as they stood when the quote was made.
  const P = useMemo(() => S.pricingForClient(client, q.createdAt, s), [client && client.city, q.createdAt, s.pricing]);
  const priced = useMemo(() => applyAdjust(priceQuote(q.items, s.fabrics, P), q.adjust), [q.items, q.adjust, s.fabrics, P]);
  const owner = can(me, 'seeCosts');
  const stored = s.quotes.find(x => x.id === q.id);
  const saved = !!stored;
  // Editing a saved quote: anything changed since it was last saved?
  const strip = x => JSON.stringify({ c: x.clientId, i: x.items, a: x.adjust || null });
  const dirty = saved && strip(stored) !== strip(q);

  const addItem = item => setQ(x => ({ ...x, items: [...x.items, { id: uid('i'), qty: 1, ...item }] }));
  const setItem = (id, patch) => setQ(x => ({ ...x, items: x.items.map(i => (i.id === id ? { ...i, ...patch } : i)) }));
  const removeItem = id => setQ(x => ({ ...x, items: x.items.filter(i => i.id !== id) }));

  const save = () => {
    S.saveQuote({ ...q, by: q.by || me.id });
    if (client) { S.advanceStage(client.id, 'quoted'); S.log(client.id, saved ? `Quote of ${fmtDate(q.createdAt)} changed — now ${inr(priced.total)}.` : `Quote saved — ${inr(priced.total)}.`); }
    app.toast(saved ? 'Changes saved' : 'Quote saved to ' + (client ? client.name : 'the client'));
  };
  // What the total covers: no cloth when every garment is stitched from the client's own fabric.
  const okL = priced.lines.filter(l => l.ok);
  const includes = okL.length && okL.every(l => l.own) ? 'stitching, fittings at home, delivery and GST (your own fabric)'
    : okL.some(l => l.own) ? 'cloth where we supply it, construction, fittings at home, delivery and GST' : 'cloth, construction, fittings at home, delivery and GST';
  const copyText = () => {
    const lines = priced.lines.filter(l => l.ok).map(l => {
      const f = l.fabric;
      const cloth = l.custom ? customCloth(l.item.custom || {}) : l.own ? 'stitching only, your own fabric' : `${f.house}, ${[(f.colour || '').toLowerCase(), f.composition].filter(Boolean).join(' ')}${f.weave ? ', ' + f.weave.toLowerCase() : ''}`;
      return `${garment(l.item.garment).label}${l.qty > 1 ? ` × ${l.qty}` : ''}, ${tierLabel(l.item.tier).toLowerCase()} — ${cloth}: ${inr(l.lineTotal)}`;
    });
    const adj = priced.adjusted ? `Subtotal ${inr(priced.listSubtotal)}\n${priced.adjustLabel}${priced.adjustNote ? ` (${priced.adjustNote})` : ''}: −${inr(priced.discount)}\n` : '';
    const text = `${client ? client.name + ' — ' : ''}your quote from Turn & River\n\n${lines.join('\n')}\n\n${adj}${priced.adjusted ? 'After discount' : 'Subtotal'} ${inr(priced.subtotal)}\nGST ${priced.gstPct}%: ${inr(priced.gst)}\nTotal ${inr(priced.total)}, including ${includes}.\n50% to begin, 30% at the trial, 20% on delivery.`;
    const done = () => app.toast('Copied — paste it into WhatsApp');
    try { navigator.clipboard.writeText(text).then(done, () => app.open(<CopySheet text={text} />)); } catch (e) { app.open(<CopySheet text={text} />); }
  };

  return (
    <div className="stack">
      <header className="stack-s">
        <div className="row between">
          <h1 className="h1">Quote</h1>
          {(q.items.length > 0 || q.clientId) && <button className="link" onClick={() => setQ(blank())}>Start a new one</button>}
        </div>
        <div className="f"><span>For</span>
          <button id="qt-client" type="button" className="pick" onClick={() => app.open(<ClientPicker clients={clients} value={q.clientId} onPick={id => setQ(x => ({ ...x, clientId: id }))} />)}>
            <span>{client ? `${client.name} — ${client.city}` : 'No client yet — just pricing'}</span><Icon n="search" style={{ width: 16, height: 16, flex: 'none' }} />
          </button>
        </div>
        {saved && <div className="card" id="qt-editing" style={{ padding: '8px 12px' }}>
          <span className="small"><b>Editing the quote of {fmtDate(q.createdAt)}.</b> Add, change or remove garments, change the discount, then {dirty ? <b style={{ color: 'var(--late)' }}>save the changes</b> : 'save'}.</span>
        </div>}
      </header>

      {q.items.length === 0 ? (
        <Empty title="Add the first garment.">Pick the garment, the construction and the cloth. Prices come straight from the cloth reckoner's rules.</Empty>
      ) : (
        <div>
          {priced.lines.map(l => <QuoteLine key={l.item.id} l={l} owner={owner} onQty={n => setItem(l.item.id, { qty: n })} onRemove={() => removeItem(l.item.id)} onEdit={() => app.open(<ClothPicker P={P} initial={l.item} onPick={it => setItem(l.item.id, it)} />)} />)}
          <div className="row between small num" style={{ padding: '12px 0 0' }}><span className="muted">Subtotal</span><span>{inr(priced.listSubtotal)}</span></div>
          {priced.adjusted && <div className="row between small num" style={{ padding: '4px 0 0' }}><span>{priced.adjustLabel}{priced.adjustNote ? ` · ${priced.adjustNote}` : ''}</span><span>−{inr(priced.discount)}</span></div>}
          <div className="row between small num" style={{ padding: '4px 0 10px' }}><span className="muted">GST {priced.gstPct}%</span><span>{inr(priced.gst)}</span></div>
          <div className="total"><span className="eyebrow">Total</span><b>{inr(priced.total)}</b></div>
          <div className="tiny muted" style={{ textAlign: 'right' }}>
            Includes {includes}
          </div>
          {priced.complete && <button className="link" style={{ marginTop: 6 }} onClick={() => app.open(<AdjustSheet adjust={q.adjust} priced={priced} onSave={a => setQ(x => ({ ...x, adjust: a }))} />)}>{priced.adjusted ? 'Change the discount' : 'Discount or special price'}</button>}
          {!priced.complete && <p className="small" style={{ color: 'var(--late)' }}>One garment has no price yet — its stitching charge or cloth consumption isn't set. {owner ? 'Set it under More → Pricing rules.' : 'Ask Saptadeep to set it.'}</p>}
          {owner && priced.complete && <OwnerSummary priced={priced} q={q} client={client} />}
        </div>
      )}

      <button className="btn ghost" onClick={() => app.open(<ClothPicker P={P} onPick={addItem} />)}><Icon n="plus" />Add a garment</button>

      {q.items.length > 0 && (
        <div className="stack-s">
          <div className="acts">
            <button className="btn ghost" onClick={copyText}>Copy for WhatsApp</button>
            <button className={dirty ? 'btn primary' : 'btn ghost'} id="qt-save" disabled={!client || (saved && !dirty)} onClick={save}>{saved ? (dirty ? 'Save changes' : 'Saved') : 'Save quote'}</button>
          </div>
          <button className="btn ghost block" id="qt-proforma" disabled={!client || !priced.complete} onClick={() => {
            // Keep the quote on record with the proforma made from it.
            S.saveQuote({ ...q, by: q.by || me.id });
            if (client) S.advanceStage(client.id, 'quoted');
            app.open(<ProformaSheet quote={q} priced={priced} />);
          }}>Proforma invoice (PDF)</button>
          <button className="btn primary block" disabled={!client || !priced.complete} onClick={() => { S.saveQuote({ ...q, by: q.by || me.id, status: 'ordered' }); app.open(<OrderSheet clientId={q.clientId} items={q.items} adjust={q.adjust} total={priced.total} quotedAt={q.createdAt} onDone={() => { draft = null; setQ(blank()); }} />); }}>Confirm as an order</button>
          {!client && <div className="tiny muted" style={{ textAlign: 'center' }}>Choose the client to save the quote or confirm the order.</div>}
        </div>
      )}
    </div>
  );
}

function QuoteLine({ l, owner, onQty, onRemove, onEdit }) {
  const g = garment(l.item.garment);
  const f = l.fabric;
  const [open, setOpen] = useState(false);
  return (
    <div className="qline">
      <div style={{ minWidth: 0 }}>
        <div className="item-title">{g.label}{l.qty > 1 ? ` × ${l.qty}` : ''} <span className="muted" style={{ fontWeight: 400 }}>· {tierLabel(l.item.tier)}</span></div>
        {f && <div className="small" style={{ marginTop: 2 }}><span className="swatch" style={{ background: swatchColour(f.colour) }} />{f.house} · {f.mill !== '—' ? `${f.mill} · ` : ''}{f.design}</div>}
        {f && <div className="item-sub">{character(f)}</div>}
        {l.own && <div className="small" style={{ marginTop: 2 }}>{OWN_LABEL} · stitching only</div>}
        {l.item.fabricId === CUSTOM && <div className="small" style={{ marginTop: 2 }}>Custom: {customCloth(l.item.custom || {}) || 'cloth not named'}</div>}
      </div>
      <div className="price">{l.ok ? inr(l.lineTotal) : '—'}</div>
      {l.ok && !l.custom && <div className="small muted num" style={{ gridColumn: '1 / -1' }}>Stitching {inr(l.stitching)}</div>}
      {!l.ok && <div className="small" style={{ gridColumn: '1 / -1', color: 'var(--late)' }}>Price not set — {l.missing} missing</div>}
      <div className="row wrap" style={{ gridColumn: '1 / -1', gap: 6, marginTop: 4 }}>
        <div className="row" style={{ gap: 0, border: '1px solid var(--rule)', borderRadius: 2 }}>
          <button className="iconbtn" style={{ border: 0 }} aria-label="One fewer" onClick={() => onQty(Math.max(1, l.qty - 1))}>−</button>
          <span className="num" style={{ minWidth: 22, textAlign: 'center' }}>{l.qty}</span>
          <button className="iconbtn" style={{ border: 0 }} aria-label="One more" onClick={() => onQty(l.qty + 1)}>+</button>
        </div>
        <button className="btn small ghost" onClick={onEdit}>Change</button>
        <button className="btn small ghost" onClick={onRemove}>Remove</button>
        {owner && l.ok && <button className="link" onClick={() => setOpen(o => !o)}>{open ? 'Hide' : 'Cost'}</button>}
      </div>
      {owner && open && l.ok && (
        <div className="costbox">
          <dl className="kv num">
            <dt>Stitching</dt><dd>{inr(l.stitching)}</dd>
            <dt>Cloth ex-mill</dt><dd>{inr((((f || {}).cost || {}).rate || 0) * l.metres * l.qty)}</dd>
            <dt>Cloth in the price</dt><dd>{inr(l.cloth * l.qty)}</dd>
          </dl>
        </div>
      )}
    </div>
  );
}

function OwnerSummary({ priced, q, client }) {
  const s = useStore();
  const exMill = priced.lines.reduce((t, l) => t + (l.ok ? ((((l.fabric || {}).cost || {}).rate || 0) * l.metres * l.qty) : 0), 0);
  const stitch = priced.lines.reduce((t, l) => t + (l.ok ? l.stitching : 0), 0);
  // Expected profit on this quote, after cloth (library rates), the workroom's
  // stitching and travel for the client's city, and any vendor commission.
  const rules = rulesOf(s);
  const k = client ? orderCost({ items: q.items, total: priced.total, gstPct: priced.gstPct, createdAt: q.createdAt, costs: {} }, s, client) : null;
  const clothCost = k ? (k.clothEstimate != null ? k.clothEstimate : null) : null;
  const known = k && clothCost != null && k.stitching != null && k.travel != null;
  const costs = known ? clothCost + k.stitching + k.travel + (k.commission || 0) : null;
  const profit = known ? priced.subtotal - costs : null;
  const margin = known && priced.subtotal ? profit / priced.subtotal : null;
  const floor = rules.floorPct / 100;
  const low = margin != null && margin < floor;
  const minNet = known ? Math.ceil(costs / (1 - floor) / 100) * 100 : null;
  return (
    <div className="card" style={{ marginTop: 12 }}>
      <div className="eyebrow">Only you see this</div>
      {client && (known
        ? <div id="qt-margin" style={{ marginTop: 8, padding: '8px 10px', borderRadius: 8, background: low ? 'color-mix(in srgb, var(--late) 12%, transparent)' : 'var(--sunk)' }}>
            <div className="small"><b>Expected profit {inr(profit)} · {Math.round(margin * 100)}%</b>{low ? <span style={{ color: 'var(--late)' }}> — below your {rules.floorPct}% floor</span> : ''}</div>
            <div className="tiny muted">After cloth {inr(clothCost)}, stitching {inr(k.stitching)}, travel {inr(k.travel)}{k.commission ? `, vendor commission ${inr(k.commission)}` : ''}, on {inr(priced.subtotal)} before GST.</div>
            {low && <div className="tiny" style={{ color: 'var(--late)' }}>To reach {rules.floorPct}%, the price should be at least {inr(minNet)} before GST ({inr(Math.round(minNet * (1 + priced.gstPct / 100)))} with GST).</div>}
          </div>
        : <div className="tiny muted" style={{ marginTop: 8 }}>Expected profit shows here once {client.city || 'this city'}'s stitching and travel are set under More → Costs & profit.</div>)}
      <dl className="kv num" style={{ marginTop: 8 }}>
        <dt>Stitching charge in the price</dt><dd>{inr(stitch)}</dd>
        {priced.lines.some(l => l.custom && l.ok) && <><dt>Custom-priced</dt><dd>{inr(priced.lines.filter(l => l.custom && l.ok).reduce((t, l) => t + l.base * l.qty, 0))}</dd></>}
        <dt>Cloth ex-mill</dt><dd>{inr(exMill)}</dd>
        <dt>Cloth in the price</dt><dd>{inr(priced.clothCost)}</dd>
        <dt>GST</dt><dd>{inr(priced.gst)}</dd>
      </dl>
    </div>
  );
}

const SW = { navy: '#1f2a44', charcoal: '#3a3b3d', 'mid grey': '#7b7d80', brown: '#5b4636', camel: '#b48a5a', 'light grey': '#b9bbbd', ivory: '#ece6d6', midnight: '#151a2c', white: '#f7f7f4', 'sky blue': '#a9c4dd', 'pale pink': '#ecc9c6' };
function swatchColour(c) { return SW[String(c || '').toLowerCase()] || 'var(--sunk)'; }

// ---------- pick garment, construction and cloth ----------
export function ClothPicker({ onPick, initial, P: P0 }) {
  const app = useApp();
  const s = useStore();
  const me = S.me(s);
  const [g, setG] = useState(initial ? initial.garment : 'twoPiece');
  const [tier, setTier] = useState(initial ? initial.tier : garment('twoPiece').def);
  const [term, setTerm] = useState('');
  const [fid, setFid] = useState(initial ? initial.fabricId : '');
  const [whose, setWhose] = useState(initial && initial.fabricId === OWN ? 'own' : initial && initial.fabricId === CUSTOM ? 'custom' : 'ours');
  const [cu, setCu] = useState(() => ({ name: '', mill: '', details: '', price: '', ...((initial && initial.custom) || {}) }));
  const upCu = (k, v) => setCu(x => ({ ...x, [k]: v }));
  const isCustom = whose === 'custom';
  const customOk = cu.name.trim() && +cu.price > 0;
  const gd = garment(g);
  const changeG = k => { setG(k); setTier(garment(k).def); if (whose === 'ours') setFid(''); };
  const own = whose === 'own';
  const P = P0 || s.pricing;
  const ownPrice = priceLine({ garment: g, tier, qty: 1, fabricId: OWN }, null, P);
  const t = term.trim().toLowerCase();
  const list = s.fabrics.filter(f => gd.uses.includes(f.use)).filter(f => !t || [f.house, f.mill, f.design, f.colour, f.composition, f.weave, f.pattern].join(' ').toLowerCase().includes(t))
    .map(f => ({ f, p: priceLine({ garment: g, tier, qty: 1 }, f, P) }))
    .sort((a, b) => ((a.p.base || 0) - (b.p.base || 0)));
  const making = (P.making[tier] || {})[g];
  return (
    <Sheet eyebrow="Add to the quote" title="Garment and cloth"
      foot={<><button className="btn ghost" onClick={app.close}>Cancel</button><button className="btn primary" disabled={isCustom ? !customOk : own ? !ownPrice.ok : !fid} onClick={() => {
          const c = { name: cu.name.trim(), mill: cu.mill.trim(), details: cu.details.trim(), price: Math.round(+cu.price) };
          onPick(isCustom ? { garment: g, tier, fabricId: CUSTOM, cloth: customCloth(c), custom: c } : own ? { garment: g, tier, fabricId: OWN, cloth: OWN_LABEL, custom: null } : { garment: g, tier, fabricId: fid, cloth: '', custom: null });
          app.close();
        }}>{initial ? 'Update' : 'Add'}</button></>}>
      <div className="form">
        <Field label="Garment"><Chips wrap value={g} onChange={changeG} options={GARMENTS.map(x => ({ key: x.key, label: x.label }))} /></Field>
        <Field label="Construction"><Chips wrap value={tier} onChange={setTier} options={gd.tiers.map(k => ({ key: k, label: tierLabel(k) }))} /></Field>
        <Field label="Cloth"><Chips wrap value={whose} onChange={w => { setWhose(w); setFid(w === 'own' ? OWN : w === 'custom' ? CUSTOM : ''); }} options={[{ key: 'ours', label: 'From our library' }, { key: 'own', label: "Client's own fabric" }, { key: 'custom', label: 'Custom order' }]} /></Field>
        {!isCustom && <div className="small muted num">Stitching for this: {making != null ? inr(making) : 'not set yet'}</div>}
        {isCustom ? (
          <section className="stack-s">
            <p className="small muted" style={{ margin: 0 }}>For cloth that isn't in the library, or a price agreed with the client. Type the cloth and the price for one piece.</p>
            <Field label="Cloth name"><input id="cu-name" value={cu.name} onChange={e => upCu('name', e.target.value)} placeholder="e.g. Navy Super 130s twill" /></Field>
            <Field label="Mill or dealer"><input id="cu-mill" value={cu.mill} onChange={e => upCu('mill', e.target.value)} placeholder="e.g. Reda, KBS" /></Field>
            <Field label="Other details"><input id="cu-details" value={cu.details} onChange={e => upCu('details', e.target.value)} placeholder="Colour, composition, weight, lining…" /></Field>
            <Field label="Price per piece (₹)" hint="Before GST, with stitching and home service in it"><input id="cu-price" inputMode="numeric" value={cu.price} onChange={e => upCu('price', e.target.value.replace(/[^\d]/g, ''))} /></Field>
            {+cu.price > 0 && <div className="small num">With GST: {inr(Math.round(+cu.price * (1 + (s.pricing.gstOnPrice ?? 5) / 100)))} a piece</div>}
          </section>
        ) : own ? (
          <section className="card" style={{ padding: 14 }}>
            <div className="item-title">Stitching only — {gd.label}, {tierLabel(tier).toLowerCase()}</div>
            <div className="small" style={{ marginTop: 4 }}>The client gives the cloth; we charge for the making and home service.</div>
            <div className="num" style={{ marginTop: 8, fontSize: 20 }}>{ownPrice.ok ? inr(ownPrice.base + ownPrice.fee) : 'Stitching charge not set'}</div>
            {ownPrice.ok && <div className="tiny muted">Stitching {inr(ownPrice.making)} + home service {inr(ownPrice.fee)}, before GST</div>}
          </section>
        ) : <>
        <label className="f search"><Icon n="search" /><input id="cp-q" type="search" value={term} onChange={e => setTerm(e.target.value)} placeholder="Colour, mill, design, weave" aria-label="Search cloth" /></label>
        <div>
          {list.length ? list.slice(0, 80).map(({ f, p }) => (
            <button key={f.id} className="cloth" aria-pressed={fid === f.id} onClick={() => setFid(f.id)}>
              <div style={{ minWidth: 0 }}>
                <div className="code">{f.house}{f.mill !== '—' ? ` · ${f.mill}` : ''}</div>
                <div className="nm"><span className="swatch" style={{ background: swatchColour(f.colour) }} />{f.design}</div>
                <div className="item-sub">{[f.colour, character(f)].filter(Boolean).join(" · ")}</div>
                {can(me, 'seeCosts') && p.ok && <div className="tiny" style={{ color: 'var(--gold)' }}>Cloth ex-mill {inr(((f.cost || {}).rate || 0) * p.metres)} · in the price {inr(p.cloth)}</div>}
              </div>
              <div className="pr">{p.ok ? inr(p.base + p.fee) : '—'}</div>
            </button>
          )) : <Empty title="No cloth matches." />}
        </div>
        </>}
        <p className="tiny muted" style={{ margin: 0 }}>Prices shown are for this garment on its own, including home service, before 5% GST. On a quote with several garments the home-service fee is counted once, and GST is added on the total.</p>
      </div>
    </Sheet>
  );
}

// Find the client by typing part of the name, phone number or city.
function ClientPicker({ clients, value, onPick }) {
  const app = useApp();
  const [term, setTerm] = useState('');
  const t = term.trim().toLowerCase();
  const d = t.replace(/\D/g, '');
  const match = c => !t || c.name.toLowerCase().includes(t) || (c.city || '').toLowerCase().includes(t) || (c.email || '').toLowerCase().includes(t) || (d.length >= 3 && (c.phone || '').replace(/\D/g, '').includes(d));
  const recent = (a, b) => ((a.stageSince || a.createdAt || '') < (b.stageSince || b.createdAt || '') ? 1 : -1);
  const list = clients.filter(match).sort((a, b) => {
    if (t) { const sa = a.name.toLowerCase().startsWith(t) ? 0 : 1, sb = b.name.toLowerCase().startsWith(t) ? 0 : 1; if (sa !== sb) return sa - sb; }
    return recent(a, b);
  });
  const pick = id => { onPick(id); app.close(); };
  return (
    <Sheet size="tall" eyebrow="Quote for" title="Choose the client">
      <div className="form">
        <label className="f search"><Icon n="search" /><input id="cp-client-q" type="search" autoFocus value={term} onChange={e => setTerm(e.target.value)} placeholder="Name, phone or city" aria-label="Search clients" /></label>
        <div className="list">
          {!t && <button className="item" onClick={() => pick('')}><div className="item-main"><div className="item-title" style={{ fontWeight: 400 }}>No client yet — just pricing</div></div>{!value && <Icon n="check" />}</button>}
          {list.slice(0, 60).map(c => (
            <button className="item" key={c.id} onClick={() => pick(c.id)} aria-pressed={value === c.id}>
              <div className="item-main">
                <div className="item-title">{c.name}</div>
                <div className="item-sub">{[c.city, c.phone, stageLabel(c.stage)].filter(Boolean).join(' · ')}</div>
              </div>
              {value === c.id && <Icon n="check" />}
            </button>
          ))}
        </div>
        {!list.length && <Empty title="No client matches.">Check the spelling, or add him from Clients first.</Empty>}
        {!t && clients.length > 60 && <p className="tiny muted" style={{ margin: 0 }}>Most recent first. Type to find anyone else.</p>}
      </div>
    </Sheet>
  );
}

// Take something off the quote, or set the exact amount the client will pay.
function AdjustSheet({ adjust, priced, onSave }) {
  const app = useApp();
  const [kind, setKind] = useState(adjust ? adjust.kind : 'off');
  const [value, setValue] = useState(adjust ? String(adjust.value) : '');
  const [note, setNote] = useState(adjust ? adjust.note || '' : '');
  const base = { ...priced, subtotal: priced.listSubtotal, gst: Math.round(priced.listSubtotal * (priced.gstPct || 0) / 100) };
  base.total = base.subtotal + base.gst;
  const preview = applyAdjust(base, { kind, value, note });
  const hint = kind === 'pct' ? 'e.g. 10 for 10% off, before GST' : kind === 'final' ? 'What the client pays, GST included' : 'Rupees off, before GST';
  return (
    <Sheet eyebrow="Quote" title="Discount or special price"
      foot={<>{adjust ? <button className="btn ghost" onClick={() => { onSave(null); app.close(); }}>Remove</button> : <button className="btn ghost" onClick={app.close}>Cancel</button>}
        <button className="btn primary" disabled={!(+value > 0)} onClick={() => { onSave({ kind, value: +value, note: note.trim() }); app.close(); }}>Apply · {inr(preview.total)}</button></>}>
      <div className="form">
        <Chips value={kind} onChange={k => { setKind(k); setValue(''); }} options={[{ key: 'off', label: '₹ off' }, { key: 'pct', label: '% off' }, { key: 'final', label: 'Final amount' }]} />
        <Field label={kind === 'pct' ? 'Percentage off' : kind === 'final' ? 'Final amount (₹)' : 'Amount off (₹)'} hint={hint}>
          <input id="adj-v" inputMode="decimal" value={value} onChange={e => setValue(e.target.value.replace(/[^\d.]/g, ''))} />
        </Field>
        <Field label="Reason" hint="Shown on the quote, e.g. Wedding party of 4, Repeat client"><input id="adj-note" value={note} onChange={e => setNote(e.target.value)} /></Field>
        <dl className="kv num">
          <dt>List price</dt><dd>{inr(base.total)}</dd>
          <dt>Off, before GST</dt><dd>{preview.adjusted ? `−${inr(preview.discount)}` : '—'}</dd>
          <dt>GST</dt><dd>{inr(preview.gst)}</dd>
          <dt style={{ color: 'var(--fg)' }}>Client pays</dt><dd style={{ fontWeight: 500 }}>{inr(preview.total)}</dd>
        </dl>
        {preview.adjusted && preview.discount < 0 && <p className="tiny" style={{ color: 'var(--late)', margin: 0 }}>That's more than the list price.</p>}
      </div>
    </Sheet>
  );
}

function CopySheet({ text }) {
  return (
    <Sheet eyebrow="Copy this" title="Quote text">
      <p className="small muted" style={{ marginTop: 0 }}>This browser wouldn't copy automatically. Press and hold the text to select it.</p>
      <textarea id="cp-text" readOnly value={text} style={{ width: '100%', minHeight: 220, padding: 12, border: '1px solid var(--rule)', borderRadius: 2, background: 'var(--panel)' }} onFocus={e => e.target.select()} />
    </Sheet>
  );
}

// ---------- confirm as an order ----------
export function OrderSheet({ clientId, items, total, adjust, onDone, quotedAt }) {
  const app = useApp();
  const s = useStore();
  const me = S.me(s);
  const c = S.clientById(clientId, s);
  // Day 8, day 12 and day 15 from today. Moving trial 1 moves the other two
  // with it, keeping the same gaps, unless they were changed by hand.
  const [dates, setDates] = useState(() => scheduleFrom(today(), addDays));
  const [moved, setMoved] = useState({});
  const setTrial1 = v => setDates(d => ({ trial1: v,
    trial2: moved.trial2 || !v ? d.trial2 : addDays(v, SCHEDULE.trial2 - SCHEDULE.trial1),
    delivery: moved.delivery || !v ? d.delivery : addDays(v, SCHEDULE.delivery - SCHEDULE.trial1) }));
  const setOther = (k, v) => { setMoved(m => ({ ...m, [k]: true })); setDates(d => ({ ...d, [k]: v })); };
  const [specs, setSpecs] = useState(() => Object.fromEntries(items.map(i => [i.id, ''])));
  // The final order value is agreed with the client, so it's typed in here,
  // never filled from the quote. The quote's total is shown for reference.
  const [final, setFinal] = useState('');
  const [advTouched, setAdvTouched] = useState(false);
  const [adv, setAdv] = useState('');
  const [method, setMethod] = useState('UPI');
  const [paidNow, setPaidNow] = useState(true);
  const value = +final || 0;
  const advance = advTouched ? adv : value ? String(Math.round(value * 0.5)) : '';
  const confirm = () => {
    const agreed = { kind: 'final', value, note: (adjust && adjust.note) || (Math.abs(value - total) > 1 ? 'Agreed with the client' : '') };
    const id = S.createOrder({ clientId, quotedAt, by: me.id, dates, adjust: Math.abs(value - total) > 1 ? agreed : adjust, items: items.map(i => ({ ...i, specs: specs[i.id] || '' })), advance: paidNow && +advance > 0 ? { amount: +advance, method } : null });
    app.close(); onDone && onDone();
    app.go('clients'); app.push({ view: 'order', id });
    app.toast('Order confirmed');
    // The GST invoice comes next, for the owner and the coordinator to check and issue.
    if (can(me, 'editOrders') && S.get().invoiceSettings) app.open(<IssueInvoiceSheet orderId={id} />);
  };
  return (
    <Sheet eyebrow={c.name} title="Confirm the order"
      foot={<><button className="btn ghost" onClick={app.close}>Back</button><button className="btn primary" disabled={!(value > 0)} onClick={confirm}>{value > 0 ? `Confirm ${inr(value)}` : 'Enter the order value'}</button></>}>
      <div className="form">
        <Field label="Final order value (₹)" hint={`What the client pays, GST included. Quoted: ${inr(total)}`}>
          <input id="os-final" inputMode="numeric" value={final} onChange={e => setFinal(e.target.value.replace(/[^\d]/g, ''))} placeholder="Type the agreed amount" />
        </Field>
        {value > 0 && Math.abs(value - total) > 1 && <p className="tiny muted" style={{ margin: 0 }}>{value < total ? `${inr(total - value)} below the quote` : `${inr(value - total)} above the quote`} — recorded on the order with the quoted price.</p>}
        <div className="eyebrow">Fittings and delivery</div>
        <div className="grid3">
          <Field label="Trial 1"><input id="os-t1" type="date" value={dates.trial1} onChange={e => setTrial1(e.target.value)} /></Field>
          <Field label="Trial 2"><input id="os-t2" type="date" value={dates.trial2} onChange={e => setOther('trial2', e.target.value)} /></Field>
          <Field label="Delivery"><input id="os-dl" type="date" value={dates.delivery} onChange={e => setOther('delivery', e.target.value)} /></Field>
        </div>
        <p className="tiny muted" style={{ margin: 0 }}>Standard timeline from today: trial 1 on day {SCHEDULE.trial1}, trial 2 on day {SCHEDULE.trial2}–{SCHEDULE.trial2 + 1}, delivery on day {SCHEDULE.delivery}.</p>
        {c.eventDate && dates.delivery > c.eventDate && <p className="small" style={{ color: 'var(--late)', margin: 0 }}>Delivery falls after his event on {fmtDate(c.eventDate)}.</p>}
        <div className="eyebrow">Specifications for the workroom</div>
        {items.map(i => {
          const f = s.fabrics.find(x => x.id === i.fabricId);
          return <Field key={i.id} label={`${garment(i.garment).label} — ${f ? f.house : i.cloth || ''}`}><textarea id={`os-sp-${i.id}`} value={specs[i.id]} onChange={e => setSpecs(x => ({ ...x, [i.id]: e.target.value }))} placeholder="Anything beyond the measurement form" style={{ minHeight: 64 }} /></Field>;
        })}
        <div className="eyebrow">Advance — 50%</div>
        <div className="stack-s">
          <Opt on={paidNow} onClick={() => setPaidNow(true)} title="Received now" />
          <Opt on={!paidNow} onClick={() => setPaidNow(false)} title="Not yet" sub="A follow-up to collect it is added." />
        </div>
        {paidNow && <>
          <Field label="Amount (₹)"><input id="os-adv" inputMode="numeric" value={advance} onChange={e => { setAdvTouched(true); setAdv(e.target.value.replace(/[^\d]/g, '')); }} /></Field>
          <Field label="Method"><Chips wrap value={method} onChange={setMethod} options={PAY_METHODS} /></Field>
        </>}
      </div>
    </Sheet>
  );
}
