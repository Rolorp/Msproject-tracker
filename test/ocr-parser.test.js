import test from 'node:test';
import assert from 'node:assert/strict';
import { corroboratedHudAmount } from '../dist/ocr-evidence.js';
import { extractValues, parseHudExp, parseJoinedHudExp } from '../dist/ocr-parser.js';

test('parses the HUD EXP line with or without a label or percentage', () => {
  assert.deepEqual(parseHudExp('EXP. 82,689 [16.20%]'), { labeled: true, exp: 82689, expPercent: 16.2, percentDigits: 2 });
  assert.deepEqual(parseHudExp('82.689 16,20%'), { labeled: false, exp: 82689, expPercent: 16.2, percentDigits: 2 });
  assert.deepEqual(parseHudExp('EXP 82,689'), { labeled: true, exp: 82689, expPercent: undefined });
  assert.deepEqual(parseHudExp('EXP. 85.921 [16.8'), { labeled: true, exp: 85921, expPercent: undefined });
  assert.deepEqual(parseHudExp('EXP [0.04%]'), { labeled: true, exp: undefined, expPercent: .04, percentDigits: 2 });
  assert.deepEqual(parseHudExp('HP 4/5'), { labeled: false, exp: undefined, expPercent: undefined });
  assert.deepEqual(parseJoinedHudExp('EXP. 85.921116.83%'), { exp: 85921, expPercent: 16.83 });
  assert.equal(parseJoinedHudExp('EXP. 85921116.83%'), null);
  assert.equal(parseJoinedHudExp('EXP. 16.83%'), null);
  assert.equal(parseHudExp('EXP 0 [0.00%]').percentDigits, 2);
  assert.equal(parseHudExp('EXP 0 [0%]').percentDigits, 0);
  assert.equal(parseHudExp('EXP 12,300 [1.0%]').percentDigits, 1);
  assert.equal(parseHudExp('EXP 85,921116.83%', { allowJoined: true }).percentDigits, 2);
});

test('reads integers and thousands separators with multiple labels per line', () => {
  const { values } = extractValues('LEVEL 32 EXP 12,345 (23.45%)\nMESOS 1.234.567\nAccuracy 1 234');
  assert.deepEqual(values, { level: 32, exp: 12345, expPercent: 23.45, mesos: 1234567, accuracy: 1234 });
});

test('uses current EXP and extracts maximum HP and MP from fractions', () => {
  const { values } = extractValues('EXP 1,200 / 5,000 (24%)\nHP 900 / 1,200\nMP 10 / 150\nMAX HP 1200');
  assert.deepEqual(values, { exp: 1200, expPercent: 24, currentHp: 900, maxHp: 1200, currentMp: 10, maxMp: 150 });
  assert.deepEqual(extractValues('HP 900\nMP 10').values, { currentHp: 900, currentMp: 10 });
});

test('reads attribute totals with or without a breakdown', () => {
  const { values, warnings } = extractValues('STR 120 (100+20)\nDEX 44 (40 + 4)\nBASE INT 10\nLUK 60');
  assert.deepEqual(values, { strTotal: 120, dexTotal: 44, lukTotal: 60 });
  assert.equal(warnings.length, 0);
  assert.deepEqual(extractValues('STR 120 (90+20)').values, { strTotal: 120 });
  assert.deepEqual(extractValues('STR 4\nDEX 4\nINT 222 (204+18)\nLUK 40 (33+7)').values,
    { strTotal: 4, dexTotal: 4, intTotal: 222, lukTotal: 40 });
  assert.deepEqual(extractValues('STR 120 (100+\nDEX 44 (+4)').values, { strTotal: 120, dexTotal: 44 });
});

test('stores the percentage separately from EXP and rejects ambiguous values', () => {
  const text = 'EXP 24.5%\nMESOS 12O00\nWeapon Attack 10~20\nMagic Attack 12.34\nLEVEL 0\nAccuracy 999999999999999999';
  assert.deepEqual(extractValues(text).values, { expPercent: 24.5 });
});

test('removes conflicting values and permits identical repeats', () => {
  const result = extractValues('LEVEL 32\nLEVEL 33\nLEVEL 32\nMESOS 500\nMESOS 500');
  assert.deepEqual(result.values, { mesos: 500 });
  assert.equal(result.warnings.length, 1);
});

test('associates mesos with the balance on the same line', () => {
  assert.deepEqual(extractValues('99,958 MESOS\n2\nLEVEL 45').values, { mesos: 99958, level: 45 });
  assert.deepEqual(extractValues('MESOS\n2').values, {});
  assert.deepEqual(extractValues('MESOS 2').values, { mesos: 2 });
  assert.deepEqual(extractValues('99,958 MESOS 2').values, {});
  assert.deepEqual(extractValues('MESOS 99)').values, {});
});

test('identifies compact labels and explicit attacks without matching similar words', () => {
  assert.deepEqual(extractValues('Lv.32\nW.ATK 42\nM.ATK 75\nAvoidability 23\nLEVELING 100\nATTACK 10~20').values, {
    level: 32, weaponAttack: 42, magicAttack: 75, avoidability: 23, attackMin: 10, attackMax: 20
  });
});

test('a damaged percent sign can resolve a repeated amount only with unique evidence at a known level', () => {
  const shifted720 = ['EXP. 85,921 [10.839', 'EXP. 83,921 [16.839', 'EXP. 83,921 [10.839', 'EXP. 85,921 [16.839'];
  const shifted1080 = ['EXP. 85,921 [16.53%', 'EXP. 85,921 [16.837', 'EXP. 85,921 [16.53%', '[ EXP. 85,921 [16.839'];
  const expected = { exp: 85921, expPercent: 16.83 };
  for (const samples of [shifted720, shifted1080]) {
    assert.deepEqual(corroboratedHudAmount(samples, 46, 17), expected);
    assert.equal(corroboratedHudAmount(samples, undefined), undefined);
    assert.equal(corroboratedHudAmount(samples, 46, 45), undefined);
    assert.equal(corroboratedHudAmount(samples.slice(1, 3), 46), undefined);
    assert.equal(corroboratedHudAmount(samples.map(text => text.replace('EXP', 'MP')), 46), undefined);
  }
  const ambiguous = ['EXP. 85,921 [16.839', 'EXP. 85,922 [16.839'];
  assert.equal(corroboratedHudAmount([...ambiguous, ...ambiguous], 46), undefined);
});
