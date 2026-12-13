import assert from 'node:assert/strict';
import test from 'node:test';
import { followPickupNotices, matchNoticeAmount, readNoticeDigits } from '../dist/pickup-notices.js';
import { pickupArrivals, parsePickupMesos, pickupRegions, pickupStackCandidates, pickupRows, preferredPickupBand } from '../dist/pickup-log.js';

const glyphs = start => {
  const mask = new Uint8Array(720);
  mask.fill(1, start, start + 45);
  return { mask, points: 45 };
};

test('tracks repeated equal amounts from the position of older notices', () => {
  const exp = glyphs(5), mesos = glyphs(160), item = glyphs(315);
  const before = [null, null, null, item, exp, mesos];
  const after = [null, null, item, exp, mesos, mesos];
  assert.deepEqual(pickupArrivals([...before.slice(0, -1), null], before), { shift: 0, slots: [5], uncertain: false });
  assert.deepEqual(pickupArrivals(before, after), { shift: 1, slots: [5], uncertain: false });
  assert.deepEqual(pickupArrivals(after, after), { shift: 0, slots: [], uncertain: false });
  assert.deepEqual(pickupArrivals(after, [null, null, null, null, mesos, mesos]), { shift: 0, slots: [], uncertain: false });
});

test('counts both arriving rows in a burst, without inferring a completely replaced stack', () => {
  const rows = [5, 105, 205, 305, 405, 505, 605].map(glyphs);
  assert.deepEqual(pickupArrivals(rows.slice(0, 6), [...rows.slice(2, 6), rows[6], rows[0]]).slots, [4, 5]);
  assert.deepEqual(pickupArrivals(rows.slice(0, 6), Array(6).fill(glyphs(655))), { shift: 0, slots: [], uncertain: true });
});

test('reads consecutive pickups when only the digits change in a full notice stack', () => {
  const rows = Array.from({ length: 8 }, (_, digit) => {
    const mask = new Uint8Array(864);
    // The identical phrase occupies most of every row. Each amount has
    // different bright strokes at the right edge.
    for (let y = 2; y < 9; y++) {
      mask.fill(1, y * 72 + 2, y * 72 + 50);
      mask[y * 72 + 51 + digit * 2] = 1;
    }
    return { mask, points: 343 };
  });
  const first = rows.slice(0, 6);
  assert.deepEqual(pickupArrivals(first, rows.slice(1, 7)).slots, [5]);
  assert.deepEqual(pickupArrivals(first, rows.slice(2, 8)).slots, [4, 5]);
  assert.deepEqual(pickupArrivals(first, first).slots, []);
});

test('uses a marked region and keeps automatic regions inside captures', () => {
  const region = { x0: 840, x1: 1279, y0: 410, y1: 668 };
  assert.deepEqual(pickupRegions({}, region), [region]);
  for (const [width, height] of [[1024, 768], [1280, 720], [2560, 1440], [3440, 1440], [3840, 2160]]) {
    const data = new Uint8ClampedArray(width * height * 4);
    const found = pickupRegions({ data, width, height });
    assert.equal(found.length, 3);
    assert.ok(found.every(box => box.x0 >= 0 && box.x1 <= width && box.y0 >= 0 && box.y1 <= height));
    assert.equal(found.at(-1).x1, width);
    assert.ok(found.at(-1).search);
  }
});

test('keeps the tracked area when the HUD vanishes and excludes a thin black margin', () => {
  const previous = [{ x0: 2000, x1: 2546, y0: 840, y1: 1410, search: true }];
  const width = 2560, height = 1440;
  const data = new Uint8ClampedArray(width * height * 4).fill(200);
  for (let y = 0; y < height; y += 1) {
    data.fill(0, (y * width + 2546) * 4, (y + 1) * width * 4);
  }
  const frame = { data, width, height };
  assert.deepEqual(pickupRegions(frame, undefined, previous), previous);
  assert.equal(pickupRegions(frame).at(-1).x1, 2546);
});

test('keeps the right edge when a wide strip inside the scene is mostly uniform', () => {
  const width = 1280, height = 720;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      data.set(x <= 1028 ? [82, 61, 46, 255] : [49, 54, 60, 255], (y * width + x) * 4);
    }
  }
  assert.equal(pickupRegions({ data, width, height }).at(-1).x1, width);
});

