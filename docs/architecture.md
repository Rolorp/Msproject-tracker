# Tracker architecture

[Documentation index](../README.md#technical-documentation) · [Verification](testing.md) · [Data sources](data-sources.md)

The tracker runs in the browser. The source branch contains the application in [dist](../dist). The [build step](../scripts/prepare-ocr.mjs) prepares local OCR assets. GitHub Pages serves the published copy from `gh-pages`. The [local server](../server.mjs) supports development.

## Where a session value comes from

| Stage | Owner | Responsibility |
| --- | --- | --- |
| Input | [Application](../dist/app.js) and [image import](../dist/ocr.js) | Accept manual values, review photo results and apply session readings. |
| Screen capture | [Screen capture](../dist/screen-capture.js) and [zones](../dist/screen-zones.js) | Request a shared window, schedule reads, manage calibration and keep capture timestamps. |
| Recognition | [Panels](../dist/ocr-panels.js), [image reader](../dist/ocr-image.js) and [worker](../dist/ocr-worker.js) | Find regions, interpret local OCR and return evidence for individual fields. |
| Pickup estimates | [Pickup capture](../dist/pickup-capture.js), [notices](../dist/pickup-notices.js) and [log](../dist/pickup-log.js) | Follow the scrolling notice stack, handle repeated frames and track uncertain reads. |
| Session rules | [Session](../dist/session.js) and [experience](../dist/experience.js) | Track active time, validate progress and closing values, calculate gains and saved results. |
| Presentation | [Live metrics](../dist/live-metrics.js) and [overlay](../dist/session-overlay.js) | Share one display snapshot between the main panel and floating view. |
| Persistence | [Application](../dist/app.js), [profiles](../dist/profile.js) and [state](../dist/state.js) | Restore and persist the current session, profiles and saved history. |

## Behavior to preserve

- **Time and EXP.** Pauses exclude time from the active clock. Rates appear after one active minute. The projection uses the displayed EXP/h and [local level requirements](../dist/classic-world-exp.js). A failed read retains the previous value and its original timestamp.
- **Mesos.** The latest verified balance minus the starting balance replaces the raw live estimate. The shared display deducts signed break changes before computing rates. Only subsequent pickups should increase it. The final calculation can include explicit transfers and consumable adjustments. See [calculations](../README.md#calculations).
- **Map.** The reader locates the minimap visually, reads its header and compares the text with the [local catalog](../dist/map-catalog.js). The layout comparison in the [roadmap](../ROADMAP.md#hybrid-map-recognition) is a proposal. Location remains optional.
- **Finish.** Stop the timer first. A complete capture up to two seconds old can populate the form immediately. Otherwise request a fresh read and allow missing fields to be supplied manually. An unavailable inventory must not restart the clock.
- **Overlay.** The main tab owns the session and capture. The floating view renders the shared metrics and forwards session actions to the main tab. Closing it leaves the session running and any pending manual edit available in the main tab.

The overlay stays attached to the session ID through final review. Its closing view reads the main form and submits it through the same validation and save handler. The back action restores the paused session. Discard requires a second action in the overlay. Saving or discarding ends the session and closes the window.

## Pause boundaries

[Pause accounting](../dist/pauses.js) keeps one open interval per session. A pending resume stays paused until confirmation. Its attempt number distinguishes retries and rejects stale frames. Pausing stops sampling notices. The reader continues only to obtain missing boundary fields. It pins each field independently once validated. Elapsed time alone never requires a second click. An older persisted draft with an outstanding confirmation still requires review. A new pickup baseline on resume absorbs already-visible notices. The inventory counter tracks raw wallet change across the session. Both live and saved calculations deduct the same signed pause totals once.

During active play the wallet estimate is the last accepted balance plus subsequent pickups. This equals the initial wallet plus the raw counter. Subtract signed break totals only when computing active earnings and rates. A new accepted balance reconciles the counter once. A pending or unreadable scan leaves pickups running, marks the wallet estimated and does not invalidate independent EXP evidence.

Live and break scans check the pale wallet field and its blue edge. A decrease during play or a change in either direction at a break boundary requires two matching frames within ten seconds in the same interval or attempt. Capture timestamps must advance and video times must differ. Partial callbacks share the frame's initial state. The scheduled retry delay is 600 ms, separate from OCR latency. The candidate cannot enter the counter, pause record or two-second finish cache.

During play and at pause entry, hold changed balances that would produce negative active earnings or deviate excessively from an available estimate, even if repeated. The provisional tolerance in mesos is the largest of 1,500, half the estimated change since the reference balance, and 50 per second since that reference capped at 10,000. This compensates for missed notices without crediting any assumed income. Genuine large transactions can need manual confirmation at a break or final review. Return scans must allow real purchases and rewards. Plausible repeated OCR errors remain possible.

With capture available, freeze a fallback wallet and the last usable level and EXP pair when the player pauses. At ten seconds, or earlier on resume or stop, fill only missing fields from that snapshot. Check the deadline against frame time as well as a timer so a throttled tab cannot substitute a late purchase for the original wallet. If there is no fallback, leave the missing data unresolved. The player can correct an estimate before resuming. An unchanged resume copies the opening point and excludes zero. Otherwise the new wallet becomes the reference for pickups, while rates affected by the estimated break remain labeled in both views. The CSV preserves field evidence and marks estimated adjustments in `estado_pausas`. Final review uses separate readings. Saved sessions are never rewritten.

[Pause controls](../dist/pause-view.js) bind the same session transitions and one manual draft to both windows. The main tab handles image import. Editing suspends automatic acceptance until the player submits or discards the draft. Each field retains its source and capture time when other values are edited. Confirmed changes are read-only, including during final review. Only missing deltas accept manual amounts. Optional notes classify the difference without changing it. Older history remains untouched. For an older open session, previously untracked inactive time is marked for review. Avoid switching builds mid-session because older readers ignore the new pause records.

## Storage and recovery

The browser stores tracker state under `msproject-tracker.v1` in local storage for the current origin and browser profile. A local test server and GitHub Pages have separate histories. CSV export provides a copy of session results. Restoring a Git tag recovers application files only. See [release and recovery instructions](../CONTRIBUTING.md).

For a shared session with a pause, the HUD reader can retry an unresolved amount using the existing OCR passes. If a percent sign became an extra digit, require a repeated amount, repeated percentage digits, a visible level and exactly one pairing consistent with the local EXP table and the available gauge evidence. The table never supplies a missing amount.
