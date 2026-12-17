import test from 'node:test';
import assert from 'node:assert/strict';
import { createMesosCounter, returnToPause, createSession, pauseSession, resumeSession, stopSession, finishSession, recordLiveProgress, recordScreenProgress } from '../dist/session.js';

import { boundaryKey, cancelResume, canSkip, openPause, pausePrompt, requestResume, setBoundary } from '../dist/pauses.js';
import { liveMetrics } from '../dist/live-metrics.js';
import { restoreState } from '../dist/state.js';

const minute = 60_000;
const start = () => createSession({ level: 48, exp: 590000, mesos: 100000 }, 0, 'test');
const before = { level: 48, exp: 600000, mesos: 110000 };
const after = { level: 49, exp: 5584, mesos: 80000 };
const end = { level: 49, exp: 12584, mesos: 86000 };
const pause = () => pauseSession(start(), 10 * minute, before);

test('a purchase and a level-up on break change actual progress but leave farming rates intact', () => {
  const running = resumeSession(pause(), 15 * minute, after);
  const completed = finishSession(stopSession(running, 25 * minute), end);
  assert.equal(completed.netMesos, 16000);
  assert.equal(completed.expGained, 17000);
  assert.equal(completed.mesosPerHour, 48000);
  assert.equal(completed.expPerHour, 51000);
  assert.equal(completed.elapsedMesosPerHour, 38400);
  assert.equal(completed.elapsedExpPerHour, 40800);
  assert.equal(completed.pauseTotals.exp, 10000);
  assert.equal(completed.pauseTotals.mesos, -30000);
  assert.equal(completed.pauseTotals.ms, 5 * minute);
  assert.equal(recordLiveProgress({ level: 49 }, after, running, running.resumedAt).exp.rate, 60000);
});

test('finishing during a break closes it once without adding active time', () => {
  const completed = finishSession(stopSession(pause(), 15 * minute), after);
  assert.equal(completed.expGained, 10000);
  assert.equal(completed.netMesos, 10000);
  assert.equal(completed.pauses.length, 1);
  assert.equal(completed.activeMs, 10 * minute);
});

const restore = current => restoreState(JSON.stringify({version: 1, revision: 1, history: [], current})).current;

test('opening prompts are immediate and the timer stays frozen through a restored resume request', () => {
  const opening = pauseSession(start(), 30000);
  assert.match(pausePrompt(opening).text, /Abre el inventario ahora/);
  const wallet = setBoundary(opening, { mesos: 0 }, 31000, 'screen');
  assert.equal(pausePrompt(wallet).text, '✓ Saldo validado · Nivel y EXP pendientes');
  const confirmed = setBoundary(wallet, before, 32000, 'screen');
  assert.equal(openPause(confirmed).before.mesos, 0);
  assert.equal(pausePrompt(confirmed).text, '✓ Datos validados');
  const pending = restore(requestResume(confirmed, 100000));
  assert.equal(liveMetrics(pending, {}, 200000).time, '00:00:30');
  assert.match(pausePrompt(pending).text, /para reanudar/);
  assert.equal(setBoundary(pending, after, 99999, 'screen'), pending);
  const cancel = cancelResume(pending);
  assert.notEqual(boundaryKey(pending), boundaryKey(requestResume(cancel, 100001)));
  assert.equal(cancel.pauses.length, 1);
  assert.equal(pausePrompt(cancel).text, '✓ Datos validados');
});

test('same balance shortcut is explicit and blocked by conflicting data', () => {
  const confirmed = pause();
  const pending = requestResume(confirmed, 11 * minute);
  assert.throws(() => resumeSession(pending, 12 * minute));
  const different = setBoundary(pending, { mesos: 90000 }, 11 * minute + 1, 'screen');
  assert.equal(canSkip(openPause(different)), false);
  assert.throws(() => resumeSession(cancelResume(different), 12 * minute, {}, 'unchanged'));
  const running = resumeSession(confirmed, 11 * minute, {}, 'unchanged');
  const result = finishSession(stopSession(running, 12 * minute), end);
  assert.equal(result.pauseTotals.exp, 0);
  assert.equal(result.pauseTotals.mesos, 0);
  assert.equal(result.netMesos, -14000);
});

