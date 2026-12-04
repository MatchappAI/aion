// Runs the underwriting engine on the three illustrative (synthetic) cases and writes the results the workbook builder uses.
import { writeFileSync } from 'node:fs';
import { underwrite, rollup, holdVsSell } from '../lib/underwrite.mjs';
import { t1Base, t2Excellent, t3Small } from '../tests/fixtures/underwrite-cases.mjs';
const out = process.argv[2] || 'model-export.json';
const strip = r => ({ ...r, runs: Object.fromEntries(Object.entries(r.runs).map(([k, R]) => [k, { st: R.st, sched: R.sched.rows, base: R.base, down: R.down, stress: R.stress, liq: R.liq, liqStress: R.liqStress, ret: R.ret, retDown: R.retDown, leverage: R.leverage, seniorLeverage: R.seniorLeverage, collateralCoverage: R.collateralCoverage }])) });
const cases = { t1: t1Base(), t2: t2Excellent(), t3: t3Small() };
const res = { generated: new Date().toISOString(), cases, results: {}, rollup: {} };
for (const [k, d] of Object.entries(cases)) res.results[k] = strip(underwrite(d));
res.rollup = {
  t1_5y: rollup(cases.t1), t1_5y_growth3: rollup(cases.t1, { growth: 0.03 }), t1_5y_down20: rollup(cases.t1, { decline: 0.2 }), t1_platform_only: rollup(cases.t1, { addOnYears: [] }),
  t1_overpay45: rollup(cases.t1, { addOnMultiple: 4.5 }), t1_10y: rollup(cases.t1, { years: 10, addOnYears: [2, 3, 4, 5, 6, 7, 8, 9, 10], growth: 0.03 }),
  t2_5y: rollup(cases.t2, { addOnEbitda: 400e3 }), hold: holdVsSell(cases.t1, { growth: 0.03 }),
};
writeFileSync(out, JSON.stringify(res, null, 1)); console.log('wrote', out);
