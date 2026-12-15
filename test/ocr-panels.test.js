import test from 'node:test';
import assert from 'node:assert/strict';
import { detectPanelRegions, resourceParts, mesosLabelRegions, inventoryFooterRegions, hudGaugeRegions, minimapHeaderRegions, minimapLocationBands } from '../dist/ocr-panels.js';

import { panelImage } from './helpers/panel-image.js';
import { selectHudExperience } from '../dist/ocr-evidence.js';
import { parseHudExp } from '../dist/ocr-parser.js';
import { pickupRegions } from '../dist/pickup-log.js';

test('a dense second line does not cut the minimap strip at the street name', () => {
  const width = 1280, height = 720;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 129; y < 162; y++) {
    for (let x = 216; x < 420; x++) {
      const text = x > 246 && y >= 149 && y < 155 && x % 7 !== 1;
      data.set(text ? [250, 250, 250, 255] : [152, 187, 204, 255], (y * width + x) * 4);
    }
  }
  assert.deepEqual(minimapLocationBands({ data, width, height }), [{ x0: 216, x1: 420, y0: 129, y1: 162 }]);
});

test('locates EXP and level in a centered HUD within a wide window', () => {
  const width = 2560, height = 1440;
  const data = new Uint8ClampedArray(width * height * 4);
  const paint = (x0, x1, rgb) => {
    for (let y = 1410; y < 1431; y += 1) for (let x = x0; x < x1; x += 1) {
      data.set([...rgb, 255], (y * width + x) * 4);
    }
  };
  paint(955, 1036, [190, 40, 40]);
  paint(1160, 1299, [30, 95, 205]);
  const regions = hudGaugeRegions({ data, width, height });
  assert.ok(regions.exp.x0 <= 1370 && regions.exp.x1 > 1545 && regions.exp.y0 <= 1385);
  assert.ok(regions.level.x0 <= 624 && regions.level.x1 > 667 && regions.level.y1 >= 1419);
});

test('measures aligned upper EXP rows despite a gradient, gaps and displaced runs', () => {
  const width = 2560, height = 1440;
  const data = new Uint8ClampedArray(width * height * 4);
  const paint = (x, y, w, color) => {
    for (let i = x; i < x + w; i++) data.set(color, (y * width + i) * 4);
  };
  for (let y = 1408; y < 1432; y++) {
    paint(944, y, 168, [194, 32, 32, 255]);
    paint(1146, y, 120, [20, 92, 206, 255]);
    paint(1358, y, 165, [190, 210, 30, 255]);
    if (y >= 1414) paint(1501, y, 22, [128, 190, 30, 255]);
  }
  const read = () => hudGaugeRegions({ data, width, height }).fillPercent;
  paint(1415, 1410, 1, [90, 90, 90, 255]);
  assert.ok(Math.abs(read() - 77) < 1);
  const damaged = [parseHudExp('EXP 505,000 [77.'), parseHudExp('505,000')];
  assert.equal(selectHudExperience(damaged, 49, read()).exp, 505000);
  assert.equal(selectHudExperience(damaged, 49, 67).exp, undefined);
  // A single lower segment and two isolated upper rows are insufficient.
  for (let y = 1409; y <= 1411; y++) paint(1358, y, 21, [90, 90, 90, 255]);
  assert.equal(read(), undefined);
});

