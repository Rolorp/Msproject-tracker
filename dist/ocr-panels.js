const PINK = 1;
const GREEN = 2;
const BLUE = 4;
const YELLOW = 8;

function colorMask({ data, width, height }) {
  const mask = new Uint8Array(width * height);
  for (let pixel = 0; pixel < mask.length; pixel += 1) {
    const index = pixel * 4;
    const r = data[index], g = data[index + 1], b = data[index + 2];
    if (r > 110 && r > g * 1.35 && b > g * .9 && b < r * .9 && b > r * .4) mask[pixel] |= PINK;
    if (r > 90 && g > 100 && b < Math.min(r, g) * .7) mask[pixel] |= GREEN;
    if (b > 100 && g > 80 && b > r * 1.1 && b > g * 1.04 && r < 200) mask[pixel] |= BLUE;
    if (r > 130 && g > 110 && g > r * .65 && b < Math.min(r, g) * .6) mask[pixel] |= YELLOW;
  }
  return mask;
}

function components(mask, bit, width, height, visited, queue, minimumWidth = width * .008) {
  visited.fill(0);
  const result = [];
  for (let start = 0; start < mask.length; start += 1) {
    if (visited[start] || !(mask[start] & bit)) continue;
    let head = 0, tail = 1;
    queue[0] = start;
    visited[start] = 1;
    let x0 = width, x1 = 0, y0 = height, y1 = 0;
    while (head < tail) {
      const pixel = queue[head++];
      const x = pixel % width, y = Math.floor(pixel / width);
      x0 = Math.min(x0, x); x1 = Math.max(x1, x + 1);
      y0 = Math.min(y0, y); y1 = Math.max(y1, y + 1);
      for (const neighbor of [x > 0 ? pixel - 1 : -1, x + 1 < width ? pixel + 1 : -1, y > 0 ? pixel - width : -1, y + 1 < height ? pixel + width : -1]) {
        if (neighbor >= 0 && !visited[neighbor] && (mask[neighbor] & bit)) {
          visited[neighbor] = 1;
          queue[tail++] = neighbor;
        }
      }
    }
    const w = x1 - x0, h = y1 - y0;
    if (w >= minimumWidth && h >= 5 && w < width * .3 && h < height * .35 && tail / (w * h) > .25) {
      result.push({ x0, x1, y0, y1, width: w, height: h, fill: tail / (w * h) });
    }
  }
  return result;
}

function columnRows(mask, bit, width, height, box, top = 0, bottom = height) {
  const rows = [];
  let start = null;
  for (let y = Math.max(0, Math.floor(top)); y <= Math.min(height - 1, Math.ceil(bottom)); y += 1) {
    let count = 0;
    for (let x = box.x0; x < box.x1; x += 1) if (mask[y * width + x] & bit) count += 1;
    const colored = count / box.width > .3;
    if (colored && start === null) start = y;
    if (!colored && start !== null) {
      const rowHeight = y - start;
      if (rowHeight >= Math.max(5, box.width * .08) && rowHeight < box.width) rows.push({ y0: start, y1: y });
      start = null;
    }
  }
  return rows;
}

function rowGroups(rows, count) {
  return rows.map((_, index) => rows.slice(index, index + count)).filter(group => {
    if (group.length !== count) return false;
    const heights = group.map(row => row.y1 - row.y0);
    if (Math.max(...heights) > Math.min(...heights) * 2.2) return false;
    return group.every((row, index) => index === 0 || row.y0 - group[index - 1].y1 < Math.max(heights[index], heights[index - 1]) * .9);
  });
}

function valueRegions(column, rows, labels, kinds = {}, valueWidth = 1.85) {
  return rows.map((row, index) => ({
    label: labels[index],
    kind: kinds[labels[index]] || 'number',
    x0: column.x1 + column.width * .06,
    x1: column.x1 + column.width * valueWidth,
    y0: row.y0 - (row.y1 - row.y0) * .06,
    y1: row.y1 + (row.y1 - row.y0) * .06
  }));
}