test('a delayed first wallet validates without another click and preserves earlier EXP', () => {
  const opening = pauseSession(start(), 10 * minute);
  const partial = setBoundary(opening, { level: 48, exp: 600000 }, 10 * minute + 300, 'screen');
  const late = setBoundary(partial, after, 10 * minute + 9500, 'screen');
  assert.equal(openPause(late).before.mesos, 80000);
  assert.equal(openPause(late).before.exp, 600000);
  assert.equal(openPause(late).before.evidence.exp.at, 600300);
  assert.equal(pausePrompt(late).text, '✓ Datos validados');
  assert.equal(setBoundary(late, before, 11 * minute, 'screen'), late);
  const corrected = setBoundary(late, before, 11 * minute, 'manual');
  assert.equal(setBoundary(corrected, after, 12 * minute, 'screen'), corrected);
  assert.equal(openPause(corrected).before.evidence.mesos.source, 'manual');
  assert.equal(openPause(corrected).before.evidence.exp.source, 'screen');
  assert.equal(openPause(corrected).before.evidence.exp.at, 600300);
});

test('readings from before pause cannot replace an opening value or seed a missing one', () => {
  const opening = pauseSession(start(), 10 * minute);
  assert.equal(setBoundary(opening, before, 10 * minute - 1, 'screen'), opening);
  const wallet = setBoundary(opening, { mesos: 0 }, 11 * minute, 'screen');
  assert.equal(pausePrompt(wallet).text, '✓ Saldo validado · Nivel y EXP pendientes');
  const ready = setBoundary(wallet, before, 12 * minute, 'screen');
  assert.equal(openPause(ready).before.mesos, 0);
  assert.equal(pausePrompt(ready).text, '✓ Datos validados');
});

test('a restored draft with an outstanding confirmation preserves the original review', () => {
  const opening = pauseSession(start(), 10 * minute);
  const late = openPause(pause()).before;
  const previous = restore({ ...opening, pauses: [{ ...openPause(opening), late }] });
  assert.equal(canSkip(openPause(previous)), false);
  assert.equal(pausePrompt(previous).valid, false);
  const confirmed = setBoundary(previous, late, 12 * minute, 'confirmed');
  assert.equal(pausePrompt(confirmed).text, '✓ Datos validados');
});

test('explanations and injected corrections cannot replace measured break totals', () => {
  const stopped = stopSession(resumeSession(pause(), 15 * minute, after), 25 * minute);
  const saved = finishSession(stopped, { ...end, 'pause-1-exp': 0, 'pause-1-mesos': 1234,
    pauseNotes: { 1: [{ reason: 'potions', mesos: -10000 }] } });
  assert.deepEqual(saved.pauses[0].overrides, {});
  assert.deepEqual(saved.pauses[0].change, { exp: 10000, mesos: -30000 });
  assert.equal(saved.pauses[0].remaining.mesos, -20000);
  assert.equal(saved.netMesos, 16000);
});

test('missing wallet leaves only the wallet unresolved and accepts a signed adjustment at finish', () => {
  const incomplete = pauseSession(start(), 10 * minute, { level: 48, exp: 600000 });
  const running = resumeSession(incomplete, 15 * minute, after, 'partial');
  assert.equal(liveMetrics(running).mesosRate, null);
  const stopped = stopSession(running, 25 * minute);
  const partial = finishSession(stopped, end);
  assert.equal(partial.mesosPerHour, null);
  assert.equal(partial.netMesos, null);
  assert.equal(partial.expGained, 17000);
  assert.equal(finishSession(stopped, { ...end, 'pause-1-mesos': -30000 }).netMesos, 16000);
  assert.throws(() => finishSession(stopped, { ...end, 'pause-1-exp': '1.2' }));
});

test('an EXP loss in a second break and an active expense are accounted for once', () => {
  const second = pauseSession(resumeSession(pause(), 15 * minute, after), 20 * minute,
    { level: 49, exp: 7000, mesos: 82000 });
  const active = resumeSession(second, 21 * minute, { level: 49, exp: 5000, mesos: 85000 });
  const completed = finishSession(stopSession(restore(active), 25 * minute),
    { ...end, deposits: 500, withdrawals: 50, inventoryCost: 25 });
  assert.deepEqual(completed.pauseTotals, { exp: 8000, mesos: -27000, ms: 6 * minute });
  assert.equal(completed.expGained, 19000);
  assert.equal(completed.netMesos, 12525);
  assert.equal(completed.netMesos + completed.pauseTotals.mesos + 475, completed.rawMesos);
  assert.equal(completed.expGained + completed.pauseTotals.exp, completed.rawExp);
});

