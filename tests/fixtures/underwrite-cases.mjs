// SYNTHETIC TEST DEALS for the underwriting engine only. Not real companies, never shown in the app or in any document.
import { STRATEGY } from '../../lib/strategy.mjs';

export const cover = (track, over = {}) => STRATEGY.coverage.responsibilities
  .filter(r => !r.assetBacked || track === 't1')
  .map(r => ({ key: r.key, person: `Employee for ${r.key}`, staying: true, sellerInvolvement: 'none', ...(over[r.key] || {}) }));

const clone = o => JSON.parse(JSON.stringify(o));

// Track 1: a regional packaging distributor, $25M revenue, $2.0M reported EBITDA, priced at 4.0x normalized
export const t1Base = () => clone({
  name: 'T1 packaging distributor (synthetic)', track: 't1',
  location: { state: 'OH' },
  financials: {
    years: [{ revenue: 23e6, ebitdaReported: 1.8e6 }, { revenue: 24e6, ebitdaReported: 1.9e6 }, { revenue: 25e6, ebitdaReported: 2.0e6 }],
    addBacks: [{ label: 'One-time lawsuit settlement', amount: 100e3, documented: true }, { label: 'Owner “personal” travel', amount: 50e3, documented: false }],
    ownerCompInEbitda: 150e3, ceoCost: 150e3, cashTaxRate: 0.25, maintCapex: 150e3, wcIncrease: 50e3,
  },
  price: 8.4e6, dso: 48, repeatShare: 0.9,
  customers: { largest: 0.09, channel: 0.35, retention: 0.92 },
  collateral: {
    ar: { gross: 3.4e6, over90: 200e3, disputed: 50e3, related: 0, concentrationExcess: 100e3 },
    inventory: { gross: 3.0e6, obsolete: 300e3, slow: 200e3, nolvPct: 0.6 },
    equipment: { nolv: 800e3 },
  },
  existingDebt: 0, realEstateRequired: false, legal: 'none', financialsReliable: true, qoe: false,
  lender: { pgRequired: false, sba: false },
  hasGM: false, sellerDependence: 'low', rollupScore: 4,
  coverage: cover('t1'),
});

// Track 2: a food brokerage / retail sales agency, $9M revenue, $1.4M EBITDA, 3.5x
export const t2Excellent = () => clone({
  name: 'T2 retail sales agency (synthetic)', track: 't2', location: { state: 'TX' },
  financials: { years: [{ revenue: 8e6, ebitdaReported: 1.25e6 }, { revenue: 8.6e6, ebitdaReported: 1.35e6 }, { revenue: 9e6, ebitdaReported: 1.4e6 }], addBacks: [], ownerCompInEbitda: 200e3, ceoCost: 150e3, cashTaxRate: 0.25, maintCapex: 20e3, wcIncrease: 20e3 },
  price: 4.9e6, dso: 40, repeatShare: 0.95,
  customers: { largest: 0.08, channel: 0.30, retention: 0.95 },
  collateral: { ar: { gross: 1.0e6, over90: 30e3 } },
  realEstateRequired: false, legal: 'none', financialsReliable: true, qoe: true,
  lender: { pgRequired: false, sba: false }, hasGM: true, sellerDependence: 'low', rollupScore: 4,
  coverage: cover('t2'),
});

// Track 1 but mediocre: concentrated, thin conversion, full price
export const t1Mediocre = () => {
  const d = t1Base(); d.name = 'T1 mediocre distributor (synthetic)';
  d.customers = { largest: 0.30, channel: 0.60, retention: 0.80 }; d.repeatShare = 0.6;
  d.financials.maintCapex = 450e3; d.financials.wcIncrease = 250e3; d.price = 4.9 * 2.1e6; d.rollupScore = 2; d.sellerDependence = 'medium';
  return d;
};

// Track 3: a DMV commercial maintenance firm, $450K EBITDA at 2.0x
export const t3Small = () => clone({
  name: 'T3 DMV maintenance firm (synthetic)', track: 't3', location: { state: 'VA' },
  financials: { years: [{ revenue: 3.0e6, ebitdaReported: 500e3 }, { revenue: 3.1e6, ebitdaReported: 520e3 }, { revenue: 3.2e6, ebitdaReported: 600e3 }], addBacks: [], ownerCompInEbitda: 0, ceoCost: 150e3, cashTaxRate: 0.25, maintCapex: 30e3, wcIncrease: 10e3 },
  price: 0.9e6, dso: 35, repeatShare: 0.8, customers: { largest: 0.12, channel: 0.4, retention: 0.9 },
  realEstateRequired: false, legal: 'none', financialsReliable: true,
  lender: { pgRequired: false, sba: false }, hasGM: false, sellerDependence: 'low', rollupScore: 2,
  coverage: cover('t3'),
});
