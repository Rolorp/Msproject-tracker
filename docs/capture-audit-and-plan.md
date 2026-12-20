# MSproject Tracker capture audit and plan

**November 30, 2026.** This document is the entry point for resuming capture work in another chat. The audit retains version `0.9.3`, source commit `f156f8a` on `main`, and deployment `21a1de9` on `gh-pages` as its baseline. The latest correction status is recorded at the end. Spanish phrases quoted here are literal application messages.

## 2560 × 1440 incident

| Field | Screenshot observations | Diagnosis and evidence |
| --- | --- | --- |
| Name | The user reports a long delay before it appears. Diagnostics eventually show the character, job, and specialization. | “EXP leída hace 46 s” indicates frame age. The app has no per-field read timings. Name extraction waits for EXP and level reads. Missing information can trigger stats detection and another search for bar labels. [Capture controller](../dist/screen-capture.js#L80) · [Reader order](../dist/ocr-image.js#L786) |
| Map | The minimap shows `Victoria Road` and `Kerning City`. Diagnostics accept `b Victoria Road · Kernina Citv`. | The local catalog contains the correct name. A direct test of `0.9.3` resolves `b Victoria Road` with `Kerning City` to the canonical name. `b Victoria Road` with `Kernina Citv` returns `undefined`. The reader applies fallback text without marking it unconfirmed, and the interface marks it ready. [Catalog](../dist/map-labels.js#L274) · [Comparison](../dist/map-catalog.js#L21) · [Fallback text](../dist/ocr-image.js#L330) · [Indicator](../dist/screen-capture.js#L100) |
| Mesos balance | The inventory's white cell shows `267,790`. The app reports “Inventario detectado · saldo ilegible”. Moving the inventory also failed, according to the user. | This message corresponds to `inventory: 'unreadable'`. The reader tried at least one balance candidate and accepted no amount. The message does not identify the chosen region, whether it included all digits, or which rule rejected the read. The exact cause awaits reproduction using the original PNG. [Balance reader](../dist/ocr-image.js#L851) · [Diagnostics](../dist/screen-capture.js#L80) |
| EXP and level | The bar shows level `46` and absolute EXP `288,736`. Diagnostics capture both. | These are regression controls. Absolute EXP remains the reference for the tracker. [Progress reader](../dist/ocr-image.js#L786) · [EXP validation](../dist/ocr-evidence.js) |

This mesos incident concerns the **inventory balance**, required at the start and end. Right-edge pickup notices feed the **Mesos detectados** (Detected mesos) counter. Both flows will be checked. [Balance and notices in the README](../README.md#desktop-window-capture)

## Obtaining the full frame

The browser provides video from the surface authorized by the user. The picker prefers a window. The reader draws the entire received image, capped at 3840 pixels on its longest side, and retains input dimensions. A 2560 × 1440 capture keeps those dimensions. General detection works on a copy up to 1920 pixels wide and projects crops onto the capture frame before reading text. **Guardar fotograma** exports the last analyzed frame as PNG. [Pixel capture](../dist/screen-capture.js#L274) · [Selection and export](../dist/screen-capture.js#L462) · [Coordinate conversion](../dist/ocr-image.js#L49)

The recommended approach locates the HUD, minimap, and inventory in that frame and recognizes text within each region. This supports windows at any visible position while preserving text resolution. For a game window with margins or a game shared within a monitor, first locate client bounds using visual cues and preserve the transformation between frame and game coordinates. Monitor capture will be verified when offered by the browser. Fullscreen pixel availability depends on the game, OS, and browser combination. OCR runs locally. Recognizing individual item icons or quantities is outside this incident's scope.

## Code and dependency review

| Area | Finding | Decision for the next phase |
| --- | --- | --- |
| Orchestration | `ocr-image.js` has 1100 lines covering photos, live capture, image preparation, HUD, inventory, and minimap. `screen-capture.js` has 582 lines combining video, scheduling, retries, diagnostics, and form application. The general reader uses a sequential worker. Long balance paths run after identity and map. | Extract responsibilities when working on the corresponding field. Keep one OCR job in progress per worker and schedule short reads by priority. Display each field as soon as it is confirmed. [Reader](../dist/ocr-image.js) · [Controller](../dist/screen-capture.js) |
| Inventory | Capture searches marked regions, coin and frame at analysis and native scales, a light cell next to a blue strip, and general OCR with title and label. Coin detection returns one cell, favoring the widest qualifying candidate. Searches may recognize overlapping regions repeatedly and accept amounts using different criteria. Manual photos and sessions share some logic with different guarantees. | Generate candidates with geometric evidence, merge equivalent crops, and apply one automatic balance acceptance policy. Keep photo review and manual input as explicit modes. [Coin detector](../dist/ocr-panels.js#L132) · [Numeric reading](../dist/ocr-image.js#L54) · [Fallback searches](../dist/ocr-image.js#L924) |
| Identity and state | Photo and live capture locate the bar's class through different paths. `app.js`, `screen-capture.js`, and `session.js` also repeat tolerant `I/l/1` comparison. `detailsRead` depends on identity and controls periodic map searches. Once identity is complete, opening the minimap later usually requires a forced read. | Unify comparison and preserve player-confirmed spelling. Give identity and map their own states and schedules. Keep stats as an identity fallback. [Identity OCR](../dist/ocr-image.js#L193) · [Photo OCR](../dist/ocr-evidence.js#L49) · [Read state](../dist/screen-capture.js#L390) · [Session](../dist/session.js#L56) |
| Saved regions | Regions are saved by video width and height. Captures of identical size may place the game or balance in different locations. Marked balance reading already tries visual validation, followed by automatic search. | Treat saved regions as hints. Validate them against current panels and geometry, and relocate moved panels. Replay layout changes with identical dimensions. [Saved regions](../dist/screen-zones.js#L30) · [Marked balance validation](../dist/ocr-image.js#L771) |
| Legacy code and packaging | Import/export review found that `prepareImage` and `pickupTextImage` are used within their modules and have no app consumers. They are candidates for removal from exports while retaining their internal function. Generated `vendor/` uses roughly 54 MB. The loader uses `tesseract.esm.min.js` and `worker.min.js`, while deployment also includes `tesseract.min.js`. Multiple WASM variants support compatibility selection. Versions are repeated as module cache parameters. | Defer cleanup without a functional effect. Verify Chrome, Edge, and Safari loading before removing distribution files, and check that the deployed version matches its modules. [Engine loading](../dist/ocr-worker.js) · [Preparation](../scripts/prepare-ocr.mjs) |

Reviewed production code uses browser capture and local-storage APIs, with Tesseract's model and worker served by the site. External map, EXP, and class sources are data references. Searching app modules for `fetch`, XHR, and WebSocket found zero calls. The baseline catalog has **359 entries**, including `Victoria Road · Kerning City`. Map matching can be corrected using that local copy while retaining attribution. [Catalog and provenance](../dist/map-labels.js) · [EXP table](../dist/classic-world-exp.js) · [Classes](../dist/jobs.js)

## Proposed implementation sequence

1. **Freeze a reproducible baseline.** Reproduce `0.9.3` using the same frames in the screen-sharing flow. Obtain the incident PNG through **Guardar fotograma**, showing `267,790`, ideally with another frame from the same session after moving the inventory. Attachments from this turn were visually reviewable, but original files were unavailable in the test tree. Keep authorized real samples outside public distribution or use consented crops. Version the procedure, synthetic samples, and expected-value manifest so tests do not depend on `/tmp` files.
2. **Measure each field before changing detection.** Record engine preparation time, time to first valid result, total reader time, attempts, scale, pixel region, method, and rejection reason locally. Distinguish balance outside crop, ambiguous digits, interrupted reader, and no visible inventory where evidence supports each state. Partial reads must preserve the last valid value and its own frame. Diagnostics should distinguish waiting for images, active searching, and previous values.
3. **Clean up the shared capture path and fix balance reading.** Keep acquisition, panel location, regional OCR, and data application as verifiable stages. Search the entire client for combinations of inventory border and footer, `MESOS`, white cell, and coin. Confirm panels using combined cues and support left, center, and right positions. Merge overlapping candidates, verify the full digit width in the original frame, and require two matching complete reads. Test and reject equipment, item quantities, shop or storage windows, and chat notices as balance candidates. Keep a bounded label-based fallback when geometry fails. At session completion, prioritize missing balance while preserving the stopped timer and manual input.
4. **Fix local minimap matching.** Crop text lines using band and text bounds to exclude the icon. Try exact matching first. Otherwise, accept a short prefix only with a corroborated candidate street, and compare small map-name errors within that street. An initial proposal for `Kernina Citv` allows up to two substitutions in names of that length when one clear candidate exists. Preserve numbers, areas, Roman numerals, and room qualifiers. Keep close alternatives as editable suggestions and display “Mapa por confirmar” (Map awaiting confirmation). Add tests for icons, attached prefixes, `b Victoria Road · Kernina Citv`, moved minimaps, and real names beginning with short words.
5. **Speed up names with a small region.** Once the HUD is located, try name and job lines before a series of balance or minimap OCR calls. Avoid repeating OCR when relevant pixels are nearly identical. Resolve conflicting reads with another sample if needed. Stats photos and profiles remain available to enter or confirm ambiguous `I/l/1` names. Name success must allow independent map updates. Avoid starting multiple large Tesseract workers concurrently by default. Measure queue behavior before considering an additional worker.
6. **Remove redundant paths using evidence.** Compare alternatives against the sample matrix. Remove variants only when another path passes the same tests. Keep geometry, map matching, and identity adjustments in separate commits, with cross-checks for each. Preserve baseline coverage for photos, EXP, pickup notices, manual selection, level transitions, and completion.

## Verification matrix before publishing

| Axis | Cases to verify |
| --- | --- |
| Resolution, scaling, and capture | 1280 × 720, 1920 × 1080, 2560 × 1440 as the priority reproduction, and 3840 × 2160. Add other resolutions offered by the tested client. Check windowed and fullscreen modes at each applicable resolution. Cover a shifted window within the monitor, in-session resolution changes, fractional DPI/scaling, ultrawide aspect ratios, and margins. Record game dimensions, actual video resolution, scale, and mode. Approve configurations based on evidence for that mode. |
| Inventory | Left, center, and right positions with identical and different balances. Move it after an accepted read without changing resolution. Try `0`, a short amount, `267,790`, and a long balance. Close, occlude, reopen, and check at start and finish. Notices and other numbers must never replace the balance. |
| Map and character | Open, closed, compact, and moved minimap, with icon or cursor near text. Open it after detecting a name. Try near-identical maps and entries outside the catalog. Check cold and warm name reads, without stats, with empty HP/MP bars, `I/l/1`, two classes, and a confirmed profile. Automatic text must preserve manual corrections. |
| Regressions | Absolute EXP and level without stats, including low EXP, next level, and death. Keep estimates after exactly one minute, final read reuse up to two seconds, balance retries, pause, resume, and cancel without saving. Replay pickups with notices shifted right, identical amounts, bursts, pauses, scale changes, and marked regions. |
| Test layers | Unit tests for comparators and geometry. Deterministic PNG and sequence replays using real Tesseract. End-to-end Chrome test with a video stream covering forms, queue, diagnostics, and completion. Test at least `2560 × 1440` through the browser picker with real captures of the reported mode before declaring the incident resolved. Describe macOS and other browser modes according to available evidence. |

Compare the same captures under the same load, recording exact matches, pending data, and incorrect accepted values for each field. For names, measure median and 95th-percentile latency from the first valid frame, with engine startup included and excluded in separate series. Initial targets to compare against the baseline are **2 s** for names with a warm engine and visible HUD, and **3 s** for balance and map with visible panels on the reference machine. A change is ready when it fixes its reproduction, preserves prior matrix results, and explains pending fields in negative cases.

## Preliminary measurements for 0.9.3

One run per sample with real Tesseract in Node and an initialized engine. Three synthetic images from earlier sessions are 2560 × 1440. Timing starts at `recognizeSessionFrame` and ends at each field's first partial result. Engine startup took 0.96 s in that run. These figures describe the development environment and guide subsequent measurement.

| Sample | EXP | Name | Balance | Map and completion | OCR calls |
| --- | ---: | ---: | ---: | ---: | ---: |
| Fullscreen game | 0.44 s | 0.99 s | 6.14 s | 6.58 s | 11 |
| Small shifted window within the frame | 0.33 s | 0.76 s | 5.80 s | 6.19 s | 9 |
| Shifted window with HP/MP bar colors removed from the sample | Pending | 13.42 s | 10.60 s | 13.83 s | 24 |

The third sample reproduces a slow path and leaves EXP pending. Keep it as a HUD-location regression case. Across the samples, accumulated `worker.recognize` time ranged from 0.38 to 1.87 s. Pixel search and preparation, configuration calls, and OCR wait time need separate measurement before choosing optimizations. The `267,790` incident will be checked with its original frame.

## Handoff record

- **Confirmed November 30.** The local catalog resolves the correct combination and fails with the simultaneous map-name error. Screenshot balance status means an unconfirmed amount. Diagnostic EXP age does not measure name read latency.
- **Available baseline.** `npm run check` and `npm test` pass in `0.9.3`. Versioned real Tesseract tests use synthetic photos. Versioned capture recovery tests use a mocked worker, and notice tests cover geometry, parsing, and row movement. A versioned end-to-end video reproduction with real captures and the resolution matrix is still missing. [OCR engine](../test/ocr-engine.test.js) · [Recovery](../test/ocr-fallback.test.js) · [Notices](../test/pickup-log.test.js)
- **Next implementation step.** Add incident PNGs and reproduce balance and name latency in the reference version. Then change one stage at a time and record captures, results, and commits here before the next release.

## Corrections in 0.9.4

- **Balance.** Live reading tries native-image candidates first and avoids recognizing equivalent crops again in a frame. It can try multiple geometrically detected cells. It revalidates the last cell before reuse and searches again if moved or absent. OCR spaces next to thousands separators are accepted with confirmation from matching crops. Diagnostics show pending confirmation and expose method, crop count, and read time. [Capture reader](../dist/ocr-image.js) · [Diagnostics](../dist/screen-capture.js)
- **Minimap.** The local catalog tries exact matches first. With an identified street, it permits small map-name errors when the match is unique and qualifiers are preserved. Tests cover `b Victoria Road · Kernina Citv`, different rooms, and ambiguous names. Diagnostics distinguish unconfirmed reads. Minimap updates continue after character identity is complete. [Catalog and comparator](../dist/map-catalog.js) · [Tests](../test/ocr-fallback.test.js)
- **Name and EXP.** A wider search for HUD labels locates identity in shifted windows with missing HP/MP colors. Capture attempts to reuse that geometry for EXP and level. Avoiding a second full image when the native cell suffices reduces processing. Scaling accesses the pixel buffer once per operation and preserves original sampling. In the slow 1440p sample, the name appeared in about **2.2 s**, with **82,689 EXP** also read. Baseline `0.9.3` took **13.4 s** for the name and left EXP pending. These are individual synthetic-capture measurements in the development environment. [Reader](../dist/ocr-image.js) · [Scaling](../dist/ocr-pixels.js)

Reproducible verification uses two versioned synthetic PNGs. With Node.js 22 or later and Chromium, run `npm run build` and `node scripts/replay-capture.mjs`. `CHROME_PATH` selects another Chromium or Chrome executable. A width argument is supported, such as `node scripts/replay-capture.mjs 2560`. Browser-generated video replays 720p, 1080p, 1440p, and 4K in full and shifted layouts. It checks form data, balance `267,790`, moved inventory with a new amount at 1440p, and completion after reopening the inventory with zero balance. A separate 1440p sequence also summed pickup notices of 43 and 47. [Chromium replay](../scripts/replay-capture.mjs)

**Follow-up.** Compare the original **Guardar fotograma** PNG and real screen-sharing flow on the affected machine. Reproducible tests verify OCR and tracker logic after receiving video pixels. Native picker availability and geometry on that machine remain unverified.

## Corrections in 0.9.5

- **Ellinia minimap.** Diagnostics showed `K Victoria Road · The Held Un No`. The visible name was `Victoria Road · The Field Up North of Ellinia`, already in the catalog. The reader follows the blue band's width even when the title bar ends earlier. OCR fragments are completed only when the street is corroborated and the corrected prefix matches a single entry. Ambiguous maps remain diagnostic suggestions, and the form awaits confirmed or manual data. [Reader](../dist/ocr-image.js) · [Catalog](../dist/map-catalog.js) · [Tests](../test/ocr-fallback.test.js)
- **Pickup notices.** The 2560 × 1440 capture showed two `You have gained mesos (+4)` messages, interleaved with EXP and an item. The edge must be a uniform dark margin so scenery cannot shift the search. The last region is preserved if reference bars temporarily disappear. EXP notices alone no longer anchor the region. On textured backgrounds, stroke changes can propose the newest row, and OCR checks whether it contains a pickup. Tests verify two equal notices total 8 and stay at 8 while visible. [Geometry](../dist/pickup-log.js) · [Reading and counting](../dist/pickup-capture.js)
- **Concurrent reading.** Automatic tracking limits inventory balance searches. Requested reads and completion retain the broader search, reducing periodic work with the inventory closed. [Read scheduling](../dist/screen-capture.js)

`node scripts/replay-capture.mjs` includes the long name, a synthetic green scene with a dark margin, two +4 pickups, and an interleaved item. Version 0.9.4 ended that fullscreen sequence with “Sin avisos de mesos detectados” (No mesos notices detected). Version 0.9.5 recorded 8 mesos and 2 notices in full and shifted 1440p layouts. The replay checks the total and notice count in the saved session, together with EXP, name, map, and balance from 720p to 4K. Comparison with the original shared-game sequence remains pending. [Chromium replay](../scripts/replay-capture.mjs)

## Notice correction in 0.9.6

The user reported that other capture functions worked while the counter kept waiting for notices. Version 0.9.5 lost its previous-row reference whenever a frame arrived more than 750 ms after the preceding one. A replay with intervals of at least 1.15 s reproduced the failure. Another trace showed that recalculating the window edge also discarded a +4 read already queued for OCR. [Notice reader](../dist/pickup-capture.js)

Intervals over 750 ms now mark the count as partial. Row comparison references survive gaps of up to five seconds. When the crop changes, pending jobs continue reading their own pixels, and the new region starts with a fresh reference to avoid recounting visible notices. Diagnostics distinguish video delivering frames from capture waiting for an image. [Reader and capture state](../dist/pickup-capture.js) · [Diagnostics](../dist/screen-capture.js)

`node scripts/replay-capture.mjs 2560 --slow` reproduces slow delivery in both layouts. Chromium saved 8 mesos from two +4 notices in shifted windowed and fullscreen 1440p modes. The test verifies persistent notices are not duplicated and video gaps are marked partial. This is a synthetic sequence. Verification with the original gameplay video remains pending. [Chromium replay](../scripts/replay-capture.mjs)

## Pickup, level, and minimap continuity in 0.9.7

December 10 screenshots show level 48, 154,997 EXP, inventory balance 206,980, and “Shallow Passage · Forgotten Entrance III”. Paused diagnostics retained EXP in the card while marking it pending above. The game frame shows the balance with no visible pickup notice at that instant.

- **Pickups.** Chromium reproduced the 0.9.6 zero counter by suppressing video presentation callbacks and fast polling while the track kept receiving images. Supported browsers now read a copy of the track directly. Others use video presentation and polling with the frame counter where available. Each accepted amount is published immediately. OCR can also read the phrase ending “gained mesos (+4)” when scenery interferes with its beginning. Diagnostics distinguish waiting for frames, searching for notices, and unreadable digits.
- **EXP and balance.** If the level badge disappears, EXP can continue updating for the last confirmed level when the amount agrees with the percentage and local table. A decrease, pending level-up, or incompatible read preserves the last confirmed amount and timestamp. Confirming a new level still requires two distinct frames. EXP and balance display as their reads finish. The known inventory cell is checked at the start of the next live read.
- **Minimap.** “Shallow Passage · Forgotten Entrance III” was already in the catalog alongside rooms I and II. The reader locates the blue strip even when its title is outside the frame and checks street and map against the catalog. It preserves stroke count when OCR returns “Ill” or “II|” for III.
- **Reproduction.** Run `node scripts/replay-capture.mjs --slow` after `npm ci` and `npm run build`, with Chromium available. The replay covers 720p, 1080p, 1440p, and 2160p in fullscreen and shifted windows. At 1440p it checks two identical pickups between EXP and item notices, the EXP change from 82,689 to 85,921 with the badge covered, and saving with zero final balance. The windowed replay uses a titleless minimap and the compatible video path without a direct track reader. These are synthetic sequences in Chromium for Linux. User screenshots provide visual reference values. Verification on macOS with the game open remains pending.

[Chromium replay](../scripts/replay-capture.mjs) · [Pickup reader](../dist/pickup-capture.js) · [HUD and minimap reader](../dist/ocr-image.js)

## Live mesos and inventory reconciliation in 0.9.8

The December 11 session MP4 is 2560 × 1440. Reviewing rows in order reveals 14 pickups, including several +78 notices between EXP and items. Amounts are 80, 84, 90, 94, 87, 86, 84, 78, 79, 87, 78, 78, 76, and 78, totaling 1,159. Earlier tracker screenshots recorded 54, while the inventory difference was 1,159.

The bottom menu could resemble HP and MP bars, changing both row height and the width reserved for digits. On moving backgrounds, one amount could also appear to be a new notice. The locator prefers three bars and preserves its last reliable geometry. For the client's font, it searches the right-hand region for “mesos (+” strokes, verifies width and the numeric read in two passes, and tracks notice movement. Text OCR remains available for other fonts and marked regions. [Location](../dist/pickup-log.js) · [Row tracking](../dist/pickup-notices.js) · [Amount reading](../dist/pickup-capture.js)

The session card calculates one rate over active time. Inventory balance corrects the total upward or downward. Frame timestamps distinguish pickups already included in the inventory from later ones, even if OCR finishes out of order. The result uses the final balance with player-entered transfer and consumable adjustments. [Calculation](../dist/session.js) · [Form](../dist/screen-capture.js)

To repeat the check using the original MP4 stored locally, run the following command after preparing local OCR. The reader replays notices in Chromium and compares each amount in order before any reconciliation. The video is served exclusively on the local interface during testing.

```sh
node scripts/replay-capture.mjs --video="/path/to/gameplay.mp4" --amounts=80,84,90,94,87,86,84,78,79,87,78,78,76,78
```

In an initial run near second 40, a faint line reappeared above two stationary lines. Independent row tracking recounted +79, increasing the total to 1,238. The reader now computes a single displacement for the notice block. Tests include that reappearance and two distinct pickups with the same amount.

In two full replays after the correction, Chromium recognized all 14 MP4 amounts in the expected order and accumulated 1,159 without receiving a balance. Both runs left the internal partial-read flag disabled. Notices disappearing between frames can be lost. The next inventory read corrects the total.

### Full-flow verification in Chromium

Interface verification used the same video as a local 15 fps track in place of the game window. At second 2, the form starts with level 48, 318,481 EXP, and 255,854 mesos. After the last pickup, around second 61, the expected net is 1,159 with the inventory closed. Reopening the inventory should show “Confirmado por inventario” and balance 257,013. Completion should yield 1,159 net mesos and 1,661 EXP gained. Active test time depends on when Finish is clicked and playback speed. Comparing the rate with history requires identical active time.

- **Reopening.** The last read cell location is retained for that resolution, and visibility is checked every 180 ms while frames arrive. Reappearance requests another read. Moving the inventory retains general search as a fallback. One test skipped the entire pickup section to force a zero total. The balance became visible near video second 101.2, and the card corrected to 1,159 near 102.5 without **Leer ahora**. These timings are observations from that run.
- **Completion and EXP.** Some completions read balance but missed EXP. Yellow-bar border divisions suggested roughly 8% fill, incompatible with 320,142 EXP at 52.97%. EXP and notice readers now use the same reference at the center of the three bars. The correction was checked at seconds 2, 22, 40, 61, 89, 102, and 105, and by saving while OCR was running. [Locator test](../test/ocr-panels.test.js)
- **Diagnostics.** Internal `pickupSummary` retains the notice sum and can mark `partial` for video gaps, crop changes, or unreadable digits, even when a retry recovers an amount. The visible rate and history use the reconciled net. The recording stays outside the repository.

Run the synthetic matrix with `node scripts/replay-capture.mjs --slow`. It covers 720p, 1080p, 1440p, and 2160p in fullscreen and shifted windows. At 1440p it checks repeated pickups, reconciliation from 8 to 1,159, and another pickup reaching 1,163. Fullscreen checks zero closing balance. Windowed mode freezes the test clock at two active minutes and verifies that the single live rate, saved record, and result agree at 34,890 mesos/h. [Replay](../scripts/replay-capture.mjs) · [Counter tests](../test/session.test.js)

## Kerning City Subway and session completion in 0.9.9

In the 2560 × 1440 recording of Line 1 &lt;Area 2&gt;, the character starts at level 49 with 5,844 EXP (0.89%) and 313,810 mesos. Final values are 6,606 EXP and 314,206 mesos, a difference of 762 EXP and 396 mesos. The inventory independently verifies the notice sum.

| Approximate video second | Pickup | Expected total |
| --- | ---: | ---: |
| 19.5 | 76 | 76 |
| 27.7 | 80 | 156 |
| 29.8 | 68 | 224 |
| 32.1 | 45 | 269 |
| 35.8 | 47 | 316 |
| 44.9 | 80 | 396 |

### Causes and changes

- With the EXP bar nearly empty, menu buttons could be mistaken for HP and MP. A replay of the previous version counted one false amount of 4,943. In the reduced yellow-bar test, search width fell from 450 to 300 pixels. The locator checks the orange level position and accepts the light blue of MP flashing. EXP reading isolates digits between the label and green bracket to compare two passes when using that reference. This avoids accepting 6,608 in a frame showing 6,606. [Locator](../dist/ocr-panels.js) · [EXP reading](../dist/ocr-image.js)
- Two crops of the same background could yield the same OCR error, such as 15 for 45. The notice reader compares digit strokes against ten local patterns and verifies the closing parenthesis for amounts up to three digits. It rejects ambiguous patterns. The read queue allows another frame to arrive before falling back to OCR. A notice may first appear after an item or EXP has shifted it upward. It retains its identity while scrolling, even if a bright background hides digits. [Notice reader](../dist/pickup-notices.js) · [Read queue](../dist/pickup-capture.js)
- In the closing form, an extra trailing name letter could block both fields even while diagnostics showed numbers. Identity checks tolerate this difference only for sessions without a linked profile, at least six shared characters, matching job and specialization, and the starting or next level. They preserve the recorded name and display a warning. Other mismatches display the blocking reason. Completion checks the full read before filling values and permits two EXP retries before searching for balance alone. [Identity check](../dist/session.js) · [Completion](../dist/screen-capture.js)

### Verification procedure

With private videos stored locally, run both replays after preparing the reader. The test compares each amount in order without providing the inventory to the counter. Videos and their links stay outside the repository.

```sh
node scripts/replay-capture.mjs --video="/path/to/subway.mp4" --amounts=76,80,68,45,47,80
node scripts/replay-capture.mjs --video="/path/to/forest.mp4" --amounts=80,84,90,94,87,86,84,78,79,87,78,78,76,78
node scripts/replay-capture.mjs --slow
npm test
```

The integration test replayed the subway video as a local 15 fps Chromium track. It read inventory at second 1, started the session, and ran through second 49. The interface reached 396 before reopening the inventory, retained that amount on balance confirmation, and saved both final values without manual input. Under concurrent load, one run marked capture partial even though all six amounts matched. Playback timing varies under load. Rate testing uses the synthetic matrix's controlled two-minute clock, which also covers a one-letter name difference.

The two videos validate notice reading at 1440p. At other resolutions, the matrix checks character data, map, EXP, and balance using synthetic images. If a notice disappears between frames, the estimate can remain incomplete until the next inventory read.

## Minimap regression investigation after the December catalog refresh

The [December 9 dataset](https://osmsdataexplorer.com/data/api/v1/meta.json) contains 396 map records and 377 distinct street/name pairs after trimming whitespace. All 359 pairs from before commit `0d1ce34` remain. The refresh added 18 pairs and changed only the label file and README. The deployed v0.10.0 reader, catalog, and screen controller matched the source files. Switching catalogs on the same recorded frames reproduced the same error.

### Findings

- **Location strip.** In small shifted windows, dense lettering interrupted the blue strip long enough for the detector to return just the street. The boundary search now bridges a glyph-sized gap when the blue background resumes. Across nine simulated labels at four resolutions and two positions, confirmed reads increased from 63/72 to 72/72. These include the seven Southern Forest and Forest Up North dungeon rooms with Green Mushroom spawns in the December dataset.
- **Similar rooms.** A frame from the forest recording at 15 seconds showed three strokes, but OCR returned `[ll` and then `ll`. The latter matched the wrong room. The reader now checks the last narrow strokes on the lower line before accepting a Roman suffix. The catalog protects floor and room qualifiers and only resolves `Bl` to `B1` with an exact street and room match. Unconfirmed labels remain editable manually.
- **Ordering.** With the inventory closed, the full-scene inventory search could block the map. The reader now publishes the map before that fallback, after the targeted wallet checks. The OCR worker keeps Tesseract's default progress callback when a caller supplies none.
- **Evidence limits.** Both private recordings are 2560 × 1440. The forest video shows Forgotten Entrance III. Forgotten Hollow is a distinct, unchanged record and passed 60 simulated font/scale combinations even before the fix. Neither recording shows the reported Forgotten Hollow or Ellinia failure. A saved frame from either location would allow direct verification.

### Repeat after catalog updates

Use desktop Chromium with DejaVu Sans after preparing the reader. The catalog test draws two-line panels at 1440p. Each video check seeks every five seconds, reads the whole frame independently, and requires the expected confirmed label. Choose a clip that stays in one room with the minimap open. Keep recordings outside the repository.

```sh
node scripts/replay-capture.mjs --map-catalog
node scripts/replay-capture.mjs --video="/path/to/subway.mp4" --expect-map="Kerning City Subway · Line 1 <Area 2>"
node scripts/replay-capture.mjs --video="/path/to/forest.mp4" --expect-map="Shallow Passage · Forgotten Entrance III"
node scripts/replay-capture.mjs --slow --overlay
```

In the reference run the synthetic catalog improved from 373/377 to 377/377. The subway video passed 10/10 samples and the forest video improved from 22/23 to 23/23. Separately, five full-frame replays through the share-window form populated the expected locations, including the forest frame at 15 seconds. The tests use Chromium on Linux. Exact OCR output can vary with video decoding and font rendering.

## Pickup notices with extra right padding

[Issue #19](https://github.com/Rolorp/Msproject-tracker/issues/19) reproduced a zero count on the 0.10.1 reader in the synthetic 2560×1440 fullscreen replay. The synthetic scene adds a dark border after the session starts. The sampled right boundary changed from 2,560 to 2,544 on the next HUD scan. The first burst could arrive before that scan.

Temporary tracing confirmed delivery of the empty background and all five notice updates in a failing run. The same pickup moved from row center 146 to 131 and then 116 in the normalized crop. A second pickup appeared at 146 with a separate identity. OCR returned `4)` and `(+4)` for each event. The old width check rejected both before counting. The suffix started at 159 in a 240-pixel crop, leaving 17 pixels beyond the predicted end of a one-digit amount. The limit was six.

The [OCR fallback](../dist/pickup-notices.js) retains the normal width check. For larger margins it requires agreement between the narrow digits-and-parenthesis crop and the wider crop including `(+`. At least two rows must have bright strokes near the predicted closing parenthesis. Any bright stroke farther right vetoes the result, since a missing digit could otherwise look like extra space. The regular game-font matcher, duplicate detection and inventory reconciliation are unchanged.

### Shifted window and a full OCR queue

The fast shifted-window fixture uses the general text reader. Two traces at 73618e5 showed that a scrolling EXP line won the contrast comparison at offsets 40, 25 and 10 while the live bottom row remained at 69. The 24-job queue filled and discarded the second pickup at 69. [Band selection](../dist/pickup-log.js) now favors a candidate seen at the same position in successive updates, keeping a previously preferred candidate while it is still visible. The queue stays bounded. A candidate still needs a recognized pickup before its band is confirmed.

A separate trace skipped an intermediate frame. The first +4 had moved up one row and OCR returned `You have gained mesas (+4)`. The reader accepts this spelling only with the full sentence and a closed positive amount. [Regression tests](../test/pickup-log.test.js) replay the observed candidate order and cover partial labels, malformed amounts and a change of position.

### Inventory reopened during a scan

In a shifted 1440p window, a retry started at 30,516 ms with the inventory closed. The inventory reopened at 31,342 ms. The callback ignored the transition because the reader was busy until 36,428 ms. By then the five-second automatic refresh deadline had passed.

[Screen capture](../dist/screen-capture.js) now remembers one pending opening per connection. The old scan yields at its next cancellation check. A fresh frame uses the same worker after the existing 100 ms video delay. A queued final review takes precedence. The replay still requires a balance refresh within five seconds without a manual read.

### Reproduce independently

Use the [replay script](../scripts/replay-capture.mjs) after building. Both layouts run for each command. Vary one axis at a time when investigating a failure.

```sh
node scripts/replay-capture.mjs 2560 --delivery=continuous --cadence=fast
node scripts/replay-capture.mjs 2560 --delivery=continuous --cadence=slow
node scripts/replay-capture.mjs 2560 --delivery=stepped --cadence=fast
node scripts/replay-capture.mjs 2560 --delivery=stepped --cadence=slow
```

Continuous mode keeps the video heartbeat. Stepped mode explicitly requests each notice frame. Fast and slow request delays of 240 and 1,150 ms respectively. Scheduling can make the actual gaps longer. Without overrides, the shifted window uses slow stepped delivery and fullscreen uses fast continuous delivery. `--slow` selects slow stepped delivery for both.

Expect two distinct +4 pickups, a stable total of 8 on held frames, then 1,159 after inventory reconciliation and 1,163 after the next notice. Verify the saved result and rerun the [two private recordings](#verification-procedure). A synthetic failure alone cannot measure live loss rates.

## HUD EXP validation on a single frame

[Issue #25](https://github.com/Rolorp/Msproject-tracker/issues/25) · [Evidence selection](../dist/ocr-evidence.js) · [Gauge geometry](../dist/ocr-panels.js) · [OCR passes](../dist/ocr-image.js)

In the private 1440p reproduction, the second OCR pass read the correct amount and percentage. A lower row stopped at the green part of the gradient after 143 pixels. Upper rows continued to 164–165 pixels. The single-row estimate was 9.39 percentage points below the displayed percentage, enough to reject an otherwise valid reading. The same failure affected a manually selected amount.

### Decision order

1. Collect observations within one frame. Restrict screen EXP to the lower HUD. Parse the absolute integer and retain the number of printed decimal places in the percentage. Require a known level requirement before splitting joined text. Reject invalid grouping, unsafe integers and amounts above the known requirement.
2. With a known level, compare the amount against the local table at the HUD's printed hundredths. A matching labeled pair takes priority over the gauge. A contradictory pair cannot support the amount. When several observed amounts fit the same rounded percentage, only a unique repeated amount can break the tie. Otherwise leave EXP pending. A percentage alone never creates an amount.
3. For incomplete or coarse percentages, require repeated absolute digits. Check readable coarse percentages against the existing level tolerance. Reject a difference above eight points when a reliable fill measurement exists. The gauge uses a median from at least three consistent upper rows with aligned left edges. Sparse, empty and flashing gauges can have no estimate. If the level is unavailable, the separate [missing level check](#missing-level-and-session-close) can use precise pairs. Coarse percentages cannot select a new level.
4. Use the same evidence for marked crops, the automatic line, digit crops and wider HUD scans. When the green brackets identify the split, one fallback pass can read the percentage separately within the existing crop budget. A later level read from the HUD triggers another evaluation of this frame.
5. The initial review retries a missing EXP once, including when every other field was read. Retain the identity, level, map and previous wallet timestamp during this retry. Manual form edits remain protected. Active play and the final form retain their existing freshness checks. Longer-term continuity is tracked in [#27](https://github.com/Rolorp/Msproject-tracker/issues/27).

### Regression checks

- [Panel](../test/ocr-panels.test.js), [evidence](../test/ocr-evidence.test.js) and [frame](../test/ocr-fallback.test.js) tests separate gauge measurement from numeric validation. Keep a deliberately incorrect but consistent gauge in the frame test so improving the median alone cannot make it pass.
- In the [capture matrix](testing.md#capture-changes), 720p fullscreen starts with the EXP text covered. Show it again after the first read and close the inventory. Check the original balance in the review and the new EXP in the form without a manual read.
- For a local trial, compare the visible digits and percentage with the form at native size, then mark the absolute amount and repeat. Try a manual correction during the retry. Check the timestamp on a missed reading, pause and resume, and confirm the final form. Keep recordings and screenshots outside the repository.

## Missing level and session close

[Issue #26](https://github.com/Rolorp/Msproject-tracker/issues/26) · [PR #36](https://github.com/Rolorp/Msproject-tracker/pull/36) · [Repeatable tests](testing.md#level-and-finish-regression-checks)

A private 1440p frame reproduced a blank level with a correct EXP amount. The detector found both orange tiles, but the row OCR returned only the trailing zero twice. Reading normalized tiles independently recovered both digits. A separate export showed a level-up reported during play with the initial level saved at finish. Simulating a missed final badge after a confirmed level-up reproduced the wrong result. The actual closing frame was unavailable, so the exact OCR failure at stop remains unknown.

### Decision rules

1. Prefer the visible level unless the old badge lingers across a verified reset. Retry difficult badges using the [digit reader](../dist/ocr-level.js). Keep the existing EXP checks on a replacement badge.
2. With no level, compare a labeled amount and percentage from one HUD line with the [local requirements](../dist/classic-world-exp.js). For each requirement greater than the amount, compare `round(amount × 10000 / requirement)` with the printed hundredths. Require both decimals, including trailing zeros. Reject conflicting full pairs. Never derive an amount from the percentage or the gauge.
3. Require the same unique level after applying the reset rule below in two separate frames under the [capture rules](architecture.md). EXP may increase between them. The 15-second limit expires evidence and adds no fixed wait. Repeated OCR passes within a frame cannot confirm a candidate. The playback frame counter is preferred, with the video clock as a fallback.
4. Zero EXP at 0.00% matches every current requirement. If the last confirmed value rounded to at least 90.00%, a drop to 0.00–1.00% can resolve the tie. Restrict the pair to the next level when the badge disappears or still shows the previous level. Recheck a pair rejected by a stale badge against the next requirement. Allow level 99 to reach the cap at exactly zero. The first percent covers gains before the next capture. These thresholds are tracker heuristics. Neither the fill color nor a percentage alone can trigger the jump.
5. For other ambiguous pairs, keep an already verified matching level only when EXP has not decreased and a level-up is not pending. Never select the first or nearest candidate. Leave an unresolved reset for a fresh read or manual input.
6. Keep the timer stopped during final retries. The tracker and overlay use the same validated form. Review the initial and final levels before saving. Existing history is unchanged.

### Evidence and limits

The same private starting frame was replayed as original pixels and a Chromium canvas stream, first with the badge visible and then with it masked. All four runs populated the expected level and absolute EXP. Masking the badge is a controlled test. Separate simulated sessions covered a missing level during play, a level-up recovered at finish and a reset with two possible levels. A 1080p Chromium stream with synthetic HUD pixels exercised a level-50 baseline of 638,744 EXP followed by zero. With the old badge visible, with the badge hidden, and with the first low reading during final review, the saved gain was 70,972 EXP in each case.

A consistent OCR mistake can still repeat across frames. Native 1080p samples from affected players and a real final frame would improve coverage. Browser specificity remains unverified. Broader continuity checks belong to [#27](https://github.com/Rolorp/Msproject-tracker/issues/27).
