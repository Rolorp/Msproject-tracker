import { EXP_TO_NEXT } from './classic-world-exp.js?v=0.11.2';

export function experienceToNext(level) {
  return Number.isSafeInteger(level) && level >= 1 ? EXP_TO_NEXT[level] : undefined;
}

export function fitsLevelPercentage(level, exp, percent) {
  const required = experienceToNext(level);
  if (!required || !Number.isSafeInteger(exp) || exp < 0 || exp > required || !Number.isFinite(percent)) return false;
  return Math.abs(exp * 100 / required - percent) <= (Number.isInteger(percent) ? 1 : .06);
}

// Compare the displayed hundredths directly. The tolerance for continuing
// a known level is too broad to select a new one from the whole table.
export function matchingLevels(exp, percent) {
  if (!Number.isSafeInteger(exp) || exp < 0 || !Number.isFinite(percent) || percent < 0 || percent > 100) return [];
  const hundredths = Math.round(percent * 100);
  if (percent !== hundredths / 100) return [];
  const matches = [];
  for (const [level, required] of Object.entries(EXP_TO_NEXT)) {
    if (exp < required && Math.round(exp * 10000 / required) === hundredths) matches.push(Number(level));
  }
  return matches;
}

export function canKeepLevel(previous, exp, percent, matches) {
  if (!previous || !Number.isSafeInteger(exp) || exp < previous.value) return false;
  if (matches) return matches.includes(previous.level);
  if (percent === undefined) return exp === previous.value;
  return fitsLevelPercentage(previous.level, exp, percent);
}

export function estimateNextLevel(level, exp, expPerHour) {
  const required = experienceToNext(level);
  if (required === undefined || !Number.isSafeInteger(exp) || exp < 0 || exp > required) return null;
  const remainingExp = required - exp;
  return {
    level: level + 1,
    remainingExp,
    minutes: Number.isFinite(expPerHour) && expPerHour > 0 ? remainingExp / expPerHour * 60 : null
  };
}

export function knownExperienceBetween(initialLevel, finalLevel) {
  if (initialLevel === finalLevel) return 0;
  if (finalLevel < initialLevel || !experienceToNext(initialLevel) || !experienceToNext(finalLevel - 1)) return undefined;
  let total = 0;
  for (let level = initialLevel; level < finalLevel; level += 1) {
    const required = experienceToNext(level);
    if (required === undefined) return undefined;
    total += required;
  }
  return total;
}
