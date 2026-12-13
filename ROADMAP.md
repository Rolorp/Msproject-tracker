# Product roadmap

[Tracker](README.md) · [Version history](CHANGELOG.md) · [Open issues](https://github.com/Rolorp/Msproject-tracker/issues)

This plan separates work under evaluation from features already available. Priorities describe the order of investigation. They do not set release dates.

## High priority

| Work | Status | Next decision |
| --- | --- | --- |
| Live session overlay | Released in 0.10.0, field testing continues | Verify visibility in windowed and borderless play on Windows and macOS. Check the fallback window and compare both views after a pause or inventory update. |
| Minimap text recognition | Released in [0.10.1](https://github.com/Rolorp/Msproject-tracker/pull/6) | Keep the catalog and video regression checks. Verify Forgotten Hollow and the Ellinia tree rooms separately when gameplay samples are available. |
| Hybrid map recognition | Proposed | Evaluate whether a local comparison of the minimap drawing improves ambiguous reads without increasing false map changes or slowing EXP and mesos tracking. |
| Capture diagnostics preview | Planned | Show the shared window thumbnail, the exact failed EXP or inventory crop and the time of the last confirmed value. Keep previews on the device. |

### Hybrid map recognition

The current reader uses the minimap header and a local text catalog. A separate prototype would compare the drawing inside the minimap when text is uncertain or the location appears to change. The region icon can be shared by multiple rooms.

1. [Audit reference coverage and reuse permissions (#7)](https://github.com/Rolorp/Msproject-tracker/issues/7). Start with the [December coverage report](docs/data-sources.md#minimap-reference-coverage). Keep text recognition available everywhere.
2. [Prototype local layout matching (#8)](https://github.com/Rolorp/Msproject-tracker/issues/8). Compare stable features such as platforms and outlines. Ignore moving markers. Retry conflicting evidence before replacing a confirmed label. Preserve manual entries and optional map capture.
3. [Compare both readers (#9)](https://github.com/Rolorp/Msproject-tracker/issues/9). Test the same frames across resolutions and window modes. Measure wrong labels, unresolved reads, confirmation time and processing cost. Check session and overlay behavior separately.

The preliminary comparison ranked the expected layout first in 11 sampled frames against 18 candidates. Four frames showed Kerning City Subway / Line 1 &lt;Area 2&gt; and seven showed Shallow Passage / Forgotten Entrance III. These two scenes cannot establish accuracy for the full catalog. Forgotten Hollow and the Ellinia tree rooms still need independent gameplay samples.

## Medium priority

- **Session charts and history by map.** Record visits and EXP per active minute. Mark pauses and map changes, show an average and exclude transition time from map rates.
- **SP planner.** Start with one branch and patch-verified skills. Support a fresh build and existing characters, preserve invested points and validate prerequisites before expanding to other branches.
- **Build comparisons.** Compare alternatives against selected goals using reproducible calculations and skill interactions. Link results to observed sessions. Add enemy simulations after verifying their models.
- **Patch review.** Track source revisions, affected profiles and results. Distinguish community measurements from verified data. Follow the [update checklist](docs/data-sources.md#patch-review).

## Backlog and deferred work

- **History and backups.** Edit saved sessions, restore exported backups and evaluate cross-device synchronization.
- **Quickslot costs.** Start with manual potion assignments and editable prices. Then account for usage and restocking in estimated session costs.
- **Overlay extensions.** Consider a streaming card after field testing. Nexon's policy on overlay use in Classic World remains unconfirmed.
- **Frontend redesign.** Deferred by request. Retain the ideas of large primary metrics, consistent typography and expandable history rows with charts and capture details.
- **Equipment.** Defer equipment reading, base item statistics, weapon suggestions and scroll simulation. Character capture currently uses the character stats and inventory panels.
- **Additional data.** Defer monster and spawn details and a market index. Reference projects include [maplestory.watch](https://maplestory.watch/) and [Maple Track](https://github.com/dwlim/maple-exp-tracker). Review reuse permissions before any integration.
