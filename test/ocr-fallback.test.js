import { readBadgeLevel } from '../dist/ocr-level.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { recognizeCharacterImage, recognizeSessionFrame } from '../dist/ocr-image.js';
import { panelImage } from './helpers/panel-image.js';
import { detectPanelRegions } from '../dist/ocr-panels.js';
import { mergeReadings } from '../dist/ocr-evidence.js';
import { canonicalMapLabel, indexMapLabels } from '../dist/map-catalog.js';
import { MAP_LABELS } from '../dist/map-labels.js';

// Pixel transfer stub: the real resize/detection code runs, while OCR faults
// are injected at its boundary to exercise recovery from unreadable crops.
class PixelCanvas {
  width = 0;
  height = 0;
  data;
  getContext() {
    return {
      fillRect: () => { this.data = new Uint8ClampedArray(this.width * this.height * 4).fill(255); },
      drawImage: image => { this.data = image.data; },
      getImageData: () => ({ data: this.data, width: this.width, height: this.height }),
      createImageData: (width, height) => ({ data: new Uint8ClampedArray(width * height * 4), width, height }),
      putImageData: pixels => { this.data = pixels.data; }
    };
  }
}

test('reads HUD EXP when HP and MP are occluded', async () => {
  const width = 1000, height = 800;
  const source = { width, height, data: new Uint8ClampedArray(width * height * 4).fill(255) };
  const previous = globalThis.document;
  globalThis.document = { createElement: () => new PixelCanvas() };
  const words = [
    { text: 'EXP', bbox: { x0: 960, x1: 1010, y0: 170, y1: 197 } },
    { text: '206,845', bbox: { x0: 1015, x1: 1120, y0: 172, y1: 197 } },
    { text: '(44.16%)', bbox: { x0: 1130, x1: 1240, y0: 172, y1: 197 } }
  ];
  const worker = {
    setParameters: async () => {},
    recognize: async () => ({ data: { text: 'EXP 206,845 (44.16%)', blocks: [{ paragraphs: [{ lines: [{ words }] }] }] } })
  };
  try {
    let hudReading;
    const result = await recognizeSessionFrame(worker, source, () => false, false, false, {},
      reading => { hudReading = reading; });
    assert.equal(result.exp, 206845);
    assert.equal(result.expSource, 'hud');
    assert.equal(result.inventory, 'deferred');
    assert.equal(hudReading.exp, result.exp);
    assert.equal(hudReading.inventory, 'pending');
  } finally {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  }
});

test('window reading keeps EXP pending when only character stats are visible', async () => {
  const source = panelImage();
  const previous = globalThis.document;
  globalThis.document = { createElement: () => new PixelCanvas() };
  let numericRows = 0;
  let whitelist;
  const worker = {
    setParameters: async parameters => { whitelist = parameters.tessedit_char_whitelist; },
    recognize: async () => {
      if (whitelist === '0123456789.,%() ') numericRows += 1;
      return { data: { text: whitelist === '0123456789.,%() ' ? '46' : '', blocks: [] } };
    }
  };
  try {
    const result = await recognizeSessionFrame(worker, source, () => false, true, false);
    assert.equal(result.level, 46);
    assert.equal(numericRows, 1);
    assert.equal(result.exp, undefined);
    assert.equal(result.expSource, null);
  } finally {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  }
});

test('reads character details from printed HP and MP without colored bars', async () => {
  const width = 1000, height = 800;
  const source = { width, height, data: new Uint8ClampedArray(width * height * 4).fill(255) };
  const previous = globalThis.document;
  globalThis.document = { createElement: () => new PixelCanvas() };
  const words = [
    { text: 'HP', bbox: { x0: 640, x1: 665, y0: 170, y1: 184 } },
    { text: 'MP', bbox: { x0: 800, x1: 825, y0: 171, y1: 185 } },
    { text: 'EXP.', bbox: { x0: 960, x1: 994, y0: 162, y1: 193 } },
    { text: '85,921', bbox: { x0: 997, x1: 1060, y0: 162, y1: 193 } },
    { text: '(16.83%)', bbox: { x0: 1066, x1: 1152, y0: 162, y1: 193 } }
  ];
  let mode;
  const worker = {
    setParameters: async parameters => { mode = parameters.tessedit_pageseg_mode; },
    recognize: async () => ({ data: {
      text: mode === '6' ? 'Wizard (Fire, Poison)\nMaplePilot7' : 'EXP. 85,921 (16.83%)',
      blocks: mode === '11' ? [{ paragraphs: [{ lines: [{ words }] }] }] : []
    } })
  };
  try {
    const { name, job, specialization, exp } = await recognizeSessionFrame(worker, source, () => false, true, false);
    assert.deepEqual({ name, job, specialization, exp }, {
      name: 'MaplePilot7', job: 'Magician', specialization: 'Wizard (Fire/Poison)', exp: 85921
    });
  } finally {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  }
});

