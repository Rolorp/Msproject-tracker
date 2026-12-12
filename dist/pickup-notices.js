import { PICKUP_WIDTH as width, PITCH, ROWS } from './pickup-log.js?v=0.9.8';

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

// Every line in the log scrolls the same distance. A faded amount that
// reappears above two stationary lines must not steal either one's identity.
export function followPickupNotices(previous, lines, now, firstFrame) {
  const available = previous.filter(old => old.missing === undefined || now - old.missing < 700);
  let shift = 0, bestScore = 0;
  let matches = [];
  for (let offset = 0; offset < ROWS; offset++) {
    const distance = offset * PITCH;
    let score = 0;
    const candidate = lines.map(line => {
      const prior = available.find(old => Math.abs(old.line.y - line.y - distance) <= 2);
      if (!prior) return;
      const similarity = digitSimilarity(prior.line, line);
      if (similarity < .89) return;
      score += prior.missing === undefined ? similarity : similarity * .5;
      return prior;
    });
    // For two identical consecutive pickups, both hypotheses match one
    // amount. The extra row immediately above the old one confirms arrival.
    const extraRow = offset === 1 && lines.length > available.length && candidate.some(Boolean);
    if (score > bestScore || (extraRow && score === bestScore)) {
      shift = distance;
      matches = candidate;
      bestScore = score;
    }
  }

  const rows = lines.map((line, i) => ({
    line, seen: now, event: matches[i]?.event ?? { at: now, baseline: firstFrame }
  }));
  for (const old of available) {
    const y = old.line.y - shift;
    if (y >= 0 && !rows.some(row => Math.abs(row.line.y - y) <= 2)) {
      rows.push({ ...old, line: { ...old.line, y }, missing: old.missing ?? now });
    }
  }
  return { rows, shift };
}
