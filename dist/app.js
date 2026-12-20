import { hasEstimatedPause } from './pauses.js?v=0.11.2';
import { setupPauseView, readPauseNotes, preparePauseAdjustments, refreshPauseAdjustments, renderPauseResults } from './pause-view.js?v=0.11.2';
import { finishLevel, createSession, activeMilliseconds, returnToPause, stopSession, finishSession, fillSessionDetails, sameCharacterName, matchesCapture, MAX_LEVELS_PER_SESSION } from './session.js?v=0.11.2';
import { experienceToNext } from './experience.js?v=0.11.2';
import { saveProfile } from './profile.js?v=0.11.2';
import { emptyState, restoreState } from './state.js?v=0.11.2';
import { setupImageImport } from './ocr.js?v=0.11.2';
import { setupScreenCapture } from './screen-capture.js?v=0.11.2';
import { formatDuration } from './live-metrics.js?v=0.11.2';
import { setupSessionOverlay } from './session-overlay.js?v=0.11.2';
import { ATTRIBUTES, CHARACTER_FIELDS, COMBAT_FIELDS, PROGRESS_FIELDS } from './character-fields.js?v=0.11.2';
import { JOBS, profileClass, classLabel, validClass } from './jobs.js?v=0.11.2';

const STORAGE_KEY = 'msproject-tracker.v1';
const $ = id => document.getElementById(id);
const numberFormat = new Intl.NumberFormat('es', { maximumFractionDigits: 0 });
const dateFormat = new Intl.DateTimeFormat('es', { dateStyle: 'short', timeStyle: 'short' });
let state = emptyState();
let storageAvailable = true;
let selectedResultId = null;
let initializedFinishId = null;
let editingProfileId = null;
let editingProfileRevision = null;
let savingProfile = false;
const capturedInputs = new WeakMap();

function updateSpecializations(value = '', form = $('profile-form')) {
  const selector = form.elements.specialization;
  selector.replaceChildren(new Option('Sin especificar / primer avance', ''),
    ...(JOBS[form.elements.job.value] || []).map(name => new Option(name, name)));
  selector.value = (JOBS[form.elements.job.value] || []).includes(value) ? value : '';
}

function message(text) {
  $('message').textContent = text;
  $('message').hidden = !text;
}

function readState() {
  return restoreState(localStorage.getItem(STORAGE_KEY));
}

try {
  state = readState();
  const probe = `${STORAGE_KEY}.probe`;
  localStorage.setItem(probe, 'ok');
  localStorage.removeItem(probe);
} catch {
  storageAvailable = false;
  message('No se puede acceder a los datos guardados. Comprueba el almacenamiento del navegador antes de iniciar una sesión.');
}

async function updateState(change) {
  if (!storageAvailable) return false;
  const update = () => {
    const saved = readState();
    if (saved.revision !== state.revision) {
      state = saved;
      render();
      throw new Error('La sesión cambió en otra pestaña. Revisa los datos antes de continuar.');
    }
    const changed = change(state);
    if (changed === state) return true;
    const next = { ...changed, revision: state.revision + 1 };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    if (next.history[0]?.id !== state.history[0]?.id) selectedResultId = null;
    state = next;
    message('');
    render();
    return true;
  };
  try {
    if (navigator.locks) return await navigator.locks.request(STORAGE_KEY, update);
    return update();
  } catch (error) {
    message(`No se guardó el cambio. ${error.message}`);
    return false;
  }
}

function appendProfileRow(templateId, containerId, values = {}) {
  const row = $(templateId).content.firstElementChild.cloneNode(true);
  for (const input of row.querySelectorAll('input')) input.value = values[input.name] ?? '';
  row.querySelector('.remove-row').addEventListener('click', () => row.remove());
  $(containerId).append(row);
}

