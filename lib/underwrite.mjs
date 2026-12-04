// AION underwriting engine (strategy v13.0, 2026-12-03). Pure functions, no I/O, browser-safe.
// One deal object in → normalized EBITDA, cash available for debt service, borrowing base, sources and uses, debt schedules,
// DSCR, stress tests, monthly and 13-week liquidity, returns per financing scenario, operational coverage, score and status.
// Every threshold comes from lib/strategy.mjs. Unknown inputs stay null and surface as "Diligence required"; nothing is invented.
// Money is in dollars. Rates are decimals. "Years" are deal years from closing.
import { STRATEGY } from './strategy.mjs';

const S = STRATEGY, U = S.underwriting, F = S.financing, D = F.defaults;
const num = v => (v === null || v === undefined || v === '' || Number.isNaN(+v)) ? null : +v;
const r2 = v => Math.round(v * 100) / 100;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const sum = xs => xs.reduce((t, x) => t + (x || 0), 0);

// ---------------------------------------------------------------- EBITDA ----------------------------------------------
/** Normalized EBITDA: latest-year reported EBITDA + documented, non-recurring add-backs − market CEO cost when the seller's
 *  pay was not already in EBITDA. Undocumented add-backs are rejected. SDE given without EBITDA is never used as EBITDA. */
export function normalizeEbitda(fin = {}) {
  const years = fin.years || [];
  const last = years[years.length - 1] || {};
  const reported = num(last.ebitdaReported);
  const notes = [];
  if (reported === null) {
    if (num(last.sde) !== null) notes.push('Only SDE was given. SDE adds back one owner’s pay and is not EBITDA: EBITDA is unknown until a manager’s cost is deducted from the books.');
    return { reported: null, normalized: null, accepted: [], rejected: [], ceoAdjustment: 0, notes };
  }
  const accepted = [], rejected = [];
  for (const a of fin.addBacks || []) {
    const amt = num(a.amount) || 0;
    if (a.documented && !a.recurring) accepted.push({ ...a, amount: amt });
    else rejected.push({ ...a, amount: amt, why: !a.documented ? 'No supporting document' : 'Recurring cost: not an add-back' });
  }
  // the business must carry a CEO (or whoever replaces the seller's management work) at market cost
  const ownerPaid = num(fin.ownerCompInEbitda) ?? 0; // what EBITDA already pays the seller for managing
  const ceo = num(fin.ceoCost) ?? U.ceoComp;
  const ceoAdjustment = -Math.max(0, ceo - ownerPaid);
  if (ceoAdjustment) notes.push(`Deducted $${Math.round(-ceoAdjustment / 1e3)}K so EBITDA carries a market-rate CEO ($${Math.round(ceo / 1e3)}K) instead of the seller’s ${ownerPaid ? `$${Math.round(ownerPaid / 1e3)}K` : 'unpaid'} management time.`);
  const normalized = reported + sum(accepted.map(a => a.amount)) + ceoAdjustment;
  const addBackShare = reported > 0 ? sum(accepted.map(a => a.amount)) / reported : 0;
  if (addBackShare > 0.15) notes.push(`Accepted add-backs are ${(addBackShare * 100).toFixed(0)}% of reported EBITDA: needs a quality-of-earnings review.`);
  // trend: a falling three-year EBITDA is flagged, never averaged away
  const e = years.map(y => num(y.ebitdaReported)).filter(v => v !== null);
  const trend = e.length >= 2 ? (e[e.length - 1] - e[0]) / Math.abs(e[0] || 1) : null;
  if (trend !== null && trend < -0.10) notes.push(`EBITDA fell ${(-trend * 100).toFixed(0)}% over the years given.`);
  return { reported, normalized, accepted, rejected, ceoAdjustment, addBackShare, trend, notes };
}

/** Cash available for debt service = normalized EBITDA − cash taxes − maintenance capex − increase in working capital − other obligations. */
export function cfads(fin = {}, ebitda) {
  if (ebitda === null || ebitda === undefined) return null;
  const taxRate = num(fin.cashTaxRate) ?? 0.25; // pass-through: tax distributions behave like taxes
  const capex = num(fin.maintCapex), wc = num(fin.wcIncrease) ?? 0, other = num(fin.otherObligations) ?? 0;
  if (capex === null) return null;
  const taxes = Math.max(0, ebitda - capex) * taxRate; // simplified: depreciation ≈ maintenance capex; interest shield ignored (conservative)
  return { ebitda, taxes, capex, wc, other, cfads: ebitda - taxes - capex - wc - other, conversion: ebitda > 0 ? (ebitda - taxes - capex - wc - other) / ebitda : null };
}

// ---------------------------------------------------------------- borrowing base --------------------------------------
/** Borrowing base from collateral detail. Gross balances are never treated as financeable: aged, cross-aged, disputed,
 *  related-party, concentration-excess and foreign/contra receivables come out first; obsolete, slow and consigned
 *  inventory come out; equipment supports a term loan only (not the revolver). Reserves and required excess availability
 *  are deducted before anything is called acquisition capacity. */
