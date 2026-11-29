import { createOcrWorker } from './ocr-worker.js?v=0.9.1';
import { panelPixels } from './ocr-pixels.js?v=0.9.1';
import { PICKUP_WIDTH, PICKUP_HEIGHT, parsePickupMesos, pickupRows, pickupArrivals, pickupRowBounds, pickupRowSimilarity } from './pickup-log.js?v=0.9.1';

const SAMPLE_MS = 75;
const MAX_QUEUE = 24;

export function pickupTextImage(source, slot, highContrast = false) {
  const box = pickupRowBounds(slot);
  const pixels = panelPixels(source, { ...box, x0: 35, x1: PICKUP_WIDTH - 2 },
    { invert: true, whiteText: true, blackPoint: highContrast ? 123 : 75, height: 42 });
  const canvas = document.createElement('canvas');
  canvas.width = pixels.width;
  canvas.height = pixels.height;
  const context = canvas.getContext('2d');
  const image = context.createImageData(pixels.width, pixels.height);
  image.data.set(pixels.data);
  context.putImageData(image, 0, 0);
  return canvas;
}

export function setupPickupCapture() {
  const canvas = document.createElement('canvas');
  canvas.width = PICKUP_WIDTH;
  canvas.height = PICKUP_HEIGHT;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  let run;
  let video;
  let regions;
  let timer;
  let frameCallback;
  let previous = [];
  let tracked = [];
  let lastVideoTime;
  let feedWidth;
  let feedHeight;
  let worker;
  let processing;

  async function readQueue() {
    while (run?.queue.length) {
      const owner = run;
      const job = owner.queue.shift();
      const { source, slot, band } = job;
      if (owner.band !== undefined && band !== owner.band) continue;
      try {
        worker ??= await createOcrWorker();
        await worker.setParameters({ tessedit_pageseg_mode: '7', tessedit_char_whitelist: '' });
        let { data } = await worker.recognize(pickupTextImage(source, slot));
        let amount = parsePickupMesos(data.text);
        let anchor = /^you\s+received\s+exp\s*\(\+\d+[,.\d]*\)/i.test(data.text.trim());
        if (amount === undefined && !anchor && /g[aou]in|mes[o0]|\(\+\d/i.test(data.text)) {
          const retry = job.recent ?? job;
          ({ data } = await worker.recognize(pickupTextImage(retry.source, retry.slot, true)));
          amount = parsePickupMesos(data.text);
          anchor ||= /^you\s+received\s+exp\s*\(\+\d+[,.\d]*\)/i.test(data.text.trim());
          if (amount === undefined && /mes[o0]/i.test(data.text)) owner.incomplete = true;
        }
        if (run === owner && (amount !== undefined || anchor)) {
          owner.band ??= band;
          if (owner.warningBands.has(band)) owner.incomplete = true;
        }
        if (run === owner && amount !== undefined && Number.isSafeInteger(owner.total + amount)) {
          owner.total += amount;
          owner.count += 1;
        }
      } catch {
        owner.incomplete = true;
        worker?.terminate();
        worker = null;
      }
    }
  }

  function sample() {
    if (!video || !regions?.length || !run || video.readyState < 2 || video.currentTime === lastVideoTime ||
        video.videoWidth !== feedWidth || video.videoHeight !== feedHeight) return;
    lastVideoTime = video.currentTime;
    const now = Date.now();
    if (run.lastFrameAt && now - run.lastFrameAt > 750) {
      run.incomplete = true;
      previous = [];
      tracked = [];
    }
    run.lastFrameAt = now;

    for (const [band, region] of regions.entries()) {
      if (run.band !== undefined && band !== run.band) continue;
      if (region.x1 > video.videoWidth + 1 || region.y1 > video.videoHeight + 1) continue;
      context.drawImage(video, region.x0, region.y0, region.x1 - region.x0, region.y1 - region.y0, 0, 0, PICKUP_WIDTH, PICKUP_HEIGHT);
      const source = context.getImageData(0, 0, PICKUP_WIDTH, PICKUP_HEIGHT);
      const rows = pickupRows(source);
      const old = previous[band];
      const change = old && pickupArrivals(old, rows);
      previous[band] = rows;
      if (!change) continue;
      if (change.uncertain) {
        run.warningBands.add(band);
        if (run.band === band) run.incomplete = true;
      }
      const visibleJobs = change.uncertain ? [] : (tracked[band] ?? []).slice(change.shift);
      for (const [slot, job] of visibleJobs.entries()) {
        if (job && now - job.at <= 500 && pickupRowSimilarity(old[slot + change.shift], rows[slot]) >= .6) {
          job.recent = { source, slot };
        }
      }
      tracked[band] = visibleJobs;
      for (const slot of change.slots) {
        if (run.queue.length < MAX_QUEUE) {
          const job = { source, slot, band, at: now };
          visibleJobs[slot] = job;
          run.queue.push(job);
        }
        else run.incomplete = true;
      }
    }
    if (!processing && run.queue.length) {
      processing = readQueue().finally(() => {
        processing = null;
        if (!run && worker) { worker.terminate(); worker = null; }
      });
    }
  }

  function sync(session, nextVideo, nextRegions) {
    if (run?.id !== session?.id) {
      if (run) run.queue.length = 0;
      run = session ? { id: session.id, total: 0, count: 0, incomplete: false, queue: [], warningBands: new Set() } : null;
      previous = [];
      tracked = [];
      lastVideoTime = undefined;
      if (!run && worker && !processing) { worker.terminate(); worker = null; }
    }
    const running = session?.status === 'running';
    const feed = running && nextRegions ? nextVideo : null;
    if (feed === video && nextRegions === regions && (feed ? timer !== undefined : timer === undefined)) return;
    if (running && run && (video || run.lastFrameAt)) run.incomplete = true;
    clearInterval(timer);
    if (frameCallback !== undefined) video?.cancelVideoFrameCallback?.(frameCallback);
    frameCallback = undefined;
    timer = undefined;
    video = feed;
    if (run && nextRegions && regions && nextRegions !== regions) {
      run.band = undefined;
      run.warningBands.clear();
    }
    regions = nextRegions;
    previous = [];
    tracked = [];
    lastVideoTime = undefined;
    if (video) {
      if (!run.lastFrameAt && (session.activeMs || Date.now() - session.resumedAt > 2000)) run.incomplete = true;
      run.lastFrameAt = 0;
      feedWidth = video.videoWidth;
      feedHeight = video.videoHeight;
      timer = setInterval(sample, SAMPLE_MS);
      const onFrame = () => {
        if (video !== feed) return;
        sample();
        frameCallback = video.requestVideoFrameCallback(onFrame);
      };
      frameCallback = video.requestVideoFrameCallback?.(onFrame);
      sample();
    }
  }

  function snapshot(id) {
    if (run?.id !== id || (!run.lastFrameAt && !run.count)) return null;
    return { total: run.total, count: run.count, incomplete: run.incomplete,
      lastFrameAt: run.lastFrameAt, located: run.band !== undefined };
  }

  async function finish(id) {
    if (run?.id !== id) return null;
    if (processing) {
      let wait;
      await Promise.race([processing, new Promise(resolve => { wait = setTimeout(resolve, 2500); })]);
      clearTimeout(wait);
    }
    const result = snapshot(id);
    return result && { mesos: result.total, notices: result.count,
      partial: result.incomplete || !result.located || Boolean(processing) };
  }

  return { sync, snapshot, finish };
}
