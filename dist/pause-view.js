import { pauseSession, resumeSession } from './session.js?v=0.10.2';
import { boundaryKey, boundaryPoint, cancelResume, canSkip, complete, openPause, pauseChange,
  pausePrompt, pointFields, reasons, requestResume, resuming, setBoundary } from './pauses.js?v=0.10.2';
import { formatDuration } from './live-metrics.js?v=0.10.2';

const $ = id => document.getElementById(id);
const signed = new Intl.NumberFormat('es', { signDisplay: 'exceptZero' });
const delta = n => n == null ? 'pendiente' : signed.format(n);

export function setupPauseView(getSession, updateState) {
  const entry = $('pause-entry');
  const form = $('pause-form');
  let renderedKey;

  function change(operation, key = boundaryKey(getSession())) {
    const id = getSession()?.id;
    return updateState(state => {
      const session = state.current;
      if (!session || session.id !== id || boundaryKey(session) !== key) return state;
      const updated = operation(session);
      return updated === session ? state : { ...state, current: updated };
    });
  }

  $('pause').addEventListener('click', () => {
    const at = Date.now();
    change(session => {
      if (session.status === 'running') return pauseSession(session, at);
      return resuming(openPause(session)) ? cancelResume(session) : requestResume(session, at);
    });
  });
  $('skip-pause').addEventListener('click', () => change(s => resumeSession(s, Date.now(), {}, 'unchanged')));
  $('partial-resume').addEventListener('click', () => change(s => resumeSession(s, Date.now(), {}, 'partial')));

  function accept(session, values, at, source) {
    const updated = setBoundary(session, values, at, source);
    const item = openPause(updated);
    if (resuming(item) && complete(item.before) && complete(item.after)) return resumeSession(updated, Date.now());
    return updated;
  }

  form.addEventListener('submit', async event => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(form));
    if (await change(s => accept(s, values, Date.now(), 'manual'))) entry.open = false;
  });
  $('accept-late').addEventListener('click', () => change(s => {
    const late = openPause(s).late;
    if (!late) return s;
    return setBoundary(s, late, Date.now(), 'confirmed');
  }));

  function render(session) {
    const key = boundaryKey(session);
    const item = openPause(session);
    const returning = resuming(item);
    const prompt = pausePrompt(session);
    $('pause-panel').hidden = $('pause-actions').hidden = form.hidden = !key;
    $('pause').textContent = !key ? 'Pausar' : returning ? 'Cancelar reanudación' : 'Reanudar';
    $('pause').disabled = !!(key && item.late);
    if (!key) { renderedKey = null; return; }
    const point = item.late ?? boundaryPoint(item);
    $('pause-prompt').dataset.valid = String(prompt.valid);
    $('pause-prompt').textContent = prompt.text;
    $('skip-pause').hidden = $('skip-description').hidden = !canSkip(item);
    $('partial-resume').hidden = !returning;
    $('accept-late').hidden = !item.late;
    $('pause-entry-label').textContent = returning ? 'Valores actuales al reanudar' : 'Valores al pulsar Pausar';
    $('pause-help').textContent = item.late
      ? 'La lectura llegó después de pausar. Si ya hubo cambios, corrige los valores iniciales antes de continuar.\n' +
        ['Nv. ' + (point.level ?? '—'), (point.exp ?? '—') + ' EXP', (point.mesos ?? '—') + ' mesos'].join(' · ')
      : returning && complete(point) && !complete(item.before)
        ? 'Faltan datos del inicio de la pausa. Puedes volver para completarlos o reanudar y corregir la variación al finalizar.'
        : returning ? 'El tiempo sigue detenido. Al validar los datos, se reanudará automáticamente. Puedes completar lo que falte al finalizar.'
        : complete(point) ? 'Ya puedes cerrar el inventario. Los cambios durante la pausa se registrarán aparte.'
        : 'Mantén visible la barra de EXP. También puedes registrar los datos manualmente o con una imagen.';
    if (key !== renderedKey) {
      entry.open = false;
      renderedKey = key;
    }
    if (!entry.open) {
      for (const field of pointFields) form.elements[field].value = point[field] ?? '';
    }
  }

  return {
    render,
    onRead: (key, values, at) => change(s => entry.open ? s : accept(s, values, at, 'screen'), key)
  };
}

