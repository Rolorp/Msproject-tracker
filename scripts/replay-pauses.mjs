import assert from 'node:assert/strict';

export async function replayPause({ evaluate, draw, click, mode, waitFor, field, overlay }) {
  const selector = id => 'document.getElementById(' + JSON.stringify(id) + ')';
  const state = "JSON.parse(localStorage.getItem('msproject-tracker.v1'))";
  const current = state + '.current';
  const last = current + '?.pauses.at(-1)';
  const wait = (expression, label) => waitFor(() => evaluate(expression), label);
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
  await click('pause');
  await wait(current + '?.status === "paused"', 'clock frozen');
  await wait(last + '?.before.mesos === 267790 && ' + last + '?.before.exp === 82689', 'opening checkpoint');
  assert.equal(await evaluate(prompt), '✓ Datos validados');
  if (overlay) assert.equal(await evaluate(field('pause-notice')), '✓ Datos validados');
  const frozen = await evaluate(current + '.activeMs');
  await draw({ ...mode, expGain: true, notices: ['You have gained mesos (+4)'] });
  await new Promise(resolve => setTimeout(resolve, 300));
  await click('pause');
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
  await click('stop');
  const form = selector('finish-form');
  await wait(form + '.elements.mesos.value === "175533" && ' + form + '.elements.exp.value === "85921"', 'finish form');
  await evaluate(form + '.requestSubmit()');
  await wait('!' + current, 'saved pause result');
  const result = await evaluate(state + '.history[0]');
  assert.equal(result.netMesos, 4);
  assert.equal(result.expGained, 0);
  assert.equal(result.pauseTotals.mesos, -92261);
  assert.equal(result.pauseTotals.exp, 3232);
  assert.equal(result.pickupSummary?.notices ?? 0, 0);
  assert.equal(result.activeMs + result.pauseTotals.ms, result.elapsedMs);
}