function framedBox(image, area, minimumWidth, minimumHeight, maximumHeight, darkness = 135, wallet = false) {
  const { data, width, height } = image;
  const lines = [];
  for (let y = Math.max(1, Math.floor(area.y0)); y < Math.min(height - 1, area.y1); y += 1) {
    let start = null, gap = 0;
    for (let x = Math.max(0, Math.floor(area.x0)); x <= Math.min(width - 1, area.x1); x += 1) {
      let dark = false;
      for (let dy = -1; dy <= 1; dy += 1) {
        const p = ((y + dy) * width + x) * 4;
        if (data[p] * .299 + data[p + 1] * .587 + data[p + 2] * .114 < darkness) dark = true;
      }
      if (dark) {
        if (start === null) start = x;
        gap = 0;
      } else if (start !== null && ++gap > 2) {
        if (x - gap - start >= minimumWidth) lines.push({ x0: start, x1: x - gap + 1, y });
        start = null;
      }
    }
  }
  let best = null;
  let from = 0;
  for (const top of lines) {
    while (from < lines.length && lines[from].y - top.y < minimumHeight) from += 1;
    for (let index = from; index < lines.length; index += 1) {
      const bottom = lines[index];
      const h = bottom.y - top.y;
      if (h > maximumHeight) break;
      if (Math.abs(top.x0 - bottom.x0) > (top.x1 - top.x0) * .15 || Math.abs(top.x1 - bottom.x1) > (top.x1 - top.x0) * .15) continue;
      let leftEdge = 0, rightEdge = 0;
      const left = Math.round((top.x0 + bottom.x0) / 2);
      const right = Math.round((top.x1 + bottom.x1) / 2) - 1;
      for (let y = top.y + 2; y < bottom.y - 2; y += 1) {
        let darkLeft = false, darkRight = false;
        for (let dx = -2; dx <= 2; dx += 1) {
          const a = (y * width + Math.max(0, Math.min(width - 1, left + dx))) * 4;
          const b = (y * width + Math.max(0, Math.min(width - 1, right + dx))) * 4;
          if (data[a] * .299 + data[a + 1] * .587 + data[a + 2] * .114 < 180) darkLeft = true;
          if (data[b] * .299 + data[b + 1] * .587 + data[b + 2] * .114 < 180) darkRight = true;
        }
        if (darkLeft) leftEdge += 1;
        if (darkRight) rightEdge += 1;
      }
      if (leftEdge / (h - 4) < .5 || rightEdge / (h - 4) < .5) continue;
      const margin = wallet ? Math.min(3, Math.max(1, Math.round(h * .11))) : 3;
      const box = { x0: Math.max(top.x0, bottom.x0) + 2, x1: Math.min(top.x1, bottom.x1) - 2, y0: top.y + margin, y1: bottom.y - margin };
      const score = (box.x1 - box.x0) * (box.y1 - box.y0);
      if (!best || score > best.score) best = { ...box, score };
    }
  }
  return best;
}

