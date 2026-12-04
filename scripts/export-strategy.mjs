// Writes the canonical strategy (lib/strategy.mjs) to config/aion-strategy.json for the financial model, documents and
// other agents. Run after any change to lib/strategy.mjs: node scripts/export-strategy.mjs
import { writeFileSync, mkdirSync } from 'node:fs';
import { STRATEGY } from '../lib/strategy.mjs';
const out = new URL('../config/aion-strategy.json', import.meta.url);
mkdirSync(new URL('../config/', import.meta.url), { recursive: true });
writeFileSync(out, JSON.stringify(STRATEGY, null, 2) + '\n');
console.log('wrote', out.pathname);
