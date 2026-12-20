import { experienceToNext } from './experience.js?v=0.11.3';

export const pointFields = ['level', 'exp', 'mesos'];
export const complete = point => pointFields.every(key => point?.[key] != null);
export const resuming = pause => pause?.requestedAt != null;

export function openPause(session) {
  const pause = session?.pauses?.at(-1);
  return pause && pause.endedAt == null && pause.duration == null ? pause : undefined;
}

export function boundaryKey(session) {
  const pause = openPause(session);
  if (!pause || session.status !== 'paused') return null;
  return [session.id, pause.id, pause.attempt, resuming(pause) ? 'after' : 'before'].join('/');
}

export function boundaryPoint(pause) {
  return resuming(pause) ? pause.after : pause.before;
}

// Only fill gaps. Never split the EXP pair or treat an estimate as OCR evidence.
export const OPENING_WINDOW_MS = 10000;

export function estimatedField(item, key) {
  const evidence = item.before?.evidence;
  return evidence?.[key]?.source === 'estimate' ||
    (key === 'exp' && evidence?.level?.source === 'estimate');
}

export function hasEstimatedPause(session, key) {
  return !!session.pauses?.some(item => item.endedAt != null && !item.unchanged &&
    (key ? estimatedField(item, key) : estimatedField(item, 'mesos') || estimatedField(item, 'exp')));
}

export function resolveOpening(session) {
  const pause = openPause(session);
  if (!pause?.estimate || pause.late || complete(pause.before)) return session;
  const { before, estimate } = pause;
  const values = {};
  if (before.mesos == null && estimate.mesos != null) values.mesos = estimate.mesos;
  if (before.level == null && before.exp == null && estimate.exp != null) {
    values.exp = estimate.exp;
    values.level = estimate.level;
  }
  if (!Object.keys(values).length) return session;
  return replacePause(session, { ...pause, before: addFields(before, values, pause.startedAt, 'estimate') });
}

export function pausePrompt(session) {
  const pause = openPause(session);
  if (!pause || session.status !== 'paused') return null;
  const point = boundaryPoint(pause);
  const ready = complete(point) && (!resuming(pause) || complete(pause.before));
  const balance = point.mesos != null;
  const missing = point.level == null && point.exp == null ? 'Nivel y EXP pendientes'
    : point.level == null ? 'Nivel pendiente' : 'EXP pendiente';
  const estimate = [estimatedField(pause, 'mesos') && new Intl.NumberFormat('es').format(pause.before.mesos) + ' mesos',
    estimatedField(pause, 'exp') && 'EXP'].filter(Boolean).join(' y ');
  const text = pause.late ? '⚠ Confirma los datos iniciales de la pausa en el tracker'
    : estimate ? '⚠ Inicio de pausa estimado · ' + estimate +
      (resuming(pause) ? ' · ' + (balance ? missing : 'Abre el inventario para reanudar') : ' · Puedes corregirlo en Completar datos')
    : ready ? '✓ Datos validados'
    : complete(point) ? '⚠ Faltan datos del inicio de la pausa'
    : balance ? '✓ Saldo validado · ' + missing
    : resuming(pause) ? '⚠ Abre el inventario para reanudar'
    : '⚠ Abre el inventario ahora para confirmar los datos de la pausa';
  return { text, valid: ready && !pause.late && !estimate };
}

function addFields(point, values, at, source) {
  const next = { ...point, evidence: { ...point?.evidence } };
  for (const key of pointFields) {
    if (values[key] == null || values[key] === '') continue;
    const value = Number(values[key]);
    if (!Number.isSafeInteger(value) || value < (key === 'level' ? 1 : 0)) throw new Error('Revisa los valores de la pausa.');
    if (point[key] === value && point.evidence?.[key] &&
        !(source === 'manual' && point.evidence[key].source === 'estimate')) continue;
    next[key] = value;
    next.evidence[key] = { at, source };
  }
  const required = experienceToNext(next.level);
  if (required && next.exp >= required) throw new Error('La EXP de la pausa supera el nivel indicado.');
  return next;
}

export function startPause(session, now, values = {}, source = 'manual') {
  const pauses = session.pauses ?? [];
  const before = addFields({}, values, now, source);
  if (before.level < (pauses.at(-1)?.after.level ?? session.initialLevel)) throw new Error('Revisa el nivel del personaje.');
  const item = { id: pauses.length + 1, startedAt: now, attempt: 0, before, after: {} };
  return { ...session, status: 'paused', resumedAt: null, pauses: [...pauses, item] };
}

function replacePause(session, item) {
  return { ...session, pauses: [...session.pauses.slice(0, -1), item] };
}

export function requestResume(session, now) {
  session = resolveOpening(session);
  const pause = openPause(session);
  if (!pause || session.status !== 'paused' || pause.late) throw new Error('Revisa los datos de la pausa.');
  return replacePause(session, { ...pause, attempt: pause.attempt + 1, requestedAt: now, after: {} });
}

export function cancelResume(session) {
  const pause = openPause(session);
  return replacePause(session, { ...pause, attempt: pause.attempt + 1, requestedAt: null, after: {} });
}

export function canSkip(pause) {
  return !!pause && !pause.late && !pause.conflict && !pointFields.some(key =>
    pause.after[key] != null && pause.before[key] !== pause.after[key]);
}