test('isolates the name below the job when OCR splits its characters', async () => {
  const width = 1280, height = 720;
  const data = new Uint8ClampedArray(width * height * 4);
  const paint = (left, right, color) => {
    for (let y = 700; y < 715; y += 1) {
      for (let x = left; x < right; x += 1) data.set(color, (y * width + x) * 4);
    }
  };
  paint(460, 550, [210, 10, 10, 255]);
  paint(560, 650, [10, 84, 210, 255]);
  for (let y = 704; y < 713; y += 1) {
    for (const x of [339, 340, 344, 345, 349, 350]) data.set([220, 225, 230, 255], (y * width + x) * 4);
  }
  const previous = globalThis.document;
  globalThis.document = { createElement: () => new PixelCanvas() };
  let parameters;
  let combinedJob = 'Wizard (Fire/Poison)';
  let combinedName = 'Nina Maple';
  let singleLineName = 'Nina Maple';
  const worker = {
    setParameters: async options => { parameters = options; },
    recognize: async () => {
      const { tessedit_pageseg_mode: mode, tessedit_char_whitelist: whitelist } = parameters;
      let text = '';
      if (whitelist.startsWith('EXP')) text = 'EXP. 85,921 (16.83%)';
      else if (whitelist === '0123456789') text = '46';
      else if (!whitelist && mode === '6') text = `${combinedJob}\n${combinedName}`;
      else if (whitelist.startsWith('ABC') && mode === '7' && combinedName === 'Nina Maple') return { data: { text: 'ee', confidence: 0 } };
      else if (whitelist.startsWith('ABC')) text = singleLineName;
      return { data: { text, confidence: 95, blocks: [] } };
    }
  };
  try {
    const reading = await recognizeSessionFrame(worker, { width, height, data }, () => false, true, false);
    assert.equal(reading.name, 'NinaMaple');
    assert.equal(reading.specialization, 'Wizard (Fire/Poison)');
    combinedJob = 'Bandit BN';
    combinedName = 'RoIuto';
    singleLineName = 'Roluto';
    const corrected = await recognizeSessionFrame(worker, { width, height, data }, () => false, true, false);
    assert.equal(corrected.name, 'Roluto');
    assert.equal(corrected.job, 'Thief');
    assert.equal(corrected.specialization, 'Bandit');
  } finally {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  }
});

test('removes minimap icon fragments and preserves the name and area', async () => {
  const width = 800, height = 500;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 7; y < 60; y += 1) {
    const color = y < 21 ? [205, 207, 209, 255] : [138, 164, 185, 255];
    for (let x = 5; x < 220; x += 1) data.set(color, (y * width + x) * 4);
  }
  const previous = globalThis.document;
  globalThis.document = { createElement: () => new PixelCanvas() };
  let parameters;
  let mapText = 'P) | Kerning City Subway\nLine 1 <Area 2>';
  let mapTitle = 'MINI MAP';
  const worker = {
    setParameters: async options => { parameters = options; },
    recognize: async () => {
      let text = '';
      if (!parameters.tessedit_char_whitelist) {
        if (parameters.tessedit_pageseg_mode === '7') text = mapTitle;
        if (parameters.tessedit_pageseg_mode === '6') text = mapText;
      }
      return { data: { text, blocks: [] } };
    }
  };
  try {
    const source = { width, height, data };
    const reading = await recognizeSessionFrame(worker, source, () => false, true, false);
    assert.equal(reading.map, 'Kerning City Subway · Line 1 <Area 2>');
    assert.equal(reading.mapConfirmed, true);
    mapText = 'B-3 Area\nLine 1 <Area 2>';
    const clean = await recognizeSessionFrame(worker, source, () => false, false, false, {}, undefined, { readMap: true });
    assert.equal(clean.map, 'B-3 Area · Line 1 <Area 2>');
    assert.equal(clean.mapConfirmed, false);
    const moved = new Uint8ClampedArray(data.length);
    for (let y = 7; y < 60; y += 1) {
      for (let x = 5; x < 220; x += 1) {
        const iconPixels = y >= 24 && y < 56 && x < 35;
        const color = iconPixels ? (x < 19 ? [60, 75, 86, 255] : [218, 227, 239, 255])
          : data.subarray((y * width + x) * 4, (y * width + x) * 4 + 4);
        moved.set(color, ((y + 300) * width + x + 550) * 4);
      }
    }
    mapTitle = 'MIMI MFA';
    mapText = 'Victoria Road\nKerning City';
    const visual = await recognizeSessionFrame(worker, { ...source, data: moved }, () => false, true, false);
    assert.equal(visual.map, 'Victoria Road · Kerning City');
    assert.equal(visual.mapConfirmed, true);
  } finally {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  }
});