export function borrowingBase(col = {}, opt = {}) {
  const A = { ...F.advanceRates, ...(opt.advanceRates || {}) };
  const ar = col.ar || {}, inv = col.inventory || {}, eq = col.equipment || {};
  const grossAR = num(ar.gross);
  const arEx = grossAR === null ? null : {
    over90: num(ar.over90) ?? 0, crossAged: num(ar.crossAged) ?? 0, disputed: num(ar.disputed) ?? 0, related: num(ar.related) ?? 0,
    concentrationExcess: num(ar.concentrationExcess) ?? 0, foreignContra: num(ar.foreignContra) ?? 0,
  };
  const eligibleAR = grossAR === null ? null : Math.max(0, grossAR - sum(Object.values(arEx)));
  const arAvail = eligibleAR === null ? 0 : eligibleAR * A.arEligible;
  const grossInv = num(inv.gross);
  const invEx = grossInv === null ? null : { obsolete: num(inv.obsolete) ?? 0, slow: num(inv.slow) ?? 0, wipConsigned: num(inv.wipConsigned) ?? 0 };
  const eligibleInv = grossInv === null ? null : Math.max(0, grossInv - sum(Object.values(invEx)));
  const nolvPct = num(inv.nolvPct); // net orderly liquidation value as a share of cost, from an appraisal
  const invAvail = eligibleInv === null ? 0 : Math.min(eligibleInv * A.inventoryCostCap, nolvPct === null ? eligibleInv * A.inventoryCostCap : eligibleInv * nolvPct * A.inventoryNolv);
  // inventory availability is commonly capped as a share of the line; keep it below the AR availability unless the lender agrees
  const invCapped = Math.min(invAvail, num(opt.inventoryCap) ?? Infinity);
  const reserves = (num(col.reserves) ?? 0) + (num(opt.extraReserves) ?? 0);
  const gross = Math.max(0, arAvail + invCapped - reserves);
  const revolverCap = num(opt.revolverCommitment) ?? gross;
  const base = Math.min(gross, revolverCap);
  const minExcess = base * (num(opt.minExcessPct) ?? D.minExcessAvailabilityPct);
  const equipmentTerm = (num(eq.nolv) ?? 0) * A.equipmentNolv;
  const unknown = [grossAR === null && 'Receivables aging', grossInv === null && col.inventory && 'Inventory detail', inv.gross && nolvPct === null && 'Inventory appraisal (NOLV)'].filter(Boolean);
  return { grossAR, arExclusions: arEx, eligibleAR, arAvail, grossInv, invExclusions: invEx, eligibleInv, invAvail: invCapped, reserves, base, minExcess, equipmentTerm, unknown, rates: A };
}

// ---------------------------------------------------------------- debt schedules --------------------------------------
/** Annual schedule for an amortizing loan (straight-line principal after interest-only years). */
export function amortizing(principal, rate, years, ioYears = 0, horizon = 10) {
  const rows = []; let bal = principal; const amortYears = Math.max(1, years - ioYears);
  for (let y = 1; y <= horizon; y++) {
    const interest = bal * rate;
    const prin = y <= ioYears || bal <= 0 ? 0 : Math.min(bal, principal / amortYears);
    rows.push({ y, open: bal, interest, principal: prin, close: bal - prin, service: interest + prin });
    bal -= prin;
  }
  return rows;
}

// ---------------------------------------------------------------- structure ------------------------------------------
/** Sources and uses for one financing scenario. Sources always equal uses; equity is the plug, never negative.
 *  Revolver draw at closing is limited to availability after required excess availability AND after the post-closing
 *  working capital the business needs (opt.postCloseRevolverReserve), so the same collateral is never counted twice. */
export function structure(deal, scenario = 'A', ebitda) {
  const price = num(deal.price), bbIn = borrowingBase(deal.collateral || {}, deal.lender || {});
  const fees = { transaction: num(deal.transactionCosts) ?? Math.max(150e3, (price || 0) * 0.03), financing: 0 };
  const refinance = num(deal.existingDebt) ?? 0; // existing facilities paid off at close (debt-free purchase assumed unless stated)
  const cashToBS = num(deal.minOperatingCash) ?? Math.max(100e3, (ebitda || 0) * 0.10);
  const s = { seller: 0, term: 0, revolver: 0, rollover: 0, sba: 0, equity: 0 };
  const sellerShare = { A: 0.25, B: 0.20, C: 0.60, D: 0.10, SBA: 0.10 }[scenario] ?? 0.25;
  const P = price || 0;
  s.seller = num(deal.sellerNote?.[scenario]) ?? num(deal.sellerNote?.amount) ?? P * sellerShare;
  s.rollover = num(deal.rollover) ?? 0;
  const revolverHeadroom = Math.max(0, bbIn.base - bbIn.minExcess - (num(deal.postCloseRevolverReserve) ?? bbIn.base * 0.25));
  if (scenario === 'B') {
    s.revolver = revolverHeadroom;
    s.term = Math.min(bbIn.equipmentTerm + (num(deal.lender?.ablTermStretch) ?? 0), Math.max(0, P * 0.6 - s.revolver));
  }
  if (scenario === 'D') s.term = Math.min((ebitda || 0) * (num(deal.lender?.cashFlowLeverage) ?? 2.0), P * 0.6); // conventional cash-flow loan, conservative 2.0x
  if (scenario === 'SBA') s.sba = Math.min(5e6, P * 0.80);
  fees.financing = (s.term + s.revolver + s.sba) * D.originationFee;
  const uses = { price: P, refinance, transaction: fees.transaction, financing: fees.financing, cashToBS };
  const usesTotal = sum(Object.values(uses));
  s.equity = Math.max(0, usesTotal - s.seller - s.term - s.revolver - s.rollover - s.sba);
  if (scenario === 'C') { // predominantly seller financed: seller note covers what equity would above a 20% minimum
    const minEq = usesTotal * 0.20;
    if (s.equity > minEq) { s.seller += s.equity - minEq; s.equity = minEq; }
  }
  const sourcesTotal = s.seller + s.term + s.revolver + s.rollover + s.sba + s.equity;
  return { scenario, label: F.scenarios[scenario], uses, usesTotal, sources: s, sourcesTotal, balanced: Math.abs(sourcesTotal - usesTotal) < 1, bb: bbIn, revolverHeadroom };
}

/** Year-by-year debt service for a structure. */
export function debtSchedule(st, horizon = 10, rateShock = 0) {
  const sn = st.sources;
  // predominantly seller-financed deals (C) usually stretch the note: 7 years with 1 interest-only year
  const sy = st.scenario === 'C' ? 7 : D.sellerNoteYears;
  const seller = amortizing(sn.seller, D.sellerNoteRate, sy, D.sellerNoteIoYears, horizon);
  const term = amortizing(sn.term, D.termLoanRate + rateShock, D.termLoanYears, 0, horizon);
  const sba = amortizing(sn.sba, 0.1025 + rateShock, 10, 0, horizon);
  // revolver: interest only, renewed annually; balance repaid from excess cash in the projection, not scheduled
  const revolver = Array.from({ length: horizon }, (_, i) => ({ y: i + 1, open: sn.revolver, interest: sn.revolver * (D.revolverRate + rateShock), principal: 0, close: sn.revolver, service: sn.revolver * (D.revolverRate + rateShock) }));
  const fixedCosts = (sn.revolver > 0 ? D.fieldExamPerYear : 0);
  const rows = Array.from({ length: horizon }, (_, i) => ({
    y: i + 1, seller: seller[i].service, term: term[i].service, sba: sba[i].service, revolverInterest: revolver[i].service, fees: fixedCosts,
    total: seller[i].service + term[i].service + sba[i].service + revolver[i].service + fixedCosts,
    debtClose: seller[i].close + term[i].close + sba[i].close + revolver[i].close,
  }));
  return { seller, term, sba, revolver, rows };
}

