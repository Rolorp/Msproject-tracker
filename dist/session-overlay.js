const PERCENT = new Intl.NumberFormat('es', { style: 'percent', maximumFractionDigits: 2 });

function age(seconds) {
  return seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min`;
}

function mount(doc) {
  doc.documentElement.lang = 'es';
  doc.title = 'MSproject · Sesión';
  const style = doc.createElement('link');
  style.rel = 'stylesheet';
  style.href = new URL('./session-overlay.css?v=0.10.1', import.meta.url).href;
  doc.head.append(style);
  doc.body.replaceChildren(doc.importNode(document.getElementById('overlay-template').content, true));
  const field = id => doc.getElementById(id);
  const set = (id, value) => {
    const node = field(id);
    if (node.textContent !== value) node.textContent = value;
  };
  return metrics => {
    const { expAge, mesosAge, verified, progress, warmupSeconds } = metrics;
    set('state', metrics.status);
    field('pause-notice').hidden = !metrics.pause;
    field('pause-notice').dataset.valid = String(!!metrics.pause?.valid);
    set('pause-notice', metrics.pause?.text ?? '');
    field('state').dataset.live = String(metrics.status === 'En vivo');
    field('state').title = metrics.detail;
    set('clock', metrics.time);
    set('exp', metrics.expRate ?? '—');
    set('exp-age', expAge == null ? 'EXP inicial' : expAge ? `Hace ${age(expAge)}` : 'Ahora');
    set('mesos', metrics.mesosRate ?? '—');
    const source = verified ? 'Inventario' : 'Estimado';
    set('source', mesosAge == null ? (metrics.mesosRate == null ? 'Sin lectura' : 'Sin avisos')
      : `${source} · ${mesosAge ? 'hace ' + age(mesosAge) : 'ahora'}`);
    field('source').title = mesosAge == null ? '' : verified ? 'Confirmado por inventario' : 'Estimado por avisos de recogida';
    set('level', `Nv. ${metrics.level}` + (progress == null ? '' : ` · ${PERCENT.format(progress)}`));
    const goal = expAge == null && metrics.remaining ? metrics.remaining : metrics.goal;
    set('goal', warmupSeconds ? `Calculando · ${warmupSeconds} s` : goal ?? 'Sin proyección');
    field('progress').hidden = progress == null;
    field('progress').value = progress ?? 0;
    field('progress').title = metrics.remaining ?? '';
  };
}

export function setupSessionOverlay() {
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
      child = compact ? window.open('', '_blank', 'popup,width=360,height=180')
        : await pip.requestWindow({ width: 360, height: 180 });
      if (!child || child.closed) throw new Error('Window unavailable');
      if (latest?.sessionId !== sessionId) return child.close();
      if (compact) child.opener = null;
      const render = mount(child.document);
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
  return metrics => {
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
