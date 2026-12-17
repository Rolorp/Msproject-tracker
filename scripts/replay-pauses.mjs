import assert from 'node:assert/strict';

export async function replayPause({ evaluate, draw, click, mode, waitFor, field, overlay }) {
  const selector = id => 'document.getElementById(' + JSON.stringify(id) + ')';
  const state = "JSON.parse(localStorage.getItem('msproject-tracker.v1'))";
  const current = state + '?.current';
  const last = current + '?.pauses.at(-1)';
  const wait = (expression, label) => waitFor(() => evaluate(expression), label);
  const panel = 'window.documentPictureInPicture.window.document';
  const action = id => overlay
    ? evaluate(panel + '.getElementById("overlay-' + id + '").click()')
    : click(id);
  const icon = panel + '.getElementById("overlay-pause").getAttribute("aria-label")';
  const prompt = selector('pause-prompt') + '.textContent';
  await wait('!' + selector('screen-read') + '.disabled', 'initial frame finished');
  await evaluate(selector('start-form') + '.requestSubmit()');
  await wait(current + '?.status === "running"', 'running');
  await evaluate('window.originalNow = Date.now; Date.now = () => window.originalNow() + 120000');
  if (overlay) {
    await evaluate(selector('overlay-toggle') + '.click()', true);
    await wait(field('state'), 'overlay open');
  }
  await wait('!' + selector('screen-read') + '.disabled', 'running frame finished');
  const delayed = mode.width === 2560;
  const estimated = delayed && mode.windowed;
  if (delayed) {
    await draw({ ...mode });
    await new Promise(resolve => setTimeout(resolve, 300));
  }
  if (overlay) assert.equal(await evaluate(icon), 'Pausar');
  await action('pause');
  await wait(current + '?.status === "paused"', 'clock frozen');
  if (overlay) assert.equal(await evaluate(icon), 'Reanudar');
  if (delayed) {
    await wait(last + '?.before.exp === 82689', 'opening EXP without inventory');
    assert.match(await evaluate(prompt), /Abre el inventario ahora/);
    if (estimated) {
      // The first visible inventory is already post-purchase. It must never
      // replace the frozen estimate, even if the opening timer was throttled.
      await evaluate('Date.now = () => window.originalNow() + 135000');
      await draw({ ...mode, walletX: 532, amount: '175,529' });
    } else {
      await evaluate('Date.now = () => window.originalNow() + 125000');
      await draw({ ...mode, walletX: 532, amount: '267,790' });
    }
  }
  await wait(last + '?.before.mesos === 267790 && ' + last + '?.before.exp === 82689', 'opening checkpoint');
  const expectedPrompt = estimated ? /Inicio de pausa estimado/ : /✓ Datos validados/;
  assert.match(await evaluate(prompt), expectedPrompt);
  if (overlay) assert.match(await evaluate(field('pause-notice')), expectedPrompt);
  const sessionId = await evaluate(current + '.id');
  const frozen = await evaluate(current + '.activeMs');
  await draw({ ...mode, expGain: true, notices: ['You have gained mesos (+4)'] });
  await new Promise(resolve => setTimeout(resolve, 300));
  await action('pause');
  await wait(prompt + '.includes("para reanudar")', 'resume wallet prompt');
  await wait(last + '?.after.exp === 85921', 'read fresh EXP independently');
  assert.equal(await evaluate(current + '.activeMs'), frozen);
  assert.equal(await evaluate(selector('skip-pause') + '.hidden'), true);
  await draw({ ...mode, walletX: 650, expGain: true, amount: '175,529', notices: ['You have gained mesos (+4)'] });
  await wait(current + '?.status === "running"', 'automatic resume');
  assert.equal(await evaluate(last + '.after.mesos'), 175529);
  await wait('!' + selector('screen-read') + '.disabled', 'resumed frame');
  assert.equal(await evaluate(selector('screen-pickups') + '.textContent'), '0 · 0 mesos/h');
  if (overlay) {
    assert.equal(await evaluate(field('mesos')), '0');
    assert.equal(await evaluate(field('exp')), '0');
  }
  if (delayed) {
    // A single low frame at the next pause must not become the
    // checkpoint for the no-change shortcut, even after a real purchase.
    await draw({ ...mode, walletX: 650, expGain: true, amount: '165,529' });
    await new Promise(resolve => setTimeout(resolve, 300));
    await action('pause');
    await wait(last + '?.before.exp === 85921', 'second pause EXP');
    assert.equal(await evaluate(last + '.before.mesos == null'), true);
    assert.match(await evaluate(selector('capture-mesos-state') + '.textContent'), /Saldo inusual/);
    await draw({ ...mode, expGain: true });
    if (overlay) await action('skip');
    else await click('skip-pause');
    await wait(current + '?.status === "running"', 'unchanged resume with inventory closed');
    assert.equal(await evaluate(selector('screen-pickups') + '.textContent'), '0 · 0 mesos/h');
    if (overlay) assert.equal(await evaluate(field('mesos')), '0');
    await wait('!' + selector('screen-read') + '.disabled', 'resumed without a new wallet');

    // One bad balance must not replace the new baseline, even if the same
    // OCR frame emits multiple partial results before the retry.
    await draw({ ...mode, walletX: 650, expGain: true, amount: '165,529' });
    // The closed inventory was just reopened. Let the edge-triggered
    // scan run instead of submitting a second, matching low frame.
    await wait(selector('capture-mesos-state') + '.textContent.includes("Verificando")', 'low balance held for review');
    assert.equal(await evaluate(selector('screen-pickups') + '.textContent'), '0 · 0 mesos/h');
    if (overlay) assert.equal(await evaluate(field('mesos')), '0');
  }
  await draw({ ...mode, walletX: 650, expGain: true, amount: '175,533' });
  if (!delayed) {
    await new Promise(resolve => setTimeout(resolve, 300));
    await click('screen-read');
  }
  await wait(selector('screen-pickups') + '.textContent.startsWith("4 ·")', 'only active gain');
  if (overlay) assert.equal(await evaluate(icon), 'Pausar');
  await action('stop');
  const form = selector('finish-form');
  // Every layout ends with identical numbers. The previous form remains
  // hidden until the asynchronous stop transition resets it for this run.
  await wait(current + '?.status === "finishing" && !' + form + '.hidden', 'current finish form visible');
  await wait(form + '.elements.mesos.value === "175533" && ' + form + '.elements.exp.value === "85921"', 'finish form');
  assert.equal(await evaluate('document.querySelectorAll(".pause-delta[data-confirmed=true] input:disabled").length'), delayed ? 4 : 2);
  assert.equal(await evaluate('document.querySelectorAll(".pause-delta strong")[1].textContent'), '-92.261');
  if (overlay) {
    await wait(field('finish-prompt') + '?.includes("listos")', 'final review in overlay');
    assert.equal(await evaluate(panel + '.getElementById("overlay-live").hidden'), true);
    assert.match(await evaluate(field('finish-values')), /EXP 85.921 · Mesos 175.533/);
    await action('save');
    await wait('!window.documentPictureInPicture.window', 'overlay closed after save');
  } else await evaluate(form + '.requestSubmit()');
  await wait('!' + current, 'saved pause result');
  const result = await evaluate(state + '.history[0]');
  assert.equal(result.id, sessionId);
  assert.equal(result.netMesos, 4);
  assert.equal(result.pauses[0].before.evidence.mesos.source, estimated ? 'estimate' : 'screen');
  const breakdown = await evaluate(selector('pause-breakdown') + '.textContent');
  assert.match(breakdown, /Pausa total.*Tiempo pausado.*Variación de EXP.*Variación de mesos-92.261.*Pausa 1/);
  if (estimated) assert.match(breakdown, /Estimación al pausar · Mesos/);
  assert.doesNotMatch(breakdown, /Inicio de pausa|Fin de pausa/);
  assert.equal(result.expGained, 0);
  assert.equal(result.pauseTotals.mesos, -92261);
  assert.equal(result.pauseTotals.exp, 3232);
  assert.equal(result.pickupSummary?.notices ?? 0, 0);
  assert.equal(result.activeMs + result.pauseTotals.ms, result.elapsedMs);
}

