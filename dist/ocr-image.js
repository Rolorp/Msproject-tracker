import { detectPanelRegions, resourceParts, mesosLabelRegions, inventoryLabelRegions, inventoryFooterRegions, hudGaugeRegions, levelBadges, hudIdentityBox, hudLevelBox, minimapLocationBands, minimapHeaderRegions } from './ocr-panels.js?v=0.10.1';
import { extractValues, layoutText, OCR_FIELDS, parseHudExp, parseJoinedHudExp } from './ocr-parser.js?v=0.10.1';
import { corroboratedHudAmount, extractHudClass, rightAlignedBalance, confirmedBalance, hasHudExperienceReference, hudExperienceFits, mergeReadings } from './ocr-evidence.js?v=0.10.1';
import { balanceDigits, minimapNumeral, resizePixels, panelPixels, trimBalanceBorders } from './ocr-pixels.js?v=0.10.1';
import { parseClass, parseOcrClass } from './jobs.js?v=0.10.1';
import { canKeepLevel } from './experience.js?v=0.10.1';
import { canonicalMapLabel } from './map-catalog.js?v=0.10.1';

function imagePixels(image) {
  const canvas = document.createElement('canvas');
  // Large phone photos can exhaust the browser's canvas budget before OCR.
  const scale = Math.min(1, 3840 / Math.max(image.naturalWidth, image.naturalHeight));
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const context = canvas.getContext('2d', { willReadFrequently: true, colorSpace: 'srgb' });
  context.fillStyle = 'white';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
  canvas.width = canvas.height = 1;
  return pixels;
}

function pixelCanvas(pixels) {
  const canvas = document.createElement('canvas');
  canvas.width = pixels.width;
  canvas.height = pixels.height;
  const context = canvas.getContext('2d', { willReadFrequently: true, colorSpace: 'srgb' });
  const image = context.createImageData(pixels.width, pixels.height);
  image.data.set(pixels.data);
  context.putImageData(image, 0, 0);
  return canvas;
}

function prepareImage(source) {
  const scale = Math.min(2, 4096 / Math.max(source.width, source.height));
  const pixels = resizePixels(source, { x0: 0, y0: 0, x1: source.width, y1: source.height }, Math.round(source.width * scale), Math.round(source.height * scale));
  for (let index = 0; index < pixels.data.length; index += 4) {
    const gray = pixels.data[index] * .299 + pixels.data[index + 1] * .587 + pixels.data[index + 2] * .114;
    const contrasted = Math.max(0, Math.min(255, (gray - 128) * 1.4 + 128));
    pixels.data[index] = contrasted; pixels.data[index + 1] = contrasted; pixels.data[index + 2] = contrasted;
  }
  return pixelCanvas(pixels);
}

function panelImage(source, region, options = {}) {
  return pixelCanvas(panelPixels(source, region, options));
}

function originalBox(source, analysis, region) {
  return { ...region, x0: region.x0 * source.width / analysis.width, x1: region.x1 * source.width / analysis.width,
    y0: region.y0 * source.height / analysis.height, y1: region.y1 * source.height / analysis.height };
}

function balanceText(text) {
  return text.trim().replace(/[ \t]*([,.])[ \t]*/g, '$1');
}

async function readIsolatedBalance(worker, image, box, cancelled) {
  const height = box.y1 - box.y0;
  const row = panelPixels(image, { ...box, x0: Math.max(box.x0, box.x1 - height * 9) });
  for (const threshold of [155, 145, 165]) {
    const pixels = balanceDigits(row, threshold);
    if (!pixels) continue;
    const crop = pixelCanvas(pixels);
    const readings = [];
    for (const mode of ['13', '7']) {
      if (cancelled()) return '';
      await worker.setParameters({ tessedit_pageseg_mode: mode, tessedit_char_whitelist: '0123456789., ' });
      const { data } = await worker.recognize(crop, {}, { text: true, blocks: true });
      const raw = balanceText(data.text);
      const value = /^\d[\d., ]*$/.test(raw) ? extractValues(`MESOS ${raw}`).values.mesos : undefined;
      // Raw-line mode can report the entire crop as the word bounds. Use
      // standard line mode for position and raw-line mode to verify the digits.
      readings.push({ raw, value, confidence: data.confidence, aligned: mode === '13' || rightAlignedBalance(data, crop.width, crop.height, 12) });
    }
    const value = confirmedBalance(readings);
    // The exact thousands grouping in one pass guards against a short or
    // fused reading; the other pass may represent the comma with a space.
    if (value && readings.some(reading => reading.confidence >= 88 && /^\d{1,3}(?:,\d{3})*$/.test(reading.raw))) return value;
  }
  return '';
}

async function readBalance(worker, image, box, cancelled, requireAlignment = true, trimBorders = false) {
  const interior = trimBorders ? trimBalanceBorders(image, box) : box;
  const height = interior.y1 - interior.y0;
  const tight = { ...interior, x0: Math.max(interior.x0, interior.x1 - height * 9) };
  const padded = { ...tight, x1: Math.min(image.width, tight.x1 + height * .025),
    y0: Math.max(0, tight.y0 - height * .05), y1: Math.min(image.height, tight.y1 + height * .05) };
  const crops = requireAlignment ? [{ box: tight }, { box: padded, binary: true }, { box: interior }, { box: tight, binary: true }] : [{ box }, { box, binary: true }];
  const smallField = trimBorders && height < 16;
  if (smallField) {
    const value = await readIsolatedBalance(worker, image, interior, cancelled);
    if (value) return value;
  }
  const minimumMatches = trimBorders ? 2 : 1;
  const confirmed = new Map();
  for (const { box: bounds, binary } of crops) {
    const readings = [];
    const crop = panelImage(image, bounds, { binary });
    for (const mode of ['7', '6']) {
      if (cancelled()) return '';
      await worker.setParameters({ tessedit_pageseg_mode: mode, tessedit_char_whitelist: '0123456789., ' });
      const { data } = await worker.recognize(crop, {}, { text: true, blocks: true });
      const raw = balanceText(data.text);
      const parsed = extractValues(`MESOS ${raw}`).values.mesos;
      readings.push({ value: /^\d[\d., ]*$/.test(raw) ? parsed : undefined, aligned: !requireAlignment || rightAlignedBalance(data, crop.width, crop.height), grouped: /[.,]/.test(raw), confidence: data.confidence });
    }
    const value = confirmedBalance(readings);
    if (!value) continue;
    if (!requireAlignment) return value;
    const previous = confirmed.get(value);
    const formatted = readings.every(reading => reading.grouped) || Number(value) < 1000;
    if (previous && confirmed.size === 1 && !smallField) return value;
    // Agreement alone is weak when individual digits are only a few pixels tall.
    const legible = !smallField || readings.every(reading => reading.confidence >= 90);
    confirmed.set(value, { formatted: formatted || previous?.formatted, legible: legible || previous?.legible, count: (previous?.count ?? 0) + 1 });
  }
  const complete = [...confirmed].filter(([, reading]) => reading.formatted &&
    (reading.legible || reading.count >= 3) && reading.count >= minimumMatches);
  if (confirmed.size === 1 && complete.length === 1) return complete[0][0];
  return trimBorders && !smallField ? readIsolatedBalance(worker, image, interior, cancelled) : '';
}

export async function recognizeSelectedRegion(worker, image, kind, box, cancelled) {
  if (cancelled()) return null;
  const source = imagePixels(image);
  const region = { x0: box.x0 * source.width, x1: box.x1 * source.width, y0: box.y0 * source.height, y1: box.y1 * source.height };
  if (region.x1 - region.x0 < 4 || region.y1 - region.y0 < 4) throw new Error('Marca una zona más grande.');
  if (kind === 'mesos' || kind === 'apAvailable') {
    const value = await readBalance(worker, source, region, cancelled, false);
    return { text: value ? `${kind === 'mesos' ? 'MESOS' : 'ABILITY POINT'} ${value}` : '', blocks: null };
  }
  if (kind !== 'specialization') throw new Error('Selecciona el dato que quieres leer.');
  const result = await readSpecialization(worker, source, region, '', cancelled, '6');
  return { text: result ? `JOB ${result.job}\nSPECIALIZATION ${result.specialization}` : '', blocks: null };
}

