// The job reads trusted main and uses GitHub Issues only for reminders.
// All changes to the project itself still go through review.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const policy = JSON.parse(readFileSync(new URL('../.github/governance.json', import.meta.url)));
const repo = 'Rolorp/Msproject-tracker';
const version = /^v(\d+)\.(\d+)\.(\d+)$/;

function newer(tag, baseline) {
  const parts = version.exec(tag)?.slice(1).map(Number);
  const base = version.exec(baseline).slice(1).map(Number);
  const index = parts?.findIndex((part, i) => part !== base[i]);
  return index >= 0 && parts[index] > base[index];
}

export function evaluate({ issues, tags, appChanged, modules }, rules = policy) {
  const work = issues.filter(i => !i.pr && !i.labels.includes('governance'));
  const open = work.filter(i => i.state === 'open');
  const active = open.filter(i => !i.labels.includes('blocked') &&
    i.labels.some(label => ['state:in-progress', 'state:in-review'].includes(label)));
  const refs = new Set(tags);
  const releases = [...refs].filter(tag => newer(tag, rules.baseline) && refs.has('pages/' + tag));
  const reviews = [];
  function add(key, title, reason) {
    reviews.push({ key, title, reason });
  }
  if (appChanged) {
    add('pilot', 'Validate the first implementation', 'The application changed after ' + rules.baseline + '. Review the workflow from intake to verification.');
  }
  if (open.length >= rules.openIssues || active.length >= rules.activeIssues) {
    add('projects', 'Evaluate GitHub Projects', open.length + ' open work issues and ' + active.length + ' active. Check whether issue filters still meet the team’s needs.');
  }
  if (releases.length >= rules.releases) {
    add('releases', 'Review release automation', releases.length + ' paired releases since ' + rules.baseline + '. Review the manual steps, rollback and approval boundaries.');
  }

  const counts = new Map();
  for (const issue of work) {
    if (!issue.labels.includes('bug')) continue;
    for (const label of new Set(issue.labels)) {
      if (!/^regression:[a-z0-9-]+$/.test(label)) continue;
      counts.set(label, (counts.get(label) ?? 0) + 1);
    }
  }
  for (const [label, count] of counts) {
    if (count < rules.regressions) continue;
    const group = Math.floor(count / rules.regressions);
    add(label + '-' + group, 'Review coverage for ' + label.slice(11),
      count + ' confirmed reports with ' + label + '. Compare the failures and add a reproducible regression test where coverage is missing.');
  }
  for (const { path, lines } of modules) {
    if (lines > rules.moduleLines) {
      add('module:' + path, 'Review responsibilities in ' + path,
        lines + ' lines exceed the review threshold of ' + rules.moduleLines + '. Identify distinct responsibilities, risky dependencies and test seams. Record whether a split would help.');
    }
  }
  return { open: open.length, active: active.length, releases: releases.length, reviews };
}

const marker = key => '<!-- tracker-review:' + key + ' -->';
const watch = key => '<!-- tracker-watch:' + key + ' -->';
const trusted = item => item.author === 'github-actions[bot]' || item.author === 'Rolorp';

export function decide(review, issues, getComments) {
  const relevant = issues.filter(i => !i.pr && trusted(i) && i.labels.includes('governance'));
  if (relevant.some(i => i.body?.includes(marker(review.key)))) return 'skip';
  const existing = relevant.find(i => i.body?.includes(watch(review.key)));
  if (!existing) return 'create';
  if (existing.state !== 'open') return 'skip';
  if (getComments(existing.number).some(c => trusted(c) && c.body?.includes(marker(review.key)))) return 'skip';
  return existing.number;
}

function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8' }).trim();
}

function api(path, args, data) {
  return execFileSync('gh', ['api', 'repos/' + repo + '/' + path, ...args], {
    encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, input: data && JSON.stringify(data)
  });
}

function list(path, fields) {
  const lines = api(path, ['--paginate', '--jq', '.[] | {' + fields + '} | @json']).trim();
  return lines ? lines.split('\n').map(line => JSON.parse(line)) : [];
}

function main() {
  const apply = process.env.APPLY_GOVERNANCE === 'true';
  if (apply && (process.env.GITHUB_ACTIONS !== 'true' || process.env.GITHUB_REPOSITORY !== repo)) {
    throw new Error('Use the main branch workflow to write reminders.');
  }
  const issues = list('issues?state=all&per_page=100',
    'number, state, author: .user.login, labels: [.labels[].name], pr: has("pull_request"), body: (.body // "")');
  const tags = git('tag', '--list').split('\n');
  if (!version.test(policy.baseline) || !tags.includes(policy.baseline)) throw new Error('Missing baseline tag. Fetch full history and tags.');
  const appChanged = !!git('log', '-1', '--format=%H', policy.baseline + '..HEAD', '--', 'dist');
  const modules = git('ls-files', 'dist').split('\n')
    .filter(path => /^dist\/[a-zA-Z0-9_./-]+\.m?js$/.test(path) && !path.includes('/vendor/'))
    .map(path => ({ path, lines: readFileSync(path, 'utf8').trimEnd().split('\n').length }));
  const result = evaluate({ issues, tags, appChanged, modules });
  console.log('Work issues', result.open, 'active', result.active, 'new paired releases', result.releases);
  for (const review of result.reviews) {
    const action = decide(review, issues, n => list('issues/' + n + '/comments?per_page=100', 'author: .user.login, body'));
    console.log(apply ? 'Live' : 'Preview', review.key, action === 'skip' ? 'already tracked' : action === 'create' ? 'new issue' : 'comment on #' + action);
    if (!apply || action === 'skip') continue;
    const body = marker(review.key) + '\n' + review.reason +
      '\n\nRecord the decision and link any follow-up before closing. [Review policy](https://github.com/' + repo + '/blob/main/PROJECT_GOVERNANCE.md)';
    if (action === 'create') {
      api('issues', ['--method', 'POST', '--input', '-'], {
        title: '[Governance] ' + review.title, body,
        labels: ['governance', 'maintenance', 'area:infrastructure', 'state:triage']
      });
    } else {
      api('issues/' + action + '/comments', ['--method', 'POST', '--input', '-'], { body });
    }
  }
}

if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
