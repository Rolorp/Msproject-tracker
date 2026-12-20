import assert from 'node:assert/strict';
import { createReadStream } from 'node:fs';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { server } from '../server.mjs';

const profile = await mkdtemp(join(tmpdir(), 'msproject-replay-'));
const cliValue = key => process.argv.find(arg => arg.startsWith(key + '='))?.slice(key.length + 1);
const videoPath = cliValue('--video');
const expectedMap = cliValue('--expect-map');
if (expectedMap && !videoPath) throw new Error('--expect-map requires --video');
const videoSize = videoPath ? (await stat(videoPath)).size : 0;
const replayServer = videoPath ? createServer((request, response) => {
  if (request.url !== '/local-recording.mp4') return server.emit('request', request, response);
  const match = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range || '');
  const start = Number(match?.[1] || 0);
  const end = match?.[2] ? Math.min(Number(match[2]), videoSize - 1) : videoSize - 1;
  if (start > end) return response.writeHead(416, { 'Content-Range': `bytes */${videoSize}` }).end();
  response.writeHead(match ? 206 : 200, { 'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes',
    'Content-Length': end - start + 1, ...(match && { 'Content-Range': `bytes ${start}-${end}/${videoSize}` }) });
  const stream = createReadStream(videoPath, { start, end });
  stream.on('error', error => response.destroy(error)).pipe(response);
  response.on('close', () => stream.destroy());
}) : server;
replayServer.listen(0, '127.0.0.1');
await once(replayServer, 'listening');
const page = `http://127.0.0.1:${replayServer.address().port}/`;
const executable = process.env.CHROME_PATH || '/usr/bin/chromium';
const args = process.env.CHROME_ARGS?.split(' ').filter(Boolean) || [];
const browser = spawn(executable, ['--headless', '--disable-gpu', '--disable-background-networking',
  '--remote-debugging-port=0', `--user-data-dir=${profile}`, ...args, page], { stdio: 'ignore' });
let startupError;
browser.on('error', error => { startupError = error; });
let socket;

async function waitFor(operation, label, timeout = 30000) {
  const end = performance.now() + timeout;
  do {
    const result = await operation();
    if (result) return result;
    await delay(120);
  } while (performance.now() < end);
  throw new Error(`Tiempo agotado: ${label}`);
}

// Render both lines from each local record. This isolates catalog refreshes
// from variations in the game artwork, recording quality and browser zoom.
async function replayMapCatalog() {
  const { MAP_LABELS } = await import('./map-labels.js');
  const { readMinimap } = await import('./ocr-image.js');
  const { createOcrWorker } = await import('./ocr-worker.js');
  const worker = await createOcrWorker();
  const canvas = document.createElement('canvas');
  canvas.width = 2560;
  canvas.height = 1440;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const misses = [];
  try {
    ctx.scale(2, 2);
    ctx.font = 'bold 11px DejaVu Sans, sans-serif';
    for (const { street_name: street, name } of MAP_LABELS) {
      const width = Math.max(205, Math.ceil(ctx.measureText(name).width + 53));
      ctx.fillStyle = '#25262a';
      ctx.fillRect(0, 0, 1280, 720);
      ctx.fillStyle = 'white';
      ctx.fillRect(3, 3, width, 14);
      ctx.fillStyle = '#272727';
      ctx.fillText('MINI MAP', 7, 14);
      ctx.fillStyle = '#98bbcc';
      ctx.fillRect(3, 18, width, 42);
      ctx.fillStyle = '#2e4d63';
      ctx.fillRect(8, 22, 33, 33);
      ctx.save();
      ctx.fillStyle = '#f9fafb';
      ctx.shadowColor = '#576986';
      ctx.shadowOffsetX = ctx.shadowOffsetY = 2;
      ctx.fillText(street, 47, 37);
      ctx.fillText(name, 47, 50);
      ctx.restore();
      const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const { map, mapConfirmed } = await readMinimap(worker, pixels, () => false);
      const expected = street && street !== name ? street + ' · ' + name : name;
      if (!mapConfirmed || map !== expected) misses.push({ expected, map, mapConfirmed });
    }
    return { count: MAP_LABELS.length, misses };
  } finally {
    await worker.terminate();
  }
}