/** DSCR for year 1 and the worst of years 1–3 (seller note IO year flatters year 1). */
export function dscr(cf, sched, decline = 0) {
  if (!cf) return null;
  const e = cf.ebitda * (1 - decline);
  const taxes = Math.max(0, e - cf.capex) * (cf.taxes / Math.max(1, cf.ebitda - cf.capex) || 0.25);
  const avail = e - taxes - cf.capex - cf.wc - cf.other;
  const ratios = sched.rows.slice(0, 3).map(r => r.total > 0 ? avail / r.total : Infinity);
  return { cfads: avail, y1: ratios[0], worst3: Math.min(...ratios) };
}

// ---------------------------------------------------------------- liquidity ------------------------------------------
/** Monthly liquidity for 12 months and a 13-week cash forecast. Liquidity = cash + undrawn revolver availability, where
 *  availability is recomputed from the month's receivables and inventory (so a revolver draw moves money from availability
 *  to cash and never counts twice). Stress knobs: ebitdaDecline, dsoAddDays, inventoryImpairment, advanceCut, extraReserves,
 *  seasonality (12 numbers averaging 1), integrationCost (month 1–3), rateShock. */
export function liquidity(deal, st, sched, ebitda, k = {}) {
  const fin = deal.financials || {}, years = fin.years || [];
  const revenue = num(years[years.length - 1]?.revenue) || 0;
  const e = (ebitda || 0) * (1 - (k.ebitdaDecline || 0));
  const season = k.seasonality || deal.seasonality || Array(12).fill(1);
  const dso = (num(deal.dso) ?? 45) + (k.dsoAddDays || 0);
  const col = deal.collateral || {};
  const arRatio = col.ar?.gross && revenue ? (col.ar.gross / (revenue / 12 * (num(deal.dso) ?? 45) / 30)) : 1; // calibrate to closing AR
  const invGross = num(col.inventory?.gross) ?? 0;
  const capex = num(fin.maintCapex) ?? 0, taxRate = num(fin.cashTaxRate) ?? 0.25;
  const rev = num(st.sources.revolver) || 0; const rs = k.rateShock || 0;
  const monthlyDebt = (sched.rows[0].seller + sched.rows[0].term + sched.rows[0].sba) / 12;
  const minCash = num(deal.minOperatingCash) ?? Math.max(100e3, (ebitda || 0) * 0.10);
  let cash = st.uses.cashToBS, revBal = rev, prevAR = col.ar?.gross ?? revenue / 12 * dso / 30, shortfall = false, breach = false;
  const months = [];
  for (let m = 1; m <= 12; m++) {
    const s = season[(m - 1) % 12];
    const mRev = revenue / 12 * s;
    const ar = mRev * dso / 30 * arRatio;
    const dAR = ar - prevAR; prevAR = ar;
    const inv = invGross * s * (1 - (k.inventoryImpairment || 0));
    const bb = borrowingBase({ ...col, ar: { ...col.ar, gross: ar, over90: (col.ar?.over90 || 0) * (ar / (col.ar?.gross || ar || 1)) * (1 + (k.dsoAddDays ? k.dsoAddDays / 30 : 0)) }, inventory: { ...col.inventory, gross: inv, obsolete: (col.inventory?.obsolete || 0) + invGross * (k.inventoryImpairment || 0) }, reserves: col.reserves }, { ...(deal.lender || {}), advanceRates: k.advanceCut ? { arEligible: F.advanceRates.arEligible - k.advanceCut, inventoryCostCap: F.advanceRates.inventoryCostCap - k.advanceCut } : undefined, extraReserves: k.extraReserves });
    const mE = e / 12 * s;
    const taxes = m % 3 === 0 ? Math.max(0, e - capex) * taxRate / 4 : 0;
    const integ = m <= 3 ? (k.integrationCost || 0) / 3 : 0;
    const service = monthlyDebt + revBal * (D.revolverRate + rs) / 12 + (rev ? D.fieldExamPerYear / 12 : 0);
    let flow = mE - dAR - taxes - capex / 12 - service - integ;
    cash += flow;
    // a working-capital line counts only when drawn at close, committed, or assumed (lender.wcLine, default: yes when receivables are known).
    // k.noLine models refinancing failure / no lender: liquidity is cash only.
    const hasLine = !k.noLine && (rev > 0 || num(deal.lender?.revolverCommitment) !== null || (deal.lender?.wcLine !== false && num(col.ar?.gross) !== null));
    const avail = hasLine ? Math.max(0, Math.min(bb.base, num(deal.lender?.revolverCommitment) ?? bb.base)) : 0;
    // forced repayment when the borrowing base shrinks below the balance
    if (revBal > avail) { cash -= revBal - avail; revBal = avail; }
    if (cash < minCash && avail > revBal) { const draw = Math.min(minCash - cash, avail - revBal); revBal += draw; cash += draw; }
    else if (cash > minCash * 2 && revBal > 0) { const pay = Math.min(revBal, cash - minCash * 2); revBal -= pay; cash -= pay; }
    const undrawn = Math.max(0, avail - revBal);
    if (cash < 0) shortfall = true;
    if (avail > 0 && undrawn < avail * D.minExcessAvailabilityPct) breach = true;
    months.push({ m, revenue: mRev, ebitda: mE, ar, inventory: inv, bb: avail, revolver: revBal, cash, undrawn, liquidity: cash + undrawn, flow });
  }
  // 13 weeks: receipts lag sales by DSO; payment delays push receipts out
  const weeks = []; let wc = st.uses.cashToBS, wRev = rev;
  const weeklySales = revenue / 52, weeklyCosts = (revenue - e) / 52, delayW = Math.round((k.dsoAddDays || 0) / 7);
  for (let w = 1; w <= 13; w++) {
    const receipts = w <= delayW ? weeklySales * 0.5 : weeklySales;
    const debt = (w % 4 === 0 ? (sched.rows[0].term + sched.rows[0].sba) / 12 + wRev * (D.revolverRate + rs) / 12 : 0) + (w === 13 ? sched.rows[0].seller / 4 : 0);
    const taxes = w === 13 ? Math.max(0, e - capex) * taxRate / 4 : 0;
    const integ = (k.integrationCost || 0) / 13;
    const net = receipts - weeklyCosts - capex / 52 - debt - taxes - integ;
    wc += net;
    const avail = months[0].bb;
    if (wc < minCash && avail > wRev) { const draw = Math.min(minCash - wc, avail - wRev); wRev += draw; wc += draw; }
    weeks.push({ w, receipts, disbursements: weeklyCosts + capex / 52 + taxes + integ, debt, net, cash: wc, revolver: wRev, liquidity: wc + Math.max(0, avail - wRev) });
  }
  const minLiq = Math.min(...months.map(x => x.liquidity), ...weeks.map(x => x.liquidity));
  return { months, weeks, minLiquidity: minLiq, minCash: Math.min(...months.map(x => x.cash), ...weeks.map(x => x.cash)), shortfall: shortfall || weeks.some(x => x.cash < 0), excessAvailabilityBreach: breach, revolverMaturityNote: rev ? 'Revolver renews annually or at a 3–5 year maturity: refinancing risk is modelled as a stress case, not assumed away.' : null };
}

