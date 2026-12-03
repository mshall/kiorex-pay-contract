#!/usr/bin/env node
// kiorly-pay-scaffold: generate a new provider adapter skeleton (manifest, wire format, adapter, contract test, onboarding checklist).
// Usage: kiorly-pay-scaffold --id acme_pay --name "Acme Pay" --out <dir> [--countries EG,SA] [--currencies EGP,SAR] [--force]
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, all) => { if (a.startsWith('--')) acc.push([a.slice(2), all[i + 1] && !all[i + 1].startsWith('--') ? all[i + 1] : 'true']); return acc; }, []));
const fail = (m) => { console.error(`kiorly-pay-scaffold: ${m}`); process.exit(1); };
const id = args.id; const name = args.name ?? id; const out = args.out;
if (!id || !/^[a-z][a-z0-9_]{1,39}$/.test(id)) fail('--id must be lower case [a-z0-9_], 2-40 chars');
if (!out) fail('--out <dir> is required');
const list = (v, def) => (v ?? def).split(',').map((x) => x.trim().toUpperCase()).filter(Boolean);
const countries = list(args.countries, 'EG'); const currencies = list(args.currencies, 'EGP');
if (countries.some((c) => !/^[A-Z]{2}$/.test(c))) fail('--countries must be ISO 3166-1 alpha-2');
if (currencies.some((c) => !/^[A-Z]{3}$/.test(c))) fail('--currencies must be ISO 4217');
const pascal = id.split('_').map((p) => p[0].toUpperCase() + p.slice(1)).join('');
const vars = { ID: id, NAME: name, CONST: id.toUpperCase(), PASCAL: pascal, CAMEL: pascal[0].toLowerCase() + pascal.slice(1), COUNTRIES: countries.map((c) => `'${c}'`).join(', '), CURRENCIES: currencies.map((c) => `'${c}'`).join(', ') };
const tdir = join(dirname(fileURLToPath(import.meta.url)), '..', 'templates', 'adapter');
const dest = join(out, id);
if (existsSync(dest) && readdirSync(dest).length && args.force !== 'true') fail(`${dest} exists and is not empty (use --force to overwrite)`);
mkdirSync(dest, { recursive: true });
const written = [];
for (const f of readdirSync(tdir).filter((x) => x.endsWith('.tmpl'))) {
  const body = readFileSync(join(tdir, f), 'utf8').replace(/\{\{(\w+)\}\}/g, (m, k) => (k in vars ? vars[k] : m));
  const target = join(dest, f.replace(/\.tmpl$/, '')); writeFileSync(target, body); written.push(target);
}
console.log(`kiorly-pay-scaffold: created ${written.length} files in ${dest}\n${written.map((w) => `  ${w}`).join('\n')}\nNext: docs/PROVIDER_ONBOARDING.md (fill the TODOs, link the official docs, run the contract kit).`);
