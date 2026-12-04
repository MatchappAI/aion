// Outreach, end to end, inside AION: pick a firm (or person) from a search → AION gathers every signal it has →
// the AI writes a first email, two follow-ups, a letter, call notes and a contact-form message, each personal to them
// and built only from those signals → you edit and choose the sender → you approve each send → replies, bounces and
// opt-outs are picked up from Gmail → the deal pipeline moves. Nothing is ever sent without your explicit OK.
import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto';
import { readJson, writeJson } from '../fsafe.mjs';
import { runTools, parseJson } from '../search/runner.mjs';
import { THESIS, SUBSECTORS, SEGMENT, PRICE, DEAL_TERMS, PURPOSE_OVERRIDES } from '../thesis.mjs';
import '../private.mjs'; // AION's own price guide and playbook, when private/config.json is present
import { keyOf, known, dealOf, setStage } from '../search/memory.mjs';
import { firmCore, siteOf } from '../search/resolve.mjs';
import { warm } from '../search/contacts.mjs';
import { segOf } from '../search/timing.mjs';
import { scans as brandScans } from '../search/radar.mjs';
import * as gmail from './gmail.mjs';
import { siteContacts } from './sitecontacts.mjs';
import { rankOne, ownerOf } from '../search/rank.mjs';
import { profileSignals } from '../search/founder.mjs';

