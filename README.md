# Msproject-tracker

Web app for recording MapleStory Classic World sessions and calculating EXP and mesos per hour.

The app is available on [GitHub Pages](https://rolorp.github.io/Msproject-tracker/). You can open it in a mobile browser and use **Tomar foto** (Take photo) in the image reader. The interface currently uses Spanish. Quoted interface labels below match the app so you can find the controls.

Source code lives on `main`. GitHub Pages serves the built files from `gh-pages`, including the OCR engine and its local model.

[Roadmap](ROADMAP.md) · [Changelog](CHANGELOG.md) · [Contributing and releases](CONTRIBUTING.md) · [Governance](PROJECT_GOVERNANCE.md) · [Resume work](AGENTS.md)

The tracker supports character profiles, photo import, live screen capture and a compact session overlay. The roadmap includes SP planning and reproducible build comparisons following the MSHelper methodology.

## Run locally

Requires Node.js 20 or later. Run `npm ci`, then `npm start`, and open `http://localhost:3000`. Set the `PORT` environment variable to use another port.

The project uses HTML, CSS, and JavaScript with native modules. `npm start` prepares the local OCR files before starting the server. For static hosting, run `npm ci` and `npm run build`, then publish the entire `dist/` directory, including `vendor/`. Generated third-party files are excluded from the repository and rebuilt from the versions pinned in `package-lock.json`.

## Initial release

- Enter the character, map, level, EXP, and starting mesos.
- Start, pause, resume, and stop the timer.
- Recover the timer after reloading or closing the tab using saved timestamps.
- Enter final values and save the results in history.
- View rates based on active time or total time, including pauses.
- Adjust external deposits, withdrawals, and inventory consumables.
- Export the full history to CSV.

Data is stored in the browser's local storage for the origin running the app. Export history to keep a backup. The timer uses the device clock, which must stay accurate during the session.

## Character profiles and capture, v0.4

Click **Capturar personaje desde una foto** (Capture character from a photo) to create a profile from a full screenshot. Show CHARACTER STAT with its details and the inventory, read the image, review the proposed values, and click **Aplicar datos revisados** (Apply reviewed data). Then save the character. You can also enter and edit data under **Perfiles de personaje** (Character profiles).

You can read the stats first and the inventory afterward. Each read fills the selected fields in the same form and preserves the others. Use **Nuevo personaje** (New character) to start another profile.

Job and specialization are stored separately. The selector supports Warrior (Fighter, Page, Spearman), Magician (Wizard Fire/Poison, Wizard Ice/Lightning, Cleric), Bowman (Hunter, Crossbowman), and Thief (Assassin, Bandit), with optional specialization. Older profiles that combined both values are split when edited. This limited catalog was requested by the user and checked against NiaDB on November 27, 2026. Official availability still awaits direct verification with Nexon. The catalog does not apply SP rules. [NiaDB Classes](https://meowdb.com/msclassic/classes)

Profiles store the name, job, specialization, level, current and maximum HP and MP, absolute EXP and percentage, mesos, Fame, unspent AP, and total STR, DEX, INT, and LUK. Combat values include the Attack range, Weapon Def., Magic, Magic Def., Accuracy, Evasion, Crit. Rate, Crit. Damage, Speed, and Jump. Unknown fields stay empty. Skills and their SP are entered manually.

Select the profile under **Antes de empezar** (Before starting) to associate it with a session. The saved name, level, EXP, and mesos populate the form. Review the starting values and update the profile if its level changed. The session keeps a snapshot of the profile at its start, accessible under **Perfil usado en esta sesión** (Profile used in this session), even after later character edits. The snapshot reflects the EXP and mesos used to start the session. CSV exports include the profile ID and snapshot in additional columns.

Each profile identifies its data as manual and its rules validation as pending. The form checks formats and duplicates. Prerequisites, caps, availability, and SP legality checks belong to the next stage. SP is recorded by advancement, and unknown values retain that status.

Sessions saved with v0.1 remain available, including sessions in progress. Profiles without associated sessions stay in the browser. CSV exports contain snapshots linked to completed sessions.

## Reading images

Click **Leer valores de una imagen** (Read values from an image) within a profile or session. Choose a PNG, JPG, or WebP photo or screenshot up to 15 MB, click **Leer imagen** (Read image), correct detected values, and deselect fields to omit. Detected fields are selected initially. **Campos pendientes de lectura** (Fields awaiting a read) lets you fill missing values. STR, DEX, INT, and LUK each have one field for the displayed total. For `222 (204+18)`, the stored value is 222. Base values from older versions are preserved internally when editing profiles, but the forms display totals. Fields already populated and absent from an additional photo appear under **Datos conservados del formulario** (Preserved form data). **Aplicar datos revisados** fills the form, which is saved using its own button. Session forms import tracker values. The main character capture button imports the full stats into the profile.

On mobile, you can also tap **Tomar foto**. The control requests the rear camera through the browser's native capture flow and sends the photo through the same preview, OCR, and review process. Camera availability depends on the browser and device, which may offer a file picker. Canceling the camera or picker preserves the image already under review. Direct capture still awaits testing on a physical phone.

The reader runs Tesseract.js and its English model in the browser. The image, preview, and extracted text are used during review and discarded when the dialog closes. The engine, worker, and model are served from the app's own host. Confirmed data is saved through the corresponding form.

For monitor photos, the reader searches for colored stats and detail rows to isolate their cells. Detection requires the complete row structure before associating values with fields. Fine image noise is reduced, and each cell is read separately using a numeric mode where appropriate. The inventory is located through its coin icon and balance cell, helping keep stats separate from chat and the bottom bar.

When window structure cannot be identified, the reader uses general OCR. It preserves word positions and reconstructs rows when labels and values appear in separate blocks. An Attack range retains both endpoints. Attributes store the displayed total only.

Absolute EXP and its percentage are stored separately. A percentage alone requires the level table to convert it to absolute EXP. Attribute parentheses and bonuses are ignored when storing the total. HP and MP retain their current/maximum fractions. Ambiguous or conflicting values await correction. You can review and correct OCR text to extract the data again.

Tests include synthetic images, transcripts, and shifted or incomplete panel detection. For v0.4.2, the incomplete read was reproduced with the user's monitor photo, and cell extraction was calibrated against it. HP and MP are split at the slash, and AP and mesos cells are bounded by their frames to avoid reading borders as digits. The user's photo stays outside the repository. Legibility, occlusion, reflections, and compression still affect extraction and require reviewing proposed values.

**Leer una zona concreta** (Read a specific region) lets you choose mesos, specialization, or unspent AP and mark the text's corners with two taps. This read adds to detected fields and preserves corrections and review selections.

Crop scaling and contrast are computed per pixel in JavaScript, with sRGB image decoding. They are independent of Safari or Chrome Canvas smoothing. Unrecognized mesos and specialization crops also try a binary variant. The reader version and received dimensions appear beside the photo.

The balance is associated with the MESOS label on the same line. Box detection also searches for its label and requires two matching complete amounts aligned to the right. Engine confidence is not an acceptance threshold, since pixel fonts in photos can produce correct reads with low confidence. Specialization is searched below JOB and in the bottom bar above the recognized name.

If the inventory box does not yield a balance, the reader also searches for MESOS and rereads the amount to its left. An unrecognized balance is marked pending and can be completed with another inventory photo while preserving applied fields.

If a crop fails, extraction continues with the other windows. When fields remain pending, a general read of the full image fills the gaps even if panels were detected. This recovery preserves per-window values and prevents an empty crop from leaving the entire review empty.

## Desktop window capture

The capture audit, correction plan, and test matrix by resolution and mode are maintained in the capture document. [Capture audit and plan](docs/capture-audit-and-plan.md)

In desktop Chrome or Edge, click **Compartir ventana** (Share window) and select MapleStory. With the bottom bar and inventory visible, detected level, EXP, and balance populate the form. The reader also searches for the character's name, job, and specialization. Open the minimap to add the location if desired. **Leer valores** (Read values) refreshes detected data. If a required value is missing when you click **Iniciar sesión** (Start session), the form identifies the field to fill manually.

During a session, the reader checks the bottom bar's EXP number every few seconds. Pending reads preserve the last confirmed number and capture timestamp. When two reads confirm a level-up, the EXP rate updates using the local table requirements. The rate uses active time through the last confirmed read.

**Mesos netos de la sesión** (Session net mesos) shows the balance change during active play. With the inventory closed, the tracker sums pickup notices at the right edge. Reading the inventory reconciles the total to **current balance minus starting balance minus signed break changes**. Closing it resumes counting from there. Purchases and sales also change the balance.

The label changes from **Estimado por avisos** (Estimated from notices) to **Confirmado por inventario** (Confirmed by inventory) when the balance is read. Reopening the inventory in the same position triggers a read of the recognized cell. Moving it can require a few seconds of full-window searching. Keep the balance visible until confirmation appears.

After the first minute, the card displays a single mesos-per-hour rate based on net mesos and active time. The final result uses the closing balance and supports manual transfer and consumable adjustments. If notices disappear between frames, the next inventory read corrects the count. Select the notice area using **Marcar zonas → Avisos de recogida** (Mark regions → Pickup notices).

After one minute of active time, EXP/h and the next-level estimate appear, using a format such as “Nivel 47 en ~2 h - EXP necesaria 399.018” (Level 47 in ~2 h - EXP needed 399,018). The estimate divides remaining EXP from the local table by the displayed EXP/h. It updates with confirmed reads and preserves the last estimate during pauses or capture interruptions. The read timestamp indicates staleness.

At levels 1 through 99, capture can cross-check extracted EXP against the visible percentage and the level's EXP requirement. If they disagree, the reader retries with other crops. The amount applied to the form always comes from the bar's digits.

**Diagnóstico de captura** (Capture diagnostics) reports whether the window delivers an image, whether bottom-bar EXP was read, and whether the inventory is absent or its balance unreadable. **Leer ahora** (Read now) rechecks regions during a session. **Guardar fotograma** (Save frame) downloads the exact most recently analyzed image as a PNG. If detection fails at your interface scale, **Marcar zonas** lets you mark the EXP number or balance cell. The browser stores regions by capture resolution, and **Restaurar automática** (Restore automatic detection) removes the selected override.

Diagnostics identify pending character fields. The reader searches the bottom bar for job, specialization, and name and preserves results while retrying the rest. If automatic extraction remains pending, use **Marcar zonas → Nombre y clase** (Mark regions → Name and class) and select the two lines to the left of HP. Capture searches the entire image for visible windows and retries once if a requested balance or detected minimap name remains pending. You can mark minimap text using **Marcar zonas → Nombre del mapa** (Mark regions → Map name). During a session, use **Leer ahora** to fill missing character and location data.

The tracker validates street and map names against a local copy from OSMS Data Explorer (@ohmi), whose compilation is licensed under CC BY 4.0. Matching street and map names discard preceding noise characters. For maps outside the catalog, the reader preserves extracted text. Game names belong to Nexon. [Local names](dist/map-labels.js) · [OSMS Data Explorer](https://osmsdataexplorer.com/) · [Compilation license](https://osmsdataexplorer.com/data/api/v1/LICENSE)

Tracker references were reviewed on December 12, 2026. The December 9 OSMS edition contains 396 map records and 377 unique street/name combinations, adding 18 combinations to the previous copy. Its skill catalog includes the four playable branches and ten second-job specializations used by the tracker. All 99 local EXP requirements match the msxp table, which still cites the November 17 client as its source. [OSMS metadata](https://osmsdataexplorer.com/data/api/v1/meta.json) · [Skill classes](https://osmsdataexplorer.com/data/api/v1/skills.json) · [EXP table](https://msxp.pages.dev/exp-table)

### Taking a break

Click **Pausar** to stop active time immediately. Open the inventory as soon as the prompt appears. EXP comes from the HUD. Wait for **✓ Datos validados** in the tracker or overlay before changing your balance or progress. The tracker keeps each first valid reading automatically, even if you open the inventory several seconds later. If you already made a purchase, enter the original balance. Use **Revisar o completar datos** in the tracker or **Completar datos** in the overlay. Both windows share your edits. **Confirmar lectura** appears below the fields when you edit them. You can also import an image in the main window.

Click **Reanudar** with the inventory open. The timer resumes automatically once both readings are complete. **Reanudar sin cambios** is an explicit declaration that neither EXP nor mesos changed. The tracker hides this shortcut on conflicting readings. You can finish directly from pause. If a boundary was missed, enter the signed break change under **Revisar variaciones de las pausas** at finish. An unresolved change leaves its corresponding result pending.

The review shows read-only totals for each confirmed break. A purchase appears as a loss. A reward appears as a gain. EXP includes any level changes. The results and CSV include break changes separately. Open **Detallar motivos (opcional)** and use **Añadir movimiento** to explain a change without applying it again. A **Recompensa de quest** row can include both EXP and mesos. Enter transfers and inventory costs for active play only. Raw start-to-finish changes remain available for comparison. Time-based rates always use the active gains. Selecting total time includes breaks only in the duration.

### Finishing

While playing, a lower inventory balance must appear in two distinct recent frames before it can lower the live rate. The tracker keeps the previous balance during verification. Actual spending during play can still produce a negative rate. The first valid readings at pause, resume and final review keep their existing behavior.

Clicking **Finalizar** (Finish) freezes the timer. A complete level, EXP, and balance capture up to two seconds old is reused. Otherwise, another read runs with the timer stopped. If mesos are missing, the final field displays a prompt and capture continues searching automatically. Open the inventory or enter mesos manually. Click **Calcular y guardar** (Calculate and save) to record the session or **Cancelar sesión sin guardar** (Cancel session without saving) to discard it. Capture can be stopped in the app or browser. Reloading requests capture permission again. OCR runs in the browser, and history stores confirmed values. Photos can also complete or correct fields before saving.

If EXP is missing at the end, the tracker retries the bar up to twice. Manual corrections take priority. Sessions without a linked profile may show a warning if the reader adds or omits a trailing letter in the name. The starting name is preserved. Check the fields before saving. Detecting another character reports a conflict so you can review the shared window.

## Testing the session overlay

Start a session and click **Abrir overlay** below the timer in a desktop browser with [Document Picture-in-Picture](https://developer.mozilla.org/en-US/docs/Web/API/Document_Picture-in-Picture_API). Move or resize the window as needed. Keep the tracker tab open. Closing the overlay leaves the session running. **Finalizar** freezes the clock and keeps the overlay open for review. Open the inventory when prompted. Check the final level, EXP and balance before saving. When Picture-in-Picture is unavailable, **Abrir ventana compacta** opens an ordinary window that may sit behind the game.

The overlay shows active time, EXP/h, one net mesos/h rate, level progress and time to the next level. Rates appear after one active minute. The timestamps show the age of the last reading. **Inventario** identifies a confirmed amount. **Estimado** identifies a total updated from pickup notices. The tracker keeps the last confirmed EXP visible when capture becomes stale. Start with windowed or borderless mode. Exclusive fullscreen visibility and Nexon's policy on this use remain unconfirmed.

The main tab owns the session, capture, local OCR and inventory reconciliation. [Live metrics](dist/live-metrics.js) builds a shared display snapshot for the main panel and [overlay](dist/session-overlay.js) on each existing refresh. The overlay shows that snapshot. Its play/pause button changes with session state. While waiting for a resume reading, the same control cancels the request. After Stop, use the disk to save, the arrow to return to the paused session or the trash can to discard after confirmation. The disk activates when the main form has valid inputs. Edit the values and add optional notes in that form. Saving or discarding closes the overlay. The overlay forwards these actions to the main tab. It receives no video frames, requests no capture permissions and makes no storage writes. The implementation uses browser windows without accessing game memory, modifying the client or sending gameplay inputs.

For local review, run `npm ci` and `npm start` on this branch. Use `http://localhost:3000` in a separate browser profile for an empty history. Run `node scripts/replay-capture.mjs --slow --overlay` with a Chromium build supporting Document Picture-in-Picture to check the synthetic capture matrix and the 1440p overlay. The replay verifies warm-up, inventory reconciliation, rate and projection parity, and final inventory review. Separately check actual window stacking on each target OS.

## Calculations

EXP gained is final EXP minus initial EXP, plus the required EXP for each completed level. The local table covers requirements through level 100. The form requests missing requirements, and each saved session retains the amounts it used. EXP losses count toward net progress.

The table stores one requirement per line to support patch comparisons in Git. Each entry is the EXP needed to advance from the indicated level to the next. The 99 transitions from the November 17, 2026 Classic World client were checked on November 28, 2026 (UTC) against the November 27 msxp revision. [Local table](dist/classic-world-exp.js) · [msxp table](https://msxp.pages.dev/exp-table) · [Readings documented by MapleClassic Wiki](https://mapleclassic.wiki/wiki/EXP)

To verify that version's curve, levels 1–5 have fixed values. For levels 6–50, the formula is `b × (b + 19)`, where `b` is the integer part of `level² / 3`. For levels 51–89, multiply the previous requirement by `1.0548`, and for levels 90–99 by `2.1`. Both ranges discard fractional parts at every step. When a patch changes the curve, update the affected values and the reference in the file.

Net mesos equal final balance minus starting balance, minus signed break changes, minus external deposits, plus external withdrawals, minus the cost of inventory consumables used during the session. Purchases paid during the session already reduce the balance and are counted once. The result measures the adjusted net balance change, including sales collected during that period. Items awaiting sale are outside this calculation.

Subtract signed EXP changes during breaks, including any levels crossed. Each hourly rate equals the gain multiplied by 3,600,000 and divided by duration in milliseconds. History shows active-time rates. The detail view also offers total time.

## Verification

Run `npm test` to check the timer, EXP and mesos calculations, profiles, storage compatibility, static server, and OCR extraction. The engine test uses the local model and a synthetic numeric-label image. Run `npm run check` for syntax validation. Test character data is synthetic.

## Roadmap

See [priorities and open work](ROADMAP.md) for planned features and [version history](CHANGELOG.md) for changes already available.

## Technical documentation

- [Architecture](docs/architecture.md) explains how capture, session state and the overlay interact.
- [Testing](docs/testing.md) covers checks, local replays and device testing.
- [Data sources](docs/data-sources.md) tracks patch versions, attribution and minimap reference coverage.
- [Capture audit and plan](docs/capture-audit-and-plan.md) records incidents, fixes and reproduction steps.
