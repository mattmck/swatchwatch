const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createScratchRepo, git, gitEnv } = require('./helpers/git.cjs');

const ROOT = path.resolve(__dirname, '../../..');
const SCRIPT = path.join(ROOT, '.github/scripts/detect-infra-changes.sh');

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

test('deploy order: an infra change in a replaced run is picked up by the next run', (t) => {
  const { commit, detect } = makeRepo(t);
  const deployed = commit('infrastructure/main.tf', 'a');
  commit('infrastructure/main.tf', 'b'); // its run was waiting and got replaced
  const newest = commit('apps/web/page.tsx', 'x');
  assert.equal(detect(deployed, newest), 'infra_changed=true');
});

test('deploy order: code-only commits skip infra', (t) => {
  const { commit, detect } = makeRepo(t);
  const deployed = commit('infrastructure/main.tf', 'a');
  const newest = commit('apps/web/page.tsx', 'x');
  assert.equal(detect(deployed, newest), 'infra_changed=false');
  assert.equal(detect(newest, newest), 'infra_changed=false');
});

test('deploy order: an infra change that was reverted still runs infra', (t) => {
  const { commit, detect } = makeRepo(t);
  const deployed = commit('infrastructure/main.tf', 'a');
  commit('infrastructure/main.tf', 'b');
  const reverted = commit('infrastructure/main.tf', 'a');
  assert.equal(detect(deployed, reverted), 'infra_changed=true');
});

test('deploy order: an unknown last deploy runs infra', (t) => {
  const { commit, detect } = makeRepo(t);
  const newest = commit('apps/web/page.tsx', 'x');
  assert.equal(detect('', newest), 'infra_changed=true');
  assert.equal(detect('1'.repeat(40), newest), 'infra_changed=true');
});

for (const name of ['deploy-dev', 'deploy-prod']) {
  test(`${name}: runs one at a time and compares with its own last successful run`, () => {
    const workflow = fs.readFileSync(path.join(ROOT, `.github/workflows/${name}.yml`), 'utf8');
    assert.ok(workflow.includes(`\nconcurrency:\n  group: ${name}\n  cancel-in-progress: false\n`));
    assert.ok(workflow.includes(`/actions/workflows/${name}.yml/runs?status=success`));
    assert.ok(workflow.includes('.github/scripts/detect-infra-changes.sh >>'));
  });
}