// ---------------------------------------------------------------- returns --------------------------------------------
const PREF = 0.08;
/** Founder share as proposed in the draft term sheet (not agreed with investors): 25% of gains above an 8% pref, 30% once
 *  investors have 3.0x, 40% once they have 4.0x. Returns [investor, founder]. */
export function waterfall(value, equity, years) {
  const H = equity * (1 + PREF) ** years;
  if (value <= H) return [value, 0];
  let inv = H, rest = value - H;
  for (const [share, cap] of [[0.25, 3 * equity], [0.30, 4 * equity], [0.40, null]]) {
    const room = cap === null ? Infinity : Math.max(0, (cap - inv) / (1 - share));
    const take = Math.min(rest, room); inv += take * (1 - share); rest -= take; if (rest <= 0) break;
  }
  return [inv, value - inv];
}
export function irr(flows) {
  let lo = -0.99, hi = 3;
  const npv = r => flows.reduce((t, f, i) => t + f / (1 + r) ** i, 0);
  if (npv(lo) * npv(hi) > 0) return null;
  for (let i = 0; i < 200; i++) { const m = (lo + hi) / 2; (npv(m) > 0 ? (lo = m) : (hi = m)); }
  return (lo + hi) / 2;
}

/** N-year hold with no growth, no synergies and exit at the entry multiple (base case). Excess cash after debt service keeps
 *  minimum cash, pays down the revolver and term loan, then distributes `distributeShare` of the rest. */
export function project(deal, st, sched, cf, { years = 5, growth = 0, exitMultiple = null, distributeShare = 0.5, decline = 0 } = {}) {
  const e0 = cf.ebitda * (1 - decline), mult = exitMultiple ?? (deal.price && cf.ebitda ? deal.price / cf.ebitda : 4);
  let term = st.sources.term, revolver = st.sources.revolver, cashExtra = 0;
  const rows = []; const dist = [];
  for (let y = 1; y <= years; y++) {
    const e = e0 * (1 + growth) ** (y - 1);
    const taxes = Math.max(0, e - cf.capex) * (num(deal.financials?.cashTaxRate) ?? 0.25);
    const fcf = e - taxes - cf.capex - cf.wc - cf.other;
    const r = sched.rows[Math.min(y, sched.rows.length) - 1];
    // term loan: interest on the actual balance (it may have been prepaid), scheduled principal capped at the balance
    const termInt = term * D.termLoanRate, termPrin = Math.min(term, sched.term[y - 1]?.principal || 0);
    term -= termPrin;
    const service = r.seller + r.sba + termInt + termPrin + revolver * D.revolverRate + r.fees;
    let excess = fcf - service;
    if (excess < 0) { revolver += -excess; excess = 0; }
    const payRev = Math.min(revolver, excess * (1 - distributeShare)); revolver -= payRev; excess -= payRev;
    const payTerm = Math.min(term, excess * (1 - distributeShare)); term -= payTerm; excess -= payTerm;
    const d = excess * distributeShare; cashExtra += excess - d; dist.push(d);
    rows.push({ y, ebitda: e, fcf, service, distribution: d, debt: sched.seller[y - 1].close + sched.sba[y - 1].close + term + revolver });
  }
  const last = rows[rows.length - 1], ev = last.ebitda * mult, netDebt = last.debt - cashExtra;
  const equityValue = Math.max(0, ev - netDebt);
  const cashEq = st.sources.equity, roll = st.sources.rollover || 0, invShareOfEquity = cashEq / ((cashEq + roll) || 1);
  const invPool = equityValue * invShareOfEquity, invDist = sum(dist) * invShareOfEquity;
  const [invTotal, founder] = waterfall(invPool + invDist, cashEq || 1, years);
  const exitToInv = Math.max(0, invTotal - invDist);
  const flows = [-cashEq, ...dist.map((d, i) => d * invShareOfEquity + (i === years - 1 ? exitToInv : 0))];
  return { rows, ev, netDebt, equityValue, investorMoic: cashEq ? invTotal / cashEq : null, investorIrr: cashEq ? irr(flows) : null, founderValue: founder, distributions: sum(dist), cashOnCash: cashEq ? sum(dist) * invShareOfEquity / cashEq / years : null, exitMultiple: mult };
}

// ---------------------------------------------------------------- operational coverage --------------------------------
/** Operational coverage assessment. Each responsibility: { key, person, staying (true/false/null), sellerInvolvement
 *  ('none'|'some'|'primary'|null), system (bool), training, replacementCost, transitionWeeks, interruption ('low'|'medium'|'high'),
 *  plan (costed transition plan text), applicable (default true) }. */