function balanceRegions(image, mask, coins, smallCoins) {
  const { data, width, height } = image;
  const candidates = [], fallback = [];
  for (const coin of coins) {
    const h = coin.height;
    if (coin.width / h < .6 || coin.width / h > 1.8 || coin.fill < (smallCoins ? .52 : .65) || h > Math.min(width, height) * .05) continue;
    const area = { x0: coin.x1 - h, x1: coin.x1 + h * 22, y0: coin.y0 - h, y1: coin.y1 + h };
    const frame = framedBox(image, area, h * 7, h * .7, h * 2, 135, smallCoins) ??
      framedBox(image, area, h * 7, h * .7, h * 2, 165, smallCoins);
    if (frame && frame.x0 >= coin.x1 - h * .15 && frame.x0 < coin.x1 + h * 3) {
      let blue = 0, count = 0;
      for (let y = frame.y0; y < frame.y1; y += 1) for (let x = frame.x1 + 5; x < Math.min(width, frame.x1 + h * 3); x += 1) {
        count += 1;
        if (mask[y * width + x] & BLUE) blue += 1;
      }
      if (count && blue / count > .2) {
        candidates.push({ ...frame, label: 'MESOS', kind: 'number' });
        continue;
      }
    }
    const top = Math.max(0, Math.floor(coin.y0 - h * .35));
    const bottom = Math.min(height, Math.ceil(coin.y1 + h * .35));
    let start = null, end = null, gap = 0;
    for (let x = coin.x1; x < Math.min(width, coin.x1 + h * 30); x += 1) {
      let white = 0, samples = 0;
      for (let y = top; y < bottom; y += 1) {
        if (y > top + h * .3 && y < bottom - h * .3) continue;
        samples += 1;
        const p = (y * width + x) * 4;
        if (!(mask[y * width + x] & BLUE) && Math.min(data[p], data[p + 1], data[p + 2]) > 166 && Math.max(data[p], data[p + 1], data[p + 2]) - Math.min(data[p], data[p + 1], data[p + 2]) < 38) white += 1;
      }
      if (white / samples > .45) {
        if (start === null) start = x;
        end = x + 1;
        gap = 0;
      } else if (start !== null && ++gap > h * 1.5) break;
      if (start === null && x - coin.x1 > h * 3) break;
    }
    let centered = false;
    if (start === null || end - start < h * 7) {
      // Glare can obscure the top and bottom of the white field. Find the
      // long white span on the same line as the coin, then the blue suffix.
      start = end = null;
      centered = true;
      let blueRun = 0, brightColumns = 0;
      const from = Math.floor(coin.y0 + h * .2), to = Math.ceil(coin.y1 - h * .2);
      for (let x = coin.x1; x < Math.min(width, coin.x1 + h * 24); x += 1) {
        let white = 0, blue = 0;
        for (let y = from; y < to; y += 1) {
          const p = (y * width + x) * 4;
          if (mask[y * width + x] & BLUE) blue += 1;
          else if (Math.min(data[p], data[p + 1], data[p + 2]) > 175) white += 1;
        }
        if (white > (to - from) * .55) {
          if (start === null) start = x;
          if (x - start < h * 7) brightColumns += 1;
        }
        if (start === null && x - coin.x1 > h * 3) break;
        if (start !== null && x - start >= h * 7 && brightColumns < h * 6) break;
        blueRun = blue > (to - from) * .45 ? blueRun + 1 : 0;
        if (start !== null && x - start >= h * 7 && blueRun >= Math.max(3, Math.ceil(h * .24))) {
          end = x - blueRun + 1;
          break;
        }
      }
    }
    if (start === null || end === null || end - start < h * 7) continue;
    let blue = 0, sampled = 0;
    for (let y = top; y < bottom; y += 1) {
      for (let x = end + 2; x < Math.min(width, end + h * 3); x += 1) {
        sampled += 1;
        if (mask[y * width + x] & BLUE) blue += 1;
      }
    }
    if (sampled && blue / sampled > .2) {
      const candidate = { label: 'MESOS', kind: 'number', x0: start, x1: end, y0: top - h * .15, y1: bottom + h * .15 };
      (centered ? fallback : candidates).push(candidate);
    }
  }
  const widest = (a, b) => (b.x1 - b.x0) - (a.x1 - a.x0);
  return [...candidates.sort(widest), ...fallback.sort(widest)];
}

