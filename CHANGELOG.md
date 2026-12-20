# Changelog

[Roadmap](ROADMAP.md) · [Release and recovery instructions](CONTRIBUTING.md)

Entries follow [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Use Added, Changed, Deprecated, Removed, Fixed and Security when applicable. Dates below refer to source tags or, for the earlier history, commits. The [capture audit](docs/capture-audit-and-plan.md) contains detailed failure cases and replay evidence.

## Unreleased

## [0.11.3](https://github.com/Rolorp/Msproject-tracker/tree/v0.11.3) - 2026-12-20

### Fixed

- Keep estimated mesos and pickups visible through suspicious inventory readings. Verify changed balances across pause boundaries and flag estimated starting values when the inventory was opened too late. [Issue #34](https://github.com/Rolorp/Msproject-tracker/issues/34)

## [0.11.2](https://github.com/Rolorp/Msproject-tracker/tree/v0.11.2) - 2026-12-20

### Fixed

- Retry hard-to-read level badges and recover a missing level when the EXP amount and percentage identify the same unique level in two video frames. Detect a level-up when confirmed progress drops from at least 90% to 1% or less and the new EXP fits the next level across two frames, even if the old badge lingers. Keep verified level-ups at finish and request the level for unresolved resets. [Issue #26](https://github.com/Rolorp/Msproject-tracker/issues/26)

## [0.11.1](https://github.com/Rolorp/Msproject-tracker/tree/v0.11.1) - 2026-12-15

### Fixed

- Read EXP from the lower bar when the amount and percentage match the level table even if the bar gradient shortens the estimated fill. Retry a missing initial EXP once while keeping confirmed fields. [Issue #25](https://github.com/Rolorp/Msproject-tracker/issues/25)

## [0.11.0](https://github.com/Rolorp/Msproject-tracker/tree/v0.11.0) - 2026-12-15

### Added

- Pause, resume, finish and enter pause readings from the overlay. Both windows share the same manual edits. [Issue #21](https://github.com/Rolorp/Msproject-tracker/issues/21)
- Add optional explanations for break movements, including a single quest reward with EXP and mesos. These notes do not change totals. [Issue #21](https://github.com/Rolorp/Msproject-tracker/issues/21)

### Changed

- Keep the overlay open for final inventory review, saving, returning to pause or discarding. Show labeled pause totals and individual break changes in results. [Issue #21](https://github.com/Rolorp/Msproject-tracker/issues/21)

### Fixed

- Verify a lower live inventory reading on a second frame before changing the displayed mesos rate. [Issue #21](https://github.com/Rolorp/Msproject-tracker/issues/21)
- Exclude break activity from farming gains and rates. Validate each field automatically at pause and resume. Show the no-change shortcut when available and lock confirmed break totals during review. Include break movements in history and CSV. [Issue #21](https://github.com/Rolorp/Msproject-tracker/issues/21)

## [0.10.2](https://github.com/Rolorp/Msproject-tracker/tree/v0.10.2) - 2026-12-14

### Fixed

- Recover verified mesos notices with extra right padding and prioritize new pickups when older EXP notices scroll up a busy window. [Issue #19](https://github.com/Rolorp/Msproject-tracker/issues/19)
- Refresh the balance when the inventory reopens during a scan of an older frame. [Issue #19](https://github.com/Rolorp/Msproject-tracker/issues/19)

## [0.10.1](https://github.com/Rolorp/Msproject-tracker/tree/v0.10.1) - 2026-12-13

### Fixed

- Read both lines of dense minimap labels and distinguish room suffixes such as II and III. Preserve floor identifiers when matching names against the local catalog. [PR #6](https://github.com/Rolorp/Msproject-tracker/pull/6)
- Show a detected map before a full-frame inventory search can delay the result. [Capture tests and reproduction steps](docs/capture-audit-and-plan.md#repeat-after-catalog-updates)

## [0.10.0](https://github.com/Rolorp/Msproject-tracker/tree/v0.10.0) - 2026-12-13

### Added

- Open a compact session overlay with active time, EXP/h, net mesos/h, level progress and time to the next level. Browsers without Document Picture-in-Picture can use a separate compact window. [PR #4](https://github.com/Rolorp/Msproject-tracker/pull/4)

### Changed

- The main panel and overlay share the same metrics, warm-up, data age and inventory reconciliation. [Release PR #5](https://github.com/Rolorp/Msproject-tracker/pull/5)
- Added pull request checks and documented release recovery. Translated repository and development guidance into English while keeping the interface in Spanish. [#1](https://github.com/Rolorp/Msproject-tracker/pull/1) · [#2](https://github.com/Rolorp/Msproject-tracker/pull/2) · [#3](https://github.com/Rolorp/Msproject-tracker/pull/3)

## [0.9.9](https://github.com/Rolorp/Msproject-tracker/tree/v0.9.9) - 2026-12-12

### Changed

- Refreshed the local map catalog from the December 9 dataset. It added 18 street/name pairs for a total of 377. [Catalog update](https://github.com/Rolorp/Msproject-tracker/commit/0d1ce346fc4527c7faf9f9c3fc87775aad3d072f)

### Fixed

- Follow scrolling pickup notices, refresh reopened inventory balances and check agreement between live and saved rates. [Notice stack](https://github.com/Rolorp/Msproject-tracker/commit/e214042699b7412dcf3eb047ab6fb931595e6c90)
- Recover short EXP readings and populate verified fields when finishing a session. [Session completion](https://github.com/Rolorp/Msproject-tracker/commit/b63ce8434eba5cf276d66d84c14d8d3cf8521251)

## Earlier source history

These entries use the first commit that introduced each package version. Dates identify source changes. The paired source and Pages tags begin with 0.9.9. Links lead to the relevant commits.

| Version | Date | Type | Change |
| --- | --- | --- | --- |
| [0.9.8](https://github.com/Rolorp/Msproject-tracker/commit/1b36a5d69f78053751912418ad5156d34c210ee4) | 2026-12-11 | Changed | Show one live mesos rate. Reconcile pickup estimates against the inventory and resume counting from the confirmed amount. |
| [0.9.7](https://github.com/Rolorp/Msproject-tracker/commit/c81e2152666810b2443aff1d89a1ce27cc6111af) | 2026-12-10 | Fixed | Retain validated EXP when the level badge briefly disappears and improve pickup and minimap continuity. |
| [0.9.6](https://github.com/Rolorp/Msproject-tracker/commit/084bb9147a6ee685d300717405a60e128cd5077a) | 2026-11-30 | Fixed | Preserve pickup notices during slow frames and crop updates. |
| [0.9.5](https://github.com/Rolorp/Msproject-tracker/commit/c65d86e672ac4d972f7734d2f3f6971e9e7b73be) | 2026-11-30 | Fixed | Read long minimap names and recover visible pickups against busy backgrounds. |
| [0.9.4](https://github.com/Rolorp/Msproject-tracker/commit/80847558636c2bcea2d86ed32f6322e29572c04e) | 2026-11-30 | Fixed | Stabilize balance and bottom bar capture at different resolutions. |
| [0.9.3](https://github.com/Rolorp/Msproject-tracker/commit/f156f8ad8709b35ffaa645353bba31bc6d20369f) | 2026-11-30 | Changed | Reuse the standard pickup region when it matches the detected region. |
| [0.9.2](https://github.com/Rolorp/Msproject-tracker/commit/c1544d4e089e03e9ba9e483cb4632aa5bacb0170) | 2026-11-30 | Fixed | Find offset pickup notices and verify the character name on the bottom bar. |
| [0.9.1](https://github.com/Rolorp/Msproject-tracker/commit/bba4177df58da4c3cf06353cef7e69c1638e8632) | 2026-11-29 | Fixed | Recover character identity from the shared game window. |
| [0.9.0](https://github.com/Rolorp/Msproject-tracker/commit/3ac6cb88162e520b40880625f66c2b5775a2a53d) | 2026-11-29 | Added | Track mesos pickup notices during live sessions. |
| [0.8.10](https://github.com/Rolorp/Msproject-tracker/commit/a3667d2b68b15c821662f995c9219c92e2996e0b) | 2026-11-29 | Fixed | Validate the character name crop before accepting text. |
| [0.8.9](https://github.com/Rolorp/Msproject-tracker/commit/77858b9ebf5ce82347366a0082117b19d54168a3) | 2026-11-29 | Changed | Bundle local map labels, wait one active minute for EXP rates and retry missing closing balances with the timer stopped. |
| [0.8.8](https://github.com/Rolorp/Msproject-tracker/commit/9d63957fffaf44f0c8fbd76238fff0b222cc87be) | 2026-11-29 | Added | Project the time and EXP needed for the next level. |
| [0.8.7](https://github.com/Rolorp/Msproject-tracker/commit/ef53775a50517dd6a69275e65340d1ae4435fd45) | 2026-11-28 | Changed | Store Classic World level requirements in a versioned table. |
| [0.8.6](https://github.com/Rolorp/Msproject-tracker/commit/9beea0167830307bd3d8a593375789676fd2e116) | 2026-11-28 | Added | Calculate EXP automatically across level changes. |
| [0.8.5](https://github.com/Rolorp/Msproject-tracker/commit/92bd31a84bf59e3c20a283d974b1ce06bd5c2edf) | 2026-11-28 | Fixed | Exclude the minimap icon and validate names against the Classic World catalog. |
| [0.8.4](https://github.com/Rolorp/Msproject-tracker/commit/14e082bcc623241a822f0028e39b8589d5d422c1) | 2026-11-28 | Fixed | Locate moved minimaps and retry incomplete inventory reads. |
| [0.8.3](https://github.com/Rolorp/Msproject-tracker/commit/58d4fc61ad65fc613c9b6079441874f3d7d3e727) | 2026-11-28 | Changed | Show capture results and diagnostics as individual readings finish. |
| [0.8.2](https://github.com/Rolorp/Msproject-tracker/commit/36bd6cccb3107d2ed0d22363cdcad7b38186278e) | 2026-11-28 | Fixed | Remove stray icon characters from minimap labels. |
| [0.8.1](https://github.com/Rolorp/Msproject-tracker/commit/10832dd7d8d315b465dcbdefcd25e446d3556be1) | 2026-11-28 | Added | Read and display character details and map names during sessions. |
| [0.8.0](https://github.com/Rolorp/Msproject-tracker/commit/57bfaea541bd9c01d5c87b888f3d2f8cadf76735) | 2026-11-28 | Added | Fill session forms from captures and reuse recent readings at the end. |
| [0.7.6](https://github.com/Rolorp/Msproject-tracker/commit/2660eac6d6d70d771151ae7ca122b4eac689e369) | 2026-11-28 | Fixed | Validate and retry EXP reads at different scales. |
| [0.7.5](https://github.com/Rolorp/Msproject-tracker/commit/2527f0e01e50399f298fb577fed3c9eb27a05a15) | 2026-11-28 | Fixed | Restore fallback reads for bottom bar EXP. |
| [0.7.4](https://github.com/Rolorp/Msproject-tracker/commit/d1c8d0a3c03ff45cdf23d51e85ffe9e8cfb4e84a) | 2026-11-28 | Changed | Prioritize the absolute EXP value during screen capture. |
| [0.7.3](https://github.com/Rolorp/Msproject-tracker/commit/9e9d0e293c8987e0f1d0e9da5cbf4ad194383b7c) | 2026-11-28 | Added | Read EXP from the bottom bar and calibrate capture regions by resolution. |
| [0.7.2](https://github.com/Rolorp/Msproject-tracker/commit/4faad0393274dfffb18323df7b1cad3f6e9ae076) | 2026-11-28 | Fixed | Detect the centered bottom bar and small inventory fields in wide captures. |
| [0.7.1](https://github.com/Rolorp/Msproject-tracker/commit/58e04256f377152dff06fa1adaac7ca0fec9e242) | 2026-11-27 | Added | Show capture diagnostics and improve EXP and balance recognition. |
| [0.7.0](https://github.com/Rolorp/Msproject-tracker/commit/d226dcfc4fdcc70d30a6ae0138be8ec19489bc9a) | 2026-11-27 | Added | Track sessions from a locally shared game window. |
| [0.6.2](https://github.com/Rolorp/Msproject-tracker/commit/62bae82da97bd3cb69ae2ee0f9a9f49d7ee86ccd) | 2026-11-27 | Fixed | Recover balances from tightly cropped digit lines. |
| [0.6.1](https://github.com/Rolorp/Msproject-tracker/commit/435cabf70f21fe152f0db2c6373af26d03daf94f) | 2026-11-27 | Fixed | Improve recognition of job specializations and inventory balances. |
| [0.6.0](https://github.com/Rolorp/Msproject-tracker/commit/2d4dcb42f04bbc3cc7066f81e88b15ad5ed93953) | 2026-11-27 | Changed | Use attribute totals and recover readings across window layouts. |
| [0.5.0](https://github.com/Rolorp/Msproject-tracker/commit/f52b55beb51fcc23a64093da5115f16029d9859e) | 2026-11-27 | Changed | Normalize pixels across browsers and read selected character regions. |
| [0.4.6](https://github.com/Rolorp/Msproject-tracker/commit/31165f056ebcbfcd5a6dc5d535c880e3d42050e3) | 2026-11-27 | Fixed | Accept complete matching balance reads at low OCR confidence. |
| [0.4.5](https://github.com/Rolorp/Msproject-tracker/commit/5ed8ee1741e459f41e18a3f3a08f835bc84d682d) | 2026-11-27 | Fixed | Validate the entire right-aligned balance in its frame. |
| [0.4.4](https://github.com/Rolorp/Msproject-tracker/commit/a3638981e3c711036deda88581dd988c7c98c9ab) | 2026-11-27 | Fixed | Locate the balance line and distinguish optional base attributes. |
| [0.4.3](https://github.com/Rolorp/Msproject-tracker/commit/abc3b714df8ba7b6344fa02d4bab25b4f1c97e55) | 2026-11-27 | Added | Separate job and specialization and add a fallback for inventory balances. |
| [0.4.2](https://github.com/Rolorp/Msproject-tracker/commit/d35fd3c1603deaa1a30e385703e63cbd2c9d42e9) | 2026-11-27 | Fixed | Separate resource fractions and find framed ability points and mesos. |
| [0.4.1](https://github.com/Rolorp/Msproject-tracker/commit/9cfcc04e8087c87bae97d2ea7818c4f41e1276e8) | 2026-11-27 | Fixed | Read photographed character panels cell by cell. |
| [0.4.0](https://github.com/Rolorp/Msproject-tracker/commit/87861419d8a78e41c9440ffd17387c85c5cd5974) | 2026-11-27 | Added | Import character statistics and inventory balances from panel images. |
| [0.3.1](https://github.com/Rolorp/Msproject-tracker/commit/3b6788d6cc99fb9da8ad238b898086663b9d8493) | 2026-11-27 | Added | Take a photo with a mobile camera during image import. |
| [0.3.0](https://github.com/Rolorp/Msproject-tracker/commit/e1163c629ef90ce1734ca02ec5b8e7155bbf892b) | 2026-11-26 | Added | Review locally recognized text before applying image values. |
| [0.2.0](https://github.com/Rolorp/Msproject-tracker/commit/036b02f7b9ddcef4d1cf99514fa2ad51358cc5f0) | 2026-11-26 | Added | Save character profiles and keep a snapshot with each session. |
| [0.1.0](https://github.com/Rolorp/Msproject-tracker/commit/cd1c27f6d31aa44143eec70ba89081b91e2d21df) | 2026-11-26 | Added | Time sessions, calculate EXP and mesos rates and export history as CSV. |
