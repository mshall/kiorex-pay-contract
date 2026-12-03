import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';

import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { checkAdapterConformance, validateManifest } from '../src/index';

const dir = mkdtempSync(join(process.cwd(), 'test', '.scaffold-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('adapter scaffold generator', () => {
  it('generates manifest, wire, adapter, contract test and checklist; ports conform; manifest refuses the TODO docs link until filled', async () => {
    const out = execFileSync('node', ['scripts/scaffold-adapter.mjs', '--id', 'acme_pay', '--name', 'Acme Pay', '--out', dir, '--countries', 'EG,SA', '--currencies', 'EGP,SAR'], { encoding: 'utf8' });
    expect(out).toMatch(/created 5 files/);
    for (const f of ['manifest.ts', 'wire.ts', 'adapter.ts', 'contract.test.ts', 'README.md']) expect(existsSync(join(dir, 'acme_pay', f))).toBe(true);
    expect(readFileSync(join(dir, 'acme_pay', 'adapter.ts'), 'utf8')).toContain('export function createAcmePayAdapter');
    const mod = await import(join(dir, 'acme_pay', 'adapter.ts'));
    const adapter = mod.createAcmePayAdapter({ fetch: async () => ({ ok: true, status: 200, text: async () => '{}' }) });
    expect(checkAdapterConformance(adapter).issues.filter((i: { path: string }) => i.path.startsWith('ports'))).toEqual([]);
    expect(validateManifest(adapter.manifest).issues.map((i) => i.path)).toEqual(['docs[0].url']);
    expect(adapter.manifest.countries).toEqual(['EG', 'SA']);
  });
  it('refuses a bad id and an existing directory', () => {
    expect(() => execFileSync('node', ['scripts/scaffold-adapter.mjs', '--id', 'Bad-Id', '--out', dir], { stdio: 'pipe' })).toThrow();
    expect(() => execFileSync('node', ['scripts/scaffold-adapter.mjs', '--id', 'acme_pay', '--out', dir], { stdio: 'pipe' })).toThrow();
  });
});
