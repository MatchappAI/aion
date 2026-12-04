# AION: find, underwrite, contact and value businesses to buy (runs on your Mac)

AION is a founder-led, AI-enabled buy-and-build platform. It buys one excellent, profitable B2B business serving the physical product economy, which the founder runs as CEO, then adds complementary businesses and may become a long-term holding company. AION has not bought a business, raised a fund or secured financing.

**Canonical strategy: `lib/strategy.mjs`** (exported to `config/aion-strategy.json` by `node scripts/export-strategy.mjs`; a test keeps them in sync). Tracks, thresholds, financing policy, operational coverage, scoring weights, hard gates and statuses all come from there. `lib/thesis.mjs` holds the wording and segment classifier built on it.

**Acquisition tracks (strategy v13.0, 2026-12-03):**
1. **Track 1: asset-backed physical product economy (best fit, priority; about 50% of sourcing).** Packaging, industrial, consumables, safety and sanitation, ingredients and wholesale distribution; labels and specialty packaging; contract packaging; freight brokerage; 3PL without buying real estate; specialty manufacturing with manageable capex. US-wide, $750K–$5M normalized EBITDA ($1–3M preferred), below 5x (3–4x preferred).
2. **Track 2: asset-light services and consulting (about 35%).** The full earlier services thesis: retail sales agencies, food brokers and reps, merchandising, ecommerce and marketplace agencies, CPG consulting and analytics, sourcing, procurement and supply chain, manufacturing consulting, and complementary outsourced HR, finance, compliance, safety, IT and specialized staffing. Same size and price rules.
3. **Track 3: exceptional opportunistic deals (about 15%).** Any durable industry in the DMV or remote-operable, from $300K EBITDA at about 2x or less, fully independent daily operations.

**Operating rule:** a GM is welcome but not required. Every essential daily responsibility must be covered by people who stay, a transferable system or a costed transition plan. *"If the current owner disappeared for 30 days, what would stop working?"*

**Financing preference:** 1) asset-based debt with no personal guarantee, 2) other non-SBA structures (equity, seller note, conventional non-PG debt), 3) SBA (allowed, less preferred; its personal guarantee is insured). No real estate purchases; no personal guarantee on non-SBA debt.

## Underwriting engine (`lib/underwrite.mjs`)
Normalized EBITDA (documented add-backs only, market CEO cost, SDE never used as EBITDA) → cash available for debt service → borrowing base (eligible, not gross, collateral; reserves, excess availability and post-close needs protected) → sources and uses for scenarios A (equity + seller note), B (+ asset-based), C (mostly seller-financed), D (conventional) and SBA → debt schedules → DSCR (worst of years 1–3) and EBITDA stresses −10/−20/−30/−40% → monthly and 13-week liquidity under combined stress → returns and founder waterfall → operational coverage → score (weights 20/20/20/15/15/10) with hard gates and statuses (Priority, Qualified, Diligence required, Watchlist, Rejected, Under LOI, Closed, Archived). Unknown hard-gate facts give "Diligence required", never a pass. Roll-up (5 and 10 years) and hold-versus-sell are in the same file.
- `node scripts/model-export.mjs out.json` runs the engine on the illustrative cases for the Excel model (`~/Desktop/AION/AION Financial Model v14.xlsx`, built by `proofbook/research/compounding/model_v14_workbook.py`).
- `node scripts/deal-register.mjs workspace/searches out.json` re-tags every saved opportunity by track (read-only).

## The two tools

