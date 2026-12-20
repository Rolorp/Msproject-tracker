import { startPause, closePause, openPause, resuming, resolveOpening, pauseTotals, summarizePauses } from './pauses.js?v=0.11.3';
import { profileClass, validClass } from './jobs.js?v=0.11.3';
import { experienceToNext, knownExperienceBetween, canKeepLevel } from './experience.js?v=0.11.3';

export const MAX_LEVELS_PER_SESSION = 200;

export function integer(value, label, minimum = 0) {
  if (String(value).trim() === '') throw new Error(`Completa ${label}.`);
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < minimum) {
    throw new Error(`${label} debe ser un número entero igual o mayor que ${minimum}.`);
  }
  return number;
}

export function createSession(data, now, id, profile = null) {
  const level = integer(data.level, 'el nivel inicial', 1);
  const character = String(data.character || '').trim();
  if (profile && (profile.level !== level || profile.name !== character)) {
    throw new Error('Actualiza el nombre y nivel del perfil antes de iniciar la sesión.');
  }
  const initialExp = integer(data.exp, 'la EXP inicial');
  const initialMesos = integer(data.mesos, 'los mesos iniciales');
  const { job, specialization } = profile ? profileClass(profile) : {
    job: String(data.job || ''), specialization: String(data.specialization || '')
  };
  if ((job || specialization) && !validClass(job, specialization)) {
    throw new Error('Selecciona un job y una especialización compatible.');
  }
  const characterSnapshot = profile ? JSON.parse(JSON.stringify(profile)) : null;
  if (characterSnapshot) {
    characterSnapshot.progress = {
      ...profile.progress,
      exp: initialExp,
      mesos: initialMesos,
      expPercent: profile.progress?.exp === initialExp ? profile.progress.expPercent : null
    };
  }
  return {
    id,
    character,
    job,
    specialization,
    map: String(data.map || '').trim(),
    initialLevel: level,
    initialExp,
    initialMesos,
    startedAt: now,
    resumedAt: now,
    activeMs: 0,
    pauses: [],
    status: 'running',
    profileId: profile?.id ?? null,
    characterSnapshot
  };
}

export function sameCharacterName(first, second) {
  const normalize = value => value.toLowerCase().replace(/[il1]/g, 'i');
  return normalize(first) === normalize(second);
}

// Only relax screen OCR for progress, never for saved profiles or renaming.
export function matchesCapture(session, reading) {
  const { character, initialLevel, job, specialization } = session;
  const { name, level } = reading;
  if (!character || !name || sameCharacterName(character, name)) return true;
  if (session.profileId || !job || !specialization || job !== reading.job ||
      specialization !== reading.specialization || !Number.isInteger(level) ||
      level < initialLevel || level > initialLevel + 1) return false;
  const [shorter, longer] = character.length < name.length ? [character, name] : [name, character];
  return shorter.length >= 6 && longer.length === shorter.length + 1 &&
    /[a-z]$/i.test(longer) && sameCharacterName(shorter, longer.slice(0, -1));
}

export function fillSessionDetails(session, { name, job, specialization, map }) {
  if (session.character && name && !sameCharacterName(session.character, name)) return session;
  const savedClass = session.characterSnapshot ? profileClass(session.characterSnapshot) : {};
  const character = session.character || name || '';
  const initialMap = session.map || map || '';
  const resolvedJob = session.job || savedClass.job || (validClass(job) ? job : '');
  const resolvedSpecialization = session.specialization || savedClass.specialization ||
    (job === resolvedJob && validClass(job, specialization) ? specialization || '' : '');
  if (character === (session.character || '') && initialMap === (session.map || '') &&
      resolvedJob === (session.job || '') && resolvedSpecialization === (session.specialization || '')) return session;
  return { ...session, character, map: initialMap, job: resolvedJob, specialization: resolvedSpecialization };
}

