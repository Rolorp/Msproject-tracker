import { PICKUP_WIDTH as width, PITCH, ROWS } from './pickup-log.js?v=0.10.2';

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

// Five ink columns with a one-pixel gutter on each side. Each row is a
// five-bit mask. Match the shape after subtracting the local mean because
// both the scenery and the opacity of the notice change as it scrolls.
const digits = [
  [14,17,17,17,17,17,17,17,14], [4,12,20,4,4,4,4,4,4],
  [14,17,1,1,2,4,8,16,31], [14,17,1,1,6,1,1,17,14],
  [2,6,6,10,10,18,31,2,2], [15,8,16,30,1,1,1,17,14],
  [14,17,16,22,25,17,17,17,14], [31,2,2,4,4,4,8,8,8],
  [14,17,17,17,14,17,17,17,14], [14,17,17,17,19,13,1,17,14]
].map(rows => {
  const ink = [];
  for (const [y, mask] of rows.entries()) {
    for (let x = 0; x < 5; x++) if (mask & (16 >> x)) ink.push(y * width + x + 1);
  }
  return ink;
});

function readDigit(gray, start) {
  let sum = 0, squares = 0;
  for (let y = 0; y < 9; y++) for (let x = 0; x < 7; x++) {
    const value = gray[start + y * width + x];
    sum += value;
    squares += value * value;
  }
  const mean = sum / 63;
  const variance = squares - sum * mean;
  if (variance < 63 * 12 ** 2) return;
  let best = 0, next = 0, digit;
  for (const [number, ink] of digits.entries()) {
    const dot = ink.reduce((total, offset) => total + gray[start + offset] - mean, 0);
    const score = dot / Math.sqrt(variance * ink.length * (1 - ink.length / 63));
    if (score > best) {
      next = best;
      best = score;
      digit = number;
    } else next = Math.max(next, score);
  }
  if (best >= .70 && best - next >= .06) return digit;
}

// Only short, ungrouped amounts use this fast path. Longer numbers and
// different fonts still go through the full OCR reader.
export function readNoticeDigits(gray, { x, y }) {
  const start = x + 53;
  const length = Math.floor((width - start - 4) / 7);
  if (length < 1 || length > 3) return;
  const right = start + length * 7;
  // The closing parenthesis curves to the right in the middle.
  let hits = 0;
  for (let row = 0; row < 9; row++) {
    const index = (y - 2 + row) * width + right + [0,1,1,2,2,2,2,2,1][row];
    if (gray[index] - gray[index + 1] > 15) hits++;
  }
  if (hits < 5) return;
  let amount = 0;
  for (let i = 0; i < length; i++) {
    const digit = readDigit(gray, (y - 2) * width + start + i * 7);
    if (digit === undefined || i === 0 && digit === 0) return;
    amount = amount * 10 + digit;
  }
  return amount;
}

// A window margin can enter the crop before the next HUD scan. For
// unusually wide padding, require a complete "(+...)" and a matching
// digit-only crop. Check the last bright stroke against the expected
// closing parenthesis so a lost digit cannot masquerade as padding.
export function matchNoticeAmount(source, line, text, left, votes) {
  const match = text.trim().match(/^(\(\+)?(\d+(?:[,.]\d{3})*)\s*\)$/);
  if (!match) return;
  const digits = match[2].replace(/[,.]/g, '');
  const amount = Number(digits);
  if (!Number.isSafeInteger(amount) || amount <= 0) return;
  const expected = digits.length * 7 + (match[2].length - digits.length) * 3 + 5;
  const end = line.x + 52 + expected;
  if (end > width) return;
  if (width - end > 6) {
    if (Boolean(match[1]) !== (left === 42)) return;
    let inkRows = 0;
    for (let y = line.y - 2; y <= line.y + 8; y++) {
      let ink = false;
      for (let x = end - 2; x < width; x++) {
        const i = (y * width + x) * 4;
        if (Math.min(source.data[i], source.data[i + 1], source.data[i + 2]) < 124) continue;
        if (x > end + 4) return;
        ink = true;
      }
      if (ink) inkRows++;
    }
    if (inkRows < 2) return;
  }
  if (votes.has(amount) && votes.get(amount) !== left) return amount;
  votes.set(amount, left);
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
    line.amount = readNoticeDigits(gray, line);
  }
  return lines;
}

function digitSimilarity(a, b) {
  if (Math.abs(a.x - b.x) > 1 || a.signature.length !== b.signature.length) return 0;
  if (a.amount && b.amount) return a.amount === b.amount ? 1 : 0;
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

  const rows = lines.map((line, i) => {
    // A passing bright object can hide a digit without creating a new
    // notice. Keep its identity while that row remains occupied.
    const prior = matches[i] ?? available.find(old =>
      Math.abs(old.line.y - line.y - shift) <= 2 && old.line.x === line.x &&
      (!line.amount || !old.line.amount) && old.missing === undefined);
    // An item can land in the same frame as the pickup. If the preceding
    // text has already faded there may be no reference left to measure
    // the scroll. A fresh row below every prior one is still an arrival.
    const below = line.score >= 75 && available.every(old => line.y > old.line.y + 2);
    return { line: prior?.line.amount && !line.amount ? { ...line, amount: prior.line.amount } : line,
      seen: now, event: prior?.event ?? { at: now, baseline: firstFrame, eligible: below } };
  });
  for (const old of available) {
    const y = old.line.y - shift;
    if (y >= 0 && !rows.some(row => Math.abs(row.line.y - y) <= 2)) {
      rows.push({ ...old, line: { ...old.line, y }, missing: old.missing ?? now });
    }
  }
  return { rows, shift };
}