test('returning from review preserves the original boundary or uses the stop reading', () => {
  const paused = returnToPause(stopSession(pause(), 12 * minute), after);
  assert.equal(openPause(paused).before.exp, before.exp);
  assert.equal(paused.pauses.length, 1);
  const stop = returnToPause(stopSession(start(), 10 * minute), before);
  assert.equal(openPause(stop).before.mesos, before.mesos);
  assert.equal(finishSession(stopSession(stop, 15 * minute), after).netMesos, 10000);
});

test('the displayed level and goal reflect actual progress while rates exclude the break', () => {
  const session = resumeSession(pause(), 15 * minute, after);
  const live = recordLiveProgress({ level: 49 }, after, session, session.resumedAt);
  const earnings = createMesosCounter(session.initialMesos);
  earnings.beginFrame(session.resumedAt);
  earnings.wallet(after.mesos, session.resumedAt);
  const view = liveMetrics(session, {live, earnings}, session.resumedAt);
  assert.equal(view.expRate, '60.000');
  assert.equal(view.mesosRate, '60.000');
  assert.equal(view.gained, '10.000');
  assert.equal(view.verified, true);
  assert.equal(view.level, 49);
  assert.match(view.goal, /Nivel 50/);
  earnings.closed(session.resumedAt + 1);
  earnings.notice(4, session.resumedAt + 2);
  assert.equal(liveMetrics(session, { live, earnings }, session.resumedAt + 3).gained, '10.004');
});

test('old active sessions with missing pause data remain unresolved instead of guessing', () => {
  const old = { ...start(), activeMs: 2000, resumedAt: 3500 };
  delete old.pauses;
  const restored = restore(old);
  assert.equal(restored.pauses[0].duration, 1500);
  const saved = finishSession(stopSession(restored, 5000), before);
  assert.equal(saved.expPerHour, null);
  assert.equal(saved.mesosPerHour, null);
  assert.equal(saved.pauseTotals.ms, 1500);
});

test('one quest can explain both amounts without crediting the reward twice', () => {
  const reward = { level: 49, exp: 3584, mesos: 115000 };
  const active = resumeSession(pause(), 15 * minute, reward);
  const stopped = stopSession(active, 25 * minute);
  const baseline = finishSession(stopped, end);
  const quest = { reason: 'quest', exp: 8000, mesos: 5000 };
  const detailed = finishSession(stopped, { ...end, pauseNotes: { 1: [quest] } });
  assert.equal(detailed.expPerHour, baseline.expPerHour);
  assert.equal(detailed.mesosPerHour, baseline.mesosPerHour);
  assert.deepEqual(detailed.pauses[0].remaining, { exp: 0, mesos: 0 });
  assert.deepEqual(detailed.pauses[0].notes, [quest]);
  assert.throws(() => finishSession(stopped, { ...end, pauseNotes: { 1: [{reason: 'quest', exp: 0.1}] } }));
});

test('an unchanged break cannot shorten the live one-minute warm-up', () => {
  const paused = pauseSession(start(), 30000, before);
  const resumed = resumeSession(paused, 300000, {}, 'unchanged');
  const live = recordLiveProgress({}, before, resumed, 330000);
  const context = { live, earnings: { value: 10000, verified: true } };
  const warming = liveMetrics(resumed, context, 329999);
  assert.equal(warming.warmupSeconds, 1);
  assert.equal(warming.expRate, null);
  assert.equal(warming.mesosRate, null);
  const ready = liveMetrics(resumed, context, 330000);
  assert.equal(ready.expRate, '600.000');
  assert.equal(ready.mesosRate, '600.000');
});

test('one low frame after two breaks cannot reverse the live rate or change saved earnings', () => {
  const point = (mesos, exp = 1000) => ({ level: 49, mesos, exp });
  const session = createSession(point(100000), 0, 'sample');
  const first = resumeSession(pauseSession(session, 100000, point(100500)), 222000, point(100286, 1233));
  const resumed = resumeSession(pauseSession(first, 322000, point(101000, 1233)), 367000, point(91000, 1233));
  const earnings = createMesosCounter(session.initialMesos);
  let live = recordLiveProgress({}, point(91000, 1233), resumed, resumed.resumedAt);
  earnings.beginFrame(resumed.resumedAt);
  earnings.wallet(91000, resumed.resumedAt);
  function frame(at, value, videoTime) {
    earnings.beginFrame(at);
    live = recordScreenProgress(live, value, resumed, at, videoTime);
    if (live.mesos.capturedAt === at) earnings.wallet(live.mesos.value, at);
    return liveMetrics(resumed, { live, earnings, connected: true }, at);
  }
  const suspect = frame(387000, point(81000, 1500), 10);
  assert.equal(suspect.gained, '1214');
  assert.equal(suspect.mesosRate, '19.865');
  assert.equal(live.exp.value, 1500);
  assert.equal(live.mesos.capturedAt, 367000);
  assert.equal(frame(387001, point(81000, 1500), 10).gained, '1214');
  assert.equal(frame(390000, point(91000, 1500), 13).gained, '1214');
  assert.equal(live.pendingWallet, undefined);
  const last = point(91317, 3520);
  assert.equal(frame(605000, last, 228).gained, '1531');
  const result = finishSession(stopSession(resumed, 605000), last);
  assert.deepEqual(result.pauseTotals, { ms: 167000, exp: 233, mesos: -10214 });
  assert.equal(result.netMesos, 1531);
  assert.equal(result.expGained, 2287);
});

