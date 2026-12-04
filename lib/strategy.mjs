// AION strategy v13.0 (2026-12-03): THE canonical, machine-readable source of truth for acquisition rules.
// Every threshold the app, the underwriting engine, the scoring system, the financial model and the documents use comes
// from here. `node scripts/export-strategy.mjs` writes the same object to config/aion-strategy.json for anything outside the
// app (financial model, docs, other agents); a test fails if the two drift apart. Browser-safe: pure data, no imports.
//
// Supersedes thesis v10–v12 rules: (1) three acquisition tracks replace the single services buy box; (2) a formal GM/COO is
// no longer required, but every essential daily responsibility must be covered without the founder doing it personally;
// (3) commercial debt is allowed, replacing the old blanket "no bank loan" rule. Founder update 2026-12-03 (mid-session):
// asset-backed is the best and the priority (proprietary sourcing), non-SBA financing is preferred, and SBA is allowed as a
// less-preferred option the founder is open to; the full B2B services/consulting thesis stays (Track 2). Historical rules stay in git history and in ~/Desktop/AION/Old versions.

export const STRATEGY = {
  version: '13.0',
  date: '2026-12-03',
  principle: 'Buy excellent businesses, ensure daily operations are covered, finance conservatively (non-SBA and without personal guarantees by preference), take care of people, improve operations and compound ownership over decades.',
  identity: 'AION is a people-first, AI-enabled, founder-led acquisition platform that acquires, operates and grows profitable B2B businesses serving the physical product economy: one excellent platform first, run by the founder as CEO, then complementary add-ons, with the potential to become a long-term holding company.',
  notThis: ['a traditional search fund', 'a passive private equity fund', 'a real estate investment company', 'a speculative AI investment vehicle'],
  status: 'AION has not acquired a business, has not raised a fund and has no financing commitments.',

  // ---------- acquisition tracks (order = sourcing priority, never a substitute for business quality) ----------
  tracks: {
    t1: {
      n: 1, key: 't1', label: 'Track 1: Asset-backed physical product economy', short: 'Asset-backed',
      priority: 'Best fit and highest priority: the proprietary sourcing focus', sourcingShare: 0.50,
      geography: { scope: 'us', label: 'Nationwide United States' },
      ebitda: { min: 750e3, preferredMin: 1e6, preferredMax: 3e6, max: 5e6, maxNote: 'Up to $5M only for exceptional opportunities' },
      multiple: { max: 5.0, preferredMax: 4.0, preferredMin: 3.0, note: 'Below 5x verified normalized EBITDA, preferably 3–4x or lower' },
      financing: ['Investor equity', 'Seller financing (non-recourse)', 'Asset-based lending where collateral supports it', 'Conventional non-PG commercial acquisition debt', 'Seller rollover equity'],
      industries: [
        { key: 'packaging_dist', label: 'Packaging distribution' },
        { key: 'industrial_dist', label: 'Industrial supplies & components distribution' },
        { key: 'consumables_dist', label: 'Commercial consumables, foodservice, safety & sanitation supplies' },
        { key: 'labels_packaging', label: 'Labels & specialty packaging' },
        { key: 'ingredients_dist', label: 'CPG ingredients, materials & specialty materials distribution' },
        { key: 'wholesale_dist', label: 'Wholesale B2B & shipping supplies distribution' },
        { key: 'contract_packaging', label: 'Contract packaging' },
        { key: 'freight_brokerage', label: 'Freight brokerage' },
        { key: 'logistics_3pl', label: 'Warehousing, fulfillment & 3PL (no real estate purchase)' },
        { key: 'specialty_mfg', label: 'Specialty manufacturing with manageable capex' },
      ],
      prefer: ['Essential products and services', 'Repeat B2B purchasing', 'High-quality accounts receivable', 'Financeable, saleable inventory', 'Valuable operating equipment where appropriate', 'Low or manageable ongoing capex', 'Strong historical cash generation', 'Fragmented competitive market', 'Diversified customers and suppliers', 'Acquisition and cross-selling opportunities', 'Low seller dependence', 'Existing operating teams', 'Potential eligibility for non-PG commercial financing'],
      caution: 'Asset-backed but not capital-intensive. Owning financeable assets is not owning real estate. Never buy an inferior business because it has attractive collateral.',
    },
    t2: {
      n: 2, key: 't2', label: 'Track 2: Asset-light physical product economy', short: 'Asset-light',
      priority: 'The full B2B services and consulting thesis, preserved', sourcingShare: 0.35,
      geography: { scope: 'us', label: 'Nationwide United States' },
      ebitda: { min: 750e3, preferredMin: 750e3, preferredMax: 3e6, max: 5e6, maxNote: 'Up to $5M only for exceptional opportunities' },
      multiple: { max: 5.0, preferredMax: 4.0, preferredMin: 3.0, note: 'Below 5x, preferably 3–4x or lower' },
      financing: ['Investor equity', 'Seller financing (non-recourse)', 'Receivables-backed or conventional non-PG commercial lending where appropriate', 'Seller rollover equity'],
      industries: [
        { key: 'retail_placement', label: 'Retail sales agencies, food brokers, manufacturers’ reps & merchandising' },
        { key: 'marketplace', label: 'E-commerce & marketplace agencies' },
        { key: 'strategy', label: 'CPG consulting, retail analytics & account management' },
        { key: 'supply_chain', label: 'Procurement, sourcing, supply chain & product development services' },
        { key: 'manufacturing', label: 'Manufacturing consulting' },
        { key: 'adjacent_services', label: 'Complementary outsourced B2B services (HR, finance, compliance, safety, IT, specialized staffing, retail technology services)' },
      ],
      prefer: ['Helps brands, manufacturers, distributors and retailers make, move and sell physical products', 'Repeat or retainer clients', 'Team-run client relationships', 'Low capex, high cash conversion'],
      caution: 'An exceptional Track 2 business must outrank a mediocre Track 1 business.',
    },
    t3: {
      n: 3, key: 't3', label: 'Track 3: Exceptional opportunistic acquisitions', short: 'Opportunistic',
      priority: 'Opportunistic, not the primary platform thesis', sourcingShare: 0.15,
      geography: { scope: 'dmv_remote', label: 'DMV (DC, Maryland, Virginia), remote-operable or relocatable' },
      ebitda: { min: 300e3, preferredMin: 300e3, preferredMax: 1.5e6, max: 5e6, maxNote: 'Any size if the economics are exceptional' },
      multiple: { max: 2.0, preferredMax: 2.0, preferredMin: 0, note: 'Preferably 2x EBITDA or less' },
      financing: ['Seller financing (strong, where available)', 'Investor or co-investor equity', 'Non-PG commercial debt where appropriate'],
      industries: [{ key: 'any', label: 'Industry agnostic: commercial services, maintenance, insurance services, HR outsourcing, healthcare recruiting, niche consulting and other durable profitable businesses' }],
      requirements: ['Exceptionally attractive economics', 'Strong seller financing where available', 'Low seller dependence', 'Fully covered daily operations (no full-time operating job for the founder)', 'Durable cash flow', 'Repeat or recurring revenue preferred', 'Limited capex', 'Manageable operating complexity', 'Clear downside protection'],
      sba: 'SBA is allowed here as on every track (less preferred than non-SBA financing). Founder’s earlier rule for an SBA deal: loan up to about $1M, price about 2x or less, existing management, PG insurance bound at closing.',
    },
  },
  dmvStates: ['DC', 'MD', 'VA'],

  // ---------- universal underwriting thresholds ----------
  underwriting: {
    addOn: { ebitdaMin: 250e3, ebitdaMax: 1e6, multipleMax: 3.5 },
    dscr: { baseMin: 2.0, downsideMin: 1.5, downsideEbitdaDecline: 0.20, definition: 'Cash available for debt service (normalized EBITDA − cash taxes − maintenance capex − increase in working capital − other required obligations) ÷ scheduled interest and principal on all acquisition debt, including the seller note' },
    fcfConversionMin: 0.60, // free cash flow before acquisition debt service ÷ normalized EBITDA
    revenueRetentionMin: 0.85,
    largestCustomer: { max: 0.25, preferred: 0.15 },
    largestChannelMax: 0.50,
    dsoMaxDays: 60,
    yearsOfVerifiedFinancials: 3,
    ceoComp: 150e3, // normalized EBITDA must already carry this (or the actual cost of whoever does the job)
    rules: [
      'Normalize EBITDA after every ongoing operating and management cost, including CEO compensation at market ($150K target).',
      'Reject aggressive or unsupported add-backs; every add-back needs a document.',
      'SDE is not EBITDA: SDE adds back one owner’s pay; EBITDA pays a manager.',
      'Reconcile EBITDA to tax returns, bank deposits, cash flow, financial statements and the general ledger when available.',
      'Model shareholder distributions separately from EBITDA.',
      'No speculative growth, synergies, AI savings or multiple expansion in the base case.',
      'Every exception is flagged and justified in writing.',
    ],
  },

  // ---------- financing policy ----------
  financing: {
    permitted: ['Aligned investor equity', 'Non-recourse seller financing', 'Asset-based commercial lending', 'Conventional non-PG commercial acquisition financing', 'Retained earnings', 'Seller rollover equity', 'Other appropriately structured institutional non-recourse financing', 'SBA 7(a) (allowed, less preferred; carries a personal guarantee, insured where possible)'],
    // order of preference (founder, 2026-12-03): 1 asset-based non-PG debt, 2 other non-SBA structures, 3 SBA
    preference: [
      { rank: 1, key: 'abl', label: 'Asset-based lending, non-PG (with equity and a seller note)' },
      { rank: 2, key: 'non_sba', label: 'Other non-SBA: equity + seller note, conventional non-PG debt, rollover' },
      { rank: 3, key: 'sba', label: 'SBA 7(a): allowed, the founder is open to it; personal guarantee insured where possible' },
    ],
    coreProhibited: ['Personal guarantees on non-SBA debt', 'Personal asset pledges', 'Required real estate purchases', 'Unnecessary cross-guarantees involving unrelated businesses', 'Speculative growth to service debt'],
    sba: { allowed: true, preferred: false, pgNote: 'SBA requires a personal guarantee from anyone owning 20% or more. On the SBA path the founder accepts it, insured with PG insurance where available; outside SBA a personal guarantee remains a hard no.', earlierRule: 'Founder rule 2026-12-01: SBA loan up to about $1M, price about 2x or less, existing management, PG insurance bound at closing; kept separate from investor-funded deals and disclosed to investors.' },
    noPgMeaning: 'No personal guarantee means no contractual personal obligation to repay ordinary business credit losses. Bad-boy carve-outs, validity or fraud guarantees, indemnities, collateral pledges and environmental liabilities are reviewed with qualified counsel; no structure is described as risk-free.',
    ablIsOptional: 'Asset-based lending is an optional advantage, not a requirement. Lenders advertising a product is not a financing commitment.',
    sbaComparison: 'The SBA case is modelled next to the non-SBA cases as a permitted, less-preferred structure.',
    // conservative modelling defaults until written lender terms exist (estimates, not quotes)
    defaults: { termLoanRate: 0.105, termLoanYears: 5, revolverRate: 0.095, sellerNoteRate: 0.06, sellerNoteYears: 5, sellerNoteIoYears: 1, unusedFee: 0.0050, originationFee: 0.015, fieldExamPerYear: 25e3, minExcessAvailabilityPct: 0.15, rateShockBps: 200 },
    advanceRates: { arEligible: 0.85, inventoryNolv: 0.85, inventoryCostCap: 0.50, equipmentNolv: 0.80, note: 'Market-typical estimates for modelling only; replace with written lender terms.' },
    eligibility: { arMaxDaysPastInvoice: 90, concentrationCap: 0.25, crossAgingPct: 0.50 },
    scenarios: {
      A: 'Investor equity + seller financing',
      B: 'Investor equity + seller financing + asset-based debt',
      C: 'Predominantly seller-financed',
      D: 'Conventional commercial acquisition debt + investor equity',
      SBA: 'SBA 7(a) (allowed, less preferred)',
    },
  },

  // ---------- founder role ----------
  founder: {
    role: 'Platform CEO: strategy, capital allocation, financial oversight, growth and business development, AI and technology, pricing and operations improvement, leadership development, sourcing, M&A, integration, investor relations, scalable systems.',
    notRole: 'Not the business’s daily service provider, warehouse worker, technical specialist or entire sales department.',
    ceoComp: 150e3, personalCapital: [0, 50e3],
    economics: 'Founder share and co-invest as proposed in the draft term sheet (25% of gains above an 8% preferred return, 30% after investors reach 3.0x, 40% after 4.0x; $50K co-invest). Proposed by the founder, not agreed with any investor.',
  },

  // ---------- operational coverage (supersedes "a GM/COO must exist") ----------
  coverage: {
    gmRequired: false,
    gmPreferred: true,
    question: 'If the current owner disappeared for 30 days, what would stop working?',
    responsibilities: [
      { key: 'customer_service', label: 'Customer service' },
      { key: 'order_processing', label: 'Order processing' },
      { key: 'service_delivery', label: 'Service delivery' },
      { key: 'warehouse', label: 'Warehouse operations', assetBacked: true },
      { key: 'inventory', label: 'Inventory management', assetBacked: true },
      { key: 'purchasing', label: 'Purchasing' },
      { key: 'suppliers', label: 'Supplier relationships' },
      { key: 'technical', label: 'Technical execution' },
      { key: 'billing', label: 'Billing and collections' },
      { key: 'supervision', label: 'Employee supervision' },
      { key: 'scheduling', label: 'Scheduling' },
      { key: 'quality', label: 'Quality control' },
      { key: 'decisions', label: 'Routine operational decisions' },
      { key: 'relationships', label: 'Customer relationship continuity' },
    ],
    rule: 'Every essential responsibility is covered by an existing employee who is staying, a transferable system, or an immediately executable, fully costed transition plan. If any essential responsibility would fall to the founder personally, or cannot be transferred or economically replaced, reject the deal. Track 3 needs fully independent daily operations. Add-ons may rely on a credible integration plan into the platform.',
  },

  // ---------- scoring ----------
  scoring: {
    weights: { quality: 0.20, profitability: 0.20, coverage: 0.20, valuation: 0.15, financing: 0.15, rollup: 0.10 },
    labels: { quality: 'Business quality and repeat demand', profitability: 'Verified profitability and cash flow', coverage: 'Operational coverage and seller independence', valuation: 'Purchase valuation', financing: 'Financing feasibility and collateral quality', rollup: 'Roll-up potential' },
    weightsNote: 'Proposed weights kept: they put two-fifths of the score on people and cash, and the hard gates below do the rejecting, so the weights only rank deals that are already acceptable. Industry or track never adds points.',
    hardGates: [
      { key: 'pg', label: 'Personal guarantee required on non-SBA debt' },
      { key: 'real_estate', label: 'Real estate purchase required' },
      { key: 'founder_ops', label: 'Essential daily operations depend on the founder personally' },
      { key: 'seller_dependence', label: 'Unresolved material seller dependence' },
      { key: 'debt_capacity', label: 'Cannot support financing obligations (DSCR or liquidity)' },
      { key: 'legal', label: 'Unacceptable legal or compliance exposure' },
      { key: 'financials', label: 'Materially unreliable financial information' },
    ],
    statuses: ['Priority', 'Qualified', 'Diligence required', 'Watchlist', 'Rejected', 'Under LOI', 'Closed', 'Archived'],
    thresholds: { priority: 75, qualified: 60, watchlist: 45 },
    unknownRule: 'An unknown hard gate gives "Diligence required", never an automatic pass or an invented failure.',
  },

  // ---------- roll-up ----------
  rollup: {
    phases: ['Acquire one high-quality platform', 'Stabilize customers, employees, operations, finances, systems and lender relationships', 'Complementary add-ons once the platform is ready'],
    pace: 'About one add-on a year, never to hit a number',
    rules: ['Each add-on independently supports its own financing', 'Underwrite without synergies, AI savings or multiple expansion', 'Model integration cost, management capacity, retention, customer disruption, debt and working capital', 'Never assume consolidated collateral secures the next deal; get lender consent where required'],
  },

  ai: {
    rule: 'AI value is upside only: never in the purchase price or the base case. Theoretical labor savings are not EBITDA until a credible mechanism converts them to cash, measured against a pre-implementation baseline.',
  },
};

export const TRACK_KEYS = ['t1', 't2', 't3'];
export const trackOf = k => STRATEGY.tracks[k] || null;
