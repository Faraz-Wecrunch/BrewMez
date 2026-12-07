import { readFile } from 'node:fs/promises';

// Prints only the status blocks a session needs, so the start-up report stays small.
const root = new URL('..', import.meta.url);
const status = await readFile(new URL('IMPLEMENTATION_STATUS.md', root), 'utf8');
const spec = await readFile(
  new URL('Coffee Ordering Platform Technical Spec (MVP First).md', root),
  'utf8',
);

const statusLines = status.split(/\r?\n/);
const readBlock = (heading) => {
  const start = statusLines.findIndex((line) => heading.test(line));
  if (start === -1) return '';
  let end = start + 1;
  while (end < statusLines.length && !/^## /.test(statusLines[end])) end += 1;
  return statusLines.slice(start, end).join('\n').trim();
};

const header = statusLines.slice(0, 3).join('\n');
const next = readBlock(/^## Next/);
const open = readBlock(/^## Open questions/);

if (!next) {
  console.error('IMPLEMENTATION_STATUS.md has no "## Next" heading');
  process.exit(1);
}

console.log(header);
console.log(`\n${next}`);
if (open) console.log(`\n${open}`);

const chunk = /\bchunk (\d+)|\bnext: (\d+)/i.exec(next);
const number = chunk?.[1] ?? chunk?.[2];
if (!number) process.exit(0);

const specLines = spec.split(/\r?\n/);
const start = specLines.findIndex((line) => new RegExp(`^${number}\\. \\*\\*`).test(line));
if (start === -1) {
  console.log(`\n(spec section 14 has no entry for chunk ${number})`);
  process.exit(0);
}
let end = start + 1;
while (end < specLines.length && !/^\d+\. \*\*/.test(specLines[end]) && !/^## /.test(specLines[end])) {
  end += 1;
}
console.log(`\n${specLines.slice(start, end).join('\n').trim()}`);
