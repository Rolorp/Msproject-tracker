import test from 'node:test';
import assert from 'node:assert/strict';
import { createSession, activeMilliseconds, pauseSession, resumeSession, stopSession, finishSession, recordLiveProgress, freshFinishReading, fillSessionDetails, createMesosCounter, matchesCapture } from '../dist/session.js';
import { estimateNextLevel } from '../dist/experience.js';

const initial = { character: 'Mapler', map: 'Mapa de prueba', level: 30, exp: 200, mesos: 1000 };
const final = { level: 30, exp: 800, mesos: 2500 };
const start = () => createSession(initial, 1000, 'test-session');

test('una letra extra al final solo se tolera con nivel y clase compatibles y sin perfil vinculado', () => {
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

test('el tiempo se recupera desde marcas de tiempo y excluye las pausas', () => {
  const session = JSON.parse(JSON.stringify(start()));
  assert.equal(activeMilliseconds(session, 61_000), 60_000);
  const paused = pauseSession(session, 61_000);
  assert.equal(activeMilliseconds(paused, 121_000), 60_000);
  const resumed = resumeSession(paused, 121_000);
  const stopped = stopSession(resumed, 181_000);
  assert.equal(stopped.activeMs, 120_000);
  assert.equal(activeMilliseconds(stopped, 999_000), 120_000);
  assert.throws(() => stopSession(stopped, 999_000));
});

test('calcula tasas activas y totales con unidades correctas', () => {
  const paused = pauseSession(start(), 1_801_000);
  const result = finishSession(stopSession(paused, 3_601_000), final);
  assert.equal(result.expGained, 600);
  assert.equal(result.netMesos, 1500);
  assert.equal(result.expPerHour, 1200);
  assert.equal(result.mesosPerHour, 3000);
  assert.equal(result.elapsedExpPerHour, 600);
  assert.equal(result.elapsedMesosPerHour, 1500);
  assert.equal(result.activeMs, 1_800_000);
});

test('la lectura en vivo conserva el último saldo y usa el tiempo activo de cada lectura', () => {
  const resumed = resumeSession(pauseSession(start(), 61_000), 121_000);
  const withBalance = recordLiveProgress({}, { level: 30, exp: 200, mesos: 1500 }, resumed, 181_000);
  assert.deepEqual(withBalance.mesos, { value: 1500, capturedAt: 181_000 });
  const withoutInventory = recordLiveProgress(withBalance, { level: 30, exp: 150, expPercent: 5 }, resumed, 241_000);
  assert.equal(withoutInventory.exp.rate, -1000);
  assert.equal(withoutInventory.mesos, withBalance.mesos);
  assert.equal(recordLiveProgress(withoutInventory, { mesos: 0 }, resumed, 241_000).mesos.value, 0);
});

test('confirma un nivel nuevo antes de actualizar la tasa con la tabla local', () => {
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

test('mantiene el nivel y la tasa si desaparece la insignia y confirma cambios en fotogramas distintos', () => {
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

test('estima el siguiente nivel con la EXP absoluta y el ritmo mostrado', () => {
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

test('calcula la EXP en vivo y al guardar varios niveles sin requisitos manuales', () => {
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

test('registra la llegada al nivel 100 y solo pide requisitos fuera de la tabla', () => {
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

test('una lectura de solo porcentaje conserva la EXP absoluta, su hora y su tasa', () => {
  const session = start();
  const first = recordLiveProgress({}, { level: 30, exp: 400 }, session, 61_000);
  const percentOnly = recordLiveProgress(first, { level: 30, expPercent: 35.92, mesos: 12 }, session, 71_000);
  assert.equal(percentOnly.exp, first.exp);
  assert.equal(percentOnly.mesos.value, 12);
});

test('usa todos los requisitos manuales cuando se superan varios niveles', () => {
  const stopped = stopSession(start(), 3_601_000);
  const result = finishSession(stopped, { ...final, level: 32, exp: 100, expRequirements: [1000, 1500] });
  assert.equal(result.expGained, 2400);
  assert.equal(result.expPerHour, 2400);
  assert.throws(() => finishSession(stopped, { ...final, level: 32, expRequirements: [1000] }));
  assert.throws(() => finishSession(stopped, { ...final, level: 31, expRequirements: [100] }));
});

test('ajusta transferencias y consumibles sin descontar de nuevo las compras del saldo', () => {
  const result = finishSession(stopSession(start(), 3_601_000), {
    ...final, deposits: 1000, withdrawals: 200, inventoryCost: 300
  });
  assert.equal(result.netMesos, 400);
  assert.equal(result.mesosPerHour, 400);
});

test('conserva pérdidas reales de EXP y mesos', () => {
  const result = finishSession(stopSession(start(), 3_601_000), { ...final, exp: 100, mesos: 500 });
  assert.equal(result.expGained, -100);
  assert.equal(result.netMesos, -500);
});

test('reutiliza la lectura final completa hasta dos segundos después de capturarla', () => {
  const reading = { values: { ...final, mesos: 0 }, capturedAt: 5000 };
  assert.equal(freshFinishReading(reading, 7000), reading);
  assert.equal(freshFinishReading(reading, 7001), null);
  assert.equal(freshFinishReading(reading, 4999), null);
  assert.equal(freshFinishReading({ ...reading, values: { ...final, mesos: undefined } }, 6000), null);
  assert.equal(freshFinishReading({ ...reading, values: { ...final, level: undefined } }, 6000), null);
});

test('guarda job y especialización registrados aunque el mapa quede vacío', () => {
  const session = createSession({ ...initial, map: '', job: 'Magician', specialization: 'Cleric' }, 1000, 'identity');
  assert.equal(session.job, 'Magician');
  assert.equal(session.specialization, 'Cleric');
  assert.equal(session.map, '');
  assert.throws(() => createSession({ ...initial, job: 'Thief', specialization: 'Cleric' }, 1000, 'invalid'));
});

test('completa datos opcionales durante la sesión y conserva los datos ya registrados', () => {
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

test('rechaza entradas incompletas, duraciones nulas y transiciones repetidas', () => {
  assert.throws(() => createSession({ ...initial, exp: '' }, 0, 'invalid'));
  assert.throws(() => createSession({ ...initial, mesos: -1 }, 0, 'invalid'));
  assert.throws(() => finishSession(stopSession(start(), 1000), final));
  assert.throws(() => finishSession(start(), final));
  assert.throws(() => resumeSession(start(), 2000));
  assert.throws(() => pauseSession(pauseSession(start(), 2000), 3000));
  assert.throws(() => finishSession(stopSession(start(), 5000), { ...final, level: 29 }));
  assert.throws(() => finishSession(stopSession(start(), 5000), { ...final, mesos: 1.2 }));
});

test('el saldo reconcilia avisos tardíos y conserva recogidas posteriores al fotograma', () => {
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
