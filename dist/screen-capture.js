import { boundaryKey, boundaryPoint, complete, openPause, resuming, OPENING_WINDOW_MS } from './pauses.js?v=0.11.2';
import { recognizeSessionFrame, isWalletVisible } from './ocr-image.js?v=0.11.2';
import { createOcrWorker } from './ocr-worker.js?v=0.11.2';
import { confirmedProgress, tableLevelReading, freshFinishReading, recordLiveProgress, recordScreenProgress, sameCharacterName, matchesCapture } from './session.js?v=0.11.2';
import { setupCaptureZones } from './screen-zones.js?v=0.11.2';
import { liveMetrics, STALE_AFTER } from './live-metrics.js?v=0.11.2';
import { pickupRegions } from './pickup-log.js?v=0.11.2';
import { setupPickupCapture } from './pickup-capture.js?v=0.11.2';

const INTERVAL = 3500;
const FINAL_BALANCE_INTERVAL = 2500;
const INVENTORY_RETRY = 10000;
const MAP_INTERVAL = 12000;
const FRAME_RETRY_DELAY = 600;
const OCR_IDLE_LIMIT = 20000;
const OCR_FRAME_LIMIT = 40000;
const FORMAT = new Intl.NumberFormat('es', { maximumFractionDigits: 2 });
const TIME = new Intl.DateTimeFormat('es', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

function retainIdentity(previous, reading) {
  if (!previous || previous.name && reading.name && !sameCharacterName(previous.name, reading.name)) return reading;
  return { ...reading, name: reading.name ?? previous.name, job: reading.job ?? previous.job,
    specialization: reading.specialization ?? (!reading.job || reading.job === previous.job ? previous.specialization : undefined) };
}

function retainRetry(previous, reading, forReview) {
  if (!previous || previous.name && reading.name && !sameCharacterName(previous.name, reading.name)) return reading;
  const retained = retainIdentity(previous, reading);
  retained.mapVisible ||= previous.mapVisible;
  if (!reading.map) {
    retained.map = previous.map;
    retained.mapConfirmed = previous.mapConfirmed;
  }
  // An initial retry can skip an already confirmed balance. Preserve its
  // original age and never feed a previous balance into live accounting.
  if (!forReview) return retained;
  if (!reading.levelMatches || reading.levelMatches.includes(previous.level)) retained.level ??= previous.level;
  if (reading.mesos === undefined && previous.mesos !== undefined) {
    retained.mesos = previous.mesos;
    retained.inventory = previous.inventory;
    retained.balanceCapturedAt = previous.balanceCapturedAt;
  }
  return retained;
}

export function setupScreenCapture(getSession, applyValues, onMetrics, onBoundary) {
  const $ = id => document.getElementById(id);
  const panel = $('screen-capture');
  if (!navigator.mediaDevices?.getDisplayMedia) {
    const refresh = () => onMetrics(liveMetrics(getSession()));
    return { sync: refresh, refresh, getPickupSummary: async () => null };
  }

  const share = $('screen-share');
  const stop = $('screen-stop');
  const read = $('screen-read');
  const saveFrame = $('screen-save-frame');
  const markZones = $('screen-mark-zones');
  const status = $('screen-status');
  const finalMesos = $('finish-form').elements.mesos;
  const finalExp = $('finish-form').elements.exp;
  const finalLevel = $('finish-form').elements.level;
  const missingProgress = () => finalExp.value === '' || finalLevel.value === '';
  const finalMesosStatus = $('finish-mesos-status');
  const pickups = setupPickupCapture(refresh, () => {
    const current = connection;
    if (!current?.ready || getSession()?.status !== 'running') return;
    // Reopening is an edge, not a periodic signal. A retry may still be
    // searching the preceding frame with the wallet closed. Yield at its
    // next cancellation check and reuse the same worker for a fresh frame.
    if (current.reading) current.walletReadQueued = true;
    else scheduleWalletRead(current);
  });
  let connection = null;
  let permissionRequest = null;
  let previousSession = null;
  let review = null;
  let live = {};
  let diagnosis = null;
  let latestReading = null;
  let finalConflict = '';
  let notice = 'Selecciona la ventana de MapleStory. Abre el inventario al tomar los valores iniciales y finales.';
  const captureZones = setupCaptureZones(() => connection?.frame, () => {
    if (connection) {
      connection.detailsRead = false;
      connection.specializationAttempts = 0;
    }
    takeReading(connection, getSession()?.status !== 'running', true);
  });
  const wantsFinalBalance = () => !finalConflict && getSession()?.status === 'finishing' && finalMesos.value === '';

  function stamp(value) {
    if (!value) return '';
    const stale = !connection || Date.now() - value.capturedAt > STALE_AFTER;
    return `Última lectura ${TIME.format(value.capturedAt)}${stale ? ' · desactualizada' : ''}`;
  }

  function renderDiagnostics(tracking) {
    const age = capturedAt => Math.max(0, Math.floor((Date.now() - capturedAt) / 1000));
    const detectedExp = diagnosis?.expSource && (!tracking || live.exp?.capturedAt === diagnosis.capturedAt);
    const balanceAt = diagnosis?.balanceCapturedAt ?? diagnosis?.capturedAt;
    const expText = detectedExp
      ? `Barra inferior${diagnosis.expMarked ? ' · zona marcada' : ''} · EXP leída hace ${age(diagnosis.capturedAt)} s`
      : tracking && live.exp ? `Última EXP confirmada ${FORMAT.format(live.exp.value)} · hace ${age(live.exp.capturedAt)} s`
      : 'Número de EXP pendiente · comprueba la barra o pulsa Marcar zonas';
    const checkingPause = diagnosis?.pendingBoundary && diagnosis.pendingBoundary === boundaryKey(getSession());
    const confirming = tracking && (live.pendingWallet || checkingPause);
    const mesosText = checkingPause && diagnosis.reviewWallet ? 'Saldo inusual · abre el inventario o completa los mesos a mano'
      : checkingPause ? 'Verificando el saldo de la pausa · mantén abierto el inventario'
      : confirming ? 'Verificando saldo · se mantiene la estimación' : diagnosis?.inventory === 'read'
      ? `Saldo leído hace ${age(balanceAt)} s`
      : diagnosis?.inventory === 'pending' ? (connection?.reading && !diagnosis?.interrupted
        ? 'Buscando saldo…' : 'Saldo pendiente · lectura interrumpida')
      : diagnosis?.inventory === 'unreadable'
        ? 'Casilla localizada · cifra sin confirmar'
        : diagnosis?.inventory === 'deferred' ? 'Esperando la próxima búsqueda de saldo' : 'Pendiente · abre el inventario';
    const windowText = permissionRequest ? 'Esperando permiso' : !connection ? 'Sin compartir'
      : connection.frameState === 'received' ? `Imagen recibida · ${connection.video.videoWidth} × ${connection.video.videoHeight}`
      : connection.frameState === 'blank' ? 'Imagen oscura · comprueba la ventana del juego'
      : connection.frameState === 'waiting' ? 'Sin imagen nueva' : 'Esperando imagen';
    const recent = capturedAt => !!connection && capturedAt !== undefined && Date.now() - capturedAt <= STALE_AFTER;
    const previous = reading => reading ? ` · última lectura hace ${age(reading.capturedAt)} s` : '';
    const details = connection?.details;
    const location = connection?.location;
    const identity = [details?.name, details?.job, details?.specialization].filter(Boolean).join(' · ');
    const missing = [!details?.name && 'nombre', !details?.job && 'job',
      details?.job && diagnosis?.level >= 30 && !details.specialization && 'especialización'].filter(Boolean).join(', ');
    const characterText = identity ? [identity, missing && `Pendiente ${missing}`].filter(Boolean).join(' · ')
      : connection ? 'Pendiente · deja visible la barra inferior o marca Nombre y clase' : 'Pendiente de captura';
    for (const [id, text, ready] of [
      ['capture-window-state', windowText, connection?.frameState === 'received'],
      ['capture-exp-state', connection ? expText : 'Pendiente de captura', !!detectedExp && recent(diagnosis.capturedAt)],
      ['capture-mesos-state', (connection ? mesosText : 'Pendiente de captura') + (tracking && diagnosis?.inventory !== 'read' ? previous(live.mesos) : ''), !confirming && diagnosis?.inventory === 'read' && recent(balanceAt)],
      ['capture-character-state', characterText, !!identity && !missing],
      ['capture-map-state', location?.map
        ? (location.mapConfirmed ? location.map : `Por confirmar · ${location.map}`)
        : location?.mapVisible ? 'Minimapa detectado · nombre pendiente'
          : connection ? 'Opcional · abre el minimapa' : 'Pendiente de captura', !!location?.mapConfirmed]
    ]) {
      const field = $(id);
      if (field.textContent !== text) field.textContent = text;
      field.dataset.ready = String(!!ready);
    }
    $('capture-mesos-state').title = diagnosis?.balanceMs === undefined ? '' :
      [diagnosis.balanceSource, `${diagnosis.balanceAttempts} recortes`, `${diagnosis.balanceMs} ms`].filter(Boolean).join(' · ');
  }

  function refresh() {
    const session = getSession();
    const readable = !!connection?.ready;
    const pickupVideo = readable && connection.pickupResolution === `${connection.video.videoWidth}x${connection.video.videoHeight}`
      ? connection.video : null;
    pickups.sync(session, pickupVideo, connection?.pickupRegions);
    const metrics = liveMetrics(session, {
      live, connected: !!connection, pickedUp: session && pickups.snapshot(session.id),
      earnings: session && pickups.earnings(session.id)
    });
    share.hidden = !!connection;
    share.disabled = !!permissionRequest;
    stop.hidden = !connection && !permissionRequest;
    read.hidden = !readable || session?.status === 'paused';
    read.disabled = !!connection?.reading;
    read.textContent = metrics ? 'Leer ahora' : 'Leer valores';
    saveFrame.hidden = !connection?.frame;
    markZones.hidden = !connection?.frame;
    $('screen-review').hidden = !!metrics || !review;
    $('screen-live').hidden = !metrics || (!connection && !live.exp && !live.mesos && metrics.mesosAge == null);

    if (status.textContent !== notice) status.textContent = notice;
    const balancePrompt = finalConflict || (wantsFinalBalance() ? connection
      ? 'Leyendo… Abre el inventario para capturar el saldo.' : 'Comparte la ventana o escribe el saldo final.' : '');
    if (finalMesosStatus.textContent !== balancePrompt) finalMesosStatus.textContent = balancePrompt;
    finalMesosStatus.hidden = !balancePrompt;
    renderDiagnostics(!!metrics);

    if (!metrics && review) {
      const { values, capturedAt } = review;
      const progress = values.exp === undefined ? 'EXP pendiente' : `EXP ${FORMAT.format(values.exp)}`;
      $('screen-review').textContent = [
        values.name,
        values.job,
        values.specialization,
        values.map,
        values.level === undefined ? 'Nivel pendiente' : `Nv. ${values.level}`,
        progress,
        values.mesos === undefined ? 'Saldo pendiente' : `${FORMAT.format(values.mesos)} mesos`,
        stamp({ capturedAt })
      ].filter(Boolean).join(' · ');
    }
    if (metrics) {
      const { exp, mesos } = live;
      const { warmupSeconds, expRate, mesosRate, projection: text } = metrics;
      $('screen-exp').textContent = exp ? [
        exp.level ? `Nv. ${exp.level}` : 'Nivel sin confirmar',
        FORMAT.format(exp.value),
        expRate === null ? null : `${expRate} EXP/h`
      ].filter(Boolean).join(' · ') : 'Pendiente';
      const projection = $('screen-exp-projection');
      if (projection.textContent !== text) projection.textContent = text;
      projection.hidden = !text;
      $('screen-exp-time').textContent = [
        exp && stamp(exp),
        metrics.estimatedExp && 'EXP/h estimada por pausa',
        live.pendingLevel && 'Confirmando cambio de nivel',
        !warmupSeconds && exp?.rate === null && exp.level > session.initialLevel && 'EXP/h pendiente · revisa los valores al finalizar'
      ].filter(Boolean).join(' · ');
      $('screen-wallet-label').textContent = metrics.walletVerified ? 'Saldo confirmado' : 'Saldo estimado';
      $('screen-mesos').textContent = FORMAT.format(metrics.wallet);
      $('screen-mesos-time').textContent = metrics.walletVerified ? stamp(mesos) : 'Estimación · abre el inventario para confirmar';
      const rateText = mesosRate === null ? '' : ` · ${mesosRate} mesos/h`;
      $('screen-pickups').textContent = metrics.gained + rateText;
      const source = metrics.gained === 'Pendiente' ? 'Revisa la pausa al finalizar' : metrics.estimatedBreak ? 'Estimado por pausa' : metrics.verified ? 'Confirmado por inventario' : 'Estimado por avisos';
      $('screen-pickups-status').textContent = [source, metrics.detail, warmupSeconds && 'La tasa aparece al minuto activo'].filter(Boolean).join(' · ');
    }
    if (metrics && diagnosis?.pendingBoundary && diagnosis.pendingBoundary === boundaryKey(session)) {
      metrics.checkingPause = diagnosis.reviewWallet ? '⚠ Saldo inusual · revisa el inventario o completa los datos'
        : 'Verificando saldo · mantén abierto el inventario';
    }
    onMetrics(metrics);
  }

  function applyReview(values, capturedAt, reused = false) {
    review = { values, capturedAt };
    const conflict = applyValues(values);
    const finishing = getSession()?.status === 'finishing';
    if (finishing) finalConflict = conflict;
    const messages = [];
    if (values.levelSource === 'table') messages.push(values.resetCandidate
      ? 'Nivel verificado tras el reinicio de la barra de EXP.'
      : 'Nivel verificado con la EXP y el porcentaje en dos fotogramas.');
    if (!getSession() && values.level == null && $('start-form').elements.level.value === '') {
      const reason = values.levelMatches?.length > 1 ? 'La EXP coincide con varios niveles.' : 'Nivel pendiente.';
      messages.push(reason + ' Deja visible el nivel o escríbelo manualmente.');
    }
    if (finishing && finalLevel.value === '') {
      messages.push('Nivel final pendiente. Deja visible el nivel o escríbelo antes de guardar.');
    }
    if (finishing && finalExp.value === '') {
      messages.push('EXP pendiente. Mantén visible la barra inferior o completa la cifra manualmente.');
    }
    if (finishing && finalMesos.value === '') {
      messages.push('Abre el inventario para que el tracker lea los mesos automáticamente.');
    }
    if (!finishing && values.map === undefined) messages.push(values.mapVisible
      ? 'Si el nombre sigue pendiente, puedes marcar el texto en Marcar zonas.'
      : 'Para leer la ubicación, abre el minimapa o marca su texto si ya está visible.');
    const populated = ['level', 'exp', 'mesos', 'name', 'job', 'map'].some(field => values[field] !== undefined);
    const interrupted = diagnosis?.timedOut ? 'Se agotó el tiempo de lectura. Los datos encontrados ya están en el formulario.'
      : diagnosis?.interrupted ? 'La lectura se interrumpió. Los datos encontrados ya están en el formulario.' : '';
    notice = conflict || [reused ? 'Valores finales rellenados con la última lectura.' : interrupted ||
      (populated ? 'Valores detectados en el formulario.' : 'No se detectaron valores en esta lectura.'), ...messages].join(' ');
  }

  function disconnect(text = 'Captura detenida.') {
    permissionRequest = null;
    const current = connection;
    connection = null;
    finalConflict = '';
    diagnosis = null;
    latestReading = null;
    if (current) {
      clearTimeout(current.timer);
      current.stream.getTracks().forEach(track => track.stop());
      current.video.srcObject = null;
      if (current.frame) current.frame.width = current.frame.height = 1;
      current.worker?.terminate();
    }
    notice = text;
    refresh();
  }

  function wantsBoundary(session) {
    const item = openPause(session);
    return session?.status === 'paused' && item && !item.late && !complete(boundaryPoint(item));
  }

  // Rebuild progress after reload or resume from the accepted boundary.
  // Never feed the in-progress return reading into active rates.
  function restoreBoundary(session) {
    const item = session.pauses?.at(-1);
    if (!item || session.status === 'finishing') return;
    const point = openPause(session) ? item.before : item.after;
    const at = item.endedAt ?? item.startedAt;
    const values = { mesos: point.mesos };
    if (point.level != null && point.exp != null) {
      values.exp = point.exp;
      values.level = point.level;
    }
    const progress = recordLiveProgress({ ...live, level: values.level ?? live.level }, values, session, at);
    if (values.exp != null) progress.exp.capturedAt = point.evidence.exp.at;
    if (values.mesos != null) progress.mesos.capturedAt = point.evidence.mesos.at;
    if (values.mesos != null) progress.walletUncertain = point.evidence.mesos.source === 'estimate';
    delete progress.pendingWallet;
    live = progress;
  }

  function scheduleWalletRead(current) {
    // Let the displayed video catch up with the incoming track before OCR.
    clearTimeout(current.timer);
    current.timer = setTimeout(() => takeReading(current), 100);
  }

  function schedule(current) {
    if (!current?.ready || connection !== current) return;
    clearTimeout(current.timer);
    if (getSession()?.status === 'running') {
      const elapsed = Date.now() - (current.attemptedAt ?? Date.now());
      current.timer = setTimeout(() => takeReading(current), Math.max(400, INTERVAL - elapsed));
    } else if (wantsBoundary(getSession())) {
      current.timer = setTimeout(() => takeReading(current), FRAME_RETRY_DELAY);
    } else if (!finalConflict && getSession()?.status === 'finishing' && missingProgress() && current.expRetries < 2) {
      // A balance-only retry cannot recover a missed level or EXP reading.
      current.timer = setTimeout(() => {
        if (!missingProgress()) return schedule(current);
        current.expRetries++;
        takeReading(current, true);
      }, FRAME_RETRY_DELAY);
    } else if (wantsFinalBalance()) {
      current.timer = setTimeout(() => takeReading(current, true, false, null, true), FINAL_BALANCE_INTERVAL);
    }
  }

  async function takeReading(current, forReview = false, force = false, previousReading = null, balanceOnly = false) {
    if (!current?.ready || current !== connection || balanceOnly && !wantsFinalBalance()) return;
    if (current.reading) {
      if (forReview) current.reviewQueued = true;
      return;
    }
    clearTimeout(current.timer);
    const session = getSession();
    const phase = session?.status;
    const key = boundaryKey(session);
    if (phase === 'paused' && !wantsBoundary(session)) return;
    if (key) {
      if (current.boundaryKey !== key) {
        current.boundaryKey = key;
        current.boundaryProgress = live;
        current.boundaryAttempts = 0;
      }
      const point = boundaryPoint(openPause(session));
      balanceOnly = point.exp != null && point.level != null;
      current.boundaryAttempts++;
    }
    const readDetails = !balanceOnly && (key ? current.boundaryAttempts === 1 : forReview || force || !current.detailsRead);
    const previousDetails = current.details;
    const currentPhase = () => {
      const active = getSession();
      return connection === current && active?.id === session?.id && active?.status === phase &&
        active?.endedAt === session?.endedAt && active?.resumedAt === session?.resumedAt &&
        boundaryKey(active) === key && (!key || wantsBoundary(active));
    };
    if (!key && (forReview ? phase === 'running' : phase !== 'running')) return;
    current.attemptedAt = Date.now();
    const { video, track } = current;
    if (track.muted || track.readyState !== 'live' || video.readyState < 2 || !video.videoWidth ||
        (!forReview && !force && video.currentTime === current.lastVideoTime)) {
      current.frameState = 'waiting';
      notice = 'Sin imagen nueva. Mantén visible el juego y comprueba la ventana compartida.';
      refresh();
      schedule(current);
      return;
    }

    current.reading = true;
    current.lastVideoTime = video.currentTime;
    // The playback clock can advance while the same image is still displayed.
    const frameNumber = video.getVideoPlaybackQuality?.().totalVideoFrames || current.lastVideoTime;
    if (key) notice = 'Validando los datos de la pausa…';
    else if (balanceOnly) notice = 'Buscando el saldo final con el cronómetro detenido…';
    else if (previousReading) notice = 'Reintentando los campos pendientes…';
    else if (forReview) notice = phase === 'finishing' ? 'Leyendo valores finales con el cronómetro detenido…' : 'Leyendo los valores de la ventana…';
    else if (readDetails) notice = 'Leyendo el personaje y el mapa…';
    refresh();
    const capturedAt = Date.now();
    const liveBeforeFrame = live;
    const levelBaseline = session && confirmedProgress(session, key ? current.boundaryProgress : liveBeforeFrame);
    let timeout;
    let timedOut = false;
    let retry;
    try {
      const canvas = document.createElement('canvas');
      const scale = Math.min(1, 3840 / Math.max(video.videoWidth, video.videoHeight));
      canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
      canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
      const context = canvas.getContext('2d', { willReadFrequently: true });
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      const frame = context.getImageData(0, 0, canvas.width, canvas.height);
      canvas.captureResolution = `${video.videoWidth}x${video.videoHeight}`;
      if (current.frame) current.frame.width = current.frame.height = 1;
      current.frame = canvas;
      let light = false;
      for (let y = 0; y < frame.height && !light; y += 8) {
        for (let x = 0; x < frame.width && !light; x += 8) {
          const pixel = (y * frame.width + x) * 4;
          light = Math.max(frame.data[pixel], frame.data[pixel + 1], frame.data[pixel + 2]) > 35;
        }
      }
      current.frameState = light ? 'received' : 'blank';
      if (!light) {
        diagnosis = null;
        notice = 'Mantén el juego visible y comprueba la ventana compartida.';
        return;
      }

      const zones = captureZones.forFrame(frame, canvas.captureResolution);
      const sameResolution = current.pickupResolution === canvas.captureResolution;
      const previousBounds = sameResolution && !current.pickupMarked ? current.pickupFrameRegions : undefined;
      current.pickupFrameRegions = pickupRegions(frame, zones.pickups, previousBounds);
      current.pickupMarked = !!zones.pickups;
      const nativeBounds = current.pickupFrameRegions
        .map(({ x0, x1, y0, y1, search }) => ({ x0: x0 / scale, x1: x1 / scale, y0: y0 / scale, y1: y1 / scale, search }));
      if (current.pickupResolution !== canvas.captureResolution || current.pickupRegions?.length !== nativeBounds.length || nativeBounds.some((bounds, index) =>
        bounds.search !== current.pickupRegions[index].search ||
        ['x0', 'x1', 'y0', 'y1'].some(key => Math.abs(bounds[key] - current.pickupRegions[index][key]) > 3 / scale))) {
        current.pickupRegions = nativeBounds;
        current.pickupResolution = canvas.captureResolution;
      }
      pickups.sync(session, video, current.pickupRegions);
      const earnings = phase === 'running' ? pickups.earnings(session.id) : null;
      const expectedWallet = earnings && session.initialMesos + earnings.value;
      earnings?.beginFrame(capturedAt);
      const hint = current.balanceHint?.resolution === canvas.captureResolution ? current.balanceHint : null;
      const walletVisible = hint && isWalletVisible(frame, hint.box);
      if (hint && !walletVisible) earnings?.closed(capturedAt);

      if (!current.worker) {
        const worker = await createOcrWorker();
        if (connection !== current) {
          await worker.terminate();
          return;
        }
        current.worker = worker;
      }
      const searchInventory = previousReading ? previousReading.mesos === undefined
        : !!key || forReview || force || (hint?.visible && !walletVisible) || capturedAt - (current.lastInventorySearch ?? 0) >= INVENTORY_RETRY;
      const readMap = !key && !balanceOnly && (previousReading ? !previousReading.mapConfirmed
        : forReview || force || capturedAt - (current.lastMapSearch ?? 0) >= MAP_INTERVAL);
      if (searchInventory) current.lastInventorySearch = capturedAt;
      if (readMap) current.lastMapSearch = capturedAt;
      if (!key && balanceOnly) current.finalBalanceAttempts = (current.finalBalanceAttempts ?? 0) + 1;
      const worker = current.worker;
      let partialReading;
      let expired = false;
      let values;
      try {
        const maximum = performance.now() + OCR_FRAME_LIMIT;
        let armDeadline;
        const deadline = new Promise((_, reject) => {
          armDeadline = () => {
            clearTimeout(timeout);
            timeout = setTimeout(() => {
              timedOut = true;
              reject(new Error('Tiempo de lectura agotado'));
            }, Math.max(0, Math.min(OCR_IDLE_LIMIT, maximum - performance.now())));
          };
          armDeadline();
        });
        values = await Promise.race([
          recognizeSessionFrame(worker, frame, () => expired || current.walletReadQueued || !currentPhase(), readDetails, searchInventory,
            zones, reading => {
              if (expired || !currentPhase()) return;
              const updated = ['name', 'job', 'specialization', 'map', 'level', 'exp', 'mesos']
                .some(field => reading[field] !== undefined && reading[field] !== partialReading?.[field]);
              partialReading = reading;
              if (!updated) return;
              armDeadline();
              if (key || balanceOnly) return;
              if (forReview) reading = retainRetry(previousReading, reading, forReview);
              diagnosis = { ...reading, capturedAt };
              const display = readDetails ? retainIdentity(previousDetails, reading) : reading;
              if (readDetails && (display.name || display.job)) current.details = display;
              if (readMap && reading.map) current.location = reading;
              if (forReview) {
                review = { values: display, capturedAt };
                // A partial frame can contain numbers before the character has
                // been identified. Check the complete reading before closing.
                if (phase !== 'finishing') applyValues(display);
              } else if (!readDetails || reading.name && matchesCapture(session, reading)) {
                // All partial results belong to one frame. A second field
                // arriving must not count as another confirmation of a level.
                live = recordScreenProgress(liveBeforeFrame, reading, session, capturedAt, current.lastVideoTime, expectedWallet);
                if (live.mesos !== liveBeforeFrame.mesos && live.mesos?.capturedAt === capturedAt) {
                  earnings?.wallet(live.mesos.value, capturedAt);
                  pickups.watchWallet(session.id, reading.balanceBox, scale);
                }
              }
              refresh();
            }, { balanceOnly, requireWallet: !!key || phase === 'running', recoverHud: !!session?.pauses?.length,
              scanInventoryLabels: key ? current.boundaryAttempts % 4 === 0 : balanceOnly ? current.finalBalanceAttempts % 3 === 0 : forReview || force, readMap,
              levelBaseline,
              lastProgress: (phase === 'running' || key) && !liveBeforeFrame.pendingLevel ? levelBaseline : undefined,
              previousBalanceBox: walletVisible ? hint.box : undefined }),
          deadline
        ]);
      } catch (error) {
        expired = true;
        if (!partialReading) throw error;
        // Preserve available values when the secondary inventory search stalls.
        if (current.worker === worker) {
          current.worker = null;
          worker.terminate();
        }
        values = partialReading;
      }
      if (!currentPhase() || !values) return;
      if (expired || (session && !matchesCapture(session, values))) current.levelEvidence = undefined;
      else if (!balanceOnly) {
        const scope = [session?.id, phase, session?.resumedAt, session?.endedAt, key, canvas.captureResolution].join('/');
        const match = tableLevelReading(current.levelEvidence, values, {
          scope, at: capturedAt, frameNumber,
          knownLevel: levelBaseline?.level
        });
        current.levelEvidence = match.evidence;
        if (match.level != null) values = { ...values, level: match.level, levelSource: 'table' };
      }
      if (values.balanceBox) current.balanceHint = { box: values.balanceBox, resolution: canvas.captureResolution, visible: true };
      else if (hint && !expired) hint.visible = false;
      if (key) {
        if (!matchesCapture(session, values)) {
          notice = 'Revisa el personaje compartido antes de continuar.';
          return;
        }
        // A new level or changed wallet needs distinct frames within this
        // boundary. Never pin a candidate or copy it on unchanged resume.
        const prior = current.boundaryProgress;
        const progress = recordScreenProgress(prior, values, session, capturedAt, current.lastVideoTime, expectedWallet);
        current.boundaryProgress = progress;
        const result = {};
        if (progress.mesos !== prior.mesos) {
          result.mesos = progress.mesos.value;
          pickups.watchWallet(session.id, values.balanceBox, scale);
        }
        if (progress.exp?.capturedAt === capturedAt) {
          result.exp = progress.exp.value;
          result.level = progress.exp.level;
        }
        diagnosis = progress.pendingWallet
          ? { ...values, capturedAt, inventory: 'pending', mesos: undefined, pendingBoundary: key, reviewWallet: progress.pendingWallet.review }
          : { ...values, capturedAt };
        const pause = openPause(session);
        const expiredOpening = pause.estimate && !resuming(pause) && capturedAt - pause.startedAt >= OPENING_WINDOW_MS;
        if (expiredOpening || result.exp != null || result.mesos != null) await onBoundary(key, result, capturedAt);
        return;
      }
      if (balanceOnly) {
        diagnosis = { capturedAt, ...diagnosis, inventory: values.inventory, balanceCapturedAt: capturedAt,
          balanceSource: values.balanceSource, balanceAttempts: values.balanceAttempts, balanceMs: values.balanceMs };
        if (values.mesos !== undefined && wantsFinalBalance()) {
          const conflict = applyValues({ mesos: values.mesos, name: current.characterName }, review?.values);
          finalConflict = conflict;
          if (!conflict) review = { values: { ...review?.values, mesos: values.mesos }, capturedAt: review?.capturedAt ?? capturedAt };
          notice = conflict || 'Saldo final leído.';
        }
        return;
      }
      values = retainRetry(previousReading, values, forReview);
      if ((readMap && !expired) || values.map) current.location = values;
      if (readDetails) {
        values = retainIdentity(previousDetails, values);
        const mayHaveSpecialization = (values.level ?? previousDetails?.level) >= 30;
        if (values.job && !values.specialization && mayHaveSpecialization) {
          current.specializationAttempts = (current.specializationAttempts ?? 0) + 1;
        }
        current.detailsRead = !!values.name && !!values.job &&
          (!!values.specialization || !mayHaveSpecialization || current.specializationAttempts >= 3);
        if (values.name || values.job || values.map || !expired) current.details = values;
      }
      diagnosis = { ...values, capturedAt, interrupted: expired, timedOut };
      if (forReview) {
        if (values.name) current.characterName = values.name;
        applyReview(values, capturedAt);
      } else {
        const conflict = (readDetails || values.mapConfirmed) ? applyValues(values) : '';
        if (conflict) {
          latestReading = null;
          notice = conflict;
          return;
        }
        if (values.name) current.characterName = values.name;
        const previousExp = liveBeforeFrame.exp;
        live = recordScreenProgress(liveBeforeFrame, values, session, capturedAt, current.lastVideoTime, expectedWallet);
        if (live.mesos !== liveBeforeFrame.mesos && live.mesos?.capturedAt === capturedAt) {
          earnings?.wallet(live.mesos.value, capturedAt);
          pickups.watchWallet(session.id, values.balanceBox, scale);
        } else if (live.walletUncertain || (!expired && values.inventory === 'missing')) earnings?.closed(capturedAt);
        latestReading = {
          capturedAt,
          values: { ...retainIdentity(current.details, values), name: current.characterName,
            mesos: live.pendingWallet ? undefined : values.mesos,
            exp: live.exp !== previousExp ? values.exp : undefined }
        };
        notice = timedOut ? 'Se agotó el tiempo de lectura. Se conservaron los valores detectados.'
          : expired ? 'La lectura se interrumpió. Se conservaron los valores detectados.'
          : values.exp !== undefined
          ? 'Leyendo el progreso de la sesión.'
          : live.exp ? 'Esperando otra lectura de la barra de EXP.' : 'Número de EXP pendiente. Mantén visible la parte inferior del juego.';
      }
      const balanceMissing = values.mesos === undefined && (forReview || force || searchInventory && values.inventory === 'unreadable');
      const mapMissing = readMap && !values.mapConfirmed && values.mapVisible;
      const identityMissing = readDetails && !current.detailsRead &&
        (values.exp !== undefined || values.name || values.job);
      const initialProgressMissing = forReview && !session && (values.exp === undefined || values.level === undefined);
      if (phase !== 'finishing' && !previousReading) {
        if (phase === 'running' && (live.pendingWallet?.at === capturedAt ||
            current.levelEvidence && values.level == null && current.levelEvidence.candidate !== live.exp?.level)) {
          retry = { ...values, mesos: undefined };
        } else if (initialProgressMissing || balanceMissing || mapMissing || identityMissing) {
          retry = { ...values, balanceCapturedAt: capturedAt };
        }
      }
    } catch {
      if (connection === current && current.worker) {
        current.worker.terminate();
        current.worker = null;
      }
      if (currentPhase()) {
        if (timedOut) {
          diagnosis = { capturedAt, inventory: 'pending', interrupted: true, timedOut };
          if (readDetails) current.detailsRead = false;
        }
        notice = timedOut ? 'Se agotó el tiempo sin detectar datos. Vuelve a intentar la lectura.'
          : phase === 'finishing'
            ? 'La lectura final sigue pendiente. Abre el inventario o completa los datos en el formulario.'
            : 'No se pudo leer la ventana. Puedes reintentar o usar una foto.';
      }
    } finally {
      clearTimeout(timeout);
      current.reading = false;
      if (connection === current) {
        const refreshWallet = current.walletReadQueued && currentPhase();
        current.walletReadQueued = false;
        if (key && getSession()?.status === 'running') {
          current.reviewQueued = false;
          takeReading(current);
        } else if (current.reviewQueued) {
          current.reviewQueued = false;
          takeReading(current, true);
        } else if (refreshWallet) {
          scheduleWalletRead(current);
        } else if (retry && currentPhase()) {
          notice = 'Reintentando los campos pendientes…';
          current.timer = setTimeout(() => {
            if (currentPhase()) takeReading(current, forReview, true, retry);
          }, FRAME_RETRY_DELAY);
        } else schedule(current);
        refresh();
      }
    }
  }

  share.addEventListener('click', async () => {
    if (permissionRequest || connection) return;
    const request = {};
    let opened = null;
    permissionRequest = request;
    notice = 'Selecciona MapleStory en el selector del navegador.';
    refresh();
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: { displaySurface: 'window', frameRate: { ideal: 15, max: 20 } },
        audio: false,
        selfBrowserSurface: 'exclude'
      });
      if (request !== permissionRequest) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      const track = stream.getVideoTracks()[0];
      if (!track) {
        stream.getTracks().forEach(item => item.stop());
        disconnect('El navegador no entregó una imagen. Reintenta seleccionando la ventana del juego.');
        return;
      }
      const video = document.createElement('video');
      const current = { stream, track, video, ready: false, reading: false, reviewQueued: false, expRetries: 0 };
      opened = current;
      connection = current;
      permissionRequest = null;
      track.addEventListener('ended', () => {
        if (connection === current) disconnect('El navegador dejó de compartir la ventana.');
      }, { once: true });
      video.muted = true;
      video.playsInline = true;
      video.srcObject = stream;
      refresh();
      await video.play();
      if (connection !== current) return;
      current.ready = true;
      const phase = getSession()?.status;
      if (phase === 'paused') {
        notice = 'La sesión está en pausa.';
        takeReading(current);
        refresh();
      } else takeReading(current, phase !== 'running');
    } catch (error) {
      if (opened ? connection !== opened : request !== permissionRequest) return;
      disconnect(error.name === 'NotAllowedError' ? 'No se compartió ninguna ventana. Puedes reintentar o usar una foto.'
        : 'No se pudo abrir la captura. Prueba otra ventana o usa una foto.');
    }
  });
  stop.addEventListener('click', () => disconnect());
  saveFrame.addEventListener('click', () => {
    connection?.frame?.toBlob(blob => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'msproject-fotograma.png';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }, 'image/png');
  });
  read.addEventListener('click', () => takeReading(connection, getSession()?.status !== 'running', true));
  finalMesos.addEventListener('input', () => {
    if (getSession()?.status !== 'finishing') return;
    if (!connection?.reading) schedule(connection);
    refresh();
  });
  window.addEventListener('pagehide', () => disconnect());
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    if (getSession()?.status === 'running') takeReading(connection, false, true);
    else if (wantsFinalBalance() && !connection?.reading) takeReading(connection, true, false, null, true);
  });

  panel.hidden = false;
  return {
    refresh,
    progress: id => previousSession?.id === id ? { exp: live.exp, pendingLevel: live.pendingLevel } : undefined,
    getPickupSummary: id => pickups.finish(id),
    pauseEstimate(session) {
      const meter = pickups.earnings(session.id);
      if (!meter || (!connection?.ready && !live.exp && !live.mesos && !pickups.snapshot(session.id))) return;
      const estimate = { mesos: session.initialMesos + meter.value };
      if (live.exp && !live.pendingLevel) {
        estimate.level = live.exp.level;
        estimate.exp = live.exp.value;
      }
      return estimate;
    },
    sync() {
      const session = getSession();
      const previous = previousSession;
      previousSession = session;
      if (previous?.id !== session?.id) {
        review = null;
        live = {};
        diagnosis = null;
        latestReading = null;
        if (previous) {
          disconnect(session ? 'La sesión cambió. Comparte la ventana para continuar la lectura.' : 'Captura detenida al cerrar la sesión.');
          return;
        }
      }
      const boundaryChanged = boundaryKey(previous) !== boundaryKey(session);
      if (session && (!previous || session.status !== previous.status || session.status === 'paused')) {
        restoreBoundary(session);
      }
      if (session?.status !== previous?.status || boundaryChanged) {
        finalConflict = '';
        if (connection) clearTimeout(connection.timer);
        review = null;
        if (session?.status === 'running') {
          latestReading = null;
          if (connection) {
            notice = 'Esperando una lectura de la barra de EXP.';
            takeReading(connection);
          }
        } else if (session?.status === 'finishing') {
          if (connection) {
            connection.finalBalanceAttempts = 0;
            connection.expRetries = 0;
          }
          // A newer wallet can already be visible while the rest of that
          // frame is still being read. Do not reuse the preceding balance.
          const newest = Math.max(live.exp?.capturedAt ?? 0, live.mesos?.capturedAt ?? 0,
            pickups.snapshot(session.id)?.lastPickupAt ?? 0);
          const recent = latestReading?.capturedAt >= newest && !live.pendingLevel && !live.pendingWallet &&
            freshFinishReading(latestReading, session.endedAt);
          if (recent) {
            applyReview(recent.values, recent.capturedAt, true);
            schedule(connection);
          }
          else if (connection?.ready) {
            notice = 'Leyendo valores finales con el cronómetro detenido…';
            takeReading(connection, true);
          } else notice = 'Completa los valores finales o comparte la ventana con el inventario abierto.';
        } else if (connection && session?.status === 'paused') {
          latestReading = null;
          connection.reviewQueued = false;
          notice = 'La sesión está en pausa.';
          takeReading(connection);
        }
      }
      if (session?.status === 'paused' && !wantsBoundary(session)) notice = 'La sesión está en pausa.';
      refresh();
    }
  };
}
