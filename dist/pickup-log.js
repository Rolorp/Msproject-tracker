import { hudGaugeRegions } from './ocr-panels.js?v=0.11.0';

export const PICKUP_WIDTH = 240;
export const PICKUP_HEIGHT = 92;
export const PICKUP_SEARCH_HEIGHT = 304;
export const ROWS = 6;
export const PITCH = 14;
const FIRST_CENTER = 10;
const ROW_HEIGHT = 12;

function desktopEdge({ data, width }, bottom, scale, right) {
  // A shared desktop may have a solid margin on the right of the game.
  const rows = [.33, .66, 1.05, 1.72, 2.4].map(offset => Math.max(0, Math.floor(bottom - 100 * scale * offset)));
  const outside = right ? width - 1 : 0;
  const step = right ? -1 : 1;
  const reference = (rows[0] * width + outside) * 4;
  // A flat dark strip can be desktop padding. A run of similar columns
  // in the scene itself, even a very wide one, is not a window boundary.
  const padded = rows.every(y => {
    const pixel = (y * width + outside) * 4;
    return [0, 1, 2].every(channel => data[pixel + channel] < 55 &&
      Math.abs(data[pixel + channel] - data[reference + channel]) <= 7);
  });
  if (!padded) return right ? width : 0;
  const matches = x => rows.every(y => {
    const edge = (y * width + outside) * 4;
    const pixel = (y * width + x) * 4;
    return [0, 1, 2].every(channel => Math.abs(data[pixel + channel] - data[edge + channel]) <= 7);
  });
  let x = outside;
  while (Math.abs(outside - x) < width * .47 && matches(x)) x += step;
  const margin = Math.abs(outside - x);
  if (margin <= 4 * scale || margin >= width * .47) return right ? width : 0;
  return right ? x + 1 : x;
}

export function pickupRegions(frame, marked, previous) {
  if (marked) return [marked];
  const hud = hudGaugeRegions(frame) ?? hudGaugeRegions(frame, .73);
  if (hud?.fillPercent == null && !hud?.hasLevelBadge && previous?.length) return previous;
  const gap = hud && (hud.exp.x1 - hud.exp.x0) / 1.14;
  const hudScale = gap > 30 ? gap / 108 : Math.min(frame.width / 1280, frame.height / 720);
  const estimatedBottom = hud ? hud.exp.y1 + gap * .18 : frame.height;
  const bottom = estimatedBottom < frame.height - 23 * hudScale ? estimatedBottom : frame.height;
  const right = desktopEdge(frame, bottom, hudScale, true);
  const left = desktopEdge(frame, bottom, hudScale, false);
  const windowScale = (right - left) / 1280;
  // Ignore small changes in the first saturated pixel of a partially full gauge.
  const snapped = Math.round(hudScale * 8) / 8;
  const scale = Math.abs(snapped - hudScale) <= hudScale * .032 ? snapped
    : Math.abs(windowScale - hudScale) < hudScale * .045 ? windowScale : hudScale;
  const regions = [238, 164].map(inset => {
    const y0 = Math.max(0, bottom - inset * scale);
    return { x0: Math.max(left, right - PICKUP_WIDTH * scale), x1: right,
      y0, y1: Math.min(frame.height, y0 + PICKUP_HEIGHT * scale) };
  });
  const search = { x0: Math.max(left, right - PICKUP_WIDTH * scale), x1: right,
    y0: bottom - PICKUP_SEARCH_HEIGHT * scale, y1: bottom, search: true };
  if (search.y0 >= 0) regions.push(search);
  return regions;
}

export function pickupRowBounds(slot, top = 0) {
  const center = top + FIRST_CENTER + slot * PITCH;
  return { x0: 0, x1: PICKUP_WIDTH, y0: center - ROW_HEIGHT / 2, y1: center + ROW_HEIGHT / 2 };
}

export function pickupRows({ data, width }, top = 0) {
  const light = (x, y) => {
    const p = (y * width + x) * 4;
    // The gray glyphs contribute in all channels. Bright foliage alone
    // should contribute much less than the text laid over it.
    return Math.min(data[p], data[p + 1], data[p + 2]);
  };

  return Array.from({ length: ROWS }, (_, slot) => {
    const { y0, y1 } = pickupRowBounds(slot, top);
    const mask = new Uint8Array((y1 - y0) * 72);
    let points = 0;
    for (let y = y0; y < y1; y += 1) {
      for (let cell = 0; cell < 72; cell += 1) {
        const x = width - 148 + cell * 2;
        let ink = false;
        for (let dx = 0; dx <= 1; dx += 1) {
          const value = light(x + dx, y);
          const dark = Math.min(light(x + dx - 1, y), light(x + dx + 1, y), light(x + dx, y - 1), light(x + dx, y + 1));
          if (value >= 94 && value - dark >= 27) { ink = true; break; }
        }
        if (ink) {
          mask[(y - y0) * 72 + cell] = 1;
          points += 1;
        }
      }
    }
    return points >= 16 ? { mask, points } : null;
  });
}