function editProfile(profile = null) {
  const form = $('profile-form');
  form.reset();
  editingProfileId = profile?.id ?? null;
  editingProfileRevision = profile?.revision ?? null;
  $('profile-form-title').textContent = profile ? `Editar ${profile.name}` : 'Nuevo personaje';
  $('sp-pools').replaceChildren();
  $('profile-skills').replaceChildren();
  if (profile) {
    const totals = Object.fromEntries(Object.entries(profile.attributeTotals || {}).map(([key, value]) => [`${key}Total`, value]));
    const fields = { ...profile, ...profileClass(profile), ...profile.attributes, ...profile.combat, ...profile.progress, ...totals };
    for (const control of form.elements) {
      if (control.name) control.value = fields[control.name] ?? '';
    }
    for (const pool of profile.spPools) {
      appendProfileRow('sp-pool-template', 'sp-pools', { poolName: pool.name, poolAvailable: pool.available });
    }
    for (const skill of profile.skills) {
      appendProfileRow('skill-template', 'profile-skills', { skillName: skill.name, skillRank: skill.rank, skillPool: skill.pool });
    }
  }
  updateSpecializations(profile ? profileClass(profile).specialization : '');
  $('profiles-panel').open = true;
  form.elements.name.focus();
}

function applySelectedProfile(fillProgress = false) {
  const profile = state.profiles.find(item => item.id === $('session-profile').value);
  const form = $('start-form');
  form.elements.character.readOnly = !!profile;
  form.elements.level.readOnly = !!profile;
  form.elements.job.disabled = !!profile;
  form.elements.specialization.disabled = !!profile;
  if (profile) {
    form.elements.character.value = profile.name;
    form.elements.level.value = profile.level;
    const { job, specialization } = profileClass(profile);
    form.elements.job.value = job;
    updateSpecializations(specialization, form);
    if (fillProgress) {
      form.elements.exp.value = profile.progress?.exp ?? '';
      form.elements.mesos.value = profile.progress?.mesos ?? '';
      for (const field of ['exp', 'mesos']) capturedInputs.set(form.elements[field], form.elements[field].value);
    }
  }
}

function renderProfiles() {
  const selector = $('session-profile');
  const selected = selector.value;
  const manual = document.createElement('option');
  manual.value = '';
  manual.textContent = 'Registro manual';
  selector.replaceChildren(manual);
  const list = $('profile-list');
  list.replaceChildren();
  $('profile-count').textContent = state.profiles.length ? `(${state.profiles.length})` : '';
  $('save-profile').disabled = !storageAvailable || savingProfile;
  for (const profile of state.profiles) {
    const option = document.createElement('option');
    option.value = profile.id;
    option.textContent = `${profile.name} · ${classLabel(profile)} · Nv. ${profile.level}`;
    selector.append(option);
    const item = document.createElement('div');
    item.className = 'profile-item';
    const summary = document.createElement('p');
    summary.textContent = `${profile.name} · ${classLabel(profile)} · Nv. ${profile.level} · ${profile.environment}`;
    const edit = document.createElement('button');
    edit.type = 'button';
    edit.className = 'secondary';
    edit.textContent = 'Editar';
    edit.setAttribute('aria-label', `Editar ${profile.name}`);
    edit.addEventListener('click', () => editProfile(profile));
    item.append(summary, edit);
    list.append(item);
  }
  selector.value = selected;
  applySelectedProfile();
}

function renderProfileSnapshot(profile) {
  $('result-profile').hidden = !profile;
  const list = $('result-profile-values');
  list.replaceChildren();
  if (!profile) return;
  const statFormat = new Intl.NumberFormat('es', { maximumFractionDigits: 4 });
  const known = value => value == null ? 'desconocido' : statFormat.format(value);
  const fields = [
    ['Personaje', `${profile.name} · ${classLabel(profile)} · Nv. ${profile.level}`],
    ['Contexto', [profile.region, profile.world, profile.environment, profile.patch || 'Parche sin registrar'].filter(Boolean).join(' · ')],
    ['Atributos', ATTRIBUTES.map(attribute => `${attribute.toUpperCase()} ${known(profile.attributeTotals?.[attribute])}`).join(' · ')],
    ['AP libres / Fame', `${known(profile.apAvailable)} / ${known(profile.fame)}`],
    ...PROGRESS_FIELDS.map(field => [field.label, known(profile.progress?.[field.key])]),
    ...COMBAT_FIELDS.map(field => [field.label, known(profile.combat[field.key])]),
    ['Equipo', profile.equipment || 'Sin registrar'],
    ['SP libres por avance', profile.spPools.map(pool => `${pool.name} ${known(pool.available)}`).join(' · ') || 'Sin registrar'],
    ['Habilidades', profile.skills.map(skill => `${skill.name} ${skill.rank}${skill.pool ? ` (${skill.pool})` : ''}`).join(' · ') || 'Sin registrar'],
    ['Procedencia', 'Registro manual. Validación de reglas pendiente.']
  ];
  for (const [label, value] of fields) {
    const term = document.createElement('dt');
    term.textContent = label;
    const description = document.createElement('dd');
    description.textContent = value;
    list.append(term, description);
  }
}

