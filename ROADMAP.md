# Product roadmap

[Tracker](README.md) · [Version history](CHANGELOG.md) · [Open issues](https://github.com/Rolorp/Msproject-tracker/issues)

Horizons express product direction. Use [issues](https://github.com/Rolorp/Msproject-tracker/issues) for individual tasks, [governance](PROJECT_GOVERNANCE.md) for review triggers and the changelog for shipped work.

## Now

**Identify the correct room without manual correction.** Measure remaining failures on the 0.10.1 reader, including independent gameplay samples from Forgotten Hollow and the Ellinia tree rooms. Keep existing text recognition if the proposed layout check adds false changes or excessive latency. Record the decision in [#9](https://github.com/Rolorp/Msproject-tracker/issues/9).

Field testing of the released overlay continues in [#14](https://github.com/Rolorp/Msproject-tracker/issues/14). Track the first workflow review in [#12](https://github.com/Rolorp/Msproject-tracker/issues/12).

### Hybrid map recognition

The current reader uses the minimap header and a local text catalog. A separate prototype would compare the drawing inside the minimap when text is uncertain or the location appears to change. The region icon can be shared by multiple rooms.

Define the comparison protocol in #9 before building the prototype. Check reuse rights in #7 first.

1. [Audit reference coverage and reuse permissions (#7)](https://github.com/Rolorp/Msproject-tracker/issues/7). Start with the [December coverage report](docs/data-sources.md#minimap-reference-coverage). Keep text recognition available everywhere.
2. [Prototype local layout matching (#8)](https://github.com/Rolorp/Msproject-tracker/issues/8). Compare stable features such as platforms and outlines. Ignore moving markers. Retry conflicting evidence before replacing a confirmed label. Preserve manual entries and optional map capture.
3. [Compare both readers (#9)](https://github.com/Rolorp/Msproject-tracker/issues/9). Test the same frames across resolutions and window modes. Measure wrong labels, unresolved reads, confirmation time and processing cost. Check session and overlay behavior separately.

The preliminary comparison ranked the expected layout first in 11 sampled frames against 18 candidates. Four frames showed Kerning City Subway / Line 1 &lt;Area 2&gt; and seven showed Shallow Passage / Forgotten Entrance III. These two scenes cannot establish accuracy for the full catalog. Forgotten Hollow and the Ellinia tree rooms still need independent gameplay samples.

## Next

**Help players recover from a failed capture.** [#15](https://github.com/Rolorp/Msproject-tracker/issues/15) covers a local preview of the failed region, last confirmed time and a field-specific recovery action. Verify that recovery preserves manual corrections and confirmed values.

## Later

- **Session charts and history by map.** Record visits and EXP per active minute. Mark pauses and map changes, show an average and exclude transition time from map rates.
- **SP planner.** Start with one branch and patch-verified skills. Support a fresh build and existing characters, preserve invested points and validate prerequisites before expanding to other branches.
- **Build comparisons.** Compare alternatives against selected goals using reproducible calculations and skill interactions. Link results to observed sessions. Add enemy simulations after verifying their models.

### Deferred ideas

- **History and backups.** Edit saved sessions, restore exported backups and evaluate cross-device synchronization.
- **Quickslot costs.** Start with manual potion assignments and editable prices. Then account for usage and restocking in estimated session costs.
- **Overlay extensions.** Consider a streaming card after field testing. Nexon's policy on overlay use in Classic World remains unconfirmed.
- **Frontend redesign.** Deferred by request. Retain the ideas of large primary metrics, consistent typography and expandable history rows with charts and capture details.
- **Equipment.** Defer equipment reading, base item statistics, weapon suggestions and scroll simulation. Character capture currently uses the character stats and inventory panels.
- **Additional data.** Defer monster and spawn details and a market index. Reference projects include [maplestory.watch](https://maplestory.watch/) and [Maple Track](https://github.com/dwlim/maple-exp-tracker). Review reuse permissions before any integration.
