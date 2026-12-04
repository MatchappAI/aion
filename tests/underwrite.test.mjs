// Strategy v13 underwriting: the nine required cases from the 2026-12-03 brief, plus reconciliation checks.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { underwrite, rankDeals, borrowingBase, structure, debtSchedule, amortizing, waterfall, normalizeEbitda, cfads, liquidity, coverageAssessment } from '../lib/underwrite.mjs';
import { STRATEGY } from '../lib/strategy.mjs';
import { t1Base, t2Excellent, t1Mediocre, t3Small, cover } from './fixtures/underwrite-cases.mjs';

const gate = (r, k) => r.gates.find(g => g.key === k).state;

test('case 1: no GM but fully covered operations is not rejected for lacking a GM', () => {
  const d = t1Base(); d.hasGM = false;
  const r = underwrite(d);
  assert.equal(gate(r, 'founder_ops'), 'pass');
  assert.equal(gate(r, 'seller_dependence'), 'pass');
  assert.ok(['Priority', 'Qualified'].includes(r.status), r.status);
  assert.equal(STRATEGY.coverage.gmRequired, false);
});

test('case 2: a GM does not cure heavy seller dependence', () => {
  const d = t1Base(); d.hasGM = true; d.sellerDependence = 'high';
  d.coverage = cover('t1', { relationships: { person: 'Seller', staying: false, sellerInvolvement: 'primary' }, purchasing: { person: 'Seller', staying: false, sellerInvolvement: 'primary' } });
  const r = underwrite(d);
  assert.equal(gate(r, 'seller_dependence'), 'fail');
  assert.equal(gate(r, 'founder_ops'), 'fail');
  assert.equal(r.status, 'Rejected');
});

test('case 3: asset-backed business with insufficient excess borrowing capacity gets no acquisition revolver', () => {
  const d = t1Base();
  d.collateral.ar = { gross: 3.4e6, over90: 2.2e6, disputed: 300e3, related: 200e3, concentrationExcess: 300e3 };
  d.collateral.inventory = { gross: 3.0e6, obsolete: 1.6e6, slow: 1.0e6, nolvPct: 0.3 };
  d.postCloseRevolverReserve = 600e3; // the seasonal working capital the business itself needs from the line
  const bb = borrowingBase(d.collateral);
  assert.ok(bb.eligibleAR < 0.15 * d.collateral.ar.gross, 'gross AR is not financeable collateral');
  const st = structure(d, 'B', 2.1e6);
  assert.equal(st.sources.revolver, 0, 'no revolver draw once excess availability and post-close needs are protected');
  const r = underwrite(d);
  assert.notEqual(r.scenario, 'B');
});

test('case 4: a lender that requires a personal guarantee is a hard rejection', () => {
  const d = t1Base(); d.lender.pgRequired = true;
  const r = underwrite(d);
  assert.equal(gate(r, 'pg'), 'fail');
  assert.equal(r.status, 'Rejected');
});

test('case 5: an excellent asset-light business outranks an inferior asset-backed one', () => {
  const ranked = rankDeals([underwrite(t1Mediocre()), underwrite(t2Excellent())]);
  assert.equal(ranked[0].track, 't2');
  // even with the mediocre deal's debt problem removed, the score alone still puts Track 2 first: track adds no points
  const m = t1Mediocre(); m.price = 3.9 * 2.1e6;
  const a = underwrite(m), b = underwrite(t2Excellent());
  assert.ok(b.total > a.total, `${b.total} vs ${a.total}`);
});

test('case 6: small business with attractive EBITDA but inadequate operational coverage is rejected', () => {
  const d = t3Small();
  d.coverage = cover('t3', { service_delivery: { person: null, staying: null, sellerInvolvement: 'primary' }, scheduling: { person: 'Seller', staying: false, sellerInvolvement: 'primary' } });
  const r = underwrite(d);
  assert.equal(gate(r, 'founder_ops'), 'fail');
  assert.equal(r.status, 'Rejected');
});

