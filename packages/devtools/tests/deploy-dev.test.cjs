const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createScratchRepo, git, gitEnv } = require('./helpers/git.cjs');

const ROOT = path.resolve(__dirname, '../../..');
const SCRIPT = path.join(ROOT, '.github/scripts/detect-dev-infra-changes.sh');

function makeRepo(t) {
  const cwd = createScratchRepo(t);
  const commit = (file, content) => {
    fs.mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
    fs.writeFileSync(path.join(cwd, file), content);
    git(cwd, 'add', '-A');
    git(cwd, 'commit', '-qm', file);
    return git(cwd, 'rev-parse', 'HEAD').trim();
  };
  const detect = (last, current) =>
    execFileSync('bash', [SCRIPT], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      env: gitEnv({ LAST_DEPLOYED_SHA: last, CURRENT_SHA: current }),
    }).trim();
  return { commit, detect };
}

test('deploy-dev: an infra change in a replaced run is picked up by the next run', (t) => {
  const { commit, detect } = makeRepo(t);
  const deployed = commit('infrastructure/main.tf', 'a');
  commit('infrastructure/main.tf', 'b'); // its run was waiting and got replaced
  const newest = commit('apps/web/page.tsx', 'x');
  assert.equal(detect(deployed, newest), 'infra_changed=true');
});

test('deploy-dev: code-only commits skip infra', (t) => {
  const { commit, detect } = makeRepo(t);
  const deployed = commit('infrastructure/main.tf', 'a');
  const newest = commit('apps/web/page.tsx', 'x');
  assert.equal(detect(deployed, newest), 'infra_changed=false');
  assert.equal(detect(newest, newest), 'infra_changed=false');
});

test('deploy-dev: an infra change that was reverted still runs infra', (t) => {
  const { commit, detect } = makeRepo(t);
  const deployed = commit('infrastructure/main.tf', 'a');
  commit('infrastructure/main.tf', 'b');
  const reverted = commit('infrastructure/main.tf', 'a');
  assert.equal(detect(deployed, reverted), 'infra_changed=true');
});

test('deploy-dev: an unknown last deploy runs infra', (t) => {
  const { commit, detect } = makeRepo(t);
  const newest = commit('apps/web/page.tsx', 'x');
  assert.equal(detect('', newest), 'infra_changed=true');
  assert.equal(detect('1'.repeat(40), newest), 'infra_changed=true');
});

test('deploy-dev: runs one at a time without cancelling the running deploy', () => {
  const workflow = fs.readFileSync(path.join(ROOT, '.github/workflows/deploy-dev.yml'), 'utf8');
  assert.match(workflow, /^concurrency:\n {2}group: deploy-dev\n {2}cancel-in-progress: false$/m);
});
