import { CLASSIC_WORLD_LEVEL_CAP } from './classic-world-exp.js?v=0.11.1';
import { parseOcrClass, validClass } from './jobs.js?v=0.11.1';
import { experienceToNext, fitsLevelPercentage, matchingLevels } from './experience.js?v=0.11.1';

export function hasHudExperienceReference(level) {
  return experienceToNext(level) !== undefined;
}

// A number such as 0.30 loses its trailing zero when parsed. Check the
// original precision and the presence of both numbers on the same HUD line.
export function hudLevelMatches({ level, exp, expPercent, samples }) {
  if (level != null || exp == null || expPercent == null || !samples) return;
  const pairs = samples.filter(s => s.labeled && s.exp != null && s.expPercent != null && s.percentDigits === 2);
  if (!pairs.length) return;
  if (pairs.some(s => s.exp !== exp || s.expPercent !== expPercent)) return [];
  return matchingLevels(exp, expPercent);
}

// A zero pair fits every requirement. Use a confirmed near-full bar to
// narrow the candidates to one level-up, even if the old badge lingers.
// The caller still needs a second frame before accepting that candidate.
export function hudAfterReset(hud, previous) {
  if (!previous || !Number.isSafeInteger(previous.value)) return hud;
  // The badge may still show the old level after two confirmed reset frames.
  const lingering = previous.afterReset && hud.level === previous.level - 1;
  if (!lingering) {
    const required = experienceToNext(previous.level);
    if (!required || previous.value > required || Math.round(previous.value * 10000 / required) < 9000 ||
        (hud.level != null && hud.level !== previous.level)) return hud;
  }

  // A stale badge may already have rejected the new level's numeric pair.
  const target = lingering ? previous.level : previous.level + 1;
  const reading = hud.exp == null ? selectHudExperience(hud.samples ?? [], target) : hud;
  const { exp, expPercent } = reading;
  if (exp == null || expPercent == null || expPercent > 1 ||
      (lingering ? exp < previous.value : exp >= previous.value)) return hud;
  const matches = hudLevelMatches({ exp, expPercent, samples: hud.samples });
  const atCap = target === CLASSIC_WORLD_LEVEL_CAP && exp === 0 && expPercent === 0;
  if (!matches?.length || (!atCap && !matches.includes(target))) return hud;
  return { ...hud, level: undefined, exp, expPercent, resetCandidate: target };
}

// Group only independent OCR passes from the current frame. The HUD prints
// hundredths, so 16.00% provides more evidence than a partial read of 16%.
export function selectHudExperience(samples, level, fillPercent) {
  const required = experienceToNext(level);
  const percentages = samples.filter(s => s.expPercent !== undefined && s.percentDigits <= 2);
  const precise = percentages.filter(s => s.percentDigits === 2);
  const candidates = new Map();
  for (const sample of samples) {
    const { exp, expPercent, percentDigits } = sample;
    if (!Number.isSafeInteger(exp) || exp < 0 || required && exp > required) continue;
    const pair = sample.labeled && expPercent !== undefined && percentDigits === 2;
    let percent = percentDigits <= 2 ? expPercent : undefined;
    if (required && precise.length) {
      const hundredths = Math.round(exp * 10000 / required);
      // A conflicting pair cannot vote for the digits in a different pair.
      if (percentDigits === 2 && percent !== undefined && Math.round(percent * 100) !== hundredths) continue;
      const match = precise.find(s => Math.round(s.expPercent * 100) === hundredths);
      if (!match) continue;
      percent = match.expPercent;
    } else if (required) {
      // Only a weak or missing percentage needs the gauge. No fill estimate
      // is common immediately after leveling up.
      if (fillPercent !== undefined && Math.abs(exp * 100 / required - fillPercent) > 8) continue;
      const match = percentages.find(s => fitsLevelPercentage(level, exp, s.expPercent));
      if (percentages.length && !match) continue;
      percent = match?.expPercent;
    }
    const reading = candidates.get(exp) ?? { exp, count: 0 };
    reading.count++;
    reading.pair ||= pair;
    reading.marked ||= sample.marked;
    if (pair || reading.expPercent === undefined) reading.expPercent = percent;
    candidates.set(exp, reading);
  }

  let choices = [...candidates.values()];
  // Several integers can produce the same rounded percentage. A second
  // observation of one amount can resolve a tie. The gauge never can.
  if (choices.length > 1) choices = choices.filter(reading => reading.count >= 2);
  const [chosen] = choices;
  if (choices.length !== 1 || !chosen.pair && chosen.count < 2) return {};
  return { exp: chosen.exp, expPercent: chosen.expPercent, marked: chosen.marked };
}