test('a real decrease back to the starting balance needs distinct recent live frames', () => {
  const session = { ...start(), initialMesos: 0 };
  const read = (previous, at, videoTime, mesos = 0) =>
    recordScreenProgress(previous, { mesos }, session, at, videoTime);
  const low = read({ mesos: { value: 100000, capturedAt: 900 } }, 1000, 1);
  assert.equal(low.mesos.value, 100000);
  assert.equal(read(low, 1000, 2).mesos, low.mesos);
  assert.equal(read(low, 1100, 1).mesos, low.mesos);
  assert.equal(read(low, 1100, 2, 1).mesos, low.mesos);
  assert.equal(read(low, 20000, 20).mesos, low.mesos);
  assert.equal(read({ ...low, pendingWallet: { ...low.pendingWallet, resumedAt: -1 } }, 1200, 2).mesos, low.mesos);
  assert.deepEqual(read(low, 1200, 2).mesos, { value: 0, capturedAt: 1200 });
  assert.equal(read(low, 1200, 2, 100001).mesos.value, 100001);
});

test('a single low opening wallet cannot turn the full balance into break income', () => {
  const opening = pauseSession(start(), 10 * minute);
  const known = recordLiveProgress({}, before, opening, 9 * minute);
  const low = recordScreenProgress(known, { ...before, mesos: 0 }, opening, 600010, 1);
  assert.equal(low.mesos, known.mesos);
  assert.equal(low.exp.capturedAt, 600010);
  const good = recordScreenProgress(low, before, opening, 601010, 2);
  assert.equal(good.pendingWallet, undefined);
  const captured = setBoundary(opening, { ...before, mesos: good.mesos.value }, 601010, 'screen');
  const returning = requestResume(captured, 12 * minute);
  const high = recordScreenProgress(good, { mesos: 210000 }, returning, 720010, 3);
  assert.equal(high.mesos, good.mesos);
  assert.equal(recordScreenProgress(high, { mesos: 210000 }, returning, 720110, 3).mesos, good.mesos);
  const restored = recordScreenProgress(high, before, returning, 721010, 4);
  const running = resumeSession(returning, 722000, { ...before, mesos: restored.mesos.value });
  const result = finishSession(stopSession(running, 15 * minute), { ...before, mesos: before.mesos + 4 });
  assert.equal(result.pauseTotals.mesos, 0);
  assert.equal(result.netMesos, 10004);
});

test('confirmed break changes in either direction and a zero wallet remain valid', () => {
  const returning = requestResume(pause(), 12 * minute);
  const known = recordLiveProgress({}, before, returning, 10 * minute);
  for (const mesos of [0, 80000, 115000]) {
    const first = recordScreenProgress(known, { mesos }, returning, 720010, 3);
    assert.equal(first.mesos, known.mesos);
    const second = recordScreenProgress(first, { mesos }, returning, 720610, 4);
    assert.equal(second.mesos.value, mesos);
    assert.equal(second.pendingWallet, undefined);
    const running = resumeSession(returning, 721000, { ...before, mesos: second.mesos.value });
    const result = finishSession(stopSession(running, 15 * minute), { ...before, mesos: mesos + 4 });
    assert.equal(result.pauseTotals.mesos, mesos - before.mesos);
    assert.equal(result.netMesos, 10004);
  }
});

