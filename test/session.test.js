import test from 'node:test';
import assert from 'node:assert/strict';
import { createSession, activeMilliseconds, pauseSession, resumeSession, stopSession, finishSession, recordLiveProgress, finishLevel, freshFinishReading, fillSessionDetails, createMesosCounter, matchesCapture } from '../dist/session.js';
import { estimateNextLevel } from '../dist/experience.js';

const initial = { character: 'Mapler', map: 'Mapa de prueba', level: 30, exp: 200, mesos: 1000 };
const final = { level: 30, exp: 800, mesos: 2500 };
const start = () => createSession(initial, 1000, 'test-session');

test('only tolerates an extra trailing letter with compatible level and class and no linked profile', () => {
  const identity = { job: 'Magician', specialization: 'Wizard (Fire/Poison)' };
  const session = { ...start(), character: 'MaplePilota', ...identity };
  const reading = { name: 'MaplePilot', level: 30, ...identity };
  assert.ok(matchesCapture(session, reading));
  assert.ok(matchesCapture(session, { ...reading, level: 31 }));
  assert.equal(fillSessionDetails(session, reading), session);
  for (const change of [{ level: 32 }, { level: undefined }, { job: 'Thief' }, { specialization: '' },
    { specialization: 'Cleric' }, { name: 'MaplePilots' }, { name: 'MaplePilo' }]) {
    assert.equal(matchesCapture(session, { ...reading, ...change }), false);
  }
  assert.equal(matchesCapture({ ...session, profileId: 'linked' }, reading), false);
  assert.equal(matchesCapture({ ...session, character: 'Abcde' }, { ...reading, name: 'Abcdef' }), false);
  assert.equal(matchesCapture({ ...session, character: 'MaplePilot' }, { ...reading, name: 'MaplePilot2' }), false);
});

test('recovers elapsed time from timestamps and excludes pauses', () => {
  const session = JSON.parse(JSON.stringify(start()));
  assert.equal(activeMilliseconds(session, 61_000), 60_000);
  const paused = pauseSession(session, 61_000);
  assert.equal(activeMilliseconds(paused, 121_000), 60_000);
  const resumed = resumeSession(paused, 121_000, {}, 'unchanged');
  const stopped = stopSession(resumed, 181_000);
  assert.equal(stopped.activeMs, 120_000);
  assert.equal(activeMilliseconds(stopped, 999_000), 120_000);
  assert.throws(() => stopSession(stopped, 999_000));
});

test('calculates active and total rates with correct units', () => {
  const paused = pauseSession(start(), 1_801_000, final);
  const result = finishSession(stopSession(paused, 3_601_000), final);
  assert.equal(result.expGained, 600);
  assert.equal(result.netMesos, 1500);
  assert.equal(result.expPerHour, 1200);
  assert.equal(result.mesosPerHour, 3000);
  assert.equal(result.elapsedExpPerHour, 600);
  assert.equal(result.elapsedMesosPerHour, 1500);
  assert.equal(result.activeMs, 1_800_000);
});

test('live reading preserves the last balance and uses active time at each read', () => {
  const resumed = resumeSession(pauseSession(start(), 61_000), 121_000, {}, 'unchanged');
  const withBalance = recordLiveProgress({}, { level: 30, exp: 200, mesos: 1500 }, resumed, 181_000);
  assert.deepEqual(withBalance.mesos, { value: 1500, capturedAt: 181_000 });
  const withoutInventory = recordLiveProgress(withBalance, { level: 30, exp: 150, expPercent: 5 }, resumed, 241_000);
  assert.equal(withoutInventory.exp.rate, -1000);
  assert.equal(withoutInventory.mesos, withBalance.mesos);
  assert.equal(recordLiveProgress(withoutInventory, { mesos: 0 }, resumed, 241_000).mesos.value, 0);
});

test('confirms a new level before updating the rate using the local table', () => {
  const session = start();
  const first = recordLiveProgress({}, { level: 30, exp: 400 }, session, 61_000);
  const pending = recordLiveProgress(first, { level: 31, exp: 20 }, session, 71_000);
  assert.equal(pending.exp, first.exp);
  assert.equal(pending.pendingLevel, 31);
  assert.equal(estimateNextLevel(pending.exp.level, pending.exp.value, pending.exp.rate).level, 31);
  const accepted = recordLiveProgress(pending, { level: 31, exp: 23 }, session, 81_000);
  assert.equal(accepted.exp.level, 31);
  assert.equal(accepted.exp.rate, (95_700 - 200 + 23) / (80_000 / 3_600_000));
  assert.equal(estimateNextLevel(accepted.exp.level, accepted.exp.value, accepted.exp.rate).level, 32);
  const staleLevel = recordLiveProgress(accepted, { level: 30, exp: 400 }, session, 85_000);
  assert.equal(staleLevel.exp, accepted.exp);
});