test('case 7: incomplete financial information gives Diligence required and invents nothing', () => {
  const d = t1Base();
  d.financials = { years: [{ revenue: 25e6, sde: 2.3e6 }] };
  delete d.financialsReliable; delete d.legal; d.lender = {};
  const r = underwrite(d);
  assert.equal(r.ebitda.normalized, null, 'SDE is never used as EBITDA');
  assert.match(r.ebitda.notes.join(' '), /SDE/);
  assert.equal(r.cf, null);
  assert.equal(r.status, 'Diligence required');
  assert.ok(r.unknownGates.length >= 3);
  assert.equal(r.confidence, 'Low');
});

test('case 8: a business that requires a real estate purchase is rejected', () => {
  const d = t2Excellent(); d.realEstateRequired = true;
  const r = underwrite(d);
  assert.equal(gate(r, 'real_estate'), 'fail');
  assert.equal(r.status, 'Rejected');
});

test('case 9: an acquisition that fails downside liquidity testing is rejected', () => {
  const d = t1Base();
  d.price = 4.9 * 2.1e6; d.scenario = 'D';
  d.lender = { pgRequired: false, sba: false, wcLine: false, cashFlowLeverage: 3.0 };
  d.seasonality = [0.6, 0.6, 0.7, 0.9, 1.1, 1.3, 1.4, 1.4, 1.2, 1.0, 0.9, 0.9];
  const r = underwrite(d);
  assert.equal(r.scenario, 'D');
  assert.ok(r.runs.D.liqStress.shortfall || r.runs.D.down.worst3 < 1.0);
  assert.equal(gate(r, 'debt_capacity'), 'fail');
  assert.equal(r.status, 'Rejected');
});

test('SBA is allowed but less preferred: no gate, a flagged exception, chosen only when non-SBA structures fail', () => {
  const d = t1Base(); d.lender.sba = true; d.lender.pgRequired = true; // the SBA statutory guarantee
  const r = underwrite(d);
  assert.equal(r.gates.find(g => g.key === 'sba'), undefined);
  assert.equal(gate(r, 'pg'), 'pass');
  assert.ok(r.exceptions.some(x => /SBA financing: allowed but less preferred/.test(x)));
  assert.ok(r.scores.financing < underwrite(t1Base()).scores.financing);
  // a non-SBA lender asking for a PG is still a hard no
  const n = t1Base(); n.lender.pgRequired = true; assert.equal(underwrite(n).status, 'Rejected');
  // the SBA case is modelled by default, but a structure that meets every threshold without SBA wins
  const b = underwrite(t1Base()); assert.ok(b.runs.SBA); assert.notEqual(b.scenario, 'SBA');
  assert.deepEqual(STRATEGY.financing.preference.map(x => x.key), ['abl', 'non_sba', 'sba']);
});

test('sources equal uses in every scenario, equity is never negative', () => {
  for (const mk of [t1Base, t2Excellent, t1Mediocre, t3Small]) for (const sc of ['A', 'B', 'C', 'D', 'SBA']) {
    const d = mk(), st = structure(d, sc, normalizeEbitda(d.financials).normalized);
    assert.ok(st.balanced, `${d.name} ${sc}`);
    assert.ok(st.sources.equity >= 0);
    assert.ok(Math.abs(st.sourcesTotal - st.usesTotal) < 1);
  }
});

test('borrowing base arithmetic: exclusions, advance rates, lower-of-cost-or-NOLV, equipment kept off the revolver', () => {
  const bb = borrowingBase(t1Base().collateral);
  assert.equal(bb.eligibleAR, 3.4e6 - 200e3 - 50e3 - 100e3);
  assert.equal(Math.round(bb.arAvail), Math.round(3.05e6 * 0.85));
  assert.equal(bb.eligibleInv, 2.5e6);
  assert.equal(Math.round(bb.invAvail), Math.round(Math.min(2.5e6 * 0.5, 2.5e6 * 0.6 * 0.85)));
  assert.equal(Math.round(bb.base), Math.round(bb.arAvail + bb.invAvail));
  assert.equal(bb.equipmentTerm, 800e3 * 0.8);
  assert.equal(Math.round(bb.minExcess), Math.round(bb.base * 0.15));
});

