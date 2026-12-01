// "Approve & schedule all" in a headless browser (never a visible window), on a throwaway workspace with fake Gmail
// and no AI:   node tests/ui/bulk-schedule.mjs
// Seeds 3 personal drafts and 1 generic one, starts AION on a free port against that folder, then clicks through:
// the button, the plain-words preview (days, times, full text, Edit), the "Left out" list with Fix, Confirm schedule,
// the status line, Pause all / Resume and Cancel all. Desktop and phone width.
import { spawn } from 'node:child_process'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const WS = fs.mkdtempSync(path.join(os.tmpdir(), 'aion-bulk-ui-')), PORT = 8900 + Math.floor(Math.random() * 80), BASE = `http://127.0.0.1:${PORT}`;
const env = { ...process.env, AION_WORKSPACE: WS, AION_OFFLINE: '1', AION_GMAIL_MOCK: '1', AION_SENDERS: 'sender-one@example.com', PORT: String(PORT) };
const sleep = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0; const ok = (n, c, x = '') => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + n + (x && !c ? ' — ' + String(x).slice(0, 300) : '')); };

// ---- seed the throwaway workspace (a child process, so the env above applies to the libraries) ----
const seed = `
const OUT = await import(${JSON.stringify(path.join(ROOT, 'lib/outreach/outreach.mjs'))}); const GM = await import(${JSON.stringify(path.join(ROOT, 'lib/outreach/gmail.mjs'))}); const MEM = await import(${JSON.stringify(path.join(ROOT, 'lib/search/memory.mjs'))});
const dir = ${JSON.stringify(path.join(WS, 'outreach'))}; MEM.initMemory(${JSON.stringify(path.join(WS, 'memory'))}); OUT.initOutreach(dir); GM.connectUrl(1, 'sender-one@example.com');
OUT.setSettings({ address: '123 Main St, Norfolk, VA 23510', dailyCap: 45, dailyLimit: 45 });
const s = { id: 'sui', mode: 'target', created: new Date().toISOString(), objective: 'x', entities: [] };
const L = n => 'abcdefghij'[n] + 'k'; const W = (n, k) => 'qz' + L(n) + 'abcdefghijklm'[k];
for (const n of [0, 1, 2, 3]) {
  const generic = n === 3, own = 'Pat Roe' + L(n);
  const e = { id: 'f' + n, company: 'Vex' + L(n) + ' Brokers', website: 'https://vex' + L(n) + '.test', location: 'Austin, TX', industry: 'Retail placement broker', scored: true, score: 70, owner: own, contacts: [{ name: own, title: 'Owner' }],
    contactInfo: [{ person: own, kind: 'email', value: 'pat@vex' + L(n) + '.test', verified: true }],
    verifiedFacts: [{ text: 'Vex' + L(n) + ' Brokers opened a ' + W(n, 1) + ' showroom in Dayton in March 2026', url: 'https://x.test/a' }, { text: 'Won the ' + W(n, 2) + ' supplier award in 2025', url: 'https://x.test/b' }] };
  s.entities.push(e); MEM.ingest(s);
  const body = generic ? 'Hi, a short note about your firm. Would a call next week work?' : 'Hi Pat, the ' + W(n, 1) + ' showroom ' + W(n, 3) + ' in Dayton sounded like ' + W(n, 4) + ' real growth. I ' + W(n, 5) + ' a firm like yours ' + W(n, 6) + ' for the long term and ' + W(n, 7) + ' would value ' + W(n, 8) + ' a short talk. Could ' + W(n, 9) + ' Thursday work?';
  const d = { email: { subject: 'The ' + W(n, 1) + ' showroom', body }, followup1: { body: 'Pat, one more thought on the ' + W(n, 2) + ' award.' }, followup2: { body: 'Pat, last note from me about ' + W(n, 10) + '.' }, letter: { body: 'Dear Pat' }, call: { body: '- ask' }, form: { body: 'Hello' }, why: 'x' };
  const it = await OUT.createDraft({ s, e, model: 'x', cwd: dir, engineFn: async () => ({ text: JSON.stringify(d) }) });
  for (let i = 0; i < 300 && OUT.get(it.id).phase === 'writing'; i++) await new Promise(r => setTimeout(r, 10));
}
console.log('seeded', OUT.bulkSummary().ready);`;
const sf = path.join(WS, 'seed.mjs'); fs.writeFileSync(sf, seed);
await new Promise((res, rej) => { const p = spawn(process.execPath, [sf], { env, stdio: 'inherit' }); p.on('exit', c => c ? rej(new Error('seed failed')) : res()); });

const server = spawn(process.execPath, [path.join(ROOT, 'server.mjs')], { env, stdio: 'ignore' });
for (let i = 0; i < 80; i++) { try { if ((await fetch(`${BASE}/api/outreach/state`)).ok) break; } catch {} await sleep(250); }

// ---- headless Chrome ----
const PROF = fs.mkdtempSync(path.join(os.tmpdir(), 'aion-bulk-cdp-')), CDP = 9400 + Math.floor(Math.random() * 80);
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', '--disable-gpu', `--remote-debugging-port=${CDP}`, '--window-size=1280,1000', `--user-data-dir=${PROF}`, 'about:blank']);
let wsu; for (let i = 0; i < 60 && !wsu; i++) { await sleep(250); try { wsu = (await (await fetch(`http://127.0.0.1:${CDP}/json`)).json()).find(x => x.type === 'page')?.webSocketDebuggerUrl; } catch {} }
const sock = new WebSocket(wsu); await new Promise(r => sock.onopen = r);
let id = 0; const pend = {}, errs = [];
sock.onmessage = m => { const d = JSON.parse(m.data); if (d.id && pend[d.id]) { pend[d.id](d.result || d); delete pend[d.id]; }
  if (d.method === 'Runtime.exceptionThrown') errs.push(d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text);
  if (d.method === 'Page.javascriptDialogOpening') cmd('Page.handleJavaScriptDialog', { accept: true }); };
