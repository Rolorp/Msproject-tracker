# Testing the tracker

[Architecture](architecture.md) · [Capture incidents and replay evidence](capture-audit-and-plan.md) · [Release workflow](../CONTRIBUTING.md)

## Standard checks

Run these commands from the repository root with Node.js 22 to match [pull request CI](../.github/workflows/tests.yml).

```sh
npm ci
npm run check
npm run build
npm test
```

For documentation changes, also run `git diff --check`, inspect relative links and compare the changed file list with the intended scope. Verify version claims against `git log -- package.json` and the release tags.

## Capture changes

After the build, run the [replay script](../scripts/replay-capture.mjs) in Chromium. Set `CHROME_PATH` when the executable is outside `/usr/bin/chromium`. The overlay run requires Document Picture-in-Picture support.

```sh
node scripts/replay-capture.mjs --levels
node scripts/replay-capture.mjs --slow
node scripts/replay-capture.mjs --slow --overlay
node scripts/replay-capture.mjs --pauses --overlay
node scripts/replay-capture.mjs --manual-pauses
node scripts/replay-capture.mjs --manual-pauses --overlay
```

The synthetic matrix uses fullscreen and shifted layouts at 720p, 1080p, 1440p and 2160p. The standard replay checks the overlay at 1440p. The pause replay checks it at every resolution when invoked with `--overlay`. Check real window stacking and OS permissions separately. For local gameplay videos use the [video commands and expected sequences](capture-audit-and-plan.md#verification-procedure). Keep recordings outside the repository.

| Case | Expected observation |
| --- | --- |
| Subway recording | Six pickups totaling 396 mesos before inventory reconciliation. |
| Forest recording | Fourteen pickups totaling 1,159 mesos. Record any partial coverage warning separately. |
| Active time | Rates remain in warm-up until 60 active seconds. A pause preserves the active duration. |
| EXP | Compare digits with the bottom bar. Exercise short values, a temporarily hidden level and a level transition. |
| Inventory | Move, close and reopen the window. Confirm the estimate resets to the observed balance change, including zero, and resumes without double counting. |
| Overlay | Compare rates, projection, source and timestamps in both views. Close the overlay independently, then reopen it. Stop with the inventory closed. Confirm the frozen timer and disabled save button. Open the inventory and check the values. Verify that save closes both review views. |
| Final form | Exercise a recent complete frame, a stale frame, a missing balance and manual correction. Check the stopped time, saved result and cancellation without saving. |

## Evaluating map recognition

For [issue #9](https://github.com/Rolorp/Msproject-tracker/issues/9), label the expected street and room before comparing readers. Use identical input for both. Keep calibration and evaluation recordings separate. Include visually similar rooms, unlisted locations, missing image references and frames without a visible map. Count incorrect automatic switches separately from pending reads.

For each run, record commit, catalog edition, OS, browser, capture dimensions, scaling, window mode, minimap position and input type. Report correct, incorrect and unresolved counts, time to confirmation, processing cost and effects on other fields. Distinguish frame counts from the number of unique maps. Mark untested combinations explicitly.

Use [the audit](capture-audit-and-plan.md) for reproduction details and [the changelog](../CHANGELOG.md) for the short user-facing outcome.

## Level and finish regression checks

The [level replay](../scripts/replay-levels.mjs) renders levels 50, 51 and 55 on a 720p source HUD, then resamples the scene into a shifted 1080p window. Twelve visible cases vary tile separation and fractional offsets. Three more hide the badge. Each visible case must return the exact level and absolute EXP. Each hidden case must return the correct EXP and one matching candidate while leaving the level unconfirmed for that frame. Two more cases render 0 EXP at 0.00% after a 90.00% baseline with the old badge visible and hidden. Each must propose level 51 without immediately committing it. Use Chromium with DejaVu Sans. Keep original player frames outside the repository.

- Start sharing with the inventory and minimap visible. Miss just the level on the first frame and restore it for the next one. Expect one automatic retry. Keep manually entered values intact.
- Start at level 50 with 630,000 EXP. Confirm level 51 on two different frames, ending at 3,000 EXP. Hide the badge at stop and keep EXP unchanged. After 30 active minutes the saved result must match the live 82,716 EXP and 165,432 EXP/h.
- Hide the badge at start and show 630,000 EXP at 88.77%. Expect level 50 after the second frame. Repeat with 3,000 EXP at 0.40% on the next level, including while finishing. Expect level 51 after two fresh frames in that phase. Verify that a single frame with multiple OCR callbacks cannot confirm a new level.
- From the same 88.77% baseline, repeat the reset with 500 EXP at 0.07% (levels 50 and 51), a coarse percentage, or a contradictory lower final level. The required level stays blank and the overlay cannot save until a reliable reading or manual correction. Check a legitimate EXP loss with a visible, unchanged level.
- Start at level 50 with 638,744 EXP (90.00%). In two advancing video frames show 0 EXP at 0.00% with the old badge, then repeat with the badge hidden. Expect level 51 and exactly 70,972 EXP gained. At exactly 30 active minutes this gives 141,944 EXP/h. Keep the low frames visible and stop. Check that the old badge cannot undo the level or apply the gain twice. Repeat with the first low reading during final review.
- Check 89.99% to zero with a missing badge (unresolved), one isolated zero followed by ordinary progress (no level-up), a second frame at 500 EXP and 0.07% (level 51 from 90.00%), and level 99 to the cap at exactly zero.

The [level recovery tests](../test/level-recovery.test.js) also cover expired, duplicate and conflicting reads, a character change, multiple level jumps and continuity for compatible EXP. See the [incident notes](capture-audit-and-plan.md#missing-level-and-session-close) for limits and remaining checks.

## Pause regression checks

The [accounting tests](../test/pause-accounting.test.js) reproduce the level 48 to 49 purchase and reward example in [#21](https://github.com/Rolorp/Msproject-tracker/issues/21). Expect +17,000 active EXP and +16,000 active mesos over twenty minutes. Ending at the end of the break yields +10,000 of each.

The [pause replay](../scripts/replay-pauses.mjs) verifies the frozen timer, fresh HUD and wallet, pending states, automatic resume and overlay in both layouts. The break changes EXP by +3,232 and the wallet by −92,261. An old +4 notification stays visible. Check that the only active gain is the subsequent four-meso balance increase and that immediate finish saves that newer value. At 1440p fullscreen the inventory appears after five seconds and both views confirm the opening automatically. In the shifted layout advance the clock fifteen seconds and show only the post-purchase inventory. Expect an estimated opening of 267,790, original EXP intact, a real returning wallet of 175,529, and an estimate label in the saved breakdown. In the 1440p layouts a second pause sees a single balance 10,000 below the last checkpoint. The EXP must populate independently, with the wallet still pending. Check the unusual balance warning. Repeat the test with an isolated digit, then reopen the real inventory and check automatic recovery. Close the inventory and use the unchanged shortcut. Check the first break still accounts for the payment exactly once. Reopen the inventory with another single low frame during active play. Both views must hold zero until the next real increase of four. Omit the overlay flag on browsers without Document Picture-in-Picture.

The slow active replay briefly shows a truncated balance of 17,437 in the shifted 1440p layout. The expected wallet stays at 174,378 with eight mesos gained. A later valid 175,529 must reconcile to 1,159 gained and the next pickup to 1,163. Unit tests cover repeated low and high readings, correction by hand, immediate unchanged resume, reload, stopping while paused and independent EXP.

The manual replay with an overlay enters the opening values in the floating window and checks the shared draft in the tracker. It resumes from the tracker, uses the overlay shortcut during a second break, adds a quest reward and verifies the saved rates and CSV. Also test the compact popup manually. Edit in either window, discard a draft, and finish while paused. Check that the signed changes update when the final values arrive, and that reason rows cannot replace measured totals.

Check the total row, labeled duration, signed EXP and mesos for each break, and optional reasons. The overlay replay also returns to pause, cancels a discard and confirms a discard without adding to history.

The two-break regression test uses a 122-second break with +233 EXP and −214 mesos and a 45-second break with −10,000 mesos. A simulated low reading during active play must leave the live wallet intact. The saved result should show 2,287 active EXP and 1,531 active mesos. The synthetic error demonstrates one possible cause of a transient drop. A result screen alone cannot identify the original OCR value.