function updateClock() {
  $('timer').textContent = formatDuration(state.current ? activeMilliseconds(state.current, Date.now()) : 0);
}

function fillInitialValues(session) {
  const list = $('initial-values');
  list.replaceChildren();
  for (const [label, value] of [['Nivel inicial', session.initialLevel], ['EXP inicial', session.initialExp], ['Mesos iniciales', session.initialMesos]]) {
    const term = document.createElement('dt');
    term.textContent = label;
    const description = document.createElement('dd');
    description.textContent = numberFormat.format(value);
    list.append(term, description);
  }
}

function renderRequirements() {
  const container = $('level-requirements');
  const previous = new Map([...container.querySelectorAll('input')].map(input => [input.name, input.value]));
  container.replaceChildren();
  const finalLevel = Number($('finish-form').elements.level.value);
  const session = state.current;
  if (!session || !Number.isInteger(finalLevel) || finalLevel <= session.initialLevel) return;
  // Bound accidental input without asserting a game level cap.
  if (finalLevel - session.initialLevel > MAX_LEVELS_PER_SESSION) {
    message(`Revisa el nivel final. Puedes registrar hasta ${MAX_LEVELS_PER_SESSION} subidas de nivel por sesión.`);
    return;
  }
  for (let level = session.initialLevel; level < finalLevel; level += 1) {
    if (experienceToNext(level) !== undefined) continue;
    const label = document.createElement('label');
    label.textContent = `EXP para pasar del nivel ${level} al ${level + 1}`;
    const input = document.createElement('input');
    input.type = 'number';
    input.min = '1';
    input.step = '1';
    input.required = true;
    input.inputMode = 'numeric';
    input.name = `requirement-${level}`;
    input.value = previous.get(input.name) || '';
    label.append(input);
    container.append(label);
  }
}

function setCaptureField(control, value) {
  if (value === undefined || value === null || control.readOnly || control.disabled) return false;
  if (control.value !== '' && control.value !== capturedInputs.get(control)) return false;
  if (control.value !== String(value)) {
    control.value = value;
    control.dispatchEvent(new Event('input', { bubbles: true }));
  }
  capturedInputs.set(control, control.value);
  return true;
}

