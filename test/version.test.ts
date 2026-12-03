import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PAY_CONTRACT_MAJOR, PAY_CONTRACT_VERSION } from '../src/index';

describe('version', () => {
  it('PAY_CONTRACT_VERSION equals package.json and the CHANGELOG top entry', () => {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    expect(PAY_CONTRACT_VERSION).toBe(pkg.version); expect(Number(pkg.version.split('.')[0])).toBe(PAY_CONTRACT_MAJOR);
    expect(readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8')).toMatch(new RegExp(`^## ${pkg.version.replace(/\./g, '\\.')}\\b`, 'm'));
  });
});