export function detectPanelRegions(image, balanceOnly = false, { smallCoins = false, skipBalance = false, allBalances = false } = {}) {
  const { width, height } = image;
  const mask = colorMask(image);
  const visited = new Uint8Array(mask.length);
  const queue = new Int32Array(mask.length);
  const balances = skipBalance ? [] : balanceRegions(image, mask,
    components(mask, YELLOW, width, height, visited, queue, smallCoins ? 4 : undefined), smallCoins);
  if (balanceOnly) return clipRegions(allBalances ? balances : balances.slice(0, 1), width, height);
  const greens = components(mask, GREEN, width, height, visited, queue);
  const blues = components(mask, BLUE, width, height, visited, queue);
  let character = null;
  for (const column of greens) {
    if (column.width < width * .02) continue;
    const groups = rowGroups(columnRows(mask, GREEN, width, height, column), 4);
    for (const greenRows of groups) {
      const rowHeight = (greenRows[3].y1 - greenRows[0].y0) / 4;
      const pinkRows = columnRows(mask, PINK, width, height, column, greenRows[0].y0 - rowHeight * 10, greenRows[0].y0);
      if (pinkRows.length !== 7 || rowGroups(pinkRows, 7).length === 0) continue;
      if (!character || column.width > character.column.width) character = { column, greenRows, pinkRows, rowHeight };
    }
  }
  const regions = [];
  if (character) {
    const { column, greenRows, pinkRows, rowHeight } = character;
    const jobRow = pinkRows[1];
    const jobLabel = components(mask, PINK, width, height, visited, queue).filter(box =>
      box.x0 < column.x1 && box.x1 > column.x0 && box.width >= column.width * .4 && box.y0 <= jobRow.y0 + rowHeight * .4 && box.y1 >= jobRow.y1 - rowHeight * .4
    ).sort((a, b) => b.width - a.width)[0];
    const basic = valueRegions(column, pinkRows, ['NAME', 'JOB', 'LEVEL', 'HP', 'MP', 'EXP', 'FAME'], { NAME: 'text', JOB: 'job' });
    if (jobLabel) basic[1].x0 = jobLabel.x1 + jobLabel.width * .04;
    regions.push(...basic);
    regions.push(...valueRegions(column, greenRows, ['STR', 'DEX', 'INT', 'LUK']));
    const apArea = { x0: column.x1 + column.width * .45, x1: column.x1 + column.width * 1.55, y0: greenRows[3].y1 + rowHeight * .4, y1: greenRows[3].y1 + rowHeight * 2 };
    const apBox = framedBox(image, apArea, column.width * .35, rowHeight * .5, rowHeight * 1.6);
    if (apBox) regions.push({ ...apBox, label: 'ABILITY POINT', kind: 'single-number' });
  }
  let combat = null;
  for (const column of blues) {
    if (column.width < width * .02) continue;
    if (character && (column.x0 < character.column.x1 + character.column.width * .4 || column.x0 > character.column.x1 + character.column.width * 6)) continue;
    const top = character ? character.pinkRows[0].y0 - character.rowHeight : 0;
    const bottom = character ? character.greenRows[3].y1 + character.rowHeight : height;
    const groups = rowGroups(columnRows(mask, BLUE, width, height, column, top, bottom), 10);
    for (const rows of groups) if (!combat || column.width > combat.column.width) combat = { column, rows };
  }
  if (combat) regions.push(...valueRegions(combat.column, combat.rows, ['ATTACK', 'WEAPON DEF', 'MAGIC', 'MAGIC DEF', 'ACCURACY', 'EVASION', 'CRIT RATE', 'CRIT DAMAGE', 'SPEED', 'JUMP'], {}, 1.6));
  if (balances.length) regions.push(balances[0]);
  return clipRegions(regions, width, height);
}

// The HUD stays centered on wide windows. Locate the start of the HP and
// MP fills to infer where the next slot (EXP) and the level badge are.
export function hudIdentityBox(height, hpX, gap, top) {
  return { x0: Math.max(0, hpX - gap * 1.28), x1: hpX - gap * .07,
    y0: Math.max(0, top - gap * .19), y1: Math.min(height, top + gap * .14), split: top - gap * .025 };
}

export function hudLevelBox(height, hpX, gap, top) {
  return { x0: Math.max(0, hpX - gap * 2.12), x1: Math.max(0, hpX - gap * .72),
    y0: Math.max(0, top - gap * .10), y1: Math.min(height, top + gap * .11) };
}

// The map can be dragged partly outside the shared window. Its blue label
// panel remains visible even when the white title and buttons are clipped.
export function minimapLocationBands({ data, width, height }) {
  const step = Math.max(2, Math.round(height / 360));
  const minWidth = Math.max(54, width * .045);
  const candidates = [];
  const blue = (x, y) => {
    const i = (y * width + x) * 4;
    const r = data[i], g = data[i + 1], b = data[i + 2];
    return r >= 126 && r <= 181 && g - r >= 18 && g - r <= 54 && b - g >= 4 && b - g <= 35;
  };
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      if (!blue(x, y)) continue;
      const start = x;
      while (x + step < width && blue(x + step, y)) x += step;
      const end = Math.min(width, x + step);
      const span = end - start;
      if (span < minWidth || span > width * .55 ||
          candidates.some(box => y >= box.y0 && y < box.y1 && start >= box.x0 - step && end <= box.x1 + step)) continue;
      // The unbroken runs above and below the lettering span the whole panel.
      const boundary = direction => {
        let last = y;
        for (let row = y + direction; row >= 0 && row < height && Math.abs(row - y) < span * .4; row += direction) {
          let matches = 0;
          for (let i = 1; i < 16; i++) {
            if (blue(start + Math.floor(span * i / 16), row)) matches++;
          }
          if (matches >= 6) last = row;
          // A dense location line can hide most of the blue for a whole
          // glyph height. Extend only to rows where the blue resumes.
          else if (Math.abs(last - row) > Math.max(3, span * .045)) break;
        }
        return last;
      };
      const y0 = boundary(-1), y1 = boundary(1) + 1;
      const h = y1 - y0;
      if (h < 13 || h < span * .08 || h > span * .38) continue;
      const overlaps = candidates.find(box => Math.min(box.y1, y1) - Math.max(box.y0, y0) > h * .55 &&
        Math.min(end, box.x1) - Math.max(start, box.x0) > span * .55);
      const box = { x0: start, x1: end, y0, y1 };
      if (!overlaps) candidates.push(box);
      else if (span > overlaps.x1 - overlaps.x0) Object.assign(overlaps, box);
    }
  }
  return candidates.sort((a, b) => (b.x1 - b.x0) - (a.x1 - a.x0)).slice(0, 4);
}