test('locates new rows past the usual offsets on the right and ignores a stationary background', () => {
  const width = 240, height = 304;
  const clear = { width, height, data: new Uint8ClampedArray(width * height * 4).fill(50) };
  for (const center of [87, 259]) {
    const frame = { ...clear, data: clear.data.slice() };
    for (let y = center - 4; y <= center + 4; y += 1) {
      for (let x = 103; x < width - 7; x += 3) {
        frame.data.fill(220, (y * width + x) * 4, (y * width + x) * 4 + 3);
      }
    }
    const [top] = pickupStackCandidates(frame, clear);
    assert.equal(top, center - 80);
    assert.deepEqual(pickupArrivals(pickupRows(clear, top), pickupRows(frame, top)).slots, [5]);
    assert.deepEqual(pickupStackCandidates(frame, frame), []);
  }
});

test('keeps new pickups ahead of scrolling EXP while OCR is busy', () => {
  // At 1440p the strongest changed row walks up the stack. The queue
  // filled on the last frame, when the new +4 was second by contrast.
  const scan = (tops, previous, band) =>
    preferredPickupBand(tops.map(top => ({ top, fixed: -1 })), previous, band);
  let band = scan([69, 77], [], undefined);
  assert.equal(band, 'search:69');
  band = scan([54, 62], [69, 77], band);
  assert.equal(band, 'search:54');
  band = scan([40, 69], [54, 62, 69, 77], band);
  assert.equal(band, 'search:69');
  band = scan([25, 69], [40, 69, 54, 62], band);
  assert.equal(scan([10, 69], [25, 69, 40, 54], band), 'search:69');
  assert.equal(scan([], [], band), band);
  assert.equal(scan([95, 109], [69], band), 'search:95');
  const fixed = [{ top: 10, fixed: -1 }, { top: 66, fixed: 0 }];
  assert.equal(preferredPickupBand(fixed, [10], 0), 0);
});

test('accepts a faded mesos label only in a complete pickup sentence', () => {
  assert.equal(parsePickupMesos('You have gained mesas (+4)'), 4);
  for (const text of ['gained mesas (+4)', 'You have gained mesas (+4',
    'You have gained mesas (4)', 'You have gained mesas (+4,5)',
    'You have gained mesas (+0)', 'You have gained mesas (+4) x1 earned. (Etc)']) {
    assert.equal(parsePickupMesos(text), undefined, text);
  }
});

test('reads positive mesos notices without interpreting EXP, items or broken amounts', () => {
  assert.equal(parsePickupMesos('You have gained mesos (+1,234)'), 1234);
  assert.equal(parsePickupMesos('You have gained mesos (+150)'), 150);
  assert.equal(parsePickupMesos('You have galmed mes0s (+4)'), 4);
  assert.equal(parsePickupMesos('~ P) You have gained mesos (+4)'), 4);
  assert.equal(parsePickupMesos('You have aained mesos (+4)'), 4);
  assert.equal(parsePickupMesos('You have gained meses (+4)'), 4);
  assert.equal(parsePickupMesos('gained mesos (+25)'), 25);
  assert.equal(parsePickupMesos('regained mesos (+25)'), undefined);
  assert.equal(parsePickupMesos('You received EXP (+150)'), undefined);
  assert.equal(parsePickupMesos('You have gained mesos (+1,23)'), undefined);
  assert.equal(parsePickupMesos('You have gained mesos (+1,2O0)'), undefined);
  assert.equal(parsePickupMesos('Orange Potion x1 earned. (Use)'), undefined);
});

test('accepts a padded pickup only with two distinct crops and a matching visible end', () => {
  // 1440p fullscreen replay. After normalization the suffix starts at 159
  // and the closing stroke ends at 225, with a dark margin to its right.
  const source = { data: new Uint8ClampedArray(240 * 304 * 4) };
  const line = { x: 159, y: 146 };
  const ink = (x, y) => source.data.set([170, 170, 170, 255], (y * 240 + x) * 4);
  const read = (a, b, offset = 42) => {
    const votes = new Map();
    assert.equal(matchNoticeAmount(source, line, a, 52, votes), undefined);
    return matchNoticeAmount(source, line, b, offset, votes);
  };
  assert.equal(read('4)', '(+4)'), undefined);
  ink(225, 146);
  assert.equal(read('4)', '(+4)'), undefined);
  ink(225, 147);
  assert.equal(read('4)', '(+4)'), 4);
  assert.equal(read('4)', '4)'), undefined);
  assert.equal(read('4)', '4)', 52), undefined);
  assert.equal(read('4)', '(+5)'), undefined);
  assert.equal(read('4)', '(+4'), undefined);
  assert.equal(read('0)', '(+0)'), undefined);
  // A second digit extends the text by seven pixels. Reject a lost digit.
  ink(232, 146);
  ink(232, 147);
  assert.equal(read('4)', '(+4)'), undefined);
  assert.equal(read('74)', '(+74)'), 74);
});

