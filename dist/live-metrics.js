import { pauseTotals, hasEstimatedPause } from './pauses.js?v=0.11.1';
import { activeMilliseconds } from './session.js?v=0.11.1';
import { estimateNextLevel } from './experience.js?v=0.11.1';
import { CLASSIC_WORLD_LEVEL_CAP } from './classic-world-exp.js?v=0.11.1';

const WARMUP_MS = 60_000;
export const STALE_AFTER = 15_000;
const FORMAT = new Intl.NumberFormat('es', { maximumFractionDigits: 2 });
const RATE_FORMAT = new Intl.NumberFormat('es', { maximumFractionDigits: 0 });

export function formatDuration(ms) {
  const seconds = Math.floor(ms / 1000);
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map(part => String(part).padStart(2, '0')).join(':');
}

function formatGoal(estimate) {
  if (estimate.minutes === null) return 'Calculando ritmo';
  const rounded = Math.round(estimate.minutes);
  const hours = Math.floor(rounded / 60);
  const minutes = rounded % 60;
  const duration = estimate.minutes < 1 ? '<1 min' :
    `~${[hours && `${FORMAT.format(hours)} h`, minutes && `${minutes} min`].filter(Boolean).join(' ')}`;
  return `Nivel ${estimate.level} en ${duration}`;
}

// One display snapshot for both views. Keep OCR frames, profiles and the
// mutable pickup counter in the tracker, even when a window is open.
export function liveMetrics(session, { live = {}, earnings, pickedUp, connected = false } = {}, now = Date.now()) {
  if (!['running', 'paused'].includes(session?.status)) return null;
  const activeMs = activeMilliseconds(session, now);
  const warmupSeconds = Math.max(0, Math.ceil((WARMUP_MS - activeMs) / 1000));
  const { exp, mesos } = live;
  const level = exp?.level ?? session.initialLevel;
  const value = exp?.value ?? session.initialExp;
  // Project from exactly the rate displayed after rounding.
  const excluded = pauseTotals(session);
  const rate = warmupSeconds || excluded.exp == null || exp?.rate == null ? null : Number(exp.rate.toFixed(2));
  const estimate = estimateNextLevel(level, value, rate);
  const atCap = level === CLASSIC_WORLD_LEVEL_CAP;
  const goal = atCap ? 'Nivel máximo' : estimate && formatGoal(estimate);
  const remaining = estimate && `EXP necesaria ${FORMAT.format(estimate.remainingExp)}`;
  const projection = warmupSeconds ? 'Calculando EXP/h · Se necesita 1 minuto activo.'
    : !exp ? '' : [goal, remaining].filter(Boolean).join(' - ');

  const raw = earnings?.value ?? 0;
  const gained = excluded.mesos == null ? null : raw - excluded.mesos;
  // Moving the inventory can invalidate the previous box while the new
  // balance is being read. Label the source of the amount, not the box.
  const estimatedBreak = hasEstimatedPause(session, 'mesos');
  const walletVerified = !live.walletUncertain && !live.pendingWallet && (!!earnings?.verified || (!!mesos && raw === mesos.value - session.initialMesos
    && (pickedUp?.lastPickupAt ?? 0) <= mesos.capturedAt));
  const verified = gained != null && !estimatedBreak && walletVerified;
  const lastMesos = Math.max(mesos?.capturedAt ?? 0, verified ? 0 : pickedUp?.lastPickupAt ?? 0);
  const age = time => time ? Math.max(0, Math.floor((now - time) / 1000)) : null;
  const paused = session.status === 'paused';
  const unresolved = [excluded.exp == null && 'EXP', excluded.mesos == null && 'mesos'].filter(Boolean);
  const detail = paused ? 'En pausa' : unresolved.length ? 'Pausa pendiente · ' + unresolved.join(' y ') : !connected ? 'Captura detenida'
    : live.pendingWallet ? 'Confirmando saldo de mesos'
    : !pickedUp?.lastFrameAt || now - pickedUp.lastFrameAt > 2500 ? 'Esperando fotogramas'
    : pickedUp.lastUnreadableAt > (pickedUp.lastPickupAt ?? 0) && now - pickedUp.lastUnreadableAt < 5000
      ? 'Aviso visible con cifra ilegible' : '';
  const status = paused ? 'En pausa' : !connected ? 'Sin captura'
    : live.pendingLevel ? 'Confirmando nivel' : !exp ? 'Esperando EXP'
    : now - exp.capturedAt > STALE_AFTER ? 'EXP desactualizada'
    : detail ? 'Captura parcial' : 'En vivo';

  return {
    sessionId: session.id, status, detail, warmupSeconds, time: formatDuration(activeMs),
    level, projection, goal, remaining,
    progress: estimate ? value / (value + estimate.remainingExp) : null,
    expRate: rate == null ? null : FORMAT.format(rate), expAge: age(exp?.capturedAt),
    wallet: session.initialMesos + raw, walletVerified, estimatedBreak, estimatedExp: hasEstimatedPause(session, 'exp'),
    gained: gained == null ? 'Pendiente' : FORMAT.format(gained), verified, mesosAge: age(lastMesos),
    mesosRate: gained == null || warmupSeconds || (!lastMesos && !pickedUp?.lastFrameAt) ? null
      : RATE_FORMAT.format(gained / (activeMs / 3_600_000))
  };
}
