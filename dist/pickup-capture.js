import { createOcrWorker } from './ocr-worker.js?v=0.9.7';
import { panelPixels } from './ocr-pixels.js?v=0.9.7';
import { PICKUP_WIDTH, PICKUP_HEIGHT, PICKUP_SEARCH_HEIGHT, parsePickupMesos, pickupRows, pickupArrivals, pickupRowBounds, pickupRowSimilarity, pickupStackCandidates } from './pickup-log.js?v=0.9.7';

const SAMPLE_MS = 75;
const MAX_QUEUE = 24;
const GAP_WARNING_MS = 750;
const MAX_FRAME_GAP_MS = 5000;
const RECOVER_MS = 5000;

export function pickupTextImage(source, slot, highContrast = false, top = 0) {
  const box = pickupRowBounds(slot, top);
  const pixels = panelPixels(source, { ...box, x0: highContrast ? 80 : 35, x1: PICKUP_WIDTH - 2 },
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

export function setupPickupCapture(onCount) {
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
  let lastVideoFrame;
  let directFeed;
  let feedWidth;
  let feedHeight;
  let worker;
  let processing;

  async function readQueue() {
    while (run?.queue.length) {
      const owner = run;
      const activeLayout = owner.queue[0].layout;
      const priority = activeLayout.band === undefined ? owner.queue.findIndex(job =>
        job.layout === activeLayout && job.band === activeLayout.preferredBand && job.newest) : -1;
      const [job] = owner.queue.splice(Math.max(0, priority), 1);
      const { source, slot, band, top, layout } = job;
      if (layout.band !== undefined && band !== layout.band) continue;
      try {
        worker ??= await createOcrWorker();
        await worker.setParameters({ tessedit_pageseg_mode: '7', tessedit_char_whitelist: '' });
        let { data } = await worker.recognize(pickupTextImage(source, slot, false, top));
        let amount = parsePickupMesos(data.text);
        let anchor = /^you\s+received\s+exp\s*\(\+\d+[,.\d]*\)/i.test(data.text.trim());
        let mentionsMesos = /mes[o0][s5]/i.test(data.text);
        if (amount === undefined && !anchor && (job.newest && band === layout.preferredBand || /g[aou]in|mes[o0]|\(\+\d/i.test(data.text))) {
          const retry = job.recent ?? job;
          ({ data } = await worker.recognize(pickupTextImage(retry.source, retry.slot, true, top)));
          amount = parsePickupMesos(data.text);
          anchor ||= /^you\s+received\s+exp\s*\(\+\d+[,.\d]*\)/i.test(data.text.trim());
          mentionsMesos ||= /mes[o0][s5]/i.test(data.text);
        }
        if (run !== owner) continue;
        if (amount === undefined && mentionsMesos) {
          layout.warningBands.add(band);
          owner.lastUnreadableAt = job.at;
        }
        if (amount !== undefined && layout.band === undefined) {
          layout.band = band;
          owner.queue = owner.queue.filter(queued => queued.layout !== layout || queued.band === band);
        }
        if (amount !== undefined || (anchor && layout.band === band)) layout.lastNoticeAt = Date.now();
        if (layout.warningBands.has(layout.band)) owner.incomplete = true;
        if (amount !== undefined && Number.isSafeInteger(owner.total + amount)) {
          owner.total += amount;
          owner.count += 1;
          owner.lastPickupAt = Math.max(owner.lastPickupAt ?? 0, job.at);
          onCount?.();
        }
      } catch {
        owner.incomplete = true;
        worker?.terminate();
        worker = null;
      }
    }
  }

  function trackStack(band, source, top = 0, previousSource, fresh = false) {
    const layout = run.layout;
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
      layout.warningBands.add(band);
      if (layout.band === band) run.incomplete = true;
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
        const replace = layout.band === undefined && (band === layout.preferredBand || typeof band === 'number') && newest
          ? run.queue.findIndex(job => job.layout === layout && job.band !== band && job.band !== layout.preferredBand) : -1;
        if (replace < 0) {
          layout.warningBands.add(band);
          if (layout.band === band) run.incomplete = true;
          continue;
        }
        const [removed] = run.queue.splice(replace, 1);
        layout.warningBands.add(removed.band);
      }
      const job = { source, slot, band, top, newest, at: now, layout };
      visibleJobs[slot] = job;
      run.queue.push(job);
    }
  }

  function sample(frame) {
    if (!video || !regions?.length || !run) return;
    if (frame) {
      if (frame.displayWidth !== feedWidth || frame.displayHeight !== feedHeight) return;
    } else {
      if (directFeed?.receivedAt && Date.now() - directFeed.receivedAt < 2000) return;
      // The playback clock can advance between actual frames on a detached video.
      const delivered = video.getVideoPlaybackQuality?.().totalVideoFrames;
      const frameKey = delivered > 0 ? delivered : video.currentTime;
      if (video.readyState < 2 || frameKey === lastVideoFrame ||
          video.videoWidth !== feedWidth || video.videoHeight !== feedHeight) return;
      lastVideoFrame = frameKey;
    }
    const now = Date.now();
    const layout = run.layout;
    if (layout.band !== undefined && now - layout.lastNoticeAt > RECOVER_MS && !run.queue.length && !processing) {
      layout.band = undefined;
      layout.preferredBand = undefined;
      previousSearch = undefined;
      searchTops = [];
      previous = [];
      tracked = [];
    }
    const gap = run.lastFrameAt ? now - run.lastFrameAt : 0;
    if (gap > GAP_WARNING_MS) run.incomplete = true;
    // Slow delivery can still show the same notices in a later frame. Keep
    // their positions through short gaps so every slow frame isn't a baseline.
    if (gap > MAX_FRAME_GAP_MS) {
      previous = [];
      tracked = [];
      previousSearch = undefined;
      searchTops = [];
    }
    run.lastFrameAt = now;

    for (const [band, region] of regions.entries()) {
      const searching = region.search;
      if (layout.band !== undefined && (searching ? typeof layout.band !== 'string' : band !== layout.band)) continue;
      if (region.x1 > feedWidth + 1 || region.y1 > feedHeight + 1) continue;
      const height = searching ? PICKUP_SEARCH_HEIGHT : PICKUP_HEIGHT;
      if (canvas.height !== height) canvas.height = height;
      context.drawImage(frame ?? video, region.x0, region.y0, region.x1 - region.x0, region.y1 - region.y0, 0, 0, PICKUP_WIDTH, height);
      const source = context.getImageData(0, 0, PICKUP_WIDTH, height);
      if (!searching) trackStack(band, source);
      else {
        if (previousSearch) {
          let fresh = [];
          if (layout.band === undefined) {
            const fixedTops = regions.slice(0, band).map(fixed => (fixed.y0 - region.y0) * height / (region.y1 - region.y0));
            const candidates = pickupStackCandidates(source, previousSearch).map(top => ({
              top: searchTops.find(previous => Math.abs(previous - top) < 3) ?? top,
              fixed: fixedTops.findIndex(known => Math.abs(known - top) < 3)
            }));
            const best = candidates[0];
            if (best) layout.preferredBand = best.fixed >= 0 ? best.fixed : `search:${best.top}`;
            // Keep sampling plausible positions while their OCR jobs run.
            // A second notice may arrive before the first confirms the layout.
            const discovered = candidates.filter(candidate => candidate.fixed < 0).map(candidate => candidate.top);
            fresh = discovered;
            searchTops = [...new Set([...discovered, ...searchTops])].slice(0, 4);
          }
          const tops = layout.band === undefined ? searchTops : [Number(layout.band.slice('search:'.length))];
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

  // A background tab may stop presenting video frames while the capture
  // track still supplies them. A clone leaves the shared HUD video untouched.
  async function readTrack(track) {
    if (!track || !globalThis.MediaStreamTrackProcessor) return;
    let feed;
    try {
      feed = { track: track.clone() };
      feed.reader = new MediaStreamTrackProcessor({ track: feed.track, maxBufferSize: 1 }).readable.getReader();
      directFeed = feed;
      while (directFeed === feed) {
        const { done, value } = await feed.reader.read();
        if (done) break;
        try {
          if (directFeed === feed) {
            feed.receivedAt = Date.now();
            sample(value);
          }
        } finally { value.close(); }
      }
    } catch {
      // The video callback and polling continue on browsers without this API.
    } finally {
      if (directFeed === feed) directFeed = null;
      feed?.reader?.releaseLock();
      feed?.track.stop();
    }
  }

  function sync(session, nextVideo, nextRegions) {
    if (run?.id !== session?.id) {
      if (run) run.queue.length = 0;
      run = session ? { id: session.id, total: 0, count: 0, incomplete: false, queue: [], layout: { warningBands: new Set() } } : null;
      previous = [];
      tracked = [];
      previousSearch = undefined;
      searchTops = [];
      lastVideoFrame = undefined;
      if (!run && worker && !processing) { worker.terminate(); worker = null; }
    }
    const running = session?.status === 'running';
    const feed = running && nextRegions ? nextVideo : null;
    if (feed === video && nextRegions === regions && (feed ? timer !== undefined : timer === undefined)) return;
    if (running && run && (video || run.lastFrameAt)) run.incomplete = true;
    if (directFeed) {
      directFeed.reader.cancel().catch(() => {});
      directFeed = null;
    }
    clearInterval(timer);
    if (frameCallback !== undefined) video?.cancelVideoFrameCallback?.(frameCallback);
    frameCallback = undefined;
    timer = undefined;
    video = feed;
    if (running && run && nextRegions && regions && nextRegions !== regions) {
      // Existing jobs own their captured pixels. Finish them while the new
      // crop establishes a fresh baseline with the still-visible notices.
      run.layout = { warningBands: new Set() };
    }
    regions = nextRegions;
    previous = [];
    tracked = [];
    previousSearch = undefined;
    searchTops = [];
    lastVideoFrame = undefined;
    if (video) {
      if (!run.lastFrameAt && (session.activeMs || Date.now() - session.resumedAt > 2000)) run.incomplete = true;
      run.lastFrameAt = 0;
      feedWidth = video.videoWidth;
      feedHeight = video.videoHeight;
      readTrack(video.srcObject?.getVideoTracks()[0]);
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
      lastFrameAt: run.lastFrameAt, lastPickupAt: run.lastPickupAt, lastUnreadableAt: run.lastUnreadableAt, located: run.layout.band !== undefined || run.count > 0 };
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