export function pickupStackCandidates(current, previous) {
  const { width, height, data } = current;
  const ink = new Uint16Array(height), tail = new Uint16Array(height);
  const tone = (pixels, i) => Math.min(pixels[i], pixels[i + 1], pixels[i + 2]);
  const lastCenter = FIRST_CENTER + (ROWS - 1) * PITCH;
  // Notices are right aligned. Look for a new line with bright strokes and
  // a dark edge across its text, including near its right-hand end.
  for (let y = lastCenter - 5; y < height - 2; y += 1) {
    for (let x = width - 150; x < width - 2; x += 1) {
      const pixel = (y * width + x) * 4;
      const light = tone(data, pixel);
      if (light < 107 || light - tone(previous.data, pixel) < 22) continue;
      if (light - Math.min(tone(data, pixel + 4), tone(data, pixel + width * 4)) < 22) continue;
      ink[y] += 1;
      if (x >= width - 37) tail[y] += 1;
    }
  }
  const candidates = [];
  for (let top = 0; top <= height - PICKUP_HEIGHT; top += 1) {
    const center = top + lastCenter;
    let body = 0, end = 0;
    for (let y = center - 4; y <= center + 4; y += 1) {
      body += ink[y];
      end += tail[y];
    }
    if (body < 25 || end < 5) continue;
    const outside = ink[center - 5] + ink[center + 5];
    candidates.push({ top, score: body + end - outside });
  }
  const best = [];
  for (const { top } of candidates.sort((a, b) => b.score - a.score || b.top - a.top)) {
    if (best.some(other => Math.abs(other - top) < 8)) continue;
    best.push(top);
    if (best.length === 2) break;
  }
  return best;
}

// A scrolling EXP line can have stronger contrast than the newest pickup.
// Prefer a recurring bottom edge while both are candidates. The queue
// protects this band from eviction until OCR identifies the actual band.
export function preferredPickupBand(candidates, previousTops, preferred) {
  const band = ({ fixed, top }) => fixed >= 0 ? fixed : `search:${top}`;
  const best = candidates.find(candidate => band(candidate) === preferred)
    ?? candidates.find(candidate => previousTops.includes(candidate.top))
    ?? candidates[0];
  return best ? band(best) : preferred;
}

export function pickupRowSimilarity(a, b) {
  if (!a || !b) return 0;
  let best = 0;
  let tailPoints = 0;
  for (let i = 50; i < a.mask.length; i += 72) {
    for (let x = i; x < i + 22; x++) tailPoints += a.mask[x] + b.mask[x];
  }
  for (const row of [-72, 0, 72]) {
    let common = 0, tailCommon = 0;
    for (let i = 0; i < a.mask.length; i++) {
      if (!a.mask[i] || !b.mask[i + row]) continue;
      common++;
      if (i % 72 >= 50) tailCommon++;
    }
    const full = 2 * common / (a.points + b.points);
    const score = tailPoints >= 8 ? full * .65 + .35 * 2 * tailCommon / tailPoints : full;
    best = Math.max(best, score);
  }
  return best;
}

export function pickupArrivals(previous, current) {
  const stationary = current.map((row, i) => pickupRowSimilarity(previous[i], row));
  let shift = 0, bestGain = 0;
  // Compare the same visible rows under both hypotheses. Summing all six
  // stationary rows against only five shifted rows favors a stationary log
  // whenever notices share a phrase and only their amounts differ.
  for (let offset = 1; offset < ROWS && current.at(-1); offset++) {
    let gain = -offset * .09;
    let moved = false;
    for (let i = 0; i < ROWS - offset; i++) {
      if (!current[i]) continue;
      const similarity = pickupRowSimilarity(previous[i + offset], current[i]);
      gain += similarity - stationary[i];
      if (similarity >= .68 && similarity > stationary[i] + .04) moved = true;
    }
    if (moved && gain > bestGain) {
      shift = offset;
      bestGain = gain;
    }
  }
  const matched = stationary.some(score => score >= .68);
  let uncertain = false;
  if (!shift && matched && !previous.at(-1) && current.at(-1)) {
    // Older rows can stay in place while the empty bottom line is filled.
    return { shift: 0, slots: [ROWS - 1], uncertain: false };
  }
  if (!shift && !matched && current.at(-1)) {
    if (previous.every(row => !row)) {
      if (current.some(row => !row)) shift = ROWS;
      else uncertain = true;
    } else if (current.filter(Boolean).length > previous.filter(Boolean).length) shift = 1;
    else uncertain = true;
  }
  return { shift, slots: shift ? current.flatMap((row, index) => row && index >= ROWS - shift ? [index] : []) : [], uncertain };
}

export function parsePickupMesos(text) {
  const normalized = String(text).normalize('NFKC').toLowerCase().trim();
  const compact = normalized.replace(/\s+/g, '')
    .replace(/youhaveaainedmesos/, 'youhavegainedmesos')
    .replace(/youhavegainedmeses/, 'youhavegainedmesos')
    // A faded row in the shifted-window replay reads "mesas". Require
    // the whole sentence and a closed positive amount for this alias.
    .replace(/^youhavegainedmesas(?=\(\+[\d,.]+\)$)/, 'youhavegainedmesos');
  const match = compact.match(/ga[i1l](?:n|m)edmes[o0][s5][.:]?[(\[]?\+(\d[\d,.]*)[)\]]?[.!]?$/);
  if (!match || match.index && !compact.slice(0, match.index).endsWith('have') &&
      !/\bga[i1l](?:n|m)ed\s*mes/.test(normalized)) return undefined;
  if (!/^(?:\d+|\d{1,3}([,.])\d{3}(?:\1\d{3})*)$/.test(match[1])) return undefined;
  const amount = Number(match[1].replace(/[,.]/g, ''));
  return Number.isSafeInteger(amount) && amount > 0 ? amount : undefined;
}
