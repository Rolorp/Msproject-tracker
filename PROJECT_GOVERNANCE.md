# Project governance

[Roadmap](ROADMAP.md) · [Contributing](CONTRIBUTING.md) · [Resume work](AGENTS.md) · [Review runs](https://github.com/Rolorp/Msproject-tracker/actions/workflows/governance-check.yml)

Keep product decisions in the roadmap, actual work in issues, implementation evidence in pull requests and shipped changes in the changelog. Each trigger asks for a decision. A reminder never changes product behavior, creates a board or publishes a release.

## Triage

Choose one primary type, the relevant area labels, one state and an assessed priority. Use a milestone only after committing to a target version.

| Dimension | Labels and meaning |
| --- | --- |
| Type | `feature` adds a capability, `enhancement` improves it, `bug` restores expected behavior, `maintenance` covers upkeep and `research` resolves a question. |
| Area | `area:capture`, `area:maps`, `area:sessions`, `area:overlay`, `area:history`, `area:ux`, `area:data`, `area:builds` for character planning, or `area:infrastructure`. UX can accompany any type. |
| Priority | `priority:P0` for immediate intervention such as data loss, `priority:P1` for serious core failures, `priority:P2` for planned work and investigations, `priority:P3` for later improvements. Consider frequency and workarounds. |
| State | `state:triage` → `state:ready` → `state:in-progress` → `state:in-review` → `state:merged` → `state:verified`. Replace the previous label. Research can skip merge. Close declined work as not planned and record the reason. |
| Flags | `blocked` records a dependency alongside the current state. Identify what will unblock it. Reserve `governance` for process and threshold reviews. |

Review [urgent work](https://github.com/Rolorp/Msproject-tracker/issues?q=is%3Aissue+is%3Aopen+label%3Apriority%3AP0%2Cpriority%3AP1), [blocked issues](https://github.com/Rolorp/Msproject-tracker/issues?q=is%3Aissue+is%3Aopen+label%3Ablocked), [merged work awaiting verification](https://github.com/Rolorp/Msproject-tracker/issues?q=is%3Aissue+is%3Aopen+label%3Astate%3Amerged) and [governance decisions](https://github.com/Rolorp/Msproject-tracker/issues?q=is%3Aissue+is%3Aopen+label%3Agovernance) before starting more work. Prefer one primary initiative at a time. Urgent bugs can interrupt it.

## Review triggers

The initial baseline is the tagged release v0.10.1. Numbers live in [the policy file](.github/governance.json). Review any threshold changes in a PR together with their tests.

| Trigger | Detection | Decision |
| --- | --- | --- |
| Phase 5, first application change | Automatic. A commit touching dist/ reaches main after the baseline. | [#12](https://github.com/Rolorp/Msproject-tracker/issues/12) checks the first implementation through verification. Record friction and missing evidence. |
| Phase 6, coordination | Automatic. At least 10 open work issues or 3 simultaneously active issues. | [#13](https://github.com/Rolorp/Msproject-tracker/issues/13) evaluates GitHub Projects. Keep the existing issues. If a board is adopted, migrate the state field and retire redundant state labels together with the corresponding check. |
| Release automation | Automatic. At least 3 distinct stable versions newer than the baseline have both a source tag and a matching pages/ tag. | Assess pain points, approval and rollback before automating further. |
| Recurring failure | Automatic after manual classification. Every 2 distinct confirmed regressions of the same feature. | Compare failures and add a reproducible test or document existing coverage. |
| Module size | Automatic. A tracked JS or MJS module in dist/ exceeds 1,000 lines. Generated vendor files are excluded. | Review responsibilities and the cost of splitting it. Preserve tested behavior. |
| Classic World patch | Manual when a game patch is announced or identified. | Check [data sources](docs/data-sources.md#patch-review), revision changes, affected profiles and sessions. Record evidence and rerun relevant tests. |
| Frontend redesign | Manual before design work begins. | Agree on typography, colors, accessibility, responsive layouts and component states. |
| Cross-device sync | Manual when included in approved scope. | Evaluate storage, identity, conflicts, migration and offline recovery before selecting a backend. |
| Accounts or cloud storage | Manual before collecting or transferring data. | Review permissions, privacy, retention, deletion and recovery before implementation. |

A work issue excludes pull requests and governance reminders. Active means open, unblocked and in progress or in review. Mark only verified recurrences with `bug` and a stable feature key such as `regression:maps`, `regression:exp` or `regression:mesos`. Keep that label after closure. Remove it from duplicate reports. Counts include closed reports. Additional feature keys use lowercase letters, digits and hyphens.

Review manual triggers at intake, before implementation and after release. Record evidence, owner decision, unresolved dependencies and the next review condition on a linked issue. The automation cannot independently detect game patches, design decisions or unreported failures.

## Running and maintaining checks

The [workflow](.github/workflows/governance-check.yml) evaluates the current main branch every Monday at 15:17 UTC, on pushes to main or deployment tags, and when a GitHub Release is published. Weekly checks catch changes made only to issues. Scheduled runs depend on GitHub Actions being enabled. GitHub may suspend scheduled workflows after extended inactivity in public repositories. Check run history when resuming.

In Actions, choose **Governance check → Run workflow → main**. Leave the preview option enabled to inspect decisions without writes. To reproduce locally from a current checkout with full history, tags, Node 22 and GitHub CLI read access, use the following commands.

```sh
node --test test/governance.test.js
node scripts/governance-check.mjs
```

The [evaluator](scripts/governance-check.mjs) reads the local checkout and live GitHub issues. It runs in preview mode by default. Live runs use the repository token with read-only code access and issue write access. They never assign priority, merge code, reopen issues or change manual decisions.

- The first two phase issues carry hidden watch markers. On activation the bot comments once on the existing issue. Retain the markers and the governance label when editing.
- Other checks create one issue per review key. The module key uses its path. Regression keys advance once per threshold group. The release review has one key.
- Open or closed review markers from the owner or GitHub Actions suppress duplicate notices. For a deliberate reassessment, reopen the decision issue manually and record the reason. Check the Actions log after a failure and retry from main.
- At the end of the pilot, verify that a contributor can reconstruct the next step from GitHub, find all urgent work and identify the deployed version. Remove unused fields before introducing new automation.