export function activeMilliseconds(session, now) {
  const runningMs = session.status === 'running' ? Math.max(0, now - session.resumedAt) : 0;
  return session.activeMs + runningMs;
}

// Called once per complete video frame. A candidate belongs to one source,
// character and session phase. Only a second frame can confirm it.
export function tableLevelReading(previous, reading, { scope, at, frameNumber, knownLevel }) {
  const { level, levelMatches, name } = reading;
  if (level != null || reading.expSource !== 'hud' || levelMatches?.length !== 1 ||
      !Number.isFinite(frameNumber)) return {};
  const [candidate] = levelMatches;
  // Do not infer a regression or skip multiple levels on OCR evidence alone.
  if (knownLevel != null && (candidate < knownLevel || candidate > knownLevel + 1)) return {};
  const evidence = { scope, at, frameNumber, name, candidate };
  const corroborated = previous?.candidate === candidate && previous.scope === scope &&
    at > previous.at && at - previous.at <= 15000 && frameNumber > previous.frameNumber &&
    (!name || !previous.name || sameCharacterName(name, previous.name));
  return { evidence, level: corroborated ? candidate : undefined };
}

export function recordLiveProgress(previous, values, session, capturedAt) {
  const next = { ...previous };
  const hours = activeMilliseconds(session, capturedAt) / 3_600_000;
  if (Number.isSafeInteger(values.mesos) && values.mesos >= 0) {
    next.mesos = { value: values.mesos, capturedAt };
  }
  const exp = Number.isSafeInteger(values.exp) && values.exp >= 0 ? values.exp : null;
  if (exp === null) return next;
  let level = Number.isSafeInteger(values.level) && values.level >= 1 ? values.level : null;
  const lastLevel = previous.level ?? session.initialLevel;
  if (level === null) {
    // When the badge vanishes, only attribute a fresh value to the known
    // level when the absolute EXP and the visible percentage corroborate it.
    const known = previous.exp ?? { level: lastLevel, value: session.initialExp };
    if (previous.pendingLevel || !canKeepLevel(known, exp, values.expPercent, values.levelMatches)) return next;
    level = lastLevel;
  }
  // Confirm a new level in two samples. The EXP can rise between samples.
  next.pendingLevel = null;
  if (level < lastLevel) return next;
  // The table path has already verified the change on two distinct frames.
  if (level > lastLevel && level !== previous.pendingLevel && values.levelSource !== 'table') return { ...next, pendingLevel: level };
  next.level = level;
  const crossed = knownExperienceBetween(session.initialLevel, level);
  const validInitialExp = !crossed || session.initialExp < experienceToNext(session.initialLevel);
  const excluded = pauseTotals(session).exp;
  next.exp = { value: exp, level, capturedAt, rate: crossed !== undefined && validInitialExp && hours > 0 && excluded != null
    ? (exp - session.initialExp + crossed - excluded) / hours : null };
  if (values.resetCandidate === level || (previous.exp?.afterReset && level === lastLevel &&
      values.expPercent <= 1 && values.level == null)) next.exp.afterReset = true;
  return next;
}