function applyScreenValues(values, identity = values) {
  const session = state.current;
  const form = $(session ? 'finish-form' : 'start-form');
  const expectedName = session?.character || (form.elements.character?.readOnly ? form.elements.character.value : '');
  const variant = expectedName && values.name && !sameCharacterName(values.name, expectedName);
  if (variant && (!session || !matchesCapture(session, { ...identity, name: values.name }))) {
    return 'El personaje leído es distinto del que figura en la sesión. Revisa la ventana compartida.';
  }
  const sessionDetails = values.mapConfirmed === false ? { ...values, map: undefined } : values;
  if (session && fillSessionDetails(session, sessionDetails) !== session) {
    updateState(current => {
      if (current.current?.id !== session.id) return current;
      const enriched = fillSessionDetails(current.current, sessionDetails);
      return enriched !== current.current ? { ...current, current: enriched } : current;
    });
  }
  if (session?.status === 'paused') {
    for (const key of ['level', 'exp', 'mesos']) setCaptureField($('pause-form').elements[key], values[key]);
  }
  if (session && session.status !== 'finishing') return '';
  if (session && variant) {
    const hint = $('finish-name-hint');
    hint.textContent = `La captura dice «${values.name}». Se mantiene «${expectedName}» en la sesión. Revisa los valores antes de guardar.`;
    hint.hidden = false;
  }
  if (!session) {
    setCaptureField(form.elements.character, values.name);
    if (values.mapConfirmed !== false) setCaptureField(form.elements.map, values.map);
    if (values.job && validClass(values.job, values.specialization)) {
      setCaptureField(form.elements.job, values.job);
      if (form.elements.job.value === values.job) setCaptureField(form.elements.specialization, values.specialization);
    }
  }
  if (values.level !== undefined && (form.elements.level.readOnly && Number(form.elements.level.value) !== values.level ||
      session && values.level < session.initialLevel)) {
    return 'El nivel leído no coincide con el perfil o con la sesión. Revisa el nivel antes de aplicar EXP y mesos.';
  }
  if (session && (values.exp != null || values.level != null)) {
    const level = finishLevel(session, screenCapture.progress?.(session.id), values);
    setCaptureField(form.elements.level, level ?? '');
  } else if (!session) {
    setCaptureField(form.elements.level, values.level);
  }
  for (const key of ['exp', 'mesos']) setCaptureField(form.elements[key], values[key]);
  return '';
}

function sessionCharacter(session) {
  const job = session.job || (session.characterSnapshot && profileClass(session.characterSnapshot).job);
  const specialization = session.specialization || session.characterSnapshot?.specialization;
  return [session.character || 'Sin personaje', job, specialization].filter(Boolean).join(' · ');
}

function showFormFeedback(form, text = '') {
  const feedback = $(`${form.id}-feedback`);
  feedback.textContent = text;
  feedback.hidden = !text;
}

const formatMetric = value => value == null ? 'Pendiente' : numberFormat.format(value);

function renderResults() {
  const result = state.history.find(session => session.id === selectedResultId) || state.history[0];
  $('results').hidden = !result;
  if (!result) return;
  const elapsed = $('time-basis').value === 'elapsed';
  $('result-exp').textContent = formatMetric(result.expGained);
  $('result-exp-rate').textContent = formatMetric(elapsed ? result.elapsedExpPerHour : result.expPerHour);
  $('result-mesos').textContent = formatMetric(result.netMesos);
  $('result-mesos-rate').textContent = formatMetric(elapsed ? result.elapsedMesosPerHour : result.mesosPerHour);
  $('result-duration').textContent = `${dateFormat.format(result.startedAt)} · Tiempo activo ${formatDuration(result.activeMs)} · Tiempo total ${formatDuration(result.elapsedMs)}` +
    (hasEstimatedPause(result) ? ' · Resultado estimado por datos de pausa' : '');
  renderPauseResults(result);
  renderProfileSnapshot(result.characterSnapshot);
}

function renderHistory() {
  $('history-count').textContent = state.history.length ? `${state.history.length} sesiones guardadas en este navegador` : 'Tus sesiones aparecerán aquí.';
  $('empty-history').hidden = state.history.length > 0;
  $('history-table').hidden = state.history.length === 0;
  $('export').disabled = state.history.length === 0;
  const body = $('history-body');
  body.replaceChildren();
  for (const session of state.history) {
    const row = document.createElement('tr');
    for (const value of [dateFormat.format(session.startedAt), session.map || 'Sin mapa', formatDuration(session.activeMs), formatMetric(session.expPerHour), formatMetric(session.mesosPerHour)]) {
      const cell = document.createElement('td');
      cell.textContent = value;
      row.append(cell);
    }
    const character = document.createElement('small');
    character.textContent = sessionCharacter(session) + (hasEstimatedPause(session) ? ' · Pausa estimada' : '');
    row.cells[0].append(character);
    const actionCell = document.createElement('td');
    const action = document.createElement('button');
    action.className = 'secondary';
    action.textContent = 'Ver resultado';
    action.setAttribute('aria-label', `Ver resultado de ${dateFormat.format(session.startedAt)}`);
    action.addEventListener('click', () => {
      selectedResultId = session.id;
      renderResults();
      $('results').scrollIntoView({ block: 'start' });
    });
    actionCell.append(action);
    row.append(actionCell);
    body.append(row);
  }
}

