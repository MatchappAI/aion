// Buy box v10 (2026-11-30): product-economy B2B services first (tier 1, 3 points), outsourced HR, finance, compliance,
// safety, IT and specialized contract staffing second (tier 2, 2 points; a platform only when most clients are product
// companies), $750K floor with a $1–2M priority, a president or GM in place, retainer revenue, end-market tag.
// Names are placeholders.
import test from 'node:test'; import assert from 'node:assert/strict';
import { segmentOf, inSegment, coreSegment, secondTier, THESIS } from '../lib/thesis.mjs';
import { buyBox, endMarket, numberTwo, revenueModel } from '../lib/search/buybox.mjs';
import { rankOne, rankAll, SEG_PTS } from '../lib/search/rank.mjs';
import { inNiche } from '../lib/search/timing.mjs';

const base = { ownership: 'founder-owned', size: 'About 40 employees', location: 'Columbus, OH', score: 60, owner: 'Dana Fox', contacts: [{ name: 'Dana Fox', title: 'Founder & CEO' }], timing: { signals: [] } };

test('v10 segments: the new tier-2 firms are classified, not set aside', () => {
  assert.equal(segmentOf('Outsourced HR and HR consulting for small and mid-sized employers'), 'hr');
  assert.equal(segmentOf('HR outsourcing, compliance and training'), 'hr');
  assert.equal(segmentOf('Fractional CFO and outsourced accounting services'), 'finance');
  assert.equal(segmentOf('Interim and fractional CFO services'), 'finance'); // "interim" no longer reads as staffing
  assert.equal(segmentOf('EHS and OSHA safety consulting for manufacturers and distributors'), 'safety');
  assert.equal(segmentOf('Regulatory and trade compliance consulting for importers'), 'compliance');
  assert.equal(segmentOf('FDA and food safety compliance consulting for CPG manufacturers'), 'compliance');
  assert.equal(segmentOf('Managed IT services provider (MSP) for manufacturers'), 'it');
  assert.equal(segmentOf('It helps owners run better meetings'), null); // "it" the pronoun is not IT
  for (const k of ['hr', 'finance', 'compliance', 'safety', 'it', 'staffing_specialized']) { assert.ok(inSegment(k), k); assert.ok(secondTier(k), k); assert.ok(!coreSegment(k), k); }
});

test('v10 staffing: specialized contract staffing is tier 2; perm, executive search, MSP/VMS, PEO, light-industrial and healthcare stay out', () => {
  for (const t of ['IT contract staffing', 'Engineering and IT contract staffing firm', 'Skilled trades staffing', 'Accounting staffing and recruiting'])
    assert.equal(segmentOf(t), 'staffing_specialized', t);
  for (const t of ['Light-industrial staffing agency', 'Healthcare staffing (travel nursing)', 'Executive recruiting for retail and consumer brands', 'Retained executive search', 'MSP/VMS contingent workforce program management', 'Permanent placement recruiting firm'])
    assert.equal(segmentOf(t), 'staffing', t);
  assert.equal(segmentOf('PEO and payroll services'), 'peo');
  for (const k of ['staffing', 'peo']) assert.ok(!inSegment(k), `${k} is opportunistic only, never in the box`);
  assert.ok(!inNiche({ industry: 'Retained executive search' }));
  assert.ok(inNiche({ industry: 'IT contract staffing' }));
  assert.match(THESIS.opportunistic.map(x => x.label).join(' '), /opportunistic only/);
});

test('v10 tiers: tier 1 = 3 points, tier 2 = 2 points', () => {
  assert.equal(SEG_PTS.retail_placement, 3); assert.equal(SEG_PTS.supply_chain, 3); assert.equal(SEG_PTS.manufacturing, 3);
  assert.equal(SEG_PTS.hr, 2); assert.equal(SEG_PTS.it, 2); assert.equal(SEG_PTS.staffing_specialized, 2);
  const a = rankOne({ ...base, company: 'A Brokers', industry: 'Food brokerage for natural brands' });
  const b = rankOne({ ...base, company: 'B People', industry: 'Outsourced HR for manufacturers and distributors' });
  assert.equal(a.parts.segment, 3); assert.equal(b.parts.segment, 2); assert.equal(a.score - b.score, 1);
});

test('platform rule: HR/finance/compliance/safety firms are platforms when clients are at least partly product companies; IT needs mostly', () => {
  const hrProduct = rankOne({ ...base, company: 'HR Partners', industry: 'Outsourced HR', summary: 'Serves mostly manufacturers and distributors in Ohio.' });
  assert.equal(hrProduct.endMarket, 'yes'); assert.equal(hrProduct.role, 'platform'); assert.match(hrProduct.scores.fit.why, /possible platform/);
  const safetyMixed = rankOne({ ...base, company: 'SafeCo', industry: 'Workplace safety consulting', summary: 'Clients include manufacturers, hospitals and school districts.' });
  assert.equal(safetyMixed.endMarket, 'partly'); assert.equal(safetyMixed.role, 'platform');
  const itMixed = rankOne({ ...base, company: 'Byte Mix', industry: 'Managed IT services', summary: 'Clients include manufacturers, hospitals and law firms.' });
  assert.equal(itMixed.endMarket, 'partly'); assert.equal(itMixed.role, 'add-on'); assert.equal(itMixed.scores.fit.label, 'Add-on target');
  const itOther = rankOne({ ...base, company: 'Byte Care', industry: 'Managed IT services', summary: 'IT support for law firms and dental practices.' });
  assert.equal(itOther.endMarket, 'no'); assert.equal(itOther.role, 'add-on');
  const unknown = rankOne({ ...base, company: 'Ledger Pros', industry: 'Outsourced bookkeeping services' });
  assert.equal(unknown.endMarket, 'unknown'); assert.equal(unknown.role, 'add-on');
  // tier 1 is always a platform candidate, and serves product companies by definition
  const t1 = rankOne({ ...base, company: 'Shelf Co', industry: 'Retail placement broker' });
  assert.equal(t1.role, 'platform'); assert.equal(endMarket({ industry: 'Retail placement broker' }, 'retail_placement'), 'yes');
  // an explicit tag from research wins
  assert.equal(endMarket({ industry: 'Outsourced HR', endMarket: 'yes' }, 'hr'), 'yes');
});