test('all catalog entries round-trip and retain their distinct room qualifiers', () => {
  for (const { street_name: street, name } of MAP_LABELS) {
    const lines = street && street !== name ? [street, name] : [name];
    assert.equal(canonicalMapLabel(lines), lines.join(' · '));
  }
  assert.equal(canonicalMapLabel(['Shallow Passage', 'Forgotten Hollow']), 'Shallow Passage · Forgotten Hollow');
  assert.equal(canonicalMapLabel(['Victoria Road', 'Tree Dungeon, Forest Up North lV']), 'Victoria Road · Tree Dungeon, Forest Up North IV');
  assert.equal(canonicalMapLabel(['Victoria Road', 'Tree Dungeon, Forest Up North Vlll']), 'Victoria Road · Tree Dungeon, Forest Up North VIII');
  assert.equal(canonicalMapLabel(['Victoria Road', 'Tree Dungeon, Forest Up North']), undefined);
  assert.equal(canonicalMapLabel(['Deep Passage', 'Rotting Shaft II|']), undefined);
  assert.equal(canonicalMapLabel(['Line 3 Construction Site', 'Bl <Area 2>']), 'Line 3 Construction Site · B1 <Area 2>');
  assert.equal(canonicalMapLabel(['Line 3 Construction Site', 'Bl <Area 3>']), undefined);
  assert.equal(canonicalMapLabel(['Line 3 Construction Site', 'B1 <Area 3>']), undefined);
  assert.equal(canonicalMapLabel(['Victoria Road', 'Camp 1']), 'Victoria Road · Camp 1');
});