async function readSpecialization(worker, source, box, job, cancelled, mode = '7') {
  await worker.setParameters({ tessedit_pageseg_mode: mode, tessedit_char_whitelist: '' });
  for (const options of [{}, { redText: true }, { binary: true }, { invert: true }]) {
    if (cancelled()) return null;
    const { data } = await worker.recognize(panelImage(source, box, options));
    const result = parseOcrClass(data.text.trim());
    if (result.specialization && (!job || result.job === job)) return result;
  }
  return null;
}

function wordsOf(blocks = []) {
  return (blocks || []).flatMap(block => (block.paragraphs || []).flatMap(paragraph =>
    (paragraph.lines || []).flatMap(line => line.words || [])));
}

function hudResourceLabels(words, label) {
  const pattern = new RegExp(`^${label}(?=[.\\s\\[(\\d]|$)`, 'i');
  return words.filter(word => pattern.test(word.text)).map(word => word.bbox);
}

function hudRegionsFromResourceLabels(words, height) {
  const mpLabels = hudResourceLabels(words, 'MP');
  for (const hp of hudResourceLabels(words, 'HP').sort((a, b) => b.y0 - a.y0)) {
    const glyph = hp.y1 - hp.y0;
    if (glyph < 5 || hp.y0 < height * .18) continue;
    const mp = mpLabels.find(label => Math.abs(label.y0 - hp.y0) <= glyph &&
      label.x0 - hp.x0 >= glyph * 6 && label.x0 - hp.x0 <= glyph * 18);
    if (mp) {
      const gap = mp.x0 - hp.x0;
      const top = hp.y0 + gap * .14;
      return { identity: hudIdentityBox(height, hp.x0, gap, top), level: hudLevelBox(height, hp.x0, gap, top) };
    }
  }
}

function characterName(text) {
  const name = String(text ?? '').trim();
  return /^(?=.*[A-Za-z])[A-Za-z0-9]{2,16}$/.test(name) && !parseClass(name).job ? name : undefined;
}

