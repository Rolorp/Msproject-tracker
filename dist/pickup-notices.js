import { PICKUP_WIDTH as width } from './pickup-log.js?v=0.9.8';

// The Classic World pickup font has a fixed "mesos (+" suffix. Locate its
// light strokes against their shadow at HUD scale before reading any digits.
// Coordinates below describe the letter shapes inside the notice, not its
// position on the screen. Other fonts use the regular text OCR path.
const strokes = [
  '.#+##+.+#+...###+...###+...###....###.......#....#...',
  '.##..+#+.#..#+..#+.#...+..#+..#+.#...#.....#.....#+..',
  '.#...++..#..#+..#..#......#...#+.#+........#...#####.',
  '.#...++..#..#####...###+..#...#+..###+.....#.....#...',
  '.#...++..#..#..........#+.#...#+.....#.....#.....+...',
  '.#...++..#..+++++..++++#..++++#..+++++.....++........',
  '.#...++..#...###+...###+...###....###.......#........'
];
const pairs = [];
for (let y = 0; y < strokes.length; y++) {
  for (let x = 1; x < strokes[y].length - 1; x++) {
    if (strokes[y][x] !== '#') continue;
    const dark = [1, -1, 2, -2].find(dx => strokes[y][x + dx] === '.');
    if (dark) pairs.push([y * width + x, y * width + x + dark]);
  }
}

function glyphContrast(gray, origin) {
  let score = 0, hits = 0;
  for (const [a, b] of pairs) {
    const difference = gray[origin + a] - gray[origin + b];
    score += Math.min(110, difference);
    if (difference > 9) hits++;
  }
  return hits >= pairs.length * .73 ? score / pairs.length : 0;
}

export function locatePickupNotices(source) {
  const { data, height } = source;
  const gray = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let i = y * width + 91; i < (y + 1) * width; i++) {
      gray[i] = Math.min(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]);
    }
  }
  const lines = [];
  for (let y = 3; y < height - 11; y++) {
    for (let x = 91; x < width - 58; x++) {
      const start = y * width + x;
      // Two vertical stems and their dark neighbors cheaply reject scenery.
      if (gray[start + 3 * width + 1] - gray[start + 3 * width + 3] < 9 ||
          gray[start + 2 * width + 26] - gray[start + 2 * width + 28] < 7) continue;
      const score = glyphContrast(gray, start);
      if (score < 45) continue;
      const last = lines.at(-1);
      const region = { x, y, score };
      if (!last || y - last.y > 7) lines.push(region);
      else if (score > last.score) lines[lines.length - 1] = region;
    }
  }
  for (const line of lines) {
    // The suffix is right-aligned. Keep the closing parenthesis and isolate
    // foreground strokes with local contrast to suppress moving scenery.
    const x0 = line.x + 52, x1 = width - 3;
    const signature = [];
    for (let y = line.y - 2; y <= line.y + 7; y++) {
      for (let x = x0; x < x1; x++) {
        const i = y * width + x;
        const dark = Math.min(gray[i - width], gray[i + width], gray[i - 1], gray[i + 1]);
        signature.push(Math.max(0, gray[i] - dark));
      }
    }
    line.signature = signature;
  }
  return lines;
}

function digitSimilarity(a, b) {
  if (Math.abs(a.x - b.x) > 1 || a.signature.length !== b.signature.length) return 0;
  let dot = 0, aa = 0, bb = 0;
  for (let i = 0; i < a.signature.length; i++) {
    dot += a.signature[i] * b.signature[i];
    aa += a.signature[i] ** 2;
    bb += b.signature[i] ** 2;
  }
  return dot / (Math.sqrt(aa * bb) || 1);
}

// Match older notices first. A notice can stay on its row or move up when
// new events arrive. A second identical amount below it is a distinct event.
export function followPickupNotices(previous, lines, now, firstFrame) {
  const available = previous.filter(old => !old.missing || now - old.missing < 700);
  const next = [];
  for (const line of lines) {
    let best = -1, score = 0;
    for (let i = 0; i < available.length; i++) {
      const old = available[i];
      const delta = old.line.y - line.y;
      if (delta < -2 || delta > 72 || Math.abs(delta - Math.round(delta / 14) * 14) > 2) continue;
      const similarity = digitSimilarity(old.line, line);
      if (similarity > score && similarity >= .89) { best = i; score = similarity; }
    }
    const match = best >= 0 ? available.splice(best, 1)[0] : null;
    const event = match?.event ?? { at: now, baseline: firstFrame };
    next.push({ line, seen: now, event });
  }
  // An obscured older row can reappear while fading. Remember it briefly
  // unless another readable notice has already taken its place.
  for (const old of available) {
    if (!next.some(row => Math.abs(row.line.y - old.line.y) <= 2)) {
      next.push({ ...old, missing: old.missing ?? now });
    }
  }
  return next;
}
