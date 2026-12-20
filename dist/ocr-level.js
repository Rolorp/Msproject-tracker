import { levelBadges } from './ocr-panels.js?v=0.11.2';
import { panelPixels, pixelCanvas } from './ocr-pixels.js?v=0.11.2';

export async function readBadgeLevel(worker, source, expBox, cancelled, search) {
  const badges = levelBadges(source, expBox, search);
  if (!badges.length) return undefined;
  const height = expBox.y1 - expBox.y0;
  const bounds = {
    x0: Math.max(0, badges[0].x0 - height * .08),
    x1: Math.min(source.width, badges.at(-1).x1 + height * .08),
    y0: Math.max(0, Math.min(...badges.map(badge => badge.y0)) - height * .025),
    y1: Math.min(source.height, Math.max(...badges.map(badge => badge.y1)) + height * .04)
  };
  for (const [mode, binary] of [['7', false], ['13', true]]) {
    if (cancelled()) return undefined;
    await worker.setParameters({ tessedit_pageseg_mode: mode, tessedit_char_whitelist: '0123456789' });
    const { data } = await worker.recognize(pixelCanvas(panelPixels(source, bounds, { invert: true, whiteText: true, binary, threshold: 132 })));
    const raw = data.text.replace(/\s+/g, '');
    if (/^[1-9]\d{0,2}$/.test(raw) && raw.length === badges.length && data.confidence >= 40) return Number(raw);
  }
  return retryLevel(worker, source, badges, height, cancelled);
}

export async function retryLevel(worker, source, badges, height, cancelled) {
  // The wide, closely spaced white glyphs can collapse into a single digit.
  // Retry only two aligned tiles, preserving the original order and digit count.
  if (badges.length !== 2 || Math.abs(badges[0].y0 - badges[1].y0) > height * .2 ||
      Math.abs(badges[0].y1 - badges[1].y1) > height * .2) return undefined;
  let candidate;
  for (const [mode, binary, target] of [['13', false, 96], ['7', true, 96], ['13', true, 60], ['13', false, 60]]) {
    if (cancelled()) return undefined;
    const strip = badgeStrip(source, badges, binary, target);
    await worker.setParameters({ tessedit_pageseg_mode: mode, tessedit_char_whitelist: '0123456789' });
    const { data } = await worker.recognize(strip);
    const raw = data.text.replace(/\s+/g, '');
    if (!/^[1-9]\d$/.test(raw) || !(data.confidence >= 40)) continue;
    if (candidate) return candidate === raw ? Number(raw) : undefined;
    candidate = raw;
  }
  return undefined;
}

function badgeStrip(source, badges, binary, target) {
  const canvas = document.createElement('canvas');
  canvas.width = 108;
  canvas.height = target + 16;
  const context = canvas.getContext('2d');
  context.fillStyle = 'white';
  context.fillRect(0, 0, canvas.width, canvas.height);
  for (const [index, box] of badges.entries()) {
    const tile = pixelCanvas(panelPixels(source, box, {
      invert: true, whiteText: true, height: 64, binary, threshold: 90
    }));
    // Strip the panel padding. Give each tile equal width and a 12 px gap.
    context.drawImage(tile, 8, 8, tile.width - 16, 64, 8 + index * 52, 8, 40, target);
  }
  return canvas;
}