function hudClass(text) {
  const clean = text.trim().replace(/^(?:LV[.\s]*)?\d{1,3}\s+/i, '')
    .split(/\s+(?:[HM]P|EXP)(?=[.\s\[(]|$)/i)[0];
  const parsed = parseOcrClass(clean);
  if (parsed.job) return parsed;
  // A short job can pick up a stray fragment from the rest of its HUD row.
  const isolated = clean.match(/^[^a-z\d]*([a-z]+)\s+[^a-z\d]*[a-z\d]{1,2}[^a-z\d]*$/i);
  return isolated ? parseClass(isolated[1]) : parsed;
}

function identityFromLines(text) {
  const lines = text.split(/\n+/).map(line => line.trim()).filter(Boolean);
  const classIndex = lines.findIndex(line => hudClass(line).job);
  if (classIndex < 0) return {};
  const line = lines[classIndex + 1];
  return { ...hudClass(lines[classIndex]), name: characterName(line), namePrefix: line?.match(/^[A-Za-z0-9]{4,}/)?.[0] };
}

async function readHudName(worker, source, box, cancelled, { name: expected, prefix } = {}) {
  if (box.x1 - box.x0 < 8 || box.y1 - box.y0 < 4) return undefined;
  const left = Math.ceil(box.x0), right = Math.floor(box.x1);
  let textRows = 0;
  for (let y = Math.ceil(box.y0); y < Math.floor(box.y1) && textRows < 2; y += 1) {
    let ink = 0;
    for (let x = left; x < right; x += 1) {
      const i = (y * source.width + x) * 4;
      if (Math.min(source.data[i], source.data[i + 1], source.data[i + 2]) >= 150) ink += 1;
    }
    // A long horizontal highlight is the frame, not the bright name glyphs.
    if (ink >= 2 && ink < (right - left) * .45) textRows += 1;
  }
  if (textRows < 2) return undefined;
  const readings = [];
  for (const [mode, options] of [
    ['7', { invert: true, whiteText: true }],
    ['13', { invert: true, whiteText: true, binary: true, threshold: 180 }]
  ]) {
    if (cancelled()) return undefined;
    await worker.setParameters({ tessedit_pageseg_mode: mode, tessedit_char_whitelist: 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789' });
    const { data } = await worker.recognize(panelImage(source, box, options));
    const name = characterName(data.text.trim().replace(/[ \t]+/g, ''));
    if (!name) continue;
    if (name === expected || readings.some(reading => reading.name === name)) return name;
    if (!expected && (data.confidence > 0 || prefix && name.toLowerCase().startsWith(prefix.toLowerCase()))) return name;
    readings.push({ name, confidence: data.confidence });
  }
  // A clear isolated line can recover a character that the two-line read
  // confused. Keep the original reading when the isolated passes disagree.
  if (expected) return readings.length === 1 && readings[0].confidence >= 75 ? readings[0].name : expected;
  return readings[0]?.name;
}

async function readHudIdentity(worker, source, box, cancelled) {
  if (!box || box.x1 <= box.x0 || box.y1 <= box.y0 || cancelled()) return {};
  await worker.setParameters({ tessedit_pageseg_mode: '6', tessedit_char_whitelist: '' });
  const { data } = await worker.recognize(panelImage(source, box, { invert: true }));
  const { namePrefix, ...identity } = identityFromLines(data.text);

  // The name and job move slightly relative to the filled HP bar with UI scale.
  const margin = (box.y1 - box.y0) * .24;
  if ((!identity.name || !identity.specialization) && !cancelled()) {
    const expanded = { x0: Math.max(0, box.x0 - margin * 2), x1: box.x1,
      y0: Math.max(0, box.y0 - margin), y1: Math.min(source.height, box.y1 + margin) };
    const { data: retry } = await worker.recognize(panelImage(source, expanded, { invert: true, whiteText: true, height: 120 }));
    const wider = identityFromLines(retry.text);
    if (wider.job && (!identity.job || wider.job === identity.job)) {
      Object.assign(identity, { job: wider.job, specialization: identity.specialization || wider.specialization,
        name: identity.name || wider.name });
    }
  }
  if ((!identity.job || !identity.specialization) && !cancelled()) {
    await worker.setParameters({ tessedit_pageseg_mode: '7', tessedit_char_whitelist: '' });
    const { data: job } = await worker.recognize(panelImage(source, { ...box, y1: box.split }, { invert: true }));
    const parsed = hudClass(job.text);
    if (parsed.job && (!identity.job || parsed.job === identity.job)) Object.assign(identity, parsed);
  }
  if (!cancelled()) {
    const name = await readHudName(worker, source, {
      ...box, x0: Math.max(0, box.x0 - margin), y0: box.split, y1: Math.min(source.height, box.y1 + margin)
    }, cancelled, { name: identity.name, prefix: namePrefix });
    if (name) identity.name = name;
  }
  return identity;
}

async function readHudIdentityFromLabels(worker, source, cancelled) {
  if (cancelled()) return {};
  const box = { x0: 0, x1: source.width, y0: Math.floor(source.height * .73), y1: source.height };
  const scale = Math.min(2.5, 2600 / box.x1);
  const pixels = resizePixels(source, box, Math.round(box.x1 * scale), Math.round((box.y1 - box.y0) * scale));
  await worker.setParameters({ tessedit_pageseg_mode: '11', tessedit_char_whitelist: '' });
  const { data } = await worker.recognize(pixelCanvas(pixels), {}, { text: true, blocks: true });
  const words = wordsOf(data.blocks).filter(word => word.bbox && word.text);
  const hpLabels = hudResourceLabels(words, 'HP'), mpLabels = hudResourceLabels(words, 'MP');
  const expLabels = hudResourceLabels(words, 'EXP');
  const resourceBox = hudRegionsFromResourceLabels(words, pixels.height)?.identity;
  let partial = await readHudIdentity(worker, pixels, resourceBox, cancelled);
  if (partial.job && partial.name && partial.specialization) return partial;
  // Rebuild the text crop from the printed labels, even when the gauge fills
  // are empty. The aligned pair also keeps unrelated scene text out of the crop.
  for (const exp of expLabels.sort((a, b) => b.y0 - a.y0)) {
    const h = exp.y1 - exp.y0;
    if (h < 5 || exp.y0 < pixels.height * .18 || cancelled()) continue;
    const aligned = (label, slots) => Math.abs(label.y0 - exp.y0) <= h &&
      (exp.x0 - label.x0) / slots >= h * 6 && (exp.x0 - label.x0) / slots <= h * 18;
    const hp = hpLabels.find(label => aligned(label, 2));
    const mp = mpLabels.find(label => aligned(label, 1));
    const gap = hp ? (exp.x0 - hp.x0) / 2 : mp ? exp.x0 - mp.x0 : undefined;
    if (!gap) continue;
    const identity = await readHudIdentity(worker, pixels,
      hudIdentityBox(pixels.height, exp.x0 - 2 * gap, gap, exp.y0 + gap * .14), cancelled);
    if (identity.name && identity.specialization) return identity;
    if (identity.job && !partial.job) partial = identity;
  }
  if (partial.name && partial.job) return partial;
  const resources = [...hpLabels];
  for (const mp of mpLabels) {
    const exp = expLabels.find(label => Math.abs(label.y0 - mp.y0) <= mp.y1 - mp.y0 && label.x0 - mp.x0 >= (mp.y1 - mp.y0) * 6);
    if (exp) resources.push({ ...mp, x0: mp.x0 * 2 - exp.x0 });
  }
  for (const hp of resources.sort((a, b) => b.y0 - a.y0)) {
    const height = hp.y1 - hp.y0;
    if (height < 5 || hp.y0 < pixels.height * .18) continue;
    const left = hp.x0 - height * 17;
    const nearHp = words.filter(({ bbox }) => bbox.x0 >= left && bbox.x1 <= hp.x0 &&
      Math.abs(bbox.y0 - hp.y0) <= height * .8).sort((a, b) => a.bbox.x0 - b.bbox.x0);
    const classWords = nearHp.filter(word => !/^LV[.]?$|^\d{1,3}$/i.test(word.text));
    const identity = hudClass(classWords.map(word => word.text).join(' '));
    if (!identity.job) continue;
    const first = classWords[0].bbox;
    const name = await readHudName(worker, pixels, {
      x0: Math.max(0, first.x0 - height * .45), x1: Math.min(pixels.width, hp.x0 - height * .2),
      y0: first.y1 + height * .12, y1: Math.min(pixels.height, first.y1 + height * 1.9)
    }, cancelled);
    if (name) return { ...identity, name };
    const names = words.filter(({ bbox }) => Math.abs(bbox.x0 - first.x0) <= height * 1.3 &&
      bbox.y0 >= first.y0 + height * .8 && bbox.y0 <= first.y0 + height * 2.7);
    const anchored = names.map(word => characterName(word.text)).find(Boolean);
    if (anchored) return { ...identity, name: anchored };
    if (!partial.job || identity.specialization) partial = identity;
  }
  return partial;
}

function mapNames(text) {
  return [...new Set(text.split('\n')
    .map(line => line.trim()
      .replace(/^[^\p{L}\p{N}]+/u, '')
      // The edge of the minimap icon can appear as a short token such as "P) |".
      .replace(/^(?:[\p{L}\p{N}]{1,3}[)\]}]\s*[|¦]+\s*)+/u, '')
      .replace(/[\s_]+$/u, ''))
    .filter(line => (line.match(/\p{L}/gu) || []).length >= 4 && !/^(?:WORLD|MINI\s*MAP|QUEST HELPER)$/i.test(line)))]
    .slice(0, 3);
}

async function readMapLabel(worker, source, box, cancelled, requireTwoLines = false) {
  if (!box || box.x1 - box.x0 < 16 || box.y1 - box.y0 < 8 || cancelled()) return undefined;
  const shades = [];
  for (let y = Math.ceil(box.y0); y < box.y1; y += 3) {
    for (let x = Math.ceil((box.x0 + box.x1) * .5); x < box.x1; x += 5) {
      const i = (y * source.width + x) * 4;
      shades.push(Math.min(source.data[i], source.data[i + 1], source.data[i + 2]));
    }
  }
  shades.sort((a, b) => a - b);
  const blackPoint = shades[Math.floor(shades.length / 2)] ?? 0;
  await worker.setParameters({ tessedit_pageseg_mode: '6', tessedit_char_whitelist: '' });
  let fallback;
  let numeral;
  const wider = { ...box, x0: Math.max(0, box.x0 - (box.y1 - box.y0) * .18) };
  for (const [bounds, options] of [
    [box, { invert: true, whiteText: true, blackPoint }],
    [wider, { invert: true, whiteText: true }],
    [box, { binary: true, height: 112 }]
  ]) {
    if (cancelled()) return undefined;
    const pixels = panelPixels(source, bounds, options);
    if (options.blackPoint !== undefined) numeral = minimapNumeral(pixels);
    const { data } = await worker.recognize(pixelCanvas(pixels));
    const names = mapNames(data.text);
    // A lower-contrast retry can drop a stroke. Keep the visual evidence
    // from the original band, and still require the full catalog match.
    if (numeral && names.length) {
      names[names.length - 1] = names.at(-1).replace(/\s+[Iil|\[\]]{1,3}$/, ' ' + numeral);
    }
    const canonical = canonicalMapLabel(names);
    if (canonical && (!requireTwoLines || names.length >= 2 || canonical.includes(' · '))) {
      return { map: canonical.slice(0, 100), mapConfirmed: true };
    }
    if (names.length >= 2 && (!fallback || fallback.length === 1)) fallback = names.slice(0, 2);
    else if (!requireTwoLines && names.length === 1) fallback ??= names;
  }
  return fallback && { map: fallback.join(' · ').slice(0, 100), mapConfirmed: false };
}

function minimapTextBand(source, box, unit) {
  // Check that the minimap's location panel is visible below the title.
  let first, last;
  for (let y = Math.ceil(box.y0); y < box.y1; y += 1) {
    let blue = 0, total = 0;
    for (let x = Math.ceil((box.x0 + box.x1) * .5); x < Math.floor(box.x1 - unit); x += 3) {
      const i = (y * source.width + x) * 4;
      const r = source.data[i], g = source.data[i + 1], b = source.data[i + 2];
      if (g > r + 8 && b > r + 15 && g >= 82) blue += 1;
      total += 1;
    }
    if (total && blue >= total * .55) {
      first ??= y;
      last = y + 1;
    }
    if (last !== undefined && y - last > unit * .3) break;
  }
  if (first === undefined || first - box.y0 > unit * .85 || last - first < unit * 1.05) return null;
  // The white title can end at the buttons well before the blue text strip.
  // Follow the strip itself so long location names keep their right edge.
  let right = Math.ceil(box.x1);
  let gap = 0;
  for (let x = right; x < Math.min(source.width, box.x1 + unit * 10); x += 1) {
    let blue = 0, total = 0;
    for (let y = first + 1; y < last - 1; y += 3) {
      const i = (y * source.width + x) * 4;
      const r = source.data[i], g = source.data[i + 1], b = source.data[i + 2];
      if (g > r + 8 && b > r + 15 && g >= 82) blue += 1;
      total += 1;
    }
    if (total && blue >= total * .48) {
      right = x + 1;
      gap = 0;
    } else if (++gap > unit * .55) break;
  }
  return { ...box, x1: right, y0: first, y1: last };
}

const MINIMAP_TITLE = /^M[I1L]N[I1L]\s*[MN][A4][PF]\b/i;

function withoutMinimapIcon(band, panelLeft) {
  // The square icon shares the blue strip with the location. Its right edge
  // is near one strip height from the panel's left border at every UI scale.
  return { ...band, x0: Math.max(band.x0, panelLeft + (band.y1 - band.y0) * .98) };
}

async function readMapNearTitle(worker, source, cancelled, candidate) {
  if (cancelled()) return {};
  const box = candidate
    ? { x0: candidate.title.x0, y0: Math.max(0, candidate.title.y0 - 2), x1: candidate.band.x1, y1: candidate.band.y1 }
    : { x0: 0, y0: 0, x1: source.width * .48, y1: source.height * .25 };
  const width = box.x1 - box.x0, height = box.y1 - box.y0;
  const scale = Math.min(2.5, 1400 / width);
  const pixels = resizePixels(source, box, Math.round(width * scale), Math.round(height * scale));
  await worker.setParameters({ tessedit_pageseg_mode: '11', tessedit_char_whitelist: '' });
  const { data } = await worker.recognize(pixelCanvas(pixels), {}, { text: true, blocks: true });
  const lines = (data.blocks || []).flatMap(block => (block.paragraphs || []).flatMap(paragraph => paragraph.lines || []));
  const title = lines.find(line => line.bbox && MINIMAP_TITLE
    .test((line.words || []).map(word => word.text).join(' ')));
  if (!title || cancelled()) return {};
  const xScale = width / pixels.width, yScale = height / pixels.height;
  const label = { x0: box.x0 + title.bbox.x0 * xScale, x1: box.x0 + title.bbox.x1 * xScale,
    y0: box.y0 + title.bbox.y0 * yScale, y1: box.y0 + title.bbox.y1 * yScale };
  const unit = Math.max(label.y1 - label.y0, (label.x1 - label.x0) / 8);
  const band = minimapTextBand(source, {
    x0: label.x0 + unit * 4.7, x1: Math.min(source.width, label.x0 + unit * 34),
    y0: label.y1 + unit * .75, y1: Math.min(source.height, label.y1 + unit * 7.9)
  }, unit);
  return band ? { ...await readMapLabel(worker, source, withoutMinimapIcon(band, label.x0), cancelled), mapVisible: true } : {};
}

function hasMinimapIcon(source, header, band) {
  const left = header.x0 + 3;
  const right = Math.min(band.x0, left + (band.y1 - band.y0) * .82);
  let dark = 0, light = 0, total = 0;
  for (let y = band.y0 + 2; y < band.y1 - 2; y += 2) {
    for (let x = left; x < right; x += 2) {
      const i = (y * source.width + x) * 4;
      const shade = Math.min(source.data[i], source.data[i + 1], source.data[i + 2]);
      if (shade <= 110) dark += 1;
      if (shade >= 184) light += 1;
      total += 1;
    }
  }
  return total > 0 && dark / total >= .12 && light / total >= .07;
}

export async function readMinimap(worker, source, cancelled, markedBox) {
  if (cancelled()) return {};
  // A catalog match on the visible street and map identifies even a title
  // hidden by the cursor. Never accept arbitrary scene text from this scan.
  for (const band of minimapLocationBands(source)) {
    if (cancelled()) return {};
    const reading = await readMapLabel(worker, source, withoutMinimapIcon(band, band.x0), cancelled, true);
    if (reading?.mapConfirmed) return { ...reading, mapVisible: true };
  }
  const candidates = [];
  for (const header of minimapHeaderRegions(source)) {
    if (cancelled()) return {};
    const width = header.x1 - header.x0, height = header.y1 - header.y0;
    const x0 = header.x0 + Math.max(height * 2.22, width * .14);
    const x1 = header.x1 - height * .35;
    const y0 = header.y1 + height * .14;
    const y1 = Math.min(source.height, header.y1 + Math.max(height * 3.65, width * .21));
    const band = minimapTextBand(source, { x0, x1, y0, y1 }, height);
    if (band) {
      const textBand = withoutMinimapIcon(band, header.x0);
      candidates.push({ title: { ...header, x1: header.x0 + Math.min(width * .6, height * 9) }, band: textBand,
        icon: band.y1 - band.y0 >= width * .11 && hasMinimapIcon(source, header, textBand) });
    }
  }
  candidates.sort((a, b) => Number(b.icon) - Number(a.icon));
  let visualBand, tentative, mapVisible = false;
  for (const { title, band, icon } of candidates.slice(0, 6)) {
    if (cancelled()) return {};
    let matched = false;
    for (const [mode, options] of [['7', {}], ['13', { binary: true }]]) {
      await worker.setParameters({ tessedit_pageseg_mode: mode, tessedit_char_whitelist: '' });
      const { data } = await worker.recognize(panelImage(source, title, options));
      if (MINIMAP_TITLE.test(data.text.trim())) {
        matched = true;
        break;
      }
      if (cancelled()) return {};
    }
    if (matched) {
      mapVisible = true;
      const reading = await readMapLabel(worker, source, band, cancelled);
      if (reading?.mapConfirmed) return { ...reading, mapVisible };
      tentative ??= reading;
    } else if (!visualBand && icon) {
      // The header can be blurred at small sizes. Check the colored panel
      // and its icon before accepting two location lines without the title.
      visualBand = band;
    }
  }
  if (visualBand) {
    mapVisible = true;
    const reading = await readMapLabel(worker, source, visualBand, cancelled, true);
    if (reading?.mapConfirmed) return { ...reading, mapVisible };
    tentative ??= reading;
  }
  if (markedBox) {
    const band = minimapTextBand(source, markedBox, (markedBox.y1 - markedBox.y0) * .3);
    if (band) {
      mapVisible = true;
      const reading = await readMapLabel(worker, source, band, cancelled);
      if (reading?.mapConfirmed) return { ...reading, mapVisible };
      tentative = reading ?? tentative;
    }
  }
  const fallback = await readMapNearTitle(worker, source, cancelled, candidates[0]);
  return { ...(fallback.mapConfirmed ? fallback : tentative ?? fallback), mapVisible: mapVisible || fallback.mapVisible };
}

async function readBadgeLevel(worker, source, expBox, cancelled, search) {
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
    const { data } = await worker.recognize(panelImage(source, bounds, { invert: true, whiteText: true, binary, threshold: 132 }));
    const raw = data.text.replace(/\s+/g, '');
    if (/^[1-9]\d{0,2}$/.test(raw) && raw.length === badges.length && data.confidence >= 40) return Number(raw);
  }
  return undefined;
}