let FILE = null;
// your sending accounts come from .env (AION_SENDERS=first@x.com,second@y.com; the first is the default), never from the code
const SENDERS = () => String(process.env.AION_SENDERS || '').split(',').map(x => x.trim().toLowerCase()).filter(x => /@/.test(x));
const DEFAULTS = { funding: 'investor equity raised for each deal, a seller note if the owner wants one and, where it fits, commercial financing against the business’s own assets', background: 'I founded a physical-product company and hold a patent on its product; since then I have worked in private equity value creation and AI implementation, and in consulting on operations and growth. I am building AION as a people-first, AI-native, long-term holding company.', get defaultSender() { return SENDERS()[0] || ''; }, get senders() { return SENDERS(); }, name: process.env.AION_NAME || '', title: 'Founder, AION', phone: '', signature: '', address: '', dailyCap: 45, dailyLimit: 45, followUpDays: [4, 10], legalName: 'AION', governingLaw: 'Virginia', tz: 'America/New_York', hours: [9, 17], callMinutes: 30 };
let DB = { settings: { ...DEFAULTS }, items: [], suppress: [], suppressDomains: [] };
// Opt-outs: the exact address, and the firm's own domain too (so a note to info@ or a newly found address at the
// same firm is blocked). Free mail domains (gmail.com…) are never blocked as a whole.
const FREE_MAIL = /^(gmail|googlemail|yahoo|ymail|hotmail|outlook|live|msn|aol|icloud|me|mac|proton|protonmail|pm|gmx|mail|zoho|yandex|comcast|verizon|att|sbcglobal|bellsouth|cox|charter)\.[a-z.]+$/i;
const domainOfEmail = a => String(a || '').toLowerCase().split('@')[1] || '';
const domainOfSite = w => String(w || '').trim().replace(/^https?:\/\//i, '').replace(/^www\./i, '').split(/[/?#\s]/)[0].toLowerCase();
export function isSuppressed(addr, website = '') {
  const a = String(addr || '').toLowerCase(), doms = DB.suppressDomains || [];
  return DB.suppress.includes(a) || (!!domainOfEmail(a) && doms.includes(domainOfEmail(a))) || (!!domainOfSite(website) && doms.includes(domainOfSite(website)));
}
function suppress(it) {
  DB.suppress = [...new Set([...DB.suppress, String(it.to || '').toLowerCase()].filter(Boolean))];
  const ds = [domainOfEmail(it.to), domainOfSite(it.website)].filter(d => d && d.includes('.') && !FREE_MAIL.test(d));
  DB.suppressDomains = [...new Set([...(DB.suppressDomains || []), ...ds])];
}
export function initOutreach(dir) {
  fs.mkdirSync(dir, { recursive: true }); FILE = path.join(dir, 'outreach.json');
  // a damaged file is read from its .bak copy; with neither readable AION refuses to start rather than start empty
  // (an empty start would overwrite outreach history and the do-not-contact list on the next save)
  const j = readJson(FILE, null, { strict: true }); if (j) DB = { ...DB, ...j, suppressDomains: j.suppressDomains || [], settings: { ...DEFAULTS, ...(j.settings || {}) } };
  // signals saved before Nov 17 could read "Names [object Object] as a client": drop those lines once (they also fed the AI)
  { let fixed = 0; for (const it of DB.items || []) { const n = (it.signals || []).length; it.signals = (it.signals || []).filter(x => !/\[object Object\]/.test(String(x?.text || ''))); fixed += n - it.signals.length; } if (fixed) save(); }
  gmail.initGmail(dir);
}
const save = () => writeJson(FILE, DB, { indent: 1 });
const now = () => new Date().toISOString();
const id = () => 'o' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const daysSince = iso => iso ? Math.floor((Date.now() - Date.parse(iso)) / 86_400_000) : null;
const addDays = (iso, n) => new Date(Date.parse(iso) + n * 86_400_000).toISOString();
// a follow-up that would fall on a weekend waits for Monday
const weekday = iso => { const d = new Date(iso), day = new Date(d.toLocaleString('en-US', { timeZone: DB.settings?.tz || 'America/New_York' })).getDay(); return day === 6 ? addDays(iso, 2) : day === 0 ? addDays(iso, 1) : iso; };
// one send at a time per outreach and kind: a double click or a second tab can never send the same email twice
const SENDING = new Set();
// …and one send at a time overall, so two sends to different firms can't both slip under today's limit
let CHAIN = Promise.resolve();
async function once(key, fn) {
  if (SENDING.has(key)) throw new Error('This is already being sent. Wait a moment and refresh.');
  SENDING.add(key);
  try { const run = CHAIN.then(fn, fn); CHAIN = run.catch(() => {}); return await run; } finally { SENDING.delete(key); }
}
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

// senders and name fill in from .env when they are not set yet (a fresh install, or .env loaded after start)
export const settings = () => { const st = DB.settings; if (!st.senders?.length) st.senders = SENDERS(); if (!st.defaultSender) st.defaultSender = st.senders[0] || ''; if (!st.name) st.name = process.env.AION_NAME || ''; return st; };
export function setSettings(p) {
  const s = DB.settings, str = (v, n) => String(v ?? '').slice(0, n);
  // a typo is refused, never turned into 1 (a follow-up the next day, or one email a day)
  const cap = p.dailyCap === undefined ? null : Number(p.dailyCap), days = Array.isArray(p.followUpDays) ? p.followUpDays.map(n => n === null || n === '' ? NaN : Number(n)) : null;
  if (cap !== null && !(Number.isFinite(cap) && cap >= 1 && cap <= 100)) throw new Error('Emails a day must be a number from 1 to 100.');
  if (days && (!days.length || days.length > 2 || days.some(n => !Number.isInteger(n) || n < 1 || n > 60) || new Set(days).size !== days.length)) throw new Error('Follow-up days must be one or two different whole numbers from 1 to 60, e.g. 4, 10.');
  const capAll = p.dailyCapAll === undefined || p.dailyCapAll === '' ? null : Number(p.dailyCapAll);
  const lim = p.dailyLimit === undefined || p.dailyLimit === '' ? null : Number(p.dailyLimit);
  if (lim !== null && !(Number.isInteger(lim) && lim >= 1 && lim <= 100)) throw new Error('Emails a day across all inboxes must be a whole number from 1 to 100.');
  if (capAll !== null && !(Number.isInteger(capAll) && capAll >= 0 && capAll <= 200)) throw new Error('Limit across all inboxes must be a whole number from 0 (no limit) to 200.');
  if (p.callMinutes !== undefined) s.callMinutes = [15, 20, 30, 45, 60].includes(+p.callMinutes) ? +p.callMinutes : 30;
  if (p.signature !== undefined) s.signature = str(p.signature, 1000);
  if (p.address !== undefined) s.address = str(p.address, 300);
  if (p.funding !== undefined) s.funding = str(p.funding, 200);
  if (p.background !== undefined) s.background = str(p.background, 300);
  if (p.defaultSender !== undefined) s.defaultSender = str(p.defaultSender, 200).toLowerCase();
  for (const k of ['name', 'title', 'phone', 'legalName', 'governingLaw']) if (p[k] !== undefined) s[k] = str(p[k], 120);
  if (cap !== null) s.dailyCap = Math.round(cap);
  if (capAll !== null) s.dailyCapAll = capAll;
  if (lim !== null) s.dailyLimit = lim;
  if (days) s.followUpDays = days.map(Math.round).sort((a, b) => a - b);
  save(); return s;
}

// ---------- 1. every signal AION has on this firm or person ----------

const clean = t => String(t ?? '').replace(/\s+/g, ' ').trim();
// someone who no longer runs the firm (died, retired, left) is never the owner or the person a note is addressed to
export const GONE = /deceased|died|passed away|\bthe late\b|estate of|emerit|retired|former|\bex-/i;
const realName = n => n && !/surname not found|unknown|not (found|named)/i.test(n) && !GONE.test(n) ? n : null;
export function signalsFor(s, e) {
  const out = [], add = (kind, text, source = null) => { const t = clean(text); if (t && t.length > 3 && !out.some(x => x.text === t)) out.push({ id: `s${out.length + 1}`, kind, text: t.slice(0, 400), source }); };
  const cand = s.mode === 'candidate';
  // the recent, sourced signs that make this firm a strong fit come first, newest first: the email opens on one of them
  if (s.mode === 'target') { try { for (const x of rankOne(e).strength?.counted || []) add('recent', `${x.label}: ${x.text}${x.date ? ` (${x.date})` : ''}`, x.url); } catch {} }
  for (const x of profileSignals(e.founderProfile)) add(x.kind, x.text, x.source); // founder research: sourced facts only, never its hypotheses
  if (cand) { add('who', `${e.name}${e.title ? `, ${e.title}` : ''}${e.employer ? ` at ${e.employer}` : ''}`); add('where', e.location); }
  else {
    add('company', `${e.company}${e.industry ? `: ${e.industry}` : ''}`, e.website || null);
    add('where', e.location);
    if (e.founded && /^\d{4}$/.test(String(e.founded))) add('history', `Founded in ${e.founded} (${new Date().getFullYear() - +e.founded} years in business)`);
    if (e.ownership && !/unknown/i.test(e.ownership)) add('ownership', `Ownership: ${e.ownership}`);
    if (e.size && !/unknown|not stated/i.test(e.size)) add('size', `Size: ${e.size}`);
    const owner = realName(e.owner) || (e.contacts || []).map(c => realName(c.name) && !GONE.test(c.title || '') && /owner|founder|president|ceo|principal|partner/i.test(c.title || '') ? `${c.name} (${c.title})` : null).find(Boolean);
    if (owner) add('owner', `Owner or leader: ${owner}`);
    else if (e.owner && GONE.test(e.owner)) add('owner', `Earlier owner: ${e.owner}. The current owner is not known: do not address or name anyone as the owner.`);
  }
  for (const f of e.verifiedFacts || []) add('fact', f.text, f.url);
  if (!cand && s.mode === 'target') { const b = brandsFor(segOf(e)); if (b) add('brands', b); }
  for (const f of e.signalsVerified || []) add('signal', f.text, f.url);
  const said = new Set(out.filter(x => x.kind === 'recent').map(x => x.source)); // a recent sign already listed is not repeated
  for (const t of e.timing?.signals || []) if (!(t.url && said.has(t.url))) add('timing', `${t.text || t.label}${t.date ? ` (${t.date})` : ''}`, t.url || null);
  for (const r of e.radar || []) add(r.direction === 'info' ? 'record' : 'radar', `${r.text}${r.date ? ` (${r.date})` : ''}`, r.url || null);
  for (const c of (e.clientBook?.clients || []).slice(0, 6)) { const who = typeof c === 'string' ? c : c?.name || c?.company || ''; if (who) add('client', `Names ${who} as a client on its own site`, c?.url || null); }
  for (const b of (e.breakdown || []).filter(x => x.status === 'strong')) add('fit', `${b.label}: ${b.note || 'strong match'}`);
  for (const l of e.leadershipChanges || []) add('leadership', l.text || l, l.url || null);
  if (e.successorNamed && !/unknown|no/i.test(e.successorNamed)) add('succession', `Successor: ${e.successorNamed}`);
  if (e.angle) add('angle', `AION's angle: ${e.angle}`);
  if (e.summary) add('summary', e.summary);
  if (e.concern) add('unknown', `Still unknown: ${e.concern}`);
  const k = known(s, e); if (k) add('history', `Seen in ${k.searches} other AION search${k.searches === 1 ? '' : 'es'} since ${String(k.firstSeen).slice(0, 10)}`);
  const w = warm(s.mode, e); if (w) add('warm', `${w.you ? 'You are connected to them directly' : `You know ${w.count} ${w.count === 1 ? 'person' : 'people'} there: ${w.people.slice(0, 3).map(p => p.name).join(', ')}`} (your LinkedIn contacts)`);
  const d = dealOf(s, e); if (d?.stage) add('deal', `Deal stage: ${d.stage} since ${String(d.history.at(-1)?.at || '').slice(0, 10)}`);
  return out.slice(0, 40);
}

// which address reaches the owner: a named person, then a general inbox; never orders, support, billing or careers
const NOT_OWNER = /^(orders?|order-?support|support|help|helpdesk|billing|invoices?|accounts?|accounting|ap|ar|payments?|careers?|jobs|hr|recruit\w*|resumes?|press|media|pr|marketing|returns|shipping|customerservice|service|cs|privacy|legal|compliance|abuse|webmaster|admin|it|tech|sales-?ops|wholesale)@/i;
const GENERAL = /^(info|hello|hi|contact|office|team|inquir\w*|enquir\w*|general|partners?|partnerships?|bd|growth|sales|ceo|founder|owner|president)@/i;
/** The owner's name for an outreach item: saved at creation, else read from its "Owner or leader" signal. */
export function ownerName(it) {
  if (it.owner !== undefined) return it.owner;
  const sig = (it.signals || []).find(x => x.kind === 'owner')?.text || '';
  const m = sig.match(/Owner or leader:\s*([^(;,]+)/); const n = m ? m[1].trim() : '';
  return /died|deceased|late |estate|unknown/i.test(sig) || n.split(/\s+/).length < 2 ? null : n;
}
// words that tell a reader the firm may be sold: never in a note staff can read
export const SALE_TALK = /\b(acquir\w*|buy(ing|out)?|bought|purchas\w*|sell(ing)?|sale|majority|minority|stake|ownership|owner-?ship|invest\w*|succession|exit|merger|deal)\b/i;
const SALE = new Set(['full', 'majority', 'sale', 'both']); // 'both' and 'sale' are older saved pitches, both treated as a buyout
/** Is this address safe for this pitch? A sale note must reach the owner, never a shared inbox or an employee. */
export function addressCheck(it) {
  const to = String(it.to || '').toLowerCase(), local = to.split('@')[0] || '';
  if (!to || it.mode !== 'target') return { block: null, warn: null };
  const sale = SALE.has(it.pitch);
  const shared = (GENERAL.test(to) && !/^(ceo|founder|owner|president)@/.test(to)) || NOT_OWNER.test(to); // owner@ / founder@ reach the owner
  if (shared) return sale ? { block: `${to} is a shared inbox that staff may read. A note about selling the firm should reach only the owner: mail the letter, or find the owner’s own email.`, warn: null }
    : { block: null, warn: `${to} is a shared inbox. Fine for a partnership note, but it may not reach the owner.` };
  const owner = ownerName(it);
  if (owner && /^[a-z][a-z.\-_]{1,30}$/.test(local) && !/^(ceo|founder|owner|president)$/.test(local)) {
    const [first, ...rest] = owner.toLowerCase().replace(/[^a-z\s-]/g, '').split(/\s+/), last = rest.at(-1) || '';
    const flat = local.replace(/[.\-_]/g, '');
    const mine = (first && flat.includes(first)) || (last && last.length > 2 && flat.includes(last)) || (first && last && (flat === first[0] + last || flat === first + last[0] || flat === first[0] + last[0]));
    if (!mine) return sale ? { block: `${to} looks like someone other than the owner (${owner}). A note about selling the firm should go only to the owner: find their email, or mail the letter.`, warn: null }
      : { block: null, warn: `${to} looks like someone other than the owner (${owner}).` };
  }
  return { block: null, warn: null };
}
export const emailRank = x => (x.name ? 0 : GENERAL.test(x.email) ? 1 : NOT_OWNER.test(x.email) ? 9 : 2);
export const bestEmail = list => [...(list || [])].filter(x => emailRank(x) < 9).sort((a, b) => emailRank(a) - emailRank(b))[0] || null;
/** Who to write to: verified emails first, then named people; never a guessed address (bestEmail callers pass confirmed ones only). */
// What the brand demand radar can honestly back up: how many brands recently did something that usually means they need
// this segment's help. Never names a brand (they are not AION clients). No recent scan, no signal, so drafts promise nothing.
const NEEDS = { retail_placement: ['retail_launch', 'funding', 'new_leader'], marketplace: ['marketplace_launch', 'funding'], strategy: ['retail_launch', 'marketplace_launch', 'funding', 'new_leader'] };
export function brandsFor(segment) {
  let scan; try { scan = brandScans()[0]; } catch { return null; }
  if (!scan || Date.now() - Date.parse(scan.at) > 90 * 864e5) return null;
  const want = NEEDS[segment] || NEEDS.strategy, n = (scan.items || []).filter(x => want.includes(x.what)).length;
  return n >= 3 ? `AION's brand demand radar found ${n} consumer brands in the last ${scan.days || 60} days that just launched at a retailer, on a marketplace, raised money or hired a sales leader, the kind of brand that hires firms like this one (brand names are not to be shared).` : null;
}

export function contactsFor(e) {
  const emails = (e.contactInfo || []).filter(c => c.kind === 'email' && /@/.test(c.value)).map(c => ({ name: c.person && c.person !== 'Company' ? c.person : null, email: c.value.trim().toLowerCase(), verified: !!c.verified, url: c.url })).sort((a, b) => emailRank(a) - emailRank(b));
  const people = (e.contacts || []).filter(c => realName(c.name) && !GONE.test(c.title || '')).map(c => ({ name: c.name, title: c.title || '', url: c.url }));
  const other = (e.contactInfo || []).filter(c => c.kind !== 'email').map(c => ({ kind: c.kind, value: c.value, url: c.url }));
  return { emails, people, other };
}

// ---------- 2. the drafts ----------

// What each message must get across. Neutral defaults here; AION's own wording comes from private/config.json.
const PURPOSE_DEFAULT = {
  target: 'introduce AION as a long-term buyer of firms like theirs, and ask for a short call with the owner',
  client: 'say you are genuinely intrigued by one recent, specific thing this company did, share your background line, and ask whether they would ever be open to selling or partnering; ask for a short call',
  full: 'make clear AION would like to buy the whole firm when the owner is ready, connect it to the specific sign in their story that makes this timely, in respectful words, and ask for a short, private call',
  majority: 'make clear AION would like to buy more than half of the firm while the owner keeps the rest and keeps running it; connect it to a specific sign that they are still building; ask for a short call',
  partner: 'this firm has said in its own words that it wants a growth partner or investor: answer that ask directly, referring to what they said; say honestly that AION is building a long-term group of firms like theirs that it may want to invest in or buy one day, and ask for a short call with the owner',
  candidate: 'say you are genuinely intrigued by one recent, specific thing this person did, share your background line, and ask whether they would be open to a conversation about partnering or working together as AION builds its group; never invent a role or job title'
};
const PURPOSE = new Proxy(PURPOSE_DEFAULT, { get: (o, k) => PURPOSE_OVERRIDES[k] || o[k] });
// the writer is one person: "AION would buy" in a goal reads "I would buy"
const asMe = t => String(t || '').replace(/\bAION's\b/g, 'my').replace(/\bAION\b/g, 'I').replace(/\bI is\b/g, 'I am').replace(/\bI has\b/g, 'I have');
export const draftPrompt = (mode, who, signals, me, sub, lean, avoid = [], { type = null, variant = null } = {}) => `You are writing outreach for ${me.name}. WHO THEY ARE: one person who wants to buy a firm like this one and run it for the long term (never to resell it), and who has not bought a firm yet. Write as "I". Never name AION or mention a holding company, fund, group or portfolio.${sub ? ` The firm's field: ${sub}.` : ''}
Goal: ${asMe(type === 'C' ? `ask, without presuming anything, whether ${lean === 'majority' ? 'they would ever consider bringing in a long-term owner for part or all of the firm while they keep running it' : 'they would ever be open to talking about the long-term ownership of the firm'}. No deal terms, no cash or percentages, no promises about what would stay: those come later, in conversation` : (mode === 'target' && ['partner', 'full', 'majority'].includes(lean) ? PURPOSE[lean] : lean === 'both' || lean === 'sale' ? PURPOSE.full : PURPOSE[mode]) || PURPOSE.target)}.
Today is ${new Date().toISOString().slice(0, 10)}. Write dates as month and year ("in September 2025"), never "last September" or "this July".
${type && TYPES[type] ? `Kind of note (${type}, ${TYPES[type].label}): ${asMe(TYPES[type].goal)}\n` : ''}${variant ? `Angle to test: ${variant.proposition === 'stewardship' ? 'what kind of long-term owner you would be for their people and clients' : 'why their specific work is the kind of firm you want to own'}.\n` : ''}Recipient: ${who}.
${me.background ? `About ${me.name} (true; the only background you may state, never claim more): ${me.background}\nUse at most ONE short clause of it, only the part that connects to this recipient (e.g. the patented product company for a firm that serves product brands, the AI work for a firm that talks about AI), worded freshly; leave it out if nothing connects.\n` : ''}
SIGNALS (everything known about them; each has an id; dates are year-month; kind "recent" = the strongest recent signs):
${signals.map(x => `[${x.id}] (${x.kind}) ${x.text}`).join('\n')}

VOICE (most important)
- Sound like one person writing a quick note to another, not like AI or marketing. Plain words, contractions, short sentences, one idea per sentence. Read it aloud: if it sounds like a template or a LinkedIn post, rewrite it.
- Open with the most recent dated thing about THEM (prefer kind "recent", then the newest date), said simply, with real interest: what caught your eye and why it matters to you. Never a generic compliment.
- Warm and respectful, a little personal (why you are writing to them, specifically), never gushing, never salesy.
- No em dashes (—), no semicolons, no bullet points or bold in emails, no exclamation marks, no rhetorical questions, no lists of three adjectives.
- Never use these words or phrases: "I came across", "I noticed", "caught my eye", "stuck with me", "stood out", "I wanted to reach out", "reaching out", "I hope this finds you well", "hope you're well", "impressive", "truly", "genuinely impressed", "resonate", "delve", "journey", "landscape", "leverage", "synergy", "excited to", "thrilled", "game-changer", "innovative", "passionate", "at the intersection of", "in today's", "fast-paced", "touch base", "circle back", "just following up", "close the loop", "no pressure", "take some money off the table", "a long-term home", "buy to keep, never to resell", "back-office help", "AI tools that cut", "share in what you build next".

RULES
- Extremely personal: if a sentence would still make sense with another name swapped in, rewrite it.
- The Goal says what they must understand, not the words to use. Propose it clearly and plainly in one or two sentences, tied to their situation and the recent sign.
- Say who you are in one short, natural line, in the first person; never open with "I'm ${me.name}". Keep the honest fact that you have not bought a firm yet, in natural words. Never name AION.
- Compelling: give one concrete, true reason the conversation is worth THEIR time, drawn from the signals (what it could mean for their clients, team or next step), never a general pitch about AION.
- One clear ask that fits them: the closing question names something specific to them (their retailer, launch, service, city or what they said) and is phrased differently from every earlier email shown below; never the stock "Would you be open to a 15–20 minute call?" and never "long-term ownership of <firm>" as a stock phrase.
- If a signal says the founder or owner died: write to the person running it now, never to or about the founder as if alive. At most one short, plain line of sympathy, never in a subject, never the first sentence, never tied to the offer; no pressure and no urgency.
- Each message uses a different detail from the signals: the follow-ups and the letter must not repeat the email's opening fact.
${mode === 'target' ? `- Tailored to the offer: make the Goal's offer (and only that offer) feel built for this firm: their segment, their kind of clients or retailers/marketplaces, and the recent sign that makes it fit now. Never a template sentence.
- Buyout or partnership, never blurred: for a full buyout or a majority stake, say plainly that AION would buy all or most of the firm; never call it a partnership or AION a "partner" (not in the subject either). Only a partnership Goal may use the word partner.
- Never mention layoffs, staff cuts, headcount or what happens to the team's jobs in the email, follow-ups or form. Only the call notes may hold one line to use if they ask: AI is used to help the team carry more work, and keeping the team is the plan.
- Brand introductions: mention that AION can introduce brands that need help ONLY if a signal of kind "brands" exists, and never name a brand.
` : ''}- Use ONLY facts in the SIGNALS and the background line. Never invent numbers, names, clients, dates, compliments, roles or mutual connections. If a signal says something is unknown, do not guess it.
- Honest: never say or imply you already own, run, have bought or have invested in any firm (no "we own", "our firms", "our portfolio").
- Brand introductions: offer them only if a signal of kind "brands" exists; never write "I track brands that just launched" or similar otherwise.
- Never mention scores, AION's internal research, "signals", radar or that you looked them up in a tool.
- email: subject 2–6 plain words, genuinely interesting, no colon; body ${variant?.length === 'moderate' ? '90–110' : variant?.length === 'concise' ? '60–80' : '60–110'} words. It must answer, briefly: why this person, what specifically caught your attention, why AION could be relevant, and why a conversation is worth their time. End with ONE simple question that is easy to answer in a line. No calendar links. No signature (added after).
- followup1 (sent if no reply after a few days): 25–50 words, one new specific detail, same thread.
- followup2 (last one): 20–35 words, kind and easy to say no to.
- letter: a printed letter, 120–180 words, warmer and fuller.${mode === 'target' && me.funding && lean !== 'partner' ? ` It may say in one plain sentence how a deal would be paid for: ${me.funding}. Never claim money is already committed.` : ''}
- call: 4–6 short bullet points to say on a phone call, plus 2 questions to ask.${mode === 'target' && me.funding && lean !== 'partner' ? ` If the owner asks how a deal is paid for: ${me.funding} (never claim money is already committed).` : ''}
- form: a discreet note for their website contact form or a shared inbox (info@), which staff may read: 40–70 words plus a subject under 6 words (e.g. "For Aaron"). Address the owner by name, open with one specific recent detail, ask for 15 minutes with them or their direct email. NEVER mention buying, selling, ownership, investors, succession or AION's plans; nothing a staff member could read as the firm being sold.
- For each, list the signal ids you used.
${avoid.length ? `\nEMAILS ALREADY WRITTEN TO OTHER FIRMS (do not reuse any of their sentences, openings, asks or phrasing; this owner may compare notes):\n${avoid.map((t, i) => `--- ${i + 1}\n${t}`).join('\n')}\n` : ''}
Return JSON only:
{"email":{"subject":"","body":"","used":[]},"followup1":{"body":"","used":[]},"followup2":{"body":"","used":[]},"letter":{"body":"","used":[]},"call":{"body":"","used":[]},"form":{"subject":"","body":"","used":[]},"why":"<one line: why this message fits them>"}`;

// phrases that make a note read as AI or marketing: flagged so you can fix them before sending
export const AI_TELLS = /\b(i came across|i noticed|caught my eye|stuck with me|stood out|i wanted to reach out|reaching out|hope this (email |note )?finds you|hope you('| a)re (doing )?well|impressive|truly|resonat\w*|delve|journey|landscape|leverag\w*|synerg\w*|excited to|thrilled|game[- ]changer|innovative|passionate|at the intersection of|in today'?s|fast[- ]paced|touch base|circle back|just following up|close the loop|no pressure)\b/gi;
export function aiTells(text) {
  const t = String(text || ''), out = new Set();
  for (const m of t.match(AI_TELLS) || []) out.add(`sounds like AI: “${m.toLowerCase()}”`);
  if (/—/.test(t)) out.add('sounds like AI: em dash (—)');
  if (/\bAION\b/.test(t)) out.add('names AION (notes are written as you, without the company name)');
  if ((t.match(/!/g) || []).length) out.add('sounds like AI: exclamation mark');
  return [...out];
}

/** Numbers, years and capitalised names in a draft that no signal contains: shown as "check this" before sending. */
export function unsupported(text, signals, me) {
  const pool = (signals.map(s => s.text).join(' ') + ' ' + [me.name, me.title, me.phone, me.background, 'AION'].join(' ')).toLowerCase().replace(/(\d)\+/g, '$1');
  const out = new Set();
  // the ask itself ("a 15-minute call", "this week") is ours, not a claim about them
  const said = String(text).replace(/\b\d+(\s*(–|-|to|or)\s*\d+)?[\s-]*(minutes?|mins?|hours?)\b/gi, '');
  for (const m of said.match(/\$?\d[\d,.]*(?:\s?(?:%|k\b|m\b|million\b|years?\b))?/gi) || []) { const v = m.trim().replace(/[.,]$/, ''); const bare = v.toLowerCase().replace(/^\$/, ''); if (v.length > 1 && !pool.includes(bare) && !pool.includes(bare.split(/\s/)[0] + ' ')) out.add(v); }
  for (const m of String(text).match(/(?<![.!?][ \t])(?<!^)\b[A-Z][a-z]+(?:[ \t][A-Z][a-z]+)+/gm) || []) { const n = m.replace(/^(For|The|And|But|With|At|In|On|Our|Your|From|To|If|When|As|So|Since|After|Before|Here|Bringing|Thanks)[ \t]+/, ''); if (!/[ \t]/.test(n)) continue; const l = n.toLowerCase(), sing = l.replace(/s\b/g, ''); if (!pool.includes(l) && !pool.includes(sing)) out.add(n); }
  // things AION must never claim or raise in outreach: owning firms today, and layoffs
  if (/\bwe (own|run|have (bought|acquired|invested))\b|\bwe are (the )?(permanent |long-term )*owners? of\b|\bour (firms|portfolio|portfolio companies|group of firms)\b/i.test(text)) out.add('“we own…”: AION has not bought a firm yet');
  if (/staff cuts?|layoffs?|lay off|headcount|cut (staff|jobs)/i.test(text)) out.add('mentions layoffs or headcount');
  return [...out].slice(0, 8);
}

export function footer(me, kind) {
  const sig = me.signature?.trim() || [me.name, /\bAION\b/.test(me.title || '') ? '' : me.title, me.phone].filter(Boolean).join('\n');
  // US law for commercial email: say who you are, give a postal address, and an easy way to opt out.
  const legal = kind === 'email' ? `\n\n${me.address ? `${me.address}\n` : ''}If you'd rather not hear from me, just reply "no thanks" and I won't write again.` : '';
  return `\n\n${sig}${legal}`;
}

// Drafts are written two at a time, so writing for many firms at once doesn't start dozens of AI runs.
export const PITCHES = ['full', 'majority', 'partner', 'both', 'sale']; // pick list shows full, majority, partner; the last two are older saved values
const QUEUE = []; let active = 0;
function enqueue(fn) { QUEUE.push(fn); pump(); }
function pump() { while (active < 2 && QUEUE.length) { const fn = QUEUE.shift(); active++; Promise.resolve().then(fn).catch(() => {}).finally(() => { active--; pump(); }); } }

// ---------- personal, not a template ----------
const words = t => String(t || '').toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean);
const runs = (t, n = 7) => { const w = words(t), out = new Set(); for (let i = 0; i + n <= w.length; i++) out.add(w.slice(i, i + n).join(' ')); return out; };
/** Sentences in `text` that share a 7-word run with any of `others` (emails to other firms). The honest status line is allowed. */
export function sharedLines(text, others, allow = []) {
  const pool = new Set(); for (const o of others) for (const r of runs(o)) pool.add(r);
  const ok = new Set(); for (const a of allow) for (const r of runs(a)) ok.add(r);
  return String(text || '').split(/(?<=[.!?])\s+|\n+/).map(x => x.trim()).filter(x => [...runs(x)].some(r => pool.has(r) && !ok.has(r)));
}
const draftText = d => d ? Object.values(d).filter(Boolean).map(x => `${x.subject || ''}\n${x.body || ''}`).join('\n') : '';
const othersFor = it => DB.items.filter(x => x.id !== it.id && x.mode === it.mode && x.drafts).sort((a, b) => String(b.created).localeCompare(String(a.created)));
/** Every check on one draft: facts not found about them, and lines that also appear in an email to another firm. */
export function checkDraft(it, d, otherText = othersFor(it).map(x => draftText(x.drafts))) {
  const t = `${d.subject || ''}\n${d.body || ''}`, me = DB.settings || {};
  return [...unsupported(t, it.signals || [], me), ...aiTells(t), ...(it.mode === 'target' ? sharedLines(t, otherText, [THESIS.status, me.name || '', me.title || '']).slice(0, 3).map(x => `Also in an email to another firm: “${x.slice(0, 90)}”`) : [])];
}

/** Creates the outreach for one result and writes every draft. Long-running: the item shows "Writing" until done. */
// A explicit seller · B owner publicly exploring succession · C no confirmed interest · D asked for a growth partner · E marketed (broker)
export const TYPES = {
  A: { label: 'Said they want to sell', goal: 'They have said they want to sell. Refer to what they said, simply. Say what kind of owner AION would be for this firm and ask for a first conversation.' },
  B: { label: 'Exploring succession', goal: 'They have publicly talked about succession or stepping back. Acknowledge it lightly, without presuming their plans, and ask whether a conversation about AION as the long-term owner would be useful.' },
  C: { label: 'No sale interest known', goal: 'Nothing says they want to sell. Never assume they want to sell or retire. Ask one respectful question: would they ever be open to talking about long-term ownership of the firm.' },
  D: { label: 'Asked for a growth partner', goal: 'They asked for a growth partner or investor. Answer that ask directly and ask what kind of partner they want.' },
  E: { label: 'Marketed (listed or broker)', goal: 'The firm is marketed for sale. Write as a serious, prepared buyer: say who AION is in one line, why this firm fits, and ask for the teaser and a call with the owner. Keep it short and businesslike.' },
};
export function typeOf(e, lean) {
  const R = rankOne(e);
  if (R.marketed || e.listed) return 'E';
  if (lean === 'partner') return 'D';
  const c = R.scores?.intent?.category;
  return c === 'confirmed' ? 'A' : c === 'documented' ? 'B' : 'C';
}
// small, comparable tests: each new first email alternates length and proposition, so results can be compared fairly
const VARIANTS = [{ length: 'concise', proposition: 'stewardship' }, { length: 'moderate', proposition: 'fit' }, { length: 'concise', proposition: 'fit' }, { length: 'moderate', proposition: 'stewardship' }];
function nextVariant() { DB.variantN = (DB.variantN || 0) + 1; return VARIANTS[(DB.variantN - 1) % VARIANTS.length]; }

export async function createDraft({ s, e, pitch = null, model, cwd, engineFn = runTools }) {
  const prev = DB.items.find(x => x.search === s.id && x.entity === e.id && x.phase !== 'finished');
  if (prev?.phase === 'failed') return rewrite(prev.id, { s, model, cwd, engineFn });
  if (prev) throw new Error('Outreach for this already exists. Open it from the list.');
  // the same firm found by another search: one owner never gets two first emails
  const k = keyOf(s.mode, e), dom = domainOfSite(e.website);
  // also a name variant ("RMW Commerce" vs "RMW Commerce Consulting") when either copy has no real website of its own
  const core = s.mode === 'target' ? firmCore(e.company) : '', ownDom = s.mode === 'target' ? siteOf(e) : '';
  const twin = DB.items.find(x => x.phase !== 'finished' && x.mode === s.mode && ((k && x.key === k) || (dom && domainOfSite(x.website) === dom) || (core && firmCore(x.name) === core && (!ownDom || !siteOf({ website: x.website, company: x.name })))));
  if (twin) throw new Error(`You already have outreach to ${twin.name} (from another search). Open it from the list.`);
  if (s.mode === 'target' && dom && (DB.suppressDomains || []).includes(dom)) throw new Error(`Someone at ${e.company || dom} asked not to be contacted, so AION won’t write to this firm.`);
  const signals = signalsFor(s, e), c = contactsFor(e), me = settings();
  const name = s.mode === 'candidate' ? e.name : e.company;
  // an address no one checked (a paid-data guess, or a likely format) is never picked for you
  const to = bestEmail((c.emails || []).filter(x => !x.likely && x.verified !== false));
  // what to propose: a partnership when the firm's signs point to growing with help, otherwise long-term ownership
  // sale, partnership, or both (their signs point both ways: ask which they prefer), from the owner ranking
  const RK = s.mode === 'target' ? rankOne(e) : null, lean = !RK ? null : RK.offer;
  // the kind of note (A–E), from the evidence: it changes the opening, what AION offers and the ask
  const type = s.mode !== 'target' ? null : typeOf(e, lean);
  const it = { id: id(), segment: s.mode === 'target' ? segOf(e) : null, type, variant: s.mode === 'target' ? nextVariant() : null, mode: s.mode, search: s.id, entity: e.id, key: keyOf(s.mode, e), name, website: e.website || '', created: now(), phase: 'writing', status: 'Writing the drafts', pitch: s.mode === 'target' ? (PITCHES.includes(pitch) ? (pitch === 'sale' ? 'full' : pitch) : lean || 'majority') : null, sender: me.defaultSender, to: to?.email || '', owner: s.mode === 'target' ? ownerOf(e) : null, toName: to?.name || (s.mode === 'target' ? ownerOf(e) : null) || c.people.find(p => !GONE.test(`${p.name} ${p.title || ''}`))?.name || '', contacts: c, signals, drafts: null, messages: [], log: [{ at: now(), text: `Gathered ${signals.length} signals` }] };
  DB.items.unshift(it); save();
  writeDrafts(it, s, { model, cwd, engineFn });
  return it;
}


// ---------- quality check: a separate critic scores the first email before you see it ----------
export const QC_CRITERIA = ['accuracy', 'relevance', 'specificity', 'authenticity', 'brevity', 'credibility', 'clear question', 'easy to answer', 'not spammy', 'not presumptuous'];
export async function critique(it, d, { model, cwd, engineFn = runTools }) {
  if (!d?.body) return null;
  const prompt = `You are a skeptical editor checking a first email from the founder of AION to ${it.toName || 'the owner'} at ${it.name}. Score it 1–5 on each: ${QC_CRITERIA.join(', ')}. Accuracy = every claim appears in the FACTS (ONLY facts below count). Not presumptuous = it never assumes they want to sell or retire unless the FACTS say so. Not spammy = no sales-software tone, hype or stock phrases.
FACTS:\n${(it.signals || []).map(x => `- ${x.text}`).join('\n')}\nTRUE ABOUT THE SENDER (count these as facts too): wants to buy a firm like this and keep it for the long term; has not bought a firm yet. ${DB.settings.background || ''} The email should not name AION or any company of the sender.\nThe signature, mailing address and opt-out line are added automatically when it sends; never mark their absence. Today is ${new Date().toISOString().slice(0, 10)}.\n\nEMAIL\nSubject: ${d.subject || ''}\n${d.body}\n\nReturn JSON only: {"scores":{${QC_CRITERIA.map(c => `"${c}":0`).join(',')}},"issues":["<short, specific problems to fix>"],"generic":false}`;
  try {
    const j = parseJson((await engineFn({ prompt, model, cwd, timeoutMs: 120000 })).text);
    if (!j?.scores || typeof j.scores !== 'object') return null;
    const vals = QC_CRITERIA.map(c => +j.scores[c]).filter(v => v >= 1 && v <= 5); if (vals.length < 6) return null;
    const avg = +(vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(1), min = Math.min(...vals);
    return { scores: j.scores, avg, min, issues: (j.issues || []).map(x => clean(x)).filter(Boolean).slice(0, 6), weak: !!j.generic || min < 3 || avg < 3.6, at: now() };
  } catch { return null; }
}

/** Writes (or rewrites) every draft for an item in the background. Queued two at a time. */
function writeDrafts(it, s, { model, cwd, engineFn = runTools }) {
  const signals = it.signals, me = settings(), name = it.name;
  it.phase = 'writing'; it.status = 'Waiting for a turn (two are written at a time)'; it.queuedAt = now(); it.startedAt = null; save();
  enqueue(async () => {
    it.startedAt = now(); it.step = 'ai'; it.status = 'Writing the drafts'; save();
    try {
      const sub = s.mode === 'target' ? (SEGMENT[it.segment]?.short || SUBSECTORS[s.subsector]?.short) : null; // the firm's own field (a supply-chain firm is not told it is ecommerce)
      const who = `${it.toName ? `${it.toName} at ` : ''}${name}`;
      const others = othersFor(it), avoid = others.slice(0, 6).map(x => x.drafts.email?.body).filter(Boolean), otherText = others.map(x => draftText(x.drafts));
      const allow = [THESIS.status, me.name, me.title || ''];
      const r = await engineFn({ prompt: draftPrompt(s.mode, who, signals, me, sub, it.pitch, avoid, { type: it.type, variant: it.variant }), model, cwd, timeoutMs: 300000 });
      let j = parseJson(r.text); if (!j?.email?.body) throw new Error('The AI reply could not be read. Press Write again.');
      // not a template: any sentence that also appears in another firm's drafts gets one rewrite pass
      const copied = sharedLines(draftText(j), otherText, allow);
      if (copied.length && others.length) {
        it.status = 'Making it more personal'; save();
        const r2 = await engineFn({ prompt: draftPrompt(s.mode, who, signals, me, sub, it.pitch, avoid, { type: it.type, variant: it.variant }) + `\n\nYOUR FIRST TRY reused these lines from emails to other firms. Rewrite every message so none of them (or anything close) appears; make each one specific to ${name}:\n${copied.slice(0, 12).map(x => `- ${x}`).join('\n')}`, model, cwd, timeoutMs: 300000 });
        const j2 = parseJson(r2.text); if (j2?.email?.body) j = j2;
      }
      const ids = new Set(signals.map(x => x.id));
      const fix = d => { if (!d) return null; const x = { subject: clean(d.subject || ''), body: String(d.body || '').trim(), used: (d.used || []).filter(v => ids.has(v)) }; x.check = checkDraft(it, x, otherText); return x; };
      it.drafts = { email: fix(j.email), followup1: fix(j.followup1), followup2: fix(j.followup2), letter: fix(j.letter), call: fix(j.call), form: fix(j.form) };
      it.why = clean(j.why || '');
      // a separate critic reads the first email; a weak or generic one is rewritten once with the critique, and if the
      // evidence is too thin to make it personal, it is marked low confidence instead of inventing details
      it.status = 'Checking the draft'; save();
      let qc = await critique(it, it.drafts.email, { model, cwd, engineFn });
      if (qc && qc.weak && !it.drafts.email.edited) {
        it.status = 'Rewriting from the critique'; save();
        try { const r3 = await engineFn({ prompt: draftPrompt(s.mode, who, signals, me, sub, it.pitch, avoid, { type: it.type, variant: it.variant }) + `\n\nA CRITIC REJECTED YOUR FIRST EMAIL:\n${qc.issues.map(x => `- ${x}`).join('\n')}\nWrite every message again so these are fixed. Use the strongest specific signals; if a fact is missing, say less rather than invent it.`, model, cwd, timeoutMs: 300000 });
          const j3 = parseJson(r3.text); if (j3?.email?.body) { it.drafts = { email: fix(j3.email), followup1: fix(j3.followup1), followup2: fix(j3.followup2), letter: fix(j3.letter), call: fix(j3.call), form: fix(j3.form) }; it.why = clean(j3.why || it.why); qc = await critique(it, it.drafts.email, { model, cwd, engineFn }) || qc; } } catch {}
      }
      const specific = signals.filter(x => ['recent', 'timing', 'fact', 'signal', 'leadership', 'client', 'succession', 'research'].includes(x.kind)).length;
      it.qc = qc ? { ...qc, lowConfidence: qc.weak || specific < 2 } : { scores: null, issues: [], weak: false, lowConfidence: specific < 2, note: 'The check could not run; read it closely.' };
      if (!it.to && it.website && !process.env.AION_OFFLINE) { it.step = 'email'; it.status = 'Looking for an email on their own site'; save(); try { await findEmail(it.id); } catch {} }
      it.phase = 'review'; it.step = null; // their own site, free; never a guessed address (AION_OFFLINE=1 in tests)
      it.status = it.to ? 'Ready for your OK' : 'No email address: use the letter, call or contact form';
      it.log.push({ at: now(), text: 'Drafts written' }); delete it.prevDrafts;
    } catch (err) {
      if (it.prevDrafts) { it.drafts = it.prevDrafts; delete it.prevDrafts; it.phase = 'review'; it.step = null; it.status = `Could not write new drafts (${err.message}). Your previous drafts are kept.`; it.log.push({ at: now(), text: `Rewrite failed, previous drafts kept: ${err.message}` }); }
      else { it.phase = 'failed'; it.status = err.message; it.log.push({ at: now(), text: `Drafting failed: ${err.message}` }); }
    }
    save();
  });
}

/** Writes the drafts again: after a failure, after a restart, or when you want fresh ones. */
export function rewrite(idv, { s, pitch, model, cwd, engineFn = runTools, force = false, replaceEdits = false }) {
  const it = get(idv);
  // your own edits are never replaced without asking
  if (!replaceEdits && it.drafts && Object.values(it.drafts).some(d => d?.edited)) throw Object.assign(new Error('You edited these drafts. Writing them again replaces your edits.'), { code: 'EDITED' });
  if (pitch && it.mode === 'target' && PITCHES.includes(pitch)) it.pitch = pitch === 'sale' ? 'full' : pitch;
  if (it.messages.some(m => m.sentAt)) throw new Error('Something was already sent for this firm, so the drafts stay as they are.');
  if (!force && it.phase === 'writing' && it.startedAt && Date.now() - Date.parse(it.startedAt) < 360000) throw new Error('Still writing. Give it a minute.');
  const e = s?.entities?.find(x => x.id === it.entity); if (e) { it.signals = signalsFor(s, e); if (it.mode === 'target') { it.owner = ownerOf(e); it.segment = segOf(e); it.type = typeOf(e, it.pitch); } } // fresh signals (and owner) when the search is still on file
  // the old drafts stay until the new ones are written: if the AI fails, nothing is lost
  if (it.drafts) it.prevDrafts = it.drafts;
  it.log.push({ at: now(), text: 'Writing the drafts again' });
  writeDrafts(it, s || { mode: it.mode, subsector: null }, { model, cwd, engineFn });
  return it;
}

/** Drafts that were being written when AION stopped: start them again. */
export function resumeWriting(opts) { const out = []; for (const it of DB.items.filter(x => x.phase === 'writing')) { try { out.push(rewrite(it.id, { ...opts, force: true, replaceEdits: true, s: opts.load?.(it.search) })); } catch {} } return out.length; }

export function editItem(idv, p) {
  const it = get(idv);
  // `was`: the text this page started from; if the draft changed since (another tab or window), refuse instead of overwriting it
  { const d = p.kind && it.drafts?.[p.kind], w = p.was; if (d && w && ((w.body !== undefined && w.body !== d.body) || (w.subject !== undefined && w.subject !== d.subject))) throw new Error('This draft was changed in another tab or window. Reload to see the latest, then make your edit again.'); }
  if (p.to !== undefined) { const v = String(p.to).trim().toLowerCase().slice(0, 200);
    // once a conversation has started, its replies, documents and follow-ups stay with that person
    if (v !== it.to && it.messages.some(m => m.sentAt && !m.void)) throw new Error(`This conversation is with ${it.to}. To write to someone else at ${it.name}, start a new outreach.`);
    it.to = v; }
  if (p.toName !== undefined) it.toName = String(p.toName).slice(0, 120);
  if (p.sender !== undefined) { const v = String(p.sender).trim().toLowerCase(); if (v !== it.sender && it.messages.some(m => m.threadId)) throw new Error(`This conversation is in ${it.sender}’s Gmail; follow-ups and replies go from there.`); it.sender = v; }
  if (p.clearCall && it.call) { it.log.push({ at: now(), text: `Call on ${slotLabel(it.call.start)} didn’t happen; finding a new time` }); it.call = null; it.status = 'Finding a new time'; }
  if (p.kind && it.drafts?.[p.kind]) { const d = it.drafts[p.kind]; if (p.subject !== undefined) d.subject = String(p.subject).slice(0, 200); if (p.body !== undefined) d.body = String(p.body).slice(0, 8000); d.check = checkDraft(it, d); d.edited = true; }
  save(); return it;
}
export const get = idv => { const it = DB.items.find(x => x.id === idv); if (!it) throw new Error('That outreach no longer exists.'); return it; };

// ---------- 3. sending, only with your OK ----------

// "today" is your local day (Settings time zone, Eastern by default), not UTC: the limit resets at your midnight
export const localDay = (iso, tz = DB.settings.tz || 'America/New_York') => new Date(iso).toLocaleDateString('en-CA', { timeZone: tz }); // YYYY-MM-DD
// the daily limit is about cold outreach: answering someone who wrote back, or sending the books request or NDA they asked for, never waits
const COLD = new Set(['email', 'followup1', 'followup2', 'form']);
const sentToday = from => { const today = localDay(now()); return DB.items.flatMap(x => x.messages).filter(m => (!from || m.from === from) && COLD.has(m.kind) && m.sentAt && !m.manual && localDay(m.sentAt) === today).length; };
const STEP = { email: 0, followup1: 1, followup2: 2 };
// a message to a guessed address that bounced is kept for the record but marked void: it never reached the owner
const live = it => it.messages.filter(m => !m.void);
/** What would happen if you pressed Send: every check, so the confirm screen can show it and refuse a bad send. */
export function preflight(idv, kind) {
  const it = get(idv), me = DB.settings, d = it.drafts?.[kind], problems = [];
  const noteToShared = kind === 'form' && it.mode === 'target' && GENERAL.test(String(it.to || ''));
  if (!(kind in STEP) && !noteToShared) problems.push(kind === 'form' ? 'The discreet note is emailed only to a shared inbox (info@, inquiries@…). With an owner’s own address, send the first email instead.' : 'Only the email and its follow-ups are sent from here. Letters and calls are marked done by you.');
  if (!d?.body) problems.push('There is no draft to send.');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(it.to)) problems.push('Add the recipient’s email address.');
  const ac = addressCheck(it); if (ac.block && !noteToShared) problems.push(ac.block);
  const guessed = it.contacts?.emails?.find(x => x.email === it.to && (x.likely || x.verified === false));
  if (noteToShared && SALE_TALK.test(d?.body || '')) problems.push('This note mentions buying or selling the firm, and staff read this inbox. Rewrite the drafts, or edit the note so it only asks for the owner’s time.');
  if (isSuppressed(it.to, it.website)) problems.push(`${it.to} (or someone at ${it.name}) asked not to be contacted. AION won’t send to them again.`);
  if (!gmail.accounts().some(a => a.email === it.sender && !a.error)) problems.push(`${it.sender} isn’t connected. Connect it under Inboxes and settings.`);
  if (!me.address) problems.push('Add your mailing address under Inboxes and settings (US law requires one on outreach email).');
  if (it.bounced) problems.push('Their address bounced, so this outreach is closed. Nothing more is sent to it.');
  else if (it.phase === 'finished') problems.push(`This outreach is closed (${it.status || 'finished'}). Nothing more is sent.`);
  if (kind !== 'email' && kind !== 'form' && !live(it).some(m => m.kind === 'email')) problems.push('Send the first email before a follow-up.');
  if (kind === 'form' && live(it).some(m => m.sentAt && !m.manual)) problems.push('Something was already emailed to them.');
  if (live(it).some(m => m.kind === kind)) problems.push('This one was already sent.');
  if (it.replied) problems.push('They replied, so the follow-ups stopped. Answer them instead.');
  if (sentToday(it.sender) >= me.dailyCap) problems.push(`Today’s limit of ${me.dailyCap} from ${it.sender} is reached (keeps the account in good standing). It resets tomorrow.`);
  // optional limit across all your inboxes together (two inboxes otherwise send twice the daily limit)
  // the daily limit across all your inboxes together (45 by default; a lower "all inboxes" limit wins), checked at every send
  else if (sentToday(null) >= limitAll()) problems.push(`Today’s limit of ${limitAll()} emails across all your inboxes is reached. It resets tomorrow.`);
  const first = live(it).find(m => m.kind === 'email');
  const ownerFirst = String(it.toName || it.owner || '').split(' ')[0];
  const subject = kind === 'email' ? d?.subject : kind === 'form' ? (d?.subject || (ownerFirst ? `For ${ownerFirst}` : `A note for the owner of ${it.name}`)) : `Re: ${first?.subject || it.drafts?.email?.subject || ''}`;
  return { ok: !problems.length, problems, guessed: !!guessed, warn: guessed ? `${it.to} is a guess (${guessed.source}), not a confirmed address. Check it before sending: a wrong address bounces.` : noteToShared ? `${it.to} is a shared inbox: this sends the discreet note (no mention of buying) and asks for ${ownerFirst || 'the owner'}’s time or direct email.` : ac.warn, from: it.sender, to: it.to, subject, body: d ? d.body + footer(me, 'email') : '', check: d?.check || [] };
}

/** Exactly what a send will contain (from, to, subject, text), for the preview and its one-time confirm code. */
export function sendContent(idv, action, kind, { start, note } = {}) {
  const it = get(idv), me = DB.settings, first = it.messages.find(m => m.threadId);
  if (action === 'step') { const pf = preflight(idv, kind); return { ok: pf.ok, problems: pf.problems, warn: pf.warn, check: pf.check, from: pf.from, to: pf.to, subject: pf.subject, body: pf.body }; }
  const problems = [];
  if (isSuppressed(it.to, it.website)) problems.push(`${it.to} (or someone at ${it.name}) asked not to be contacted.`);
  if (!EMAIL_RE.test(String(it.to || ''))) problems.push('Add the recipient’s email address.');
  if (it.phase === 'finished' && !it.call) problems.push('This outreach is closed.');
  // sale talk (books, NDA, LOI, a reply) goes only to the owner's own address, never to a shared inbox staff read
  { const ac = addressCheck(it); if (ac.block) problems.push(ac.block); }
  if (action === 'answer') { const d = it.drafts?.answer; if (!d?.body || !first) problems.push('Nothing to send.'); if (d?.sentAt) problems.push('This reply was already sent.');
    return { ok: !problems.length, problems, from: it.sender, to: it.to, subject: `Re: ${first?.subject || ''}`, body: d ? d.body + footer(me, 'answer') : '' }; }
  if (action === 'doc') { const doc = it.docs?.[kind]; if (!doc) problems.push('Write the document first.');
    return { ok: !problems.length, problems, from: it.sender, to: it.to, subject: doc?.title || kind, body: `${doc?.body || ''}\n${note || ''}` }; }
  if (action === 'invite') { const t = new Date(start), wd = isNaN(t) ? null : new Date(t.toLocaleString('en-US', { timeZone: TZ() })).getDay();
    if (isNaN(t) || t.getTime() < Date.now() + 5 * 60_000) problems.push('Pick a time in the future.');
    else if (wd === 0 || wd === 6) problems.push('Pick a weekday: that time is on a weekend.');
    return { ok: !problems.length, problems, from: it.sender, to: it.to, subject: 'Calendar invite', body: String(start || '') }; }
  throw new Error('Unknown send.');
}
export async function sendStep(idv, kind, opts = {}) {
  if (!opts.confirmed) throw new Error('Sending needs your confirmation.');
  return once(`${idv}:${kind}`, () => sendStepNow(idv, kind, opts));
}
async function sendStepNow(idv, kind, { saveOnly = false } = {}) {
  const it = get(idv), pf = preflight(idv, kind);
  if (!pf.ok) throw new Error(pf.problems[0]);
  const first = live(it).find(m => m.kind === 'email');
  const m = { from: it.sender, fromName: DB.settings.name, to: it.to, subject: pf.subject, body: pf.body, unsubscribe: COLD.has(kind), threadId: first?.threadId, inReplyTo: first?.messageId, references: live(it).map(x => x.messageId).filter(Boolean).join(' ') };
  if (saveOnly) { const r = await gmail.saveDraft(m); it.log.push({ at: now(), text: `Saved ${kind === 'email' ? 'the first email' : 'a follow-up'} to ${it.sender} Gmail Drafts (not sent)` }); save(); return { draft: r.id }; }
  const r = await gmail.send(m);
  it.messages.push({ kind, from: it.sender, to: it.to, subject: pf.subject, body: pf.body, sentAt: now(), gmailId: r.id, threadId: r.threadId, messageId: r.messageId });
  it.phase = 'waiting'; it.status = kind === 'followup2' ? 'Last follow-up sent; waiting' : 'Sent; waiting for a reply';
  it.log.push({ at: now(), text: `Sent ${kind === 'email' ? 'the first email' : kind === 'form' ? 'the discreet note' : kind === 'followup1' ? 'follow-up 1' : 'follow-up 2'} from ${it.sender} to ${it.to} (Gmail id ${r.id})` });
  if (it.mode === 'target' && (kind === 'email' || kind === 'form')) stageFor(it, 'contacted', `Emailed ${it.to} from ${it.sender}`);
  if (it.scheduled?.[kind]) { delete it.scheduled[kind]; it.log.push({ at: now(), text: `Schedule for ${KIND_NAME[kind] || kind} cleared: sent now` }); }
  save(); return { sent: r.id };
}

// ---------- scheduled sends: you approve now, AION sends at the time you picked ----------
// A scheduled follow-up is cancelled if they reply or opt out; nothing sends if you edited it after approving.
const SCHED = ['email', 'followup1', 'followup2', 'form'];
// the approval covers everything the preview showed: inbox, recipient, subject, body and the signature/footer under it
const sigOf = (it, kind) => { const d = it.drafts?.[kind]; return crypto.createHash('sha1').update(JSON.stringify([it.sender || '', it.to || '', d?.subject || '', d?.body || '', footer(DB.settings, kind)])).digest('hex').slice(0, 16); };
const LATE_MS = 24 * 3600_000, GAP_MS = 24 * 3600_000;
const KIND_NAME = { email: 'the first email', followup1: 'follow-up 1', followup2: 'follow-up 2', form: 'the discreet note' };
/** What would be scheduled, and what stops it. Today's limit is checked when it sends, not now. */
export function scheduleContent(idv, kind, at) {
  const it = get(idv), t = new Date(at), pf = preflight(idv, kind);
  const emailAt = it.scheduled?.email?.at, firstSent = it.messages.some(m => m.kind === 'email');
  const problems = pf.problems.filter(p => !/limit of/.test(p) && !(/first email before a follow-up/.test(p) && emailAt && new Date(emailAt) < t));
  if (!SCHED.includes(kind)) problems.push('Only the emails and follow-ups can be scheduled.');
  if (isNaN(t) || t < new Date(Date.now() + 60_000)) problems.push('Pick a time in the future.');
  else if (t > new Date(Date.now() + 60 * 864e5)) problems.push('Pick a time within the next 60 days.');
  if (kind !== 'email' && kind !== 'form' && !firstSent && !emailAt) problems.push('Send or schedule the first email before a follow-up.');
  return { ok: !problems.length, problems, from: pf.from, to: pf.to, subject: pf.subject, body: pf.body, at: isNaN(t) ? null : t.toISOString(), warn: pf.warn };
}
export function schedule(idv, kind, at, { confirmed = false } = {}) {
  if (!confirmed) throw new Error('Scheduling needs your confirmation.');
  const it = get(idv), c = scheduleContent(idv, kind, at); if (!c.ok) throw new Error(c.problems[0]);
  (it.scheduled ??= {})[kind] = { at: c.at, approvedAt: now(), sig: sigOf(it, kind), v: 2 };
  it.log.push({ at: now(), text: `Scheduled ${KIND_NAME[kind]} for ${c.at} from ${it.sender} to ${it.to}` });
  if (it.phase === 'review' && kind === 'email') it.status = 'Scheduled';
  save(); return it;
}
export function unschedule(idv, kind, why = 'you cancelled it') {
  const it = get(idv); if (!it.scheduled?.[kind]) return it;
  delete it.scheduled[kind]; it.log.push({ at: now(), text: `Scheduled ${KIND_NAME[kind] || kind} cancelled: ${why}` });
  if (it.status === 'Scheduled' && !it.scheduled.email) it.status = 'Ready for your OK';
  save(); return it;
}
export const hasDue = (at = new Date()) => !DB.paused && DB.items.some(it => Object.values(it.scheduled || {}).some(v => !v.held && new Date(v.at) <= at));
/** Runs every minute: sends what is due, cancels follow-ups after a reply, holds anything edited since you approved it. */
export async function runScheduled(at = new Date()) {
  if (DB.paused) return 0; // "Pause all": nothing goes out until you resume
  let sent = 0, bulkSent = 0; const t = +at;
  for (const it of DB.items) { let sentNow = false; for (const kind of SCHED) {
    const sc = it.scheduled?.[kind]; if (!sc || sc.held || new Date(sc.at) > at) continue;
    if (sentNow) break; // at most one email per firm per run: a follow-up never goes out right behind the first email
    if (sc.bulk && bulkSent) continue; // one bulk-approved email per run (a minute): a catch-up after a pause never goes out in a burst
    if (it.replied) { unschedule(it.id, kind, 'they replied'); continue; }
    if (isSuppressed(it.to, it.website)) { unschedule(it.id, kind, 'they asked not to be contacted'); continue; }
    if (it.bounced || it.phase === 'finished') { unschedule(it.id, kind, `the outreach is closed (${it.status || 'finished'})`); continue; }
    if (kind !== 'email' && kind !== 'form' && it.syncError) { sc.waiting = `Waiting: AION could not check their replies (${String(it.syncError).slice(0, 80)})`; save(); continue; }
    if (sc.v !== 2 || sigOf(it, kind) !== sc.sig) { sc.held = 'Changed after you approved it (recipient, inbox, signature or text). Schedule it again to send.'; save(); continue; }
    if (kind !== 'email' && kind !== 'form' && !live(it).some(m => m.kind === 'email')) { if (it.scheduled?.email) continue; sc.held = 'The first email was not sent.'; save(); continue; }
    // a follow-up waits at least a day after the last email we sent them
    const lastSent = Math.max(0, ...live(it).filter(m => m.sentAt).map(m => Date.parse(m.sentAt)));
    const dueAt = Math.max(Date.parse(sc.at), lastSent ? lastSent + GAP_MS : 0);
    if (t < dueAt) continue;
    // AION was closed (or the Mac asleep) long past the time you picked: ask again instead of sending late in a burst
    if (t - dueAt > LATE_MS) { sc.held = `Missed its time (${String(sc.at).slice(0, 16).replace('T', ' ')}) by more than a day, probably while AION was closed. Schedule it again to send.`; save(); continue; }
    const pf = preflight(it.id, kind);
    if (!pf.ok) { if (pf.problems.every(p => /limit of/.test(p))) { if (sc.bulk) rollOver(it, kind, sc, t); continue; } sc.held = pf.problems[0]; save(); continue; } // over today's limit: waits for tomorrow
    try { await sendStep(it.id, kind, { confirmed: true }); if (it.scheduled) delete it.scheduled[kind]; it.log.push({ at: now(), text: `Sent as scheduled (approved ${String(sc.approvedAt).slice(0, 16).replace('T', ' ')})` }); save(); sent++; sentNow = true; if (sc.bulk) bulkSent++; }
    catch (e) { sc.tries = (sc.tries || 0) + 1; sc.error = e.message; if (sc.tries >= 3) sc.held = `Could not send: ${e.message}`; save(); }
  } }
  return sent;
}

// ---------- bulk: approve & schedule every ready draft at once (user, 2026-11-30) ----------
// One action schedules the first email (and its follow-ups) of every draft that is "Ready for your OK" and personal
// enough, at most the daily limit a day (45 by default, every inbox together, follow-ups included), on weekdays inside
// your working hours (Settings, 9:00–17:00 in your time zone), at random whole minutes at least 5 minutes apart; the rest
// roll to the next weekdays. Follow-ups use the same rules as one by one (Follow-ups after N days; never on a weekend).
// You see every email, its text and its time first, and confirm. Nothing sends that changed after you approved it.
const BULK_GAP = 5 * 60_000, PLAN_TTL = 15 * 60_000, LEAD = 20 * 60_000, PLANS = new Map();
export const limitAll = () => { const me = DB.settings || {}; const lim = +me.dailyLimit > 0 ? +me.dailyLimit : 45; return Math.max(1, Math.min(lim, me.dailyCapAll > 0 ? me.dailyCapAll : Infinity)); };
const SPECIFIC = new Set(['recent', 'timing', 'fact', 'signal', 'leadership', 'client', 'succession', 'research', 'radar', 'record']);
const STOPW = new Set('about above after again also been before being both could does doing done each from have having here into just like made make many more most much only other over same should some such than that their them then there these they this those through very want were what when where which while will with would your yours year years month months week weeks firm firms company companies business businesses owner owners team services service consulting group clients client work working help helps people since founded based recent recently signal sign signs note notes said says'.split(' '));
const toks = t => (String(t || '').toLowerCase().replace(/[’']/g, '').match(/[a-z0-9][a-z0-9&-]{3,}/g) || []).filter(w => !STOPW.has(w));
const PLACEHOLDER = /\[\[|\]\]|\{\{|\}\}|\[(first |last |owner )?name\]|\[(company|firm|city|owner|recent|detail|fact)[^\]]{0,30}\]|<(first ?name|name|company)>|\b(first_name|company_name|insert (name|company|detail))\b/i;
const TEMPLATE = /\b(to whom it may concern|dear (sir|madam|business owner|owner|team)|hi there|hello there|dear friend|valued (customer|partner)|i hope this (email|message|note) finds you)\b/i;
/** Every 7-word run in every target draft and the outreach it belongs to: "also in an email to another firm" in one pass. */
function runIndex() { const idx = new Map(); for (const x of DB.items) if (x.drafts && x.mode === 'target') for (const r of runs(draftText(x.drafts))) { let v = idx.get(r); if (!v) idx.set(r, v = new Set()); v.add(x.id); } return idx; }
function checksFast(it, d, idx) {
  const t = `${d.subject || ''}\n${d.body || ''}`, me = DB.settings || {};
  const ok = new Set(); for (const a of [THESIS.status, me.name || '', me.title || '']) for (const r of runs(a)) ok.add(r);
  const shared = it.mode !== 'target' ? [] : t.split(/(?<=[.!?])\s+|\n+/).map(x => x.trim()).filter(x => [...runs(x)].some(r => !ok.has(r) && [...(idx.get(r) || [])].some(id => id !== it.id)));
  return [...unsupported(t, it.signals || [], me), ...aiTells(t), ...shared.slice(0, 3).map(x => `Also in an email to another firm: “${x.slice(0, 90)}”`)];
}
/** Personal enough to go out without you reading it one more time? Owner named, a specific fact from their research,
 *  no template or placeholder text, no open checks, and the quality check did not call it thin. */
export function personalization(it, idx = runIndex()) {
  const d = it.drafts?.email, body = String(d?.body || ''), problems = [];
  if (!body.trim()) return { ok: false, problems: ['No first email written yet'], facts: [] };
  const owner = String(it.toName || ownerName(it) || '').trim(), first = owner.split(/\s+/)[0] || '';
  if (owner.split(/\s+/).filter(Boolean).length < 2) problems.push('Owner’s name not known: find who owns it so the email is addressed to them');
  else if (!new RegExp(`\\b${first.replace(/[^\w'-]/g, '')}\\b`, 'i').test(body)) problems.push(`Doesn’t greet ${first} by name`);
  const mine = new Set([...toks(it.name), ...toks(owner)]), said = new Set(toks(`${d.subject || ''} ${body}`));
  const facts = (it.signals || []).filter(x => SPECIFIC.has(x.kind) || (x.kind === 'history' && /^Founded in/.test(x.text)))
    .map(x => ({ text: x.text, hits: [...new Set(toks(x.text))].filter(w => !mine.has(w) && said.has(w)) })).filter(x => x.hits.length >= 2);
  if (!facts.length) problems.push('No specific fact or sign from their research in the email (a dated event, a client, what they said)');
  if (PLACEHOLDER.test(`${d.subject || ''} ${body}`)) problems.push('Has placeholder text: replace it with their real details');
  if (TEMPLATE.test(body)) problems.push('Reads like a template (generic greeting)');
  for (const c of checksFast(it, d, idx)) problems.push(`Fix first: ${c}`);
  if (it.qc?.lowConfidence || it.qc?.weak) problems.push('The quality check marked this email thin or generic');
  for (const k of ['followup1', 'followup2']) { const f = it.drafts?.[k]; if (!f?.body) continue;
    if (PLACEHOLDER.test(f.body) || TEMPLATE.test(f.body)) problems.push(`${KIND_NAME[k]} has template text`);
    const u = unsupported(f.body, it.signals || [], DB.settings || {}); if (u.length) problems.push(`${KIND_NAME[k]}: check ${u.slice(0, 3).join(', ')}`); }
  return { ok: !problems.length, problems, facts: facts.slice(0, 2).map(x => x.text) };
}
const bulkReady = it => it.phase === 'review' && !!it.to && !!it.drafts?.email?.body && shownStatus(it) === 'Ready for your OK' && !it.scheduled?.email && !it.messages.some(m => m.sentAt);
// days in your time zone
const dayInfo = (y, m, d) => { const p = partsIn(zoned(y, m, d, 12, 0, TZ()), TZ()); return { key: `${p.year}-${p.month}-${p.day}`, weekend: ['Sat', 'Sun'].includes(p.weekday), y: +p.year, m: +p.month, d: +p.day }; };
const plusDays = (x, n) => { const t = new Date(Date.UTC(x.y, x.m - 1, x.d + n)); return dayInfo(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate()); };
const dayOfMs = ms => { const p = partsIn(new Date(ms), TZ()); return dayInfo(+p.year, +p.month, +p.day); };
const weekdayOn = x => { while (x.weekend) x = plusDays(x, 1); return x; };
const windowOf = x => { const [h0, h1] = DB.settings.hours || [9, 17]; return [zoned(x.y, x.m, x.d, h0, 0, TZ()).getTime(), zoned(x.y, x.m, x.d, h1, 0, TZ()).getTime()]; };
/** Cold sends already sent or scheduled, per day: how full each day is before anything new is added. */
function dayLoad() {
  const L = new Map(), get = k => { let g = L.get(k); if (!g) L.set(k, g = { all: 0, by: {}, times: [] }); return g; };
  for (const x of DB.items) {
    for (const m of x.messages) if (m.sentAt && !m.manual && !m.void && COLD.has(m.kind)) { const g = get(localDay(m.sentAt)); g.all++; g.by[m.from] = (g.by[m.from] || 0) + 1; g.times.push(Date.parse(m.sentAt)); }
    for (const [k, v] of Object.entries(x.scheduled || {})) if (!v.held && COLD.has(k)) { const g = get(localDay(v.at)); g.all++; g.by[x.sender] = (g.by[x.sender] || 0) + 1; g.times.push(Date.parse(v.at)); }
  }
  return get;
}
/** What "Approve & schedule all" would do: who gets what, when, and the exact text; plus the drafts left out and why.
 *  Nothing is scheduled until you confirm this plan (bulkSchedule) within 15 minutes. */
export function planBulk({ at = new Date(), rng = Math.random } = {}) {
  const me = settings(), t0 = +at, cap = limitAll(), perSender = +me.dailyCap > 0 ? +me.dailyCap : cap, fu = me.followUpDays?.length ? me.followUpDays : [4, 10];
  const idx = runIndex(), ready = [], excluded = [];
  for (const it of DB.items.filter(bulkReady).sort((a, b) => String(a.created).localeCompare(String(b.created)))) {
    const P = personalization(it, idx), hard = preflight(it.id, 'email').problems.filter(p => !/limit of/.test(p));
    const reasons = [...new Set([...hard, ...P.problems])];
    if (reasons.length) excluded.push({ id: it.id, name: it.name, to: it.to, reasons }); else ready.push({ it, P });
  }
  for (const it of DB.items.filter(x => x.phase === 'review' && !bulkReady(x) && !x.scheduled?.email && !x.messages.some(m => m.sentAt) && x.drafts?.email?.body))
    excluded.push({ id: it.id, name: it.name, to: it.to, reasons: [shownStatus(it) || 'Not ready for your OK'] });
  const load = dayLoad(), earliest = t0 + LEAD;
  const span = x => { const [a, b] = windowOf(x); return Math.max(0, b - Math.max(a, earliest)); };
  const room = (x, who) => { const g = load(x.key); return Math.min(cap - g.all, perSender - (g.by[who] || 0), Math.floor(span(x) / (2 * BULK_GAP)) - g.all); };
  const pickDay = (from, who) => { let x = weekdayOn(from); for (let i = 0; i < 400; i++, x = weekdayOn(plusDays(x, 1))) if (room(x, who) > 0) return x; return null; };
  const take = (x, who) => { const g = load(x.key); g.all++; g.by[who] = (g.by[who] || 0) + 1; };
  const start = dayOfMs(t0), picks = [];
  for (const { it, P } of ready) {
    const e = pickDay(start, it.sender); if (!e) { excluded.push({ id: it.id, name: it.name, to: it.to, reasons: ['No room in the next year of weekdays'] }); continue; }
    take(e, it.sender); const mine = [{ it, P, kind: 'email', day: e }];
    let prev = e;
    for (const [k, n] of [['followup1', fu[0]], ['followup2', fu[1] ?? fu[0] + 6]]) {
      if (!it.drafts?.[k]?.body) continue;
      let want = plusDays(e, n); if (want.key <= prev.key) want = plusDays(prev, 1);
      const x = pickDay(want, it.sender); if (!x) break; take(x, it.sender); mine.push({ it, P, kind: k, day: x }); prev = x;
    }
    picks.push(...mine);
  }
  // times: each day's new sends spread over its working hours, one per equal slice at a random whole minute (so any two
  // are at least 5 minutes apart), then moved off any send that was already on that day
  const byDay = new Map(); for (const p of picks) { if (!byDay.has(p.day.key)) byDay.set(p.day.key, []); byDay.get(p.day.key).push(p); }
  const before = dayLoad();
  for (const list of byDay.values()) {
    const x = list[0].day, [a, b] = windowOf(x), s0 = Math.max(a, Math.ceil(earliest / 60_000) * 60_000), L = (b - s0) / list.length;
    const taken = [...before(x.key).times];
    list.forEach((p, i) => {
      let t = Math.floor((s0 + i * L + rng() * Math.max(0, L - BULK_GAP - 60_000)) / 60_000) * 60_000;
      for (let k = 0; k < 200 && taken.some(v => Math.abs(v - t) < BULK_GAP); k++) t += 60_000;
      if (t >= b) t = b - 60_000;
      taken.push(t); p.at = new Date(t).toISOString();
    });
  }
  const entries = picks.sort((p, q) => p.at.localeCompare(q.at)).map(({ it, P, kind, at: when }) => {
    const d = it.drafts[kind];
    return { id: it.id, name: it.name, toName: it.toName || ownerName(it) || '', from: it.sender, to: it.to, kind, label: KIND_NAME[kind], at: when, day: localDay(when),
      subject: kind === 'email' ? d.subject : `Re: ${it.drafts.email.subject || ''}`, body: d.body + footer(me, 'email'), facts: kind === 'email' ? P.facts : [], sig: sigOf(it, kind) };
  });
  const days = [...new Set(entries.map(x => x.day))].map(day => ({ day, emails: entries.filter(x => x.day === day && x.kind === 'email').length, followups: entries.filter(x => x.day === day && x.kind !== 'email').length }));
  for (const [k, v] of PLANS) if (v.exp < Date.now()) PLANS.delete(k);
  const planId = 'b' + crypto.randomBytes(9).toString('hex');
  PLANS.set(planId, { exp: Date.now() + PLAN_TTL, entries });
  const notes = [];
  if (perSender < cap) notes.push(`Your limit per inbox is ${perSender} a day (Inboxes and settings), so no more than ${perSender} a day go from one inbox.`);
  return { planId, expires: new Date(Date.now() + PLAN_TTL).toISOString(), dailyLimit: cap, perSender, hours: me.hours || [9, 17], tz: TZ(), entries, days, excluded,
    totals: { firms: new Set(entries.map(x => x.id)).size, emails: entries.filter(x => x.kind === 'email').length, followups: entries.filter(x => x.kind !== 'email').length }, notes };
}
/** You confirmed the preview: schedule exactly what it showed. A firm whose drafts, recipient, inbox or footer changed
 *  since, or that is no longer ready or personal enough, is skipped and listed. Each preview can be used once. */
export function bulkSchedule(planId, { confirmed = false } = {}) {
  if (!confirmed) throw new Error('Scheduling needs your confirmation.');
  const P = PLANS.get(String(planId || '')); PLANS.delete(String(planId || ''));
  if (!P || P.exp < Date.now()) throw new Error('This preview expired or was already used. Open it again and confirm.');
  const byItem = new Map(); for (const e of P.entries) { if (!byItem.has(e.id)) byItem.set(e.id, []); byItem.get(e.id).push(e); }
  const idx = runIndex(), done = [], skipped = []; let sends = 0;
  for (const [idv, es] of byItem) {
    const it = DB.items.find(x => x.id === idv);
    const why = !it ? 'deleted' : !bulkReady(it) ? 'no longer ready for your OK' : es.some(e => sigOf(it, e.kind) !== e.sig) ? 'changed after the preview' : !personalization(it, idx).ok ? 'not personal enough any more' : es.some(e => Date.parse(e.at) <= Date.now()) ? 'its time already passed' : null;
    if (why) { skipped.push({ id: idv, name: es[0].name, reason: why }); continue; }
    it.scheduled ??= {}; for (const e of es) it.scheduled[e.kind] = { at: e.at, approvedAt: now(), sig: e.sig, v: 2, bulk: planId };
    it.status = 'Scheduled'; sends += es.length;
    it.log.push({ at: now(), text: `Approved with “Approve & schedule all”: ${es.map(e => `${KIND_NAME[e.kind]} ${e.at}`).join(', ')}, from ${it.sender} to ${it.to}` });
    done.push(idv);
  }
  save(); return { scheduled: done.length, sends, skipped };
}
/** "Cancel all scheduled": every email waiting to go out, on every outreach. Returns how many were cancelled. */
export function cancelAllScheduled(why = 'you cancelled all scheduled sends') { let n = 0; for (const it of DB.items) for (const k of Object.keys(it.scheduled || {})) { unschedule(it.id, k, why); n++; } return n; }
/** For the Outreach page: how many drafts can be scheduled, and what is already scheduled, day by day. */
export function bulkSummary() {
  const up = DB.items.flatMap(it => Object.values(it.scheduled || {}).filter(v => !v.held).map(v => localDay(v.at))).sort();
  const days = [...new Set(up)].map(day => ({ day, n: up.filter(x => x === day).length }));
  return { ready: DB.items.filter(bulkReady).length, scheduled: up.length, days, paused: !!DB.paused, dailyLimit: limitAll(), tz: TZ() };
}
/** "Pause all" keeps every scheduled email but sends nothing until you resume. A paused email whose time passes by more
 *  than a day is held (the usual "missed its time" rule), never sent late in a burst. */
export function pauseAll(on = true) { DB.paused = !!on; save(); return bulkSummary(); }
// an opt-out (that address or that firm's domain) cancels anything still scheduled to them, on every outreach
function cancelSuppressed() { for (const x of DB.items) if (Object.keys(x.scheduled || {}).length && isSuppressed(x.to, x.website)) for (const k of Object.keys(x.scheduled)) { delete x.scheduled[k]; x.log.push({ at: now(), text: `Scheduled ${KIND_NAME[k] || k} cancelled: they asked not to be contacted` }); } }
/** A bulk-approved email held back only by today's limit moves to the next free weekday slot (never sent late in a burst). */
function rollOver(it, kind, sc, t) {
  const load = dayLoad(), cap = limitAll(), per = +DB.settings.dailyCap > 0 ? +DB.settings.dailyCap : cap;
  let x = weekdayOn(plusDays(dayOfMs(t), 1));
  for (let i = 0; i < 60; i++, x = weekdayOn(plusDays(x, 1))) {
    const g = load(x.key); if (g.all >= cap || (g.by[it.sender] || 0) >= per) continue;
    const [a, b] = windowOf(x); let at = a + Math.floor(Math.random() * 60) * 60_000;
    for (let k = 0; k < 480 && g.times.some(v => Math.abs(v - at) < BULK_GAP); k++) at += 60_000;
    if (at >= b) continue;
    const was = sc.at; sc.at = new Date(at).toISOString(); sc.moved = (sc.moved || 0) + 1;
    it.log.push({ at: now(), text: `Today’s limit reached: ${KIND_NAME[kind] || kind} moved from ${was} to ${sc.at}` }); save(); return;
  }
}

/** Letters, calls and contact forms happen outside AION: you mark them done and they count as contact. */
/** A letter or document PDF was downloaded: recorded in the history, never counted as mailed or sent. */
export function noteDownloaded(idv, kind) {
  const it = get(idv); const t = now(); it.downloads = { ...(it.downloads || {}), [kind]: t };
  it.log.push({ at: t, text: `${kind === 'letter' ? 'Letter' : 'Document'} PDF downloaded (not marked as mailed)` }); save(); return it;
}
export function markDone(idv, kind, note = '') {
  const it = get(idv);
  it.messages.push({ kind, sentAt: now(), manual: true, note: String(note).slice(0, 500) });
  it.phase = it.replied ? it.phase : 'waiting'; it.status = `${{ letter: 'Letter marked as mailed', call: 'Called', form: 'Contact form sent' }[kind] || 'Done'}; waiting for a reply`;
  it.log.push({ at: now(), text: `${{ letter: 'Letter marked as mailed', call: 'Called', form: 'Contact form sent' }[kind] || kind}${note ? `: ${note}` : ''}` });
  if (it.mode === 'target') stageFor(it, 'contacted', `${kind} ${note}`.trim());
  save(); return it;
}

function stageFor(it, stage, note) {
  try { const s = { mode: it.mode, id: it.search }, e = { website: it.website, company: it.name }; setStage(s, e, stage, note); } catch {}
}
export function setDealStage(idv, stage, note) { const it = get(idv); stageFor(it, stage, note); if (stage === 'met') it.callHeld = true; it.stage = stage; it.log.push({ at: now(), text: `Deal stage: ${stage}${note ? ` (${note})` : ''}` }); if (['closed', 'passed'].includes(stage)) { it.phase = 'finished'; it.status = stage === 'closed' ? 'Closed' : 'Passed'; } save(); return it; }

// ---------- 4. replies, bounces, opt-outs ----------

// a clear "stop" always means stop; a soft "no thanks / not interested" next to "maybe later" is a not-now, not an opt-out
const OPTOUT = /\b(unsubscribe|remove (me|us)\b|take (me|us) off|off (your|the) (list|mailing list|email list)|stop (emailing|contacting|writing|reaching out|sending)|please stop(?! by)\b|(do not|don'?t) (contact|email|write( to)?|reach out( to)?|send)( (me|us|any ?more|again|further( emails?)?|more emails?))\b|no (more|further) (emails?|messages|outreach)|never contact|leave (me|us) alone)\b/i;
const BARE_STOP = /^\W*(stop|unsubscribe|remove|no)\W*$/i;
const SOFT_NO = /\b(no,? thanks?(?! (needed|necessary|for))|no thank you|not interested|not for us|no interest|pass on this|we'?ll pass|i'?ll pass)\b/i;
// a time-based "not now" (a door left open). A plain "we're not selling" is a no, not a later.
const LATER = /\b(not (now|right now|at this time|yet)|not .{0,30}(right now|at the moment|this year)|maybe (later|next year|in (a|the) (few|couple|year))|in (a|the) (few|couple of) (years|months)|down the road|reach out (in|next|again)|check back|circle back|revisit|in the future)\b/i;
const NOT_SELLING = /\b(not (looking to sell|selling|for sale)|no plans to sell)\b/i;
// out-of-office and other automatic answers are not a reply: follow-ups carry on
const AUTO = /\b(out of (the )?office|auto(matic)?[- ]?(reply|response)|this is an automated|limited access to (my )?email)\b/i;
const AUTO_WEAK = /\b(on (vacation|leave|holiday|pto)|away from (my )?(desk|email|the office)|(i will|i'?ll) be back (on|in)|returning (on|to the office))\b/i;
const PERSON = /\b(yes|sure|happy to|let'?s (talk|chat|set)|call me|how about|works for me|interested|open to|send (me|over)|tell me more)\b/i;
// a bounce comes from the mail system itself, never from what a person wrote (their reply may quote "undeliverable")
const BOUNCE_FROM = /(mailer-daemon|postmaster)@/i, BOUNCE_SUBJ = /delivery status notification|undeliver(able|ed)|returned mail|delivery (has )?failed|address not found|mail delivery (failed|subsystem)/i;
export const isBounce = (from, subject) => BOUNCE_FROM.test(String(from || '')) || (!/^\s*(re|fwd?|aw):/i.test(String(subject || '')) && BOUNCE_SUBJ.test(String(subject || '')));
export const isAutoReply = (text, auto = false) => { const t = String(text || '').slice(0, 600); return auto || AUTO.test(t) || (AUTO_WEAK.test(t) && !PERSON.test(t)); };
/** Only what they wrote in this reply: drops the quoted thread ("On … wrote:", "> " lines, "-----Original Message-----",
 *  an Outlook "From: … Sent:" header) and AION's own footer, so a "yes" that quotes our "reply no thanks" line is still a yes. */
export function newText(raw) {
  let t = String(raw || '').replace(/\r\n?/g, '\n');
  const cuts = [/\n[ \t]*On [^\n]*(\n[^\n]*){0,2}?wrote:/i, /\n[ \t]*-{2,}[ \t]*(Original|Forwarded) Message[ \t]*-{2,}/i, /\n[ \t]*From:[^\n]*\n[ \t]*(Sent|Date):/i, /\n[ \t]*_{10,}/];
  for (const re of cuts) { const m = ('\n' + t).search(re); if (m >= 0) t = ('\n' + t).slice(0, m).replace(/^\n/, ''); }
  t = t.split('\n').filter(l => !/^[ \t]*>/.test(l)).join('\n');
  t = t.replace(/If you'?d rather not hear from me, just reply \W?no thanks\W? and I won'?t write again\.?/gi, '');
  return t.trim();
}
export function classify(text) {
  text = String(text || '').replace(/[’‘]/g, "'");
  if (OPTOUT.test(text) || BARE_STOP.test(text.trim())) return 'optout';
  // our footer promises that "no thanks" stops the emails: honour it unless they also leave the door open
  if (SOFT_NO.test(text)) return LATER.test(text) ? 'later' : 'optout';
  if (LATER.test(text) || NOT_SELLING.test(text)) return 'later';
  if (/\b(yes|sure|happy to|let'?s (talk|chat|set)|call me|how about|available|works for me|open to)\b/i.test(text)) return 'interested';
  return 'reply';
}

/** Which offered call time they picked ("Tuesday at 9 works", "the 11:30 on Wednesday"), or null. */
export function pickedSlot(text, offered = [], tz = 'America/New_York') {
  const t = String(text || '').toLowerCase(); if (!offered.length) return null;
  const hits = offered.filter(x => {
    const d = new Date(x.start), day = d.toLocaleDateString('en-US', { weekday: 'long', timeZone: tz }).toLowerCase();
    const h = d.toLocaleString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: tz }).toLowerCase(); // "9:00 am"
    const [hm, ap] = h.split(' '), [hh, mm] = hm.split(':'), times = [hm, mm === '00' ? hh : null, `${mm === '00' ? hh : hm}${ap}`, `${mm === '00' ? hh : hm} ${ap}`].filter(Boolean);
    const md = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: tz }).toLowerCase(); // "nov 10"
    const dayOk = t.includes(day) || t.includes(day.slice(0, 3) + ' ') || t.includes(md) || t.includes(`${d.getDate()}th`);
    return dayOk && times.some(x => new RegExp(`(^|[^\\d:])${x.replace('.', '\\.')}(?![\\d])`).test(t));
  });
  // "Tuesday at 2" with two Tuesdays offered means the nearer one, unless they named the date
  return hits.sort((a, b) => Date.parse(a.start) - Date.parse(b.start))[0] || null;
}

export async function syncReplies() {
  let changed = 0;
  // every open conversation, not just the first reply: an owner who picks a time or asks a question is caught too
  for (const it of DB.items.filter(x => x.messages.some(m => m.threadId) && x.phase !== 'finished')) {
    const first = live(it).find(m => m.threadId) || it.messages.find(m => m.threadId);
    try {
      // their thread, plus anything they wrote to us in a fresh email since the first one went out
      const inThread = await gmail.thread(it.sender, first.threadId), ids = new Set(inThread.map(m => m.id));
      const firstAt = live(it).find(m => m.sentAt)?.sentAt || first.sentAt;
      const outside = it.to ? (await gmail.messagesFrom(it.sender, it.to, firstAt).catch(() => [])).filter(m => !ids.has(m.id)) : [];
      const msgs = [...inThread, ...outside].sort((a, b) => String(a.at).localeCompare(String(b.at)));
      delete it.syncError; it.syncedAt = now(); // the check worked: follow-ups may go again
      const ours = new Set(it.messages.map(m => m.gmailId)), seen = new Set(it.seen || []);
      const upTo = it.replied?.at ? Date.parse(it.replied.at) : 0; // replies already handled before AION kept a seen list
      const theirs = msgs.filter(m => !ours.has(m.id) && !seen.has(m.id) && m.id !== it.replied?.id && !(upTo && Date.parse(m.at) <= upTo) && !String(m.from).toLowerCase().includes(it.sender));
      if (!theirs.length) continue;
      it.seen = [...seen, ...theirs.map(m => m.id)];
      // read every new message in order: an opt-out followed by an out-of-office in the same check is still an opt-out
      for (const last of theirs) {
        const fresh = newText(last.body || last.snippet);
        // their subject counts only when they wrote a new one (a plain "Re: <our subject>" says nothing about them)
        const subj = String(last.subject || '').replace(/^((re|fwd?|aw):\s*)+/i, '').trim(), ownSubj = subj && !it.messages.some(m => String(m.subject || '').replace(/^((re|fwd?):\s*)+/i, '').trim() === subj) ? subj : '';
        const bounced = isBounce(last.from, last.subject);
        if (!bounced && isAutoReply(`${ownSubj}\n${fresh}`, last.auto)) { it.log.push({ at: now(), text: `Automatic reply from ${last.from} (out of office); follow-ups carry on` }); changed++; continue; }
        // a likely address that bounced: drop it and go back to finding the owner's address, instead of closing the outreach
        if (bounced && it.contacts.emails.some(x => x.likely && x.email === it.to)) { const bad = it.to; it.contacts.emails = it.contacts.emails.filter(x => x.email !== bad); (it.badEmails ??= []).push(bad); for (const m of it.messages) if (m.to === bad && m.sentAt) m.void = true; for (const k of Object.keys(it.scheduled || {})) delete it.scheduled[k]; it.to = ''; it.phase = 'review'; it.status = `Bounced: ${bad} didn’t work. Find the owner’s email again, or use the letter`; it.log.push({ at: now(), text: `Bounced: ${bad} (a likely address) didn’t work; that email doesn’t count as sent` }); changed++; break; }
        if (bounced) { it.phase = 'finished'; it.status = 'Bounced: the address didn’t work'; it.bounced = true; for (const k of Object.keys(it.scheduled || {})) delete it.scheduled[k]; it.log.push({ at: now(), text: 'Bounced' }); changed++; break; }
        // classify only their new words (the subject is ours, "Re: …"), never the quoted thread or our footer
        const kind = classify(`${ownSubj}\n${fresh}`), body = fresh.slice(0, 4000);
        const pick = it.offered?.length && !it.call ? pickedSlot(body, it.offered, TZ()) : null;
        if (it.replied) (it.earlier ||= []).push(it.replied);
        it.replied = { at: last.at, from: last.from, text: body, kind, id: last.id, picked: pick };
        // any real answer stops every email still scheduled to them (bulk or one by one), right away
        for (const k of Object.keys(it.scheduled || {})) { delete it.scheduled[k]; it.log.push({ at: now(), text: `Scheduled ${KIND_NAME[k] || k} cancelled: they replied` }); }
        it.log.push({ at: now(), text: `Reply from ${last.from}: ${pick ? `picked ${pick.label}` : kind}` });
        changed++;
        if (kind === 'optout') { suppress(it); cancelSuppressed(); it.phase = 'finished'; it.status = 'Asked not to be contacted; no more emails'; break; }
        it.phase = 'replied'; it.status = pick ? `Picked a time: ${pick.label}. Book the call` : it.call ? `New reply · call booked ${slotLabel(it.call.start)}` : last.files?.length || /attach/i.test(body) ? 'Sent files: check the attachments' : kind === 'interested' ? 'Replied: interested' : kind === 'later' ? 'Replied: not now' : 'Replied'; if (it.drafts) delete it.drafts.answer;
      }
    } catch (e) { it.syncError = e.message; it.syncErrorAt = now(); }
  }
  if (changed) save();
  return changed;
}

/** Drops a closing "Best, <your name>" the AI adds anyway: the signature footer already carries it. */
export const noSignoff = (body, me) => String(body || '').trim().replace(/\n+(best|thanks|thank you|many thanks|regards|best regards|warm regards|kind regards|sincerely|cheers|all the best|talk soon)[,!.]?[ \t]*(\n+[ \t]*[^\n]{1,40})?[ \t]*$/i, '').trim();
export async function draftAnswer(idv, { model, cwd, engineFn = runTools }) {
  const it = get(idv); if (!it.replied) throw new Error('They haven’t replied yet.');
  const me = DB.settings;
  let times = [];
  let asked = null;
  if (it.replied.kind !== 'later') { try { const o = await openSlots(askedFor(it.replied.text)); times = o.slots; asked = o.asked; } catch {} }
  it.offered = times;
  const prompt = `Write a short reply from ${me.name} to this answer from ${it.toName || it.name}. Be warm and direct, like a person typing a quick reply: plain words, contractions, no em dashes, no exclamation marks, no stock phrases ("thanks for getting back to me", "I appreciate", "reaching out"). ${times.length ? `If they are open to talking, offer these open times for a ${me.callMinutes || 30}-minute call exactly as written, as a short list, and say you'll send a calendar invite with a video link once they pick one: ${times.map(t => t.label).join('; ')}.${asked ? (asked.free ? ' The first times on that list match the day or time they suggested; say so warmly.' : ' The calendar was checked and the day or time they suggested is not open; say so briefly and kindly, then offer the list.') : ' Do not say whether you are free or busy at any other time.'}` : 'If they are open to talking, propose a short call and ask which two times this week or next suit them.'} If they said not now, thank them and ask if you may check back in six months.${it.mode === 'target' ? ` True about AION: ${THESIS.status} Never claim AION owns any firm.${me.funding ? ` If they ask how a deal would be paid for: ${me.funding} (never claim money is already committed).` : ''}` : ''} No sign-off or signature (it is added after). Use only these facts; never invent any:\n${it.signals.map(x => `- ${x.text}`).join('\n')}\n\nTHEIR REPLY:\n"""${it.replied.text}"""\n\nReturn JSON only: {"body":""}`;
  const r = await engineFn({ prompt, model, cwd, timeoutMs: 180000 });
  const j = parseJson(r.text); if (!j?.body) throw new Error('The AI reply could not be read. Try again.');
  it.drafts.answer = { subject: '', body: noSignoff(j.body, me), used: [], check: unsupported(j.body, it.signals, me) }; save(); return it;
}
export async function sendAnswer(idv, { confirmed }) {
  if (!confirmed) throw new Error('Sending needs your confirmation.');
  return once(`${idv}:answer`, () => sendAnswerNow(idv));
}
async function sendAnswerNow(idv) {
  const it = get(idv), d = it.drafts?.answer, first = it.messages.find(m => m.threadId);
  if (!d?.body || !first) throw new Error('Nothing to send.');
  if (d.sentAt) throw new Error('This reply was already sent.');
  { const c = sendContent(idv, 'answer', ''); if (!c.ok) throw new Error(c.problems[0]); }
  const body = d.body + footer(DB.settings, 'answer');
  const r = await gmail.send({ from: it.sender, fromName: DB.settings.name, to: it.to, subject: `Re: ${first.subject}`, body, threadId: first.threadId, inReplyTo: first.messageId, references: it.messages.map(x => x.messageId).filter(Boolean).join(' ') });
  it.messages.push({ kind: 'answer', from: it.sender, to: it.to, subject: `Re: ${first.subject}`, body, sentAt: now(), gmailId: r.id, threadId: r.threadId, messageId: r.messageId });
  delete it.drafts.answer; // sent: the reply draft goes, so "Send reply" can't send it twice
  it.phase = 'conversation'; it.status = 'In conversation'; it.log.push({ at: now(), text: `Answered from ${it.sender}` }); save(); return it;
}

// ---------- 5. the board ----------

export function board() {
  const fu = DB.settings.followUpDays;
  return DB.items.map(it => {
    const sent = it.messages.filter(m => m.sentAt && !m.manual && m.kind in STEP), last = sent.at(-1);
    let next = null;
    if (!it.replied && last && it.phase !== 'finished') {
      const step = last.kind === 'email' ? 'followup1' : last.kind === 'followup1' ? 'followup2' : null;
      if (step && it.drafts?.[step]) { const due = weekday(addDays(sent[0].sentAt, last.kind === 'email' ? fu[0] : fu[1] ?? fu[0] + 6)); next = { kind: step, due, overdue: due <= now() }; }
    }
    const callPast = it.call && Date.parse(it.call.end) < Date.now() && !it.callHeld;
    return { call: it.call ? { start: it.call.start, past: !!callPast } : null, id: it.id, mode: it.mode, name: it.name, toName: it.toName, to: it.to, sender: it.sender, phase: it.phase, status: shownStatus(it), created: it.created, sentAt: sent[0]?.sentAt || null, days: daysSince(last?.sentAt), next, replied: it.replied ? { at: it.replied.at, kind: it.replied.kind } : null, signals: it.signals.length, search: it.search, entity: it.entity, pitch: it.pitch, replyTo: it.replied?.from || null, type: it.type || null, low: !!it.qc?.lowConfidence, scheduled: Object.entries(it.scheduled || {}).map(([kind, v]) => ({ kind, at: v.at, held: v.held || null })).sort((a, b) => a.at.localeCompare(b.at)) };
  });
}
// a draft to an address that isn't the owner's own can't be emailed, so it never reads "Ready for your OK" (list and header agree)
const shownStatus = it => it.phase === 'review' && it.to && !it.messages.some(m => m.sentAt) && addressCheck(it).block ? 'Not the owner’s own address: use the letter or find their email' : it.status;
export const item = idv => { const it = get(idv); const ot = othersFor(it).map(x => draftText(x.drafts)); for (const [k, d] of Object.entries(it.drafts || {})) if (d?.body) d.check = k === 'answer' ? unsupported(`${d.subject || ''}\n${d.body}`, it.signals, DB.settings) : checkDraft(it, d, ot); if (it.drafts?.form?.body && it.mode === 'target' && SALE_TALK.test(it.drafts.form.body)) it.drafts.form.check = [...(it.drafts.form.check || []), 'it talks about buying the firm, so it can’t go to a shared inbox staff read']; return { ...it, status: shownStatus(it), addr: addressCheck(it), preflight: Object.fromEntries([...Object.keys(STEP), 'form'].map(k => [k, preflight(idv, k)])), suppressed: DB.suppress.includes(it.to) }; };
export const suppressed = () => DB.suppress;
export function remove(idv) { const it = get(idv); if (it.messages.some(m => m.sentAt)) throw new Error('This one has been sent; finish it instead of deleting.'); DB.items = DB.items.filter(x => x.id !== idv); save(); }
export function finish(idv, why = 'Finished') { const it = get(idv); it.phase = 'finished'; it.status = why; it.log.push({ at: now(), text: why }); save(); return it; }
export function reset() { DB = { settings: { ...DEFAULTS }, items: [], suppress: [], suppressDomains: [] }; save(); }

// ---------- 6. calls: real open times from your calendars, then an invite ----------

const TZ = () => DB.settings.tz || 'America/New_York';
const partsIn = (d, tz) => Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short' }).formatToParts(d).map(p => [p.type, p.value]));
/** The instant for a local wall-clock time in a time zone (handles daylight saving). */
export function zoned(y, m, d, h, min, tz) {
  let t = Date.UTC(y, m - 1, d, h, min);
  for (let i = 0; i < 3; i++) { const p = partsIn(new Date(t), tz); const shown = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute); t += Date.UTC(y, m - 1, d, h, min) - shown; }
  return new Date(t);
}
// the time zone named as it really is (ET, CT, PT…), not always "ET"
export const slotLabel = iso => new Date(iso).toLocaleString('en-US', { timeZone: TZ(), weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }).replace(':00', '').replace(/\b([ECMP])[SD]T\b/, '$1T');

/** Pure: open slots of `minutes` on weekdays inside working hours, avoiding busy times, spread over days. */
export function pickSlots(busyList, { from = new Date(), days = 10, minutes = 30, hours = [9, 17], tz = 'America/New_York', max = 5, perDay = 2 } = {}) {
  const out = [], buf = 15 * 60_000, start = from.getTime() + 18 * 3_600_000; // never sooner than 18 hours out
  for (let k = 0; k <= days + 4 && out.length < max; k++) {
    const p = partsIn(new Date(from.getTime() + k * 86_400_000), tz);
    if (['Sat', 'Sun'].includes(p.weekday)) continue;
    let today = 0;
    for (let h = hours[0] * 60; h + minutes <= hours[1] * 60 && today < perDay && out.length < max; h += 30) {
      if (h >= 12 * 60 && h < 13 * 60) continue; // keep lunch free
      const a = zoned(+p.year, +p.month, +p.day, Math.floor(h / 60), h % 60, tz).getTime(), b = a + minutes * 60_000;
      if (a < start) continue;
      if (busyList.some(x => Date.parse(x.start) < b + buf && Date.parse(x.end) > a - buf)) continue;
      out.push({ start: new Date(a).toISOString(), end: new Date(b).toISOString() }); today++;
      h += 120; // spread the day's two options apart
    }
  }
  return out;
}

const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
/** The day and part of day an owner asked for ("next Tuesday afternoon"), or null. */
export function askedFor(text) {
  const t = String(text || '').toLowerCase(), day = DAYS.findIndex(d => t.includes(d) || new RegExp(`\\b${d.slice(0, 3)}\\b`).test(t));
  const part = /\bafternoon|after lunch|\bpm\b/.test(t) ? 'pm' : /\bmorning|\bam\b/.test(t) ? 'am' : null;
  return day < 0 && !part ? null : { day: day < 0 ? null : day, part };
}
export async function openSlots(pref = null) {
  const accs = gmail.accounts().filter(a => a.calendar && !a.error);
  if (!accs.length) return { slots: [], note: 'Connect a sender with Calendar allowed to offer your real open times.' };
  const from = new Date(), to = new Date(Date.now() + 16 * 86_400_000);
  const b = await gmail.busy(from.toISOString(), to.toISOString());
  const base = { from, minutes: DB.settings.callMinutes || 30, hours: DB.settings.hours || [9, 17], tz: TZ() };
  let slots = pickSlots(b, base).map(x => ({ ...x, label: slotLabel(x.start) }));
  let asked = null;
  if (pref) { // what they asked for, checked against the real calendars: matching times first, then the usual spread
    const dayOf = iso => DAYS.indexOf(new Date(iso).toLocaleDateString('en-US', { weekday: 'long', timeZone: TZ() }).toLowerCase());
    const hourOf = iso => +new Date(iso).toLocaleString('en-US', { hour: 'numeric', hour12: false, timeZone: TZ() });
    const fits = x => (pref.day == null || dayOf(x.start) === pref.day) && (!pref.part || (pref.part === 'pm' ? hourOf(x.start) >= 12 : hourOf(x.start) < 12));
    const match = pickSlots(b, { ...base, max: 60, perDay: 16 }).filter(fits).slice(0, 3).map(x => ({ ...x, label: slotLabel(x.start), asked: true }));
    asked = { ...pref, free: match.length > 0 };
    slots = [...match, ...slots.filter(x => !match.some(m => m.start === x.start))].slice(0, 5);
  }
  return { slots, asked, note: `Checked ${accs.map(a => a.email).join(' and ')} just now (${b.length} busy times in the next two weeks).` };
}

export async function bookCall(idv, opts = {}) {
  if (!opts.confirmed) throw new Error('Sending an invite needs your confirmation.');
  return once(`${idv}:invite`, () => bookCallNow(idv, opts));
}
async function bookCallNow(idv, { start, minutes }) {
  const it = get(idv); if (it.call) throw new Error('A call is already booked. Use “Pick another time” to change it.'); if (!EMAIL_RE.test(it.to)) throw new Error('Add their email address first.');
  if (isSuppressed(it.to, it.website)) throw new Error(`${it.to} (or someone at ${it.name}) asked not to be contacted.`);
  if (it.phase === 'finished') throw new Error('This outreach is closed.');
  if (!gmail.accounts().some(a => a.email === it.sender && a.calendar && !a.error)) throw new Error(`${it.sender} hasn’t allowed Calendar. Reconnect it in Outreach › Senders.`);
  const s = new Date(start); if (Number.isNaN(s.getTime()) || s.getTime() < Date.now()) throw new Error('Pick a time in the future.');
  const end = new Date(s.getTime() + (+minutes || DB.settings.callMinutes || 30) * 60_000);
  const me = DB.settings, who = it.toName || it.name;
  const ev = await gmail.createEvent(it.sender, { summary: `${me.name} / ${who}`, description: `Intro call between ${me.name} (${me.title}) and ${who} of ${it.name}.`, start: s.toISOString(), end: end.toISOString(), attendees: [it.to] });
  it.call = { start: s.toISOString(), end: end.toISOString(), link: ev.htmlLink, meet: ev.meet, eventId: ev.id };
  it.phase = 'conversation'; it.status = `Call booked ${slotLabel(s.toISOString())}`;
  it.log.push({ at: now(), text: `Invite sent from ${it.sender} for ${slotLabel(s.toISOString())}${ev.meet ? ' with a Google Meet link' : ''}` });
  save(); return it;
}

// ---------- 7. after the call: NDA, the books request, the books into Value Creation, the LOI ----------

const REQUEST_CORE = [
  'General ledger detail for the last 24–36 months (QuickBooks: Reports › General Ledger, exported to Excel)',
  'Profit and loss and balance sheet by year, plus the year to date',
  'Payroll summary by person or role (pay, bonus, hours) for the last 12 months',
  'Sales or invoices by client for the last 24 months, with each client’s start date',
  'Accounts receivable aging as of this month',
  'A list of staff: role, start date, full or part time, and who manages whom',
  'Copies of your top client agreements and your standard terms (how and when you get paid)',
  'Any loans, leases, or other debts, and anything the business owes or is owed outside the books',
  'Owner pay and any personal expenses run through the business (so true profit can be shown)'
];
const REQUEST_BY_SUB = {
  ecommerce: ['Revenue by client for 24 months, split into retainers, projects, and fees tied to brand sales (GMV or commission)', 'Ad spend, media or samples billed to clients at cost: how much, and whether it runs through your books', 'Who owns each client’s Seller Central, Vendor Central, Walmart and ad accounts (the brand, with your access, or you)', 'Client and retailer agreements: term, notice, change-of-control and any commission tails or clawbacks', 'Marketplace partner status (Amazon SPN, Walmart Solution Provider) and whether it moves with a sale', 'Team list: employees vs contractors and offshore staff, with role and which clients each serves'],
  talent: ['Placements by year: count, average fee, retained vs contingent, and the recruiter on each', 'Open searches today with fee and stage', 'Your candidate database or ATS export (counts only, no personal data yet)'],
  engineering: ['Project list for 24 months: client, fee, hours by role, overruns', 'Licenses and who holds each stamp or certification', 'Backlog of signed work'],
  supply_chain: ['Engagement list for 24 months: client, scope, fee type (retainer or project), length', 'Recurring retainers and their renewal dates'],
  compliance: ['Inspection or audit volume by month and by client', 'Certifications and accreditations, with renewal dates'],
  implementation: ['Project list with fixed-fee vs time-and-materials and margin on each', 'Software partner agreements and certification levels']
};
export const requestList = sub => [...REQUEST_CORE, ...(REQUEST_BY_SUB[sub] || [])];

/** Plain-English mutual NDA. A starting point for your lawyer, not legal advice. */
export function ndaText(it) {
  const me = DB.settings, date = new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
  return `MUTUAL CONFIDENTIALITY AGREEMENT

Date: ${date}
Between: ${me.legalName || 'AION'} ("AION"), and ${it.name} ("the Company").

1. Purpose. AION and the Company are discussing a possible investment in, or purchase of, the Company (the "Purpose"). Each may share information with the other for the Purpose only.

2. Confidential information. Anything shared about the business, its finances, clients, staff, pricing or plans, in any form, that is marked confidential or that a reasonable person would treat as confidential.

3. What each side agrees. Use it only for the Purpose; share it only with advisers, lenders and investors who need it and are bound to keep it confidential; protect it as carefully as its own; return or delete it on request.

4. Not covered. Information that is public through no fault of the receiving side, was already known to it, is received from someone else without a duty of confidence, or that the law requires it to disclose (with prompt notice where allowed).

5. No contact. AION will not contact the Company's staff, clients or suppliers about the Purpose without the Company's permission.

6. No obligation. Neither side has to complete any transaction. Nothing here transfers any rights in the information.

7. Term. Two years from the date above.

8. Law. This agreement is governed by the laws of the State of ${me.governingLaw || 'Virginia'}.

Signed for ${me.legalName || 'AION'}: ______________________   Name: ${me.name}   Title: ${me.title}

Signed for ${it.name}: ______________________   Name: ${it.toName || ''}   Title: ________________

This draft is a plain-English starting point. Have a lawyer review it before it is signed.`;
}

export function setDoc(idv, kind, body, title) {
  if (!['nda', 'request', 'loi'].includes(kind)) throw new Error('Unknown document.');
  const it = get(idv); it.docs ??= {};
  it.docs[kind] = { ...(it.docs[kind] || {}), title: title || it.docs[kind]?.title || kind, body: String(body).slice(0, 20000), updated: now() };
  save(); return it;
}
export function makeDoc(idv, kind, sub) {
  const it = get(idv);
  if (kind === 'nda') return setDoc(idv, 'nda', ndaText(it), 'Mutual confidentiality agreement (NDA)');
  if (kind === 'request') {
    const list = requestList(sub);
    return setDoc(idv, 'request', `Hi ${(it.toName || '').split(' ')[0] || 'there'},\n\nThank you again for the conversation. To take the next step, these are the items that would help us understand ${it.name}. Rough exports are fine, and anything you would rather share later is fine too:\n\n${list.map((x, i) => `${i + 1}. ${x}`).join('\n')}\n\nEverything stays confidential under our NDA. Reply with the files or a shared folder link, whichever is easier.`, 'What we’d like to see (books request)');
  }
  throw new Error('Unknown document.');
}

export const LOI_PROMPT = (it, d, me) => `Draft a short, plain-English, NON-BINDING letter of intent from ${me.legalName || 'AION'} to buy ${it.name}${it.toName ? ` from ${it.toName}` : ''}.
Use ONLY these numbers from AION's analysis of the company's own books (never invent others; write [[to agree]] where a term is unknown):
- Normalized yearly profit (EBITDA): $${Math.round(d.ebitda).toLocaleString()}
- Purchase price: $${Math.round(d.price).toLocaleString()} (${+(+d.multiple).toFixed(2)}x ${d.basis === 'revenue' ? 'revenue' : 'EBITDA'})
- Structure: bank loan $${Math.round(d.senior).toLocaleString()}, seller note $${Math.round(d.seller).toLocaleString()}, equity $${Math.round(d.equity).toLocaleString()}
${(d.stake ?? 1) < 1 ? `- What is bought: ${Math.round(d.stake * 100)}% of the company (a majority stake). The owner keeps ${Math.round((1 - d.stake) * 100)}%, worth about $${Math.round(d.rollover).toLocaleString()} of the equity above, rolled into the company instead of paid in cash, and keeps running the firm. Say this plainly.\n` : '- What is bought: 100% of the company (a full buyout), with the owner helping hand over on an agreed timeline.\n'}${d.wcPeg != null ? `- Working capital: the seller leaves a normal level of working capital in the business at closing, set at about $${Math.round(d.wcPeg).toLocaleString()} (the 12-month average from the books${d.deferred ? `, less $${Math.round(d.deferred).toLocaleString()} of retainers clients paid in advance for work not yet done` : ''}); the price moves up or down by any difference.\n` : '- Working capital: a normal level is left in the business at closing: [[to agree]].\n'}- Yearly revenue (last 12 months): $${Math.round(d.revenue).toLocaleString()}
${d.fees ? `- Deal costs (advisers, lender and closing fees): $${Math.round(d.fees).toLocaleString()}. The loan, seller note and equity together pay the price plus these costs, so the seller receives the full purchase price${(d.stake ?? 1) < 1 ? ': part in cash at closing, part as the seller note, and part as the share they keep' : ''}.` : ''}
AION's approach: ${THESIS.short} ${THESIS.philosophy}
Include: price and how it is paid; what is bought (the share above; assets or shares: [[to agree]]); the working capital target; ${DEAL_TERMS.loi.replace(/\{cap\}/g, PRICE.cap)}; the structure terms, each [[to agree]] unless given above: earnout (what it is measured on and for how long) if any, an escrow or holdback, whether the seller note waits behind the bank loan (standby), whether it is a purchase of assets, of shares or an F-reorganization, and a quality-of-earnings review by an outside accountant before closing; non-compete and non-solicit from the owner; the owner's transition role and keeping the team; the conditions (financing, final agreement, confirmation of the books); that only the confidentiality and exclusivity paragraphs bind; signature lines for ${me.name}, ${me.title}, and the owner.
Warm, respectful, under 500 words. End with: "This draft is for discussion and lawyer review."
Return JSON only: {"body":""}`;

export async function makeLoi(idv, numbers, { model, cwd, engineFn = runTools }) {
  const it = get(idv), me = DB.settings;
  if (!numbers?.price) throw new Error('Analyze this company’s books in Value Creation first: the LOI uses the price and structure from that analysis.');
  const r = await engineFn({ prompt: LOI_PROMPT(it, numbers, me), model, cwd, timeoutMs: 240000 });
  const j = parseJson(r.text); if (!j?.body) throw new Error('The LOI draft could not be read. Try again.');
  it.loiNumbers = numbers;
  return setDoc(idv, 'loi', String(j.body).trim(), 'Letter of intent (non-binding)');
}

/** Emails a document (as a PDF attachment) in the same thread. Only with your confirmation. */
export async function sendDoc(idv, kind, opts = {}) {
  if (!opts.confirmed) throw new Error('Sending needs your confirmation.');
  return once(`${idv}:doc:${kind}`, () => sendDocNow(idv, kind, opts));
}
async function sendDocNow(idv, kind, { pdf, note }) {
  const it = get(idv), doc = it.docs?.[kind]; if (!doc) throw new Error('Write the document first.');
  // the same version never goes twice; an edited version (saved after the last send) can be sent again
  if (doc.sentAt && !(doc.updated && Date.parse(doc.updated) > Date.parse(doc.sentAt))) throw new Error('This version was already sent. Edit and save it to send a new version.');
  { const c = sendContent(idv, 'doc', kind, { note }); if (!c.ok) throw new Error(c.problems[0]); }
  const first = it.messages.find(m => m.threadId);
  const subject = first ? `Re: ${first.subject}` : `${doc.title} — ${it.name}`;
  const body = kind === 'request' ? doc.body + footer(DB.settings, 'answer') : `${note || `Hi ${(it.toName || '').split(' ')[0] || 'there'},\n\nAttached is the ${doc.title.toLowerCase()} we discussed. Happy to walk through it or change anything.`}${footer(DB.settings, 'answer')}`;
  const attachments = kind === 'request' ? [] : [{ filename: `${doc.title.replace(/[^\w ()-]+/g, '').trim()} - ${it.name.replace(/[^\w &-]+/g, '')}.pdf`, mime: 'application/pdf', data: pdf }];
  if (kind !== 'request' && !pdf?.length) throw new Error('The PDF could not be made (is Google Chrome installed?).');
  const r = await gmail.send({ from: it.sender, fromName: DB.settings.name, to: it.to, subject, body, attachments, threadId: first?.threadId, inReplyTo: first?.messageId });
  it.messages.push({ kind: `doc:${kind}`, from: it.sender, to: it.to, subject, body, sentAt: now(), gmailId: r.id, threadId: r.threadId, messageId: r.messageId, attached: attachments.map(a => a.filename) });
  doc.sentAt = now();
  it.log.push({ at: now(), text: `Sent ${doc.title} to ${it.to}${attachments.length ? ' (PDF attached)' : ''}` });
  save(); return it;
}
export function linkDeal(idv, dealId) { const it = get(idv); it.dealId = String(dealId); it.log.push({ at: now(), text: 'Their books opened in Value Creation' }); if (it.mode === 'target') stageFor(it, 'books', 'Books received'); save(); return it; }
export async function listAttachments(idv) { const it = get(idv), first = it.messages.find(m => m.threadId); if (!first) return []; return (await gmail.attachments(it.sender, first.threadId)).filter(a => !it.messages.some(m => m.gmailId === a.messageId)); }
export async function getAttachment(idv, messageId, attachmentId) { const it = get(idv), first = it.messages.find(m => m.threadId); return gmail.attachment(it.sender, first.threadId, messageId, attachmentId); }

// ---------- 8. finding an email: the firm's own website first (free), then Hunter.io and Apollo / People Data Labs if keys
// exist. When nothing is confirmed, a guessed address from the firm's format may be suggested: it is labelled
// "Guess: check before sending" and is never chosen for you. ----------

// The firm's email format, learned from one real (name, address) pair: {first}@, {first}.{last}@, {f}{last}@ …
const FORMATS = [['{first}', (f, l) => f], ['{first}.{last}', (f, l) => `${f}.${l}`], ['{f}{last}', (f, l) => f[0] + l], ['{first}{last}', (f, l) => f + l], ['{first}_{last}', (f, l) => `${f}_${l}`], ['{f}.{last}', (f, l) => `${f[0]}.${l}`], ['{first}{l}', (f, l) => f + l[0]], ['{last}', (f, l) => l], ['{last}.{first}', (f, l) => `${l}.${f}`]];
const nameParts = n => { const w = String(n || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z\s-]/g, '').split(/\s+/).filter(Boolean); return w.length >= 2 ? [w[0], w.at(-1).replace(/-/g, '')] : null; };
export function formatOf(name, email) { const p = nameParts(name), local = String(email || '').split('@')[0].toLowerCase(); if (!p) return null; return FORMATS.find(([, fn]) => fn(...p) === local)?.[0] || null; }
export function applyFormat(format, name, domain) { const p = nameParts(name), f = FORMATS.find(([k]) => k === format); return p && f ? `${f[1](...p)}@${domain}` : null; }
const HUNTER = 'https://api.hunter.io/v2/';
const hunter = async (q, key) => { const r = await fetch(`${HUNTER}${q}&api_key=${encodeURIComponent(key)}`, { signal: AbortSignal.timeout(15000) }); const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.errors?.[0]?.details || `Hunter.io ${r.status}`); return j.data || {}; };

export async function findEmail(idv, { fetcher, hunterKey = process.env.HUNTER_API_KEY } = {}) {
  const it = get(idv);
  const raw = (it.website || '').trim().replace(/^https?:\/\//i, '').replace(/^www\./i, '').split(/[/?#\s]/)[0].toLowerCase();
  const domain = /^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(raw) ? raw : ''; // "Not found in public sources" is not a website
  const people = [it.toName, ...it.contacts.people.map(p => p.name)].filter(n => n && n.split(' ').length >= 2);
  if (!domain) throw new Error('This firm has no website on file, so there is nowhere to read an email from. Use the letter or call notes.');
  const found = [], tried = [];
  // 1. their own site: contact, about and team pages; only addresses on their own domain, copied exactly
  try {
    const r = await siteContacts(domain, people, fetcher ? { fetcher } : {}); tried.push(`their website (${r.pages} page${r.pages === 1 ? '' : 's'})`);
    for (const x of r.emails) found.push({ name: x.name, email: x.email, verified: true, url: x.url, source: 'their website' });
    for (const ph of r.phones) if (!it.contacts.other.some(o => o.value === ph.phone)) it.contacts.other.push({ kind: 'phone', value: ph.phone, url: ph.url });
    if (r.contactPage && !it.contacts.other.some(o => o.kind === 'contact_page')) it.contacts.other.push({ kind: 'contact_page', value: r.contactPage, url: r.contactPage });
  } catch {}
  // 2. Hunter.io, free plan (25 searches and 50 checks a month): the owner by name first, then the firm's email format
  let format = null, formatFrom = null;
  const known = [...new Set([...people, ...(it.contacts.people || []).map(p => p.name)])];
  for (const x of found) { if (format || GENERAL.test(x.email) || NOT_OWNER.test(x.email)) continue;
    const local = x.email.split('@')[0];
    format = (x.name && formatOf(x.name, x.email)) || known.map(n => formatOf(n, x.email)).find(Boolean) || (/^[a-z]{2,}[._][a-z]{2,}$/.test(local) ? (local.includes('.') ? '{first}.{last}' : '{first}_{last}') : null);
    if (format) formatFrom = `${x.email} on their website`; }
  if (hunterKey && people.length && !found.some(f => f.name && people.includes(f.name))) {
    tried.push('Hunter.io');
    try {
      for (const name of people.slice(0, 2)) {
        const [first, ...rest] = name.split(' ');
        const d = await hunter(`email-finder?domain=${encodeURIComponent(domain)}&first_name=${encodeURIComponent(first)}&last_name=${encodeURIComponent(rest.join(' '))}`, hunterKey);
        // only an address Hunter checked as deliverable counts as found; anything else is a guess you must choose yourself
        if (d.email && (d.score ?? 0) >= 70) { const ok = d.verification?.status === 'valid'; found.push({ name, email: d.email.toLowerCase(), verified: ok, ...(ok ? {} : { likely: true }), url: d.sources?.[0]?.uri || 'https://hunter.io', source: ok ? 'Hunter.io (checked deliverable)' : `Hunter.io (not checked, score ${d.score})`, score: d.score }); break; }
      }
      if (!found.some(f => f.source === 'Hunter.io') && !format) { const d = await hunter(`domain-search?domain=${encodeURIComponent(domain)}&limit=5`, hunterKey); if (d.pattern) { format = d.pattern; formatFrom = `Hunter.io’s format for ${domain}`; } }
    } catch (e) { it.log.push({ at: now(), text: `Hunter.io: ${e.message}` }); }
  }
  // 3. a likely address for the owner from the firm's format; never used until you choose it (a wrong one bounces)
  const owner = people[0];
  if (owner && !found.some(f => f.name === owner)) {
    // the firm's format first; after a bounce, the next most common one ({first}.{last}, {f}{last} …)
    const bad = new Set([...(it.badEmails || []), ...DB.suppress]), order = [...new Set([format || '{first}', ...FORMATS.map(([k]) => k)])];
    const pick = order.map(k => [k, applyFormat(k, owner, domain)]).find(([, g]) => g && !bad.has(g)) || [];
    const guess = pick[1]; if (pick[0] && pick[0] !== (format || '{first}')) { formatFrom = `the next most common format (${pick[0]}), after ${[...(it.badEmails || [])].join(', ')} bounced`; format = pick[0]; }
    if (guess && !it.contacts.emails.some(x => x.email === guess) && !isSuppressed(guess) && !(it.badEmails || []).includes(guess)) found.push({ name: owner, email: guess, verified: false, likely: true, url: null, source: format ? `the firm’s email format (${formatFrom})` : 'the most common format for small firms ({first}@)' });
  }
  // 4. paid sources, only when keys are set (a named owner's work email beats a general inbox)
  for (const name of (process.env.PDL_API_KEY || process.env.APOLLO_API_KEY) ? people.slice(0, 3) : []) {
    if (found.some(f => f.name === name)) continue;
    try {
      if (process.env.APOLLO_API_KEY) {
        const [first, ...rest] = name.split(' ');
        const r = await fetch('https://api.apollo.io/api/v1/people/match', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Api-Key': process.env.APOLLO_API_KEY }, body: JSON.stringify({ first_name: first, last_name: rest.join(' '), domain }) });
        const j = await r.json(); const e = j.person?.email; if (e && j.person?.email_status === 'verified') found.push({ name, email: e.toLowerCase(), verified: true, url: 'Apollo', source: 'Apollo' });
      }
      if (process.env.PDL_API_KEY && !found.some(f => f.name === name)) {
        const q = new URLSearchParams({ name, company: domain, min_likelihood: '6' });
        const r = await fetch(`https://api.peopledatalabs.com/v5/person/enrich?${q}`, { headers: { 'X-Api-Key': process.env.PDL_API_KEY } });
        const j = await r.json(); const e = j.data?.work_email; if (e && e.endsWith(domain)) found.push({ name, email: e.toLowerCase(), verified: true, url: 'People Data Labs', source: 'People Data Labs' });
      }
    } catch {}
  }
  if (process.env.PDL_API_KEY || process.env.APOLLO_API_KEY) tried.push('Apollo / People Data Labs');
  const fresh = found.filter(f => !it.contacts.emails.some(x => x.email === f.email) && !isSuppressed(f.email));
  const real = it.contacts.emails.filter(x => !x.likely);
  if (!fresh.some(f => !f.likely) && fresh.some(f => f.likely)) { for (const f of fresh) it.contacts.emails.push(f); it.log.push({ at: now(), text: `No confirmed owner email found (checked ${tried.join(', ')}). Likely address: ${fresh.find(f => f.likely).email}, from ${fresh.find(f => f.likely).source}` }); save(); return it; }
  if (!fresh.length && !bestEmail(real)) { it.log.push({ at: now(), text: `No email found (checked ${tried.join(' and ')})` }); save(); throw new Error(`No email is shown on ${tried.join(' or ')}. Use the contact form, letter or call notes.`); }
  for (const f of fresh) it.contacts.emails.push(f);
  // prefer a named owner's address; a general inbox (info@) is used only if nothing better exists
  const sure = it.contacts.emails.filter(x => !x.likely); // a likely address is only ever chosen by you
  const best = sure.find(x => x.name && (!it.toName || x.name === it.toName)) || bestEmail(sure);
  if (!best) { if (it.to && emailRank({ email: it.to }) >= 9) it.to = ''; it.log.push({ at: now(), text: `Only order, support or careers inboxes found (${it.contacts.emails.map(x => x.email).join(', ')}); use the contact form, letter or call notes` }); save(); throw new Error('Only order, support or careers inboxes are shown on their site, which won’t reach the owner. Use the contact form, letter or call notes.'); }
  const cur = it.to ? it.contacts.emails.find(x => x.email === it.to) || { email: it.to } : null;
  if (!cur || emailRank(best) < emailRank(cur) || (addressCheck(it).block && best.name)) { it.to = best.email; if (best.name) it.toName = best.name; }
  it.log.push({ at: now(), text: fresh.length ? `Found ${fresh.length} email${fresh.length === 1 ? '' : 's'} on ${[...new Set(fresh.map(f => f.source))].join(', ')}: ${fresh.map(f => f.email).join(', ')}` : 'No new email; kept the one on file' });
  if (it.phase === 'review') it.status = 'Ready for your OK';
  save(); return it;
}

// ---------- 9. many at once, and what's working ----------

export async function createMany(list, opts) {
  const made = [], skipped = [];
  for (const x of list.slice(0, 25)) { try { made.push((await createDraft({ ...opts, s: x.s, e: x.e })).id); } catch (e) { skipped.push({ name: x.e.company || x.e.name, why: e.message }); } }
  return { made, skipped };
}

/** Weekly results and what gets answers. Counted only from what actually happened in Gmail and your marks. */
export function results() {
  const items = DB.items, wk = iso => { const d = new Date(iso); d.setUTCHours(0, 0, 0, 0); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d.toISOString().slice(0, 10); };
  const weeks = {};
  const W = k => (weeks[k] ??= { week: k, contacted: 0, emails: 0, replies: 0, interested: 0, calls: 0 });
  for (const it of items) {
    const first = it.messages.find(m => m.sentAt && ['email', 'letter', 'call', 'form'].includes(m.kind));
    if (first) W(wk(first.sentAt)).contacted++;
    for (const m of it.messages.filter(m => m.sentAt && !m.manual)) W(wk(m.sentAt)).emails++;
    if (it.replied) { W(wk(it.replied.at)).replies++; if (it.replied.kind === 'interested') W(wk(it.replied.at)).interested++; }
    if (it.call) W(wk(it.call.start)).calls++;
  }
  const contacted = items.filter(it => it.messages.some(m => m.sentAt)), replied = contacted.filter(it => it.replied && it.replied.kind !== 'optout');
  const rate = (a, b) => b ? Math.round((a / b) * 100) : null;
  const by = f => { const g = {}; for (const it of contacted) { const k = f(it); if (!k) continue; (g[k] ??= { key: k, sent: 0, replied: 0 }); g[k].sent++; if (it.replied && it.replied.kind !== 'optout') g[k].replied++; } return Object.values(g).map(x => ({ ...x, rate: rate(x.replied, x.sent) })).sort((a, b) => b.sent - a.sent); };
  const usedKinds = it => { const d = it.drafts?.email; if (!d) return []; const ids = new Set(d.used || []); return [...new Set(it.signals.filter(s => ids.has(s.id)).map(s => s.kind))]; };
  const signalKinds = {}; for (const it of contacted) for (const k of usedKinds(it)) { (signalKinds[k] ??= { key: k, sent: 0, replied: 0 }); signalKinds[k].sent++; if (it.replied && it.replied.kind !== 'optout') signalKinds[k].replied++; }
  return {
    totals: { contacted: contacted.length, replied: replied.length, rate: rate(replied.length, contacted.length), interested: contacted.filter(it => it.replied?.kind === 'interested').length, calls: items.filter(it => it.call).length, optedOut: DB.suppress.length, bounced: items.filter(it => it.bounced).length },
    weeks: Object.values(weeks).sort((a, b) => a.week.localeCompare(b.week)).slice(-8),
    bySender: by(it => it.sender), byChannel: by(it => it.messages.find(m => m.sentAt)?.kind === 'email' ? 'Email' : { letter: 'Letter', call: 'Call', form: 'Contact form' }[it.messages.find(m => m.sentAt)?.kind] || null),
    bySignal: Object.values(signalKinds).map(x => ({ ...x, rate: rate(x.replied, x.sent) })).filter(x => x.sent >= 3).sort((a, b) => (b.rate ?? 0) - (a.rate ?? 0)),
    edited: { sent: contacted.filter(it => it.drafts?.email?.edited).length, of: contacted.length },
    // the funnel that matters: qualified conversations and deal steps, not opens
    funnel: (() => { const ORDER = ['met', 'nda', 'books', 'loi', 'diligence', 'closed'], past = (it, st) => ORDER.indexOf(it.stage) >= ORDER.indexOf(st);
      return [['Drafts written', items.filter(it => it.drafts).length], ['Sent', contacted.length], ['Bounced', contacted.filter(it => it.replied?.kind === 'bounce' || it.bounced).length], ['Replied', replied.length], ['Positive replies', contacted.filter(it => it.replied?.kind === 'interested').length],
        ['Conversations held', items.filter(it => it.callHeld || past(it, 'met')).length], ['Confirmed interest in selling', items.filter(it => past(it, 'nda') || it.confirmedInterest).length], ['NDA signed or later', items.filter(it => past(it, 'nda')).length], ['Books received or later', items.filter(it => past(it, 'books')).length]].map(([label, n]) => ({ label, n })); })(),
    // small A/B tests: positive replies by note type, length and angle, with the sample size and a 95% range (Wilson)
    tests: (() => { const wil = (k, n) => { if (!n) return null; const z = 1.96, p = k / n, d = 1 + z * z / n, c = (p + z * z / (2 * n)) / d, h = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d; return [Math.max(0, Math.round((c - h) * 100)), Math.min(100, Math.round((c + h) * 100))]; };
      const grp = (name, f) => { const g = {}; for (const it of contacted) { const k = f(it); if (!k) continue; (g[k] ??= { key: k, sent: 0, positive: 0 }); g[k].sent++; if (it.replied?.kind === 'interested') g[k].positive++; } return { name, rows: Object.values(g).map(x => ({ ...x, rate: rate(x.positive, x.sent), range: wil(x.positive, x.sent) })) }; };
      return [grp('Kind of note', it => it.type ? `${it.type} · ${TYPES[it.type]?.label || ''}` : null), grp('Length', it => it.variant?.length), grp('Angle', it => it.variant?.proposition), grp('Opening fact', it => usedKinds(it)[0] || null)].filter(t => t.rows.length); })()
  };
}

/** What to tell you about since last time: new replies, follow-ups that came due, calls coming up. Each once. */
export function alerts() {
  DB.alerted ??= [];
  const out = [], seen = new Set(DB.alerted), add = (k, title, body) => { if (!seen.has(k)) { out.push({ title, body }); DB.alerted.push(k); } };
  for (const x of board()) {
    if (x.replied && x.replied.kind !== 'optout') add(`r:${x.id}`, `${x.toName || x.name} replied`, `${x.name}: ${x.replied.kind === 'interested' ? 'interested' : x.replied.kind === 'later' ? 'not now' : 'a reply'}. Open AION › Outreach.`);
    if (x.next?.overdue) add(`f:${x.id}:${x.next.kind}`, `Follow-up due: ${x.name}`, 'Review it in AION › Outreach; nothing sends without your OK.');
  }
  for (const it of DB.items.filter(i => i.call)) { const h = (Date.parse(it.call.start) - Date.now()) / 3_600_000; if (h > 0 && h <= 2) add(`c:${it.id}`, `Call soon: ${it.toName || it.name}`, `${slotLabel(it.call.start)}. The brief is in AION › Outreach.`); }
  if (out.length) { DB.alerted = DB.alerted.slice(-1000); save(); }
  return out;
}