// Compare each frame to the same pre-frame snapshot, including partial callbacks.
// The allowance covers unobserved pickups. It never credits them as income.
export function recordScreenProgress(previous, values, session, capturedAt, videoTime, estimate) {
  const { pendingWallet, walletUncertain, ...confirmed } = previous;
  const value = values.mesos;
  const baseline = previous.mesos?.value ?? session.initialMesos;
  const pause = session.status === 'paused' && openPause(session);
  const recent = pendingWallet && pendingWallet.resumedAt === session.resumedAt &&
    capturedAt - pendingWallet.at <= 10000;
  if (!Number.isSafeInteger(value) || value < 0) {
    const next = recordLiveProgress(confirmed, values, session, capturedAt);
    if (recent && values.inventory !== 'missing') next.pendingWallet = pendingWallet;
    if (walletUncertain || values.inventory === 'unreadable') next.walletUncertain = true;
    return next;
  }
  const expected = estimate ?? pause?.estimate?.mesos ?? baseline;
  const age = Math.max(0, capturedAt - (previous.mesos?.capturedAt ?? session.resumedAt ?? session.startedAt));
  const tolerance = Math.max(1500, Math.min(10000, age / 20), Math.abs(expected - baseline) / 2);
  const changed = value !== baseline;
  const review = changed && !resuming(pause) && (
    value < session.initialMesos + (pauseTotals(session).mesos ?? 0) ||
    Math.abs(value - expected) > tolerance && (estimate != null || pause?.estimate != null));
  const repeated = recent && pendingWallet.value === value &&
    capturedAt > pendingWallet.at && videoTime !== pendingWallet.videoTime;
  if (review || (changed && (pause || value < baseline) && !repeated)) {
    const next = recordLiveProgress(confirmed, { ...values, mesos: undefined }, session, capturedAt);
    next.walletUncertain = true;
    next.pendingWallet = { value, at: capturedAt, resumedAt: session.resumedAt, videoTime, review };
    return next;
  }
  return recordLiveProgress(confirmed, values, session, capturedAt);
}

// The same confirmed baseline drives both HUD reset detection and final review.
export function confirmedProgress(session, live = {}) {
  const pause = session.pauses?.at(-1);
  const point = pause?.after?.level != null ? pause.after : pause?.before;
  return live.exp ?? (point?.level != null
    ? { level: point.level, value: point.exp }
    : { level: session.initialLevel, value: session.initialExp });
}

// The live reader only commits a level-up after two frames. Keep that level
// when stopping, but never combine an unexplained EXP reset with an older level.
export function finishLevel(session, live = {}, values = {}) {
  const previous = confirmedProgress(session, live);
  if (values.level != null) return values.level >= previous.level ? values.level : undefined;
  if (live.pendingLevel) return undefined;
  if (values.exp != null && !canKeepLevel(previous, values.exp, values.expPercent, values.levelMatches)) return undefined;
  return previous.level;
}

export function freshFinishReading(reading, endedAt) {
  if (!reading || !Number.isFinite(reading.capturedAt) || reading.capturedAt > endedAt || endedAt - reading.capturedAt > 2000) return null;
  const { level, exp, mesos } = reading.values;
  return Number.isSafeInteger(level) && level >= 1 && [exp, mesos].every(value => Number.isSafeInteger(value) && value >= 0)
    ? reading : null;
}

export function pauseSession(session, now, values, source, estimate) {
  if (session.status !== 'running') throw new Error('La sesión debe estar en curso.');
  const paused = startPause({ ...session, activeMs: activeMilliseconds(session, now) }, now, values, source);
  if (estimate) openPause(paused).estimate = estimate;
  return paused;
}

export function resumeSession(session, now, values, mode) {
  if (session.status !== 'paused') throw new Error('La sesión debe estar pausada.');
  return { ...closePause(session, now, values, mode), resumedAt: now, status: 'running' };
}

export function returnToPause(session, values) {
  if (session.status !== 'finishing') throw new Error('Finaliza el cronómetro primero.');
  const { endedAt, ...rest } = session;
  return openPause(rest) ? { ...rest, status: 'paused' } : startPause(rest, endedAt, values, 'finish');
}

export function stopSession(session, now) {
  session = resolveOpening(session);
  if (!['running', 'paused'].includes(session.status)) throw new Error('La sesión ya finalizó.');
  return { ...session, activeMs: activeMilliseconds(session, now), resumedAt: null, endedAt: now, status: 'finishing' };
}

