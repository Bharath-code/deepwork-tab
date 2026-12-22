import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../shared/tokens.css', import.meta.url), 'utf8');

const hexes = (block) => Object.fromEntries([...block.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6})\b/gi)].map((m) => [m[1], m[2]]));
const light = hexes(css.match(/^:root\s*{([^}]*)}/m)[1]);
const dark = { ...light, ...hexes(css.match(/@media\s*\(prefers-color-scheme:\s*dark\)\s*{\s*:root\s*{([^}]*)}/)[1]) };

const toRgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

const lum = (hex) => {
  const [r, g, b] = toRgb(hex)
    .map((c) => c / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

const ratio = (a, b) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

// APCA-W3 0.0.98G-4g perceptual contrast Lc
function apcaLc(fgHex, bgHex) {
  const toY = (hex) => {
    const [r, g, b] = toRgb(hex).map((v) => (v / 255) ** 2.4);
    let y = 0.2126729 * r + 0.7151522 * g + 0.072175 * b;
    if (y < 0.022) y += (0.022 - y) ** 1.414;
    return y;
  };
  const yTxt = toY(fgHex);
  const yBg = toY(bgHex);
  if (Math.abs(yBg - yTxt) < 0.0005) return 0;
  if (yBg > yTxt) {
    const sapc = (yBg ** 0.56 - yTxt ** 0.57) * 1.14;
    return sapc < 0.1 ? 0 : (sapc - 0.027) * 100;
  }
  const sapc = (yBg ** 0.65 - yTxt ** 0.62) * 1.14;
  return sapc > -0.1 ? 0 : (sapc + 0.027) * 100;
}

const textTokens = ['ink', 'ink-2', 'ink-3', 'accent-ink', 'settled', 'ember', 'ochre'];
const grounds = ['ground', 'surface', 'raised'];
const wcagPairs = [
  ...textTokens.flatMap((fg) => grounds.map((bg) => [fg, bg, 4.5])),
  ['on-accent', 'accent', 4.5],
  ['accent-ink', 'ground', 3],
  ['accent-ink', 'surface', 3]
];

for (const [name, theme] of [['light', light], ['dark', dark]]) {
  test(`token contrast meets WCAG 2.2 AA (${name})`, () => {
    const fails = wcagPairs
      .map(([fg, bg, min]) => [fg, bg, min, ratio(theme[fg], theme[bg])])
      .filter(([, , min, r]) => r < min)
      .map(([fg, bg, min, r]) => `${fg} on ${bg}: ${r.toFixed(2)} < ${min}`);
    assert.deepEqual(fails, []);
  });

  test(`body and label contrast meets APCA perceptual floors (${name})`, () => {
    const checks = [
      ['ink', 'ground', 75],
      ['ink', 'surface', 75],
      ['ink-2', 'surface', 60],
      ['accent-ink', 'surface', 60],
      ['on-accent', 'accent', 60]
    ];
    const fails = checks
      .map(([fg, bg, min]) => [fg, bg, min, Math.abs(apcaLc(theme[fg], theme[bg]))])
      .filter(([, , min, lc]) => lc < min)
      .map(([fg, bg, min, lc]) => `${fg} on ${bg}: |Lc| ${lc.toFixed(1)} < ${min}`);
    assert.deepEqual(fails, []);
  });
}

test('contrast math matches the WCAG reference', () => {
  assert.equal(ratio('#000000', '#ffffff').toFixed(1), '21.0');
  assert.equal(ratio('#777777', '#ffffff').toFixed(2), '4.48');
});

test('tokens.css enforces UI engineering discipline (no blur animations, no transition:all, separate high-contrast blocks)', () => {
  assert.ok(!/filter:\s*blur\(/.test(css), 'tokens.css should not animate filter:blur');
  assert.ok(!/transition:\s*all\b/.test(css), 'tokens.css must not use transition: all');
  assert.match(css, /@media\s*\(prefers-contrast:\s*more\)\s*and\s*\(prefers-color-scheme:\s*light\)/);
  assert.match(css, /@media\s*\(prefers-contrast:\s*more\)\s*and\s*\(prefers-color-scheme:\s*dark\)/);
  assert.match(css, /@media\s*\(hover:\s*hover\)\s*and\s*\(pointer:\s*fine\)/);
});