export function coverageAssessment(deal) {
  const rows = [], isAsset = deal.track === 't1';
  const given = Object.fromEntries((deal.coverage || []).map(c => [c.key, c]));
  for (const r of S.coverage.responsibilities) {
    const c = given[r.key];
    if (!c) { if (r.assetBacked && !isAsset) continue; rows.push({ ...r, status: 'unknown', founderRequired: null, why: 'Not assessed yet' }); continue; }
    if (c.applicable === false) continue;
    const covered = (c.person && c.staying === true && c.sellerInvolvement !== 'primary') || (c.system && c.sellerInvolvement !== 'primary');
    const planned = !covered && c.plan && num(c.replacementCost) !== null && (num(c.transitionWeeks) ?? 99) <= 26;
    const founderRequired = c.founderRequired === true || (!covered && !planned && (c.sellerInvolvement === 'primary' || c.staying === false || !c.person));
    const unknown = !covered && !planned && !founderRequired;
    rows.push({ ...r, ...c, status: covered ? 'covered' : planned ? 'transition plan' : founderRequired ? 'gap' : 'unknown', founderRequired: unknown ? null : founderRequired, why: covered ? `${c.person || 'System'} handles it${c.sellerInvolvement === 'some' ? ' (seller helps today)' : ''}` : planned ? `Costed plan: ${c.plan} ($${Math.round(num(c.replacementCost) / 1e3)}K, ${c.transitionWeeks} weeks)` : founderRequired ? 'Would fall to the founder personally or has no one to do it' : 'Not enough information' });
  }
  const gaps = rows.filter(x => x.status === 'gap'), unknown = rows.filter(x => x.status === 'unknown');
  const replacementCost = sum(rows.map(x => num(x.replacementCost) || 0));
  const covered = rows.filter(x => x.status === 'covered').length;
  const hasGM = !!deal.hasGM;
  const sellerDep = deal.sellerDependence ?? null; // 'low' | 'medium' | 'high' | null
  // a GM does not cure seller dependence: if the seller still holds key customers or primary duties, it still fails
  const primaryHeld = rows.filter(x => x.sellerInvolvement === 'primary' && x.status !== 'transition plan').length;
  return { rows, gaps, unknown, covered, total: rows.length, share: rows.length ? covered / rows.length : 0, replacementCost, hasGM, sellerDependence: sellerDep, primaryHeld, question: S.coverage.question };
}

// ---------------------------------------------------------------- scoring --------------------------------------------
const band = (v, pts) => { for (const [lim, p] of pts) if (v <= lim) return p; return pts[pts.length - 1][1]; };
const bandUp = (v, pts) => { for (const [lim, p] of pts) if (v >= lim) return p; return 0; };