test('catalog removes icon prefixes when street and map match', () => {
  const labels = indexMapLabels([
    { street_name: 'Victoria Road', name: 'Kerning City' },
    { street_name: 'Kerning City Subway', name: 'Line 1 <Area 1>' },
    { street_name: 'Kerning City Subway', name: 'Line 1 <Area 2>' },
    { street_name: 'Dungeon', name: 'Ant Tunnel I' }
  ]);
  assert.equal(canonicalMapLabel(['Ry Victoria Road', 'Kerning City'], labels), 'Victoria Road · Kerning City');
  assert.equal(canonicalMapLabel(['RY Victoria Road Kerning City'], labels), 'Victoria Road · Kerning City');
  assert.equal(canonicalMapLabel(['IXRYVictoria Road', 'Kerning City'], labels), 'Victoria Road · Kerning City');
  assert.equal(canonicalMapLabel(['LURY', 'Victoria Road', 'Kerning City'], labels), 'Victoria Road · Kerning City');
  assert.equal(canonicalMapLabel(['IRP) | Victoria Road', 'Kerning City']), 'Victoria Road · Kerning City');
  assert.equal(canonicalMapLabel(['b Victoria Road', 'Kernina Citv']), 'Victoria Road · Kerning City');
  assert.equal(canonicalMapLabel(['b Victoria Road', 'Kernina Citv'], labels), 'Victoria Road · Kerning City');
  assert.equal(canonicalMapLabel(['K Victoria Road', 'The Held Un No']), 'Victoria Road · The Field Up North of Ellinia');
  assert.equal(canonicalMapLabel(['K Victoria Road', 'The Field']), undefined);
  assert.equal(canonicalMapLabel(['Dungeon', 'The Held Un No']), undefined);
  assert.equal(canonicalMapLabel(['P) Kerning City Subway', 'Line 1<Area 2>'], labels), 'Kerning City Subway · Line 1 <Area 2>');
  for (const suffix of ['III', 'Ill', 'II|', '|||']) {
    assert.equal(canonicalMapLabel(['Shallow Passage', 'Forgotten Entrance ' + suffix]), 'Shallow Passage · Forgotten Entrance III');
  }
  assert.equal(canonicalMapLabel(['Shallow Passage', 'Forgotten Entrance']), undefined);
  assert.equal(canonicalMapLabel(['Victoria Road', 'Unknown Town'], labels), undefined);
  assert.equal(canonicalMapLabel(['Victoria Road', 'Ant Tunnel I'], labels), undefined);
  assert.equal(canonicalMapLabel(['Kerning City Subway', 'Line 1 <Area 8>'], labels), undefined);
  const similar = indexMapLabels([
    { street_name: 'Victoria Road', name: 'Bright Coast' },
    { street_name: 'Victoria Road', name: 'Bright Roast' },
    { street_name: 'Dungeon', name: 'Ant Tunnel II' }
  ]);
  assert.equal(canonicalMapLabel(['Victoria Road', 'Bright Cost'], similar), 'Victoria Road · Bright Coast');
  assert.equal(canonicalMapLabel(['Victoria Road', 'Bright Coost'], similar), 'Victoria Road · Bright Coast');
  assert.equal(canonicalMapLabel(['Victoria Road', 'Bright Boast'], similar), undefined);
  assert.equal(canonicalMapLabel(['Dungeon', 'Ant Tunel III'], similar), undefined);
  const sharedPrefix = indexMapLabels([
    { street_name: 'Victoria Road', name: 'The Field Up North of Ellinia' },
    { street_name: 'Victoria Road', name: 'The Field Up North of Henesys' }
  ]);
  assert.equal(canonicalMapLabel(['K Victoria Road', 'The Held Un No'], sharedPrefix), undefined);
});

test('reads 267,790 with OCR whitespace and relocates moved balance cells', async () => {
  const previous = globalThis.document;
  globalThis.document = { createElement: () => new PixelCanvas() };
  let amount = '267, 790';
  const worker = {
    setParameters: async () => {},
    recognize: async canvas => {
      const words = amount.includes(',') ? ['267,', '790'] : [amount];
      const data = { text: amount, confidence: 94, blocks: [{ paragraphs: [{ lines: [{
        words: words.map((text, index) => ({ text, bbox: {
          x0: canvas.width - 105 + index * 41, x1: canvas.width - 54 + index * 41, y0: 20, y1: 78
        } }))
      }] }] }] };
      return { data };
    }
  };
  try {
    const first = await recognizeSessionFrame(worker, panelImage(), () => false, false, true, {}, undefined, { balanceOnly: true });
    assert.equal(first.mesos, 267790);
    assert.equal(first.inventory, 'read');
    amount = '0';
    const moved = await recognizeSessionFrame(worker, panelImage({ offset: 300 }), () => false, false, false, {}, undefined,
      { balanceOnly: true, previousBalanceBox: first.balanceBox });
    assert.equal(moved.mesos, 0);
    assert.ok(moved.balanceBox.x0 > first.balanceBox.x0 + 200);
    const blank = { width: 1000, height: 800, data: new Uint8ClampedArray(1000 * 800 * 4) };
    const closed = await recognizeSessionFrame(worker, blank, () => false, false, false, {}, undefined,
      { balanceOnly: true, previousBalanceBox: moved.balanceBox });
    assert.equal(closed.mesos, undefined);
    assert.equal(closed.inventory, 'missing');
  } finally {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  }
});