export async function replayManualPause(evaluate, waitFor, overlay) {
  const state = "JSON.parse(localStorage.getItem('msproject-tracker.v1'))";
  const current = state + '?.current';
  const wait = (expression, label) => waitFor(() => evaluate(expression), label);
  const click = id => evaluate('document.getElementById("' + id + '").click()');
  const panel = 'window.documentPictureInPicture.window?.document';
  async function submit(id, values) {
    await evaluate('(() => {const form = document.getElementById("' + id +
      '");for (const [k,v] of Object.entries(' + JSON.stringify(values) +
      ')) {form.elements[k].value = v;form.elements[k].dispatchEvent(new Event("input",{bubbles:true}))}form.requestSubmit()})()');
  }

  await submit('start-form', { level: 48, exp: 590000, mesos: 100000 });
  await wait(current + '?.status === "running"', 'manual session');
  const startedAt = await evaluate(current + '.startedAt');
  const setTime = minute => evaluate('Date.now = () => ' + (startedAt + minute * 60000));
  if (overlay) {
    await evaluate('document.getElementById("overlay-toggle").click()', true);
    await wait('!!' + panel + '?.getElementById("overlay-pause")', 'manual overlay open');
  }
  await setTime(10);
  await click('pause');
  await wait(current + '?.status === "paused"', 'manual pause');
  assert.match(await evaluate("document.getElementById('pause-prompt').textContent"), /Abre el inventario ahora/);
  if (overlay) {
    await evaluate(`(() => {
      const doc = ${panel};
      doc.getElementById('pause-entry').open = true;
      const fields = doc.getElementById('pause-form').elements;
      for (const [key, value] of Object.entries({ level: 48, exp: 600000, mesos: 110000 })) {
        fields[key].value = value;
        fields[key].dispatchEvent(new Event('input', { bubbles: true }));
      }
    })()`);
    assert.equal(await evaluate("document.getElementById('pause-form').elements.mesos.value"), '110000');
    assert.equal(await evaluate(panel + '.getElementById("overlay-stop").disabled'), true);
    await evaluate(panel + '.getElementById("pause-form").requestSubmit()');
  } else {
    await evaluate("document.getElementById('pause-entry').open = true");
    await submit('pause-form', { level: 48, exp: 600000, mesos: 110000 });
  }
  await wait("document.getElementById('pause-prompt').textContent === '✓ Datos validados'", 'manual validation');
  assert.equal(await evaluate('document.querySelector("#pause-form .pause-submit").hidden'), true);
  await setTime(15);
  await click('pause');
  await wait(current + '.pauses[0].requestedAt', 'pending resume');
  await evaluate("document.getElementById('pause-entry').open = true");
  await submit('pause-form', { level: 49, exp: 5584, mesos: 80000 });
  await wait(current + '.status === "running"', 'manual resume');
  await setTime(18);
  await click('pause');
  await wait(current + '.status === "paused"', 'no-change break');
  await setTime(19);
  if (overlay) await evaluate(panel + '.getElementById("overlay-skip").click()');
  else await click('skip-pause');
  await wait(current + '.status === "running"', 'explicit no-change confirmation');
  await setTime(26);
  await click('stop');
  await wait(current + '.status === "finishing"', 'review break movements');
  await evaluate(`(() => {
    document.getElementById('pause-adjustments').open = true;
    document.querySelector('#pause-corrections details').open = true;
    document.querySelector('#pause-corrections button').click();
    const row = document.querySelector('.pause-note');
    row.querySelector('select').value = 'quest';
    row.querySelector('[data-amount="exp"]').value = 8000;
    row.querySelector('[data-amount="mesos"]').value = 5000;
  })()`);
  await submit('finish-form', { level: 49, exp: 12584, mesos: 86000 });
  await wait(state + '.history.length === 1', 'save manual session');
  const result = await evaluate(state + '.history[0]');
  assert.equal(result.expPerHour, 51000);
  assert.equal(result.mesosPerHour, 48000);
  assert.equal(result.pauseTotals.ms, 360000);
  assert.equal(result.pauses[0].notes[0].mesos, 5000);
  assert.match(await evaluate("document.getElementById('pause-breakdown').textContent"), /Recompensa de quest/);
  assert.deepEqual(await evaluate("Array.from(document.querySelectorAll('#pause-breakdown h3'), h => h.textContent)"),
    ['Pausa total', 'Pausa 1', 'Pausa 2']);
  if (overlay) {
    await wait('!window.documentPictureInPicture.window', 'closed after tracker save');
    await submit('start-form', { level: 49, exp: 12584, mesos: 86000 });
    await wait(current + '?.status === "running"', 'second session');
    await evaluate('document.getElementById("overlay-toggle").click()', true);
    const button = id => panel + '?.getElementById("' + id + '")';
    await wait(button('overlay-stop'), 'overlay open again');
    const press = id => evaluate(button(id) + '.click()');
    await press('overlay-stop');
    await wait(current + '.status === "finishing"', 'review without capture');
    assert.equal(await evaluate(button('overlay-save') + '.disabled'), true);
    await press('overlay-back');
    await wait(current + '.status === "paused"', 'return to pause');
    await press('overlay-stop');
    await wait(current + '.status === "finishing"', 'review again');
    await press('overlay-discard');
    await press('discard-no');
    assert.equal(await evaluate(current + '.status'), 'finishing');
    await press('overlay-discard');
    await press('discard-yes');
    await wait('!' + current + ' && !window.documentPictureInPicture.window', 'discard from overlay');
    assert.equal(await evaluate(state + '.history.length'), 1);
  }
  const csv = await evaluate(`(async () => {
    let exported;
    URL.createObjectURL = blob => { exported = blob; return 'blob:example'; };
    HTMLAnchorElement.prototype.click = () => {};
    document.getElementById('export').click();
    return exported.text();
  })()`);
  assert.match(csv, /pausas_json/);
  assert.match(csv, /,2,360,10000,-30000,27000,-14000,completo,/);
  assert.match(csv, /quest/);
  console.log('Manual pause, new level, no-change shortcut, combined quest reward, results and CSV verified');
}
