// Writes schemas/provider-manifest.v1.schema.json from the built package (run after `npm run build`).
import { writeFileSync } from 'node:fs';
const { PROVIDER_MANIFEST_JSON_SCHEMA } = await import('../dist/index.js');
writeFileSync(new URL('../schemas/provider-manifest.v1.schema.json', import.meta.url), JSON.stringify(PROVIDER_MANIFEST_JSON_SCHEMA, null, 2) + '\n');
console.log('wrote schemas/provider-manifest.v1.schema.json');
