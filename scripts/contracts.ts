import { readFile, writeFile } from 'node:fs/promises';
import { contractCatalog, openApiDocument } from '../packages/contracts/specification.ts';
import { contractExamples } from '../packages/fixtures/contract-examples.ts';

for (const [name, value] of Object.entries(contractExamples))
  contractCatalog[name as keyof typeof contractCatalog].parse(value);
if (Object.keys(contractCatalog).some((name) => !(name in contractExamples)))
  throw new Error('Every contract must have a validated example.');
for (const [name, value] of [
  ['openapi.json', openApiDocument()],
  ['examples.json', contractExamples],
] as const) {
  const url = new URL(`../packages/contracts/${name}`, import.meta.url),
    content = `${JSON.stringify(value, null, 2)}\n`;
  if (process.argv.includes('--check')) {
    if ((await readFile(url, 'utf8')) !== content)
      throw new Error(`Contract artifact is stale: ${name}. Run pnpm contracts:generate.`);
  } else await writeFile(url, content);
}
console.log('Contract examples validate; generated OpenAPI/schema artifacts are current.');
