// Buy box (thesis v10.0): is this firm one AION can actually buy? US-based (anywhere in the US), founder- or family-owned,
// independent, the right size for $750K–$5M of documented EBITDA (for a services or consulting firm, roughly 12 to 300 people),
// and run by a team rather than one person (no personal brokerage, no one-person book). Firms that clearly fail are set
// aside, never ranked; firms where the facts are missing stay in, marked "check", so a call can settle it.
import { ownerOf as realOwner } from './rank.mjs';
import { segmentOf, trackOfSegment, THESIS } from '../thesis.mjs';
const OWNED_ELSEWHERE = /^(pe-backed|public)\b|pe-backed|private[- ]equity|\bpublic\b.*(owned|listed|company)|part of a (larger|multi)|subsidiary|wholly owned|owned by|acquired (by|in)|joined .{0,40}(group|in \d{4})|folded into|merged (into|with)|sold to|series [a-d]\b|venture[- ]backed|portfolio company|roll-?up/i;
const INDEPENDENT = /^(founder|family)[- ]owned|founder-led|owner-run|partner-led|management-buyout/i;

/** Stated headcount in a short size note as { low, high }, or null. "250-350+ staff" → 250–350; "About 3 employees" → 3–3.
 *  Ranges are often third-party guesses, so "too large" uses the low end and "too small" the high end. 0 is a directory blank. */
export function headcount(size) {
  const t = String(size || '');
  if (/\bsolo\b|one-person|sole proprietor/i.test(t)) return { low: 1, high: 1 };
  const m = [...t.matchAll(/(\d[\d,]*)\s*(?:(?:-|–|to)\s*(\d[\d,]*))?\s*\+?\s*(staff|employees|people|person|team members|consultants|fte)/gi)]
    .map(x => [+x[1].replace(/,/g, ''), +(x[2] || x[1]).replace(/,/g, '')]).filter(([a, b]) => b > 0);
  if (!m.length) return null;
  return { low: Math.max(...m.map(x => x[0])), high: Math.max(...m.map(x => x[1])) };
}