test('publishes Forgotten Hollow before a missing wallet triggers full-frame OCR', async () => {
  const width = 800, height = 500;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 71; y < 111; y++) {
    for (let x = 25; x < 240; x++) data.set([152, 187, 204, 255], (y * width + x) * 4);
  }
  const previous = globalThis.document;
  globalThis.document = { createElement: () => new PixelCanvas() };
  let mode;
  const events = [];
  const worker = {
    setParameters: async params => { mode = params.tessedit_pageseg_mode; },
    recognize: async canvas => {
      if (mode === '11' && canvas.width === width * 2) events.push('scene');
      const text = mode === '6' ? 'Shallow Passage\nForgotten Hollow' : '';
      return { data: { text, blocks: [] } };
    }
  };
  try {
    await recognizeSessionFrame(worker, { width, height, data }, () => false, false, true, {},
      partial => { if (partial.mapConfirmed) events.push(partial.map); }, { readMap: true });
    assert.deepEqual(events, ['Shallow Passage · Forgotten Hollow', 'scene']);
  } finally {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  }
});

test('publishes mesos and character details while reading the minimap', async () => {
  const source = panelImage();
  const paint = (x0, y0, width, height, rgba) => {
    for (let y = y0; y < y0 + height; y += 1) {
      for (let x = x0; x < x0 + width; x += 1) source.data.set(rgba, (y * source.width + x) * 4);
    }
  };
  paint(0, 0, 480, 70, [35, 39, 43, 255]);
  paint(5, 7, 215, 14, [205, 207, 209, 255]);
  paint(5, 21, 215, 39, [138, 164, 185, 255]);
  paint(350, 782, 83, 15, [210, 10, 10, 255]);
  paint(450, 782, 83, 15, [10, 84, 210, 255]);
  const previous = globalThis.document;
  globalThis.document = { createElement: () => new PixelCanvas() };
  let beginMap, finishMap;
  const mapStarted = new Promise(resolve => { beginMap = resolve; });
  const mapResult = new Promise(resolve => { finishMap = resolve; });
  let mapTitleRead = false;
  let parameters, partial, reading;
  const worker = {
    setParameters: async options => { parameters = options; },
    recognize: async canvas => {
      const { tessedit_pageseg_mode: mode, tessedit_char_whitelist: whitelist } = parameters;
      if (whitelist === 'EXP0123456789.,()%[] ') return { data: { text: 'EXP 85,921 (16.83%)' } };
      if (whitelist === '0123456789., ') {
        const word = { text: '174,370', bbox: { x0: 20, x1: canvas.width - 16, y0: 20, y1: 85 } };
        return { data: { text: word.text, confidence: 95, blocks: [{ paragraphs: [{ lines: [{ words: [word] }] }] }] } };
      }
      if (!whitelist && mode === '7') {
        mapTitleRead = true;
        return { data: { text: 'MINI MAP' } };
      }
      if (!whitelist && mode === '6') {
        if (!mapTitleRead) return { data: { text: 'Wizard (Fire/Poison)\nNinaMaple' } };
        beginMap();
        return mapResult;
      }
      return { data: { text: '', blocks: [] } };
    }
  };
  try {
    const zones = { mesos: { x0: 75, x1: 265, y0: 400, y1: 422 } };
    reading = recognizeSessionFrame(worker, source, () => false, true, false, zones, current => { partial = current; });
    await Promise.race([mapStarted, reading.then(() => { throw new Error('Minimap was not read'); })]);
    assert.equal(partial.exp, 85921);
    assert.equal(partial.name, 'NinaMaple');
    assert.equal(partial.job, 'Magician');
    assert.equal(partial.specialization, 'Wizard (Fire/Poison)');
    assert.equal(partial.mesos, 174370);
  } finally {
    finishMap({ data: { text: 'P) | Kerning City Subway\nLine 1 <Area 2>' } });
    try {
      if (reading) await reading;
    } finally {
      if (previous === undefined) delete globalThis.document;
      else globalThis.document = previous;
    }
  }
  assert.equal((await reading).map, 'Kerning City Subway · Line 1 <Area 2>');
});

