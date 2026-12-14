import { startPause } from './pauses.js?v=0.10.1';

export function emptyState() {
  return { version: 1, revision: 0, current: null, history: [], profiles: [] };
}

export function restoreState(raw) {
  if (!raw) return emptyState();
  const saved = JSON.parse(raw);
  if (saved.version !== 1 || !Number.isSafeInteger(saved.revision) || !Array.isArray(saved.history)) {
    throw new Error('El formato de los datos guardados no es compatible.');
  }
  // Versions before profiles used the same storage key and session format.
  const profiles = saved.profiles ?? [];
  if (!Array.isArray(profiles)) throw new Error('No se pudieron leer los perfiles guardados.');
  let current = saved.current;
  if (current && !current.pauses) {
    // Older builds stored active duration only. Avoid inventing historical
    // boundaries. Let the player enter one aggregate correction at finish.
    const last = current.resumedAt ?? current.endedAt;
    const gap = last == null ? 0 : last - current.startedAt - current.activeMs;
    const pauses = gap > 0 ? [{ id: 1, legacy: true, duration: gap, before: {}, after: {} }] : [];
    current = { ...current, pauses };
    if (current.status === 'paused') {
      current = startPause(current, current.startedAt + current.activeMs);
      current.pauses[0].legacy = true;
    }
  }
  return { ...saved, current, profiles };
}
