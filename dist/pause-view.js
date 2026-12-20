import { experienceToNext } from './experience.js?v=0.11.2';
import { pauseSession, resumeSession } from './session.js?v=0.11.2';
import { boundaryKey, boundaryPoint, cancelResume, canSkip, complete, openPause, pauseChange,
  OPENING_WINDOW_MS, estimatedField, resolveOpening, pausePrompt, pointFields, reasons, requestResume, resuming, setBoundary } from './pauses.js?v=0.11.2';
import { formatDuration } from './live-metrics.js?v=0.11.2';

const $ = id => document.getElementById(id);
const signed = new Intl.NumberFormat('es', { signDisplay: 'exceptZero' });
const delta = n => n == null ? 'pendiente' : signed.format(n);

export function setupPauseView(getSession, updateState, getEstimate) {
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
    const current = getSession();
    const estimate = current.status === 'running' ? getEstimate(current) : undefined;
    change(session => {
      if (session.status === 'running') return pauseSession(session, at, {}, 'screen', estimate);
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

  // Both windows edit one draft. Opening the form alone does not interrupt OCR.
  let openingTimer;
  let checkingText;
  function checking(text) {
    if (checkingText === text) return;
    checkingText = text;
    syncControls();
  }

  let editor;
  let dirty = false;

  function syncControls() {
    const session = getSession();
    const item = openPause(session);
    const returning = resuming(item);
    const paused = !!boundaryKey(session);
    const prompt = dirty ? { text: 'Confirma o descarta la edición en Completar datos', valid: false }
      : checkingText && paused && !complete(boundaryPoint(item)) ? { text: checkingText, valid: false }
      : pausePrompt(session);
    for (const notice of [$('pause-prompt'), editor?.getElementById('pause-notice')]) {
      if (!notice) continue;
      notice.hidden = !paused;
      notice.dataset.valid = String(!!prompt?.valid);
      if (notice.textContent !== (prompt?.text ?? '')) notice.textContent = prompt?.text ?? '';
    }
    const skip = paused && !dirty && canSkip(item);
    $('skip-pause').hidden = $('skip-description').hidden = !skip;
    $('pause').disabled = paused && (!!item.late || dirty);
    $('partial-resume').disabled = $('accept-late').disabled = dirty;
    $('stop').disabled = dirty;
    form.querySelector('.pause-submit').hidden = !dirty && !item?.late;
    form.querySelector('.discard-edit').hidden = !dirty;
    if (!editor) return;
    const field = id => editor.getElementById(id);
    const toggle = field('overlay-pause');
    toggle.disabled = $('pause').disabled;
    field('overlay-stop').disabled = dirty;
    toggle.dataset.icon = !paused ? 'pause' : returning ? 'cancel' : 'play';
    toggle.title = $('pause').textContent;
    toggle.setAttribute('aria-label', toggle.title);
    field('overlay-entry').hidden = !paused;
    field('overlay-skip').hidden = !skip;
    const other = field('pause-form');
    other.hidden = !paused;
    other.querySelector('.pause-submit').hidden = form.querySelector('.pause-submit').hidden;
    other.querySelector('.discard-edit').hidden = !dirty;
    field('pause-entry-label').textContent = $('pause-entry-label').textContent;
    for (const key of pointFields) {
      if (other.elements[key].value !== form.elements[key].value) other.elements[key].value = form.elements[key].value;
    }
  }

  function feedback(text = '') {
    for (const doc of [document, editor]) {
      const error = doc?.querySelector('#pause-form .pause-error');
      if (error) {
        error.textContent = text;
        error.hidden = !text;
      }
    }
  }

  function resetEditor() {
    dirty = false;
    entry.open = false;
    if (editor) editor.getElementById('pause-entry').open = false;
    feedback();
  }

  function bindEditor(target) {
    target.addEventListener('input', event => {
      if (!pointFields.includes(event.target.name)) return;
      dirty = true;
      feedback();
      if (target !== form) form.elements[event.target.name].value = event.target.value;
      syncControls();
    });
    target.querySelector('.discard-edit').addEventListener('click', () => {
      resetEditor();
      render(getSession());
    });
    target.addEventListener('submit', async event => {
      event.preventDefault();
      const values = Object.fromEntries(new FormData(target));
      const key = boundaryKey(getSession());
      if (!key || (!dirty && !openPause(getSession()).late)) return;
      if (await change(s => accept(s, values, Date.now(), 'manual'), key)) {
        resetEditor();
        render(getSession());
      } else {
        feedback($('message').textContent || 'Revisa los datos de la pausa.');
      }
    });
  }

  bindEditor(form);

  function attachOverlay(doc) {
    const copy = doc.importNode(entry, true);
    copy.open = false;
    copy.querySelector('.image-import').remove();
    copy.querySelector('summary').textContent = 'Completar datos';
    doc.getElementById('overlay-entry').prepend(copy);
    bindEditor(doc.getElementById('pause-form'));
    for (const [id, action] of [['overlay-pause', 'pause'], ['overlay-stop', 'stop'], ['overlay-skip', 'skip-pause']]) {
      doc.getElementById(id).addEventListener('click', () => {
        if (editor === doc && !$(action).hidden) $(action).click();
      });
    }
    editor = doc;
    doc.defaultView.addEventListener('pagehide', () => {
      if (editor !== doc) return;
      editor = null;
      if (dirty) entry.open = true;
    }, { once: true });
    syncControls();
  }

  $('accept-late').addEventListener('click', () => change(s => {
    const late = openPause(s).late;
    if (!late) return s;
    return setBoundary(s, late, Date.now(), 'confirmed');
  }));

  function render(session) {
    const key = boundaryKey(session);
    const item = openPause(session);
    const returning = resuming(item);
    $('pause-panel').hidden = $('pause-actions').hidden = form.hidden = !key;
    $('pause').textContent = !key ? 'Pausar' : returning ? 'Cancelar reanudación' : 'Reanudar';
    clearTimeout(openingTimer);
    if (key && item.estimate && !returning && !complete(item.before) && resolveOpening(session) !== session) {
      const remaining = item.startedAt + OPENING_WINDOW_MS - Date.now();
      openingTimer = setTimeout(() => change(s => dirty ? s : resolveOpening(s), key), Math.max(0, remaining));
    }
    if (key !== renderedKey) {
      checkingText = undefined;
      resetEditor();
      renderedKey = key;
    }
    if (!key) return syncControls();
    const point = item.late ?? boundaryPoint(item);
    $('partial-resume').hidden = !returning;
    $('accept-late').hidden = !item.late;
    $('pause-entry-label').textContent = returning ? 'Valores actuales al reanudar' : 'Valores al pulsar Pausar';
    $('pause-help').textContent = item.late
      ? 'Hay una lectura anterior pendiente. Revisa los datos antes de continuar.'
      : returning && complete(point) && !complete(item.before)
        ? 'Faltan datos del inicio de la pausa. Puedes volver para completarlos o reanudar y completar la variación al finalizar.'
        : returning ? 'El tiempo sigue detenido. Al validar los datos, se reanudará automáticamente.'
        : estimatedField(item, 'mesos') || estimatedField(item, 'exp')
          ? 'No se confirmó el inicio a tiempo. Puedes corregir los valores iniciales antes de reanudar.'
        : complete(point) ? 'Ya puedes cerrar el inventario. Si hiciste cambios antes de la lectura, introduce los valores originales.'
        : 'Espera a ver ✓ Datos validados antes de comprar o ganar EXP. Puedes completar los datos a mano o con una imagen.';
    if (!dirty) {
      for (const field of pointFields) form.elements[field].value = point[field] ?? '';
    }
    syncControls();
  }

  return {
    render, attachOverlay, checking,
    onRead: (key, values, at) => change(s => dirty ? s : accept(s, values, at, 'screen'), key)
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

const adjustmentFields = { exp: 'EXP', mesos: 'Mesos' };

export function preparePauseAdjustments(session) {
  const root = $('pause-corrections');
  root.replaceChildren();
  $('pause-adjustments').hidden = !session.pauses?.length;
  $('pause-adjustments').open = !!session.pauses?.length;
  for (const item of session.pauses ?? []) {
    const title = document.createElement('h3');
    title.textContent = item.legacy ? 'Pausas de una versión anterior' : 'Pausa ' + item.id;
    const row = document.createElement('div');
    row.className = 'pause-deltas';
    for (const [key, name] of Object.entries(adjustmentFields)) {
      const field = document.createElement('div');
      field.className = 'pause-delta';
      const label = document.createElement('label');
      label.textContent = name;
      const amount = document.createElement('strong');
      const status = document.createElement('small');
      const input = document.createElement('input');
      input.name = 'pause-' + item.id + '-' + key;
      input.id = input.name;
      input.type = 'number';
      input.step = '1';
      input.placeholder = 'Variación neta';
      label.htmlFor = input.id;
      field.append(label, amount, status, input);
      row.append(field);
    }
    const list = document.createElement('div');
    list.dataset.pause = item.id;
    const add = document.createElement('button');
    add.type = 'button';
    add.textContent = '+ Añadir movimiento';
    add.className = 'secondary';
    add.addEventListener('click', () => addNote(list));
    const details = document.createElement('details');
    const summary = document.createElement('summary');
    summary.textContent = 'Detallar motivos (opcional)';
    details.append(summary, list, add);
    root.append(title, row, details);
  }
  refreshPauseAdjustments(session);
}

// A stop during a pause uses the final form as its closing observation.
// Recompute the display without rebuilding the player's explanatory rows.
export function refreshPauseAdjustments(session) {
  if (session?.status !== 'finishing' || !session.pauses?.length) return;
  const form = $('finish-form');
  const current = openPause(session);
  const number = name => {
    const input = form.elements[name];
    return input?.value && input.validity.valid ? input.valueAsNumber : null;
  };
  const cost = level => experienceToNext(level) ?? number('requirement-' + level);
  for (const item of session.pauses) {
    const point = item === current
      ? { ...item, after: Object.fromEntries(pointFields.map(key => [key, number(key)])) } : item;
    const change = pauseChange(point, cost);
    for (const key of Object.keys(adjustmentFields)) {
      const input = form.elements['pause-' + item.id + '-' + key];
      const field = input.parentElement;
      const amount = field.querySelector('strong');
      const value = change[key];
      const pendingFinal = item === current && item.before[key] != null &&
        (key === 'mesos' || item.before.level != null) &&
        (point.after[key] == null || key === 'exp' && point.after.level == null);
      input.hidden = input.disabled = value != null || pendingFinal;
      amount.hidden = !input.hidden;
      amount.textContent = pendingFinal ? '—' : delta(value);
      field.dataset.confirmed = String(value != null);
      field.querySelector('small').textContent = value != null
        ? item.unchanged ? '✓ Sin cambios' : estimatedField(item, key) ? 'Estimado al pausar' : '✓ Confirmado'
        : pendingFinal ? 'Falta la lectura final' : 'Pendiente';
    }
  }
}

export function renderPauseResults(result) {
  const root = $('pause-breakdown');
  root.replaceChildren();
  $('result-pauses').hidden = !result.pauses?.length;
  if (!result.pauses?.length) return;
  function add(parent, tag, text) {
    const node = document.createElement(tag);
    node.textContent = text;
    parent.append(node);
    return node;
  }
  function row(title, ms, { exp, mesos }) {
    const section = add(root, 'section', '');
    add(section, 'h3', title);
    const list = add(section, 'dl', '');
    for (const [label, value, change] of [['Tiempo pausado', formatDuration(ms)],
      ['Variación de EXP', delta(exp), exp], ['Variación de mesos', delta(mesos), mesos]]) {
      const field = add(list, 'div', '');
      add(field, 'dt', label);
      const number = add(field, 'dd', value);
      if (change) number.className = change > 0 ? 'gain' : 'loss';
    }
    return section;
  }
  row('Pausa total', result.pauseTotals.ms, result.pauseTotals);
  for (const item of result.pauses) {
    const title = item.legacy ? 'Registro anterior' : 'Pausa ' + item.id;
    const section = row(title, item.duration ?? item.endedAt - item.startedAt, item.change);
    if (Object.keys(item.overrides).length) add(section, 'p', 'Corrección manual');
    else if (item.unchanged) add(section, 'p', 'Sin cambios');
    else if (item.change.mesos == null || item.change.exp == null) add(section, 'p', 'Datos incompletos');
    else {
      const estimated = Object.entries(adjustmentFields).filter(([key]) => estimatedField(item, key)).map(([, name]) => name);
      add(section, 'p', estimated.length ? 'Estimación al pausar · ' + estimated.join(' y ') : '✓ Datos confirmados');
    }
    const note = (label, { exp, mesos }) => add(section, 'p', [label,
      exp != null && 'EXP ' + delta(exp), mesos != null && 'Mesos ' + delta(mesos)].filter(Boolean).join(' · '));
    for (const entry of item.notes) note(reasons[entry.reason], entry);
    if (item.notes.length && (item.remaining.exp || item.remaining.mesos)) note('Sin clasificar', item.remaining);
  }
}
