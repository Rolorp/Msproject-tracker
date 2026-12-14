import { openPause } from './pauses.js?v=0.10.1';
import { createOcrWorker } from './ocr-worker.js?v=0.10.1';
import { panelPixels } from './ocr-pixels.js?v=0.10.1';
import { PICKUP_WIDTH, PICKUP_HEIGHT, PICKUP_SEARCH_HEIGHT, parsePickupMesos, pickupRows, pickupArrivals, pickupRowBounds, pickupRowSimilarity, pickupStackCandidates } from './pickup-log.js?v=0.10.1';
import { isWalletVisible } from './ocr-image.js?v=0.10.1';
import { createMesosCounter } from './session.js?v=0.10.1';
import { locatePickupNotices, followPickupNotices } from './pickup-notices.js?v=0.10.1';

const SAMPLE_MS = 75;
const MAX_QUEUE = 24;
const GAP_WARNING_MS = 750;
const MAX_FRAME_GAP_MS = 5000;
const RECOVER_MS = 5000;

export function pickupTextImage(source, slot, highContrast = false, top = 0) {
  const box = pickupRowBounds(slot, top);
  const pixels = panelPixels(source, { ...box, x0: highContrast ? 80 : 35, x1: PICKUP_WIDTH - 2 },
    { invert: true, whiteText: true, blackPoint: highContrast ? 124 : 64, height: 48 });
  return pixelsToCanvas(pixels);
}

function pixelsToCanvas(pixels) {
  const canvas = document.createElement('canvas');
  canvas.width = pixels.width;
  canvas.height = pixels.height;
  const context = canvas.getContext('2d');
  const image = context.createImageData(pixels.width, pixels.height);
  image.data.set(pixels.data);
  context.putImageData(image, 0, 0);
  return canvas;
}