test('keeps searching for absolute EXP when the marked region yields only a percentage', async () => {
  const width = 1280, height = 720;
  const source = { width, height, data: new Uint8ClampedArray(width * height * 4).fill(255) };
  const previous = globalThis.document;
  globalThis.document = { createElement: () => new PixelCanvas() };
  const worker = {
    setParameters: async () => {},
    recognize: async canvas => ({ data: {
      text: canvas.height !== 112 ? '' : canvas.width < 300 ? 'EXP [35.92%]' : 'EXP. 85.921 [16.83%]',
      blocks: []
    } })
  };
  try {
    const zones = { exp: { x0: 746, x1: 778, y0: 700, y1: 714 } };
    const result = await recognizeSessionFrame(worker, source, () => false, false, false, zones);
    assert.equal(result.exp, 85921);
    assert.equal(result.expPercent, 16.83);
    assert.equal(result.expMarked, undefined);
    let parameters, scanned = false, faintDigits = false;
    worker.setParameters = async assignment => { parameters = assignment; };
    worker.recognize = async () => {
      if (parameters.tessedit_pageseg_mode !== '11') {
        const digitsOnly = parameters.tessedit_char_whitelist === '0123456789., ';
        return { data: { text: digitsOnly && faintDigits ? '85.921' : scanned ? 'EXP. 13592' : 'EXP [35.92%]', blocks: [] } };
      }
      scanned = true;
      const words = [
        { text: 'HP', bbox: { x0: 990, x1: 1030, y0: 175, y1: 199 } },
        { text: 'EXP.', bbox: { x0: 1320, x1: 1370, y0: 175, y1: 199 } },
        { text: '(35.92', bbox: { x0: 1450, x1: 1545, y0: 175, y1: 199 } }
      ];
      return { data: { blocks: [{ paragraphs: [{ lines: [{ words }] }] }] } };
    };
    const pending = await recognizeSessionFrame(worker, source, () => false, false, false, zones);
    assert.equal(pending.exp, undefined);
    assert.equal(pending.expSource, null);
    scanned = false;
    faintDigits = true;
    const fromDigits = await recognizeSessionFrame(worker, source, () => false, false, false, zones);
    assert.equal(fromDigits.exp, 85921);
  } finally {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  }
});

test('uses green HUD brackets to read the amount when full-line OCR fails', async () => {
  const width = 1280, height = 720;
  const source = { width, height, data: new Uint8ClampedArray(width * height * 4).fill(255) };
  const paint = (x0, x1, y0, y1, color) => {
    for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) {
      source.data.set(color, (y * width + x) * 4);
    }
  };
  paint(465, 568, 706, 717, [210, 10, 10, 255]);
  paint(575, 678, 706, 717, [10, 84, 210, 255]);
  for (const x of [746, 790]) paint(x, x + 1, 694, 702, [130, 190, 85, 255]);
  const previous = globalThis.document;
  globalThis.document = { createElement: () => new PixelCanvas() };
  let isolatedCropFails = false;
  const worker = {
    setParameters: async () => {},
    recognize: async canvas => ({ data: {
      text: canvas.height !== 112 ? '' : canvas.width < 650
        ? (isolatedCropFails ? 'EXP.' : '85.921')
        : (isolatedCropFails ? 'EXP. 85.921 [16.83%]' : 'EXP [35.92%]'),
      blocks: []
    } })
  };
  try {
    const result = await recognizeSessionFrame(worker, source, () => false, false, false);
    assert.equal(result.exp, 85921);
    assert.equal(result.expSource, 'hud');
    isolatedCropFails = true;
    const recovered = await recognizeSessionFrame(worker, source, () => false, false, false);
    assert.equal(recovered.exp, 85921);
    assert.equal(recovered.expSource, 'hud');
  } finally {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  }
});

test('retries 1440p EXP when the amount conflicts with level and percentage', async () => {
  const width = 2560, height = 1440;
  const source = { width, height, data: new Uint8ClampedArray(width * height * 4).fill(255) };
  const paint = (x, y, w, h, color) => {
    for (let row = y; row < y + h; row += 1) for (let column = x; column < x + w; column += 1) {
      source.data.set(color, (row * width + column) * 4);
    }
  };
  paint(930, 1412, 206, 22, [210, 10, 10, 255]);
  paint(1150, 1412, 206, 22, [10, 84, 210, 255]);
  paint(1370, 1412, 38, 22, [195, 201, 2, 255]);
  paint(676, 1401, 19, 23, [240, 130, 27, 255]);
  paint(702, 1401, 19, 23, [240, 130, 27, 255]);
  const previous = globalThis.document;
  globalThis.document = { createElement: () => new PixelCanvas() };
  let whitelist, output, retry;
  const worker = {
    setParameters: async parameters => { whitelist = parameters.tessedit_char_whitelist; },
    recognize: async canvas => {
      if (whitelist === '0123456789') return { data: { text: '46', confidence: 85 } };
      if (whitelist === 'EXP0123456789.,()%[] ') return { data: { text: canvas.height === 70 ? retry : output } };
      return { data: { text: '', blocks: [] } };
    }
  };
  try {
    for (const [wrong, correct, percent] of [['8.921', '85.921', '16.83'], ['26.154', '86.154', '16.88']]) {
      output = `EXP. ${wrong} [${percent}%]`;
      retry = `EXP. ${correct}1${percent}%`;
      const recovered = await recognizeSessionFrame(worker, source, () => false, false, false);
      assert.equal(recovered.level, 46);
      assert.equal(recovered.exp, Number(correct.replace('.', '')));
    }
    retry = output;
    const pending = await recognizeSessionFrame(worker, source, () => false, false, false);
    assert.equal(pending.exp, undefined);
    assert.equal(pending.expSource, null);
  } finally {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  }
});