test('preserves level and rate when the badge disappears and confirms changes across distinct frames', () => {
  const session = createSession({ ...initial, level: 48, exp: 154000 }, 1000, 'badge');
  const first = recordLiveProgress({}, { level: 48, exp: 154997 }, session, 61_000);
  const updated = recordLiveProgress(first, { exp: 155000, expPercent: 25.64 }, session, 62_000);
  assert.equal(updated.exp.level, 48);
  assert.equal(updated.exp.value, 155000);
  assert.ok(updated.exp.rate > 0);
  for (const reading of [{ exp: 155000, expPercent: 4 }, { exp: 155 }, {}, { exp: 200000 }]) {
    assert.equal(recordLiveProgress(updated, reading, session, 63_000).exp, updated.exp);
  }
  const pending = recordLiveProgress(updated, { level: 49, exp: 20 }, session, 64_000);
  const gap = recordLiveProgress(pending, { mesos: 4000 }, session, 65_000);
  assert.equal(gap.pendingLevel, 49);
  assert.equal(recordLiveProgress(gap, { level: 49, exp: 35 }, session, 66_000).exp.level, 49);
});

test('estimates the next level using absolute EXP and the displayed rate', () => {
  const estimate = estimateNextLevel(46, 111_402, 200_000);
  assert.deepEqual(estimate, { level: 47, remainingExp: 399_018, minutes: 119.7054 });
  for (const rate of [0, -10, null]) {
    assert.deepEqual(estimateNextLevel(46, 111_402, rate), { ...estimate, minutes: null });
  }
  assert.equal(estimateNextLevel(null, 111_402, 200_000), null);
  assert.equal(estimateNextLevel(46, undefined, 200_000), null);
  assert.equal(estimateNextLevel(46, 510_421, 200_000), null);
  assert.equal(estimateNextLevel(100, 0, 200_000), null);
});

test('calculates live and saved EXP across multiple levels without manual requirements', () => {
  const session = createSession({ ...initial, level: 46, exp: 111_402 }, 1000, 'multi-level');
  const ending = { ...final, level: 48, exp: 10_000 };
  const pending = recordLiveProgress({}, ending, session, 3_596_000);
  const live = recordLiveProgress(pending, ending, session, 3_601_000);
  const result = finishSession(stopSession(session, 3_601_000), ending);
  assert.deepEqual(result.expRequirements, [510_420, 555_680]);
  assert.equal(result.expGained, 964_698);
  assert.equal(result.expPerHour, 964_698);
  assert.equal(live.exp.rate, result.expPerHour);
});

test('records reaching level 100 and only requests requirements outside the table', () => {
  const session = createSession({ ...initial, level: 99, exp: 9_482_161_500 }, 1000, 'level-cap');
  const stopped = stopSession(session, 3_601_000);
  assert.equal(finishSession(stopped, { ...final, level: 100, exp: 0 }).expGained, 48);
  assert.throws(() => finishSession(stopped, { ...final, level: 101 }), /nivel 100 al 101/);
  const result = finishSession(stopped, { ...final, level: 101, 'requirement-100': '2000' });
  assert.deepEqual(result.expRequirements, [9_482_161_548, 2000]);
  assert.equal(result.expGained, 2848);
  const first = recordLiveProgress({}, { level: 101, exp: 800 }, session, 3_596_000);
  assert.equal(recordLiveProgress(first, { level: 101, exp: 825 }, session, 3_601_000).exp.rate, null);
});

test('percentage-only reads preserve absolute EXP, its timestamp, and its rate', () => {
  const session = start();
  const first = recordLiveProgress({}, { level: 30, exp: 400 }, session, 61_000);
  const percentOnly = recordLiveProgress(first, { level: 30, expPercent: 35.92, mesos: 12 }, session, 71_000);
  assert.equal(percentOnly.exp, first.exp);
  assert.equal(percentOnly.mesos.value, 12);
});

test('uses all manual requirements when advancing multiple levels', () => {
  const stopped = stopSession(start(), 3_601_000);
  const result = finishSession(stopped, { ...final, level: 32, exp: 100, expRequirements: [1000, 1500] });
  assert.equal(result.expGained, 2400);
  assert.equal(result.expPerHour, 2400);
  assert.throws(() => finishSession(stopped, { ...final, level: 32, expRequirements: [1000] }));
  assert.throws(() => finishSession(stopped, { ...final, level: 31, expRequirements: [100] }));
});

test('adjusts transfers and consumables while counting balance purchases once', () => {
  const result = finishSession(stopSession(start(), 3_601_000), {
    ...final, deposits: 1000, withdrawals: 200, inventoryCost: 300
  });
  assert.equal(result.netMesos, 400);
  assert.equal(result.mesosPerHour, 400);
});

test('preserves real EXP and mesos losses', () => {
  const result = finishSession(stopSession(start(), 3_601_000), { ...final, exp: 100, mesos: 500 });
  assert.equal(result.expGained, -100);
  assert.equal(result.netMesos, -500);
});