function render() {
  const session = state.current;
  const isFinishing = session?.status === 'finishing';
  $('start-form').hidden = !!session;
  $('start-form').querySelector('button[type="submit"]').disabled = !storageAvailable;
  $('running-info').hidden = !session || isFinishing;
  $('finish-form').hidden = !isFinishing;
  $('timer-controls').hidden = !session || isFinishing;
  pauseView.render(session);
  const statuses = { running: 'En curso', paused: 'En pausa', finishing: 'Finalizada' };
  $('status').textContent = statuses[session?.status] || 'Lista para empezar';
  $('running-heading').textContent = session?.status === 'paused' ? 'Sesión en pausa' : 'Sesión en curso';
  $('session-context').textContent = session
    ? [sessionCharacter(session), session.map || 'Sin mapa'].join(' · ')
    : 'Introduce tus valores actuales y pulsa Iniciar.';
  if (session) fillInitialValues(session);
  if (isFinishing && initializedFinishId !== session.id) {
    $('finish-name-hint').hidden = true;
    const form = $('finish-form');
    form.reset();
    form.elements.level.value = finishLevel(session, screenCapture.progress?.(session.id)) ?? '';
    form.elements.level.min = session.initialLevel;
    capturedInputs.set(form.elements.level, form.elements.level.value);
    showFormFeedback(form);
    renderRequirements();
    preparePauseAdjustments(session);
    initializedFinishId = session.id;
  }
  if (!isFinishing) initializedFinishId = null;
  renderProfiles();
  updateClock();
  renderHistory();
  renderResults();
  screenCapture.sync();
}

$('start-form').addEventListener('submit', event => {
  event.preventDefault();
  showFormFeedback(event.target);
  const data = Object.fromEntries(new FormData(event.target));
  updateState(current => {
    if (current.current) throw new Error('Ya tienes una sesión abierta.');
    const profile = current.profiles.find(item => item.id === $('session-profile').value) || null;
    return { ...current, current: createSession(data, Date.now(), crypto.randomUUID(), profile) };
  });
});

$('session-profile').addEventListener('change', () => applySelectedProfile(true));
$('capture-character').addEventListener('click', () => {
  $('profiles-panel').open = true;
  $('profile-form').querySelector('[data-ocr-form]').click();
});
$('new-profile').addEventListener('click', () => editProfile());
$('add-sp-pool').addEventListener('click', () => appendProfileRow('sp-pool-template', 'sp-pools'));
$('add-skill').addEventListener('click', () => appendProfileRow('skill-template', 'profile-skills'));
$('profile-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (savingProfile) return;
  const data = Object.fromEntries(new FormData(event.target));
  data.spPools = [...$('sp-pools').children].map(row => ({
    name: row.querySelector('[name="poolName"]').value,
    available: row.querySelector('[name="poolAvailable"]').value
  }));
  data.skills = [...$('profile-skills').children].map(row => ({
    name: row.querySelector('[name="skillName"]').value,
    rank: row.querySelector('[name="skillRank"]').value,
    pool: row.querySelector('[name="skillPool"]').value
  }));
  const id = editingProfileId || crypto.randomUUID();
  const expectedRevision = editingProfileRevision;
  savingProfile = true;
  $('save-profile').disabled = true;
  const saved = await updateState(current => ({
    ...current,
    profiles: saveProfile(current.profiles, data, id, Date.now(), expectedRevision)
  }));
  savingProfile = false;
  $('save-profile').disabled = !storageAvailable;
  if (saved) {
    editProfile(state.profiles.find(profile => profile.id === id));
    $('session-profile').value = id;
    applySelectedProfile(true);
    message('Personaje guardado. Puedes seleccionarlo al iniciar una sesión.');
  }
});