export function minimapHeaderRegions({ data, width, height }) {
  const step = Math.max(1, Math.round(height / 900));
  const minimum = Math.max(42, width * .034);
  const bridge = Math.max(4, Math.round(width * .009));
  const bands = [];
  let active = [];
  for (let y = 0; y < height; y += step) {
    active = active.filter(candidate => y - candidate.y1 <= step * 3);
    let left = -1, last = -1;
    for (let x = 0; x < width + step; x += step) {
      const i = (y * width + x) * 4;
      const r = data[i], g = data[i + 1], b = data[i + 2];
      if (x < width && Math.min(r, g, b) >= 165 && Math.max(r, g, b) - Math.min(r, g, b) <= 52) {
        if (left < 0) left = x;
        last = x;
        continue;
      }
      if (left < 0 || (x + step < width && x - last <= bridge)) continue;
      if (last - left >= minimum && last - left < width * .56) {
        const band = active.find(candidate =>
          Math.abs(candidate.x0 - left) <= bridge && Math.abs(candidate.x1 - last) <= bridge * 2);
        if (band) band.y1 = Math.min(height, y + step);
        else {
          const candidate = { x0: left, x1: Math.min(width, last + step), y0: y, y1: Math.min(height, y + step) };
          bands.push(candidate);
          active.push(candidate);
        }
      }
      left = -1;
    }
  }
  return bands.filter(({ x0, x1, y0, y1 }) => y1 - y0 >= Math.max(5, (x1 - x0) * .024)
    && y1 - y0 <= (x1 - x0) * .15);
}

export function levelBadges(hud, expBox, search) {
  const h = expBox.y1 - expBox.y0;
  const from = Math.max(0, Math.floor(search?.y0 ?? expBox.y0 - h * .65));
  const to = Math.min(hud.height, Math.ceil(search?.y1 ?? expBox.y1 + h * 1.4));
  const badges = [];
  // Offset the search by the location of EXP instead of the screen origin.
  const left = Math.max(0, Math.floor(search?.x0 ?? expBox.x0 - hud.width * .57));
  const right = Math.max(left, Math.min(hud.width, Math.ceil(search?.x1 ?? expBox.x0 - hud.width * .23)));
  for (let x = left; x < right; x += 1) {
    let count = 0, top = to, bottom = from;
    for (let y = from; y < to; y += 1) {
      const offset = (y * hud.width + x) * 4;
      const red = hud.data[offset], green = hud.data[offset + 1], blue = hud.data[offset + 2];
      if (red < 155 || green < 65 || red < green * 1.22 || blue > green * .83) continue;
      count += 1;
      top = Math.min(top, y);
      bottom = Math.max(bottom, y + 1);
    }
    if (count < h * .23) continue;
    const last = badges.at(-1);
    if (last && x - last.x1 <= h * .025) {
      last.x1 = x + 1;
      last.y0 = Math.min(last.y0, top);
      last.y1 = Math.max(last.y1, bottom);
    } else {
      badges.push({ x0: x, x1: x + 1, y0: top, y1: bottom });
    }
  }
  const digits = badges.filter(box => {
    const height = box.y1 - box.y0, width = box.x1 - box.x0;
    return height >= h * .38 && width >= height * .45 && width <= height * 1.3;
  });
  if (digits.length > 3 || digits.some((box, i) => i && box.x0 - digits[i - 1].x1 > h * .4)) return [];
  return digits;
}

