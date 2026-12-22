import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, extname } from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = new URL('..', import.meta.url).pathname;

function walk(dir, exts, out = []) {
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === '.git' || entry === '.wrangler') continue;
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) walk(full, exts, out);
    else if (exts.includes(extname(full))) out.push(full);
  }
  return out;
}

function fail(msg) {
  console.error(`CHECK FAILED: ${msg}`);
  process.exit(1);
}

console.log('1/5 Checking JavaScript syntax across all modules...');
const jsDirs = ['background', 'content', 'intercept', 'lib', 'options', 'popup', 'ritual', 'shared', 'tools', 'welcome', 'heartbeat/src', 'test'];
const jsFiles = jsDirs.flatMap((d) => walk(join(ROOT, d), ['.js', '.mjs']));
for (const file of jsFiles) {
  execFileSync(process.execPath, ['--check', file], { stdio: 'inherit' });
}
console.log(`    OK (${jsFiles.length} files verified)`);

console.log('2/5 Checking token sync between shared/tokens.css and site/tokens.css...');
const sharedTokens = readFileSync(join(ROOT, 'shared/tokens.css'), 'utf8');
const siteTokensPath = join(ROOT, 'site/tokens.css');
if (!existsSync(siteTokensPath)) {
  console.log('    OK (site/tokens.css not generated in fresh checkout; gitignored build artifact)');
} else {
  const siteTokens = readFileSync(siteTokensPath, 'utf8');
  if (sharedTokens !== siteTokens) {
    fail('site/tokens.css is out of sync with shared/tokens.css. Run: cp shared/tokens.css site/tokens.css');
  }
  console.log('    OK');
}

console.log('3/5 Linting extension CSS discipline...');
const extCssFiles = [
  'shared/tokens.css',
  'intercept/intercept.css',
  'popup/popup.css',
  'options/options.css',
  'welcome/welcome.css',
  'ritual/ritual.css',
  'site/style.css'
];
for (const rel of extCssFiles) {
  const css = readFileSync(join(ROOT, rel), 'utf8');
  if (/transition\s*:\s*all\b/i.test(css)) fail(`${rel} uses forbidden transition: all`);
  if (/(?<!backdrop-)filter\s*:\s*blur\(/i.test(css)) fail(`${rel} uses forbidden filter: blur()`);
  if (/var\(--(lumen|bg|card|muted|ok|warn)\b/.test(css) && !rel.startsWith('site/')) fail(`${rel} references removed legacy token alias`);
}
console.log(`    OK (${extCssFiles.length} stylesheets verified)`);

console.log('4/5 Verifying manifest.json integrity...');
const manifest = JSON.parse(readFileSync(join(ROOT, 'manifest.json'), 'utf8'));
if (manifest.manifest_version !== 3) fail('manifest_version must be 3');
if (manifest.content_scripts) fail('static content_scripts forbidden; register dynamically after optional grant');
if (!manifest.permissions.includes('favicon')) fail('manifest.json missing favicon permission');
console.log('    OK');

console.log('5/5 Running full unit, contrast, and security test suite...');
execFileSync(process.execPath, ['--test'], { cwd: ROOT, stdio: 'inherit' });
console.log('\nALL CHECKS PASSED.');
