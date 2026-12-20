import test from 'node:test';
import assert from 'node:assert/strict';
import { matchingLevels } from '../dist/experience.js';
import { hudLevelMatches } from '../dist/ocr-evidence.js';
import { parseHudExp } from '../dist/ocr-parser.js';
import { createSession, finishLevel, finishSession, recordLiveProgress, stopSession, tableLevelReading } from '../dist/session.js';

function hud(text, ...other) {
  const sample = parseHudExp(text);
  const reading = { exp: sample.exp, expPercent: sample.expPercent, expSource: 'hud' };
  return { ...reading, levelMatches: hudLevelMatches({ ...reading, samples: [sample, ...other] }) };
}

const start = () => createSession({ level: 50, exp: 630000, mesos: 100 }, 0, 'test');
const initial = hud('EXP. 630,000 [88.77%]');
const next = hud('EXP. 3,000 [0.40%]');
const ambiguous = hud('EXP. 500 [0.07%]');
const frame = { scope: 'test/running', frameNumber: 1, at: 1000, knownLevel: 50 };
const later = { ...frame, frameNumber: 2, at: 2000 };

test('only exact HUD hundredths and in-range EXP select candidates', () => {
  assert.deepEqual(initial.levelMatches, [50]);
  assert.deepEqual(next.levelMatches, [51]);
  assert.deepEqual(ambiguous.levelMatches, [50, 51]);
  assert.equal(matchingLevels(0, 0).length, 99);
  for (const [exp, percent] of [[-1, 0], [1.5, 0], [630000, 88.771], [630000, 88.78], [630000, NaN], [709716, 100]]) {
    assert.deepEqual(matchingLevels(exp, percent), []);
  }
});

test('missing labels, split samples, incomplete percentages and conflicts cannot establish a level', () => {
  for (const text of ['3,000 [0.40%]', 'EXP. 3,000 [0.4%]', 'EXP. 3,000', 'EXP. [0.40%]']) {
    assert.equal(hud(text).levelMatches, undefined);
  }
  assert.equal(hudLevelMatches({ ...next, samples: [parseHudExp('EXP. 3,000'), parseHudExp('EXP. [0.40%]')] }), undefined);
  assert.deepEqual(hud('EXP. 3,000 [0.40%]', parseHudExp('EXP. 3,001 [0.40%]')).levelMatches, []);
  assert.equal(hudLevelMatches({ ...next, level: 51, samples: [parseHudExp('EXP. 3,000 [0.40%]')] }), undefined);
});

test('table confirmation requires distinct recent frames, same scope, character and candidate', () => {
  const { evidence, level } = tableLevelReading(null, { ...next, name: 'Tester' }, frame);
  assert.equal(level, undefined);
  for (const change of [{ frameNumber: 1 }, { at: 1000 }, { at: 16001 }, { scope: 'test/finishing' }]) {
    assert.equal(tableLevelReading(evidence, next, { ...later, ...change }).level, undefined);
  }
  for (const reading of [initial, ambiguous, { ...next, name: 'Another' }, { ...next, level: 50 },
    { ...next, expSource: 'stats' }, { ...next, levelMatches: [] }]) {
    assert.equal(tableLevelReading(evidence, reading, later).level, undefined);
  }
  assert.equal(tableLevelReading(evidence, next, later).level, 51);
  for (const knownLevel of [49, 52]) {
    assert.deepEqual(tableLevelReading(evidence, next, { ...later, knownLevel }), {});
  }
});

test('a second unique frame can confirm a level-up with rising EXP in time for finish', () => {
  const session = start();
  const first = hud('EXP. 2,990 [0.40%]');
  const { evidence } = tableLevelReading(null, first, frame);
  assert.equal(recordLiveProgress({}, first, session, 1000).exp, undefined);
  assert.equal(finishLevel(session, {}, first), undefined);
  const { level } = tableLevelReading(evidence, next, later);
  const live = recordLiveProgress({}, { ...next, level, levelSource: 'table' }, session, 1800000);
  assert.equal(live.exp.level, 51);
  assert.equal(live.exp.rate, 165432);
  const finalLevel = finishLevel(session, live, next);
  const saved = finishSession(stopSession(session, 1800000), { level: finalLevel, exp: next.exp, mesos: 100 });
  assert.equal(saved.expGained, 82716);
  assert.equal(saved.expPerHour, live.exp.rate);
});

test('ambiguity can continue a compatible level but cannot explain a reset or override a badge', () => {
  const session = start();
  const live = { level: 50, exp: { level: 50, value: 480 } };
  assert.equal(finishLevel(session, live, ambiguous), 50);
  assert.equal(recordLiveProgress(live, ambiguous, session, 5000).exp.value, 500);
  assert.equal(finishLevel(session, {}, ambiguous), undefined);
  assert.equal(finishLevel(session, live, { ...ambiguous, levelMatches: [] }), undefined);
  assert.equal(finishLevel(session, live, { ...ambiguous, level: 51 }), 51);
  assert.equal(recordLiveProgress({}, ambiguous, session, 5000).exp, undefined);
});