test('debt schedules amortize to zero and interest-only years carry no principal', () => {
  const s = amortizing(1e6, 0.06, 5, 1, 6);
  assert.equal(s[0].principal, 0);
  assert.ok(Math.abs(s.reduce((t, r) => t + r.principal, 0) - 1e6) < 1e-6);
  assert.ok(Math.abs(s[5].close) < 1e-6);
  const st = structure(t1Base(), 'B', 2.1e6), sch = debtSchedule(st);
  for (const r of sch.rows) assert.ok(Math.abs(r.total - (r.seller + r.term + r.sba + r.revolverInterest + r.fees)) < 1e-6);
});

test('DSCR uses cash available for debt service, not EBITDA', () => {
  const d = t1Base(), n = normalizeEbitda(d.financials), c = cfads(d.financials, n.normalized);
  assert.ok(c.cfads < n.normalized);
  assert.equal(Math.round(c.cfads), Math.round(n.normalized - c.taxes - 150e3 - 50e3));
  const r = underwrite(d);
  const R = r.runs[r.scenario];
  assert.ok(Math.abs(R.base.cfads - c.cfads) < 1);
});

test('normalized EBITDA: undocumented add-backs rejected, CEO cost charged when the seller was unpaid', () => {
  const n = normalizeEbitda(t1Base().financials);
  assert.equal(n.normalized, 2.0e6 + 100e3);
  assert.equal(n.rejected.length, 1);
  const t3 = normalizeEbitda(t3Small().financials);
  assert.equal(t3.normalized, 600e3 - 150e3);
});

test('waterfall: investor plus founder equals value; founder gets nothing below the 8% preferred return', () => {
  for (const v of [1e6, 5e6, 12e6, 40e6]) { const [i, f] = waterfall(v, 4e6, 5); assert.ok(Math.abs(i + f - v) < 1e-6); }
  assert.deepEqual(waterfall(5e6, 4e6, 5), [5e6, 0]);
  const [inv] = waterfall(4e6 * 3.0 / 0.75 * 1.2, 4e6, 5); assert.ok(inv > 3 * 4e6);
});

test('liquidity never double counts: a revolver draw moves availability into cash one for one', () => {
  const d = t1Base(), st = structure(d, 'B', 2.1e6), sch = debtSchedule(st);
  const L = liquidity(d, st, sch, 2.1e6);
  for (const m of L.months) assert.ok(Math.abs(m.liquidity - (m.cash + Math.max(0, m.bb - m.revolver))) < 1e-6);
  const none = liquidity(d, structure(d, 'A', 2.1e6), debtSchedule(structure(d, 'A', 2.1e6)), 2.1e6, { noLine: true });
  for (const m of none.months) assert.equal(m.liquidity, m.cash);
});

test('coverage assessment lists every essential responsibility, warehouse items only for asset-backed deals', () => {
  const a = coverageAssessment(t1Base()), b = coverageAssessment(t2Excellent());
  assert.equal(a.total, STRATEGY.coverage.responsibilities.length);
  assert.equal(b.total, STRATEGY.coverage.responsibilities.filter(r => !r.assetBacked).length);
  const blank = coverageAssessment({ track: 't2' });
  assert.equal(blank.unknown.length, blank.total);
  const plan = coverageAssessment({ track: 't2', coverage: [{ key: 'billing', person: null, sellerInvolvement: 'primary', plan: 'Hire a controller', replacementCost: 95e3, transitionWeeks: 8 }] });
  assert.equal(plan.rows.find(r => r.key === 'billing').status, 'transition plan');
});