// Check each sample independently. A previous correct label in the form
// must not hide a missed read or an incorrectly identified room.
async function replayVideoMap() {
  const { readMinimap } = await import('./ocr-image.js');
  const { createOcrWorker } = await import('./ocr-worker.js');
  const video = document.createElement('video');
  video.muted = true;
  video.src = '/local-recording.mp4';
  const worker = await createOcrWorker();
  try {
    await video.play();
    video.pause();
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    const samples = [];
    for (let second = 0; second < video.duration; second += 5) {
      await new Promise((resolve, reject) => {
        video.onseeked = resolve;
        video.onerror = () => reject(new Error(`Could not seek to ${second}s.`));
        video.currentTime = second;
      });
      context.drawImage(video, 0, 0);
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
      const { map, mapConfirmed } = await readMinimap(worker, pixels, () => false);
      samples.push({ second, map, mapConfirmed });
    }
    return samples;
  } finally {
    await worker.terminate();
    video.removeAttribute('src');
    video.load();
  }
}

// Exercise the production notice reader without ever showing it a wallet.
async function replayLocalVideo() {
  const { setupPickupCapture } = await import('./pickup-capture.js');
  const { pickupRegions } = await import('./pickup-log.js');
  const video = document.createElement('video');
  video.muted = true;
  video.src = '/local-recording.mp4';
  document.body.append(video);
  await video.play();
  const canvas = document.createElement('canvas');
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  const session = { id: 'replay', status: 'running', initialMesos: 0, activeMs: 0, resumedAt: Date.now() };
  const amounts = [];
  let previousTotal = 0, regions;
  const capture = setupPickupCapture(() => {
    const { total } = capture.snapshot(session.id);
    amounts.push(total - previousTotal);
    previousTotal = total;
  });
  function locate() {
    context.drawImage(video, 0, 0);
    const next = pickupRegions(context.getImageData(0, 0, canvas.width, canvas.height), undefined, regions);
    if (!regions || next.length !== regions.length || next.some((box, i) =>
      ['x0','x1','y0','y1'].some(key => Math.abs(box[key] - regions[i][key]) > 3))) regions = next;
    capture.sync(session, video, regions);
  }
  locate();
  const timer = setInterval(locate, 3500);
  try {
    await new Promise((resolve, reject) => {
      video.onended = resolve;
      video.onerror = () => reject(new Error('Could not play the recording.'));
    });
    capture.sync({ ...session, status: 'paused' }, video, regions);
    return { amounts, summary: await capture.finish(session.id) };
  } finally {
    clearInterval(timer);
    capture.sync(null, null, null);
    video.remove();
  }
}