test('a later precise pair outranks a consistently short gauge, including a marked retry', async t => {
  const width = 1280, height = 720;
  const source = { width, height, data: new Uint8ClampedArray(width * height * 4).fill(255) };
  for (const [x, w, color] of [
    [465, 103, [210, 10, 10]], [575, 103, [10, 84, 210]], [685, 78, [195, 201, 2]],
    [301, 10, [240, 130, 27]], [314, 10, [240, 130, 27]]
  ]) {
    for (let y = x < 400 ? 700 : 706; y < (x < 400 ? 712 : 717); y++) {
      for (let i = x; i < x + w; i++) source.data.set(color, (y * width + i) * 4);
    }
  }
  const previous = globalThis.document;
  globalThis.document = { createElement: () => new PixelCanvas() };
  t.after(() => {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  });
  const marked = { exp: { x0: 703, x1: 750, y0: 691, y1: 702 } };
  async function read(lines, zones, split) {
    let whitelist, pass = 0;
    const worker = {
      setParameters: async parameters => { whitelist = parameters.tessedit_char_whitelist; },
      recognize: async () => {
        let text = '';
        if (whitelist === '0123456789') text = '49';
        if (whitelist?.startsWith('EXP')) text = lines[pass++ % lines.length];
        if (whitelist === '0123456789.,%()[] ' && split) {
          split.attempts++;
          text = split.percent;
        }
        return { data: { blocks: [], confidence: 90, text } };
      }
    };
    return recognizeSessionFrame(worker, source, () => false, false, false, zones);
  }
  const pair = 'EXP 500,000 [76.31%]';
  for (const zones of [{}, marked]) {
    const result = await read(['EXP 440,000 [76.31%]', pair, 'EXP 440,000 [76.31%]'], zones);
    assert.equal(result.level, 49);
    assert.equal(result.exp, 500000);
    assert.equal(result.expPercent, 76.31);
  }
  assert.equal((await read(['EXP 440,000 [76.31%]'])).exp, undefined);
  assert.equal((await read([pair, 'EXP 500,001 [76.31%]'])).exp, undefined);
  assert.equal((await read(['EXP [76.31%]'])).exp, undefined);

  for (const x of [745, 790]) for (let y = 693; y < 702; y++) {
    source.data.set([130, 190, 85, 255], (y * width + x) * 4);
  }
  const split = { percent: '76.31%', attempts: 0 };
  const broken = 'EXP 500,000 [66.11%]';
  const separate = await read([broken, broken, broken, broken, '500,000', '500,000'], {}, split);
  assert.equal(split.attempts, 1);
  assert.equal(separate.exp, 500000);
  assert.equal(separate.expPercent, 76.31);
});

