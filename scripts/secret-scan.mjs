/**
 * Section 11.11: no secrets in the repository. A small high-signal scan of tracked files.
 * shortcut: regex scan, not full gitleaks; replace with gitleaks in CI when chunk 11 adds it.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const git = (args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' });

const files = git(['ls-files', '-z']).split('\0').filter(Boolean);
const findings = [];

for (const file of files) {
  const base = file.split('/').pop();
  if (base === '.env' || (base.startsWith('.env.') && base !== '.env.example')) {
    findings.push(`${file}: environment file is tracked`);
    continue;
  }
  if (!/\.(ts|tsx|js|mjs|cjs|json|md|sql|ya?ml|toml|sh|ps1|txt|example)$/i.test(file)) continue;

  let text;
  try {
    text = readFileSync(`${ROOT}/${file}`, 'utf8');
  } catch {
    continue;
  }
  if (text.includes('\0')) continue;

  const patterns = [
    ['private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
    ['AWS access key', /\bAKIA[0-9A-Z]{16}\b/],
    ['GitHub token', /\bgh[pousr]_[A-Za-z0-9]{36,}\b/],
    ['Stripe live key', /\bsk_live_[A-Za-z0-9]{20,}\b/],
    ['Slack token', /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/],
    ['Google API key', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ];
  for (const [label, pattern] of patterns) {
    const match = pattern.exec(text);
    if (!match) continue;
    const line = text.slice(0, match.index).split('\n').length;
    findings.push(`${file}:${line}: possible ${label}`);
  }
}

if (findings.length > 0) {
  console.error('secret scan failed:');
  for (const finding of findings) console.error(`  ${finding}`);
  process.exit(1);
}

console.log(`secret scan clean: ${files.length} tracked files`);