const cmd = (method, params = {}) => new Promise(r => { const i = ++id; pend[i] = r; sock.send(JSON.stringify({ id: i, method, params })); });
const ev = async e => (await cmd('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true })).result?.value;
const click = async (sel, wait = 900) => { const hit = await ev(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return false; e.click(); return true; })()`); await sleep(wait); return hit; };
const text = sel => ev(`document.querySelector(${JSON.stringify(sel)})?.innerText || ''`);
await cmd('Runtime.enable'); await cmd('Page.enable');
const BANNED = /\b(cron|queue|dry[- ]?run|api|transport|token|plan ?id|bulk)\b/i;

try {
  for (const width of [1280, 390]) {
    await cmd('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: width < 500 });
    await cmd('Page.navigate', { url: BASE }); await sleep(1800);
    await click('[data-app="ps"]', 600); await click('[data-pstab="out"]', 1200);
    const label = await text('[data-testid="out-bulk"]');
    if (width === 1280) {
      ok('One clear button: Approve & schedule all (4)', /^Approve & schedule all \(4\)$/.test(label.trim()), label);
      await click('[data-testid="out-bulk"]', 1200);
      const pv = await text('[data-testid="out-bulk-preview"]');
      ok('Preview says how many and over how many days, in plain words', /Schedule 3 emails and 6 follow-ups/.test(pv) && /Up to 45 a day, over \d+ weekdays?/.test(pv), pv.slice(0, 300));
      ok('Preview lists the day, the time with its time zone, the owner and the firm', /(Monday|Tuesday|Wednesday|Thursday|Friday)/.test(pv) && /\d:\d\d\s?[AP]M [ECMP][SD]?T/.test(pv) && /Pat Roeak/.test(pv) && /Vexak Brokers/.test(pv), pv.slice(0, 500));
      await click('.bprow summary', 400);
      const mail = await text('.bprow .bpmail');
      ok('Each email can be read in full, with an Edit link', /Hi Pat, the qz/.test(mail) && /no thanks/.test(mail) && /Edit/.test(mail), mail.slice(0, 200));
      const left = await text('[data-testid="out-bulk-left"]');
      ok('Left out (needs a personal detail), one line each, with Fix', /Left out \(needs a personal detail\)/.test(left) && /Vexdk Brokers/.test(left) && /Fix/.test(left), left);
      ok('Nothing technical in the preview', !BANNED.test(pv), pv.match(BANNED)?.[0]);
      ok('One big Confirm schedule button plus Cancel', (await text('[data-testid="out-bulk-confirm"]')) === 'Confirm schedule' && !!(await ev(`!!document.querySelector('#obpno')`)));
      await click('#obpno', 500); ok('Cancel closes it and schedules nothing', !(await ev(`!!document.querySelector('#obulkdlg')`)) && (await (await fetch(`${BASE}/api/outreach/state`)).json()).bulk.scheduled === 0);
      await click('[data-testid="out-bulk"]', 1200); await click('[data-testid="out-bulk-confirm"]', 1500);
      const st = await text('[data-testid="out-bulk-status"]');
      ok('After confirming: a calm status line', /^Scheduled: \d+ (today|tomorrow|Monday|Tuesday|Wednesday|Thursday|Friday|[A-Z][a-z]{2} \d+)/.test(st) && /Replies stop follow-ups automatically/.test(st), st);
      ok('Scheduled on the server: 3 firms, 9 emails', (await (await fetch(`${BASE}/api/outreach/state`)).json()).bulk.scheduled === 9);
      ok('The button now counts only the one left out', /\(1\)/.test(await text('[data-testid="out-bulk"]')));
      await click('[data-testid="out-pause"]', 1200);
      ok('Pause all: says paused, offers Resume', /Paused/.test(await text('[data-testid="out-bulk-status"]')) && (await text('[data-testid="out-pause"]')) === 'Resume');
      await click('[data-testid="out-pause"]', 1200); ok('Resume', (await text('[data-testid="out-pause"]')) === 'Pause all');
      // Fix opens that firm's draft
      await click('[data-testid="out-bulk"]', 1200); await click('[data-testid="out-bulk-left"] [data-bpedit]', 1500);
      ok('Fix opens the draft to edit', /Vexdk Brokers/.test(await ev('document.body.innerText')) && !(await ev(`!!document.querySelector('#obulkdlg')`)));
      await click('#oback', 1200);
    } else {
      const fits = await ev(`document.documentElement.scrollWidth <= window.innerWidth + 1`);
      ok('Phone width: no sideways scrolling on the Outreach page', fits);
      await click('[data-testid="out-bulk"]', 1200);
      ok('Phone width: the preview fits the screen', await ev(`(() => { const d = document.querySelector('.bpd'); return !!d && d.getBoundingClientRect().width <= window.innerWidth + 1; })()`));
      await click('#obpno', 400);
      await click('[data-testid="out-cancel-all"]', 1500);
      ok('Cancel all clears every scheduled email', (await (await fetch(`${BASE}/api/outreach/state`)).json()).bulk.scheduled === 0);
    }
  }
  ok('No page errors', !errs.length, errs.join(' | '));
} catch (e) { ok('script ran', false, e.message); }
sock.close(); chrome.kill(); server.kill(); await sleep(500);
try { fs.rmSync(PROF, { recursive: true, force: true }); fs.rmSync(WS, { recursive: true, force: true }); } catch {}
console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