test('recovers all general fields when panels are detected but crops fail', async () => {
  const image = panelImage();
  image.naturalWidth = image.width;
  image.naturalHeight = image.height;
  assert.ok(detectPanelRegions(image).length > 0);
  const previous = globalThis.document;
  globalThis.document = { createElement: () => new PixelCanvas() };
  let generalReads = 0;
  const worker = {
    setParameters: async () => {},
    recognize: async canvas => {
      if (canvas.height <= image.height) throw new Error('Unreadable crop');
      generalReads += 1;
      return { data: { text: 'NAME Mapler\nJOB MAGICIAN\nSPECIALIZATION WIZARD-FIRE/POISON\nLEVEL 45\nHP 589/1054\nEXP 206845\nSTR 4\nDEX 4\nINT 222 (204+18)\nLUK 40 (33+7)\n99,958 MESOS', blocks: null } };
    }
  };
  try {
    const result = await recognizeCharacterImage(worker, image, () => {}, () => false);
    assert.equal(generalReads, 1);
    assert.equal(result.values.name, 'Mapler');
    assert.equal(result.values.currentHp, 589);
    assert.equal(result.values.mesos, 99958);
    assert.equal(result.values.specialization, 'Wizard (Fire/Poison)');
    assert.deepEqual(['strTotal', 'dexTotal', 'intTotal', 'lukTotal'].map(key => result.values[key]), [4, 4, 222, 40]);
    assert.equal(result.values.int, undefined);
  } finally {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  }
});

test('general reading fills gaps and preserves values already read from windows', () => {
  const primary = { values: { currentHp: 589, intTotal: 222 }, warnings: [] };
  const general = { values: { currentHp: 5891054, name: 'Mapler', mesos: 99958, intTotal: 204 }, warnings: [] };
  assert.deepEqual(mergeReadings(primary, general).values, { currentHp: 589, intTotal: 222, name: 'Mapler', mesos: 99958 });
});

test('recovers inventory balance when reading the entire cell fails', async () => {
  const image = panelImage();
  image.naturalWidth = image.width;
  image.naturalHeight = image.height;
  for (let y = 406; y < 416; y += 1) for (const x0 of [235, 244, 253]) {
    for (let x = x0; x < x0 + 4; x += 1) image.data.set([35, 35, 35, 255], (y * image.width + x) * 4);
  }
  const previous = globalThis.document;
  globalThis.document = { createElement: () => new PixelCanvas() };
  let stage, mode, isolated = false;
  const worker = {
    setParameters: async parameters => { mode = parameters.tessedit_pageseg_mode; },
    recognize: async canvas => {
      if (!stage.startsWith('MESOS')) return { data: { text: '', blocks: [] } };
      if (mode === '13') isolated = true;
      if (!isolated) return { data: { text: '', blocks: [] } };
      const bbox = mode === '13'
        ? { x0: 0, x1: canvas.width, y0: 0, y1: canvas.height }
        : { x0: 18, x1: canvas.width - 18, y0: 20, y1: canvas.height - 20 };
      const text = '735,104';
      return { data: { confidence: 95, text, blocks: [{ paragraphs: [{ lines: [{ words: [{ text, bbox }] }] }] }] } };
    }
  };
  try {
    const result = await recognizeCharacterImage(worker, image, label => { stage = label; }, () => false);
    assert.equal(isolated, true);
    assert.equal(result.values.mesos, 735104);
  } finally {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  }
});

test('aligned orange level tiles need two matching normalized reads after a whole-row miss', async () => {
  const previous = globalThis.document;
  globalThis.document = { createElement: () => new PixelCanvas() };
  const width = 72, height = 32;
  const source = { width, height, data: new Uint8ClampedArray(width * height * 4) };
  const box = { x0: 0, x1: width, y0: 3, y1: 27 };
  for (const left of [8, 30]) {
    for (let x = left; x < left + 20; x++) for (let y = 4; y < 28; y++) {
      source.data.set([250, 133, 15, 255], (y * width + x) * 4);
    }
  }
  async function run(...replies) {
    const worker = {
      setParameters: async () => {},
      recognize: async () => {
        const [text, confidence] = replies.shift() ?? ['', 0];
        return { data: { text, confidence } };
      }
    };
    return readBadgeLevel(worker, source, box, () => false, box);
  }
  try {
    assert.equal(await run(['0', 0], ['0', 0], ['50', 91], ['50', 84]), 50);
    assert.equal(await run(['', 0], ['565', 80], ['55', 45], ['55', 91]), 55);
    assert.equal(await run(['', 0], ['51', 22], ['51', 88], ['51', 12]), undefined);
    assert.equal(await run(['', 0], ['0', 99], ['51', 80], ['55', 90]), undefined);
    source.data.fill(0);
    assert.equal(await run(['55', 99], ['55', 99]), undefined);
  } finally {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  }
});
