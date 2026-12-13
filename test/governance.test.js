import test from 'node:test';
import assert from 'node:assert/strict';
import { decide, evaluate } from '../scripts/governance-check.mjs';

const item = (...labels) => ({ state: 'open', labels });
const empty = { issues: [], tags: [], modules: [], appChanged: false };
const keys = overrides => evaluate({ ...empty, ...overrides }).reviews.map(r => r.key);
const active = item('state:in-progress');

test('counts product work and excludes PRs, closed tickets and governance reminders', () => {
  const issues = [...Array(9).fill(item()), { ...active, pr: true }, { ...active, state: 'closed' }, item('governance')];
  assert.deepEqual(keys({ issues }), []);
  assert.deepEqual(keys({ issues: [...issues, item()] }), ['projects']);
});

test('three concurrent jobs trigger one review, even when both limits are met', () => {
  const issues = [active, item('state:in-review'), item('blocked', 'state:in-progress'), item('state:ready')];
  assert.deepEqual(keys({ issues }), []);
  assert.deepEqual(keys({ issues: [...issues, active] }), ['projects']);
  assert.deepEqual(keys({ issues: [...issues, ...Array(6).fill(active)] }), ['projects']);
});

test('requires distinct production tag pairs after adoption and compares versions numerically', () => {
  const tags = ['v0.9.9', 'v0.10.1', 'v0.10.2', 'v0.10.10', 'v0.11.0-beta', 'v0.10.2'].flatMap(t => [t, 'pages/' + t]);
  tags.push('v1.0.0', 'pages/v1.1.0');
  assert.deepEqual(keys({ tags }), []);
  assert.deepEqual(keys({ tags: [...tags, 'pages/v1.0.0'] }), ['releases']);
});

test('the first application change activates the pilot independently of paired tags', () => {
  assert.deepEqual(keys({}), []);
  assert.deepEqual(keys({ appChanged: true }), ['pilot']);
});

test('regressions require separate bugs in the same feature and include closed bugs', () => {
  const bug = item('bug', 'regression:exp');
  const issues = [bug, item('regression:exp'), item('bug', 'regression:maps'), item('bug', 'regression:bad key')];
  assert.deepEqual(keys({ issues }), []);
  issues.push({ ...bug, state: 'closed' });
  assert.deepEqual(keys({ issues }), ['regression:exp-1']);
  assert.deepEqual(keys({ issues: [...issues, bug, bug] }), ['regression:exp-2']);
});

test('only modules over the line limit need a review', () => {
  assert.deepEqual(keys({ modules: [{ path: 'a', lines: 1000 }, { path: 'b', lines: 1001 }] }), ['module:b']);
});

const review = { key: 'projects' };
const watch = { ...item('governance'), author: 'Rolorp', body: '<!-- tracker-watch:projects -->', number: 13 };
const posted = { ...watch, author: 'github-actions[bot]', body: '<!-- tracker-review:projects -->' };

test('notify an existing watch once without overwriting its body or reopening it', () => {
  assert.equal(decide(review, [watch], () => []), 13);
  assert.equal(decide(review, [watch], () => [posted]), 'skip');
  assert.equal(decide(review, [{ ...watch, state: 'closed' }]), 'skip');
});

test('skip existing open and closed reminders and ignore untrusted markers', () => {
  assert.equal(decide(review, []), 'create');
  assert.equal(decide(review, [posted]), 'skip');
  assert.equal(decide(review, [{ ...posted, state: 'closed' }]), 'skip');
  assert.equal(decide(review, [{ ...posted, author: 'other' }]), 'create');
  assert.equal(decide(review, [{ ...posted, pr: true }]), 'create');
  assert.equal(decide(review, [watch], () => [{ ...posted, author: 'other' }]), 13);
});