function addNote(container) {
  const row = document.createElement('div');
  row.className = 'pause-note';
  const selector = document.createElement('select');
  selector.setAttribute('aria-label', 'Motivo del movimiento');
  for (const [value, label] of Object.entries(reasons)) selector.add(new Option(label, value));
  const amounts = document.createElement('div');
  amounts.className = 'field-row';
  for (const key of ['exp', 'mesos']) {
    const input = document.createElement('input');
    input.type = 'number';
    input.dataset.amount = key;
    input.placeholder = key === 'exp' ? 'EXP' : 'Mesos';
    input.setAttribute('aria-label', input.placeholder + ' del movimiento');
    amounts.append(input);
  }
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'text-button';
  remove.textContent = 'Quitar movimiento';
  remove.addEventListener('click', () => row.remove());
  row.append(selector, amounts, remove);
  container.append(row);
  selector.focus();
}

export function readPauseNotes() {
  const result = {};
  for (const list of $('pause-corrections').querySelectorAll('[data-pause]')) {
    result[list.dataset.pause] = [...list.children].map(row => ({
      reason: row.querySelector('select').value,
      exp: row.querySelector('[data-amount="exp"]').value,
      mesos: row.querySelector('[data-amount="mesos"]').value
    }));
  }
  return result;
}

export function preparePauseAdjustments(session) {
  const root = $('pause-corrections');
  root.replaceChildren();
  $('pause-adjustments').hidden = !session.pauses?.length;
  $('pause-adjustments').open = false;
  for (const item of session.pauses ?? []) {
    const change = pauseChange(item);
    const title = document.createElement('p');
    title.textContent = item.legacy ? 'Pausas de una versión anterior' : 'Pausa ' + item.id;
    const row = document.createElement('div');
    row.className = 'field-row';
    for (const key of ['exp', 'mesos']) {
      const label = document.createElement('label');
      label.textContent = key === 'exp' ? 'Variación de EXP' : 'Variación de mesos';
      const input = document.createElement('input');
      input.name = 'pause-' + item.id + '-' + key;
      input.type = 'number';
      input.step = '1';
      input.placeholder = item.endedAt == null && !item.legacy ? 'Según lectura final' : delta(change[key]);
      if (change[key] == null && (item.endedAt != null || !complete(item.before))) $('pause-adjustments').open = true;
      label.append(input);
      row.append(label);
    }
    const list = document.createElement('div');
    list.dataset.pause = item.id;
    const add = document.createElement('button');
    add.type = 'button';
    add.textContent = '+ Añadir movimiento';
    add.className = 'secondary';
    add.addEventListener('click', () => addNote(list));
    root.append(title, row, list, add);
  }
}

function pointSource(point) {
  const sources = { screen: 'captura', manual: 'manual', finish: 'formulario final' };
  const labels = pointFields.map(key => sources[point?.evidence?.[key]?.source] ?? 'pendiente');
  if (new Set(labels).size === 1) return labels[0];
  return ['nivel', 'EXP', 'mesos'].map((field, i) => field + ' ' + labels[i]).join(', ');
}

export function renderPauseResults(result) {
  const root = $('pause-breakdown');
  root.replaceChildren();
  $('result-pauses').hidden = !result.pauses?.length;
  if (!result.pauses?.length) return;
  const line = (label, exp, mesos) => {
    const p = document.createElement('p');
    p.textContent = label + ' · EXP ' + delta(exp) + ' · Mesos ' + delta(mesos);
    root.append(p);
  };
  const total = result.pauseTotals;
  line('En pausa · ' + formatDuration(total.ms), total.exp, total.mesos);
  for (const item of result.pauses) {
    const duration = item.duration ?? item.endedAt - item.startedAt;
    const title = item.legacy ? 'Registro anterior' : 'Pausa ' + item.id;
    const note = Object.keys(item.overrides).length ? ' · Corrección manual' :
      item.unchanged ? ' · Sin cambios' : '';
    line(title + ' · ' + formatDuration(duration) + note, item.change.exp, item.change.mesos);
    if (!item.legacy && !item.unchanged) {
      const source = document.createElement('p');
      source.className = 'form-hint';
      source.textContent = 'Inicio de pausa · ' + pointSource(item.before) + ' · Fin de pausa · ' + pointSource(item.after);
      root.append(source);
    }
    for (const entry of item.notes) {
      const row = document.createElement('p');
      row.className = 'form-hint';
      row.textContent = [reasons[entry.reason], entry.exp != null && 'EXP ' + delta(entry.exp),
        entry.mesos != null && 'Mesos ' + delta(entry.mesos)].filter(Boolean).join(' · ');
      root.append(row);
    }
    if (item.notes.length && (item.remaining.exp || item.remaining.mesos)) {
      line('Sin clasificar', item.remaining.exp, item.remaining.mesos);
    }
  }
  line('Variación global sin ajustes', result.rawExp, result.rawMesos);
}
