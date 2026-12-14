# Working on MSproject Tracker

## Start or resume

When starting work, resuming after context loss or changing models, reconstruct the current state from [GitHub](https://github.com/Rolorp/Msproject-tracker). Follow the latest user request and preserve uncommitted changes.

1. Check the live default branch, recent commits, open issues and pull requests. Compare the local branch and working tree with the remote before editing.
2. Read [priorities](ROADMAP.md), [Unreleased and recent changes](CHANGELOG.md), [the contribution workflow](CONTRIBUTING.md) and [review triggers](PROJECT_GOVERNANCE.md). Check open governance reminders and dependencies before selecting work.
3. For release status, compare the source and Pages tags with the deployed build. A merged PR alone does not establish what players can use.
4. Consult [architecture](docs/architecture.md), [testing](docs/testing.md), [data sources](docs/data-sources.md) and [capture evidence](docs/capture-audit-and-plan.md) as relevant. Identify the last verified result and the next unresolved decision. If GitHub is unavailable, state which local evidence is current and which checks remain unverified.

## Implement and hand off

When the owner approves merging a player-facing feature or fix, complete the [release and backup procedure](CONTRIBUTING.md#publish-and-back-up-a-release) in the same task unless the owner explicitly defers publication. This includes the release preparation PR, Pages verification, paired tags and a verified recovery bundle. Keep unrelated drafts on their own branches.

- Use English for repository work. Keep the Spanish interface and literal test labels unless the requested change calls for UI work.
- Check for an existing issue before creating one. Use a short-lived branch and a PR with scope, evidence, remaining risks and recovery steps. Follow the agreed review and owner approval process. Keep a test build separate from production until approved.
- Run checks appropriate to the change. Preserve manual corrections, saved data compatibility, local processing, and agreement between the tracker and overlay. Keep private captures, access tokens and player data out of the repository and public issues.
- Recheck governance conditions before new implementation and after each release. Report newly met conditions to the owner, link the existing decision issue or record the finding once. A threshold starts a review and grants no authority to deploy, migrate data, create external services or change product scope.
- Leave the issue or PR with the verified commit, checks, known gaps and next step. Update the roadmap only for scope or priority decisions. Use the changelog for user-facing changes.