test('prefers the center of three bars over buttons and EXP border divisions', () => {
  const width = 2560, height = 1440;
  const data = new Uint8ClampedArray(width * height * 4);
  function bar(x, y, length, bottom, rgb) {
    for (let row = y; row < bottom; row++) for (let i = x; i < x + length; i++) {
      data.set([...rgb, 255], (row * width + i) * 4);
    }
  }
  const hp = [194, 32, 32], mp = [20, 92, 206], exp = [200, 210, 30];
  bar(1610, 1380, 126, 1438, hp);
  bar(1747, 1380, 126, 1438, mp);
  bar(944, 1408, 168, 1433, hp);
  bar(1146, 1408, 120, 1433, mp);
  bar(1358, 1408, 114, 1427, exp);
  for (let x = 1358; x < 1458; x += 20) bar(x, 1427, 18, 1433, exp);
  const found = hudGaugeRegions({ data, width, height });
  assert.ok(found.exp.x0 < 1358 && found.exp.x1 > 1472);
  assert.ok(Math.abs(found.fillPercent - 53) < 1);

  // Immediately after a level-up only two yellow pixels are visible.
  // The buttons must not replace the real gauges and shrink the notice area.
  bar(1360, 1408, 118, 1433, [120, 120, 120]);
  bar(616, 1398, 19, 1422, [240, 136, 8]);
  bar(639, 1398, 19, 1422, [240, 136, 8]);
  const low = hudGaugeRegions({ data, width, height });
  assert.ok(low.hasLevelBadge);
  assert.equal(low.fillPercent, undefined);
  assert.ok(low.exp.x0 < 1358 && low.exp.x1 > 1472);
  const stale = [{ x0: width - 300, x1: width, y0: 1060, y1: height }];
  const region = pickupRegions({ data, width, height }, undefined, stale).at(-1);
  assert.equal(region.x1 - region.x0, 450);
  bar(1146, 1408, 120, 1433, [194, 216, 220]);
  const flashing = hudGaugeRegions({ data, width, height });
  assert.ok(flashing.hasLevelBadge && flashing.exp.x0 < 1358);
  assert.equal(flashing.fillPercent, undefined);
});

test('locates the minimap header at the bottom right at two scales', () => {
  for (const scale of [1, 2]) {
    const width = 1280 * scale, height = 720 * scale;
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 455 * scale; y < 472 * scale; y += 1) {
      for (let x = 920 * scale; x < 1176 * scale; x += 1) {
        if (y >= 459 * scale && y < 466 * scale && x < 984 * scale && x % (6 * scale) < 3 * scale) continue;
        data.set([202, 204, 206, 255], (y * width + x) * 4);
      }
    }
    assert.ok(minimapHeaderRegions({ data, width, height }).some(box =>
      Math.abs(box.x0 - 920 * scale) <= scale && box.x1 >= 1174 * scale && box.y1 >= 471 * scale));
  }
});

test('identifies rows from panel structure and the mesos cell', () => {
  const regions = detectPanelRegions(panelImage());
  assert.equal(regions.length, 23);
  assert.deepEqual(regions.slice(0, 7).map(region => region.label), ['NAME', 'JOB', 'LEVEL', 'HP', 'MP', 'EXP', 'FAME']);
  assert.deepEqual(regions.slice(7, 11).map(region => region.label), ['STR', 'DEX', 'INT', 'LUK']);
  assert.equal(regions.at(-1).label, 'MESOS');
  assert.ok(regions.every(region => region.x1 > region.x0 && region.y1 > region.y0));
});

test('detection follows moved panels', () => {
  const original = detectPanelRegions(panelImage());
  const image = panelImage({ offset: 97 });
  const verticalOffset = 145;
  const stride = image.width * 4;
  image.data.copyWithin(verticalOffset * stride, 0, (image.height - verticalOffset) * stride);
  image.data.fill(255, 0, verticalOffset * stride);
  const shifted = detectPanelRegions(image);
  assert.equal(shifted.length, original.length);
  assert.ok(shifted.every((region, index) => Math.abs(region.x0 - original[index].x0 - 97) < 2 &&
    Math.abs(region.y0 - original[index].y0 - verticalOffset) < 2));
});

