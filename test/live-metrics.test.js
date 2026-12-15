import test from 'node:test';
import assert from 'node:assert/strict';
import { createMesosCounter, createSession, pauseSession, resumeSession, stopSession } from '../dist/session.js';
import { liveMetrics } from '../dist/live-metrics.js';

const session = createSession({ level: 46, exp: 101_402, mesos: 174_370 }, 1000, 'overlay');
const input = {
  connected: true,
  live: { exp: { level: 46, value: 111_402, rate: 200_000.004, capturedAt: 60_800 } },
  pickedUp: { lastFrameAt: 60_900, lastPickupAt: 59_000 },
  earnings: { value: 12, verified: false }
};

test('both views wait for 60 active seconds, even after a pause', () => {
  const paused = pauseSession(session, 60_999);
  const frozen = liveMetrics(paused, input, 120_999);
  assert.equal(frozen.warmupSeconds, 1);
  assert.equal(frozen.status, 'En pausa');
  assert.equal(frozen.time, '00:00:59');
  assert.equal(frozen.expRate, null);
  assert.equal(frozen.mesosRate, null);
  assert.doesNotMatch(frozen.projection, /Nivel 47/);
  const resumed = resumeSession(paused, 120_999, {}, 'unchanged');
  const ready = liveMetrics(resumed, input, 121_000);
  assert.equal(ready.time, '00:01:00');
  assert.equal(ready.expRate, '200.000');
  assert.equal(ready.mesosRate, '720');
  assert.equal(ready.goal, 'Nivel 47 en ~2 h');
  assert.equal(ready.projection, 'Nivel 47 en ~2 h - EXP necesaria 399.018');
  assert.equal(ready.progress, 111_402 / 510_420);
});

test('one net rate follows notices, then wallet verification, then new notices', () => {
  const earnings = createMesosCounter(session.initialMesos);
  const options = { ...input, earnings };
  earnings.notice(8, 118_000);
  const before = liveMetrics(session, options, 121_000);
  assert.equal(before.verified, false);
  assert.equal(before.mesosRate, '240');
  earnings.beginFrame(119_000);
  earnings.wallet(175_529, 119_000);
  const withWallet = { ...options, live: { ...input.live, mesos: { value: 175_529, capturedAt: 119_000 } } };
  const confirmed = liveMetrics(session, withWallet, 121_000);
  assert.equal(confirmed.verified, true);
  assert.equal(confirmed.mesosAge, 2);
  assert.equal(confirmed.mesosRate, '34.770');
  earnings.closed(119_500);
  assert.equal(liveMetrics(session, withWallet, 121_000).verified, true, 'the last amount still comes from inventory');
  earnings.notice(4, 120_000);
  const after = liveMetrics(session, { ...withWallet, pickedUp: { lastPickupAt: 120_000 } }, 121_000);
  assert.equal(after.verified, false);
  assert.equal(after.mesosAge, 1);
  assert.equal(after.mesosRate, '34.890');
});

test('exposes stale, interrupted and pending reads without inventing a rate or losing confirmed EXP', () => {
  const manual = liveMetrics(session, {}, 61_000);
  assert.equal(manual.status, 'Sin captura');
  assert.equal(manual.mesosRate, null);
  assert.equal(manual.expRate, null);
  assert.equal(manual.progress, session.initialExp / 510_420);
  assert.equal(liveMetrics(session, input, 61_000).status, 'En vivo');
  const stale = liveMetrics(session, input, 81_000);
  assert.equal(stale.status, 'EXP desactualizada');
  assert.equal(stale.expAge, 20);
  assert.equal(stale.expRate, '200.000');
  assert.equal(liveMetrics(session, { ...input, connected: false }, 81_000).status, 'Sin captura');
  const pending = liveMetrics(session, { ...input, live: { ...input.live, pendingLevel: 47 } }, 61_000);
  assert.equal(pending.status, 'Confirmando nivel');
  assert.equal(pending.level, 46);
});

test('handles a zero or negative pace, a level cap and finished sessions', () => {
  for (const rate of [0, -100, null]) {
    const metrics = liveMetrics(session, { live: { exp: { ...input.live.exp, rate } } }, 61_000);
    assert.equal(metrics.goal, 'Calculando ritmo');
    assert.equal(metrics.remaining, 'EXP necesaria 399.018');
  }
  const cap = liveMetrics(session, { live: { exp: { level: 100, value: 0 } } }, 61_000);
  assert.equal(cap.goal, 'Nivel máximo');
  assert.equal(cap.progress, null);
  assert.equal(liveMetrics(stopSession(session, 61_000), input), null);
  assert.equal(liveMetrics(null), null);
});