**Search & Outreach (the first tab)**
- **Proprietary only.** Searches read public business records, partner and association directories, each firm's own pages, and news. Business-for-sale marketplaces and broker sites are never used; firms already listed for sale are set aside.
- **One ranked owner list** shared by Search and Outreach. Each firm shows why now (succession, long tenure, a #2 hired …), the offer that fits (full buyout or majority stake; a partnership only when the firm says in its own words that it wants one), and whether AION can reach the owner.
- **Emails: confirmed first, guesses clearly marked.** Addresses are read from the firm's own website, then Hunter.io (only addresses it checked as deliverable count as found) and Apollo / People Data Labs if you add keys. A guessed address is labelled "Guess: check before sending" and is never chosen for you.
- **Outreach.** A personal first email, two follow-ups, a letter, call notes and a discreet note, written only from that firm's facts. Anything not backed by a fact is flagged. **Nothing is sent without your OK:** each send shows a preview, and the server only sends with the one-time code that preview hands out. Replies, opt-outs and bounces are read from Gmail every 10 minutes. An opt-out blocks that address and the firm's domain.

**Value Creation**
Upload → **Real profit** → **Price & returns** → **Questions**. Upload a General Ledger (best), P&L Detail or PDF statements. AION sorts the accounts, adds back the owner's pay and one-off costs, takes off a market salary for whoever runs the firm after closing (the seller or a hire), prices the deal against the price guide, shows ways to raise profit sized only from the books, an uploaded file or half the gap to similar companies (for ecommerce firms: ad spend paid for clients but not billed back, repeat project clients to move to retainers, what the delivery team costs per dollar of fees, and the profit at risk if the largest client left), and lists the questions to ask the seller (platform account ownership, partner status, change-of-control consents, commission tails, pass-through ad spend, client tenure, contractors, non-competes, prepaid retainers). Every number is computed in code from your books and your answers; the AI only sorts, flags and proposes.

## Run

```
cd ~/Desktop/AION/demo
npm install
npm start      # http://localhost:8765
npm test       # unit and route tests (no network, fake Gmail, no AI)
```

Requires Node 22. AI steps use Claude Code (`claude`) first; Codex or an API key can be added in Settings as backups.

Setup for outreach: copy `.env.example` to `.env`, add a Google OAuth desktop client and your sending addresses (`AION_SENDERS`), then connect each inbox under Outreach → Inboxes and settings.

## Private settings (not in this repo)

AION's own price guide (target and ceiling, in years of profit), LOI terms and the wording of each offer live in `private/config.json`, which git ignores. Without it the app uses neutral example values (`private.example.json`). Investor materials are kept in `private/docs/` on the owner's Mac.

## Your data

Searches, owners, outreach, Gmail tokens and deals live in `workspace/` (never committed). Files are saved safely: written to a temporary file, then renamed into place, with the previous copy kept as `.bak`. If a file is damaged, AION reads the backup; it never starts with an empty outreach list or do-not-contact list.

Only the prompts shown in the run log leave this computer, via your chosen AI. Check your NDA allows sending seller data to an AI before using real target data. The AI helper programs run without AION's own keys, without your MCP servers and without your personal Claude Code settings.

## What is real vs. assumed

| | Source |
|---|---|
| Profit and loss, real profit, customer concentration, retention, days to get paid | Computed from your books and your confirmed account sorting |
| Account sorting, add-backs, flags, team estimates | Proposed by AI, confirmed by you before use |
| Market salary for the leader ($225K starting guess), price guide, deal costs (10% default), time saved, price rises | Assumptions: labelled and editable |
| Market reference line for the firm's size | General market knowledge, labelled as not checked against recent deals; it never sets the price |

## Tests

- `npm test`: model, thesis, search, outreach (fake Gmail), safe saving, private settings, and the real server's routes on a throwaway workspace with all network blocked (`tests/helpers/no-network.mjs`).
- Browser suite: always against a **copy** of `workspace/`: `AION_WORKSPACE=<copy> AION_OFFLINE=1 AION_GMAIL_MOCK=1 PORT=8799 node server.mjs`, then `AION_BASE=http://localhost:8799 node tests/ui/run.mjs`. With `AION_OFFLINE=1` the AI and web calls are off, so steps that need a live analysis fail by design.

## Files

- `server.mjs`: local server (127.0.0.1 only), deal state, routes
- `lib/thesis.mjs`: buy box, fit check, diligence questions, price guide (also served to the browser)
- `lib/private.mjs`: loads `private/config.json`
- `lib/model.mjs`: all money math
- `lib/outreach/`: drafts, sends, replies, confirm codes, Gmail
- `lib/search/`: search pipeline, ranking, data signals, network memory
- `lib/fsafe.mjs`: safe saving
- `public/`: the pages
