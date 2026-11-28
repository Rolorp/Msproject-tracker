import { EXP_TO_NEXT } from './classic-world-exp.js?v=0.8.7';

export function experienceToNext(level) {
  return Number.isSafeInteger(level) && level >= 1 ? EXP_TO_NEXT[level] : undefined;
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
