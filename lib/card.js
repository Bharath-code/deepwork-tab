import { SITE_HOST } from '../shared/config.js';
import { formatFocusDuration, MINS_PER_HELD } from './insights.js';

export const CARD_W = 1200;
export const CARD_H = 630;
export const CARD_HOST = SITE_HOST;

export function cardModel({ intercepts = 0, queued = 0, held = null } = {}, streakDays = 0, things = 0) {
  if (!intercepts && !queued) return null;
  const n = intercepts || queued;
  const noun = intercepts ? 'held' : 'shelved';
  const lines = [];
  if (intercepts && queued) lines.push(`${queued} shelved for later`);
  if (held > 0) lines.push(`~${formatFocusDuration(held * MINS_PER_HELD)} focus protected`);
  if (things) lines.push(`${things} One Thing${things === 1 ? '' : 's'} finished`);
  if (streakDays >= 2) lines.push(`Day ${streakDays} under the cap`);
  return { numeral: String(n), label: `tab${n === 1 ? '' : 's'} ${noun} this week`, lines, host: CARD_HOST };
}

const MARK = [
  [86.452, 23.851, 108.138, 51.045], [109.388, 56.521, 101.648, 90.431], [98.146, 94.823, 66.808, 109.914],
  [61.192, 109.914, 29.854, 94.823], [26.352, 90.431, 18.612, 56.521], [19.862, 51.045, 41.548, 23.851]
];
const ACCENT_ARC = [46.609, 21.414, 81.391, 21.414];

function drawMark(ctx, x, y, size) {
  const k = size / 128;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(k, k);
  ctx.lineWidth = 14;
  ctx.lineCap = 'round';
  ctx.strokeStyle = '#d6d2c9';
  for (const [x1, y1, x2, y2] of MARK) {
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.arc(64, 64, 46, Math.atan2(y1 - 64, x1 - 64), Math.atan2(y2 - 64, x2 - 64));
    ctx.stroke();
  }
  ctx.strokeStyle = '#1b5e44';
  ctx.beginPath();
  ctx.arc(64, 64, 46, Math.atan2(ACCENT_ARC[1] - 64, ACCENT_ARC[0] - 64), Math.atan2(ACCENT_ARC[3] - 64, ACCENT_ARC[2] - 64));
  ctx.stroke();
  ctx.restore();
}

/** Warm Daylight Studio share card (1200x630 PNG). */
export function drawCard(ctx, model) {
  const g = ctx.createLinearGradient(0, 0, CARD_W, CARD_H);
  g.addColorStop(0, '#faf9f6');
  g.addColorStop(1, '#f0ede6');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, CARD_W, CARD_H);

  // Subtle editorial border inset
  ctx.strokeStyle = '#e2dfd8';
  ctx.lineWidth = 2;
  ctx.strokeRect(32, 32, CARD_W - 64, CARD_H - 64);

  ctx.fillStyle = '#1b5e44';
  ctx.textBaseline = 'alphabetic';
  ctx.font = '600 220px Geist, system-ui, sans-serif';
  ctx.fillText(model.numeral, 84, 300);

  ctx.font = '500 40px Geist, system-ui, sans-serif';
  ctx.fillStyle = '#18181b';
  ctx.fillText(model.label, 88, 368);

  ctx.font = '500 26px "Geist Mono", ui-monospace, monospace';
  ctx.fillStyle = '#57534e';
  model.lines.forEach((l, i) => ctx.fillText(l, 88, 428 + i * 38));

  drawMark(ctx, 84, CARD_H - 130, 56);
  ctx.font = '600 26px Geist, system-ui, sans-serif';
  ctx.fillStyle = '#18181b';
  ctx.fillText('DeepWork Tab', 154, CARD_H - 92);
  ctx.textAlign = 'right';
  ctx.font = '400 22px "Geist Mono", ui-monospace, monospace';
  ctx.fillStyle = '#57534e';
  ctx.fillText(model.host, CARD_W - 84, CARD_H - 92);
  ctx.textAlign = 'left';
}

export async function renderCard(model) {
  await document.fonts?.load('600 100px Geist');
  await document.fonts?.load('500 24px "Geist Mono"');
  const canvas = new OffscreenCanvas(CARD_W, CARD_H);
  drawCard(canvas.getContext('2d'), model);
  return canvas.convertToBlob({ type: 'image/png' });
}