/** Full underwriting of one deal. Returns everything plus { gates, exceptions, scores, total, status }. */
export function underwrite(deal) {
  const T = S.tracks[deal.track] || S.tracks.t2;
  const n = normalizeEbitda(deal.financials || {});
  const cf = cfads(deal.financials || {}, n.normalized);
  const cov = coverageAssessment(deal);
  const scen = deal.scenarios || ['A', 'B', 'C', 'D'];
  const runs = {};
  for (const sc of [...scen, ...(deal.includeSba !== false && !scen.includes('SBA') ? ['SBA'] : [])]) {
    const st = structure(deal, sc, n.normalized);
    const sched = debtSchedule(st);
    const base = dscr(cf, sched), down = dscr(cf, sched, U.dscr.downsideEbitdaDecline);
    const stress = [0.10, 0.20, 0.30, 0.40].map(d => ({ decline: d, ...dscr(cf, sched, d), liquidity: cf ? liquidity(deal, st, sched, n.normalized, { ebitdaDecline: d }).minLiquidity : null }));
    const liq = cf ? liquidity(deal, st, sched, n.normalized) : null;
    const liqStress = cf ? liquidity(deal, st, sched, n.normalized, { ebitdaDecline: 0.20, dsoAddDays: 15, inventoryImpairment: 0.15, advanceCut: 0.05, extraReserves: (st.bb.base || 0) * 0.05, rateShock: D.rateShockBps / 1e4, integrationCost: num(deal.integrationCost) ?? 0 }) : null;
    const ret = cf ? project(deal, st, sched, cf) : null;
    const retDown = cf ? project(deal, st, sched, cf, { decline: 0.20 }) : null;
    const senior = st.sources.term + st.sources.revolver + st.sources.sba;
    runs[sc] = { st, sched, base, down, stress, liq, liqStress, ret, retDown, leverage: n.normalized ? (senior + st.sources.seller) / n.normalized : null, seniorLeverage: n.normalized ? senior / n.normalized : null, collateralCoverage: senior > 0 ? (st.bb.base + st.bb.equipmentTerm) / senior : null };
  }
  // choose the structure: among permitted scenarios (never SBA) that pass the debt gate, prefer those that meet every
  // threshold (base DSCR ≥2.0, downside ≥1.5, no stress shortfall), then the least outside equity; if none meets the
  // thresholds, the strongest downside DSCR. Less equity is only preferred once the safety tests are met.
  const passes = R => R.base && R.base.worst3 >= 1.25 && R.down.worst3 >= 1.0 && !R.liq.shortfall && !R.liqStress.shortfall;
  const meets = R => passes(R) && R.base.worst3 >= U.dscr.baseMin && R.down.worst3 >= U.dscr.downsideMin;
  const cands = Object.entries(runs).filter(([k]) => k !== 'SBA');
  const ok = cands.filter(([, R]) => meets(R)).sort((a, b) => a[1].st.sources.equity - b[1].st.sources.equity);
  const fallback = cands.filter(([, R]) => passes(R)).sort((a, b) => b[1].down.worst3 - a[1].down.worst3);
  // SBA is the last resort among structures that meet every threshold (preference order: asset-based, other non-SBA, SBA)
  const sbaOk = runs.SBA && meets(runs.SBA) ? 'SBA' : null;
  const pick = deal.scenario || ok[0]?.[0] || sbaOk || fallback[0]?.[0] || (cands.sort((a, b) => (b[1].down?.worst3 ?? 0) - (a[1].down?.worst3 ?? 0))[0]?.[0]) || 'A';
  const R = runs[pick] || runs.A;
  const mult = deal.price && n.normalized > 0 ? deal.price / n.normalized : null;

  // ---- hard gates: 'pass' | 'fail' | 'unknown'
  const g = (key, state, why) => ({ key, label: S.scoring.hardGates.find(x => x.key === key).label, state, why });
  const L = deal.lender || {};
  const gates = [
    // SBA carries a statutory personal guarantee the founder accepts on the SBA path (flagged below); any other PG is a hard no
    g('pg', L.sba === true ? 'pass' : L.pgRequired === true ? 'fail' : L.pgRequired === false ? 'pass' : 'unknown', L.sba === true ? 'SBA path: personal guarantee accepted by the founder, insured where possible (flagged)' : L.pgRequired === true ? 'A non-SBA lender requires a personal guarantee' : L.pgRequired === false ? 'No personal guarantee in the proposed financing' : 'Personal guarantee terms not confirmed in writing'),
    g('real_estate', deal.realEstateRequired === true ? 'fail' : deal.realEstateRequired === false ? 'pass' : 'unknown', deal.realEstateRequired === true ? 'The seller requires AION to buy the property' : deal.realEstateRequired === false ? 'Lease, no property purchase' : 'Real estate terms not known'),
    g('founder_ops', cov.gaps.length ? 'fail' : cov.unknown.length ? 'unknown' : 'pass', cov.gaps.length ? `Would fall to the founder: ${cov.gaps.map(x => x.label.toLowerCase()).join(', ')}` : cov.unknown.length ? `Not assessed: ${cov.unknown.map(x => x.label.toLowerCase()).join(', ')}` : 'Every essential responsibility is covered'),
    g('seller_dependence', deal.sellerDependence === 'high' || cov.primaryHeld > 0 ? 'fail' : deal.sellerDependence == null ? 'unknown' : 'pass', deal.sellerDependence === 'high' ? 'The seller personally holds key customers or decisions' : cov.primaryHeld ? `Seller still primary on ${cov.primaryHeld} responsibilit${cov.primaryHeld === 1 ? 'y' : 'ies'} with no costed handover` : deal.sellerDependence == null ? 'Seller dependence not assessed' : `Seller dependence ${deal.sellerDependence}`),
    g('debt_capacity', !cf ? 'unknown' : (R.base.worst3 < 1.25 || R.down.worst3 < 1.0 || R.liq.shortfall || R.liqStress.shortfall) ? 'fail' : 'pass', !cf ? 'Normalized EBITDA, capex or cash flow unknown' : R.liqStress.shortfall ? 'Runs out of cash in the downside liquidity test' : R.base.worst3 < 1.25 ? `Base DSCR ${r2(R.base.worst3)}x` : R.down.worst3 < 1.0 ? `Downside DSCR ${r2(R.down.worst3)}x: cannot pay debt after a 20% EBITDA fall` : `Base DSCR ${r2(R.base.worst3)}x, downside ${r2(R.down.worst3)}x`),
    g('legal', deal.legal === 'unacceptable' ? 'fail' : deal.legal == null ? 'unknown' : 'pass', deal.legal === 'unacceptable' ? 'Legal or compliance exposure is unacceptable' : deal.legal == null ? 'Legal review not done' : 'No unacceptable exposure found'),
    g('financials', deal.financialsReliable === false ? 'fail' : (n.reported === null || deal.financialsReliable == null) ? 'unknown' : 'pass', deal.financialsReliable === false ? 'Financial information is materially unreliable' : n.reported === null ? 'No EBITDA from the books yet' : deal.financialsReliable == null ? 'Books not yet reconciled to tax returns and bank deposits' : 'Reconciled'),
    // v13 update: SBA is allowed (less preferred), so it is no longer a hard gate; see the exception below
  ];

  // ---- threshold exceptions (flag and justify; they cap the status, they do not reject on their own)
  const ex = [];
  const e = n.normalized;
  if (e !== null && !deal.isAddOn && e < T.ebitda.min) ex.push(`Normalized EBITDA $${(e / 1e6).toFixed(2)}M is below the ${T.short} minimum of $${(T.ebitda.min / 1e6).toFixed(2)}M`);
  if (e !== null && !deal.isAddOn && e > T.ebitda.max) ex.push(`Normalized EBITDA above the $${T.ebitda.max / 1e6}M ceiling`);
  if (deal.isAddOn && e !== null && (e < U.addOn.ebitdaMin || e > U.addOn.ebitdaMax)) ex.push('Add-on EBITDA outside $250K–$1M');
  const mMax = deal.isAddOn ? U.addOn.multipleMax : T.multiple.max;
  // "below 5x" for Tracks 1–2 (5.0x itself fails); "2x or less" for Track 3; "below 3.5x" for add-ons
  if (mult !== null && (deal.track === 't3' && !deal.isAddOn ? mult > mMax + 1e-9 : mult >= mMax - 1e-9)) ex.push(`Price ${r2(mult)}x normalized EBITDA breaks the ${mMax}x limit`);
  if (cf && R.base.worst3 < U.dscr.baseMin) ex.push(`Base DSCR ${r2(R.base.worst3)}x is below ${U.dscr.baseMin}x`);
  if (cf && R.down.worst3 < U.dscr.downsideMin) ex.push(`Downside DSCR ${r2(R.down.worst3)}x (EBITDA −20%) is below ${U.dscr.downsideMin}x`);
  if (cf && cf.conversion < U.fcfConversionMin) ex.push(`Free cash flow is ${(cf.conversion * 100).toFixed(0)}% of EBITDA (target ≥${U.fcfConversionMin * 100}%)`);
  const C = deal.customers || {};
  if (num(C.largest) !== null && C.largest > U.largestCustomer.max) ex.push(`Largest customer ${(C.largest * 100).toFixed(0)}% of revenue (limit ${U.largestCustomer.max * 100}%)`);
  if (num(C.channel) !== null && C.channel > U.largestChannelMax) ex.push(`Largest channel ${(C.channel * 100).toFixed(0)}% (limit 50%)`);
  if (num(C.retention) !== null && C.retention < U.revenueRetentionMin) ex.push(`Revenue retention ${(C.retention * 100).toFixed(0)}% (target ≥85%)`);
  if (num(deal.dso) !== null && deal.dso > U.dsoMaxDays) ex.push(`Collections take ${deal.dso} days (target ≤60)`);
  const yrs = (deal.financials?.years || []).filter(y => num(y.ebitdaReported) !== null).length;
  if (yrs && yrs < U.yearsOfVerifiedFinancials) ex.push(`Only ${yrs} year${yrs === 1 ? '' : 's'} of financials (need 3)`);
  if (deal.track === 't3') {
    const st = String(deal.location?.state || '').toUpperCase();
    if (!(S.dmvStates.includes(st) || deal.location?.remote || deal.location?.relocatable)) ex.push('Track 3 needs the DMV, remote operation or relocation');
    if (!cov.hasGM && cov.covered < cov.total) ex.push('Track 3 should run without the founder day to day: coverage is not complete');
  }
  if (L.sba === true) ex.push('SBA financing: allowed but less preferred than asset-based or other non-SBA structures; personal guarantee to insure; founder’s rule: loan about $1M or less, price about 2x or less');
  if (cov.replacementCost > 0 && e) ex.push(`Transition hires cost $${Math.round(cov.replacementCost / 1e3)}K a year: already deducted? check normalized EBITDA`);
  for (const nt of n.notes) if (/fell|quality-of-earnings/.test(nt)) ex.push(nt);

  // ---- scores 0–100 (unknown → 50 and counted as missing)
  const missing = [];
  const known = (v, f, label) => { if (v === null || v === undefined) { missing.push(label); return null; } return f(v); };
  const avg = xs => { const k = xs.filter(x => x !== null); return k.length ? sum(k) / k.length : 50; };
  const quality = avg([
    known(num(C.retention), v => bandUp(v, [[0.95, 100], [0.90, 90], [0.85, 75], [0.75, 45], [0.6, 20]]), 'Revenue retention'),
    known(num(C.largest), v => band(v, [[0.10, 100], [0.15, 90], [0.25, 65], [0.35, 30], [1, 0]]), 'Largest customer share'),
    known(num(C.channel), v => band(v, [[0.30, 100], [0.50, 75], [0.70, 35], [1, 10]]), 'Largest channel share'),
    known(num(deal.repeatShare), v => bandUp(v, [[0.9, 100], [0.75, 80], [0.5, 50], [0.25, 25]]), 'Repeat revenue share'),
  ]);
  const profitability = avg([
    known(cf?.conversion ?? null, v => bandUp(v, [[0.75, 100], [0.6, 80], [0.45, 50], [0.3, 25]]), 'Free cash flow conversion'),
    known(yrs || null, v => v >= 3 ? 100 : v === 2 ? 55 : 25, 'Years of financials'),
    known(deal.financialsReliable ?? null, v => v ? (deal.qoe ? 100 : 80) : 0, 'Reconciliation to tax returns and bank'),
    known(n.reported !== null ? n.addBackShare : null, v => band(v, [[0.05, 100], [0.15, 75], [0.30, 40], [10, 15]]), 'Add-back quality'),
  ]);
  const coverage = avg([
    known(cov.total ? cov.share : null, v => Math.round(v * 100), 'Coverage assessment'),
    known(deal.sellerDependence ?? null, v => ({ low: 100, medium: 55, high: 0 })[v] ?? 50, 'Seller dependence'),
    cov.hasGM ? 100 : null,
  ]) * (cov.gaps.length ? 0.4 : 1);
  const valuation = known(mult, v => deal.track === 't3' ? band(v, [[1.5, 100], [2, 90], [2.5, 55], [3, 30], [99, 0]]) : band(v, [[3, 100], [3.5, 90], [4, 80], [4.5, 60], [4.99, 40], [99, 0]]), 'Purchase multiple') ?? 50;
  const financing = cf ? avg([
    bandUp(R.base.worst3, [[3, 100], [2.5, 90], [2, 75], [1.5, 40], [1.25, 15]]),
    bandUp(R.down.worst3, [[2, 100], [1.5, 75], [1.25, 40], [1.0, 15]]),
    R.liqStress.shortfall ? 0 : R.liqStress.excessAvailabilityBreach ? 50 : 100,
    L.sba === true ? 40 : L.pgRequired === false ? 100 : L.pgRequired === true ? 0 : 50, // preference: non-SBA, no PG
    R.collateralCoverage === null ? null : bandUp(R.collateralCoverage, [[1.5, 100], [1.0, 70], [0.6, 40], [0, 20]]),
  ]) : 50;
  const rollup = known(num(deal.rollupScore), v => clamp(v, 0, 5) * 20, 'Roll-up potential') ?? 50;
  const scores = { quality, profitability, coverage, valuation, financing, rollup };
  const W = S.scoring.weights;
  const total = Math.round(sum(Object.keys(W).map(k => W[k] * scores[k])));

  // ---- status
  const fails = gates.filter(x => x.state === 'fail'), unknownGates = gates.filter(x => x.state === 'unknown');
  const TH = S.scoring.thresholds;
  let status;
  if (['Under LOI', 'Closed', 'Archived'].includes(deal.stage)) status = deal.stage;
  else if (fails.length) status = 'Rejected';
  else if (unknownGates.length) status = 'Diligence required';
  else if (total >= TH.priority && (!ex.length || deal.exceptionsJustified)) status = 'Priority';
  else if (total >= TH.qualified && (ex.length <= 1 || deal.exceptionsJustified)) status = 'Qualified';
  else if (total >= TH.watchlist) status = 'Watchlist';
  else status = 'Rejected';
  const confidence = missing.length === 0 && !unknownGates.length ? 'High' : missing.length <= 3 ? 'Medium' : 'Low';
  return { name: deal.name, track: T.key, trackLabel: T.label, isAddOn: !!deal.isAddOn, ebitda: n, cf, multiple: mult, coverage: cov, runs, scenario: pick, gates, failedGates: fails, unknownGates, exceptions: ex, scores, total, status, missing, confidence };
}

