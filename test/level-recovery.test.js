import test from 'node:test';
import assert from 'node:assert/strict';
import { matchingLevels } from '../dist/experience.js';
import { hudAfterReset, hudLevelMatches } from '../dist/ocr-evidence.js';
import { parseHudExp } from '../dist/ocr-parser.js';
import { confirmedProgress, createSession, finishLevel, finishSession, recordLiveProgress, stopSession, tableLevelReading } from '../dist/session.js';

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

const high = { level: 50, value: 638744 }; // 90.00% of 709,716
const zero = parseHudExp('EXP. 0 [0.00%]');

function resetFrame(previous, sample, badge) {
  return hudAfterReset({ ...sample, level: badge, samples: [sample], expSource: 'hud' }, previous);
}

test('a 90% to 0% reset proposes one level even if the old badge is still visible', () => {
  for (const badge of [undefined, 50]) {
    const reading = resetFrame(high, zero, badge);
    assert.equal(reading.level, undefined);
    assert.equal(reading.resetCandidate, 51);
    assert.equal(reading.exp, 0);
  }
  const visible = resetFrame(high, zero, 51);
  assert.equal(visible.level, 51);
  assert.equal(visible.resetCandidate, undefined);
  const stale = hudAfterReset({ level: 50, samples: [parseHudExp('EXP. 3,000 [0.40%]')] }, high);
  assert.equal(stale.exp, 3000);
  assert.equal(stale.resetCandidate, 51);
});

test('accept the reset once, including a small gain during confirmation and an old badge at stop', () => {
  const session = createSession({ level: 50, exp: 630000, mesos: 100 }, 0, 'reset');
  const before = recordLiveProgress({}, { level: 50, exp: high.value }, session, 900000);
  const low = parseHudExp('EXP. 500 [0.07%]');
  for (const sample of [zero, low]) {
    const first = resetFrame(confirmedProgress(session, before), zero, 50);
    const pending = { ...first, levelMatches: [first.resetCandidate] };
    const { evidence } = tableLevelReading(null, pending, frame);
    assert.equal(recordLiveProgress(before, pending, session, 901000).exp, before.exp);
    assert.equal(finishLevel(session, before, pending), undefined);
    const second = resetFrame(confirmedProgress(session, before), sample);
    const { level } = tableLevelReading(evidence, { ...second, levelMatches: [second.resetCandidate] }, later);
    assert.equal(level, 51);
    const live = recordLiveProgress(before, { ...second, level, levelSource: 'table' }, session, 1800000);
    const stale = resetFrame(live.exp, sample, 50);
    assert.equal(stale.resetCandidate, 51);
    const repeat = recordLiveProgress(live, stale, session, 1800000);
    assert.equal(repeat.exp.level, 51);
    assert.equal(resetFrame(repeat.exp, sample).resetCandidate, undefined);
    const stopped = stopSession(session, 1800000);
    const finalLevel = finishLevel(stopped, repeat, stale);
    assert.equal(finalLevel, 51);
    const saved = finishSession(stopped, { level: finalLevel, exp: sample.exp, mesos: 100 });
    assert.equal(saved.expGained, 79716 + sample.exp);
    assert.equal(saved.expPerHour, live.exp.rate);
  }
});

test('reset needs a confirmed baseline and exact compatible numbers, including at the cap', () => {
  for (const baseline of [undefined, { ...high, value: 638704 }, { ...high, value: 709717 }, { level: 100, value: 0 }]) {
    assert.equal(resetFrame(baseline, zero).resetCandidate, undefined);
  }
  for (const text of ['EXP [0.00%]', 'EXP 0', 'EXP 0 [0.1%]', 'EXP 710 [0.10%]', 'EXP 7,561 [1.01%]']) {
    assert.equal(resetFrame(high, parseHudExp(text)).resetCandidate, undefined);
  }
  assert.equal(hudAfterReset({ ...zero, samples: [zero, parseHudExp('EXP. 500 [0.07%]')] }, high).resetCandidate, undefined);
  assert.equal(resetFrame(high, parseHudExp('EXP 7,486 [1.00%]')).resetCandidate, 51);
  assert.equal(resetFrame({ level: 99, value: 9000000000 }, zero).resetCandidate, 100);
  assert.equal(resetFrame({ level: 99, value: 9000000000 }, parseHudExp('EXP 500 [0.07%]')).resetCandidate, undefined);
});

test('a confirmed return from a pause supersedes the initial percentage on reload', () => {
  const session = createSession({ level: 50, exp: high.value, mesos: 100 }, 0, 'pause');
  assert.equal(resetFrame(confirmedProgress(session), zero).resetCandidate, 51);
  session.pauses = [{ before: { level: 50, exp: high.value }, after: { level: 51, exp: 500 } }];
  assert.equal(resetFrame(confirmedProgress(session), zero).resetCandidate, undefined);
});