test('inventory can appear to the right of stats and details', () => {
  const original = panelImage();
  const width = 1400;
  const moved = { width, height: original.height, data: new Uint8ClampedArray(width * original.height * 4).fill(255) };
  for (let y = 0; y < original.height; y += 1) for (let x = 0; x < original.width; x += 1) {
    const inventory = x >= 30 && x < 330 && y >= 390 && y < 435;
    if (!inventory) moved.data.set(original.data.subarray((y * original.width + x) * 4, (y * original.width + x + 1) * 4), (y * width + x) * 4);
  }
  for (let y = 390; y < 435; y += 1) for (let x = 30; x < 330; x += 1) {
    moved.data.set(original.data.subarray((y * original.width + x) * 4, (y * original.width + x + 1) * 4), (y * width + x + 850) * 4);
  }
  const regions = detectPanelRegions(moved);
  assert.ok(regions.some(region => region.label === 'NAME' && region.x0 < 500));
  assert.ok(regions.some(region => region.label === 'ATTACK'));
  assert.ok(regions.some(region => region.label === 'MESOS' && region.x0 > 900));
});

test('incomplete stats or detail panels leave fields unidentified', () => {
  const incompleteCharacter = detectPanelRegions(panelImage({ pinkCount: 6 }));
  assert.ok(incompleteCharacter.every(region => !['NAME', 'HP', 'STR', 'ABILITY POINT'].includes(region.label)));
  const incompleteCombat = detectPanelRegions(panelImage({ blueCount: 9 }));
  assert.ok(incompleteCombat.every(region => region.label !== 'ATTACK'));
});

test('images without window structure use general reading', () => {
  assert.deepEqual(detectPanelRegions({ data: new Uint8ClampedArray(200 * 200 * 4).fill(255), width: 200, height: 200 }), []);
});

test('locates balance by its label when coin or frame detection fails', () => {
  const blocks = [{ paragraphs: [{ lines: [{ words: [
    { text: 'MESOS', bbox: { x0: 300, x1: 350, y0: 100, y1: 115 } },
    { text: '99,958', bbox: { x0: 200, x1: 260, y0: 100, y1: 115 } }
  ] }] }] }];
  const [region] = mesosLabelRegions(blocks, 1000, 800);
  assert.ok(region.x0 <= 200 && region.x1 >= 260 && region.x1 < 300);
  assert.ok(region.y0 <= 100 && region.y1 >= 115);
  assert.deepEqual(mesosLabelRegions([], 1000, 800), []);
});

test('locates a narrow mesos cell in a 4K capture without a visible coin', () => {
  const width = 3840, height = 2160;
  const data = new Uint8ClampedArray(width * height * 4);
  const paint = (x0, x1, y0, y1, rgba) => {
    for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) {
      data.set(rgba, (y * width + x) * 4);
    }
  };
  paint(1510, 1590, 901, 913, [250, 250, 250, 255]);
  paint(1590, 1635, 899, 916, [112, 149, 177, 255]);
  for (const x of [1597, 1604, 1611, 1618]) paint(x, x + 3, 902, 909, [235, 238, 240, 255]);
  const regions = inventoryFooterRegions({ width, height, data });
  assert.ok(regions.some(region => region.x0 < 1550 && region.x1 > 1575 && region.labelBox.x0 >= 1590));
});

test('splits fractions at the slash and avoids inferring them from digit strings', () => {
  const width = 120, height = 40;
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  const dark = (x, y) => data.set([20, 20, 20, 255], (y * width + x) * 4);
  for (let y = 10; y < 30; y += 1) {
    for (let x = 20; x < 23; x += 1) dark(x, y);
    for (let x = 80; x < 83; x += 1) dark(x, y);
  }
  const region = { label: 'HP', x0: 0, y0: 0, x1: width, y1: height };
  assert.deepEqual(resourceParts({ data, width, height }, region), []);
  for (let y = 10; y < 30; y += 1) dark(60 + Math.round((29 - y) * .3), y);
  const parts = resourceParts({ data, width, height }, region);
  assert.equal(parts.length, 2);
  assert.ok(parts[0].x1 < parts[1].x0);
  assert.ok(parts[0].x1 > 23 && parts[1].x0 < 80);
});