export function finishSession(session, data) {
  if (session.status !== 'finishing') throw new Error('Finaliza el cronómetro primero.');
  if (session.activeMs < 1000) throw new Error('Registra al menos un segundo de tiempo activo.');
  const finalLevel = integer(data.level, 'el nivel final', session.initialLevel);
  const finalExp = integer(data.exp, 'la EXP final');
  const finalMesos = integer(data.mesos, 'los mesos finales');
  const externalDeposits = integer(data.deposits || 0, 'los depósitos externos');
  const externalWithdrawals = integer(data.withdrawals || 0, 'los retiros externos');
  const inventoryCost = integer(data.inventoryCost || 0, 'el coste de consumibles del inventario');
  const levelsGained = finalLevel - session.initialLevel;
  if (levelsGained > MAX_LEVELS_PER_SESSION) {
    throw new Error(`Puedes registrar hasta ${MAX_LEVELS_PER_SESSION} subidas de nivel por sesión.`);
  }
  const supplied = data.expRequirements;
  if (supplied && supplied.length !== levelsGained) {
    throw new Error('Completa la EXP requerida para cada nivel que superaste.');
  }
  const requirements = Array.from({ length: levelsGained }, (_, offset) => {
    const level = session.initialLevel + offset;
    const value = supplied?.[offset] ?? experienceToNext(level) ?? data[`requirement-${level}`] ?? '';
    return integer(value, `la EXP requerida para pasar del nivel ${level} al ${level + 1}`, 1);
  });
  if (requirements.length && session.initialExp >= requirements[0]) {
    throw new Error('La EXP inicial debe ser menor que la requerida para superar ese nivel.');
  }
  const closed = openPause(session)
    ? closePause(session, session.endedAt, { level: finalLevel, exp: finalExp, mesos: finalMesos }, 'partial', 'finish')
    : session;
  const summary = summarizePauses({ ...closed, pauses: closed.pauses ?? [] }, data, requirements);
  const excluded = summary.pauseTotals;
  const rawExp = finalExp - session.initialExp + requirements.reduce((sum, value) => sum + value, 0);
  const rawMesos = finalMesos - session.initialMesos;
  const expGained = excluded.exp == null ? null : rawExp - excluded.exp;
  const netMesos = excluded.mesos == null ? null :
    rawMesos - excluded.mesos - externalDeposits + externalWithdrawals - inventoryCost;
  if ([rawExp, rawMesos, expGained, netMesos].some(value => value != null && !Number.isSafeInteger(value))) {
    throw new Error('Los valores exceden el rango de cálculo admitido.');
  }
  const elapsedMs = Math.max(session.activeMs, session.endedAt - session.startedAt);
  const rate = (value, ms) => value == null ? null : value * 3_600_000 / ms;
  return {
    ...session, ...summary, status: 'completed', finalLevel, finalExp, finalMesos,
    ...(data.pickupSummary ? { pickupSummary: data.pickupSummary } : {}),
    externalDeposits, externalWithdrawals, inventoryCost, expRequirements: requirements,
    expGained, netMesos, rawExp, rawMesos, elapsedMs,
    expPerHour: rate(expGained, session.activeMs),
    mesosPerHour: rate(netMesos, session.activeMs),
    elapsedExpPerHour: rate(expGained, elapsedMs),
    elapsedMesosPerHour: rate(netMesos, elapsedMs)
  };
}

// A wallet reading can finish after newer pickups were recognized, or vice
// versa. Reconcile against capture time and keep only post-frame notices.
export function createMesosCounter(initial) {
  let walletAt = -Infinity, frameAt = -Infinity, confirmed = 0, extra = 0, afterFrame = 0;
  let closedAt = -Infinity;
  return {
    beginFrame(at) {
      frameAt = at;
      afterFrame = 0;
    },
    notice(value, at) {
      if (at > walletAt) extra += value;
      if (at > frameAt) afterFrame += value;
    },
    wallet(value, at) {
      if (at !== frameAt || at <= walletAt) return;
      confirmed = value - initial;
      extra = afterFrame;
      walletAt = at;
    },
    closed(at) {
      closedAt = Math.max(closedAt, at);
    },
    get value() { return confirmed + (walletAt > closedAt ? 0 : extra); },
    get verified() { return walletAt > closedAt; }
  };
}