const US_ABBR = /\b(AL|AK|AZ|AR|CA|CO|CT|DE|DC|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY)\b/;
const US_STATES = /alabama|alaska|arizona|arkansas|california|colorado|connecticut|delaware|florida|georgia|hawaii|idaho|illinois|indiana|iowa|kansas|kentucky|louisiana|maine|maryland|massachusetts|michigan|minnesota|mississippi|missouri|montana|nebraska|nevada|new hampshire|new jersey|new mexico|new york|north carolina|north dakota|ohio|oklahoma|oregon|pennsylvania|rhode island|south carolina|south dakota|tennessee|texas|utah|vermont|virginia|washington|west virginia|wisconsin|wyoming|united states|\busa?\b|u\.s\./i;
const ABROAD = /\b(canada|ontario|toronto|vancouver|united kingdom|\buk\b|england|london|scotland|ireland|dublin|australia|sydney|melbourne|new zealand|india|bangalore|mumbai|delhi|pakistan|lahore|karachi|philippines|manila|romania|bra[sș]ov|bucharest|poland|ukraine|germany|berlin|netherlands|amsterdam|france|paris|spain|italy|portugal|israel|tel aviv|dubai|uae|singapore|china|hong kong|mexico|brazil|argentina|colombia|south africa|nigeria|kenya|egypt|vietnam|bangladesh|sri lanka|serbia|bulgaria|estonia|lithuania|latvia|sweden|denmark|norway|finland)\b/i;
const FOREIGN_TLD = /\.(co\.uk|uk|ca|au|com\.au|in|co\.in|pk|ph|ro|pl|ua|de|nl|fr|es|it|pt|il|ae|sg|cn|hk|mx|br|ar|co|za|ng|ke|eg|vn|bd|lk|rs|bg|ee|lt|lv|se|dk|no|fi|ie|nz)$/i;
/** 'us' | 'abroad' | null (not stated). Headquarters wording wins; a country domain (.ro, .co.uk) counts as abroad. */
export function country(e) {
  const loc = String(e.location || ''), host = String(e.domain || e.website || '').toLowerCase().replace(/^https?:\/\/(www\.)?/, '').split('/')[0];
  if ((US_STATES.test(loc) || US_ABBR.test(loc)) && !/^\s*(remote|global)/i.test(loc) && !ABROAD.test(loc.split(/[;(]/)[0])) return 'us';
  if (ABROAD.test(loc) || FOREIGN_TLD.test(host)) return 'abroad';
  return null;
}

// Facts about the firm, one sentence at a time, skipping "no parent group was found"-style sentences.
const NEG = /\b(no|not|never|without|none)\b|n't\b/i;
const facts = e => [/^(unknown|unclear|not stated)$/i.test(String(e.ownership || '').trim()) ? '' : e.ownership, e.summary, ...(e.verifiedFacts || []).map(x => x.text), ...((e.timing?.signals) || []).map(x => x.text)].filter(Boolean).join(' ').split(/(?<=[.;])\s+/).filter(t => !NEG.test(t));
const PARENT = /\bowned by (the )?(founder-led |diversified |family-owned )?[A-Z][\w&'’ ]{1,40}\b([Gg]roup|[Hh]oldings?|[Cc]ompanies|Inc\b|LLC\b|Corp)|\b(is|as) (a |probably a |likely a )?(division|subsidiary|business unit) of\b|\bunder the [A-Z][\w&'’ ]{0,30} umbrella\b/;
// Already bought by another company: "acquired by Omnicom in 2025", "now part of the Pattern family", "sold to …".
// A buyout by its own founder, owner, family or management is not a sale to someone else.
const SOLD = /\b(acquired by|sold to|bought by|merged (with|into)|now (a )?part of|became part of|joined the [A-Z][\w&]+ family|part of the [A-Z][\w&'’ ]{1,30} family)\s*(the\s+)?[A-Z]/;
const SELF_BUY = /(acquired|bought) by (its |the )?(founders?|owners?|family|management|employees|team)\b/i;
// Only when the sentence is about this firm: it names the firm (or "it", "the firm") just before, or it is the ownership
// line itself; and the buyer named after it is someone else (a firm that bought another is a buyer, not bought).
export function soldOf(e) {
  const words = String(e.company || '').split(/\s+/).map(w => w.replace(/[^\w&-]/g, '')).filter(w => w.length > 2 && !/^(the|and|inc|llc)$/i.test(w));
  const me = words.length ? new RegExp(`\\b(${words.slice(0, 1).map(w => w.replace(/[-&]/g, '.')).join('|')})\\b`, 'i') : null;
  const own = String(e.ownership || '');
  for (const t of [own, String(e.summary || ''), ...facts(e)]) {
    const m = t.match(SOLD); if (!m || SELF_BUY.test(t) || NEG.test(t.slice(Math.max(0, m.index - 30), m.index))) continue;
    const before = t.slice(Math.max(0, m.index - 90), m.index), after = t.slice(m.index + m[0].length - 1, m.index + m[0].length + 40);
    const aboutMe = t === own || (me && me.test(before)) || /\b(it|the (firm|company|agency|business|brokerage))\b[^.;]{0,60}$/i.test(before);
    if (!aboutMe || (me && me.test(after) && !me.test(before))) continue;
    // "Four agencies merged into Epic": the firm named after "merged into" is the one that grew, not one that was sold
    if (/merged (with|into)/i.test(m[0]) && me && me.test(after)) continue;
    return t.replace(/\s+/g, ' ').slice(0, 120);
  }
  return null;
}
/** Part of a bigger company: "owned by the Ridgeway Group", "a division of", "under the Ridgeway umbrella". */
export function parentOf(e) { for (const t of facts(e)) { const m = t.match(PARENT); if (m) return t.slice(0, 120); } return null; }
/** The firm buys other agencies itself: a competitor for deals, not a target. */
export function acquirerOf(e) {
  const first = String(e.company || '').split(/\s+/).map(w => w.replace(/[^\w]/g, '')).find(w => w && !/^(the|a|an)$/i.test(w)) || '';
  const self = first.length > 2 ? new RegExp(`\\b${first}\\w*(\\s[A-Z][\\w&]*){0,3}\\s(has\\s)?(acquired|bought|buys|acquires)\\s(?!by\\b)`, 'i') : null;
  for (const t of facts(e)) if (/\b(acquisitive|is an acquirer|serial acquirer)\b/i.test(t) || (self && self.test(t))) return t.slice(0, 120);
  return null;
}
// Key-person risk (user, 2026-11-26): no personal brokerage, no business that is one person's book of clients.
const PERSONAL = /\b(personal (brokerage|book|practice)|one[- ](man|woman|person) (shop|firm|business|agency|brokerage)|sole (practitioner|proprietor(ship)?|agent)|solo (consultant|practitioner|broker|rep)|independent (sales )?rep(resentative)?\b(?! (firm|agency|group))|freelance (consultant|broker)|i personally (handle|manage|represent))/i;
/** { out, text } when the firm looks like one person's business; null otherwise. */
export function keyPerson(e) {
  const text = [e.industry, e.summary, e.ownership, e.size, ...((e.verifiedFacts || []).map(x => x.text))].filter(Boolean).join(' ');
  if (PERSONAL.test(text)) return { out: true, text: 'Depends on one person: a personal brokerage or one person’s book of clients' };
  const owner = String(realOwner(e) || '').trim().split(/\s+/).pop() || '';
  if (owner.length > 2 && new RegExp(`^${owner.replace(/[^\w]/g, '')}\\b`, 'i').test(String(e.company || '')) && !/group|partners|associates|companies|&/i.test(String(e.company || '')))
    return { out: false, text: 'Named after the owner: check that clients are run by the team, not by them personally' };
  return null;
}
// v13 Track 3 geography: DC, Maryland or Virginia, or a firm that says it runs remotely
const DMV = /\b(DC|D\.C\.|MD|VA)\b|washington,? d\.?c|district of columbia|maryland|virginia|baltimore|bethesda|rockville|silver spring|arlington|alexandria|tysons|reston|fairfax|richmond/i;
export function dmvOrRemote(e) {
  const loc = String(e?.location || '');
  if (/west virginia/i.test(loc) && !/\b(DC|MD|VA)\b|maryland|(?<!west )virginia/i.test(loc.replace(/west virginia/ig, ''))) return false;
  return DMV.test(loc) || /\b(fully remote|remote[- ]first|distributed team|100% remote)\b/i.test(`${loc} ${e?.summary || ''}`);
}
/** Which acquisition track a firm belongs to: 't1' | 't2' | 't3' | null. */
export const trackFor = e => trackOfSegment(segmentOf(e?.industry, e?.summary), dmvOrRemote(e));
const crit = (e, re) => (e.breakdown || []).filter(c => re.test(c.key) || re.test(c.label || ''));

/** { status: 'in' | 'check' | 'out', reasons: [...] } */
export function buyBox(e) {
  const out = [], check = [];
  const own = String(e.ownership || '');
  const ownCrit = crit(e, /owner|independent|founder_owned|family/i);
  if (own && !INDEPENDENT.test(own) && OWNED_ELSEWHERE.test(own)) out.push(`Not independent: ${own.split(/[.;]/)[0].slice(0, 90)}`);
  else if (ownCrit.some(c => c.status === 'mismatch')) out.push(`Not independent: ${(ownCrit.find(c => c.status === 'mismatch').note || '').slice(0, 90)}`);
  else if (!INDEPENDENT.test(own) && !ownCrit.some(c => c.status === 'strong')) check.push('Ownership not confirmed');
  const sold = out.length ? null : soldOf(e);
  if (sold) out.push(`Already bought by another company: ${sold}`);
  const parent = out.length ? null : parentOf(e), buyer = acquirerOf(e);
  if (parent) out.push(`Not independent: part of a bigger company (${parent.replace(/\s+/g, ' ').slice(0, 80)})`);
  if (buyer) out.push('Buys other agencies itself: a competitor for deals, not a target (a partnership may still fit)');
  if (e.website !== undefined && !/^https?:|\.[a-z]{2,}/i.test(String(e.website || '')) && !realOwner(e)) check.push('Current owner unknown'); // no website and no named owner found
  const where = country(e);
  if (where === 'abroad') out.push(`Outside the US: ${String(e.location || e.domain || e.website).split(/[;(]/)[0].slice(0, 60)}`);
  else if (!where) check.push('US location not confirmed');
  const track = trackFor(e), SR = THESIS.sizeRules[track || 't2'], floor = track === 't3' ? 300 : 750;
  const n = headcount(e.size) || (e.sizeEstimate?.people ? { low: e.sizeEstimate.people, high: e.sizeEstimate.people, team: true } : null), sizeCrit = crit(e, /size|staff|ebitda|under_\d+/i);
  if (n?.team && (n.low < 10 || n.low > 300)) check.push(`Size not confirmed (their team page shows ${n.low} people)`);
  else if (n && n.low > 300) out.push(`Too large: about ${n.low}${n.high > n.low ? `–${n.high}` : ''} people`);
  // v13 floors per track: services firms need ~12 people for $750K; distributors fewer; Track 3 starts at $300K
  else if (n && n.high < SR.outBelow) out.push(`Too small for $${floor}K EBITDA: about ${n.high} ${n.high === 1 ? 'person' : 'people'}`);
  else if (n && n.high < SR.checkBelow) check.push(`May be under $${floor}K profit (about ${n.high} people)`);
  // a stated range that runs well past 300 people (e.g. a LinkedIn band of 201–500) may be too big
  else if (n && !n.team && n.high > 400) check.push(`May be too big (${n.low}–${n.high} people stated)`);
  else if (n == null && sizeCrit.some(c => c.status === 'mismatch') && !/unknown|not (found|stated)|unclear/i.test(sizeCrit.find(c => c.status === 'mismatch').note || '')) out.push(`Size outside the buy box: ${(sizeCrit.find(c => c.status === 'mismatch').note || '').slice(0, 90)}`);
  else if (n == null && !sizeCrit.some(c => ['strong', 'partial'].includes(c.status))) check.push('Size not confirmed');
  // run by a team, not one person: a personal brokerage or a one-person book is out; a firm named after its owner is checked
  const who = keyPerson(e);
  if (who?.out) out.push(who.text); else if (who) check.push(who.text);
  return out.length ? { status: 'out', reasons: out, track } : check.length ? { status: 'check', reasons: check, track } : { status: 'in', reasons: [], track };
}

// ---------- v10 (2026-11-30): end market, platform or add-on, a #2 in place, revenue model ----------
const PRODUCT = /consumer (brands?|products?|goods|packaged)|\bcpg\b|\bbrands\b|manufactur\w*|distribut(ors?|ion companies)|wholesal\w*|retailers?|food (and|&) beverage|\bf&b\b|beauty brands|apparel|industrial (companies|clients|firms)|product companies|importers?|\bplants\b|factor(y|ies)|suppliers|consumer goods|e-?commerce brands|private label/i;
const NOT_PRODUCT = /law firms?|healthcare (organi[sz]ations|providers|practices)|hospitals?|clinics?|dental|medical practices|physician|non-?profits?|government (agencies|clients)|municipal\w*|school districts?|universit(y|ies)|real estate|banks?\b|credit unions?|insurance (agencies|companies)|professional services firms|churches|restaurants?|hospitality|hotels?|software companies|saas companies|tech start-?ups|startups|accounting firms|property management/i;
const BROAD = /all industries|many industries|any industry|across industries|wide range of industries|every industry|businesses of all (sizes|kinds)|employers of all/i;
const MOSTLY = /\b(mostly|mainly|primarily|exclusively|only|specializ\w* in|focus(ed|es)? (on|exclusively on)|dedicated to|serv(e|es|ing) (only )?)\b[^.;]{0,50}/i;
/** Serves product companies (brands, manufacturers, distributors, wholesalers, retailers)? 'yes' | 'partly' | 'no' | 'unknown',
 *  from the firm's own words: its client list, case studies, summary and industry label. Tier-1 firms serve them by definition. */
export function endMarket(e, segment = null) {
  if (['yes', 'partly', 'no'].includes(e?.endMarket)) return e.endMarket;
  const clients = (e?.clientBook?.clients || []).map(c => typeof c === 'string' ? c : [c?.name, c?.industry, c?.note].filter(Boolean).join(' '));
  const text = [e?.industry, e?.summary, ...clients, ...((e?.verifiedFacts || []).map(x => x.text)), ...((e?.caseStudies || []).map(x => typeof x === 'string' ? x : x?.text))].filter(Boolean).join('. ');
  const p = PRODUCT.test(text), np = NOT_PRODUCT.test(text), broad = BROAD.test(text), m = text.match(MOSTLY);
  const mostlyProduct = !!m && PRODUCT.test(m[0]) && !NOT_PRODUCT.test(m[0]);
  if (p && (mostlyProduct || (!np && !broad))) return 'yes';
  if (p) return 'partly';
  if (np) return 'no';
  return ['retail_placement', 'marketplace', 'strategy'].includes(segment) ? 'yes' : 'unknown';
}
export const END_MARKET = { yes: 'Serves product companies: yes', partly: 'Serves product companies: partly', no: 'Serves product companies: no', unknown: 'Serves product companies: unknown' };

const NUMBER_TWO = /\b(president|general manager|\bgm\b|chief operating officer|\bcoo\b|managing director|vp,? (of )?(operations|delivery|client services)|vice president,? (of )?(operations|delivery|client services)|director of (operations|client services|delivery)|head of (operations|delivery|client services)|operations manager)\b/i;
const OWNER_TITLE = /owner|founder|\bceo\b|chief executive|principal|chair/i;
/** A named #2 who runs delivery (president, GM, COO…), who is not the owner: the person who can run it on day one. */
export function numberTwo(e) {
  const owner = String(realOwner(e) || '').toLowerCase();
  for (const c of e?.contacts || []) {
    const name = String(c?.name || '').trim(), title = String(c?.title || '');
    if (!name || !/\s/.test(name) || /unknown|not (found|named)/i.test(name) || /former|retired|\bex-|deceased/i.test(title)) continue;
    if (NUMBER_TWO.test(title) && !OWNER_TITLE.test(title) && name.toLowerCase() !== owner) return { name, title, from: 'team' };
  }
  const sig = (e?.timing?.signals || []).find(x => (x.key || x.signal) === 'second_in_command' && x.direction !== 'against');
  if (sig) return { name: null, title: null, text: sig.text, from: 'signal' };
  for (const t of (e?.verifiedFacts || []).map(x => x.text)) { const m = String(t || '').match(/\b([A-Z][a-z]+ [A-Z][a-z]+),? (is |serves as |as )?(the )?(president|general manager|coo|chief operating officer)\b/i); if (m && m[1].toLowerCase() !== owner) return { name: m[1], title: m[4], from: 'fact' }; }
  return null;
}

const RETAINER = /retainers?\b|monthly (fees?|retainers?|subscriptions?|services?|contracts?|billing|plans?)|recurring (revenue|fees|contracts|billing|services)|managed services? (agreements?|contracts?|plans?)|subscriptions?\b|per[- ]employee[- ]per[- ]month|\bpepm\b|annual (contracts|agreements|service agreements)|multi-?year contracts/i;
const COMMISSION = /commissions?\b|revenue share|share of (sales|revenue)|percentage of (sales|revenue)|paid on sales/i;
/** How the firm gets paid, from its own words: 'retainer' (retainer or monthly), 'commission' (commission or revenue share),
 *  or null. Renewals stay "check" until the books show them: "retainer clients" is not "recurring" until proven. */
export function revenueModel(e) {
  const text = [e?.industry, e?.summary, e?.revenueModel, ...((e?.verifiedFacts || []).map(x => x.text)), ...((e?.breakdown || []).filter(b => /revenue|recurring|retainer/i.test(`${b.key} ${b.label || ''}`) && b.status !== 'mismatch').map(b => b.note))].filter(Boolean).join(' ');
  const r = RETAINER.test(text), c = COMMISSION.test(text);
  const model = r ? 'retainer' : c ? 'commission' : null;
  return { model, label: r && c ? 'Retainer or monthly, plus commission' : r ? 'Retainer or monthly fees' : c ? 'Commission or revenue share' : 'Not stated', renewals: 'check' };
}
