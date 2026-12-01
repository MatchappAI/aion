// "Approve & schedule all" (2026-11-30): proves the schedule really works. Fake Gmail (nothing leaves this Mac), a temp
// folder (never the real workspace), and a simulated clock that ticks minute by minute through three weeks exactly as the
// server's one-minute timer does (check replies, then send what is due). Names and addresses are placeholders.
// Set AION_DRYRUN_LOG=<file> to write every simulated send to a log.
import { test, mock } from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
process.env.AION_GMAIL_MOCK = '1'; process.env.AION_OFFLINE = '1'; process.env.AION_SENDERS = 'sender-one@example.com';
const OUT = await import('../lib/outreach/outreach.mjs');
const GM = await import('../lib/outreach/gmail.mjs');
const MEM = await import('../lib/search/memory.mjs');

const MIN = 60_000, H = 60 * MIN, D = 24 * H;
const START = Date.parse('2026-12-07T13:00:00Z'); // Monday Dec 7, 2026, 8:00 AM Eastern
mock.timers.enable({ apis: ['Date'], now: START });
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aion-bulk-'));
MEM.initMemory(dir); OUT.initOutreach(dir); GM.initGmail(dir);
GM.connectUrl(8765, 'sender-one@example.com');
OUT.setSettings({ address: '123 Main St, Norfolk, VA 23510', dailyCap: 45, dailyLimit: 45, followUpDays: [4, 10] });
const s = { id: 'sbulk', mode: 'target', created: new Date().toISOString(), objective: 'Retail sales brokers', subsector: null, entities: [] };
const wait = async f => { for (let i = 0; i < 400 && !f(); i++) await new Promise(r => setTimeout(r, 10)); };
let seed = 7; const rng = () => (seed = (seed * 16807) % 2147483647) / 2147483647; // the same plan on every run
const L = n => String.fromCharCode(97 + Math.floor(n / 26) % 26, 97 + n % 26);
const W = (n, k) => `qz${L(n)}${String.fromCharCode(97 + k)}`; // a word only this firm's email uses

// a personal draft: greets the owner, names a dated fact from their research, nothing shared with another firm's email
const personal = n => ({
  email: { subject: `The ${W(n, 1)} showroom`, body: `Hi Pat, the ${W(n, 1)} showroom ${W(n, 3)} in Dayton sounded like ${W(n, 4)} real growth for Vex${L(n)} Brokers. I ${W(n, 5)} a firm like yours ${W(n, 6)} for the long term and ${W(n, 7)} would value ${W(n, 8)} a short talk ${W(n, 9)} about it. Could ${W(n, 10)} Thursday work?`, used: [] },
  followup1: { body: `Pat, one more thought on the ${W(n, 2)} award.`, used: [] }, followup2: { body: `Pat, last note from me about ${W(n, 11)}.`, used: [] },
  letter: { body: 'Dear Pat', used: [] }, call: { body: '- ask', used: [] }, form: { body: 'Hello', used: [] }, why: 'x' });
const generic = () => ({ email: { subject: 'Your firm', body: 'Hi, a short note about your firm. Would a call next week work?', used: [] }, followup1: { body: 'Following up.', used: [] }, followup2: { body: 'Last note.', used: [] }, letter: { body: 'Dear owner', used: [] }, call: { body: '- ask', used: [] }, form: { body: 'Hello', used: [] }, why: 'x' });
const placeholder = n => { const d = personal(n); d.email.body = d.email.body.replace('Hi Pat,', 'Hi [First Name],'); return d; };
async function firm(n, drafts, { owner = true } = {}) {
  const e = { id: `f${n}`, company: `Vex${L(n)} Brokers`, website: `https://vex${L(n)}.test`, location: 'Austin, TX', industry: 'Retail placement broker', scored: true, score: 70,
    ...(owner ? { owner: `Pat Roe${L(n)}`, contacts: [{ name: `Pat Roe${L(n)}`, title: 'Owner' }] } : {}),
    contactInfo: [{ person: owner ? `Pat Roe${L(n)}` : 'Company', kind: 'email', value: `pat@vex${L(n)}.test`, verified: true }],
    verifiedFacts: [{ text: `Vex${L(n)} Brokers opened a ${W(n, 1)} showroom in Dayton in March 2026`, url: `https://vex${L(n)}.test/news` }, { text: `Won the ${W(n, 2)} supplier award in 2025`, url: `https://vex${L(n)}.test/award` }] };
  s.entities.push(e); MEM.ingest(s);
  const it = await OUT.createDraft({ s, e, model: 'x', cwd: dir, engineFn: async () => ({ text: JSON.stringify(drafts) }) });
  await wait(() => OUT.get(it.id).phase !== 'writing'); return OUT.get(it.id);
}