// A lower row can end early at a tick or where the gradient turns green.
// Only use the width when several upper rows agree on the same left edge.
function gaugeFill(tone, fill, top, y, gap, width) {
  const runs = [];
  const x = fill.x + Math.min(4, Math.floor(fill.width / 2));
  const bottom = Math.min(y, top + Math.max(3, Math.round(gap * .025)));
  for (let row = top + 1; row <= bottom; row++) {
    if (tone(x, row) !== 3) continue;
    let left = x, right = x;
    while (left > 0 && tone(left - 1, row) === 3) left--;
    while (right < width && tone(right, row) === 3) right++;
    if (Math.abs(left - fill.x) < gap * .04 && right - left >= gap * .07 && right - left <= gap * 1.13) {
      runs.push(right - left);
    }
  }
  if (runs.length < 3) return;
  runs.sort((a, b) => a - b);
  const median = (runs[Math.floor((runs.length - 1) / 2)] + runs[Math.floor(runs.length / 2)]) / 2;
  if (runs.filter(run => Math.abs(run - median) <= gap * .04).length >= 3) {
    return Math.min(100, median * 100 / (gap * 1.06));
  }
}

export function hudGaugeRegions({ data, width, height }, startRatio = .87) {
  const tone = (x, y) => {
    const offset = (y * width + x) * 4;
    const r = data[offset], g = data[offset + 1], b = data[offset + 2];
    if (r > 120 && r > g * 1.65 && r > b * 1.65) return 1;
    if (b > 115 && b > r * 1.6 && b > g * 1.22) return 2;
    // The MP warning flashes pale blue inside a red border.
    if (b > 140 && b > r + 15 && g > r + 10 && b > g + 2) return 4;
    if (r > 115 && g > 125 && b < Math.min(r, g) * .58 && r > g * .72 && g > r * .78) return 3;
    return 0;
  };
  const minRun = Math.max(5, Math.round(width * .003));
  const start = Math.round(height * startRatio);
  let fallback, centered, badgeMatch;
  for (let y = height - 2; y > start; y -= 2) {
    if (badgeMatch && y < badgeMatch.regions.exp.y1) return badgeMatch.regions;
    const runs = [[], [], [], [], []];
    let kind = 0, left = 0;
    for (let x = 0; x <= width; x += 1) {
      const next = x === width ? 0 : tone(x, y);
      if (next === kind) continue;
      if (kind && x - left >= minRun) runs[kind].push({ x: left, width: x - left });
      kind = next;
      left = x;
    }
    const [, red, blue, yellow, pale] = runs;
    const candidates = [...blue, ...pale];
    for (const hp of red) for (const mp of candidates) {
      const gap = mp.x - hp.x;
      if (gap < Math.max(38, width * .016) || gap > width * .19 || hp.width > gap * 1.06 || mp.width > gap * 1.16 ||
          mp.x + gap * 1.7 > width) continue;
      const firstRow = (run, color) => {
        const x = run.x + Math.min(4, Math.floor(run.width / 2));
        let top = y;
        while (top > start && tone(x, top - 1) === color) top -= 1;
        return top;
      };
      const flashing = pale.includes(mp);
      const hpTop = firstRow(hp, 1), mpTop = firstRow(mp, flashing ? 4 : 2);
      if (Math.abs(hpTop - mpTop) > gap * .033 || y - Math.max(hpTop, mpTop) < gap * .035) continue;
      const top = flashing ? hpTop : Math.min(hpTop, mpTop);
      const fill = yellow.find(run => run.x >= mp.x + gap * .95 && run.x <= mp.x + gap * 1.13 &&
        run.width >= gap * .07 && run.width <= gap * 1.13 && firstRow(run, 3) >= top - gap * .035);
      const regions = {
        identity: hudIdentityBox(height, hp.x, gap, top),
        fillPercent: fill && !flashing && y - top <= gap * .082 ? gaugeFill(tone, fill, top, y, gap, width) : undefined,
        exp: { x0: Math.max(0, mp.x + gap * .94), x1: Math.min(width, mp.x + gap * 2.08),
          y0: Math.max(0, top - gap * .145), y1: top - gap * .025 },
        level: hudLevelBox(height, hp.x, gap, top)
      };
      // The bottom of the yellow gauge has tick marks. A single segment
      // there can look like 8% even when the continuous fill is above 50%.
      // Prefer all three gauges through the middle, ahead of red/blue buttons.
      if (y - top <= gap * .082) {
        if (fill && !flashing) return regions;
        // Just after a level-up there may be no measurable yellow fill.
        // The orange badge beside the character disambiguates HP/MP from
        // the adjacent red and blue menu buttons even in a moved window.
        const badges = levelBadges({ data, width, height }, regions.exp, regions.level);
        if (badges.length) {
          const center = (badges[0].x0 + badges.at(-1).x1) / 2;
          const error = Math.abs((hp.x - center) / gap - 1.5);
          if (error <= .12 && (!badgeMatch || error < badgeMatch.error)) {
            badgeMatch = { error, regions: { ...regions, hasLevelBadge: true } };
          }
        }
        if (!flashing && (!centered || Math.abs(mp.x - width / 2) < Math.abs(centered.mpX - width / 2))) {
          centered = { mpX: mp.x, regions };
        }
      }
      if (!flashing) fallback ??= regions;
    }
  }
  return badgeMatch?.regions ?? centered?.regions ?? fallback ?? null;
}