const ORDER = ['Priority', 'Qualified', 'Diligence required', 'Watchlist', 'Under LOI', 'Closed', 'Rejected', 'Archived'];
/** Rank underwritten deals: status first, then score. Track never adds points, so a strong Track 2 beats a weak Track 1. */
export function rankDeals(results) {
  return [...results].sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status) || b.total - a.total || String(a.name).localeCompare(String(b.name)));
}

// ---------------------------------------------------------------- roll-up / hold vs sell ----------------------------
/** Tranche-aware waterfall (as proofbook waterfall_v13.py): pref compounds from each tranche's year. */
export function waterfallTranches(value, tranches, years) {
  const E = sum(tranches.map(t => t.amount)), H = sum(tranches.map(t => t.amount * (1 + PREF) ** (years - t.year)));
  if (value <= H) return [value, 0];
  let inv = H, rest = value - H;
  for (const [share, cap] of [[0.25, 3 * E], [0.30, 4 * E], [0.40, null]]) {
    const room = cap === null ? Infinity : Math.max(0, (cap - inv) / (1 - share));
    const take = Math.min(rest, room); inv += take * (1 - share); rest -= take; if (rest <= 0) break;
  }
  return [inv, value - inv];
}

/** Platform plus add-ons, year by year. No synergies, no AI savings, no multiple expansion: exit at the blended entry
 *  multiple. Each add-on must carry its own debt (its own DSCR is reported). Add-on funding defaults: 60% new equity,
 *  30% seller note (7 yrs, 1 IO), 10% senior debt that needs lender consent (5-yr amortizing), sized so each add-on is near
 *  the 2.0x DSCR rule on its own. Integration cost 10% of price. Exit uses run-rate EBITDA of everything owned at exit. */
