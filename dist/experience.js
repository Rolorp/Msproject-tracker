// Classic World, client of 17 Nov 2026. EXP required at the current level.
// Checked against https://msxp.pages.dev/exp-table (levels 1–99).
const EXP_TO_NEXT = [0, 15, 34, 57, 92, 135];
for (let level = 6; level <= 50; level += 1) {
  const base = Math.floor(level * level / 3);
  EXP_TO_NEXT.push(base * (base + 19));
}
for (let level = 51; level <= 89; level += 1) {
  EXP_TO_NEXT.push(Math.floor(EXP_TO_NEXT[level - 1] * 10548 / 10000));
}
for (let level = 90; level <= 99; level += 1) {
  EXP_TO_NEXT.push(Math.floor(EXP_TO_NEXT[level - 1] * 21 / 10));
}

export function experienceToNext(level) {
  return Number.isSafeInteger(level) && level >= 1 ? EXP_TO_NEXT[level] : undefined;
}

export function knownExperienceBetween(initialLevel, finalLevel) {
  if (initialLevel === finalLevel) return 0;
  if (finalLevel < initialLevel || !experienceToNext(initialLevel) || !experienceToNext(finalLevel - 1)) return undefined;
  return EXP_TO_NEXT.slice(initialLevel, finalLevel).reduce((sum, value) => sum + value, 0);
}