function syntheticCapture(hud, inventory) {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  let heartbeat;
  let track;
  let frame = 0;
  let manualCadence = false;
  const processor = window.MediaStreamTrackProcessor;
  const present = HTMLVideoElement.prototype.requestVideoFrameCallback;
  HTMLVideoElement.prototype.requestVideoFrameCallback = function (callback) {
    return present.call(this, (...args) => { if (!window.suspendPresentation) callback(...args); });
  };
  const startInterval = window.setInterval.bind(window);
  // Simulate a throttled tab. Let the video's real frame callback deliver
  // each explicit frame without the fast polling fallback intervening.
  window.setInterval = (callback, milliseconds, ...args) => startInterval(
    milliseconds <= 100 && typeof callback === 'function'
      ? (...parameters) => { if (!manualCadence) callback(...parameters); }
      : callback, milliseconds, ...args);
  window.pushReplayFrame = () => {
    context.fillStyle = frame++ % 2 ? '#252629' : '#25262a';
    context.fillRect(0, 0, 2, 2);
    track?.requestFrame();
  };
  window.setReplayFrameInterval = milliseconds => {
    clearInterval(heartbeat);
    manualCadence = milliseconds === 0;
    if (milliseconds) heartbeat = startInterval(window.pushReplayFrame, milliseconds);
  };
  window.renderReplay = ({ width, height, windowed, walletX, amount, longMap, clippedMap, hideLevel, hideExp, expGain, notices }) => {
    window.MediaStreamTrackProcessor = windowed ? undefined : processor;
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    const scale = Math.min(width / hud.width, height / hud.height) * (windowed ? .78 : 1);
    const x = windowed ? Math.round(width * .045) : 0;
    const y = windowed ? Math.round(height * .105) : 0;
    context.fillStyle = '#25262a';
    context.fillRect(0, 0, width, height);
    context.save();
    context.translate(x, y);
    context.scale(scale, scale);
    context.drawImage(hud, 0, 0);
    if (longMap) {
      context.fillStyle = '#98bbcc';
      context.fillRect(184, 8, 64, 20);
      context.fillRect(46, 28, 202, 39);
      context.fillStyle = '#f9fafb';
      context.font = 'bold 11px DejaVu Sans, sans-serif';
      context.textAlign = 'left';
      context.fillText('Victoria Road', 55, 43);
      context.fillText('The Field Up North of Ellinia', 55, 57);
    }
    if (clippedMap) {
      context.fillStyle = '#363b30';
      context.fillRect(0, 0, 270, 75);
      // Expanded map with its title above the crop and a dark icon at the left.
      context.fillStyle = '#98bbcc';
      context.fillRect(0, 0, 255, 48);
      context.fillStyle = '#284451';
      context.fillRect(5, 6, 34, 34);
      context.font = 'bold 12px DejaVu Sans, sans-serif';
      context.fillStyle = 'white';
      context.textAlign = 'left';
      context.fillText('Shallow Passage', 47, 21);
      context.fillText('Forgotten Entrance III', 47, 36);
    }
    if (hideLevel) {
      context.fillStyle = '#24282c';
      context.fillRect(300, 688, 37, 32);
    }
    if (hideExp || expGain) {
      context.fillStyle = '#24282c';
      context.fillRect(679, 687, 122, 15);
    }
    if (expGain) {
      context.font = 'bold 10px DejaVu Sans, sans-serif';
      context.textAlign = 'left';
      context.fillStyle = 'white';
      context.fillText('EXP. 85,921 [16.83%]', 680, 699);
    }
    if (notices) {
      const foliage = context.createLinearGradient(1000, 430, 1270, 640);
      for (const [offset, color] of [[0, '#204327'], [.23, '#80aa45'], [.4, '#625526'], [.7, '#2d6020'], [1, '#a9b25a']]) {
        foliage.addColorStop(offset, color);
      }
      context.fillStyle = foliage;
      context.fillRect(1030, 405, 241, 310);
      for (let i = 0; i < 84; i += 1) {
        const column = 1040 + (i * 17 + notices.length * 3) % 221;
        const row = 410 + (i * 43) % 282;
        context.strokeStyle = i % 3 ? '#41672d' : '#b2b672';
        context.lineWidth = i % 4 + 1;
        context.beginPath();
        context.moveTo(column, row);
        context.lineTo(Math.min(column + 10, 1270), row + 27);
        context.stroke();
      }
      context.fillStyle = '#121415';
      context.fillRect(1272, 0, 8, 720);
      context.font = '11px DejaVu Sans, sans-serif';
      context.textAlign = 'right';
      context.lineWidth = 1.5;
      for (const [index, label] of notices.entries()) {
        const line = 578 - (notices.length - 1 - index) * 14;
        context.globalAlpha = index === notices.length - 1 ? .92 : .68;
        context.strokeStyle = '#21281b';
        context.fillStyle = '#f9fbf6';
        context.strokeText(label, 1268, line);
        context.fillText(label, 1268, line);
      }
      context.globalAlpha = 1;
    }
    if (amount !== undefined) {
      context.drawImage(inventory, walletX, 160);
      context.textAlign = 'right';
      context.font = '11px DejaVu Sans, sans-serif';
      context.fillStyle = '#1d1f22';
      context.fillText(amount, walletX + 155, 422);
    }
    context.restore();
  };
  const device = Object.getPrototypeOf(navigator.mediaDevices);
  device.getDisplayMedia = async () => {
    const stream = canvas.captureStream(0);
    [track] = stream.getVideoTracks();
    window.setReplayFrameInterval(65);
    return stream;
  };
}