$('stop').addEventListener('click', () => {
  const endedAt = Date.now();
  updateState(current => ({ ...current, current: stopSession(current.current, endedAt) }));
});
$('continue').addEventListener('click', () => updateState(current => {
  const { level, exp, mesos } = Object.fromEntries(new FormData($('finish-form')));
  return { ...current, current: returnToPause(current.current, { level: exp === '' ? '' : level, exp, mesos }) };
}));

function resetSessionInputs() {
  const form = $('start-form');
  const { elements } = form;
  for (const field of ['exp', 'mesos']) elements[field].value = '';
  for (const field of ['character', 'job', 'specialization', 'map', 'level']) {
    const control = elements[field];
    if (!control.readOnly && !control.disabled && control.value === capturedInputs.get(control)) control.value = '';
  }
  updateSpecializations(elements.specialization.value, form);
}

$('cancel-session').addEventListener('click', async () => {
  const sessionId = state.current?.id;
  if (state.current?.status !== 'finishing') return;
  const discarded = await updateState(current => {
    if (current.current?.id !== sessionId || current.current.status !== 'finishing') return current;
    return { ...current, current: null };
  });
  if (discarded && !state.current && !state.history.some(session => session.id === sessionId)) {
    resetSessionInputs();
    message('Sesión descartada.');
  }
});

$('finish-form').elements.level.addEventListener('input', renderRequirements);
$('finish-form').addEventListener('input', event => {
  if (/^(level$|exp$|mesos$|requirement-)/.test(event.target.name)) refreshPauseAdjustments(state.current);
  screenCapture.refresh();
});
$('finish-form').addEventListener('submit', async event => {
  event.preventDefault();
  showFormFeedback(event.target);
  const data = Object.fromEntries(new FormData(event.target));
  const session = state.current;
  const form = event.target;
  if (session?.status !== 'finishing' || form.getAttribute('aria-busy') === 'true') return;
  const actions = [form.querySelector('[type="submit"]'), $('continue'), $('cancel-session')];
  form.setAttribute('aria-busy', 'true');
  for (const action of actions) action.disabled = true;
  screenCapture.refresh();
  try {
    data.pauseNotes = readPauseNotes();
    const pickupSummary = await screenCapture.getPickupSummary(session.id);
    const saved = await updateState(current => {
      if (current.current?.id !== session.id || current.current?.endedAt !== session.endedAt) return current;
      const completed = finishSession(current.current, { ...data, pickupSummary });
      return { ...current, current: null, history: [completed, ...current.history] };
    });
    if (saved && !state.current) resetSessionInputs();
  } finally {
    form.removeAttribute('aria-busy');
    for (const action of actions) action.disabled = false;
    screenCapture.refresh();
  }
});

for (const id of ['start-form', 'finish-form']) {
  const form = $(id);
  form.addEventListener('invalid', () => {
    const labels = { level: 'nivel', exp: 'EXP', mesos: 'mesos' };
    const missing = Object.keys(labels).filter(key => form.elements[key].validity.valueMissing);
    if (missing.length) showFormFeedback(form, `Faltan estos datos: ${missing.map(key => labels[key]).join(', ')}. Escríbelos en el formulario o vuelve a leer la ventana.`);
  }, true);
  form.addEventListener('input', () => showFormFeedback(form));
}
$('time-basis').addEventListener('change', renderResults);

function csvText(value) {
  const text = String(value ?? '');
  // Text from the user stays literal when a spreadsheet opens the CSV.
  const escaped = /^[=+\-@\t\r\n]/.test(text) ? `'${text}` : text;
  return `"${escaped.replaceAll('"', '""')}"`;
}

