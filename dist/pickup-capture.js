import { createOcrWorker } from './ocr-worker.js?v=0.9.5';
import { panelPixels } from './ocr-pixels.js?v=0.9.5';
import { PICKUP_WIDTH, PICKUP_HEIGHT, PICKUP_SEARCH_HEIGHT, parsePickupMesos, pickupRows, pickupArrivals, pickupRowBounds, pickupRowSimilarity, pickupStackCandidates } from './pickup-log.js?v=0.9.5';

const SAMPLE_MS = 75;
const MAX_QUEUE = 24;
const RECOVER_MS = 5000;

export function pickupTextImage(source, slot, highContrast = false, top = 0) {
  const box = pickupRowBounds(slot, top);
  const pixels = panelPixels(source, { ...box, x0: 35, x1: PICKUP_WIDTH - 2 },
    { invert: true, whiteText: true, blackPoint: highContrast ? 124 : 64, height: 48 });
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
  let previousSearch;
  let searchTops = [];
  let lastVideoTime;
  let feedWidth;
  let feedHeight;
  let worker;
  let processing;

  async function readQueue() {
    while (run?.queue.length) {
      const owner = run;
      const priority = owner.band === undefined ? owner.queue.findIndex(job => job.band === owner.preferredBand && job.newest) : -1;
      const [job] = owner.queue.splice(Math.max(0, priority), 1);
      const { source, slot, band, top, layout } = job;
      if (layout !== owner.layout || owner.band !== undefined && band !== owner.band) continue;
      try {
        worker ??= await createOcrWorker();
        await worker.setParameters({ tessedit_pageseg_mode: '7', tessedit_char_whitelist: '' });
        let { data } = await worker.recognize(pickupTextImage(source, slot, false, top));
        let amount = parsePickupMesos(data.text);
        let anchor = /^you\s+received\s+exp\s*\(\+\d+[,.\d]*\)/i.test(data.text.trim());
        let unreadable = false;
        if (amount === undefined && !anchor && /g[aou]in|mes[o0]|\(\+\d/i.test(data.text)) {
          const retry = job.recent ?? job;
          ({ data } = await worker.recognize(pickupTextImage(retry.source, retry.slot, true, top)));
          amount = parsePickupMesos(data.text);
          anchor ||= /^you\s+received\s+exp\s*\(\+\d+[,.\d]*\)/i.test(data.text.trim());
          unreadable = amount === undefined && /mes[o0]/i.test(data.text);
        }
        if (run !== owner || owner.layout !== layout) continue;
        if (unreadable) owner.warningBands.add(band);
        if (amount !== undefined) {
          if (owner.band === undefined) {
            owner.band = band;
            owner.queue = owner.queue.filter(queued => queued.band === band);
          }
        }
        if (amount !== undefined || (anchor && owner.band === band)) owner.lastNoticeAt = Date.now();
        if (owner.warningBands.has(owner.band)) owner.incomplete = true;
        if (amount !== undefined && Number.isSafeInteger(owner.total + amount)) {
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

  function trackStack(band, source, top = 0, previousSource, fresh = false) {
    const rows = pickupRows(source, top);
    const old = previousSource ? pickupRows(previousSource, top) : previous[band];
    previous[band] = rows;
    if (!old) return;
    const change = pickupArrivals(old, rows);
    const last = rows.length - 1;
    if (fresh && !change.slots.includes(last) && rows[last] && pickupRowSimilarity(old[last], rows[last]) < .52) {
      // The changed right-aligned strokes have already localized a fresh
      // line. Let OCR verify it even when scenery obscures the older rows.
      change.slots.push(last);
    }
    if (change.uncertain) {
      run.warningBands.add(band);
      if (run.band === band) run.incomplete = true;
    }
    const visibleJobs = change.uncertain ? [] : (tracked[band] ?? []).slice(change.shift);
    const now = run.lastFrameAt;
    for (const [slot, job] of visibleJobs.entries()) {
      if (job && now - job.at <= 500 && pickupRowSimilarity(old[slot + change.shift], rows[slot]) >= .6) {
        job.recent = { source, slot };
      }
    }
    tracked[band] = visibleJobs;
    for (const slot of change.slots) {
      const newest = slot === last;
      if (run.queue.length >= MAX_QUEUE) {
        const replace = run.band === undefined && (band === run.preferredBand || typeof band === 'number') && newest
          ? run.queue.findIndex(job => job.band !== band && job.band !== run.preferredBand) : -1;
        if (replace < 0) {
          run.warningBands.add(band);
          if (run.band === band) run.incomplete = true;
          continue;
        }
        const [removed] = run.queue.splice(replace, 1);
        run.warningBands.add(removed.band);
      }
      const job = { source, slot, band, top, newest, at: now, layout: run.layout };
      visibleJobs[slot] = job;
      run.queue.push(job);
    }
  }

  function sample() {
    if (!video || !regions?.length || !run || video.readyState < 2 || video.currentTime === lastVideoTime ||
        video.videoWidth !== feedWidth || video.videoHeight !== feedHeight) return;
    lastVideoTime = video.currentTime;
    const now = Date.now();
    if (run.band !== undefined && now - run.lastNoticeAt > RECOVER_MS && !run.queue.length && !processing) {
      run.band = undefined;
      run.preferredBand = undefined;
      previousSearch = undefined;
      searchTops = [];
      previous = [];
      tracked = [];
    }
    if (run.lastFrameAt && now - run.lastFrameAt > 750) {
      run.incomplete = true;
      previous = [];
      tracked = [];
      previousSearch = undefined;
      searchTops = [];
    }
    run.lastFrameAt = now;

    for (const [band, region] of regions.entries()) {
      const searching = region.search;
      if (run.band !== undefined && (searching ? typeof run.band !== 'string' : band !== run.band)) continue;
      if (region.x1 > video.videoWidth + 1 || region.y1 > video.videoHeight + 1) continue;
      const height = searching ? PICKUP_SEARCH_HEIGHT : PICKUP_HEIGHT;
      if (canvas.height !== height) canvas.height = height;
      context.drawImage(video, region.x0, region.y0, region.x1 - region.x0, region.y1 - region.y0, 0, 0, PICKUP_WIDTH, height);
      const source = context.getImageData(0, 0, PICKUP_WIDTH, height);
      if (!searching) trackStack(band, source);
      else {
        if (previousSearch) {
          let fresh = [];
          if (run.band === undefined) {
            const fixedTops = regions.slice(0, band).map(fixed => (fixed.y0 - region.y0) * height / (region.y1 - region.y0));
            const candidates = pickupStackCandidates(source, previousSearch).map(top => ({
              top: searchTops.find(previous => Math.abs(previous - top) < 3) ?? top,
              fixed: fixedTops.findIndex(known => Math.abs(known - top) < 3)
            }));
            const best = candidates[0];
            if (best) run.preferredBand = best.fixed >= 0 ? best.fixed : `search:${best.top}`;
            // Keep sampling plausible positions while their OCR jobs run.
            // A second notice may arrive before the first confirms the layout.
            const discovered = candidates.filter(candidate => candidate.fixed < 0).map(candidate => candidate.top);
            fresh = discovered;
            searchTops = [...new Set([...discovered, ...searchTops])].slice(0, 4);
          }
          const tops = run.band === undefined ? searchTops : [Number(run.band.slice('search:'.length))];
          for (const top of tops) trackStack(`search:${top}`, source, top, previousSearch, fresh.includes(top));
        }
        previousSearch = source;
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
      run = session ? { id: session.id, total: 0, count: 0, incomplete: false, queue: [], layout: 0, warningBands: new Set() } : null;
      previous = [];
      tracked = [];
      previousSearch = undefined;
      searchTops = [];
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
    if (running && run && nextRegions && regions && nextRegions !== regions) {
      run.layout += 1;
      run.queue.length = 0;
      run.band = undefined;
      run.preferredBand = undefined;
      run.warningBands.clear();
    }
    regions = nextRegions;
    previous = [];
    tracked = [];
    previousSearch = undefined;
    searchTops = [];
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
      lastFrameAt: run.lastFrameAt, located: run.band !== undefined || run.count > 0 };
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