test('reuses a complete final read up to two seconds after capture', () => {
  const reading = { values: { ...final, mesos: 0 }, capturedAt: 5000 };
  assert.equal(freshFinishReading(reading, 7000), reading);
  assert.equal(freshFinishReading(reading, 7001), null);
  assert.equal(freshFinishReading(reading, 4999), null);
  assert.equal(freshFinishReading({ ...reading, values: { ...final, mesos: undefined } }, 6000), null);
  assert.equal(freshFinishReading({ ...reading, values: { ...final, level: undefined } }, 6000), null);
});

test('saves recorded job and specialization with an empty map', () => {
  const session = createSession({ ...initial, map: '', job: 'Magician', specialization: 'Cleric' }, 1000, 'identity');
  assert.equal(session.job, 'Magician');
  assert.equal(session.specialization, 'Cleric');
  assert.equal(session.map, '');
  assert.throws(() => createSession({ ...initial, job: 'Thief', specialization: 'Cleric' }, 1000, 'invalid'));
});

test('fills optional data during a session and preserves recorded values', () => {
  const running = createSession({ ...initial, character: '', map: '' }, 1000, 'capture');
  const details = { name: 'NinaInverse', job: 'Magician', specialization: 'Wizard (Fire/Poison)', map: 'Kerning City Subway' };
  const enriched = fillSessionDetails(running, details);
  assert.equal(enriched.character, details.name);
  assert.equal(enriched.map, details.map);
  assert.equal(enriched.specialization, details.specialization);
  assert.equal(fillSessionDetails(enriched, { ...details, name: 'OtroPersonaje', map: 'Henesys' }), enriched);
  assert.equal(fillSessionDetails(enriched, { ...details, map: 'Henesys' }), enriched);
  assert.equal(enriched.startedAt, running.startedAt);
});

test('rejects incomplete input, zero durations, and repeated transitions', () => {
  assert.throws(() => createSession({ ...initial, exp: '' }, 0, 'invalid'));
  assert.throws(() => createSession({ ...initial, mesos: -1 }, 0, 'invalid'));
  assert.throws(() => finishSession(stopSession(start(), 1000), final));
  assert.throws(() => finishSession(start(), final));
  assert.throws(() => resumeSession(start(), 2000));
  assert.throws(() => pauseSession(pauseSession(start(), 2000), 3000));
  assert.throws(() => finishSession(stopSession(start(), 5000), { ...final, level: 29 }));
  assert.throws(() => finishSession(stopSession(start(), 5000), { ...final, mesos: 1.2 }));
});

test('balance reconciles late notices and preserves pickups after the frame', () => {
  const meter = createMesosCounter(255854);
  meter.notice(54, 100);
  assert.equal(meter.value, 54);
  meter.beginFrame(200);
  meter.notice(78, 201);
  meter.wallet(257013, 200);
  assert.equal(meter.value, 1159);
  meter.notice(90, 195);
  meter.wallet(257013, 200);
  assert.equal(meter.value, 1159);
  meter.beginFrame(250);
  meter.closed(250);
  assert.equal(meter.value, 1237);
  meter.notice(84, 260);
  assert.equal(meter.value, 1321);
  meter.beginFrame(300);
  meter.wallet(255850, 300);
  assert.equal(meter.value, -4);
  meter.beginFrame(400);
  meter.wallet(0, 400);
  assert.equal(meter.value, -255854);
});

test('a missing final badge keeps a confirmed level-up and the live rate', () => {
  const session = createSession({ ...initial, level: 50, exp: 630000 }, 0, 'level-up');
  const first = recordLiveProgress({}, { level: 51, exp: 1200 }, session, 1790000);
  assert.equal(finishLevel(session, first), undefined);
  const confirmed = recordLiveProgress(first, { level: 51, exp: 3000 }, session, 1800000);
  const stopped = stopSession(session, 1800000);
  const reading = { exp: 3000, expPercent: .40, mesos: 1900 };
  assert.equal(finishLevel(stopped, confirmed), 51);
  const level = finishLevel(stopped, confirmed, reading);
  assert.equal(level, 51);
  const saved = finishSession(stopped, { ...reading, level });
  assert.equal(saved.expGained, 82716);
  assert.equal(saved.expPerHour, confirmed.exp.rate);
  assert.equal(finishLevel(stopped, confirmed, { ...reading, level: 50 }), undefined);
});

test('finishing with ambiguous reset EXP requires a level and keeps real confirmed losses possible', () => {
  const session = createSession({ ...initial, level: 50, exp: 630000 }, 0, 'missing');
  const live = recordLiveProgress({}, { level: 50, exp: 640000 }, session, 90000);
  assert.equal(finishLevel(session, live, { exp: 3000, expPercent: .40 }), undefined);
  assert.equal(finishLevel(session, live, { exp: 641000, expPercent: 50 }), undefined);
  assert.equal(finishLevel(session, live, { exp: 640000 }), 50);
  assert.equal(finishLevel(session, live, { exp: 610000, level: 50 }), 50);
  assert.equal(finishLevel(session, live, { exp: 3000, level: 51 }), 51);
  const paused = pauseSession(session, 120000, { level: 51, exp: 4000, mesos: 2400 });
  assert.equal(finishLevel(stopSession(paused, 121000)), 51);
});