test('keeps the normal edge check and never accepts a number wider than the crop', () => {
  const votes = new Map();
  const line = { x: 172, y: 146 };
  assert.equal(matchNoticeAmount({}, line, '4)', 52, votes), undefined);
  assert.equal(matchNoticeAmount({}, line, '4)', 42, votes), 4);
  assert.equal(matchNoticeAmount({}, line, '74)', 52, votes), undefined);
  assert.equal(matchNoticeAmount({}, line, '(+74)', 42, votes), undefined);
});

test('each matching notice keeps its identity as it scrolls, even at slow frame rates', () => {
  const line = y => ({ x: 163, y, signature: [1, 0, 3, 5] });
  const { rows: first } = followPickupNotices([], [line(144)], 100, true);
  assert.ok(first[0].event.baseline);
  const { rows: two } = followPickupNotices(first, [line(130), line(144)], 1300, false);
  assert.equal(two[0].event, first[0].event);
  assert.notEqual(two[1].event, first[0].event);
  assert.equal(two[1].event.at, 1300);
  const { rows: still } = followPickupNotices(two, [line(130), line(144)], 2700, false);
  assert.deepEqual(still.map(row => row.event), two.map(row => row.event));
});

test('a fading row cannot displace two stationary notices and count the middle one twice', () => {
  const line = (y, signature) => ({ x: 163, y, signature });
  const upper = [1, 1, 0, 0], lower = [0, 0, 1, 1];
  const { rows } = followPickupNotices([], [line(130, upper), line(144, lower)], 100, false);
  const next = followPickupNotices(rows, [line(102, upper), line(130, upper), line(144, lower)], 150, false);
  assert.equal(next.shift, 0);
  assert.equal(next.rows[1].event, rows[0].event);
  assert.equal(next.rows[2].event, rows[1].event);
});

test('distinguishes +45 from +47 at the edge and rejects incomplete text', () => {
  const four = ['...#.','..##.','..##.','.#.#.','.#.#.','#..#.','#####','...#.','...#.'];
  const five = ['.####','.#...','#....','####.','....#','....#','....#','#...#','.###.'];
  const seven = ['#####','...#.','...#.','..#..','..#..','..#..','.#...','.#...','.#...'];
  function draw(x, last, closed) {
    const gray = new Uint8Array(240 * 304);
    for (let y = 0; y < 9; y++) {
      const start = (128 + y) * 240 + x + 53;
      const text = '.' + four[y] + '..' + last[y] + '.';
      for (let i = 0; i < text.length; i++) {
        gray[start + i] = 45 + 4 * y + (text[i] === '#' ? 113 : 0);
      }
      if (closed) gray[start + 14 + (y === 0 ? 0 : y < 3 || y === 8 ? 1 : 2)] = 170;
    }
    return readNoticeDigits(gray, { x, y: 130 });
  }
  for (const x of [163, 169]) {
    assert.equal(draw(x, five, true), 45);
    assert.equal(draw(x, seven, true), 47);
    assert.equal(draw(x, seven, false), undefined);
    assert.equal(draw(x, Array(9).fill('.....'), true), undefined);
  }
});

test('an item can shift a new pickup before its amount is read', () => {
  const row = (y, amount, signature = [1, 0]) => ({ x: 163, y, score: 90, amount, signature });
  const first = followPickupNotices([], [row(116, 45)], 100, false);
  const fading = followPickupNotices(first.rows, [], 200, false);
  const next = followPickupNotices(fading.rows, [row(130, undefined)], 300, false);
  assert.equal(next.shift, 0);
  const notice = next.rows[0].event;
  assert.ok(notice.eligible);
  const clear = followPickupNotices(next.rows, [row(130, 47, [0, 1])], 500, false);
  assert.equal(clear.rows[0].event, notice);
  const moved = followPickupNotices(clear.rows, [row(116, 47)], 600, false);
  assert.equal(moved.rows[0].event, notice);
  assert.equal(moved.rows[0].line.amount, 47);
});
