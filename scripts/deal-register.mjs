// Read-only: re-tags every saved opportunity (all searches, every lane) with its v13 acquisition track and writes a register
// JSON for the deal-register workbook. Never edits the workspace. Unknown facts stay null.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { rankAll } from '../lib/search/rank.mjs';
import { trackFor } from '../lib/search/buybox.mjs';
import { segmentOf, SEGMENT, TRACK_LABEL } from '../lib/thesis.mjs';
const dir = process.argv[2], out = process.argv[3];
const searches = readdirSync(dir).filter(f => f.endsWith('.json')).map(f => { try { return JSON.parse(readFileSync(path.join(dir, f), 'utf8')); } catch { return null; } }).filter(Boolean);
const R = rankAll(searches, { niche: true });
const lanes = [['ranked', R.ranked], ['marketed', R.listed], ['off-thesis', R.offNiche], ['outside buy box', R.outside]];
const ent = new Map(); for (const s of searches) for (const e of s.entities || []) ent.set(`${s.id}|${e.id}`, { s, e });
const rows = [];
for (const [lane, list] of lanes) for (const x of list) {
  const { s, e } = ent.get(`${x.search}|${x.entity}`) || {};
  const seg = segmentOf(e?.industry, e?.summary), track = trackFor(e || {});
  rows.push({ name: x.name, listing: e?.listingTitle || null, source: e?.source || (e?.listed ? 'marketplace/broker listing' : 'AION Search (proprietary)'), url: x.website || e?.url || null, firstSeen: s?.createdAt || s?.created || null, lastVerified: e?.checkedAt || s?.finishedAt || s?.updatedAt || null, lane, track, trackLabel: TRACK_LABEL[track] || 'No track (off-thesis or unconfirmed)', segment: SEGMENT[seg]?.label || null, industry: e?.industry || null, geography: x.place || null, people: x.size?.people ?? null, ebitdaRoughFromHeadcount: x.size ? `${Math.round(x.size.ebitda[0] / 1e3)}K–${Math.round(x.size.ebitda[1] / 1e3)}K (headcount estimate, not books)` : null, owner: x.owner || null, numberTwo: x.numberTwo ? `${x.numberTwo.title || ''} ${x.numberTwo.name || ''}`.trim() : null, buyBox: x.box?.status, boxReasons: (x.box?.reasons || []).join('; '), intent: x.scores?.intent?.label, strongFit: !!x.strongFit, score: x.score, next: x.scores?.next || null, dealStage: e?.deal?.stage || null, search: x.search });
}
writeFileSync(out, JSON.stringify({ generated: new Date().toISOString(), searches: searches.length, rows }, null, 1));
const by = k => rows.reduce((m, r) => (m[r[k]] = (m[r[k]] || 0) + 1, m), {});
console.log('rows', rows.length, by('lane'), by('track'));