test('the exported JSON matches the canonical strategy module', () => {
  const json = JSON.parse(readFileSync(new URL('../config/aion-strategy.json', import.meta.url), 'utf8'));
  assert.deepEqual(json, JSON.parse(JSON.stringify(STRATEGY)));
});

test('track order, sourcing shares and thresholds match the 2026-12-03 brief', () => {
  const T = STRATEGY.tracks;
  assert.deepEqual([T.t1.n, T.t2.n, T.t3.n], [1, 2, 3]);
  assert.equal(T.t1.sourcingShare + T.t2.sourcingShare + T.t3.sourcingShare, 1);
  assert.equal(T.t1.ebitda.min, 750e3); assert.equal(T.t3.ebitda.min, 300e3); assert.equal(T.t3.multiple.max, 2);
  assert.ok(STRATEGY.financing.permitted.some(x => /Asset-based/.test(x)));
  assert.ok(STRATEGY.financing.sba.allowed && !STRATEGY.financing.sba.preferred);
  assert.ok(STRATEGY.financing.coreProhibited.includes('Required real estate purchases'));
  const w = STRATEGY.scoring.weights; assert.ok(Math.abs(Object.values(w).reduce((a, b) => a + b, 0) - 1) < 1e-9);
});

test('roll-up: equity tranches reconcile, add-ons carry their own debt, no multiple expansion', async () => {
  const { rollup, holdVsSell } = await import('../lib/underwrite.mjs');
  const r = rollup(t1Base());
  assert.equal(r.deals.length, 4);
  assert.ok(Math.abs(r.equityIn - (underwrite(t1Base()).runs[r.platformScenario].st.sources.equity + r.deals.reduce((t, d) => t + d.equity, 0))) < 1);
  for (const a of r.addOnDscr) assert.ok(a.dscr >= 1.95, `add-on DSCR ${a.dscr}`);
  assert.ok(Math.abs(r.exitMultiple - (8.4e6 + 4 * 1.75e6) / (2.1e6 + 4 * 0.5e6)) < 1e-9, 'exit at the blended entry multiple');
  const down = rollup(t1Base(), { decline: 0.2 });
  assert.ok(down.investorMoic < r.investorMoic);
  const hv = holdVsSell(t1Base());
  assert.equal(hv.sell5.rows.length, 5); assert.equal(hv.hold10.rows.length, 10);
});

test('refinancing failure: with no working-capital line, a 15-day payment delay sinks the illustrative distributor', () => {
  const d = t1Base(), st = structure(d, 'A', 2.1e6), sc = debtSchedule(st);
  assert.equal(liquidity(d, st, sc, 2.1e6, { noLine: true, dsoAddDays: 15 }).shortfall, true);
  assert.equal(liquidity(d, st, sc, 2.1e6, { dsoAddDays: 15, ebitdaDecline: 0.2 }).shortfall, false);
});

test('Track 1 classifier: common distributor wordings (Dec 4 search results)', async () => {
  const { segmentOf } = await import('../lib/thesis.mjs');
  const cases = [
    ['Jan/san (janitorial and sanitation) distribution', 'family-owned distributor with a warehouse and delivery logistics', 'consumables_dist'],
    ['Janitorial and paper supply', '', 'consumables_dist'],
    ['Chemicals and janitor supplies', '', 'consumables_dist'],
    ['Fluid power, industrial automation and process control distribution, with parts, service and repair', '', 'industrial_dist'],
    ['Bearings, mechanical power transmission and motion control distribution (MRO / industrial components)', '', 'industrial_dist'],
    ['Wholesale packaging materials, industrial paper and packaging equipment distribution', '', 'packaging_dist'],
  ];
  for (const [i, s, want] of cases) assert.equal(segmentOf(i, s), want, i);
  assert.equal(segmentOf('Supply chain consulting for distributors', ''), 'supply_chain');
  assert.notEqual(segmentOf('Packaging consulting and design agency', ''), 'packaging_dist');
});