try {
  const endpoint = await waitFor(async () => {
    if (startupError) throw startupError;
    try {
      const [port] = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n');
      const tabs = await fetch(`http://127.0.0.1:${port}/json/list`).then(response => response.json());
      return tabs.find(tab => tab.url === page)?.webSocketDebuggerUrl;
    } catch {
      return undefined;
    }
  }, 'arranque de Chromium', 15000);
  socket = new WebSocket(endpoint);
  await once(socket, 'open');

  let id = 0;
  const requests = new Map();
  socket.addEventListener('close', () => {
    for (const { reject } of requests.values()) reject(new Error('Chromium closed the test connection.'));
    requests.clear();
  });
  socket.addEventListener('message', event => {
    const response = JSON.parse(event.data);
    const request = requests.get(response.id);
    if (!request) return;
    requests.delete(response.id);
    if (response.error) request.reject(new Error(response.error.message));
    else request.resolve(response.result);
  });
  async function evaluate(expression, userGesture = false) {
    if (socket.readyState !== WebSocket.OPEN) throw new Error('Chromium closed the test connection.');
    const requestId = ++id;
    const response = await new Promise((resolve, reject) => {
      requests.set(requestId, { resolve, reject });
      socket.send(JSON.stringify({ id: requestId, method: 'Runtime.evaluate',
        params: { expression, returnByValue: true, awaitPromise: true, userGesture } }));
    });
    if (response.exceptionDetails) throw new Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text);
    return response.result.value;
  }

  await waitFor(async () => {
    try {
      return await evaluate('document.readyState === "complete" && !!document.getElementById("screen-share")');
    } catch (error) {
      if (!/execution context/i.test(error.message)) throw error;
      return false;
    }
  }, 'carga del tracker');
  if (videoPath) {
    if (expectedMap) {
      const samples = await evaluate(`(${replayVideoMap})()`);
      assert.ok(samples.length, 'no map samples');
      const misses = samples.filter(sample => !sample.mapConfirmed || sample.map !== expectedMap);
      console.log(`${expectedMap} · ${samples.length - misses.length}/${samples.length} samples confirmed`);
      assert.deepEqual(misses, [], 'wrong or unconfirmed minimap samples');
    }
    const expected = cliValue('--amounts');
    if (!expectedMap || expected) {
      const result = await evaluate(`(${replayLocalVideo})()`);
      console.log(JSON.stringify(result));
      if (expected) assert.deepEqual(result.amounts, expected.split(',').map(Number), 'pickup sequence');
    }
  } else if (process.argv.includes('--levels')) {
    const { replayLevels } = await import('./replay-levels.mjs');
    const hud = await readFile(new URL('../test/fixtures/capture-hud.png', import.meta.url));
    const { count, failures } = await evaluate(`(${replayLevels})("data:image/png;base64,${hud.toString('base64')}")`);
    assert.deepEqual(failures, [], 'wrong or missing badge or EXP');
    console.log(`1080p resampled HUD · ${count} level and EXP pairs verified`);
  } else if (process.argv.includes('--map-catalog')) {
    const { count, misses } = await evaluate(`(${replayMapCatalog})()`);
    assert.ok(count, 'empty map catalog');
    console.log(`Synthetic minimaps · ${count - misses.length}/${count} labels confirmed`);
    assert.deepEqual(misses, [], 'wrong or unconfirmed labels');
  } else if (process.argv.includes('--manual-pauses')) {
    const { replayManualPause } = await import('./replay-pauses.mjs');
    await replayManualPause(evaluate, waitFor, process.argv.includes('--overlay'));
  } else await runSyntheticReplay(evaluate);
} finally {
  socket?.close();
  browser.kill();
  replayServer.close();
  await delay(400);
  await rm(profile, { recursive: true, force: true });
}

