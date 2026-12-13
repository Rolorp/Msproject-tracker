# Tracker changes and releases

Use English for repository documentation, new branch names, commit messages, pull requests, and issues. The application interface currently uses Spanish. Preserve literal interface text in test assertions and documented control labels so they match the app.

## Track work

Start with the [resume checklist](AGENTS.md) and [review policy](PROJECT_GOVERNANCE.md). Search [existing issues](https://github.com/Rolorp/Msproject-tracker/issues) before [choosing a form](https://github.com/Rolorp/Msproject-tracker/issues/new/choose). During triage apply a primary type, relevant areas, one state and an assessed priority. Form dropdowns describe intent and do not assign labels automatically. Keep deferred product ideas in the roadmap until actionable.


- Keep product priorities and remaining scope in the [roadmap](ROADMAP.md). Use a GitHub issue for a specific bug or feature, with reproduction steps or acceptance criteria. Link the issue from its pull request.
- Document design decisions and repeatable tests in the relevant [technical guide](README.md#technical-documentation). Keep personal recordings and screenshots out of public reports.
- Include user-visible changes under [Unreleased](CHANGELOG.md#unreleased) in the implementation PR. Link the issue or PR and update the roadmap when priorities or scope change. Keep proposals in the roadmap until implemented.
- When preparing a release, move the accumulated entries under its version and date, leave an empty Unreleased section and verify the corresponding source and Pages tags after publication.

## Test a change

1. Start from an up-to-date `main` and create a short-lived branch for a specific change, such as `fix/mesos-reading`.
2. Open a pull request targeting `main`. Describe the problem, your changes, and how you verified the result. GitHub Actions installs dependencies, checks syntax, prepares the OCR reader, and runs tests.
3. For capture changes, also run `node scripts/replay-capture.mjs --slow` and replay the reference videos when relevant. The subway recording should yield six pickups totaling 396 mesos, and the forest recording fourteen totaling 1,159. Check the total before opening the inventory and the final form fields. Test videos locally. [Procedure and expected values](docs/capture-audit-and-plan.md)
4. Review the diff, test results and outstanding risks with the owner before merging. For changes that still need production verification, use a reference such as `Refs #8` instead of automatic closure. Record the commit and remaining checks on the issue.
5. After release, confirm the served behavior and record the version before closing user-facing work. Review [growth triggers](PROJECT_GOVERNANCE.md#review-triggers) and the latest governance run. Research ends with a documented decision, even if no implementation follows.

## Publish and back up a release

Publish the contents of `dist/`, including `vendor/`, to `gh-pages` to distribute a release. Check the Pages deployment and served files. Tag the source commit with a version and the served commit with the corresponding tag under `pages/`. Use new tags for every release, including data-only updates.

The first stable reference under this workflow is `v0.9.9`, with the December 9 catalog, and its deployment is `pages/v0.9.9`. To back up both branches, their tags, and history elsewhere, run from the updated repository.

```sh
git bundle create MSproject-tracker-v0.9.9.bundle main gh-pages --tags
git bundle verify MSproject-tracker-v0.9.9.bundle
```

To check recovery in another directory, run the following commands.

```sh
git clone --branch main MSproject-tracker-v0.9.9.bundle restored-tracker
git -C restored-tracker fsck --full
```

## Restore a deployment

In a clean checkout of `gh-pages`, select the published tag to restore. These commands prepare a new commit with that version's exact contents.

```sh
git restore --source=pages/v0.9.9 --staged --worktree -- .
git diff --cached --stat
git commit -m "Restore v0.9.9 deployment"
```

After reviewing the commit, publish with `git push origin gh-pages` and verify the site. Deployment history retains the change and its recovery. Each player's sessions and profiles are stored in their browser and require a separate backup.