async function readHudCrop(worker, source, box, cancelled,
  { isolated = false, requireLabel = false, requirePair = false, digitsOnly = false, reference = {} } = {}) {
  if (box.x1 - box.x0 < 4 || box.y1 - box.y0 < 4) return {};
  const readings = new Map();
  const percentages = new Map();
  const samples = [];
  let percentageOnly = false;
  for (const [mode, options] of [
    ['7', { invert: true }],
    ['13', { invert: true, whiteText: true, binary: true, threshold: 170 }],
    ['7', { invert: true, whiteText: true }],
    ['7', { invert: true, whiteText: true, height: 54 }]
  ]) {
    if (cancelled()) return {};
    await worker.setParameters({
      tessedit_pageseg_mode: mode,
      tessedit_char_whitelist: digitsOnly ? '0123456789., ' : 'EXP0123456789.,()%[] '
    });
    const { data } = await worker.recognize(panelImage(source, box, options));
    if (reference.recoverHud && !digitsOnly) samples.push(data.text);
    const normal = parseHudExp(data.text);
    const joined = !digitsOnly && normal.exp === undefined && hasHudExperienceReference(reference.level)
      ? parseJoinedHudExp(data.text) : null;
    const { labeled, exp, expPercent } = { ...normal, ...joined };
    if (expPercent !== undefined && (!requireLabel || labeled)) {
      percentages.set(expPercent, (percentages.get(expPercent) ?? 0) + 1);
    }
    if (exp === undefined && (expPercent !== undefined || /[\[(]\s*\d|\d\s*%/.test(data.text))) percentageOnly = true;
    if (exp === undefined || requireLabel && !labeled || digitsOnly && (labeled || expPercent !== undefined)) continue;
    if (!hudExperienceFits(reference.level, exp, reference.expPercent ?? expPercent, reference.fillPercent)) continue;
    if (labeled && expPercent !== undefined) return { exp, expPercent: reference.expPercent ?? expPercent };
    const separated = expPercent !== undefined || /\d\s*[\[(]/.test(data.text);
    if (requirePair && !separated) continue;
    const previous = readings.get(exp) ?? { count: 0, anchored: false, separated: false };
    if (digitsOnly && reference.hasLevelBadge && previous.count && readings.size === 1) {
      return { exp, expPercent: reference.expPercent };
    }
    readings.set(exp, {
      count: previous.count + 1,
      anchored: previous.anchored || labeled || isolated || separated || digitsOnly,
      separated: previous.separated || separated
    });
  }
  const [first, second] = [...percentages].sort((a, b) => b[1] - a[1]);
  const expPercent = reference.expPercent ?? (first && (!second || first[1] > second[1]) ? first[0] : undefined);
  const matches = [...readings].filter(([, reading]) => reading.count >= 2 && reading.anchored &&
    (!percentageOnly || reading.separated))
    .filter(([exp]) => hudExperienceFits(reference.level, exp, expPercent, reference.fillPercent));
  if (matches.length !== 1 && samples.length && reference.expPercent === undefined) {
    const recovered = corroboratedHudAmount(samples, reference.level, reference.fillPercent);
    if (recovered) return recovered;
  }
  return { exp: matches.length === 1 ? matches[0][0] : undefined, expPercent };
}

function hudAmountBox(source, box) {
  // The HUD draws the brackets around the percentage in green. Their position
  // moves with the length of the EXP amount, so use both to locate the split.
  const { data, width } = source;
  const span = box.x1 - box.x0;
  const height = box.y1 - box.y0;
  const brackets = [];
  for (let x = Math.ceil(box.x0 + span * .23); x < box.x1; x += 1) {
    let green = 0;
    for (let y = Math.ceil(box.y0); y < box.y1; y += 1) {
      const i = (y * width + x) * 4;
      if (data[i + 1] > 108 && data[i + 1] > data[i] * 1.16 && data[i + 1] > data[i + 2] * 1.28) green += 1;
    }
    if (green < height * .36) continue;
    const previous = brackets.at(-1);
    if (previous && x - previous.right <= Math.max(1, height * .16)) previous.right = x;
    else brackets.push({ left: x, right: x });
  }
  if (brackets.length !== 2) return null;
  const [opening, closing] = brackets;
  const distance = closing.left - opening.right;
  if (distance < height * 1.3 || distance > height * 4.5) return null;
  return { ...box, x1: opening.left };
}

async function readHudRegion(worker, source, box, cancelled, reference, requireLabel = false) {
  const amountBox = hudAmountBox(source, box);
  const full = await readHudCrop(worker, source, box, cancelled, { requireLabel, requirePair: !!amountBox, reference });
  if (amountBox && reference.hasLevelBadge && (full.expPercent !== undefined || reference.level) && !requireLabel) {
    // At low EXP a small first digit can merge with the P. Isolate the
    // amount between the label and the green bracket and require agreement
    // on two passes, even if the full line looked plausible.
    const height = box.y1 - box.y0;
    const x1 = Math.round(amountBox.x1 - height * .11);
    const span = box.x1 - box.x0;
    let ink = 0, blank = 0, x0;
    for (let x = Math.round(box.x0 + span * .18); x < box.x0 + span * .32; x++) {
      let light = false;
      for (let y = Math.ceil(box.y0); y < box.y1; y++) {
        const i = (y * source.width + x) * 4;
        if (Math.min(source.data[i], source.data[i + 1], source.data[i + 2]) > 120) light = true;
      }
      if (light) {
        ink = blank ? 1 : ink + 1;
        blank = 0;
      } else if (ink >= height * .15 && ++blank >= height * .1) {
        x0 = x;
        break;
      }
    }
    if (x0 !== undefined && x1 - x0 >= height * .4) {
      const digits = await readHudCrop(worker, source, { ...box, x0, x1 }, cancelled, {
        digitsOnly: true, reference: { ...reference, expPercent: full.expPercent }
      });
      if (digits.exp !== undefined) return digits;
    }
  }
  if (full.exp !== undefined || !amountBox) return full;
  // A separate crop keeps the glyphs of the percentage out of the retry.
  return readHudCrop(worker, source, amountBox, cancelled, {
    isolated: !requireLabel, requireLabel,
    reference: { ...reference, expPercent: full.expPercent ?? reference.expPercent }
  });
}

async function readCenteredHud(worker, source, cancelled, markedBox, recoverHud) {
  const bottom = hudGaugeRegions(source);
  // A shared desktop can include the game window with unused space below it.
  const regions = bottom ?? hudGaugeRegions(source, .73);
  const level = regions ? await readBadgeLevel(worker, source, regions.exp, cancelled, regions.level)
    : markedBox ? await readBottomLevel(worker, source, markedBox, cancelled) : undefined;
  const reference = { recoverHud, level, fillPercent: regions?.fillPercent, identity: regions?.identity, hasLevelBadge: regions?.hasLevelBadge };
  const automatic = regions ? await readHudRegion(worker, source, regions.exp, cancelled, reference) : {};
  if (!bottom && !markedBox && automatic.exp === undefined) return {};
  if (level === undefined && automatic.exp === undefined) {
    // A decoration can resemble the resource bars before a HUD value confirms the region.
    delete reference.identity;
    delete reference.fillPercent;
  }
  if (markedBox) {
    const marked = await readHudCrop(worker, source, markedBox, cancelled, {
      isolated: true, reference: { ...reference, expPercent: automatic.expPercent }
    });
    if (marked.exp !== undefined) {
      return { ...reference, ...marked, marked: true };
    }
  }
  return { ...reference, ...automatic };
}

function readBottomLevel(worker, source, expBox, cancelled) {
  return readBadgeLevel(worker, source, expBox, cancelled, {
    x0: source.width * .015, x1: source.width * .37, y0: source.height * .95, y1: source.height
  });
}

async function readBottomExp(worker, source, cancelled, reference) {
  // A centered widescreen HUD can still be visible when a resource bar
  // is empty. Require the EXP label when only the standard position is known.
  if (source.width / source.height < 1.55 || cancelled()) return reference;
  let { level, expPercent } = reference;
  for (const box of [
    { x0: source.width * .522, x1: source.width * .619, y0: source.height * .955, y1: source.height * .977 },
    { x0: source.width * .52, x1: source.width * .65, y0: source.height * .948, y1: source.height * .978 },
    { x0: source.width * .505, x1: source.width * .61, y0: source.height * .963, y1: source.height * .992 }
  ]) {
    if (level === undefined) level = await readBottomLevel(worker, source, box, cancelled);
    const progress = await readHudRegion(worker, source, box, cancelled, { ...reference, level, expPercent }, true);
    if (progress.exp !== undefined) return { ...reference, ...progress, level };
    expPercent ??= progress.expPercent;
  }
  return { ...reference, level, expPercent };
}

async function readHudProgress(worker, source, cancelled, reference, { highContrast = false, wide = false } = {}) {
  const hudBox = { x0: 0, x1: Math.round(source.width * (wide ? 1 : .88)),
    y0: Math.round(source.height * (wide ? .73 : highContrast ? .86 : .89)), y1: source.height };
  const scale = highContrast ? Math.min(3, 3000 / hudBox.x1) : Math.min(2.5, 2500 / hudBox.x1);
  const hud = resizePixels(source, hudBox, Math.round(hudBox.x1 * scale), Math.round((hudBox.y1 - hudBox.y0) * scale));
  const input = highContrast ? { ...hud, data: new Uint8ClampedArray(hud.data) } : hud;
  if (highContrast) for (let i = 0; i < input.data.length; i += 4) {
    const luminance = input.data[i] * .299 + input.data[i + 1] * .587 + input.data[i + 2] * .114;
    const inverted = 255 - ((luminance - 128) * 1.6 + 128);
    input.data[i] = input.data[i + 1] = input.data[i + 2] = inverted;
  }
  await worker.setParameters({ tessedit_pageseg_mode: '11', tessedit_char_whitelist: '' });
  const { data } = await worker.recognize(pixelCanvas(input), {}, { text: true, blocks: true });
  if (cancelled()) return {};
  const rows = layoutText(data.blocks).split('\n');
  const words = wordsOf(data.blocks).filter(word => word.bbox && word.text);
  const panel = hudRegionsFromResourceLabels(words, hud.height);
  const values = {};
  if (!reference.identity && panel) {
    const viewport = { width: hudBox.x1, height: hudBox.y1 - hudBox.y0 };
    const box = originalBox(viewport, hud, panel.identity);
    values.identity = { ...box, y0: hudBox.y0 + box.y0, y1: hudBox.y0 + box.y1,
      split: hudBox.y0 + panel.identity.split * viewport.height / hud.height };
  }
  const anchors = words.filter(word => /^EXP(?:[.:]|\d|$)/i.test(word.text) &&
    word.bbox.x0 > hud.width * .33 && word.bbox.y0 > hud.height * .28);
  const expWord = anchors.sort((a, b) => b.bbox.y1 - a.bbox.y1)[0];
  if (!expWord) return values;
  const expBox = expWord.bbox;
  const height = expBox.y1 - expBox.y0;
  if (height < 4) return values;
  const amounts = words.filter(word => /^[[(]?\d/.test(word.text) && word.bbox.x0 >= expBox.x1 - 2 &&
    word.bbox.x1 < expBox.x0 + height * 16 && Math.abs(word.bbox.y0 - expBox.y0) <= height * .6)
    .sort((a, b) => a.bbox.x0 - b.bbox.x0);
  const badges = levelBadges(hud, expBox);
  const resource = words.filter(word => /^[HM]P(?:\W|\d|$)/i.test(word.text) && word.bbox.x1 < expBox.x0 &&
    Math.abs(word.bbox.y0 - expBox.y0) < height * 1.05).sort((a, b) => b.bbox.x0 - a.bbox.x0)[0];
  const anchorText = [expWord.text, ...amounts.map(word => word.text)].join(' ');
  const initial = parseHudExp(anchorText);
  if (!resource && !badges.length && initial.expPercent === undefined) return values;
  const hudLevel = rows.find(text => /^\s*LV[.:]?\s*\d/i.test(text) && /\bEXP\b/i.test(text));
  const level = reference.level ?? (hudLevel && extractValues(hudLevel).values.level)
    ?? (panel && await readBadgeLevel(worker, hud, expBox, cancelled, panel.level))
    ?? await readBadgeLevel(worker, hud, expBox, cancelled);
  const expPercent = reference.expPercent ?? initial.expPercent;
  Object.assign(values, { level, expPercent });
  if (resource && !reference.identity && !values.identity) {
    const gaugeWidth = (expBox.x0 - resource.bbox.x0) / (/^MP/i.test(resource.text) ? 1 : 2);
    if (gaugeWidth >= height * 6 && gaugeWidth <= height * 18) {
      const xScale = hudBox.x1 / hud.width;
      const yScale = (hudBox.y1 - hudBox.y0) / hud.height;
      const hpX = (expBox.x0 - gaugeWidth * 2) * xScale;
      values.identity = hudIdentityBox(source.height, hpX, gaugeWidth * xScale,
        hudBox.y0 + (expBox.y0 + gaugeWidth * .14) * yScale);
    }
  }
  if (initial.exp !== undefined && hudExperienceFits(level, initial.exp, expPercent, reference.fillPercent)) values.exp = initial.exp;

  if (!cancelled()) {
    const short = amounts.some(word => word.bbox.y1 - word.bbox.y0 < height * .67);
    const bounds = {
      x0: Math.max(0, expBox.x0 - height * .18),
      x1: Math.min(hud.width, amounts.length
        ? Math.max(...amounts.map(word => word.bbox.x1)) + height * .18
        : expBox.x1 + height * 9),
      y0: Math.max(0, expBox.y0 - height * .15),
      y1: Math.min(hud.height, expBox.y1 + height * .16)
    };
    const tight = {
      ...bounds, x0: Math.max(0, expBox.x0 - height * .1),
      y0: Math.max(0, expBox.y0 + height * (short ? .14 : -.08)),
      y1: Math.min(hud.height, expBox.y0 + height * (short ? .75 : 1.05))
    };
    await worker.setParameters({ tessedit_pageseg_mode: '7', tessedit_char_whitelist: 'EXP0123456789.,()%[] ' });
    const { data: exact } = await worker.recognize(panelImage(hud, tight, { invert: true }));
    const refined = parseHudExp(exact.text);
    if (refined.labeled && refined.exp !== undefined && refined.expPercent !== undefined &&
        hudExperienceFits(level, refined.exp, reference.expPercent ?? refined.expPercent, reference.fillPercent)) {
      values.exp = refined.exp;
      values.expPercent = reference.expPercent ?? refined.expPercent;
    }
    const percentWord = amounts.find(word => /^[\[(]|^\d{1,3}(?:[.,]\d{1,2})?%/.test(word.text));
    const amountBox = hudAmountBox(hud, bounds) ?? (percentWord && { ...bounds, x1: percentWord.bbox.x0 });
    if (amountBox && values.exp === undefined && /^EXP[.:]?$/i.test(expWord.text)) {
      const reading = await readHudCrop(worker, hud, { ...amountBox, x0: expBox.x1 }, cancelled, {
        digitsOnly: true, reference: { ...reference, level, expPercent }
      });
      values.exp = reading.exp;
    }
    if (values.exp === undefined) {
      // Without a reliable boundary, require evidence that the OCR saw the
      // amount and percentage separately before trusting digits from this row.
      const reading = await readHudCrop(worker, hud, bounds, cancelled, {
        requireLabel: true, requirePair: true, reference: { ...reference, level }
      });
      values.exp = reading.exp;
      values.expPercent = reading.expPercent ?? values.expPercent;
    }
  }
  return values;
}

export function isWalletVisible(source, box) {
  if (box.x0 < 0 || box.y0 < 0 || box.x1 > source.width || box.y1 > source.height) return false;
  const width = box.x1 - box.x0, height = box.y1 - box.y0;
  let pale = 0, blue = 0, sampled = 0;
  for (let y = Math.ceil(box.y0 + height * .2); y < box.y1 - height * .2; y += 2) {
    for (let step = 1; step <= 4; step += 1) {
      const inside = (y * source.width + Math.floor(box.x0 + width * step * .1)) * 4;
      const right = (y * source.width + Math.min(source.width - 1, Math.floor(box.x1 + height * step * .35))) * 4;
      if (Math.min(source.data[inside], source.data[inside + 1], source.data[inside + 2]) >= 168) pale += 1;
      if (source.data[right + 2] >= source.data[right] + 14 && source.data[right + 2] >= source.data[right + 1] + 5) blue += 1;
      sampled += 1;
    }
  }
  return sampled > 0 && pale / sampled >= .65 && blue / sampled >= .25;
}

async function readFrameBalance(worker, source, getAnalysis, cancelled, { marked, previous, extended, scanLabels, cachedOnly = false, beforeSceneScan }) {
  const candidates = [];
  let inventory = 'missing';
  let balanceSource;
  let startedAt = performance.now();
  const result = (mesos, balanceBox) => ({ mesos, balanceBox, inventory, balanceSource,
    balanceAttempts: candidates.length, balanceMs: Math.round(performance.now() - startedAt) });

  async function tryBox(box, method, trim = true) {
    if (cancelled() || !box) return undefined;
    const tolerance = (box.y1 - box.y0) * .18;
    if (candidates.some(other => ['x0', 'x1', 'y0', 'y1'].every(edge => Math.abs(other[edge] - box[edge]) <= tolerance))) {
      return undefined;
    }
    candidates.push(box);
    inventory = 'unreadable';
    balanceSource = method;
    try {
      const value = await readBalance(worker, source, box, cancelled, true, trim);
      if (value !== '') {
        inventory = 'read';
        return result(Number(value), box);
      }
    } catch {
      // A failed crop leaves the remaining candidates available.
    }
  }

  for (const box of [marked, previous]) {
    if (!box || !isWalletVisible(source, box)) continue;
    const reading = await tryBox(box, box === marked ? 'zona marcada' : 'última casilla', box !== marked);
    if (reading) return reading;
  }
  if (cachedOnly) return result();
  if (!extended && !previous && !candidates.length) {
    inventory = 'deferred';
    return result();
  }
  if (cancelled()) return result();

  // Native candidates give Tesseract the complete pixels and can avoid
  // creating a full secondary image on normal captures.
  async function tryCoin(image) {
    if (cancelled()) return result();
    const boxes = detectPanelRegions(image, true, { smallCoins: true, allBalances: true });
    for (const box of boxes.slice(0, scanLabels ? 4 : 2)) {
      const reading = await tryBox(originalBox(source, image, box), 'moneda y casilla');
      if (reading) return reading;
    }
  }
  const native = await tryCoin(source);
  if (native) return native;
  const analysis = getAnalysis();
  if (analysis !== source) {
    const scaled = await tryCoin(analysis);
    if (scaled) return scaled;
  }
  const primary = source.width >= analysis.width ? source : analysis;
  const footers = inventoryFooterRegions(primary);
  for (const region of (scanLabels ? footers : footers.slice(0, 4))) {
    if (cancelled()) return result();
    try {
      await worker.setParameters({ tessedit_pageseg_mode: '13', tessedit_char_whitelist: 'MESO05' });
      const { data } = await worker.recognize(panelImage(source, originalBox(source, primary, region.labelBox), { invert: true }));
      if (!/^ME[S5][O0][S5]$/i.test(data.text.trim().replace(/\s/g, ''))) continue;
      const reading = await tryBox(originalBox(source, primary, region), 'pie del inventario');
      if (reading) return reading;
    } catch {
      // Try the next footer or fall back to optical landmarks.
    }
  }
  if (scanLabels && !cancelled()) {
    // Let pending fields publish before the expensive full-frame fallback.
    if (beforeSceneScan) {
      const pausedAt = performance.now();
      await beforeSceneScan();
      startedAt += performance.now() - pausedAt;
      if (cancelled()) return result();
    }
    const prepared = prepareImage(source);
    try {
      await worker.setParameters({ tessedit_pageseg_mode: '11', tessedit_char_whitelist: '' });
      const { data } = await worker.recognize(prepared, {}, { text: true, blocks: true });
      for (const region of inventoryLabelRegions(data.blocks, prepared.width, prepared.height)) {
        const reading = await tryBox(originalBox(source, prepared, region), 'título y etiqueta MESOS', false);
        if (reading) return reading;
      }
    } catch {
      // A failed balance scan must leave the HUD and map readings usable.
    } finally {
      prepared.width = prepared.height = 1;
    }
  }
  return result();
}

export async function recognizeSessionFrame(worker, source, cancelled, readDetails = false, searchInventory = true, zones = {}, onPartial,
  { balanceOnly = false, recoverHud = false, scanInventoryLabels = true, readMap = readDetails, previousBalanceBox, lastProgress } = {}) {
  let balance = { inventory: 'pending' };
  const checkCached = lastProgress && previousBalanceBox && !zones.mesos && !balanceOnly;
  if (checkCached) {
    balance = await readFrameBalance(worker, source, null, cancelled, { previous: previousBalanceBox, cachedOnly: true });
    if (balance.mesos !== undefined && !cancelled()) onPartial?.(balance);
    else balance = { inventory: 'pending' };
  }
  let hud = {};
  const needsLevel = () => hud.level === undefined && !canKeepLevel(lastProgress, hud.exp, hud.expPercent);
  try {
    if (!balanceOnly) hud = await readCenteredHud(worker, source, cancelled, zones.exp, recoverHud);
    if (!balanceOnly && readDetails && !hud.identity && !zones.identity && !cancelled()) {
      const wide = await readHudProgress(worker, source, cancelled, hud, { wide: true });
      hud = { ...hud, ...wide, exp: hud.exp ?? wide.exp, level: hud.level ?? wide.level };
    }
    if (!balanceOnly && !cancelled() && hud.exp === undefined) {
      hud = await readBottomExp(worker, source, cancelled, hud);
    }
    if (!balanceOnly && !cancelled() && (needsLevel() || hud.exp === undefined)) {
      const fallback = await readHudProgress(worker, source, cancelled, hud);
      const level = hud.level ?? fallback.level;
      const expPercent = hud.expPercent ?? fallback.expPercent;
      const keepAmount = hud.exp !== undefined && hudExperienceFits(level, hud.exp, expPercent, hud.fillPercent);
      hud = { ...hud, level, expPercent, exp: keepAmount ? hud.exp : fallback.exp,
        identity: hud.identity ?? fallback.identity };
    }
    if (!balanceOnly && !cancelled() && hud.exp === undefined) {
      const fallback = await readHudProgress(worker, source, cancelled, hud, { highContrast: true });
      hud = { ...hud, ...fallback, level: fallback.level ?? hud.level, expPercent: fallback.expPercent ?? hud.expPercent };
    }
  } catch {
    // A failed HUD crop should not discard a readable inventory.
  }
  if (cancelled()) return null;
  const progress = { exp: hud.exp, expPercent: hud.exp !== undefined ? hud.expPercent : undefined, expSource: hud.exp !== undefined ? 'hud' : null, expMarked: hud.marked };
  if (progress.expSource) onPartial?.({ ...balance, ...progress, level: hud.level });
  const lines = [];
  let hudIdentity = {};
  let job = {};
  let map;
  let mapVisible;
  let mapConfirmed;
  let mapAttempted = false;
  async function readLocation() {
    if (!readMap || mapAttempted || cancelled()) return;
    mapAttempted = true;
    try {
      ({ map, mapVisible, mapConfirmed } = await readMinimap(worker, source, cancelled, zones.map));
      if (map) publishPartial();
    } catch {
      // The map is optional.
    }
  }
  function values() {
    const stats = extractValues(lines.join('\n')).values;
    const parsedJob = job.job || hudIdentity.job || undefined;
    return { ...progress, ...balance, name: characterName(stats.name) ?? hudIdentity.name, level: hud.level ?? stats.level,
      job: parsedJob, specialization: job.specialization || (hudIdentity.job === parsedJob ? hudIdentity.specialization : undefined) || undefined,
      map, mapVisible, mapConfirmed };
  }
  function publishPartial() {
    if (!onPartial || cancelled()) return;
    const partial = values();
    if ([partial.exp, partial.level, partial.mesos, partial.name, partial.job, partial.map].some(value => value !== undefined)) {
      onPartial(partial);
    }
  }
  if (readDetails && !cancelled()) {
    try {
      if (zones.identity) {
        const box = zones.identity;
        const marked = await readHudIdentity(worker, source, { ...box, split: (box.y0 + box.y1) / 2 }, cancelled);
        if (marked.job) hudIdentity = marked;
      }
      if ((!hudIdentity.job || !hudIdentity.name || !hudIdentity.specialization) && !cancelled()) {
        const automatic = await readHudIdentity(worker, source, hud.identity, cancelled);
        if (!hudIdentity.job || automatic.job === hudIdentity.job) {
          hudIdentity = { job: automatic.job, name: hudIdentity.name || automatic.name,
            specialization: hudIdentity.specialization || automatic.specialization };
        }
      }
    } catch {
      // The character panel and HUD labels can still supply the identity.
    }
    if (hudIdentity.name || hudIdentity.job) publishPartial();
  }
  if (cancelled()) return null;
  let analysis;
  const getAnalysis = () => {
    if (analysis) return analysis;
    const scale = Math.min(2, 1920 / source.width, 1920 / source.height);
    analysis = scale === 1 ? source : resizePixels(source, { x0: 0, y0: 0, x1: source.width, y1: source.height },
      Math.round(source.width * scale), Math.round(source.height * scale));
    return analysis;
  };
  if (balance.mesos === undefined) {
    balance = await readFrameBalance(worker, source, getAnalysis, cancelled, {
      marked: zones.mesos, previous: checkCached ? undefined : previousBalanceBox, extended: searchInventory || checkCached,
      scanLabels: scanInventoryLabels, beforeSceneScan: readMap ? readLocation : undefined
    });
    if (balance.mesos !== undefined) publishPartial();
  }
  const needStats = !balanceOnly && (needsLevel() || readDetails && (!hudIdentity.name || !hudIdentity.job || !hudIdentity.specialization));
  const regions = needStats && !cancelled() ? detectPanelRegions(getAnalysis(), false, { skipBalance: true }) : [];
  for (const region of regions) {
    if (cancelled()) return null;
    const label = region.label;
    if (label !== 'LEVEL' && !(readDetails && ['NAME', 'JOB'].includes(label))) continue;
    const box = originalBox(source, analysis, region);
    try {
      if (label === 'JOB') {
        await worker.setParameters({ tessedit_pageseg_mode: '6', tessedit_char_whitelist: '' });
        const { data } = await worker.recognize(panelImage(source, box));
        const parts = data.text.trim().split('\n').map(parseOcrClass).filter(part => part.job);
        job = parts.find(part => part.specialization && part.job === parts[0].job) ?? parts[0] ?? {};
        if (job.job && !job.specialization) {
          job = await readSpecialization(worker, source, box, job.job, cancelled, '6') ?? job;
        }
        continue;
      }
      await worker.setParameters({ tessedit_pageseg_mode: '7', tessedit_char_whitelist: label === 'NAME' ? '' : '0123456789.,%() ' });
      const { data } = await worker.recognize(panelImage(source, box));
      lines.push(`${label} ${data.text.trim()}`);
    } catch {
      // Keep the other recognized fields when a single region fails.
    }
  }
  if (readDetails && !cancelled()) {
    const known = values();
    if (!known.name || !known.job || !known.specialization && (known.level === undefined || known.level >= 30)) {
      try {
        const fallback = await readHudIdentityFromLabels(worker, source, cancelled);
        if (fallback.job && (!known.job || fallback.job === known.job)) {
          hudIdentity = { job: fallback.job, specialization: hudIdentity.specialization || fallback.specialization,
            name: hudIdentity.name || fallback.name };
        }
      } catch {
        // Continue with the parts already read.
      }
    }
    publishPartial();
  }
  await readLocation();
  if (cancelled()) return null;
  return values();
}

export async function recognizeCharacterImage(worker, image, progress, cancelled) {
  const source = imagePixels(image);
  const scale = Math.min(2, 1440 / source.width, 1920 / source.height);
  const analysis = resizePixels(source, { x0: 0, y0: 0, x1: source.width, y1: source.height }, Math.round(source.width * scale), Math.round(source.height * scale));
  progress('Detectando ventanas');
  const pixels = analysis;
  const regions = detectPanelRegions(pixels);
  const lines = [];
  for (let index = 0; index < regions.length; index += 1) {
    if (cancelled()) return null;
    const region = regions[index];
    try {
      const numeric = region.kind === 'number' || region.kind === 'single-number';
      progress(`${region.label} (${index + 1}/${regions.length})`);
      await worker.setParameters({
        tessedit_pageseg_mode: region.kind === 'job' ? '6' : '7',
        tessedit_char_whitelist: numeric ? '0123456789.,/+-~%() ' : ''
      });
      let text;
      if (region.label === 'MESOS') {
        text = await readBalance(worker, source, originalBox(source, analysis, region), cancelled, true, true);
      } else if (region.kind === 'job') {
        // The smaller colored specialization line is often omitted by block OCR.
        await worker.setParameters({ tessedit_pageseg_mode: '6', tessedit_char_whitelist: '' });
        const main = await worker.recognize(panelImage(source, originalBox(source, analysis, region)));
        text = main.data.text.trim();
        const known = extractValues(`JOB ${text}`).values;
        if (!known.specialization) {
          for (const fraction of [.55, .45]) {
            const box = originalBox(source, analysis, { ...region, y0: region.y0 + (region.y1 - region.y0) * fraction });
            const specialization = await readSpecialization(worker, source, box, known.job, cancelled);
            if (specialization) {
              text = `${known.job || specialization.job}\nSPECIALIZATION ${specialization.specialization}`;
              break;
            }
          }
        }
      } else if (region.label === 'HP' || region.label === 'MP') {
        const parts = resourceParts(pixels, region);
        const values = [];
        for (const part of parts) {
          const { data } = await worker.recognize(panelImage(analysis, part));
          values.push(data.text.trim());
        }
        text = values.length === 2 && values.every(value => /^\d[\d., ]*$/.test(value)) ? values.join('/') : '';
        if (!text) {
          const { data } = await worker.recognize(panelImage(analysis, region));
          const ratio = data.text.trim().replace(/^[^\d]+/, '');
          if (/^\d[\d., ]*\/\d[\d., ]*$/.test(ratio)) text = ratio;
        }
      } else {
        const regionSource = numeric ? analysis : source;
        const box = numeric ? region : originalBox(source, analysis, region);
        const { data } = await worker.recognize(panelImage(regionSource, box));
        text = numeric ? data.text.trim().replace(/^[^\d.+-]+/, '') : data.text.trim();
      }
      lines.push(`${region.label} ${text}`);
    } catch {
      if (cancelled()) return null;
      // A bad crop must not discard the fields read from the other windows.
    }
  }
  let result = extractValues(lines.join('\n'));
  if (!result.values.specialization && image.naturalWidth && !cancelled()) {
    try {
      progress('Especialización en la barra inferior');
      const hudWidth = Math.round(source.width * .6), hudHeight = Math.round(source.height * .4);
      const hud = pixelCanvas(resizePixels(source, { x0: 0, y0: source.height - hudHeight, x1: hudWidth, y1: source.height }, hudWidth, hudHeight));
      await worker.setParameters({ tessedit_pageseg_mode: '11', tessedit_char_whitelist: '' });
      const reading = await worker.recognize(hud, {}, { text: true, blocks: true });
      const hudClass = extractHudClass(reading.data.blocks, result.values.name, result.values.job);
      if (hudClass) {
        const text = `JOB ${hudClass.job}\nSPECIALIZATION ${hudClass.specialization}`;
        lines.push(text);
        result = mergeReadings(result, extractValues(text));
      }
    } catch {
      if (cancelled()) return null;
    }
  }
  const missingFields = OCR_FIELDS.filter(field => field.key !== 'weaponAttack').some(field => result.values[field.key] === undefined);
  if (missingFields && !cancelled()) {
    try {
      progress('Buscando etiquetas en toda la imagen');
      await worker.setParameters({ tessedit_pageseg_mode: '11', tessedit_char_whitelist: '' });
      const prepared = prepareImage(source);
      const general = await worker.recognize(prepared, {}, { text: true, blocks: true });
      const parsed = extractValues(general.data.text, general.data.blocks);
      if (!result.values.specialization && !parsed.values.specialization) {
        const bottom = prepared.height * .6;
        const hudBlocks = (general.data.blocks || []).filter(block => block.bbox?.y0 >= bottom && block.bbox.x0 <= prepared.width * .6);
        const hudClass = extractHudClass(hudBlocks, result.values.name ?? parsed.values.name, result.values.job ?? parsed.values.job, true);
        if (hudClass) Object.assign(parsed.values, hudClass);
      }
      lines.push(`# Lectura general\n${parsed.text}`);
      result = mergeReadings(result, parsed);
      const generalMesos = parsed.values.mesos;
      if (generalMesos !== undefined) lines.push(`MESOS ${generalMesos}`);
      if (generalMesos === undefined && result.values.mesos === undefined) {
        for (const region of mesosLabelRegions(general.data.blocks, prepared.width, prepared.height)) {
          if (cancelled()) return null;
          const preparedPixels = prepared.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, prepared.width, prepared.height);
          const value = await readBalance(worker, preparedPixels, region, cancelled);
          if (value) {
            const text = `MESOS ${value}`;
            lines.push(text);
            result = mergeReadings(result, extractValues(text));
          }
        }
      }
    } catch {
      if (cancelled()) return null;
    }
  }
  return { ...result, text: lines.join('\n'), blocks: null };
}
