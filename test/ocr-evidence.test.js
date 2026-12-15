import test from 'node:test';
import assert from 'node:assert/strict';
import { selectHudExperience } from '../dist/ocr-evidence.js';
import { parseHudExp } from '../dist/ocr-parser.js';

function select(lines, fillPercent, level = 49) {
  return selectHudExperience(lines.map(text => parseHudExp(text, { allowJoined: true })), level, fillPercent);
}

test('precise HUD pairs win independently of the gauge, including trailing zeros and joined text', () => {
  assert.equal(select(['EXP 327,600 [50.00%]'], 11).exp, 327600);
  assert.equal(select(['EXP 327,600150.00%'], 11).exp, 327600);
  assert.equal(select(['EXP 327,600 [50.01%]'], 50).exp, undefined);
  assert.equal(select(['EXP 327,600 [50%]', 'EXP 327,600 [50%]'], 11).exp, undefined);
  assert.equal(select(['EXP 327,600 [50.0%]', 'EXP 327,600 [50.0%]'], 11).exp, undefined);
  assert.equal(select(['EXP 327,600 [50%]'], 50).exp, undefined);
});

test('missing or damaged percentages need repeated digits and respect the fallback tolerance', () => {
  const damaged = ['EXP 327,600 [50.0', '327,600'];
  assert.equal(select(damaged, 42).exp, 327600);
  assert.equal(select(damaged, 41.9).exp, undefined);
  assert.equal(select(damaged).exp, 327600);
  assert.equal(select(damaged.slice(0, 1)).exp, undefined);
  assert.equal(select(['EXP 327,600 [50.001%]', '327,600'], 50).expPercent, undefined);
  assert.equal(select(['EXP 327,600 [50%]', '327,600'], 50).exp, 327600);
});

test('a gauge cannot rescue a contradiction, ambiguous rounding, or missing digits', () => {
  const pair = 'EXP 327,600 [50.00%]';
  const near = 'EXP 327,601 [50.00%]';
  assert.equal(select([pair, near], 50).exp, undefined);
  assert.equal(select([pair, near, '327,601'], 10).exp, 327601);
  assert.equal(select([pair, near, '327,600', '327,601'], 50).exp, undefined);
  assert.equal(select(['EXP 27,600 [50.00%]', '27,600', '27,600'], 4).exp, undefined);
  assert.equal(select(['EXP [50.00%]', 'EXP [50.00%]'], 50).exp, undefined);
  assert.equal(select(['EXP 655,201 [100.00%]', '655,201'], 100).exp, undefined);
  assert.equal(select(['EXP 327,60 [50.00%]'], 50).exp, undefined);
});

test('zero, short amounts and a missing level never require a visible fill', () => {
  for (const [exp, percent] of [[0, '0.00'], [165, '0.03'], [4500, '0.69']]) {
    assert.equal(select([`EXP ${exp} [${percent}%]`]).exp, exp);
  }
  for (const level of [undefined, 100, 101]) {
    const samples = [parseHudExp('EXP 82,689 [16.20%]')];
    assert.equal(selectHudExperience(samples, level, 80).exp, 82689);
    assert.equal(selectHudExperience([parseHudExp('EXP [16.20%]')], level, 80).exp, undefined);
  }
});
