import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { server } from '../server.mjs';

const profile = await mkdtemp(join(tmpdir(), 'msproject-replay-'));
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const page = `http://127.0.0.1:${server.address().port}/`;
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
  window.renderReplay = ({ width, height, windowed, walletX, amount, longMap, clippedMap, hideLevel, expGain, notices }) => {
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
    if (expGain) {
      context.fillStyle = '#24282c';
      context.fillRect(679, 687, 122, 15);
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
    for (const { reject } of requests.values()) reject(new Error('Chromium cerró la conexión de prueba.'));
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
  async function evaluate(expression) {
    if (socket.readyState !== WebSocket.OPEN) throw new Error('Chromium cerró la conexión de prueba.');
    const requestId = ++id;
    const response = await new Promise((resolve, reject) => {
      requests.set(requestId, { resolve, reject });
      socket.send(JSON.stringify({ id: requestId, method: 'Runtime.evaluate',
        params: { expression, returnByValue: true, awaitPromise: true } }));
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
  const resolutions = [[1280, 720], [1920, 1080], [2560, 1440], [3840, 2160]];
  const requestedWidths = process.argv.slice(2).filter(argument => /^\d+$/.test(argument));
  for (const [width, height] of resolutions) {
    if (requestedWidths.length && !requestedWidths.includes(String(width))) continue;
    for (const windowed of [false, true]) {
      const mode = { width, height, windowed, longMap: width === 2560, clippedMap: width === 2560 && windowed };
      const label = `${width}×${height} ${windowed ? 'ventana desplazada' : 'pantalla completa'}`;
      const slow = windowed || process.argv.includes('--slow');
      await evaluate('document.getElementById("start-form").reset()');
      await draw({ ...mode, walletX: windowed ? 977 : 532, amount: '267,790' });
      await click('screen-share');
      try {
        const values = await waitFor(async () => {
          const state = await read();
          return state.level && state.exp && state.mesos && state.character && state.specialization && state.mapConfirmed && state;
        }, label);
        assert.deepEqual(values, { level: '46', exp: '82689', mesos: '267790', character: 'MaplePilot7',
          job: 'Magician', specialization: 'Wizard (Fire/Poison)',
          map: mode.clippedMap ? 'Shallow Passage · Forgotten Entrance III' : mode.longMap ? 'Victoria Road · The Field Up North of Ellinia' : 'Victoria Road · Kerning City', mapConfirmed: true }, label);
        if (width === 2560) {
          await waitFor(() => evaluate('!document.getElementById("screen-read").disabled'), `${label} listo para mover el inventario`);
          await draw({ ...mode, walletX: 183, amount: '174,370' });
          await delay(300);
          await click('screen-read');
          const moved = await waitFor(async () => {
            const state = await read();
            return state.mesos !== values.mesos && state.mesos;
          }, `${label} con el inventario movido`);
          assert.equal(moved, '174370', label);
          await waitFor(() => evaluate('!document.getElementById("screen-read").disabled'), `${label} con la segunda lectura completa`);
          await evaluate('document.getElementById("start-form").requestSubmit()');
          await waitFor(() => evaluate('document.getElementById("status").textContent === "En curso"'), 'inicio de sesión');
          await draw({ ...mode, notices: [] });
          await delay(500);
          if (slow) await evaluate('window.setReplayFrameInterval(0)');
          if (slow && !windowed) await evaluate('window.suspendPresentation = true');
          const notices = [];
          for (const line of ['You received EXP (+2)', 'You received EXP (+2)', 'You have gained mesos (+4)',
            'Snail Shell x1 earned. (Etc)', 'You have gained mesos (+4)']) {
            if (slow) await delay(1150);
            notices.push(line);
            await draw({ ...mode, notices, hideLevel: true, expGain: true });
            if (slow) await evaluate('window.pushReplayFrame()');
            else await delay(240);
          }
          await waitFor(() => evaluate('document.getElementById("screen-pickups").textContent === "8"'),
            `${label} con dos avisos de +4`);
          await delay(800);
          assert.equal(await evaluate('document.getElementById("screen-pickups").textContent'), '8', `${label} sin duplicar los avisos visibles`);
          if (slow) await evaluate('window.setReplayFrameInterval(65)');
          await evaluate('window.suspendPresentation = false');
          await waitFor(() => evaluate('!document.getElementById("screen-read").disabled'), 'lectura disponible');
          await click('screen-read');
          await waitFor(() => evaluate('!document.getElementById("screen-read").disabled'), 'lectura con el nivel tapado');
          assert.match(await evaluate('document.getElementById("screen-exp").textContent'), /Nv\. 46 · 85\.?921/);
          if (mode.clippedMap) assert.equal((await read()).map, 'Shallow Passage · Forgotten Entrance III');
          await draw({ ...mode, expGain: true });
          await delay(240);
          await click('stop');
          const finish = 'document.getElementById("finish-form")';
          await waitFor(() => evaluate(`!${finish}.hidden && ${finish}.elements.mesos.value === ''`), 'saldo final pendiente');
          await draw({ ...mode, walletX: 977, amount: '0', expGain: true });
          await waitFor(() => evaluate(`${finish}.elements.mesos.value === '0' && ${finish}.elements.exp.value === '85921'`),
            'saldo final leído al abrir el inventario');
          const history = 'JSON.parse(localStorage.getItem("msproject-tracker.v1")).history';
          const historyLength = await evaluate(`${history}.length`);
          await evaluate(`${finish}.requestSubmit()`);
          const saved = await waitFor(() => evaluate(`${history}.length === ${historyLength + 1} && ${history}[0]`), 'resultado guardado');
          assert.equal(saved.netMesos, -174370, 'saldo neto al guardar con saldo final cero');
          assert.equal(saved.pickupSummary.mesos, 8);
          assert.equal(saved.pickupSummary.notices, 2);
          if (slow) assert.equal(saved.pickupSummary.partial, true, 'los huecos de vídeo quedan registrados');
        }
        console.log(`${label} · EXP, nombre, mapa y saldo verificados${width === 2560 ? ' · dos recogidas de +4 sin duplicados y EXP 85.921 con nivel tapado' : ''}${width === 2560 && slow ? ' · fotogramas separados por al menos 1,15 s' : ''}`);
      } catch (error) {
        const status = await evaluate(`['screen-review', 'screen-pickups', 'screen-pickups-status']
          .map(id => document.getElementById(id).textContent)`);
        console.error(label, await read(), status);
        throw error;
      } finally {
        await click('screen-stop');
      }
    }
  }
} finally {
  socket?.close();
  browser.kill();
  server.close();
  await delay(400);
  await rm(profile, { recursive: true, force: true });
}