// On small shared windows the percent sign can look like a third decimal.
// Require repeated evidence for both numbers in the same HUD crop and a
// unique pairing supported by the level table. Never reconstruct EXP from %.
export function corroboratedHudAmount(samples, level, fillPercent) {
  const required = experienceToNext(level);
  if (!required) return;
  const pairs = [];
  for (const text of samples) {
    const match = text.trim().match(/^\[?\s*EXP[.:]?\s*(\d{1,3}(?:[.,]\d{3})+|\d+)\s*[\[(]\s*(\d{1,2})[.,](\d{2})\d\s*[\])]?$/i);
    if (match) pairs.push({ exp: Number(match[1].replace(/[.,]/g, '')), hundredths: Number(match[2] + match[3]) });
  }
  const candidates = new Map();
  for (const { exp, hundredths } of pairs) {
    if (exp > required || fillPercent !== undefined && Math.abs(exp * 100 / required - fillPercent) > 8) continue;
    const exact = exp * 10000 / required;
    if (Math.floor(exact) !== hundredths && Math.round(exact) !== hundredths) continue;
    if (pairs.filter(pair => pair.exp === exp).length < 2 ||
        pairs.filter(pair => pair.hundredths === hundredths).length < 2) continue;
    candidates.set(exp, hundredths / 100);
  }
  if (candidates.size !== 1) return;
  const [[exp, expPercent]] = candidates;
  return { exp, expPercent };
}

export function mergeReadings(primary, fallback) {
  const values = { ...fallback.values, ...primary.values };
  const warnings = [...new Set([...(primary.warnings || []), ...(fallback.warnings || [])])];
  if (values.specialization && !validClass(values.job, values.specialization)) {
    delete values.specialization;
    warnings.push('Revisa el job y la especialización en la imagen.');
  }
  return { values, warnings };
}

export function confirmedBalance(readings) {
  // Tesseract's confidence is poorly calibrated for the game's pixel font:
  // correct, complete readings can score below 10 after resizing a phone photo.
  if (readings.length < 2 || readings.some(reading => !reading.aligned || !Number.isSafeInteger(reading.value) || reading.value < 0)) return '';
  return readings.every(reading => reading.value === readings[0].value) ? String(readings[0].value) : '';
}

export function rightAlignedBalance(data, width, height, margin = 8) {
  const words = (data.blocks || []).flatMap(block => (block.paragraphs || []).flatMap(paragraph =>
    (paragraph.lines || []).flatMap(line => line.words || []))).filter(word => word.text?.trim());
  if (!words.length || words.some(word => !/^[\d.,]+$/.test(word.text.trim()) || !word.bbox)) return false;
  const left = Math.min(...words.map(word => word.bbox.x0));
  const right = Math.max(...words.map(word => word.bbox.x1));
  const top = Math.min(...words.map(word => word.bbox.y0));
  const bottom = Math.max(...words.map(word => word.bbox.y1));
  return left > margin + 2 && right <= width - margin + 2 && width - margin - right <= height * .65 && bottom - top >= height * .2;
}

// Look only within an OCR line in the bottom-left HUD crop. Never concatenate
// chat lines, names, resource values, or strings from other parts of the image.
export function extractHudClass(blocks, characterName = '', job = '', requireLocation = false) {
  const lines = (blocks || []).flatMap(block => (block.paragraphs || []).flatMap(paragraph => paragraph.lines || []));
  const resourceWords = lines.flatMap(line => line.words || []).filter(word => word.bbox && /^(?:[HM]P|EXP)[.:\[(]?\s*(?:\d|$)/i.test(word.text));
  const nameToken = text => String(text).toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/[IL1]/g, 'I');
  const nameLines = characterName ? lines.filter(line => nameToken((line.words || []).map(word => word.text).join('')) === nameToken(characterName)) : [];
  const candidates = new Map();
  for (const line of lines) {
    const box = line.bbox;
    const aboveName = box && nameLines.some(name => name.bbox && name.bbox.y0 > box.y0 && name.bbox.y0 - box.y1 < (box.y1 - box.y0) * 2 && Math.abs(name.bbox.x0 - box.x0) < (box.y1 - box.y0) * 3);
    const besideResources = box && resourceWords.some(word => {
      const resource = word.bbox;
      const height = box.y1 - box.y0;
      return resource.x0 > box.x0 + height && resource.x0 < box.x1 + height * 16 && Math.abs(resource.y0 - box.y0) <= height * .75;
    });
    const anchored = aboveName || besideResources;
    if ((characterName || requireLocation) && !anchored) continue;
    const evidence = anchored ? (line.words || []) : (line.words || []).filter(word => word.confidence >= 20);
    if (!anchored && !evidence.some(word => word.confidence >= 60)) continue;
    const words = evidence.map(word => word.text);
    for (let start = 0; start < words.length; start += 1) {
      for (let length = 1; length <= 4 && start + length <= words.length; length += 1) {
        const parsed = parseOcrClass(words.slice(start, start + length).join(' '));
        if (parsed.specialization && (!job || parsed.job === job)) candidates.set(parsed.specialization, parsed);
      }
    }
  }
  return candidates.size === 1 ? [...candidates.values()][0] : null;
}