function clipRegions(regions, width, height) {
  return regions.map(region => ({ ...region, x0: Math.max(0, Math.floor(region.x0)), x1: Math.min(width, Math.ceil(region.x1)), y0: Math.max(0, Math.floor(region.y0)), y1: Math.min(height, Math.ceil(region.y1)) }))
    .filter(region => region.x1 - region.x0 >= 4 && region.y1 - region.y0 >= 4);
}

// Fallback anchored to an OCR label instead of the coin's color or window frame.
export function mesosLabelRegions(blocks, width, height) {
  const words = (blocks || []).flatMap(block => (block.paragraphs || []).flatMap(paragraph =>
    (paragraph.lines || []).flatMap(line => line.words || [])));
  return words.filter(word => /^MES[O0][S5]?$/i.test(word.text?.trim()) && word.bbox).map(({ bbox }) => {
    const h = bbox.y1 - bbox.y0;
    return { label: 'MESOS', kind: 'number', x0: Math.max(0, Math.floor(bbox.x0 - h * 24)),
      x1: Math.min(width, Math.floor(bbox.x0 - h * .15)),
      y0: Math.max(0, Math.floor(bbox.y0 - h * .55)), y1: Math.min(height, Math.ceil(bbox.y1 + h * .55)) };
  }).filter(box => box.x1 > box.x0 && box.y1 > box.y0);
}

export function inventoryLabelRegions(blocks, width, height) {
  const titles = (blocks || []).flatMap(block => (block.paragraphs || []).flatMap(paragraph => paragraph.lines || []))
    .filter(line => line.bbox && /\bITEM\s+INVENTOR[YV]\b/i.test((line.words || []).map(word => word.text).join(' ')));
  return mesosLabelRegions(blocks, width, height).filter(region => {
    const h = region.y1 - region.y0;
    return titles.some(({ bbox }) => region.y0 - bbox.y1 >= h * 5 && region.y0 - bbox.y1 <= h * 50 &&
      region.x1 >= bbox.x1 && region.x1 - bbox.x0 <= h * 28);
  }).slice(0, 3);
}