export function setupPickupCapture(onCount, onWalletOpen) {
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

  function count(owner, amount, at) {
    if (!Number.isSafeInteger(owner.total + amount)) return;
    owner.total += amount;
    owner.count++;
    owner.lastPickupAt = Math.max(owner.lastPickupAt ?? 0, at);
    // A job from a previous interval may still finish. Preserve its audit
    // count without crediting it to the newly opened interval.
    if (!owner.frozen && at >= (owner.intervalAt ?? 0)) owner.earnings.notice(amount, at);
    onCount?.();
  }

  function acceptNotice(owner, layout, event, amount) {
    layout.confirmedFont = true;
    event.counted = true;
    if (event.baseline || event.bottom?.amount === amount) return;
    if (event.bottom) event.bottom.amount = amount;
    count(owner, amount, event.at);
  }

  async function readAmount(job) {
    const { source, line } = job;
    const box = { x0: line.x + 52, y0: line.y - 4, y1: line.y + 11 };
    await worker.setParameters({ tessedit_pageseg_mode: '7', tessedit_char_whitelist: '0123456789,.+()' });
    // Require agreement from two crops. The first is only digits and the
    // closing parenthesis, the second includes the game's opening "(+".
    const votes = new Map();
    // Some window borders leave almost no space after the parenthesis.
    // Retry with the last three columns instead of accepting a truncated number.
    for (const [left, blackPoint, margin] of [[52, 65, 3], [42, 65, 3], [52, 65, 0], [42, 65, 0], [52, 95, 3], [42, 95, 3]]) {
      const pixels = panelPixels(source, { ...box, x0: line.x + left, x1: PICKUP_WIDTH - margin },
        { invert: true, whiteText: true, blackPoint, height: 64 });
      const { data } = await worker.recognize(pixelsToCanvas(pixels));
      const match = data.text.trim().match(/^(?:\(\+)?(\d+(?:[,.]\d{3})*)\s*\)$/);
      if (!match) continue;
      const digits = match[1].replace(/[,.]/g, '');
      const expected = digits.length * 7 + (match[1].length - digits.length) * 3 + 5;
      const padding = PICKUP_WIDTH - box.x0 - expected;
      if (padding < 0 || padding > 6) continue;
      const amount = Number(digits);
      if (!Number.isSafeInteger(amount) || amount <= 0) continue;
      if (votes.has(amount) && votes.get(amount) !== left) return amount;
      votes.set(amount, left);
    }
  }

  async function readQueue() {
    while (run?.queue.length) {
      const owner = run;
      const activeLayout = owner.queue[0].layout;
      const priority = activeLayout.band === undefined ? owner.queue.findIndex(job =>
        job.layout === activeLayout && job.band === activeLayout.preferredBand && job.newest) : -1;
      const [job] = owner.queue.splice(Math.max(0, priority), 1);
      const { source, slot, band, top, layout } = job;
      if (job.event?.counted) continue;
      if (!job.line && (layout.classic || layout.band !== undefined && band !== layout.band)) continue;
      try {
        worker ??= await createOcrWorker();
        if (job.line) {
          const amount = await readAmount(job);
          if (run !== owner) continue;
          job.event.queued = false;
          if (job.event.counted) continue;
          if (amount !== undefined) {
            acceptNotice(owner, layout, job.event, amount);
          } else if (job.event.attempts >= 5) {
            owner.lastUnreadableAt = job.at;
            owner.incomplete = true;
          } else {
            job.event.retryAt = Date.now() + 100;
          }
          continue;
        }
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
        if (run !== owner || layout.classic) continue;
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
        if (amount !== undefined) count(owner, amount, job.at);
      } catch {
        if (job.event) job.event.queued = false;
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

  function trackAmounts(source, layout, now, firstFrame) {
    const lines = locatePickupNotices(source);
    if (layout.classic && !layout.confirmedFont && now - layout.trialAt > 2000 &&
        !run.queue.some(job => job.layout === layout && job.line) && !processing) {
      // A similarly shaped background must not disable generic OCR forever.
      layout.classic = false;
      layout.retryAt = now + RECOVER_MS;
    }
    if (!lines.length && !layout.classic) return;
    const old = layout.rows ?? [];
    const floor = Math.max(layout.floor ?? 0, ...lines.map(line => line.y));
    const { rows, shift } = followPickupNotices(old, lines, now, firstFrame);
    for (const { event } of old) {
      if (event.eligible && !event.baseline && !event.counted && !event.queued &&
          !rows.some(row => row.event === event)) {
        run.lastUnreadableAt = event.at;
        run.incomplete = true;
      }
    }
    layout.rows = rows;
    layout.floor = floor;
    if (!layout.classic && now >= (layout.retryAt ?? 0) && lines.some(line => line.score >= 55)) {
      layout.classic = true;
      layout.trialAt = now;
      run.queue = run.queue.filter(job => job.layout !== layout || job.line);
    }
    if (!layout.classic) return;
    const newest = lines.find(line => line.y >= floor - 2);
    // A changed background can make the same digits look new. The amount
    // may repeat on the lowest row only after a scroll or a visible gap.
    if (!layout.bottom || shift > 0 || newest && layout.blankSince && now - layout.blankSince > 450) {
      layout.bottom = {};
    }
    layout.blankSince = newest ? null : layout.blankSince ?? now;
    for (const { line, seen, event } of rows) {
      if (seen !== now || event.baseline || event.counted) continue;
      // An item or EXP can push an unreadable pickup up while OCR is busy.
      // Retry the same tracked event there, never an unrelated older line.
      if (!event.eligible) {
        if (line.y < floor - 2 && floor - line.y >= shift - 2) continue;
        event.eligible = true;
      }
      if (line.y === newest?.y) event.bottom ??= layout.bottom;
      if (line.amount) {
        acceptNotice(run, layout, event, line.amount);
        continue;
      }
      // Give the next few frames a chance to clear a passing background
      // before OCR can commit a plausible but incorrect partial glyph.
      if (line.x >= 156 && now - event.at < 280) continue;
      if (event.queued || (event.attempts ?? 0) >= 5 || now < event.retryAt) continue;
      if (run.queue.length >= MAX_QUEUE) { run.incomplete = true; continue; }
      event.queued = true;
      event.attempts = (event.attempts ?? 0) + 1;
      run.queue.push({ source, line, event, at: event.at, layout });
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
    if (run.walletBox && (!run.walletChecked || now - run.walletChecked >= 180)) {
      run.walletChecked = now;
      const box = run.walletBox;
      const height = box.y1 - box.y0, width = box.x1 - box.x0;
      const areaWidth = width + height * 1.5;
      const outputWidth = Math.ceil(areaWidth * 14 / height);
      canvas.width = outputWidth;
      canvas.height = 14;
      context.drawImage(frame ?? video, box.x0, box.y0, areaWidth, height, 0, 0, outputWidth, 14);
      const visible = isWalletVisible(context.getImageData(0, 0, outputWidth, 14),
        { x0: 0, y0: 0, x1: width * outputWidth / areaWidth, y1: 14 });
      canvas.width = PICKUP_WIDTH;
      if (!visible) run.earnings.closed(now);
      else if (run.walletVisible === false) onWalletOpen?.();
      run.walletVisible = visible;
    }
    const firstFrame = !run.lastFrameAt;
    const gap = run.lastFrameAt ? now - run.lastFrameAt : 0;
    if (gap > GAP_WARNING_MS) run.incomplete = true;
    // Slow delivery can still show the same notices in a later frame. Keep
    // their positions through short gaps so every slow frame isn't a baseline.
    if (gap > MAX_FRAME_GAP_MS) {
      layout.rows = [];
      previous = [];
      tracked = [];
      previousSearch = undefined;
      searchTops = [];
    }
    run.lastFrameAt = now;

    // Search the full notice area before scheduling speculative single-row
    // OCR. One recognized game font has one queue, even on a busy scene.
    const search = regions.find(region => region.search) ?? regions[0];
    const searchHeight = search.search ? PICKUP_SEARCH_HEIGHT : PICKUP_HEIGHT;
    if (canvas.height !== searchHeight) canvas.height = searchHeight;
    context.drawImage(frame ?? video, search.x0, search.y0, search.x1 - search.x0, search.y1 - search.y0,
      0, 0, PICKUP_WIDTH, searchHeight);
    const searchImage = context.getImageData(0, 0, PICKUP_WIDTH, searchHeight);
    trackAmounts(searchImage, layout, now, firstFrame || gap > MAX_FRAME_GAP_MS);

    for (const [band, region] of regions.entries()) {
      if (layout.classic) break;
      const searching = region.search;
      if (layout.band !== undefined && (searching ? typeof layout.band !== 'string' : band !== layout.band)) continue;
      if (region.x1 > feedWidth + 1 || region.y1 > feedHeight + 1) continue;
      const height = searching ? PICKUP_SEARCH_HEIGHT : PICKUP_HEIGHT;
      if (canvas.height !== height) canvas.height = height;
      let source = searchImage;
      if (region !== search) {
        context.drawImage(frame ?? video, region.x0, region.y0, region.x1 - region.x0, region.y1 - region.y0, 0, 0, PICKUP_WIDTH, height);
        source = context.getImageData(0, 0, PICKUP_WIDTH, height);
      }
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
      run = session ? { id: session.id, earnings: createMesosCounter(session.initialMesos), total: 0, count: 0, incomplete: false, queue: [], layout: { warningBands: new Set() } } : null;
      previous = [];
      tracked = [];
      previousSearch = undefined;
      searchTops = [];
      lastVideoFrame = undefined;
      if (!run && worker && !processing) { worker.terminate(); worker = null; }
    }
    const running = session?.status === 'running';
    if (run && session.pauses?.length) {
      const pause = openPause(session);
      const point = pause?.before ?? session.pauses.at(-1).after;
      const at = pause?.startedAt ?? session.resumedAt;
      run.frozen = !running;
      if (running) run.intervalAt = session.resumedAt;
      // Anchor exactly once per boundary. Further scans still reconcile by
      // their own capture timestamp, even after moving the inventory.
      if (at != null && point.mesos != null &&
          (run.anchorAt !== at || run.anchorValue !== point.mesos || run.anchorIndex !== session.pauses.length)) {
        run.anchorAt = at;
        run.anchorValue = point.mesos;
        run.anchorIndex = session.pauses.length;
        run.earnings = createMesosCounter(session.initialMesos);
        run.earnings.beginFrame(at);
        run.earnings.wallet(point.mesos, at);
        if (running) run.earnings.closed(at);
      }
    }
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
      if (run.walletBox && (run.walletBox.width !== feedWidth || run.walletBox.height !== feedHeight)) {
        run.walletBox = null;
        run.earnings.closed(Date.now());
      }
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
      lastFrameAt: run.lastFrameAt, lastPickupAt: run.lastPickupAt, lastUnreadableAt: run.lastUnreadableAt, located: run.layout.classic || run.layout.band !== undefined || run.count > 0 };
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

  function watchWallet(id, box, scale) {
    if (run?.id !== id || !box) return;
    run.walletBox = { x0: box.x0 / scale, x1: box.x1 / scale, y0: box.y0 / scale, y1: box.y1 / scale,
      width: feedWidth, height: feedHeight };
    run.walletVisible = true;
    run.walletChecked = 0;
  }
  return { sync, snapshot, finish, watchWallet, earnings: id => run?.id === id ? run?.earnings : null };
}