test('v10 size: $750K floor (about 12 people), $1–2M priority bonus', () => {
  const at750 = { ...base, company: 'Small Fine Co', industry: 'Supply chain consulting', size: 'About 14 employees' };
  assert.equal(buyBox(at750).status, 'in', 'a firm sized near $750K is no longer flagged');
  assert.equal(buyBox({ ...at750, size: 'About 9 employees' }).status, 'out');
  assert.match(buyBox({ ...at750, size: 'About 11 employees' }).reasons.join(), /under \$750K/);
  const priority = rankOne({ ...base, company: 'Mid Co', industry: 'Supply chain consulting', size: 'About 40 employees' }); // ~ $0.9–2.5M, mid ~$1.7M
  const big = rankOne({ ...base, company: 'Big Co', industry: 'Supply chain consulting', size: 'About 150 employees' });
  assert.equal(priority.parts.priority, 3); assert.equal(big.parts.priority, 0);
});

test('v10 team test: a named president or GM who is not the owner scores higher', () => {
  const none = rankOne({ ...base, company: 'Solo Lead Co', industry: 'Outsourced HR for manufacturers' });
  const two = rankOne({ ...base, company: 'Team Lead Co', industry: 'Outsourced HR for manufacturers', contacts: [{ name: 'Dana Fox', title: 'Founder & CEO' }, { name: 'Sam Reed', title: 'President' }] });
  assert.equal(none.parts.team, 0); assert.equal(two.parts.team, 5); assert.equal(two.score - none.score, 5);
  assert.match(two.scores.team.label, /President in place: Sam Reed/);
  // the owner holding the president title is not a #2
  assert.equal(numberTwo({ owner: 'Dana Fox', contacts: [{ name: 'Dana Fox', title: 'President' }] }), null);
  assert.equal(numberTwo({ owner: 'Dana Fox', contacts: [{ name: 'Lee Park', title: 'General Manager' }] }).name, 'Lee Park');
});

test('v10 revenue model: retainer, monthly or commission share is a plus; renewals stay "check" until the books show them', () => {
  assert.equal(revenueModel({ summary: 'Clients pay a monthly retainer.' }).model, 'retainer');
  assert.equal(revenueModel({ summary: 'Paid on commission as a share of sales.' }).model, 'commission');
  assert.equal(revenueModel({ summary: 'Project work.' }).model, null);
  const r = rankOne({ ...base, company: 'Retainer Co', industry: 'Outsourced HR for manufacturers', summary: 'Retainer clients on monthly fees.' });
  assert.equal(r.parts.revenue, 3); assert.equal(r.scores.revenue.renewals, 'check');
  assert.equal(rankOne({ ...base, company: 'Retainer Co', industry: 'Outsourced HR for manufacturers', summary: 'Retainer clients.', deal: { stage: 'books' } }).scores.revenue.renewals, 'from the books');
});

test('re-scoring existing searches works on the new rules (fixture, never live data)', () => {
  const e = (id, company, industry, extra = {}) => ({ id, company, industry, website: `https://${id}.example.com`, scored: true, ...base, ...extra });
  const searches = [{ id: 'old1', mode: 'target', entities: [
    e('a', 'Shelf Brokers', 'Retail placement broker'),
    e('b', 'HR Elements Test', 'Outsourced HR', { summary: 'Mostly serves manufacturers and distributors.' }),
    e('c', 'Guard Safety', 'EHS and OSHA safety consulting', { summary: 'Clients include hospitals and manufacturers.' }),
    e('d', 'Find People', 'Retained executive search'),
    e('e', 'Byte MSP', 'Managed IT services provider'),
  ] }];
  const R = rankAll(searches);
  const by = Object.fromEntries([...R.ranked, ...R.offNiche, ...R.outside].map(x => [x.entity, x]));
  assert.deepEqual(R.ranked.map(x => x.entity).sort(), ['a', 'b', 'c', 'e']);
  assert.deepEqual(R.offNiche.map(x => x.entity), ['d'], 'executive search is opportunistic only');
  assert.equal(by.a.parts.segment, 3); assert.equal(by.b.role, 'platform'); assert.equal(by.c.role, 'platform'); assert.equal(by.e.endMarket, 'unknown');
  assert.equal(R.ranked[0].entity, 'a', 'tier 1 ranks first, all else equal');
});