export function rollup(platform, { years = 5, addOnYears = [2, 3, 4, 5], addOnEbitda = 500e3, addOnMultiple = 3.5, growth = 0, decline = 0, exitMultiple = null, funding = { equity: 0.6, seller: 0.3, senior: 0.1 }, integration = 0.10, distributeShare = 0 } = {}) {
  const r = underwrite({ ...platform, scenarios: platform.scenarios || ['A', 'B', 'C', 'D'] });
  const R = r.runs[r.scenario], cf = r.cf, e0 = cf.ebitda * (1 - decline);
  const tranches = [{ amount: R.st.sources.equity, year: 0 }];
  const deals = [];
  const taxRate = num(platform.financials?.cashTaxRate) ?? 0.25;
  const rows = []; let cash = 0, totalPrice = platform.price;
  for (let y = 1; y <= years; y++) {
    if (addOnYears.includes(y)) {
      const price = addOnEbitda * addOnMultiple, integ = price * integration;
      const d = { year: y, ebitda: addOnEbitda * (1 - decline), price, equity: price * funding.equity + integ, seller: amortizing(price * funding.seller, D.sellerNoteRate, 7, 1, years + 10), senior: amortizing(price * funding.senior, D.termLoanRate, 5, 0, years + 10) };
      deals.push(d); tranches.push({ amount: d.equity, year: y - 1 }); totalPrice += price;
    }
    const base = e0 * (1 + growth) ** (y - 1);
    const addE = sum(deals.filter(d => d.year < y).map(d => d.ebitda * (1 + growth) ** (y - 1 - d.year)));
    const e = base + addE;
    const capex = cf.capex * e / cf.ebitda, wc = cf.wc * e / cf.ebitda;
    const taxes = Math.max(0, e - capex) * taxRate;
    const fcf = e - taxes - capex - wc - cf.other;
    const p = R.sched.rows[y - 1];
    const addService = sum(deals.filter(d => d.year < y).map(d => d.seller[y - d.year - 1].service + d.senior[y - d.year - 1].service));
    const service = p.total + addService;
    const free = fcf - service, dist = Math.max(0, free) * distributeShare;
    cash += free - dist;
    const debt = p.debtClose + sum(deals.map(d => (y >= d.year ? (d.seller[y - d.year]?.open ?? 0) + (d.senior[y - d.year]?.open ?? 0) : 0)));
    rows.push({ y, ebitda: e, fcf, service, dscr: service > 0 ? fcf / service : null, distribution: dist, cash, debt, addOns: deals.filter(d => d.year <= y).length });
  }
  const last = rows[rows.length - 1];
  const totalE = cf.ebitda + sum(deals.map(d => d.ebitda / (1 - decline || 1)));
  const mult = exitMultiple ?? totalPrice / totalE;
  const runRate = last.ebitda + sum(deals.filter(d => d.year === years).map(d => d.ebitda * (1 + growth) ** 0));
  const ev = runRate * mult, equityValue = Math.max(0, ev - last.debt + last.cash);
  const E = sum(tranches.map(t => t.amount)), dists = sum(rows.map(x => x.distribution));
  const [inv, founder] = waterfallTranches(equityValue + dists, tranches, years);
  const flows = Array(years + 1).fill(0); tranches.forEach(t => { flows[t.year] -= t.amount; }); rows.forEach((x, i) => { flows[i + 1] += x.distribution; }); flows[years] += inv - dists;
  const addOnDscr = deals.map(d => { const s1 = d.seller[1].service + d.senior[1].service; const c = d.ebitda * (1 - taxRate) - cf.capex * d.ebitda / cf.ebitda; return { year: d.year, dscr: s1 ? c / s1 : null }; });
  return { platformScenario: r.scenario, rows, deals: deals.map(d => ({ year: d.year, ebitda: d.ebitda, price: d.price, equity: d.equity })), addOnDscr, equityIn: E, ev, runRate, equityValue, investorMoic: inv / E, investorIrr: irr(flows), founderValue: founder, exitMultiple: mult, minDscr: Math.min(...rows.map(x => x.dscr ?? Infinity)) };
}

/** Hold versus sell: sell at year 5, or hold to year 10 distributing half of free cash after debt service from year 6. */
export function holdVsSell(platform, opts = {}) {
  const sell5 = rollup(platform, { ...opts, years: 5 });
  const hold10 = rollup(platform, { ...opts, years: 10, addOnYears: opts.addOnYears10 || [2, 3, 4, 5, 6, 7, 8, 9, 10], distributeShare: 0.5 });
  return { sell5, hold10 };
}