const N = 100, items = [];
const bad = {};
test('setup: 100 personal drafts and 4 that are not personal enough', async () => {
  for (let n = 0; n < N; n++) items.push(await firm(n, personal(n)));
  bad.generic = await firm(200, generic()); bad.generic2 = await firm(201, generic());
  bad.placeholder = await firm(202, placeholder(202)); bad.noOwner = await firm(203, personal(203), { owner: false });
  assert.ok(items.every(it => it.status === 'Ready for your OK'), items.find(it => it.status !== 'Ready for your OK')?.status);
  assert.equal(OUT.bulkSummary().ready, N + 4);
});

let plan;
test('the preview: every email, its time and its text; drafts that are not personal enough are left out with a reason', () => {
  plan = OUT.planBulk({ rng });
  const left = Object.fromEntries(plan.excluded.map(x => [x.id, x.reasons.join(' | ')]));
  assert.equal(plan.excluded.length, 4);
  assert.match(left[bad.generic.id], /greet Pat by name/); assert.match(left[bad.generic.id], /No specific fact/);
  assert.match(left[bad.generic2.id], /Also in an email to another firm|No specific fact/);
  assert.match(left[bad.placeholder.id], /placeholder/);
  assert.match(left[bad.noOwner.id], /Owner’s name not known/);
  assert.equal(plan.totals.firms, N); assert.equal(plan.totals.emails, N); assert.equal(plan.totals.followups, 2 * N);
  const first = plan.entries.find(x => x.kind === 'email');
  assert.match(first.body, /Hi Pat, the qz/); assert.match(first.body, /no thanks/, 'footer with the opt-out line is shown'); assert.ok(first.facts.length >= 1);
  // the rules: at most 45 a day (every kind together), weekdays only, 9:00–17:00 Eastern, at least 5 minutes apart
  const byDay = {}; for (const x of plan.entries) (byDay[x.day] ??= []).push(Date.parse(x.at));
  for (const [day, ts] of Object.entries(byDay)) {
    assert.ok(ts.length <= 45, `${day}: ${ts.length}`);
    ts.sort((a, b) => a - b); for (let i = 1; i < ts.length; i++) assert.ok(ts[i] - ts[i - 1] >= 5 * MIN, `${day} gap`);
    for (const t of ts) { const p = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hourCycle: 'h23', weekday: 'short', hour: '2-digit' }).formatToParts(new Date(t)); const wd = p.find(x => x.type === 'weekday').value, h = +p.find(x => x.type === 'hour').value;
      assert.ok(!['Sat', 'Sun'].includes(wd), `${day} weekend`); assert.ok(h >= 9 && h < 17, `${day} hour ${h}`); assert.equal(t % MIN, 0); }
  }
  const first45 = plan.days.map(d => d.emails);
  assert.deepEqual(first45.slice(0, 3), [45, 45, 10], 'up to 45 first emails a day, the rest roll to the next weekdays');
  // follow-ups: 4 and 10 days after the first email, a weekend moves to Monday, never before the first email
  for (const it of items) { const mine = plan.entries.filter(x => x.id === it.id), e = Date.parse(mine.find(x => x.kind === 'email').at), f1 = Date.parse(mine.find(x => x.kind === 'followup1').at), f2 = Date.parse(mine.find(x => x.kind === 'followup2').at);
    assert.ok(f1 - e >= 4 * D - 9 * H && f2 - f1 >= D - 9 * H, it.name); }
  assert.equal(OUT.bulkSummary().scheduled, 0, 'a preview schedules nothing');
});