async function runSyntheticReplay(evaluate) {
  const fixtures = await Promise.all(['capture-hud', 'capture-inventory'].map(async filename => {
    const bytes = await readFile(new URL(`../test/fixtures/${filename}.png`, import.meta.url));
    return `data:image/png;base64,${bytes.toString('base64')}`;
  }));
  await evaluate(`Promise.all(${JSON.stringify(fixtures)}.map(async path => {
    const image = new Image(); image.src = path; await image.decode(); return image;
  })).then(images => (${syntheticCapture})(...images))`);

  const click = id => evaluate(`document.getElementById(${JSON.stringify(id)}).click()`);
  const draw = options => evaluate(`window.renderReplay(${JSON.stringify(options)})`);
  const read = () => evaluate(`(() => {
    const values = document.getElementById('start-form').elements;
    const captured = Object.fromEntries(['level','exp','mesos','character','job','specialization','map'].map(key => [key, values[key].value]));
    captured.mapConfirmed = document.getElementById('capture-map-state').dataset.ready === 'true';
    return captured;
  })()`);
  const overlay = process.argv.includes('--overlay');
  const pip = 'window.documentPictureInPicture.window';
  const field = id => `${pip}?.document.getElementById("${id}")?.textContent`;
  // The original matrix steps the shifted layout and streams fullscreen.
  // Override either axis to distinguish delivery loss from rapid notices.
  const delivery = cliValue('--delivery');
  const cadence = cliValue('--cadence');
  if (delivery && !['continuous', 'stepped'].includes(delivery)) throw new Error('Use --delivery=continuous or stepped');
  if (cadence && !['fast', 'slow'].includes(cadence)) throw new Error('Use --cadence=fast or slow');
  const resolutions = [[1280, 720], [1920, 1080], [2560, 1440], [3840, 2160]];
  const requestedWidths = process.argv.slice(2).filter(argument => /^\d+$/.test(argument));
  for (const [width, height] of resolutions) {
    if (requestedWidths.length && !requestedWidths.includes(String(width))) continue;
    for (const windowed of [false, true]) {
      const mode = { width, height, windowed, longMap: width === 2560, clippedMap: width === 2560 && windowed };
      const label = `${width}×${height} ${windowed ? 'shifted window' : 'fullscreen'}`;
      const defaultSlow = windowed || process.argv.includes('--slow');
      const stepped = delivery ? delivery === 'stepped' : defaultSlow;
      const slow = cadence ? cadence === 'slow' : defaultSlow;
      const noticeInterval = slow ? 1150 : 240;
      await evaluate('document.getElementById("start-form").reset()');
      const retryExp = width === 1280 && !windowed;
      await draw({ ...mode, walletX: windowed ? 977 : 532, amount: '267,790', hideExp: retryExp });
      await click('screen-share');
      try {
        if (retryExp) {
          await waitFor(() => evaluate('document.getElementById("screen-status").textContent.startsWith("Reintentando")'),
            'automatic retry when only EXP is missing');
          const partial = await read();
          assert.equal(partial.exp, '');
          assert.equal(partial.mesos, '267790');
          assert.ok(partial.mapConfirmed && partial.character && partial.specialization && partial.level);
          // The second frame has EXP but the inventory is already closed.
          await draw(mode);
        }
        const values = await waitFor(async () => {
          const state = await read();
          return state.level && state.exp && state.mesos && state.character && state.specialization && state.mapConfirmed && state;
        }, label);
        assert.deepEqual(values, { level: '46', exp: '82689', mesos: '267790', character: 'MaplePilot7',
          job: 'Magician', specialization: 'Wizard (Fire/Poison)',
          map: mode.clippedMap ? 'Shallow Passage · Forgotten Entrance III' : mode.longMap ? 'Victoria Road · The Field Up North of Ellinia' : 'Victoria Road · Kerning City', mapConfirmed: true }, label);
        if (retryExp) {
          await waitFor(() => evaluate('!document.getElementById("screen-read").disabled'), 'retry complete');
          assert.match(await evaluate('document.getElementById("screen-review").textContent'), /267\.790 mesos/);
        }
        if (process.argv.includes('--pauses')) {
          // Restore the inventory closed by the initial EXP retry scenario.
          if (retryExp) {
            await draw({ ...mode, walletX: 532, amount: '267,790' });
            await delay(350);
          }
          const { replayPause } = await import('./replay-pauses.mjs');
          await replayPause({ evaluate, draw, click, mode, waitFor, field, overlay });
          console.log(label + ' · pause, resume, rates and saved totals verified');
          continue;
        }
        if (width === 2560) {
          await waitFor(() => evaluate('!document.getElementById("screen-read").disabled'), `${label} ready to move inventory`);
          await draw({ ...mode, walletX: 183, amount: '174,370' });
          await delay(300);
          await click('screen-read');
          const moved = await waitFor(async () => {
            const state = await read();
            return state.mesos !== values.mesos && state.mesos;
          }, `${label} with inventory moved`);
          assert.equal(moved, '174370', label);
          await waitFor(() => evaluate('!document.getElementById("screen-read").disabled'), `${label} with the second read complete`);
          // A stray OCR suffix at start used to block both final fields.
          if (windowed) await evaluate('document.getElementById("start-form").elements.character.value += "a"');
          await evaluate('document.getElementById("start-form").requestSubmit()');
          await waitFor(() => evaluate('document.getElementById("status").textContent === "En curso"'), 'session start');
          if (overlay) {
            await evaluate('document.getElementById("overlay-toggle").click()', true);
            await waitFor(() => evaluate(`${field('exp')} === "—"`), 'overlay warm-up');
          }
          await draw({ ...mode, notices: [] });
          await delay(500);
          if (stepped) await evaluate('window.setReplayFrameInterval(0)');
          if (stepped && !windowed) await evaluate('window.suspendPresentation = true');
          const notices = [];
          for (const line of ['You received EXP (+2)', 'You received EXP (+2)', 'You have gained mesos (+4)',
            'Snail Shell x1 earned. (Etc)', 'You have gained mesos (+4)']) {
            if (stepped) await delay(noticeInterval);
            notices.push(line);
            await draw({ ...mode, notices, hideLevel: true, expGain: true });
            if (stepped) await evaluate('window.pushReplayFrame()');
            else await delay(noticeInterval);
          }
          await waitFor(() => evaluate('document.getElementById("screen-pickups").textContent === "8"'),
            `${label} with two +4 notices`);
          await delay(800);
          assert.equal(await evaluate('document.getElementById("screen-pickups").textContent'), '8', `${label} without duplicating visible notices`);
          if (stepped) await evaluate('window.setReplayFrameInterval(65)');
          await evaluate('window.suspendPresentation = false');
          await waitFor(() => evaluate('!document.getElementById("screen-read").disabled'), 'reader available');
          await click('screen-read');
          await waitFor(() => evaluate('!document.getElementById("screen-read").disabled'), 'read with the level covered');
          assert.match(await evaluate('document.getElementById("screen-exp").textContent'), /Nv\. 46 · 85\.?921/);
          if (mode.clippedMap) assert.equal((await read()).map, 'Shallow Passage · Forgotten Entrance III');
          // Closing a briefly opened inventory with a truncated number must not reset pickups.
          if (windowed) {
            await draw({ ...mode, walletX: 650, amount: '17,437', expGain: true });
            await delay(350);
            await click('screen-read');
            await waitFor(() => evaluate('document.getElementById("capture-mesos-state").textContent.includes("Verificando")'),
              'truncated wallet pending');
            await delay(1300);
            await draw({ ...mode, notices: [], expGain: true });
            await delay(400);
            assert.equal(await evaluate('document.getElementById("screen-wallet-label").textContent'), 'Saldo estimado');
            assert.equal(await evaluate('document.getElementById("screen-mesos").textContent'), '174.378');
            assert.equal(await evaluate('document.getElementById("screen-pickups").textContent'), '8');
          }
          await draw({ ...mode, walletX: 650, amount: '175,529', expGain: true });
          await delay(250);
          await click('screen-read');
          const net = 'document.getElementById("screen-pickups").textContent';
          await waitFor(() => evaluate(`${net}.replaceAll('.', '').startsWith('1159')`), 'inventory balance reconciles net mesos');
          await waitFor(() => evaluate('!document.getElementById("screen-read").disabled'), 'inventory read complete');
          if (overlay) assert.match(await evaluate(field('source')), /Inventario/);
          await draw({ ...mode, expGain: true, notices: [] });
          await delay(300);
          await click('screen-read');
          await waitFor(() => evaluate('!document.getElementById("screen-read").disabled'), 'inventario cerrado');
          await draw({ ...mode, expGain: true, notices: ['You received EXP (+2)'] });
          await delay(300);
          await draw({ ...mode, expGain: true, notices: ['You received EXP (+2)', 'You have gained mesos (+4)'] });
          await waitFor(() => evaluate(`${net}.replaceAll('.', '').startsWith('1163')`), 'net mesos continue after closing inventory');
          if (windowed) {
            await draw({ ...mode, walletX: 650, amount: '175,533', expGain: true });
            await waitFor(() => evaluate('document.getElementById("screen-mesos").textContent.replaceAll(".", "") === "175533"'),
              'inventory reopening without clicking Read now', 5000);
            await waitFor(() => evaluate('!document.getElementById("screen-read").disabled'), 'automatic balance read complete');
          }
          await draw({ ...mode, expGain: true });
          await delay(240);
          if (windowed) {
            // Freeze the session clock so the live and saved rates use the same denominator.
            await evaluate(`(() => {
              const { current } = JSON.parse(localStorage.getItem('msproject-tracker.v1'));
              window.originalNow = Date.now;
              Date.now = () => current.resumedAt + 120000;
            })()`);
            await waitFor(() => evaluate(`${net}.replaceAll('.', '') === '1163 · 34890 mesos/h'`), 'rate at two active minutes');
            assert.equal(await evaluate('document.getElementById("screen-live").textContent.split("mesos/h").length - 1'), 1);
            if (overlay) {
              assert.equal(await evaluate(field('mesos')), '34.890');
              assert.ok(await evaluate(`document.getElementById("screen-exp").textContent.endsWith(${field('exp')} + " EXP/h")`));
              assert.ok(await evaluate(`document.getElementById("screen-exp-projection").textContent.startsWith(${field('goal')})`));
            }
          }
          await click('stop');
          const finish = 'document.getElementById("finish-form")';
          await waitFor(() => evaluate(`!${finish}.hidden && ${finish}.elements.mesos.value === ''`), 'final balance pending');
          if (overlay) {
            await waitFor(() => evaluate(field('finish-prompt') + '?.includes("Abre el inventario")'), 'final inventory prompt');
            assert.equal(await evaluate(pip + '.document.getElementById("overlay-save").disabled'), true);
          }
          const balance = windowed ? '175,533' : '0';
          await draw({ ...mode, walletX: 977, amount: balance, expGain: true });
          await waitFor(() => evaluate(`${finish}.elements.mesos.value === '${balance.replace(',', '')}' && ${finish}.elements.exp.value === '85921'`),
            'final balance read after opening inventory');
          assert.equal(await evaluate('document.getElementById("finish-name-hint").hidden'), !windowed);
          const history = 'JSON.parse(localStorage.getItem("msproject-tracker.v1")).history';
          const historyLength = await evaluate(`${history}.length`);
          await evaluate(`${finish}.requestSubmit()`);
          const saved = await waitFor(() => evaluate(`${history}.length === ${historyLength + 1} && ${history}[0]`), 'saved result');
          assert.equal(saved.netMesos, windowed ? 1163 : -174370, 'net balance when saving');
          if (windowed) {
            assert.equal(saved.character, 'MaplePilot7a');
            assert.equal(saved.mesosPerHour, 34890);
            assert.equal(await evaluate('document.getElementById("result-mesos-rate").textContent.replaceAll(".", "")'), '34890');
          }
          assert.equal(saved.pickupSummary.mesos, 12);
          assert.equal(saved.pickupSummary.notices, 3);
          if (stepped && slow) assert.equal(saved.pickupSummary.partial, true, 'video gaps are recorded');
        }
        const pickups = width === 2560
          ? ` · +4 notices, inventory reconciliation, and 85,921 EXP with level covered · ${stepped ? 'stepped' : 'continuous'}, ${noticeInterval} ms notice interval`
          : '';
        console.log(`${label} · EXP, name, map, and balance verified${pickups}`);
      } catch (error) {
        const status = await evaluate(`['screen-review', 'screen-pickups', 'screen-pickups-status','pause-prompt','screen-status','message']
          .map(id => document.getElementById(id).textContent)`);
        console.error(label, await read(), status);
        if (process.argv.includes('--pauses')) {
          console.error(await evaluate(`[JSON.parse(localStorage.getItem('msproject-tracker.v1'))?.current?.pauses,
            Array.from(document.querySelectorAll('#finish-form :invalid'), field => [field.name, field.validationMessage])]`));
        }
        throw error;
      } finally {
        await evaluate('if (window.originalNow) { Date.now = window.originalNow; delete window.originalNow; }');
        await click('screen-stop');
      }
    }
  }
}
