import { formatDuration } from './live-metrics.js?v=0.11.2';

const NUMBER = new Intl.NumberFormat('es');
const PERCENT = new Intl.NumberFormat('es', { style: 'percent', maximumFractionDigits: 2 });

function age(seconds) {
  return seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min`;
}

function mount(doc, attachControls) {
  doc.documentElement.lang = 'es';
  doc.title = 'MSproject · Sesión';
  const style = doc.createElement('link');
  style.rel = 'stylesheet';
  style.href = new URL('./session-overlay.css?v=0.11.2', import.meta.url).href;
  doc.head.append(style);
  doc.body.replaceChildren(doc.importNode(document.getElementById('overlay-template').content, true));
  attachControls(doc);
  const field = id => doc.getElementById(id);
  const set = (id, value) => {
    const node = field(id);
    if (node.textContent !== value) node.textContent = value;
  };
  const form = document.getElementById('finish-form');
  const confirm = field('confirm-discard');
  const save = field('overlay-save');
  const back = field('overlay-back');
  const discard = field('overlay-discard');
  const busy = () => form.hidden || form.getAttribute('aria-busy') === 'true';
  save.onclick = () => {
    if (!busy() && confirm.hidden) form.requestSubmit();
  };
  back.onclick = () => {
    if (!busy() && confirm.hidden) document.getElementById('continue').click();
  };
  function askDiscard(ask) {
    confirm.hidden = !ask;
    renderFinish();
    (ask ? field('discard-no') : discard).focus();
  }
  discard.onclick = () => askDiscard(true);
  field('discard-no').onclick = () => askDiscard(false);
  field('discard-yes').onclick = () => {
    if (!busy() && !confirm.hidden) document.getElementById('cancel-session').click();
  };

  function renderFinish() {
    const { level, exp, mesos } = form.elements;
    const value = input => input.value === '' ? '—' : NUMBER.format(input.valueAsNumber);
    const ready = form.matches(':valid');
    const error = document.getElementById('message');
    const prompt = busy() ? 'Guardando…'
      : !error.hidden ? error.textContent
      : mesos.value === '' ? 'Abre el inventario para confirmar los mesos finales o escríbelos en el tracker.'
      : level.value === '' ? 'Falta confirmar el nivel final. Deja visible el nivel o escríbelo en el tracker.'
      : exp.value === '' ? 'Falta la EXP final. Deja visible la barra o completa el dato en el tracker.'
      : !ready ? 'Revisa los datos pendientes en el tracker.' : '✓ Datos finales listos para guardar';
    set('finish-prompt', prompt);
    field('finish-prompt').dataset.ready = String(ready && error.hidden && !busy());
    set('finish-values', 'Nv. ' + value(level) + ' · EXP ' + value(exp) + ' · Mesos ' + value(mesos));
    back.disabled = discard.disabled = busy() || !confirm.hidden;
    save.disabled = !ready || back.disabled;
  }

  return metrics => {
    field('overlay-live').hidden = !!metrics.finishing;
    field('overlay-finish').hidden = field('finish-review').hidden = !metrics.finishing;
    if (!metrics.finishing) confirm.hidden = true;
    const { expAge, mesosAge, verified, progress, warmupSeconds } = metrics;
    set('state', metrics.status);
    field('state').dataset.live = String(metrics.status === 'En vivo');
    field('state').title = metrics.detail;
    set('clock', metrics.time);
    if (metrics.finishing) return renderFinish();
    set('exp', metrics.expRate ?? '—');
    set('exp-age', metrics.estimatedExp ? 'Pausa estimada' : expAge == null ? 'EXP inicial' : expAge ? `Hace ${age(expAge)}` : 'Ahora');
    set('mesos', metrics.mesosRate ?? '—');
    const source = metrics.estimatedBreak ? 'Pausa estimada' : verified ? 'Inventario' : 'Estimado';
    set('source', mesosAge == null ? (metrics.mesosRate == null ? 'Sin lectura' : 'Sin avisos')
      : `${source} · ${mesosAge ? 'hace ' + age(mesosAge) : 'ahora'}`);
    field('source').title = metrics.estimatedBreak ? 'Saldo inicial de pausa estimado' : mesosAge == null ? '' : verified ? 'Confirmado por inventario' : 'Estimado por avisos de recogida';
    set('level', `Nv. ${metrics.level}` + (progress == null ? '' : ` · ${PERCENT.format(progress)}`));
    const goal = expAge == null && metrics.remaining ? metrics.remaining : metrics.goal;
    set('goal', warmupSeconds ? `Calculando · ${warmupSeconds} s` : goal ?? 'Sin proyección');
    field('progress').hidden = progress == null;
    field('progress').value = progress ?? 0;
    field('progress').title = metrics.remaining ?? '';
  };
}

export function setupSessionOverlay(attachControls) {
  const controls = document.getElementById('overlay-controls');
  const button = document.getElementById('overlay-toggle');
  const hint = document.getElementById('overlay-hint');
  const pip = window.documentPictureInPicture;
  let compact = !pip?.requestWindow;
  let latest = null;
  let view = null;

  function showButton(message = '') {
    button.querySelector('span').textContent = view ? 'Cerrar overlay' : compact ? 'Abrir ventana compacta' : 'Abrir overlay';
    hint.textContent = message || (compact ? 'La ventana normal puede quedar detrás del juego.' : '');
    hint.hidden = !hint.textContent;
  }

  function close() {
    const child = view?.child;
    view = null;
    child?.close();
    showButton();
  }

  button.addEventListener('click', async () => {
    if (view) return close();
    if (!latest || button.disabled) return;
    button.disabled = true;
    const sessionId = latest.sessionId;
    let child;
    try {
      // Both APIs require a user gesture. Never open a popup automatically on denial.
      child = compact ? window.open('', '_blank', 'popup,width=380,height=218')
        : await pip.requestWindow({ width: 380, height: 218 });
      if (!child || child.closed) throw new Error('Window unavailable');
      if (latest?.sessionId !== sessionId) return child.close();
      if (compact) child.opener = null;
      const render = mount(child.document, attachControls);
      render(latest);
      view = { child, render };
      child.addEventListener('pagehide', () => {
        if (view?.child !== child) return;
        view = null;
        showButton();
      }, { once: true });
      showButton();
    } catch {
      child?.close();
      view = null;
      const message = compact ? 'Permite las ventanas emergentes para este sitio y vuelve a intentarlo.'
        : 'No se pudo abrir el overlay. Puedes probar la ventana compacta sin fijarla encima.';
      compact = true;
      showButton(message);
    } finally {
      button.disabled = false;
    }
  });

  showButton();
  window.addEventListener('pagehide', close);
  return (metrics, session) => {
    if (session?.status === 'finishing') {
      metrics = { sessionId: session.id, finishing: true, time: formatDuration(session.activeMs), status: 'Al terminar', detail: 'Cronómetro detenido' };
    }
    controls.hidden = !metrics;
    if (metrics?.sessionId !== latest?.sessionId) close();
    latest = metrics;
    if (!view) return;
    if (view.child.closed) return close();
    try {
      view.render(metrics);
    } catch {
      // A popup can navigate or reload independently of the capture loop.
      close();
      showButton('El overlay se cerró. Puedes volver a abrirlo sin interrumpir la sesión.');
    }
  };
}