test('confirming schedules exactly the preview; the preview works once', () => {
  assert.throws(() => OUT.bulkSchedule(plan.planId), /confirmation/);
  const r = OUT.bulkSchedule(plan.planId, { confirmed: true });
  assert.equal(r.scheduled, N); assert.equal(r.sends, 3 * N); assert.deepEqual(r.skipped, []);
  assert.throws(() => OUT.bulkSchedule(plan.planId, { confirmed: true }), /expired or was already used/);
  assert.equal(OUT.bulkSummary().scheduled, 3 * N); assert.equal(OUT.get(items[0].id).status, 'Scheduled');
  for (const x of plan.entries) assert.equal(OUT.get(x.id).scheduled[x.kind].at, x.at);
});

test('three weeks on a simulated clock: everything goes out at its time, replies and opt-outs stop the rest, edits are held', async () => {
  const replier = items[0], stopper = items[1], editor = items[2];
  // after approving, you edit follow-up 1 for one firm: that one must never go out without a new approval
  OUT.editItem(editor.id, { kind: 'followup1', body: 'Pat, a changed note about the award.' });
  const due = new Map(plan.entries.map(x => [`${x.id}|${x.kind}`, Date.parse(x.at)]));
  const log = [], sendsAt = [];
  const tz = { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' };
  const say = (t, text) => log.push(`${new Date(t).toLocaleString('en-US', tz)} ET  ${text}`);
  const seen = new Set();
  const reply = (it, body) => { const th = OUT.get(it.id).messages.find(m => m.threadId).threadId; GM.fake.threads[th].push({ id: `r${it.id}`, from: `Pat <pat@${it.website.replace('https://', '')}>`, subject: 'Re: hi', body, at: new Date().toISOString() }); };
  let replied = false, stopped = false;
  for (let t = START; t <= START + 17 * D; t += MIN) {
    mock.timers.setTime(t);
    const sentTo = it => OUT.get(it.id).messages.find(m => m.threadId && m.sentAt);
    if (!replied && sentTo(replier) && t >= Date.parse(sentTo(replier).sentAt) + H) { reply(replier, 'Sure, happy to talk next week.'); replied = true; say(t, `${replier.name} replies "Sure, happy to talk"`); }
    if (!stopped && sentTo(stopper) && t >= Date.parse(sentTo(stopper).sentAt) + 2 * H) { reply(stopper, 'Please stop emailing me.'); stopped = true; say(t, `${stopper.name} replies "Please stop emailing me"`); }
    if (OUT.hasDue()) { await OUT.syncReplies(); await OUT.runScheduled(); } // exactly what the server's minute timer does
    for (const it of [...items, ...Object.values(bad)]) for (const m of OUT.get(it.id).messages) if (m.sentAt && !seen.has(`${it.id}|${m.kind}`)) {
      seen.add(`${it.id}|${m.kind}`); sendsAt.push({ id: it.id, kind: m.kind, t: Date.parse(m.sentAt) });
      say(Date.parse(m.sentAt), `SENT (fake Gmail) ${m.kind.padEnd(9)} ${it.name} -> ${m.to}`); }
  }
  // every send happened in the minute it was scheduled for
  for (const x of sendsAt) assert.ok(Math.abs(x.t - due.get(`${x.id}|${x.kind}`)) < MIN, `${x.id} ${x.kind} late`);
  // never more than 45 a day
  const perDay = {}; for (const x of sendsAt) { const k = new Date(x.t).toLocaleDateString('en-CA', { timeZone: 'America/New_York' }); perDay[k] = (perDay[k] || 0) + 1; }
  assert.ok(Object.values(perDay).every(n => n <= 45), JSON.stringify(perDay));
  // the reply and the opt-out stopped that owner's follow-ups the moment they were read
  for (const it of [replier, stopper]) { const x = OUT.get(it.id); assert.deepEqual(x.messages.filter(m => m.sentAt).map(m => m.kind), ['email']); assert.deepEqual(Object.keys(x.scheduled || {}), []); assert.ok(x.log.some(l => /cancelled: they replied/.test(l.text))); }
  assert.ok(OUT.isSuppressed(stopper.to)); assert.equal(OUT.get(stopper.id).phase, 'finished');
  // the edited follow-up was held, never sent
  const ed = OUT.get(editor.id); assert.ok(!ed.messages.some(m => m.kind === 'followup1')); assert.match(ed.scheduled.followup1.held, /Changed after you approved/);
  // drafts left out of the bulk never went anywhere
  for (const it of Object.values(bad)) assert.equal(OUT.get(it.id).messages.length, 0);
  // everything else went out: 100 first emails, follow-ups for all but the replier, the opt-out and the edited one
  const count = k => sendsAt.filter(x => x.kind === k).length;
  assert.equal(count('email'), N); assert.equal(count('followup1'), N - 3); assert.equal(count('followup2'), N - 2);
  assert.equal(GM.fake.n >= sendsAt.length, true);
  log.unshift(`AION schedule dry run: ${N} firms approved with "Approve & schedule all" on Mon Dec 7, 2026 8:00 AM ET; fake Gmail only (nothing sent), simulated clock ticking every minute for 17 days.`,
    `Daily limit 45 (all kinds together), weekdays 9 AM-5 PM ET, at least 5 minutes apart. Sends per day: ${JSON.stringify(perDay)}`, '');
  const file = process.env.AION_DRYRUN_LOG || path.join(dir, 'dry-run.log'); fs.writeFileSync(file, log.join('\n') + '\n');
});

test('the daily limit holds at send time across all items, and a bulk email held by it moves to the next weekday', async () => {
  mock.timers.setTime(Date.parse('2027-01-04T14:00:00Z')); // Monday 9:00 AM ET
  OUT.setSettings({ dailyLimit: 2 });
  const a = await firm(300, personal(300)), b = await firm(301, personal(301)), c = await firm(302, personal(302));
  await OUT.sendStep(a.id, 'email', { confirmed: true }); await OUT.sendStep(b.id, 'email', { confirmed: true });
  // a manual send is refused too
  assert.match(OUT.preflight(c.id, 'email').problems.join(), /limit of 2 emails across all your inboxes/);
  const P = OUT.planBulk({ rng }); assert.equal(P.entries.find(x => x.id === c.id && x.kind === 'email').day, '2027-01-05', 'today is full: it plans tomorrow');
  OUT.bulkSchedule(P.planId, { confirmed: true });
  // force the case: its time comes while today is still full (another send used up the day)
  OUT.get(c.id).scheduled.email.at = new Date(Date.now() + 10 * MIN).toISOString();
  mock.timers.setTime(Date.now() + 11 * MIN);
  assert.equal(await OUT.runScheduled(), 0);
  const moved = OUT.get(c.id).scheduled.email; assert.ok(!moved.held); assert.equal(moved.moved, 1);
  assert.equal(new Date(moved.at).toLocaleDateString('en-CA', { timeZone: 'America/New_York' }), '2027-01-05');
  OUT.setSettings({ dailyLimit: 45 });
});

test('pause all sends nothing until resumed; cancel all clears every scheduled email', async () => {
  const d = await firm(400, personal(400)); const P = OUT.planBulk({ rng }); OUT.bulkSchedule(P.planId, { confirmed: true });
  const at = Date.parse(OUT.get(d.id).scheduled.email.at);
  OUT.pauseAll(true); assert.equal(OUT.bulkSummary().paused, true);
  mock.timers.setTime(at + MIN); assert.equal(OUT.hasDue(), false); assert.equal(await OUT.runScheduled(), 0);
  OUT.pauseAll(false); assert.equal(await OUT.runScheduled(), 1, 'resumed: it goes');
  const n = OUT.cancelAllScheduled(); assert.ok(n >= 2); assert.equal(OUT.bulkSummary().scheduled, 0);
});

test('a draft changed between the preview and the confirm is left out of the schedule', async () => {
  const e = await firm(500, personal(500)); const P = OUT.planBulk({ rng });
  OUT.editItem(e.id, { kind: 'email', body: OUT.get(e.id).drafts.email.body + ' Thanks.' });
  const r = OUT.bulkSchedule(P.planId, { confirmed: true });
  assert.deepEqual(r.skipped.map(x => [x.id, x.reason]), [[e.id, 'changed after the preview']]);
  assert.ok(!OUT.get(e.id).scheduled?.email);
  mock.timers.reset();
});