$('export').addEventListener('click', () => {
  const headers = ['id', 'inicio', 'fin', 'personaje', 'mapa', 'nivel_inicial', 'nivel_final', 'exp_inicial', 'exp_final', 'exp_requerida_por_nivel_manual', 'mesos_iniciales', 'mesos_finales', 'depositos_externos', 'retiros_externos', 'coste_consumibles_inventario', 'segundos_activos', 'segundos_totales', 'exp_ganada', 'mesos_netos', 'exp_h_activa', 'mesos_h_activa', 'exp_h_total', 'mesos_h_total', 'perfil_id', 'perfil_al_inicio_json', 'job', 'especializacion',
    'numero_pausas', 'segundos_pausa', 'exp_pausa', 'mesos_pausa', 'exp_global', 'mesos_globales', 'estado_pausas', 'pausas_json'];
  const rows = state.history.map(session => [
    csvText(session.id), csvText(new Date(session.startedAt).toISOString()), csvText(new Date(session.endedAt).toISOString()),
    csvText(session.character), csvText(session.map), session.initialLevel, session.finalLevel,
    session.initialExp, session.finalExp, csvText(JSON.stringify(session.expRequirements)),
    session.initialMesos, session.finalMesos, session.externalDeposits, session.externalWithdrawals, session.inventoryCost,
    session.activeMs / 1000, session.elapsedMs / 1000, session.expGained, session.netMesos,
    session.expPerHour, session.mesosPerHour, session.elapsedExpPerHour, session.elapsedMesosPerHour,
    csvText(session.profileId), csvText(JSON.stringify(session.characterSnapshot ?? null)), csvText(session.job), csvText(session.specialization),
    session.pauses?.length, session.pauseTotals && session.pauseTotals.ms / 1000, session.pauseTotals?.exp, session.pauseTotals?.mesos,
    session.rawExp, session.rawMesos, !session.pauseTotals ? 'sin_registro'
      : session.pauseTotals.exp == null || session.pauseTotals.mesos == null ? 'pendiente' : hasEstimatedPause(session) ? 'estimado' : 'completo',
    csvText(session.pauses && JSON.stringify(session.pauses))
  ].join(','));
  const blob = new Blob(['\uFEFF', headers.join(','), '\r\n', rows.join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `msproject-sesiones-${new Date().toISOString().slice(0, 10)}.csv`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

window.addEventListener('storage', event => {
  if (event.key !== STORAGE_KEY) return;
  try {
    state = readState();
    render();
    message('Sesión actualizada desde otra pestaña.');
  } catch {
    storageAvailable = false;
    message('No se pudo leer el cambio de otra pestaña. Recarga para revisar el almacenamiento.');
  }
});

function appendNumericFields(fields, containerId) {
  for (const field of fields) {
    const label = document.createElement('label');
    label.textContent = field.label;
    const input = document.createElement('input');
    input.type = 'number';
    input.name = field.key;
    input.min = field.min ?? 0;
    input.step = field.type === 'decimal' ? 'any' : '1';
    input.inputMode = field.type === 'decimal' ? 'decimal' : 'numeric';
    label.append(input);
    $(containerId).append(label);
  }
}

appendNumericFields([...PROGRESS_FIELDS, ...CHARACTER_FIELDS.filter(field => ['fame', 'apAvailable'].includes(field.key))], 'profile-progress-fields');
appendNumericFields(CHARACTER_FIELDS.filter(field => ATTRIBUTES.some(key => field.key === `${key}Total`)), 'profile-attribute-fields');
appendNumericFields(COMBAT_FIELDS.filter(field => field.key !== 'weaponAttack'), 'profile-combat-fields');
const startForm = $('start-form');
startForm.elements.job.append(...Object.keys(JOBS).map(job => new Option(job, job)));
startForm.elements.job.addEventListener('input', () => updateSpecializations(startForm.elements.specialization.value, startForm));
setupImageImport(applyScreenValues);
const pauseView = setupPauseView(() => state.current, updateState, session => screenCapture.pauseEstimate?.(session));
const updateOverlay = setupSessionOverlay(pauseView.attachOverlay);
const screenCapture = setupScreenCapture(() => state.current, applyScreenValues, metrics => {
  pauseView.checking(metrics?.checkingPause);
  updateOverlay(metrics, state.current);
}, pauseView.onRead);
$('profile-form').elements.job.addEventListener('input', () => updateSpecializations($('profile-form').elements.specialization.value));
render();
setInterval(updateClock, 250);
setInterval(screenCapture.refresh, 1000);