// Fallback for small or faded coin icons: locate pale balance slots against
// a blue footer, then let OCR verify the label to their right.
export function inventoryFooterRegions(image) {
  const { data, width, height } = image;
  const mask = colorMask(image);
  const pale = (x, y) => {
    const offset = (y * width + x) * 4;
    const r = data[offset], g = data[offset + 1], b = data[offset + 2];
    return Math.min(r, g, b) > 172 && Math.max(r, g, b) - Math.min(r, g, b) < 42;
  };
  const step = Math.max(3, Math.round(height / 450));
  const offsets = [.07, .035, .017, .008].map(fraction => Math.max(8, Math.floor(width * fraction)));
  const results = [];
  for (let y = step; y < height - step; y += step) {
    for (let x = Math.max(offsets.at(-1), step * 2); x < width - step * 3; x += 1) {
      const at = y * width + x;
      if (!(mask[at] & BLUE) || !(mask[at + step] & BLUE) || (mask[at - step] & BLUE)) continue;
      if (!pale(x - step * 2, y)) continue;
      const offset = offsets.find(distance => x >= distance && pale(x - distance, y));
      if (!offset) continue;
      let top = y, bottom = y + 1;
      while (top > 0 && pale(x - offset, top - 1)) top -= 1;
      while (bottom < height && pale(x - offset, bottom)) bottom += 1;
      const h = bottom - top;
      if (h < 5 || h > height * .05 || x + h * 2 >= width) continue;
      if (x < h * 5 || !pale(x - Math.ceil(h * 5), y)) continue;
      if (results.some(box => Math.abs(box.x1 - x) < h * .55 && Math.abs(box.y0 - top) < h * .5)) continue;
      const box = { label: 'MESOS', x0: Math.max(0, x - h * 9), x1: x - step, y0: top, y1: bottom };
      const labelBox = { x0: x + 2, x1: Math.min(width, x + h * 3), y0: Math.max(0, top - h * .15), y1: Math.min(height, bottom + h * .15) };
      let blue = 0, bright = 0, pixels = 0;
      for (let row = top; row < bottom; row += step) for (let col = x + step; col < labelBox.x1; col += step) {
        pixels += 1;
        if (mask[row * width + col] & BLUE) blue += 1;
        else if (pale(col, row)) bright += 1;
      }
      if (pixels && blue / pixels >= .3 && bright / pixels >= .07) {
        results.push({ ...box, labelBox, score: (blue + bright * 2) / pixels });
      }
      x += step;
    }
  }
  return results.sort((a, b) => b.score - a.score).slice(0, 12).map(candidate => {
    const h = candidate.y1 - candidate.y0;
    const area = { x0: candidate.x1 - h * 22, x1: candidate.x1 + h * .5,
      y0: candidate.y0 - h * .55, y1: candidate.y1 + h * .55 };
    const frame = framedBox(image, area, h * 6, h * .7, h * 1.8, 135, true) ??
      framedBox(image, area, h * 6, h * .7, h * 1.8, 165, true);
    if (!frame || Math.abs(frame.x1 - candidate.x1) > h * 1.6) return candidate;
    const fieldHeight = frame.y1 - frame.y0;
    return { ...frame, label: 'MESOS', labelBox: {
      x0: frame.x1 + fieldHeight * .28, x1: Math.min(width, frame.x1 + fieldHeight * 2.8),
      y0: frame.y0 + fieldHeight * .18, y1: frame.y1 - fieldHeight * .14
    } };
  });
}

export function resourceParts(image, region) {
  const width = region.x1 - region.x0, height = region.y1 - region.y0;
  const ink = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const p = ((y + region.y0) * image.width + x + region.x0) * 4;
    if (image.data[p] * .299 + image.data[p + 1] * .587 + image.data[p + 2] * .114 < 150) ink[y * width + x] = 1;
  }
  const queue = new Int32Array(ink.length);
  const separators = [];
  for (let start = 0; start < ink.length; start += 1) {
    if (!ink[start]) continue;
    let head = 0, tail = 1;
    queue[0] = start;
    ink[start] = 0;
    let x0 = width, x1 = 0, y0 = height, y1 = 0;
    while (head < tail) {
      const pixel = queue[head++], x = pixel % width, y = Math.floor(pixel / width);
      x0 = Math.min(x0, x); x1 = Math.max(x1, x + 1);
      y0 = Math.min(y0, y); y1 = Math.max(y1, y + 1);
      for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) {
        if (x + dx < 0 || x + dx >= width || y + dy < 0 || y + dy >= height) continue;
        const neighbor = (y + dy) * width + x + dx;
        if (ink[neighbor]) { ink[neighbor] = 0; queue[tail++] = neighbor; }
      }
    }
    const h = y1 - y0, w = x1 - x0;
    if (h < height * .35 || w / h > .45 || x0 < 3 || x1 > width - 3) continue;
    let top = 0, bottom = 0, topCount = 0, bottomCount = 0;
    for (let index = 0; index < tail; index += 1) {
      const x = queue[index] % width, y = Math.floor(queue[index] / width);
      if (y < y0 + h / 3) { top += x; topCount += 1; }
      if (y > y1 - h / 3) { bottom += x; bottomCount += 1; }
    }
    if (topCount && bottomCount && (top / topCount - bottom / bottomCount) / h > .15) separators.push({ x0, x1 });
  }
  if (separators.length !== 1) return [];
  const separator = separators[0];
  return [
    { ...region, x1: region.x0 + separator.x0 - 1 },
    { ...region, x0: region.x0 + separator.x1 + 1 }
  ];
}
