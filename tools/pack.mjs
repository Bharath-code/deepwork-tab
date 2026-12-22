import { existsSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = new URL('..', import.meta.url).pathname;

const RUNTIME_ENTRIES = [
  'manifest.json',
  'schema.json',
  'background',
  'content',
  'icons',
  'intercept',
  'lib',
  'options',
  'popup',
  'ritual',
  'shared',
  'welcome'
];

const FORBIDDEN_PATTERNS = [
  /(^|\/)\.git(\/|$)/,
  /(^|\/)\.DS_Store$/,
  /jwk\.json$/i,
  /(^|\/)(test|tests|tools|site|heartbeat|founder|store-listing|node_modules)(\/|$)/,
  /\.env/i
];

function fail(msg) {
  console.error(`PACK FAILED: ${msg}`);
  process.exit(1);
}

const manifest = JSON.parse(readFileSync(join(ROOT, 'manifest.json'), 'utf8'));
if (!manifest.version) fail('manifest.json is missing a version field');

for (const entry of RUNTIME_ENTRIES) {
  if (!existsSync(join(ROOT, entry))) {
    fail(`required runtime entry missing: ${entry}`);
  }
}

const distDir = join(ROOT, 'dist');
mkdirSync(distDir, { recursive: true });
const outFile = join(distDir, `deepwork-tab-v${manifest.version}.zip`);
if (existsSync(outFile)) rmSync(outFile);

execFileSync(
  'zip',
  ['-r', '-q', '-X', outFile, ...RUNTIME_ENTRIES, '-x', '**/.DS_Store', '*.DS_Store'],
  { cwd: ROOT, stdio: 'inherit' }
);

const entries = execFileSync('unzip', ['-Z1', outFile], { encoding: 'utf8' })
  .split('\n')
  .map((line) => line.trim())
  .filter(Boolean);

if (!entries.includes('manifest.json')) {
  fail('manifest.json not found at archive root');
}

for (const item of entries) {
  for (const pat of FORBIDDEN_PATTERNS) {
    if (pat.test(item)) {
      rmSync(outFile, { force: true });
      fail(`forbidden file matched in zip: ${item}`);
    }
  }
}

const kb = (statSync(outFile).size / 1024).toFixed(1);
console.log(`Packed ${entries.length} files (${kb} KB) -> dist/deepwork-tab-v${manifest.version}.zip`);
