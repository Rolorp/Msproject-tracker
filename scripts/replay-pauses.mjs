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
    await evaluate('Date.now = () => window.originalNow() + 125000');
    await draw({ ...mode, walletX: 532, amount: '267,790' });
  }
  await wait(last + '?.before.mesos === 267790 && ' + last + '?.before.exp === 82689', 'opening checkpoint');
  assert.equal(await evaluate(prompt), '✓ Datos validados');
  if (overlay) assert.equal(await evaluate(field('pause-notice')), '✓ Datos validados');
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
  await draw({ ...mode, walletX: 650, expGain: true, amount: '175,533' });
  await new Promise(resolve => setTimeout(resolve, 300));
  await click('screen-read');
  await wait(selector('screen-pickups') + '.textContent.startsWith("4 ·")', 'only active gain');
  if (overlay) assert.equal(await evaluate(icon), 'Pausar');
  await action('stop');
  if (overlay) await wait('!window.documentPictureInPicture.window', 'overlay closed on stop');
  const form = selector('finish-form');
  // Every layout ends with identical numbers. The previous form remains
  // hidden until the asynchronous stop transition resets it for this run.
  await wait(current + '?.status === "finishing" && !' + form + '.hidden', 'current finish form visible');
  await wait(form + '.elements.mesos.value === "175533" && ' + form + '.elements.exp.value === "85921"', 'finish form');
  assert.equal(await evaluate('document.querySelectorAll(".pause-delta[data-confirmed=true] input:disabled").length'), 2);
  assert.equal(await evaluate('document.querySelectorAll(".pause-delta strong")[1].textContent'), '-92.261');
  await evaluate(form + '.requestSubmit()');
  await wait('!' + current, 'saved pause result');
  const result = await evaluate(state + '.history[0]');
  assert.equal(result.id, sessionId);
  assert.equal(result.netMesos, 4);
  assert.match(await evaluate(selector('pause-breakdown') + '.textContent'), /Inicio de pausa · captura · Fin de pausa · captura/);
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
  assert.match(await evaluate("document.getElementById('pause-breakdown').textContent"), /Inicio de pausa · manual · Fin de pausa · manual/);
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
