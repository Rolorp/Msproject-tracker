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
- **Level badge.** The [badge reader](../dist/ocr-level.js) first reads the whole row. For two aligned tiles it can rescale each tile independently, separate the white digits and require two agreeing OCR passes with the original confidence floor. When the original badge conflicts with repeated precise EXP pairs, a different level must also pass the existing EXP checks. A readable level takes priority.
- **Missing level during sharing.** [HUD evidence](../dist/ocr-evidence.js) requires the selected absolute EXP and both printed decimal places of the percentage on the same labeled line. [Table matching](../dist/experience.js) checks every local requirement using exact rounded hundredths. A single candidate is provisional. [Screen capture](../dist/screen-capture.js) passes at most one vote per completed frame to the [session logic](../dist/session.js). Two advancing frames must agree within 15 seconds, with compatible identities, the same connection, resolution, session and phase, including the pause boundary. A known level can stay the same or advance by one through this path. Evidence lives in memory. A still photo cannot confirm a missing level this way.
- **Finish.** Stop the timer first. A complete capture up to two seconds old can populate the form immediately. Otherwise request a fresh read and allow missing fields to be supplied manually. Seed the form with the last confirmed live level. A missing badge can keep that level for unchanged EXP or a compatible nondecreasing reading. If exact candidates exist, they must include the known level. A reset requires a fresh level confirmation. An unconfirmed level-up, a lower badge than the live level, or an unexplained EXP reset with a missing badge leaves the required level empty. The tracker retries the full HUD up to twice. Manual input stays available, including genuine EXP losses. An unavailable inventory must not restart the clock.
- **Overlay.** The main tab owns the session and capture. The floating view renders the shared metrics and forwards session actions to the main tab. Closing it leaves the session running and any pending manual edit available in the main tab.

The overlay stays attached to the session ID through final review. Its closing view reads the main form and submits it through the same validation and save handler. The back action restores the paused session. Discard requires a second action in the overlay. Saving or discarding ends the session and closes the window.

## Pause boundaries

[Pause accounting](../dist/pauses.js) keeps one open interval per session. A pending resume stays paused until confirmation. Its attempt number distinguishes retries and rejects stale frames. Pausing stops sampling notices. The reader continues only to obtain missing boundary fields. It accepts the first valid value per field at or after the boundary. Elapsed time alone never requires a second click. An older persisted draft with an outstanding confirmation still requires review. A new pickup baseline on resume absorbs already-visible notices. The inventory counter tracks raw wallet change across the session. Both live and saved calculations deduct the same signed pause totals once.

During active play, `recordScreenProgress` compares each OCR balance to the last accepted wallet, starting from the initial balance or the latest resume checkpoint. A lower value requires a matching sample within ten seconds in the same active interval, with a different video time and a later capture timestamp. A prompt retry runs after the first suspect read. Partial callbacks share the frame's initial state. The pending value cannot reach the counter or the two-second finish cache. EXP proceeds independently. The next valid equal or higher balance clears the candidate immediately. This guard allows genuine active expenses, and leaves manual, boundary and dedicated final readings unchanged. Repeated identical OCR errors can still pass.

[Pause controls](../dist/pause-view.js) bind the same session transitions and one manual draft to both windows. The main tab handles image import. Editing suspends automatic acceptance until the player submits or discards the draft. Each field retains its source and capture time when other values are edited. Confirmed changes are read-only, including during final review. Only missing deltas accept manual amounts. Optional notes classify the difference without changing it. Older history remains untouched. For an older open session, previously untracked inactive time is marked for review. Avoid switching builds mid-session because older readers ignore the new pause records.

## Storage and recovery

The browser stores tracker state under `msproject-tracker.v1` in local storage for the current origin and browser profile. A local test server and GitHub Pages have separate histories. CSV export provides a copy of session results. Restoring a Git tag recovers application files only. See [release and recovery instructions](../CONTRIBUTING.md).

For a shared session with a pause, the HUD reader can retry an unresolved amount using the existing OCR passes. If a percent sign became an extra digit, require a repeated amount, repeated percentage digits, a visible level and exactly one pairing consistent with the local EXP table and the available gauge evidence. The table never supplies a missing amount.