test('repeating a stray digit cannot create a negative net at pause entry', () => {
  const opening = pauseSession(start(), 10 * minute);
  let live = {};
  for (const [i, mesos] of [8, 8, 8].entries()) {
    live = recordScreenProgress(live, { ...before, mesos }, opening, 600010 + i * 700, i);
    assert.equal(live.pendingWallet.review, true);
    assert.equal(live.mesos, undefined);
  }
  assert.equal(openPause(setBoundary(opening, { mesos: 8 }, 602000, 'manual')).before.mesos, 8);
  const retry = recordScreenProgress(live, before, opening, 603000, 4);
  const accepted = recordScreenProgress(retry, before, opening, 604000, 5);
  assert.equal(accepted.mesos.value, before.mesos);
  assert.equal(accepted.pendingWallet, undefined);
});

test('bad live scans in either direction leave pickup estimates intact until inventory recovery', () => {
  const session = start();
  let live = recordLiveProgress({}, before, session, 100000);
  const earnings = createMesosCounter(session.initialMesos);
  earnings.beginFrame(100000);
  earnings.wallet(before.mesos, 100000);
  earnings.closed(100001);
  earnings.notice(76, 100002);
  let at = 100002;
  function scan(values) {
    at += 650;
    earnings.beginFrame(at);
    live = recordScreenProgress(live, values, session, at, at, session.initialMesos + earnings.value);
    if (live.mesos.capturedAt === at) earnings.wallet(live.mesos.value, at);
    else earnings.closed(at);
    return liveMetrics(session, { live, earnings }, at);
  }
  for (const mesos of [8, 8, 101000, 101000, 1110076, 1110076]) {
    const view = scan({ ...before, mesos, exp: 600100 });
    assert.equal(view.wallet, 110076);
    assert.equal(view.verified, false);
    assert.equal(live.exp.value, 600100);
    assert.equal(live.pendingWallet.review, true);
  }
  assert.equal(scan({ inventory: 'missing' }).walletVerified, false);
  earnings.notice(4, at + 1);
  assert.equal(scan({ inventory: 'unreadable' }).wallet, 110080);
  const checked = scan({ mesos: 110085 });
  assert.equal(checked.gained, '10.085');
  assert.equal(checked.verified, true);
});

test('a late purchase and level-up cannot replace a frozen opening estimate after reload', () => {
  const first = pauseSession(start(), 10 * minute, {}, 'screen', before);
  const late = setBoundary(restore(first), after, 10 * minute + 11000, 'screen');
  assert.equal(openPause(late).before.mesos, before.mesos);
  assert.equal(openPause(late).before.exp, before.exp);
  assert.match(pausePrompt(late).text, /Inicio de pausa estimado/);
  assert.equal(pausePrompt(late).valid, false);
  const running = resumeSession(requestResume(late, 14 * minute), 15 * minute, after);
  const live = recordLiveProgress({ level: 49 }, after, running, running.resumedAt);
  const earnings = createMesosCounter(running.initialMesos);
  earnings.beginFrame(running.resumedAt);
  earnings.wallet(after.mesos, running.resumedAt);
  const view = liveMetrics(running, { live, earnings }, running.resumedAt);
  assert.equal(view.walletVerified, true);
  assert.equal(view.verified, false);
  assert.equal(view.estimatedBreak, true);
  assert.equal(view.estimatedExp, true);
  assert.equal(view.mesosRate, '60.000');
  earnings.closed(running.resumedAt + 1);
  earnings.notice(4, running.resumedAt + 2);
  assert.equal(liveMetrics(running, { live, earnings }, running.resumedAt + 3).gained, '10.004');
  const result = finishSession(stopSession(running, 25 * minute), end);
  assert.equal(result.netMesos, 16000);
  assert.equal(result.expGained, 17000);
  assert.equal(result.pauseTotals.mesos, -30000);
  assert.equal(result.pauseTotals.exp, 10000);
});

test('an immediate unchanged resume, manual confirmation and stop use the right opening evidence', () => {
  const first = pauseSession(start(), 10 * minute, { level: 48, exp: 600001 }, 'screen', before);
  const running = resumeSession(first, 10 * minute + 500, {}, 'unchanged');
  assert.equal(running.pauses[0].before.exp, 600001);
  assert.equal(running.pauses[0].after.mesos, before.mesos);
  assert.equal(liveMetrics(running).estimatedBreak, false);
  const stopped = finishSession(stopSession(first, 10 * minute + 750), after);
  assert.equal(stopped.netMesos, 10000);
  assert.equal(stopped.expGained, 10001);
  const late = setBoundary(first, after, 11 * minute, 'screen');
  const corrected = setBoundary(late, { mesos: before.mesos }, 12 * minute);
  assert.equal(openPause(corrected).before.evidence.mesos.source, 'manual');
  assert.equal(pausePrompt(corrected).valid, true);
});