// Pin the first valid reading of each field, even when opening the inventory
// takes time. Only an explicit edit can replace it. Older drafts can still
// contain an unconfirmed "late" reading that needs review on restore.
export function setBoundary(session, values, at, source = 'manual') {
  const opening = openPause(session);
  if (source === 'screen' && opening && !resuming(opening) && at - opening.startedAt >= OPENING_WINDOW_MS) {
    session = resolveOpening(session);
  }
  const pause = openPause(session);
  if (!pause || session.status !== 'paused') throw new Error('La pausa ya terminó.');
  const returning = resuming(pause);
  const key = returning ? 'after' : 'before';
  const point = pause[key];
  const screen = source === 'screen';
  if (screen && (pause.late || at < (pause.requestedAt ?? pause.startedAt))) return session;
  const fields = Object.fromEntries(pointFields.filter(k => !screen || point[k] == null).map(k => [k, values[k]]));
  if (screen && !Object.values(fields).some(v => v != null)) return session;
  const next = source === 'confirmed' && pause.late ? pause.late : addFields(point, fields, at, source);
  const minimum = (returning && pause.before.level) || session.pauses.at(-2)?.after.level || session.initialLevel;
  if (next.level < minimum) throw new Error('Revisa el nivel del personaje.');
  const updated = { ...pause, [key]: next, late: null };
  if (returning && !canSkip(updated)) updated.conflict = true;
  return replacePause(session, updated);
}

export function closePause(session, now, values = {}, mode = 'confirmed', source = 'manual') {
  session = resolveOpening(session);
  const pause = openPause(session);
  if (!pause) throw new Error('No hay una pausa abierta.');
  const unchanged = mode === 'unchanged';
  if (unchanged && !canSkip(pause)) throw new Error('Hay cambios detectados. Revisa la pausa.');
  const after = unchanged ? { ...pause.before } : addFields(pause.after, values, now, source);
  if (!unchanged && mode !== 'partial' && (!complete(pause.before) || !complete(after))) {
    throw new Error('Completa los datos de la pausa.');
  }
  if (after.level < (pause.before.level ?? session.initialLevel) || now < (pause.requestedAt ?? pause.startedAt)) throw new Error('Revisa los límites de la pausa.');
  const item = { ...pause, unchanged, endedAt: now, after, late: null };
  return replacePause(session, item);
}

// Signed changes are independent. A missing wallet must not suppress a valid EXP rate.
export function pauseChange(item, requirement = experienceToNext) {
  if (item.unchanged) return { exp: item.overrides?.exp ?? 0, mesos: item.overrides?.mesos ?? 0 };
  const { before, after } = item;
  const mesos = before.mesos == null || after.mesos == null ? null : after.mesos - before.mesos;
  let exp = null;
  if ([before.level, after.level, before.exp, after.exp].every(Number.isSafeInteger) &&
      after.level >= before.level && after.level - before.level <= 200) {
    exp = after.exp - before.exp;
    for (let level = before.level; level < after.level; level++) {
      const cost = requirement(level);
      if (!cost) { exp = null; break; }
      exp += cost;
    }
  }
  return { exp: item.overrides?.exp ?? exp, mesos: item.overrides?.mesos ?? mesos };
}

export function pauseTotals(session, requirement) {
  const total = { exp: 0, mesos: 0, ms: 0 };
  for (const item of session.pauses ?? []) {
    if (item.endedAt == null && item.duration == null) continue;
    const change = pauseChange(item, requirement);
    for (const key of ['exp', 'mesos']) {
      if (total[key] == null || change[key] == null) total[key] = null;
      else {
        total[key] += change[key];
        if (!Number.isSafeInteger(total[key])) throw new Error('Variación de pausa fuera de rango.');
      }
    }
    total.ms += item.duration ?? item.endedAt - item.startedAt;
  }
  return total;
}

// Annotations explain measured totals. Only missing totals accept manual input.
export const reasons = {
  quest: 'Recompensa de quest', potions: 'Pociones', equipment: 'Equipamiento',
  sale: 'Venta de objetos', travel: 'Transporte', transfer: 'Transferencia',
  monsters: 'Monstruos', party: 'Party Quest', event: 'Evento', death: 'Muerte', other: 'Otro'
};

function explainChange(rows, change) {
  const remaining = { ...change };
  const notes = [];
  for (const row of rows ?? []) {
    if (!Object.hasOwn(reasons, row.reason)) throw new Error('Revisa el motivo del movimiento.');
    const note = { reason: row.reason };
    for (const key of ['exp', 'mesos']) {
      if (row[key] == null || String(row[key]).trim() === '') continue;
      const amount = Number(row[key]);
      if (!Number.isSafeInteger(amount)) throw new Error('Revisa el movimiento de la pausa.');
      note[key] = amount;
      if (remaining[key] != null) {
        remaining[key] -= amount;
        if (!Number.isSafeInteger(remaining[key])) throw new Error('Revisa el importe registrado.');
      }
    }
    if (note.exp != null || note.mesos != null) notes.push(note);
  }
  return { notes, remaining };
}

export function summarizePauses(session, data, requirements) {
  const cost = level => requirements[level - session.initialLevel] ?? experienceToNext(level);
  const pauses = session.pauses.map(item => {
    const measured = pauseChange(item, cost);
    const overrides = {};
    for (const key of ['exp', 'mesos']) {
      const raw = data['pause-' + item.id + '-' + key];
      if (raw == null || String(raw).trim() === '') continue;
      if (!Number.isSafeInteger(Number(raw))) throw new Error('Revisa la variación de la pausa.');
      if (measured[key] == null) overrides[key] = Number(raw);
    }
    if (item.before.level > Number(data.level) || item.after.level > Number(data.level)) {
      throw new Error('El nivel final es inferior a un nivel de pausa.');
    }
    const updated = { ...item, overrides };
    const change = pauseChange(updated, cost);
    return { ...updated, change, ...explainChange(data.pauseNotes?.[item.id], change) };
  });
  return { pauses, pauseTotals: pauseTotals({ pauses }, cost) };
}
